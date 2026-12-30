// ============================================================
// Phase 2b: work requests, comments, @mentions and one inbox (docs/team/PHASE2B_DESIGN.md, migration 0201).
// Jun, 27 Oct, cards 2B-1 to 2B-7: comments are a thread of their own beside a record (not notebook entries), written by
// anyone who can see it (Viewers too, never auditors), append-only (retract, never edit); requests are Team only, asked by
// a paid seat of a paid seat who can see the record, closed by the assignee (the app suggests it when the work appears);
// an @mention of someone who can't see the record is not offered, and refused with why when typed; email only in the
// morning summary. This file: the record's Discussion bar and drawer, the @ picker, the request dialog and view, the
// Requests page (Projects › Requests) and the bell's rows (merged into the review pill and its For you list).
// The server decides everything; this only draws and asks (window.__pro.talk).
// ============================================================

var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
const FL_TALK_KINDS = { batch: flMsg('ui.talk.kind_batch', null, "Make a batch"), tests: flMsg('ui.talk.kind_tests', null, "Run tests"), samples: flMsg('ui.talk.kind_samples', null, "Prepare samples"), review: flMsg('ui.talk.kind_review', null, "Review"), other: flMsg('ui.talk.kind_other', null, "Other") };
const FL_TALK_STATUS = { open: flMsg('ui.talk.status_open', null, "Open"), in_progress: flMsg('ui.talk.status_in_progress', null, "In progress"), blocked: flMsg('ui.talk.status_blocked', null, "Blocked"), done: flMsg('ui.common.done', null, "Done"), cancelled: flMsg('ui.tc.status_cancelled', null, "Cancelled") };
// The records a thread or request can sit on: the app's type → where it lives here and its page.
const FL_TALK_TYPES = {
  project:     { coll: 'projects',     route: 'project-detail',     noun: flMsg('ui.tpl.grain_noun_project', null, "project"), label: r => r.name },
  formulation: { coll: 'formulations', route: 'formulation-detail', noun: flMsg('ui.rv.noun_formula', null, "formula"), label: r => `${r.uid || ''} ${r.name || ''}` },
  batch:       { coll: 'batches',      route: 'batch-detail',       noun: flMsg('ui.ob.recent.batch', null, "batch"), label: r => r.uid },
  sample:      { coll: 'samples',      route: 'sample-detail',      noun: flMsg('ui.ob.recent.sample', null, "sample"), label: r => r.uid },
  testResult:  { coll: 'testResults',  route: 'test-detail',        noun: flMsg('ui.ob.recent.test_report', null, "test report"), label: r => r.reportName || r.uid },
  ingredient:  { coll: 'ingredients',  route: 'ingredient-detail',  noun: flMsg('ui.eclip.kind_ingredient', null, "ingredient"), label: r => r.name },
  equipment:   { coll: 'equipment',    route: 'equipment-detail',   noun: flMsg('ui.eclip.kind_equipment', null, "equipment"), label: r => r.name },
  // The library's methods, panels and suppliers (Jun, 11 Nov). The server has taken them since 0201 (fl_talk_table);
  // like ingredients they belong to no project, so everyone in the workspace sees their threads.
  parameter:   { coll: 'parameters',   route: 'parameter-detail',   noun: flMsg('ui.eclip.kind_test_method', null, "test method"), label: r => r.name },
  template:    { coll: 'templates',    route: 'template-detail',    noun: flMsg('ui.tpl.entity_name', null, "test panel"), label: r => r.name },
  supplier:    { coll: 'suppliers',    route: 'supplier-detail',    noun: flMsg('ui.edtw.noun_supplier', null, "supplier"), label: r => r.name },
};
// VT (0225; cards VT-1 to VT-6): a shared saved view is one more place a thread or a request sits: 'view:<kind>' and the
// view's id. Its page is the analysis view, and opening it loads the view (js/saved-views.js). A view taken back keeps
// its thread, read-only, named from what the server kept with each comment (context.viewName).
// 'doe-gen' (Jun, 4 Nov): the DOE Matrix's Generate tab keeps views of its own (a design setup); loading one lands on
// Generate. The server's walls read every id a view holds, so its base formula is covered as any record is.
const FL_TALK_VIEW_KINDS = { doe: 'doe-matrix', 'doe-gen': 'doe-matrix', compare: 'test-compare', stability: 'stability', 'test-analytics': 'test-analytics', find: 'find-results' };
// Where a view lives, said with its thread (the Discussions page, the Views menu's count).
const FL_TALK_VIEW_PAGES = { doe: flMsg('ui.page.doe_matrix', null, "DOE Matrix"), 'doe-gen': flMsg('ui.doegen.design_label', null, "DOE design"), compare: flMsg('ui.test.compare', null, "Compare"), stability: flMsg('ui.dash.link.stability', null, "Stability"), 'test-analytics': flMsg('ui.page.test_analytics', null, "Test Analytics"), find: flMsg('ui.dash.map.find_results.name', null, "Find by Results") };
Object.entries(FL_TALK_VIEW_KINDS).forEach(([k, route]) => {
  FL_TALK_TYPES['view:' + k] = { view: k, route, page: FL_TALK_VIEW_PAGES[k] || '', noun: flMsg('ui.talk.noun_shared_view', null, "shared view"), label: v => v.name,
    find: id => (typeof flSharedViews === 'function' ? flSharedViews(k) : []).find(v => v && v.id === id) || null };
});
const _flTalkViewNames = new Map();   // view id → its name, from the comments read
function _flTalkNoteViews(rows) { (rows || []).forEach(x => { if (x && /^view:/.test(x.entity_type || '') && x.context && x.context.viewName) _flTalkViewNames.set(x.entity_id, x.context.viewName); }); }
// A view shared since this tab's last pull isn't in its list yet: before calling one "no longer shared", read the
// workspace's list once (Jun, 4 Nov: Maria's new view showed Dan "a view no longer shared"). Rows from the inbox
// ({type, entityId}) or a thread ({entity_type, entity_id}).
async function _flTalkViewsCatchUp(rows) {
  const miss = (rows || []).some(x => { const t = x && (x.entity_type || x.type), id = x && (x.entity_id || x.entityId);
    return t && /^view:/.test(t) && FL_TALK_TYPES[t] && !FL_TALK_TYPES[t].find(id); });
  if (!miss) return false;
  try { return !!(window.__pro && typeof window.__pro.refreshSharedViews === 'function' && await window.__pro.refreshSharedViews()); } catch (_) { return false; }
}
// The Views menu (Jun, 4 Nov: "how does one get an overview of their connections"): each shared view that has a
// discussion shows how many comments, blue while some are new to you; clicking opens the view with its discussion.
// One read of the workspace's comments when a Views menu opens (at most every 15 s), then the menus repaint.
let _flTalkViewN = { ws: null, at: 0, map: new Map() };
async function flTalkViewCountsRefresh() {
  if (!flTalkOn()) return;
  const ws = _flTalkApi().ws();
  if (_flTalkViewN.ws === ws && Date.now() - _flTalkViewN.at < 15000) return;
  _flTalkViewN.at = Date.now(); _flTalkViewN.ws = ws;
  const c = await _flTalkApi().read('fl_comments', {});
  if (!c || !c.ok || ws !== _flTalkApi().ws()) return;
  const m = new Map();
  c.rows.forEach(x => { if (/^view:/.test(x.entity_type || '') && x.kind === 'comment' && !x.retracted_at) { const k = `${x.entity_type}:${x.entity_id}`; m.set(k, (m.get(k) || 0) + 1); } });
  _flTalkNoteViews(c.rows);
  const changed = JSON.stringify([..._flTalkViewN.map]) !== JSON.stringify([...m]);
  _flTalkViewN = { ws, at: Date.now(), map: m };
  if (changed && typeof flSvRefresh === 'function') flSvRefresh();
}
function flTalkViewCountHtml(kind, id) {
  if (!flTalkOn() || !FL_TALK_TYPES['view:' + kind] || _flTalkViewN.ws !== _flTalkApi().ws()) return '';
  const key = `view:${kind}:${id}`, n = _flTalkViewN.map.get(key) || 0; if (!n) return '';
  const un = _flTalkUnread().by.get(key) || 0;
  return `<button type="button" class="fl-sv-tool fl-sv-talk${un ? ' has-unread' : ''}" onclick="if (typeof flMenuClose === 'function') flMenuClose(); flTalkGoTo('view:${escJsAttr(kind)}','${escJsAttr(id)}','')" data-tip="${n} comment${n === 1 ? '' : 's'}${un ? `, ${un} new` : ''}: open the view with its discussion" aria-label="Discussion: ${n} comment${n === 1 ? '' : 's'}"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>${n}</button>`;
}
// The workspace's shared views changed (or arrived after sign-in): what names a view is drawn again.
function flTalkSharedViewsChanged() {
  if (!flTalkOn()) return;
  if (_flTalkInbox) _flTalkInboxDrawn();
  if (typeof currentView !== 'undefined' && currentView === 'discussions') _flDiscDraw();
}
// A view's thread whose view is no longer shared: kept and read, nothing new written (VT-5).
function _flTalkViewGone(type, id) { const T = FL_TALK_TYPES[type]; return !!(T && T.view && !T.find(id)); }
// A view taken back closes its discussion (Jun, 10 Nov): off Open, still read under All. Sharing it again reopens it.
// Only once the shared list is known, so a slow load never closes a live one.
function _flDiscViewClosed(t) { return _flTalkViewGone(t.type, t.id) && typeof flSharedViewsInfo === 'function' && !!flSharedViewsInfo().on; }
const _FL_TALK_ERR = {
  get 'mention-cant-see'() { return flMsg('api.talk.mention_cant_see', null, "can’t see this record, so they can’t be mentioned here."); },
  get 'cant-ask'() { return flMsg('api.talk.cant_ask', null, "can’t be asked: they don’t see this record, or their role (Viewer, auditor) isn’t asked for work."); },
  get 'auditor'() { return flMsg('api.talk.auditor', null, "Auditors read discussions; they don’t write in them."); },
  get 'not-allowed'() { return flMsg('api.talk.not_allowed', null, "Your role can’t do that here."); },
  get 'not-team'() { return flMsg('api.talk.not_team', null, "Work requests are part of Team."); },
  get 'not-shared'() { return flMsg('api.talk.not_shared', null, "Discussions are for shared workspaces."); },
  get 'not-found'() { return flMsg('api.talk.not_found', null, "That record isn’t available."); },
  get 'not-assignee'() { return flMsg('api.talk.not_assignee', null, "Only the person it’s on can move it or mark it done."); },
  get 'not-asker'() { return flMsg('api.talk.not_asker', null, "Only the person who asked (or a lab manager) can change that."); },
  get 'not-author'() { return flMsg('api.talk.not_author', null, "Only its author can delete a comment."); },
  get 'too-late'() { return flMsg('api.talk.too_late', null, "A comment can be deleted only in the 5 minutes after sending."); },
  get 'reason-needed'() { return flMsg('api.talk.reason_needed', null, "Say what it’s blocked on."); },
  get 'bad-title'() { return flMsg('api.talk.bad_title', null, "Give the request a title (up to 200 characters)."); },
  get 'no-assignee'() { return flMsg('api.talk.no_assignee', null, "Choose who it’s for."); },
  get 'too-long'() { return flMsg('api.talk.too_long', null, "That’s too long (4,000 characters at most)."); },
  get 'too-many-mentions'() { return flMsg('api.talk.too_many_mentions', null, "Mention 20 people at most."); },
  get 'changed'() { return flMsg('api.talk.changed', null, "Someone changed this request meanwhile. It’s reloaded; try again."); },
  get 'offline'() { return flMsg('api.talk.offline', null, "That needs a connection."); },
  get 'missing'() { return flMsg('api.talk.missing', null, "Discussions aren’t switched on for this workspace yet."); },
};
const _FL_TALK_WRITE_CAPS = ['project.edit', 'formula.edit', 'batch.record', 'result.enter', 'library.edit', 'inventory.move', 'notebook.write'];

function _flTalkApi() { return window.__pro && window.__pro.talk; }
function flTalkOn() { const t = _flTalkApi(); return !!(t && t.on()); }
function flTalkTeam() { const t = _flTalkApi(); return !!(t && t.on() && t.team()); }
function _flTalkCaps() { return Array.isArray(window.flMyCaps) ? window.flMyCaps : null; }
// 2B-2: an auditor (checks the trail, writes nothing) reads threads but doesn't write. Pro has no caps list: everyone writes.
function flTalkCanComment() { const c = _flTalkCaps(); return flTalkOn() && !(c && c.includes('audit.check') && !c.some(x => _FL_TALK_WRITE_CAPS.includes(x))); }
// 2B-3: a paid seat (a role that writes) asks.
function flTalkCanAsk() { const c = _flTalkCaps(); return flTalkTeam() && !!(c && c.some(x => _FL_TALK_WRITE_CAPS.includes(x))); }
function _flTalkMe() { try { return window.__pro.me(); } catch (_) { return null; } }
function _flTalkErr(d, who) { const e = (d && d.error) || 'error'; const m = _FL_TALK_ERR[e]; return m ? (who && /^(can|mention)/.test(e) ? `${who} ${m}` : m) : flMsg('ui.talk.err_fallback', null, "That didn’t work. Try again."); }
function _flTalkWhen(at) { try { return typeof flFmtDateTime === 'function' ? flFmtDateTime(at) : new Date(at).toLocaleString(); } catch (_) { return String(at || ''); } }
function _flTalkAgo(at) {
  const s = (Date.now() - new Date(at).getTime()) / 1000;
  if (!(s >= 0)) return _flTalkWhen(at);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return _flTalkWhen(at);
}
// The person's own profile badge (Jun, 27 Oct: their photo, or the colour and initials they chose, as in People);
// a member no longer in the workspace gets an initials circle coloured from the name.
function _flTalkAvatar(name, uid, px) {
  try {
    const own = uid && window.__pro && typeof window.__pro.avatarFor === 'function' ? window.__pro.avatarFor(uid, px || 28) : null;
    if (own) return `<span class="fl-talk-av is-own" style="--fl-av-px:${px || 28}px" aria-hidden="true">${own}</span>`;
  } catch (_) {}
  const n = String(name || '?').trim(), parts = n.split(/[\s@.]+/).filter(Boolean);
  const ini = ((parts[0] || '?')[0] + (parts.length > 1 ? parts[1][0] : '')).toUpperCase();
  let h = 0; for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `<span class="fl-talk-av" style="--fl-av-h:${h}" aria-hidden="true">${esc(ini)}</span>`;
}
function _flTalkRing(el, kind) {
  if (!el) return;
  el.classList.remove('fl-talk-ring', 'fl-talk-ring-done', 'fl-talk-ring-warn');
  void el.offsetWidth;
  el.classList.add('fl-talk-ring', ...(kind ? ['fl-talk-ring-' + kind] : []));
  setTimeout(() => el.classList.remove('fl-talk-ring', 'fl-talk-ring-done', 'fl-talk-ring-warn'), 1000);
}
// "You" for the person's own comments (Jun, 27 Oct), their name for everyone else's. `lower`: mid-sentence ("by you").
// A post's author: their name; with none on the post (no display name when they wrote it), the name the people list or
// the workspace's members give that account (Jun, 24 Nov: "Last from …@example.com"); the email only when none does.
function _flTalkWho(x, lower) {
  if (x && x.author && x.author === _flTalkMe()) return lower ? flMsg('ui.rv.you', null, "you") : flMsg('ui.audit.you', null, "You");
  if (!x) return '';
  const em = x.author_email || '';
  // The server fills author_name with the email when the person has no display name: that is no name.
  if (x.author_name && !String(x.author_name).includes('@')) return x.author_name;
  let n = '';
  try { if (x.author) { n = _flTalkName(x.author); if (n === 'someone' || n === em) n = ''; } } catch (_) { n = ''; }
  if (!n && em && typeof flNameForAccount === 'function') n = flNameForAccount(em);
  return n || em;
}
// A person's name in markup: kept from browser translation (translate-guard: .fl-talk-name); "You" stays a word that translates.
function _flTalkNameHtml(name) { return `<span class="fl-talk-name">${esc(name || '')}</span>`; }
function _flTalkWhoHtml(x, lower) { return x && x.author && x.author === _flTalkMe() ? (lower ? flMsg('ui.rv.you', null, "you") : flMsg('ui.audit.you', null, "You")) : _flTalkNameHtml(_flTalkWho(x)); }
function _flTalkReq(r) { return `REQ-${String(r.number).padStart(4, '0')}`; }
function _flTalkRec(type, id) { const t = FL_TALK_TYPES[type]; return t ? (t.find ? t.find(id) : (db[t.coll] || []).find(x => x && x.id === id)) : null; }
// A record by its UID where it has one ("TEST-0063"), as the Found offer names it; its label otherwise.
function _flTalkRecUid(type, id) { const r = _flTalkRec(type, id); return (r && r.uid) || _flTalkRecLabel(type, id); }
function _flTalkRecLabel(type, id) {
  const t = FL_TALK_TYPES[type], r = _flTalkRec(type, id);
  if (r) return String(t.label(r) || '').trim();
  if (t && t.view) { const n = _flTalkViewNames.get(id); return n ? `${n} (no longer shared)` : 'a view no longer shared'; }
  return t ? `a ${t.noun}` : 'a record';
}
// To a record's page; to a view's analysis page with the view loaded.
function _flTalkNav(type, id) {
  const T = FL_TALK_TYPES[type]; if (!T) return;
  if (!T.view) { navigate(T.route, id); return; }
  if (typeof currentView === 'undefined' || currentView !== T.route) navigate(T.route);
  // Really on screen, not just the last one loaded of its kind: the DOE page has two (Analyze, Generate), and a comment on
  // a Generate view did nothing from Analyze once that view had been loaded before (Jun, 6 Nov).
  const on = _flTalkViewOnScreen();
  if (T.find(id) && !(on && on.type === type && on.v.id === id) && typeof flSvLoadShared === 'function') setTimeout(() => flSvLoadShared(T.view, id), 0);
}
function _flTalkOpenRec(type, id) { const t = FL_TALK_TYPES[type]; if (t) { closeModal(); flTalkClose(); _flTalkNav(type, id); } }

// ---- People (who can see a record; the whole workspace for names) ----
const _flTalkPeople = new Map();   // 'type:id' (or '') → [{ id, name, email, canAsk }]
async function _flTalkPeopleFor(type, id) {
  const key = `${_flTalkApi().ws()}|${type ? `${type}:${id}` : ''}`;   // per workspace: a switch never shows the last one's people
  if (_flTalkPeople.has(key)) return _flTalkPeople.get(key);
  const d = await _flTalkApi().rpc('fl_talk_people', { p_type: type || null, p_id: id || null });
  const list = d && d.ok ? d.people : [];
  if (d && d.ok) _flTalkPeople.set(key, list);
  return list;
}
// The members list (with their badges), loaded once a minute by js/pro; drawing waits for it so the badges show.
function _flTalkMembers() { try { return Promise.resolve(window.__pro.listMembers()).catch(() => null); } catch (_) { return Promise.resolve(null); } }
function _flTalkName(uid) { const ws = _flTalkApi().ws() + '|'; for (const [k, l] of _flTalkPeople) { if (!k.startsWith(ws)) continue; const p = l.find(x => x.id === uid); if (p) return p.name; }
  // 17 Nov: you, when you're not on the people list (an auditor): your own name, not "someone".
  if (uid && uid === _flTalkMe()) { try { const u = window.__pro.getCurrentUser() || {}; if (u.displayName || u.email) return u.displayName || u.email; } catch (_) {} }
  return flMsg('ui.talk.someone', null, "someone"); }

// ---- The record's Discussion bar (under the breadcrumb) ----
function flTalkBarHtml(type, rec) {
  if (!rec || !FL_TALK_TYPES[type]) return '';
  if (!flTalkOn()) { if (flTalkTeaser()) setTimeout(() => _flTalkTeaserBtn(type, rec.id), 0); return ''; }
  setTimeout(flTalkHydrate, 0);
  // The approval bar's look (Jun, 27 Oct: "pretty and stylish like in approval work"): a state pill, one line of what's
  // there, the open requests as chips, and the actions on the right. The left edge takes the state's colour.
  // Jun, 27 Oct: an empty bar shouldn't take a row. It stays hidden until a comment or request exists; until then the
  // way in is a small Discuss button in the top bar (_flTalkTopbarBtn), and Request sits in the panel's header.
  return `<div class="fl-talk-bar is-empty" hidden data-talk-type="${esc(type)}" data-talk-id="${esc(rec.id)}">
      <span class="fl-talk-pill"><svg class="fl-talk-ico" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>${flMsg('ui.rv.discussion', null, "Discussion")}<span class="fl-talk-n"></span></span>
      <span class="fl-talk-text"><span class="fl-talk-muted">${flMsg('ui.bak.loading', null, "Loading…")}</span></span>
      <span class="fl-talk-reqs"></span>
      <span class="fl-review-actions">
        <button class="btn btn-secondary btn-sm fl-talk-open" type="button" onclick="flTalkOpen('${type}','${escJsAttr(rec.id)}')">${flMsg('ui.talk.open_discussion', null, "Open discussion")}</button>
        ${flTalkCanAsk() ? `<button class="btn btn-secondary btn-sm" type="button" onclick="flTalkAsk('${type}','${escJsAttr(rec.id)}')" title="${flMsg('ui.talk.request_tip', { noun: esc(FL_TALK_TYPES[type].noun) }, "Ask someone to do a piece of work on this {{noun}}, with a date")}">${flMsg('ui.audit.action.request', null, "Request")}</button>` : _flTalkTeamLockHtml(type, rec.id)}
      </span>
    </div>`;
}
// Discuss goes in before the page paints, unless this record is known to have a discussion (its banner has the way in):
// waiting for the read moved the workflow strip a moment after the page appeared.
const _flTalkHasThread = new Map();
function flTalkTopbarEarly() {
  if (!flTalkOn()) return;
  // A view page (DOE, Stability, Test Analytics…): its Discuss goes in now too, before the buttons fold and the strip
  // centres, not a moment later (Jun, 15 Nov: Generate ⇄ Analyze shifted the strip and redrew Discuss).
  if (!document.querySelector('#content .fl-talk-bar')) { flTalkViewSync(); return; }
  const bar = document.querySelector('#content .fl-talk-bar:not([data-hydrated])');
  if (!bar || _flTalkHasThread.get(bar.dataset.talkType + ':' + bar.dataset.talkId)) return;
  _flTalkTopbarBtn(bar.dataset.talkType, bar.dataset.talkId, true);
}
// The workspace's member names (js/combo.js), so a post without its author's name can still name them: started with
// the reads, waited for at most 1.5 s.
function _flTalkNamesReady() {
  if (typeof _flLoadMembers !== 'function' || typeof _flMembers === 'undefined') return Promise.resolve();
  try { _flLoadMembers(); } catch (_) { return Promise.resolve(); }
  return new Promise(res => {
    const t0 = Date.now();
    (function wait() { if (_flMembers || Date.now() - t0 > 1500) res(); else setTimeout(wait, 100); })();
  });
}
async function flTalkHydrate() {
  const bars = [...document.querySelectorAll('.fl-talk-bar:not([data-hydrated])')];
  for (const bar of bars) {
    bar.dataset.hydrated = '1';
    // Settled however it ends (shown, hidden, offline, a failed read), so the status box around it can draw its final
    // shape without waiting out its fallback (js/review.js _flStatusDraw).
    try { await _flTalkHydrateOne(bar); } catch (e) { bar.hidden = true; } finally { bar.dataset.loaded = '1'; }
  }
}
async function _flTalkHydrateOne(bar) {
  const type = bar.dataset.talkType, id = bar.dataset.talkId;
  const [c, r] = await Promise.all([_flTalkApi().read('fl_comments', { entity_type: type, entity_id: id }), _flTalkApi().read('fl_requests', { entity_type: type, entity_id: id }), _flTalkNamesReady()]);
  if (!bar.isConnected) return;
  if (!c || !c.ok || (r && r.error === 'missing')) { bar.hidden = true; _flTalkTopbarBtn(type, id, false); return; }   // offline, or 0201 not here yet
  const live = c && c.ok ? c.rows.filter(x => x.kind === 'comment' && !x.retracted_at) : [];
  const open = r && r.ok ? r.rows.filter(x => !['done', 'cancelled'].includes(x.status)) : [];
  const today = typeof flTodayIso === 'function' ? flTodayIso() : '';
  const late = open.some(x => x.status === 'blocked' || (x.due && x.due < today));
  const last = live[live.length - 1], resolved = c && c.ok && _flTalkResolved(c.rows);
  const before = bar.dataset.n;
  bar.dataset.n = String(live.length);
  const empty = !live.length && !open.length;
  _flTalkHasThread.set(type + ':' + id, !empty);
  bar.classList.toggle('is-empty', empty);
  bar.hidden = empty;
  _flTalkTopbarBtn(type, id, empty);
  bar.classList.toggle('is-active', !!(live.length || open.length) && !late && !resolved);
  bar.classList.toggle('is-late', late);
  bar.classList.toggle('is-resolved', !!resolved && !late);
  bar.querySelector('.fl-talk-n').textContent = live.length ? ` · ${live.length}` : '';
  flSetHtml(bar.querySelector('.fl-talk-text'), !live.length
    ? (open.length ? '' : '<span class="fl-talk-muted">' + flMsg('ui.talk.bar_no_discussion', null, "No discussion yet. Ask a question or @mention someone.") + '</span>')
    : `${resolved ? '<span class="fl-talk-done"><svg class="fl-rv-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>' + flMsg('ui.talk.resolved', null, "Resolved") + '</span> · ' : ''}Last from <b>${_flTalkWhoHtml(last)}</b> · ${esc(_flTalkAgo(last.created_at))}${resolved ? '' : `: <q>${esc(String(last.body || '').slice(0, 90))}${String(last.body || '').length > 90 ? '…' : ''}</q>`}`);
  const meId = _flTalkMe();
  flSetHtml(bar.querySelector('.fl-talk-reqs'), open.map(x => `<a class="fl-talk-chip is-${esc(x.status)}${x.due && x.due < today ? ' is-late' : ''}${x.assignee === meId ? ' is-mine' : ''}" onclick="flTalkOpenRequest('${escJsAttr(x.id)}')">${_flTalkReq(x)} · ${esc(FL_TALK_STATUS[x.status])}</a>`).join(''));
  _flTalkBadges();
  // Something new arrived while the page was open: the bar rings once, like a review step.
  if (before != null && before !== '' && +before < live.length) _flTalkRing(bar);
}

// ---- The drawer: a record's (or a request's) thread ----
// Two threads can be open at once: the drawer's (a record) and the request dialog's. slot 'drawer' | 'req'.
const _flTalkCtx = { drawer: null, req: null };   // slot → { type, id, rows, reqs }
// Dan, 27 Oct: the same window as the AI assistant (js/fl-pane.js): docked beside it or floating, resizable,
// minimized to a tab at the right edge, and never on top of it.
const _flTalkPane = typeof flPaneRegister !== 'function' ? { open: false, min: false } : flPaneRegister({ id: 'fl-talk-drawer', key: 'formlab_talk_win', defW: 420, head: '.fl-talk-head',
  peek: 'Discussion', peekTitle: 'Show the discussion',
  onRestore: () => { try { document.getElementById('fl-talk-in-drawer').focus(); } catch (_) {} } });
// Dan, 29 Oct (messagesplan): tabs along the top, one per record whose discussion you opened (scrolls when there are
// many), the record's name on its tab; inside a record, Comments and Requests on their own tabs.
const _flTalkTabs = [];   // [{ type, id }], in the order opened
async function flTalkOpen(type, id, view) {
  _flDiscOpened.add(`${type}:${id}`);
  if (_flDiscNew.keys.has(`${type}:${id}`)) flDiscNewRefresh();   // recounted without this thread
  if (!flTalkOn()) return;
  let el = document.getElementById('fl-talk-drawer');
  if (!el) {
    el = document.createElement('aside');
    el.id = 'fl-talk-drawer'; el.className = 'fl-talk-drawer'; el.setAttribute('aria-label', flMsg('ui.rv.discussion', null, "Discussion"));
    document.body.appendChild(el);
  }
  if (!_flTalkTabs.some(t => t.type === type && t.id === id)) _flTalkTabs.push({ type, id });
  const prev = _flTalkCtx.drawer;
  _flTalkCtx.drawer = { type, id, rows: null, reqs: null, view: view || (prev && prev.type === type && prev.id === id && prev.view) || 'comments' };
  // Jun, 4 Nov: switching discussions slides the new one in from the side its tab sits on (a fade for a new tab).
  const pi = prev ? _flTalkTabs.findIndex(t => t.type === prev.type && t.id === prev.id) : -1, ni = _flTalkTabs.findIndex(t => t.type === type && t.id === id);
  if (prev && !(prev.type === type && prev.id === id)) el.dataset.enter = pi < 0 || ni === _flTalkTabs.length - 1 && pi < ni - 1 ? 'in' : ni > pi ? 'r' : 'l';
  else delete el.dataset.enter;
  el.innerHTML = `${flPaneChromeHtml()}<div class="fl-talk-head"><div class="fl-talk-tabs" role="tablist" aria-label="${flMsg('ui.cli.tab_discussions', null, "Discussions")}">${_flTalkTabsHtml()}</div>
      ${flPaneWinBtnsHtml({ dock: 'flPaneToggleDock(_flTalkPane)', min: 'flPaneMinimize(_flTalkPane)', close: 'flTalkClose()' })}</div>
    <div class="fl-talk-views" id="fl-talk-views" hidden></div>
    <div class="fl-talk-body" id="fl-talk-body"><span class="fl-talk-muted">${flMsg('ui.bak.loading', null, "Loading…")}</span></div>
    ${_flTalkViewGone(type, id) ? '<p class="fl-talk-muted fl-talk-foot">' + flMsg('ui.talk.view_closed_foot', null, "This view is no longer shared. Its discussion is closed and kept, read-only.") + '</p>'
      : flTalkCanComment() ? _flTalkComposerHtml('drawer') : '<p class="fl-talk-muted fl-talk-foot">' + flMsg('ui.talk.auditor_foot', null, "Auditors read the discussion; they don’t write in it.") + '</p>'}`;
  const strip = el.querySelector('.fl-talk-tabs');
  strip.addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { strip.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  strip.addEventListener('scroll', () => _flTalkStripEdges(strip), { passive: true });
  flPaneOpen(_flTalkPane);
  _flTalkComposerWire('drawer', type, id);
  const inp = document.getElementById('fl-talk-in-drawer'); if (inp && FL_TALK_TYPES[type] && FL_TALK_TYPES[type].view) inp.addEventListener('focus', _flTalkViewNote);
  requestAnimationFrame(() => { const a = strip.querySelector('.is-active'); if (a) a.scrollIntoView({ block: 'nearest', inline: 'nearest' }); _flTalkStripEdges(strip); });
  await _flTalkLoad('drawer');
  try { document.getElementById('fl-talk-in-drawer').focus(); } catch (_) {}
}
// Fades the strip's edge where more tabs are scrolled out of sight.
function _flTalkStripEdges(strip) {
  if (!strip) return;
  strip.classList.toggle('is-more-l', strip.scrollLeft > 1);
  strip.classList.toggle('is-more-r', strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 1);
}
function _flTalkTabsHtml() {
  const cur = _flTalkCtx.drawer, un = _flTalkUnread().by;
  return _flTalkTabs.map(t => {
    const on = cur && cur.type === t.type && cur.id === t.id, noun = FL_TALK_TYPES[t.type] ? FL_TALK_TYPES[t.type].noun : 'record';
    // Jun, 13 Nov: a reply in a thread you moved away from shows on its tab, not only in the bell.
    const n = on ? 0 : (un.get(`${t.type}:${t.id}`) || 0);
    // VT: a view's tab says it is one (its name alone read like a record's), the whole name on hover.
    const isView = !!(FL_TALK_TYPES[t.type] && FL_TALK_TYPES[t.type].view), name = _flTalkRecLabel(t.type, t.id);
    return `<div class="fl-talk-tab${on ? ' is-active' : ''}${isView ? ' is-view' : ''}" role="tab" aria-selected="${on}">
        <button type="button" class="fl-talk-tab-go" onclick="flTalkTab('${escJsAttr(t.type)}','${escJsAttr(t.id)}')" title="${isView ? `Shared view: ${esc(name)}${on ? '' : '. Show its discussion'}` : on ? `Open this ${esc(noun)}` : `Show this ${esc(noun)}’s discussion`}${n ? ` (${n} new)` : ''}">${n ? '<i class="fl-talk-tabdot" aria-hidden="true"></i>' : ''}${isView ? '<span class="fl-talk-tab-kind">View</span>' : ''}${esc(name)}</button>
        <button type="button" class="fl-talk-tab-x" onclick="flTalkTabClose('${escJsAttr(t.type)}','${escJsAttr(t.id)}')" aria-label="Close this tab" title="Close this tab">×</button></div>`;
  }).join('');
}
// A tab goes to its record (the panel follows the page, so its discussion comes with it).
function flTalkTab(type, id) {
  const T = FL_TALK_TYPES[type]; if (!T) return;
  const here = !!document.querySelector(`#content .fl-talk-bar[data-talk-type="${CSS.escape(type)}"][data-talk-id="${CSS.escape(id)}"]`);
  const cur = _flTalkCtx.drawer;
  if (!(cur && cur.type === type && cur.id === id)) { _flTalkKeepDraft(); flTalkOpen(type, id).then(() => _flTalkPutDraft(type, id)); }
  if (!here) _flTalkNav(type, id);
}
function flTalkTabClose(type, id) {
  const i = _flTalkTabs.findIndex(t => t.type === type && t.id === id); if (i < 0) return;
  _flTalkTabs.splice(i, 1);
  const cur = _flTalkCtx.drawer;
  if (!(cur && cur.type === type && cur.id === id)) { const s = document.querySelector('#fl-talk-drawer .fl-talk-tabs'); if (s) { s.innerHTML = _flTalkTabsHtml(); _flTalkStripEdges(s); } return; }
  const next = _flTalkTabs[Math.min(i, _flTalkTabs.length - 1)];
  if (!next) { flTalkClose(); return; }
  _flTalkKeepDraft(); flTalkTab(next.type, next.id);
}
// Comments | Requests, inside a record. Requests shows while you can ask, the record has some, or Pro's Team note is on.
function _flTalkHasReqView(cur) { return !!cur && cur.type !== 'request' && (flTalkCanAsk() || (cur.reqs || []).length > 0 || _flTalkNudgeOn()); }
function flTalkView(v) {
  const cur = _flTalkCtx.drawer; if (!cur) return;
  cur.view = v; cur.sig = null; cur.rows = null; _flTalkLoad('drawer');   // as if just opened: lands on what's new
}
function _flTalkViewsHtml(cur) {
  const n = (cur.reqs || []).filter(x => x.status !== 'done' && x.status !== 'cancelled').length;
  return ['comments', 'requests'].map(v => `<button type="button" class="fl-talk-view${cur.view === v ? ' is-on' : ''}" onclick="flTalkView('${v}')">${v === 'comments' ? flMsg('ui.talk.tab_comments', null, "Comments") : flMsg('ui.page.requests', null, "Requests")}${v === 'requests' && n ? `<span class="fl-talk-view-n">${n}</span>` : ''}</button>`).join('');
}
function _flTalkRequestsHtml(cur) {
  const noun = esc(FL_TALK_TYPES[cur.type] ? FL_TALK_TYPES[cur.type].noun : 'record');
  const top = flTalkCanAsk() ? `<button class="btn btn-sm fl-talk-fill" type="button" onclick="flTalkAsk('${cur.type}','${escJsAttr(cur.id)}')" title="${flMsg('ui.talk.request_tip', { noun }, "Ask someone to do a piece of work on this {{noun}}, with a date")}">${flMsg('ui.audit.action.request', null, "Request")}</button>`
    : _flTalkTeamLockHtml(cur.type, cur.id);
  const list = (cur.reqs || []).length ? cur.reqs.map(_flTalkReqRowHtml).join('')
    : flTalkTeam() ? '<p class="fl-talk-muted fl-talk-noreq">' + flMsg('ui.talk.no_noun_requests', { noun }, "No requests on this {{noun}} yet.") + '</p>' : '';
  return (top ? `<div class="fl-talk-reqtop">${top}</div>` : '') + (_flTalkNudgeOn() ? _flTalkNudgeHtml() : '') + list;
}
// The panel follows the page (Jun, 27 Oct: "comment box should update when view changes"): on another record it shows
// that record's discussion (and its tab). An unsent comment is kept per record
// and comes back when you return. Called by navigate() (js/router.js) after each render.
const _flTalkDrafts = new Map();   // 'type:id' → unsent text
function _flTalkKeepDraft() {
  const cur = _flTalkCtx.drawer, inp = document.getElementById('fl-talk-in-drawer');
  if (!cur || !inp) return;
  const k = `${cur.type}:${cur.id}`, v = inp.value || '';
  _flTalkDrafts.set(k, v.trim() ? v : "");   // empty = nothing kept
}
function flTalkFollowView(retry) {
  const cur = _flTalkCtx.drawer;
  if (!cur || !flPaneIsOpen(_flTalkPane)) return;
  const bar = document.querySelector('#content .fl-talk-bar');
  if (bar && bar.dataset.talkType === cur.type && bar.dataset.talkId === cur.id) return;
  if (!bar && !retry) { setTimeout(() => flTalkFollowView(true), 400); return; }   // a page still drawing its record
  // A page with no record (a list, the Dashboard) leaves the panel as it is: its tabs are the way back (29 Oct).
  if (!bar) return;
  _flTalkKeepDraft();
  const type = bar.dataset.talkType, id = bar.dataset.talkId;
  flTalkOpen(type, id).then(() => _flTalkPutDraft(type, id));
}
function _flTalkPutDraft(type, id) {
  const v = _flTalkDrafts.get(`${type}:${id}`), inp = document.getElementById('fl-talk-in-drawer');
  if (v && inp && !inp.value) { inp.value = v; inp.dispatchEvent(new Event('input')); }
}
function flTalkClose() { _flTalkKeepDraft(); flPaneClose(_flTalkPane); _flTalkCtx.drawer = null; _flTalkTabs.length = 0; }
async function _flTalkLoad(slot) {
  const cur = _flTalkCtx[slot]; if (!cur) return;
  const api = _flTalkApi();
  const [c, r] = await Promise.all([api.read('fl_comments', { entity_type: cur.type, entity_id: cur.id }),
    cur.type === 'request' ? Promise.resolve({ ok: true, rows: [] }) : api.read('fl_requests', { entity_type: cur.type, entity_id: cur.id }),
    _flTalkPeopleFor('', ''), _flTalkPeopleFor(cur.type, cur.id), _flTalkMembers()]);
  if (_flTalkCtx[slot] !== cur) return;
  const seenIds = cur.rows ? new Set(cur.rows.map(x => x.id)) : null;
  // The 20 s check (and a realtime echo) redraws only when something changed: a new, retracted or resolved row, or a request moved.
  const sig = c && c.ok ? c.rows.map(x => x.id + (x.retracted_at ? 'r' : '')).join() + '|' + ((r && r.ok ? r.rows : []).map(x => x.id + x.status + x.updated_at).join()) : null;
  if (sig && cur.sig === sig && !cur.repaint && document.getElementById(slot === 'req' ? 'fl-talk-req-thread' : 'fl-talk-body')) return;
  cur.repaint = false;
  cur.sig = sig;
  if (!seenIds) { if (!_flTalkInbox) await flTalkInboxRefresh(); cur.unread = _flTalkUnread().ids; }   // what was unread when you opened it
  cur.rows = c && c.ok ? c.rows : null; cur.reqs = r && r.ok ? r.rows : [];
  _flTalkNoteViews(cur.rows);
  if (FL_TALK_TYPES[cur.type] && FL_TALK_TYPES[cur.type].view && await _flTalkViewsCatchUp([{ type: cur.type, entityId: cur.id }])) flTalkViewSync();
  const fresh = seenIds && cur.rows ? new Set(cur.rows.filter(x => !seenIds.has(x.id)).map(x => x.id)) : null;
  const box = document.getElementById(slot === 'req' ? 'fl-talk-req-thread' : 'fl-talk-body');
  if (!box) { _flTalkCtx[slot] = null; return; }
  if (!cur.rows) { box.innerHTML = `<span class="fl-talk-muted">${esc(_flTalkErr(c))}</span>`; return; }
  if (slot === 'drawer') {
    const views = document.getElementById('fl-talk-views'), hasReq = _flTalkHasReqView(cur);
    if (!hasReq) cur.view = 'comments';
    if (views) { views.hidden = !hasReq; views.innerHTML = hasReq ? _flTalkViewsHtml(cur) : ''; }
    const comp = box.parentNode.querySelector('.fl-talk-compose, .fl-talk-foot'); if (comp) comp.hidden = cur.view === 'requests';
    box.classList.toggle('is-requests', cur.view === 'requests');
  }
  box.innerHTML = slot === 'drawer' && cur.view === 'requests' ? _flTalkRequestsHtml(cur)
    : (slot !== 'drawer' && cur.reqs.length ? `<div class="fl-talk-lh">${flMsg('ui.page.requests', null, "Requests")}</div>${cur.reqs.map(_flTalkReqRowHtml).join('')}` : '') + _flTalkThreadHtml(cur.rows.concat(_flTalkOutRows(cur)), fresh, slot, cur.unread);
  if (slot === 'drawer' && cur.view === 'requests') return;
  if (slot === 'drawer') {
    const firstNew = box.querySelector('.fl-talk-newline');
    if (!seenIds) { if (firstNew) firstNew.scrollIntoView({ block: 'start' }); else box.scrollTop = box.scrollHeight; }   // open at what you haven't read
    else if (fresh && fresh.size) {
      // Something arrived: follow it if you were at the bottom; otherwise say so without moving what you're reading.
      if (cur.atBottom !== false) box.scrollTop = box.scrollHeight; else _flTalkNewBelow(slot, box, fresh.size);
    }
    if (!box.dataset.watch) { box.dataset.watch = '1'; box.addEventListener('scroll', () => {
      const c2 = _flTalkCtx.drawer; if (c2) c2.atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
      if (box.scrollHeight - box.scrollTop - box.clientHeight < 60) { const n = document.getElementById('fl-talk-below'); if (n) n.remove(); }
    }); }
  }
  if (slot === 'drawer') _flTalkViewNote();
  const rb = document.getElementById('fl-talk-res-' + slot);
  if (rb) { rb.textContent = _flTalkResolved(cur.rows) ? flMsg('ui.talk.reopen', null, "Reopen") : flMsg('ui.talk.resolve', null, "Resolve"); rb.hidden = !cur.rows.some(x => x.kind === 'comment'); }   // nothing to resolve yet
  // What others wrote here counts as seen once shown (mentions, replies, the thread's news: 0202).
  const me = _flTalkMe(), seen = cur.rows.filter(x => x.kind === 'comment' && x.author !== me).slice(-200).map(x => 'c:' + x.id);
  if (seen.length) flTalkMarkSeen(seen);
}
function _flTalkReqRowHtml(x) {
  return `<a class="fl-talk-reqrow is-${esc(x.status)}" onclick="flTalkOpenRequest('${escJsAttr(x.id)}')"><span class="fl-talk-chip is-${esc(x.status)}">${esc(FL_TALK_STATUS[x.status])}</span>
    <span class="fl-talk-reqt"><b>${_flTalkReq(x)}</b> ${esc(x.title)}</span><span class="fl-talk-muted">${esc(_flTalkName(x.assignee))}${x.due ? ' · ' + flMsg('ui.talk.due_short', null, "due") + ' ' + esc(x.due) : ''}</span>${x.status === 'blocked' && x.blocked_reason ? `<span class="fl-talk-muted fl-talk-reqwhy">${flMsg('ui.talk.blocked_on', { why: esc(x.blocked_reason) }, "Blocked on: {{why}}")}</span>` : ''}</a>`;
}
// A record ID typed in a note or a comment (TEST-0133, BATCH-0128) opens that record (complaint sim, 21 Nov). Only
// IDs of records this person can see become links; the text is already escaped.
const _FL_TALK_UID_STORES = [['testResult', 'testResults'], ['batch', 'batches'], ['sample', 'samples'], ['formulation', 'formulations'], ['ingredient', 'ingredients'], ['project', 'projects']];
function _flTalkLinkUids(html) {
  // The longest ID that is a record wins: "BATCH-0230-A" (a derived batch) opened BATCH-0230 (11 Dec). Suffixes are
  // tried longest first and dropped one at a time; what's left over stays text.
  return String(html || '').replace(/\b[A-Z]{3,6}(?:-[A-Z]{2})?-\d{3,6}(?:-[A-Z0-9]{1,4})*\b/g, (whole) => {
    for (let m = whole; ; ) {
      for (const [type, store] of _FL_TALK_UID_STORES) {
        const rec = ((typeof db !== 'undefined' && db[store]) || []).find(x => x && x.uid === m);
        if (rec) return `<a class="fl-talk-uid" translate="no" onclick="_flTalkOpenRec('${type}','${escJsAttr(rec.id)}')" style="cursor:pointer;text-decoration:underline">${m}</a>` + whole.slice(m.length);
      }
      const cut = m.lastIndexOf('-');
      if (cut < 0 || !/^[A-Z]{3,6}(?:-[A-Z]{2})?-\d{3,6}/.test(m.slice(0, cut))) return whole;
      m = m.slice(0, cut);
    }
  });
}
function _flTalkBodyHtml(row) {
  let html = esc(row.body || '');
  const names = (row.mentions || []).map(_flTalkName).filter(n => n && n !== flMsg('ui.talk.someone', null, "someone")).sort((a, b) => b.length - a.length);
  names.forEach(n => { html = html.split('@' + esc(n)).join(`<span class="fl-talk-at">@${esc(n)}</span>`); });
  return _flTalkLinkUids(html).replace(/\n/g, '<br>');
}
function _flTalkNewBelow(slot, box, n) {
  let chip = document.getElementById('fl-talk-below');
  if (!chip) { box.insertAdjacentHTML('afterend', '<button type="button" id="fl-talk-below" class="fl-talk-below"></button>'); chip = document.getElementById('fl-talk-below'); }
  const total = (+chip.dataset.n || 0) + n; chip.dataset.n = String(total);
  chip.innerHTML = `<span aria-hidden="true">↓</span> ${total} new comment${total > 1 ? 's' : ''}`;
  chip.onclick = () => { box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' }); chip.remove(); };
}
function _flTalkThreadHtml(rows, fresh, slot, unread) {
  if (!rows.length) return `<div class="fl-talk-empty"><svg viewBox="0 0 48 40" width="44" height="37" aria-hidden="true"><path d="M5 5h30v19H19l-8 7v-7H5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M39 13h4v17h-5v6l-7-6H21v-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" opacity=".5"/></svg>
      ${_flTalkAlone() ? `<b>No one else here yet</b><span>Invite a colleague to discuss this with you.</span>${_flTalkInviteBtn()}`
        : slot === 'drawer' && _flTalkCtx.drawer && FL_TALK_TYPES[_flTalkCtx.drawer.type] && FL_TALK_TYPES[_flTalkCtx.drawer.type].view
          ? '<b>' + flMsg('ui.talk.empty_view_t', null, "No discussion on this view yet") + '</b><span>' + flMsg('ui.talk.empty_view_s', null, "Everyone who opens this shared view reads it. Ask about what you see, or type @ to bring someone in.") + '</span>'
          : '<b>' + flMsg('ui.talk.empty_t', null, "No discussion yet") + '</b><span>' + flMsg('ui.talk.empty_s', null, "Ask a question, note something, or type @ to bring someone in.") + '</span>'}</div>`;
  const me = _flTalkMe(), isNew = x => fresh && fresh.has(x.id), byId = new Map(rows.map(x => [x.id, x]));
  const canReply = slot && flTalkCanComment();
  const viewThread = slot === 'drawer' && !!(_flTalkCtx.drawer && /^view:/.test(_flTalkCtx.drawer.type || ''));
  let lined = false;
  // Dan, 29 Oct: one person's comments in a row are one group, like a chat: the name and time on the first, the avatar
  // beside the last (its corner the one that points at it), the rest fully rounded. A system line, the New line or an
  // hour's gap starts a new group.
  const lines = new Set(), firstUn = rows.find(x => unread && unread.has(x.id) && x.author !== me && x.kind === 'comment');
  if (firstUn) lines.add(firstUn.id);
  const lastMine = (rows.filter(x => x.kind === 'comment' && x.author === me).pop() || {}).id;
  const same = (a, b) => a && b && a.kind === 'comment' && b.kind === 'comment' && a.author === b.author && !lines.has(b.id)
    && (Date.parse(b.created_at) - Date.parse(a.created_at)) < 3600000;
  return (slot === 'drawer' ? '' : `<div class="fl-talk-lh">Comments</div>`) + rows.map((x, i) => {
    const un = !!(unread && unread.has(x.id) && x.author !== me);
    const line = un && !lined ? (lined = true, '<div class="fl-talk-newline"><span>New</span></div>') : '';
    const first = !same(rows[i - 1], x), last = !same(x, rows[i + 1]);
    if (x.kind !== 'comment') return `<div class="fl-talk-sys is-${x.kind}${isNew(x) ? ' is-new' : ''}">${x.kind === 'resolve'
      ? '<svg class="fl-rv-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>Resolved' : 'Reopened'} by ${_flTalkWhoHtml(x, true)} · ${esc(_flTalkAgo(x.created_at))}</div>`;
    const gone = !!x.retracted_at, mine = x.author === me, out = x.out;   // out: still sending, or failed (Dan, 29 Oct)
    const to = x.reply_to && byId.get(x.reply_to);
    // Delete: your own comment, for 5 minutes after it was sent (Dan, 29 Oct; the link goes when the time is up).
    const delLeft = mine && !gone && !out ? FL_TALK_DELETE_MS - (Date.now() - Date.parse(x.created_at)) : 0;
    if (delLeft > 0) setTimeout(() => document.querySelectorAll(`.fl-talk-c[data-cid="${CSS.escape(x.id)}"] .fl-talk-retract`).forEach(a => a.remove()), delLeft);
    const sent = mine && !out && _flTalkSent.has(x.id) && x.id === lastMine;
    return `${line}<div class="fl-talk-c${gone ? ' is-retracted' : ''}${mine ? ' is-mine' : ''}${out ? ` is-out is-${out}` : ''}${isNew(x) && !mine ? ' is-new' : ''}${un ? ' is-unread' : ''}${first ? ' is-first' : ' is-cont'}${last ? ' is-last' : ''}" data-cid="${esc(x.id)}">
        ${last ? _flTalkAvatar(x.author_name || x.author_email, x.author) : '<span class="fl-talk-av-gap" aria-hidden="true"></span>'}
        <div class="fl-talk-c-main" title="${first || out ? '' : esc(_flTalkWhen(x.created_at))}">
          <div class="fl-talk-c-head">${first ? `<b>${_flTalkWhoHtml(x)}</b><span class="fl-talk-muted" title="${esc(_flTalkWhen(x.created_at))}">${out ? '' : esc(_flTalkAgo(x.created_at))}</span>` : ''}
            ${x.context && x.context.tab && slot === 'drawer' && !gone ? `<a class="fl-talk-tabchip" onclick="flTalkOpenTab('${escJsAttr(x.context.tab)}')" title="Written on this tab: show it">on ${esc(_flTalkTabLabel(x.context.tab))}</a>` : ''}${x.context && x.context.screen && FL_TALK_VIEW_PAGES[x.context.screen.kind] && !gone ? `<a class="fl-talk-tabchip fl-talk-screenchip" onclick="flTalkOpenScreen('${slot}','${escJsAttr(x.id)}')" title="Written while looking at ${esc(FL_TALK_VIEW_PAGES[x.context.screen.kind])}: open that screen">from ${esc(FL_TALK_VIEW_PAGES[x.context.screen.kind])} · open</a>` : ''}
            <span class="fl-talk-c-acts">${!gone && !out && canReply ? `<a class="fl-talk-reply" onclick="flTalkReplyTo('${slot}','${escJsAttr(x.id)}')" title="Answer this comment: it's shown with yours, and ${esc(_flTalkWho(x, true))} hears of it">Reply</a>` : ''}
            ${delLeft > 0 ? `<a class="fl-talk-retract" onclick="flTalkRetract('${escJsAttr(x.id)}')" title="Delete it for everyone (for 5 minutes after sending)">Delete</a>` : ''}</span></div>
          ${to && !gone ? `<a class="fl-talk-quote" onclick="_flTalkJump('${escJsAttr(to.id)}', this)" title="Show the comment this answers"><span aria-hidden="true">↳</span> <b>${_flTalkWhoHtml(to)}</b>: ${esc(to.retracted_at ? '(unsent)' : String(to.body || '').slice(0, 120))}${!to.retracted_at && String(to.body || '').length > 120 ? '…' : ''}</a>` : ''}
          <div class="fl-talk-c-body">${gone ? `<span class="fl-talk-unsent">${mine ? 'You' : esc(_flTalkWho(x))} unsent a message.</span>` : _flTalkBodyHtml(x)}</div>
          ${/* Jun, 4 Nov ("how does Dan get back to check 1?"): every comment on a view shows the screen it was written on,
               under its text (a run of one person's comments hides their header until hovered). No screen kept = the
               view as shared, which is what was on screen. */ ''}
          ${viewThread && slot === 'drawer' && !gone && !out ? `<a class="fl-talk-saw" onclick="flTalkShowViewState('${escJsAttr(x.id)}')" title="${x.context && x.context.view ? 'Put the screen back as it was when this was written' : 'Written on the view as shared: put the screen back that way'}">◱ as ${mine ? 'you' : 'they'} saw it</a>` : ''}
        </div>
        ${out === 'failed' ? `<span class="fl-talk-fail"><button type="button" class="fl-talk-fail-btn" onclick="flTalkRetry('${escJsAttr(x.id)}')" title="Not sent. Send it again" aria-label="Not sent. Send it again">!</button>
          <button type="button" class="fl-talk-fail-del" onclick="flTalkDropOut('${escJsAttr(x.id)}')" title="Delete this message">Delete</button></span>` : ''}
      </div>${out === 'sending' ? '' : sent ? '<div class="fl-talk-sent">✓ Sent</div>' : ''}`;
  }).join('');
}
// Jun, 27 Oct: a Pro owner on their own has no one to @mention, so the thread offers the invite (proOpenInviteWindow).
function _flTalkAlone() {
  const ws = _flTalkApi() && _flTalkApi().ws(), l = _flTalkPeople.get(`${ws}|`);
  return !!(l && !l.some(p => p.id !== _flTalkMe()));
}
function _flTalkInviteBtn() {
  return typeof window.proOpenInviteWindow === 'function'
    ? '<button class="btn btn-secondary btn-sm fl-talk-invite" type="button" onmousedown="event.preventDefault()" onclick="flTalkClose();proOpenInviteWindow(event)">Invite a colleague</button>' : '';
}
// ---- Where on the record (0202; Jun, 27 Oct: "embed which tab in the comment so view opens in the right tab") ----
// A tab's name without its count ("Versions (4)" → "Versions").
// A tab's stable key: data-tab, else the key its onclick passes (ingTabClick('safety')), else its name. Browser translation
// changes the name, never the key, so a comment written in English opens the right tab on a translated page.
function _flTalkTabKey(el) {
  if (!el) return '';
  if (el.dataset && el.dataset.tab) return el.dataset.tab;
  const m = /\(\s*'([\w-]+)'/.exec(el.getAttribute('onclick') || '');
  return m ? m[1] : _flTalkTabName(el);
}
function _flTalkTabName(el) { return String((el && el.textContent) || '').replace(/\s+/g, ' ').trim().replace(/\s*\(?\d+\)?$/, '').trim(); }
// The tab open on the page, when the page is the record this thread is on; else none (a request, another page).
// A record's comment: the record's tab when its page is on screen; written from an analysis page instead (the panel stays
// on the thread while you work in Stability, Compare…), that screen, so readers can open it (Jun, 13 Nov; 0249 keeps it
// unless it names another restricted project's records).
function _flTalkRecordContext(type, id) {
  const tab = _flTalkActiveTab(type, id), scr = tab ? null : _flTalkScreenNow();
  return tab || scr ? Object.assign({}, tab ? { tab } : {}, scr ? { screen: scr } : {}) : null;
}
function _flTalkScreenNow() {
  const trig = document.querySelector('#topbar-actions .fl-sv-trigger[data-sv-kind]'), kind = trig && trig.dataset.svKind;
  if (!kind || !FL_TALK_VIEW_KINDS[kind] || typeof flSvSnapshot !== 'function') return null;
  const settings = flSvSnapshot(kind);
  return settings && typeof settings === 'object' && JSON.stringify(settings).length <= 16000 ? { kind, settings } : null;
}
// "from Stability · open": that page, with the screen the comment was written on.
function flTalkOpenScreen(slot, cid) {
  const cur = _flTalkCtx[slot], row = cur && (cur.rows || []).find(x => x.id === cid), sc = row && row.context && row.context.screen;
  if (!sc || typeof flSvApplySnapshot !== 'function') return;
  const route = FL_TALK_VIEW_KINDS[sc.kind], put = () => flSvApplySnapshot(sc.kind, sc.settings, '');
  if (route && typeof currentView !== 'undefined' && currentView !== route) { navigate(route); setTimeout(put, 350); } else put();
}
function _flTalkActiveTab(type, id) {
  if (type === 'request' || !document.querySelector(`#content .fl-talk-bar[data-talk-type="${CSS.escape(type)}"][data-talk-id="${CSS.escape(id)}"]`)) return null;
  const t = document.querySelector('#content .tabs .tab.active');
  const key = t && _flTalkTabKey(t);
  return key ? key.slice(0, 60) : null;
}
// The tab's name as the page shows it now (translated with the page, if it is); the key, capitalised, when it's gone.
function _flTalkTabLabel(tab) {
  const want = String(tab || '').toLowerCase();
  const t = [...document.querySelectorAll('#content .tabs .tab')].find(x => _flTalkTabKey(x).toLowerCase() === want || _flTalkTabName(x).toLowerCase() === want);
  return t ? _flTalkTabName(t) : String(tab || '').replace(/^./, c => c.toUpperCase());
}
// "on Overview": that tab of the thread's record. From another page (the panel stays on the thread while you work in
// Stability…), the record first, then the tab (Jun, 13 Nov: the link did nothing there).
function flTalkOpenTab(tab) {
  const cur = _flTalkCtx.drawer; if (!cur) return;
  const here = !!document.querySelector(`#content .fl-talk-bar[data-talk-type="${CSS.escape(cur.type)}"][data-talk-id="${CSS.escape(cur.id)}"]`);
  if (here) { _flTalkShowTab(tab); return; }
  flTalkGoTo(cur.type, cur.id, tab);
}
function _flTalkShowTab(tab) {
  if (!tab) return false;
  const want = String(tab).toLowerCase();   // a key ('composition'), or a name stored before keys ('Composition')
  const t = [...document.querySelectorAll('#content .tabs .tab')].find(x => _flTalkTabKey(x).toLowerCase() === want || _flTalkTabName(x).toLowerCase() === want);
  if (t && !t.classList.contains('active')) t.click();
  return !!t;
}
// Open a record at the tab a comment was written on, with its discussion beside it (the chip, the bell, Discussions).
function flTalkGoTo(type, id, tab, cid) {
  try { closeModal(); } catch (_) {}
  if (typeof flForYouClose === 'function') flForYouClose();
  const land = () => { if (!cid) return; const b = document.getElementById(type === 'request' ? 'fl-talk-req-thread' : 'fl-talk-body'), c = b && b.querySelector(`.fl-talk-c[data-cid="${CSS.escape(cid)}"]`); if (c) _flTalkJump(cid, c);
    _flTalkReplyOnArrive(type === 'request' ? 'req' : 'drawer', cid); };
  if (type === 'request') { flTalkOpenRequest(id).then(land); return; }
  const T = FL_TALK_TYPES[type]; if (!T) return;
  const here = !!document.querySelector(`#content .fl-talk-bar[data-talk-type="${CSS.escape(type)}"][data-talk-id="${CSS.escape(id)}"]`);
  if (!here) _flTalkNav(type, id);
  // A view's page is drawn by the time _flTalkNav returns: its thread is fetched at once (Jun, 4 Nov: loading a view
  // from a comment was slow; this wait was 0.35 s of it). A record's page keeps its moment to settle.
  setTimeout(async () => {
    if (typeof currentView !== 'undefined' && currentView !== T.route) return;   // moved on meanwhile: don't open it over another page
    _flTalkShowTab(tab); if (!_flTalkCtx.drawer || _flTalkCtx.drawer.id !== id) await flTalkOpen(type, id); land();
    if (T.view) _flTalkLandView(cid);
  }, here || T.view ? 0 : 350);
}

// ---- A shared view's discussion (VT, 0225) ----
// While a shared view is on screen (js/saved-views.js flSvCurrentShared), its Discussion bar sits at the top of the
// analysis page and the top bar's Discuss button with it, as on a record. A page that redraws its content or top bar
// gets the same bar (and button) back.
let _flTalkViewBar = null, _flTalkViewObs = null;
function _flTalkViewOnScreen() {
  const trig = document.querySelector('#topbar-actions .fl-sv-trigger[data-sv-kind]'), kind = trig && trig.dataset.svKind;
  if (!kind || !FL_TALK_TYPES['view:' + kind] || typeof flSvCurrentShared !== 'function') return null;
  const v = flSvCurrentShared(kind);
  return v ? { type: 'view:' + kind, kind, v } : null;
}
function flTalkViewSync() {
  const c = document.getElementById('content'); if (!c) return;
  const on = flTalkOn() ? _flTalkViewOnScreen() : null;
  const old = c.querySelector(':scope > .fl-talk-bar[data-talk-type^="view:"]');
  if (!on) {
    if (old) { old.remove(); _flTalkTopbarBtn('', '', false); }
    _flTalkViewBar = null;
    _flTalkShareBtn();
    return;
  }
  const same = (b) => b && b.dataset.talkType === on.type && b.dataset.talkId === on.v.id;
  if (same(old)) { _flTalkViewBtnBack(); return; }
  if (old) old.remove();
  if (same(_flTalkViewBar)) c.prepend(_flTalkViewBar);
  else { c.insertAdjacentHTML('afterbegin', flTalkBarHtml(on.type, on.v)); _flTalkViewBar = c.firstElementChild; }
  _flTalkViewBtnBack();
  if (!_flTalkViewObs && typeof MutationObserver === 'function') {
    _flTalkViewObs = new MutationObserver(() => { if (_flTalkViewBar && (!_flTalkViewBar.isConnected || !document.querySelector('#topbar-actions .fl-talk-tb'))) flTalkViewSync(); });
    _flTalkViewObs.observe(c, { childList: true });
    const tb = document.getElementById('topbar-actions'); if (tb) _flTalkViewObs.observe(tb, { childList: true });
  }
  if (_flTalkCtx.drawer && flPaneIsOpen(_flTalkPane)) flTalkFollowView(true);   // the panel follows, as it does between records
}
// No shared view on screen (Jun, 4 Nov): Discuss still shows, for whoever may share, and shares the screen first.
function _flTalkShareKind() {
  const trig = document.querySelector('#topbar-actions .fl-sv-trigger[data-sv-kind]'), kind = trig && trig.dataset.svKind;
  return kind && FL_TALK_TYPES['view:' + kind] ? kind : null;
}
function _flTalkShareBtn() {
  const tb = document.getElementById('topbar-actions'), kind = _flTalkShareKind();
  if (!tb || !kind || !flTalkOn() || !flTalkCanComment() || tb.querySelector('.fl-talk-tb')) return;
  const inf = typeof flSharedViewsInfo === 'function' ? flSharedViewsInfo() : {};
  if (!inf.on || !inf.canShare) return;
  _flTalkTbPut(tb, `<button class="btn btn-secondary fl-talk-tb fl-talk-tb-share" type="button" onclick="flTalkShareToDiscuss('${escJsAttr(kind)}')" title="Discuss this view with the workspace: it is shared first, under a name, so everyone can open what you're talking about">
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg><span class="tb-cta-label">&nbsp;${flMsg('ui.talk.discuss', null, "Discuss")}</span></button>`);
  if (!_flTalkViewObs && typeof MutationObserver === 'function') {   // the page redraws its top bar: the button comes back
    _flTalkViewObs = new MutationObserver(() => { if (_flTalkViewBar ? (!_flTalkViewBar.isConnected || !document.querySelector('#topbar-actions .fl-talk-tb')) : !document.querySelector('#topbar-actions .fl-talk-tb')) flTalkViewSync(); });
    const c = document.getElementById('content'); if (c) _flTalkViewObs.observe(c, { childList: true });
    _flTalkViewObs.observe(tb, { childList: true });
  }
}
// A Discuss button for a page's own header where the top bar is out of sight (DOE's full screen, Jun 4 Nov): opens the
// shared view's discussion when one is on screen, else shares the screen first, as the top bar's button does.
// Decided on click, so a header drawn before sharing still does the right thing.
function flTalkDiscussBtnHtml(kind, cls) {
  if (!flTalkOn() || !FL_TALK_TYPES['view:' + kind]) return '';
  const inf = typeof flSharedViewsInfo === 'function' ? flSharedViewsInfo() : {};
  const on = typeof flSvCurrentShared === 'function' && flSvCurrentShared(kind);
  if (!on && !(inf.on && inf.canShare && flTalkCanComment())) return '';
  return `<button class="btn btn-secondary btn-sm ${cls || ''}" type="button" onclick="flTalkDiscussHere('${escJsAttr(kind)}')" data-tip="${on ? 'This shared view’s discussion' : 'Discuss this view with the workspace: it is shared first, under a name'}">
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" style="vertical-align:-2px"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg> ${flMsg('ui.talk.discuss', null, "Discuss")}</button>`;
}
function flTalkDiscussHere(kind) {
  const on = typeof flSvCurrentShared === 'function' && flSvCurrentShared(kind);
  if (on) flTalkOpen('view:' + kind, on.id); else flTalkShareToDiscuss(kind);
}
function flTalkShareToDiscuss(kind) {
  if (typeof flSvShareDialog !== 'function') return;
  flSvShareDialog(kind, (id) => { flTalkViewSync(); flTalkOpen('view:' + kind, id); });
}
// The top bar was redrawn (the view re-rendered): its Discuss button again, while the bar is still empty.
function _flTalkViewBtnBack() {
  const b = _flTalkViewBar;
  if (b && b.isConnected && b.dataset.loaded && b.classList.contains('is-empty') && !document.querySelector('#topbar-actions .fl-talk-tb')) _flTalkTopbarBtn(b.dataset.talkType, b.dataset.talkId, true);
}
// The same settings whatever their keys' order (the server keeps JSON with its keys reordered).
function _flTalkCanon(x) {
  if (Array.isArray(x)) return '[' + x.map(_flTalkCanon).join(',') + ']';
  if (x && typeof x === 'object') return '{' + Object.keys(x).filter(k => x[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + _flTalkCanon(x[k])).join(',') + '}';
  return JSON.stringify(x === undefined ? null : x);
}
// VT-4: what the person was looking at, when it isn't the view as shared: the screen's settings (at most 16 KB).
function _flTalkViewContext(type, id) {
  const T = FL_TALK_TYPES[type], on = _flTalkViewOnScreen();
  if (!T || !on || on.type !== type || on.v.id !== id || typeof flSvSnapshot !== 'function') return null;
  const now = flSvSnapshot(T.view);
  if (!now) return null;
  const j = JSON.stringify(now);
  const norm = (x) => (typeof flSvNormalize === 'function' ? flSvNormalize(T.view, x) : x);
  const was = norm(flSvSharedSettings(T.view, on.v));
  // A kind that fills in its unset settings compares in full; one that doesn't ignores what an older view never recorded.
  const full = typeof flSvCanNormalize === 'function' && flSvCanNormalize(T.view);
  return j.length <= 16000 && _flTalkCanon(full ? norm(now) : _flTalkKeysOf(now, was)) !== _flTalkCanon(was) ? { view: now } : null;
}
// The screen's settings narrowed to the keys the view has (inside objects too): a setting a view saved before it
// existed isn't a difference (Jun, 4 Nov: an older DOE view and Design Space's scope). Arrays compare whole.
function _flTalkKeysOf(now, was) {
  if (!now || !was || typeof now !== 'object' || typeof was !== 'object' || Array.isArray(now) || Array.isArray(was)) return now;
  const out = {};
  Object.keys(was).forEach(k => { if (k in now) out[k] = _flTalkKeysOf(now[k], was[k]); });
  return out;
}
// Above the box, on a view whose screen has been changed: what a comment will carry (VT-4).
function _flTalkViewNote() {
  const n = document.getElementById('fl-talk-viewnote'), cur = _flTalkCtx.drawer; if (!n || !cur) return;
  const T = FL_TALK_TYPES[cur.type], on = T && T.view ? _flTalkViewOnScreen() : null;
  const here = on && on.type === cur.type && on.v.id === cur.id;
  const ctx = here ? _flTalkViewContext(cur.type, cur.id) : null;
  // Jun, 4 Nov: a banner inside the box, dismissible. Dismissed stays dismissed for this screen; another change brings it back.
  n.dataset.key = ctx ? `${cur.type}:${cur.id}|${_flTalkCanon(ctx.view)}` : '';
  // Jun, 13 Nov: after "as they saw it" the screen is a comment's own on purpose, so not a warning: say whose it is.
  const key = ctx ? _flTalkCanon(ctx.view) : '';
  const seen = ctx && (cur.rows || []).filter(x => x.kind === 'comment' && !x.retracted_at && x.context && x.context.view
    && _flTalkCanon(x.context.view) === key).pop();
  n.classList.toggle('is-seen', !!seen);
  const t = n.querySelector('.fl-talk-viewnote-t');
  if (t) t.textContent = seen
    ? `You\u2019re seeing this as ${_flTalkWho(seen, true)} saw it, not the view as shared. A comment now keeps this screen too.`
    : 'Your screen differs from the view as shared. Your comment keeps what you see: others get an \u201cas you saw it\u201d link.';
  n.hidden = !ctx || n.dataset.key === _flTalkViewNoteOff;
}
let _flTalkViewNoteOff = '';
// "Back to the view" (Jun, 4 Nov: so a changed screen is never a worry): the shared view applied again, as shared.
function flTalkViewMatch() {
  const cur = _flTalkCtx.drawer, T = cur && FL_TALK_TYPES[cur.type];
  if (!T || !T.view || typeof flSvLoadShared !== 'function' || !T.find(cur.id)) return;
  const on = _flTalkViewOnScreen();
  if (on && on.type === cur.type && on.v.id === cur.id) flSvLoadShared(T.view, cur.id); else _flTalkNav(cur.type, cur.id);   // elsewhere: to its page, loaded
  setTimeout(() => { _flTalkViewNote(); const inp = document.getElementById('fl-talk-in-drawer'); if (inp) inp.focus(); }, 300);
}
// Jun, 4 Nov: the banner follows the screen. Any click, pick or typing on the page (a plot tab, an axis, a filter) is
// checked a moment later, so it shows when the screen leaves the view and goes when it matches again. Only while a
// view's thread is open with its box; capture phase, so a control that stops its event is still seen.
let _flTalkViewNoteT = 0;
function _flTalkViewNoteSoon() {
  if (!document.getElementById('fl-talk-viewnote')) return;
  clearTimeout(_flTalkViewNoteT); _flTalkViewNoteT = setTimeout(_flTalkViewNote, 250);
}
if (typeof document !== 'undefined' && document.addEventListener) ['pointerup', 'change', 'input', 'keyup'].forEach(e => document.addEventListener(e, _flTalkViewNoteSoon, true));
function flTalkViewNoteDismiss() {
  const n = document.getElementById('fl-talk-viewnote'); if (!n) return;
  _flTalkViewNoteOff = n.dataset.key || ''; n.hidden = true;
  const inp = document.getElementById('fl-talk-in-drawer'); if (inp) inp.focus();
}
// Jun, 4 Nov: Maria wrote on "All parameters"; Dan, following her mention, saw the view as shared (Viscosity trend).
// Arriving from a comment puts the screen as its writer saw it: that comment, else the newest one by someone else
// that kept its screen. The chip stays for going back to it later.
function _flTalkLandView(cid) {
  const cur = _flTalkCtx.drawer; if (!cur || !cur.rows) return;
  const me = _flTalkMe(), has = (x) => x && x.kind === 'comment' && !x.retracted_at && x.context && x.context.view;
  const row = (cid && cur.rows.find(x => x.id === cid && has(x))) || cur.rows.filter(x => has(x) && x.author !== me).pop();
  if (row) flTalkShowViewState(row.id);   // the view itself is on screen by now (_flTalkNav); no wait
}
// "as they saw it": the view (loaded if it isn't), then the screen as the comment's writer had it.
function flTalkShowViewState(cid) {
  const cur = _flTalkCtx.drawer, row = cur && (cur.rows || []).find(x => x.id === cid), T = cur && FL_TALK_TYPES[cur.type];
  if (!row || !T || !T.view) return;
  const v = T.find(cur.id);
  if (!v) { toast('This view is no longer shared, so it can’t be put back on screen.'); return; }
  if (!row.context || !row.context.view) { flTalkViewMatch(); return; }   // written on the view as shared
  const put = () => { if (typeof flSvApplySnapshot === 'function' && flSvApplySnapshot(T.view, row.context.view, v.name)) { if (typeof flTalkViewSync === 'function') flTalkViewSync(); } };
  const on = _flTalkViewOnScreen();
  if (on && on.type === cur.type && on.v.id === cur.id) { put(); return; }
  _flTalkNav(cur.type, cur.id);
  setTimeout(put, 350);
}
// A link to a view's thread (the morning email's #scan/<view id>): the shared list loads a moment after sign-in.
function flTalkOpenViewLink(id, tries) {
  const k = Object.keys(FL_TALK_VIEW_KINDS).find(k => FL_TALK_TYPES['view:' + k].find(id));
  if (k) { flTalkGoTo('view:' + k, id, ''); return; }
  if ((tries || 0) < 20) { setTimeout(() => flTalkOpenViewLink(id, (tries || 0) + 1), 500); return; }
  toast('That view is no longer shared. Its discussion is kept in Projects › Discussions.');
}

// ---- Reply (0202; Jun, 27 Oct) ----
const _flTalkReply = {};   // slot → the comment id being answered, or null
// Jun, 13 Nov: arriving FROM a comment (a mention, a request, the inbox) you came to answer it, so the box starts as a
// reply to it, with its × to post a new comment instead. Only someone else's live comment, and only where you may write.
function _flTalkReplyOnArrive(slot, cid) {
  const cur = _flTalkCtx[slot], to = cid && cur && (cur.rows || []).find(x => x.id === cid);
  if (!to || to.kind !== 'comment' || to.retracted_at || to.author === _flTalkMe()) return;
  if (!document.getElementById('fl-talk-in-' + slot) || !flTalkCanComment()) return;
  if (_flTalkReply[slot]) return;   // already answering something: leave it
  flTalkReplyTo(slot, cid);
}
function flTalkReplyTo(slot, cid) {
  const cur = _flTalkCtx[slot], line = document.getElementById('fl-talk-replying-' + slot);
  _flTalkReply[slot] = cid || null;
  if (line) {
    const to = cid && cur && (cur.rows || []).find(x => x.id === cid);
    line.hidden = !to;
    line.innerHTML = to ? `<span aria-hidden="true">↳</span> Replying to <b>${_flTalkWhoHtml(to)}</b>: <q>${esc(String(to.body || '').slice(0, 90))}${String(to.body || '').length > 90 ? '…' : ''}</q>
      <button type="button" class="fl-talk-replying-x" onclick="flTalkReplyTo('${slot}', null)" aria-label="Not a reply" title="Post it as a new comment instead">×</button>` : '';
  }
  if (cid) { const ta = document.getElementById('fl-talk-in-' + slot); if (ta) ta.focus(); }
}
function _flTalkJump(cid, from) {
  const box = from && from.closest('.fl-talk-body, #fl-talk-req-thread'), el = box && box.querySelector(`.fl-talk-c[data-cid="${CSS.escape(cid)}"]`);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  el.classList.remove('is-flash'); void el.offsetWidth; el.classList.add('is-flash');
}
// Under the box (Dan, 29 Oct): just "AI can read this" while the owner lets the AI assistant and MCP read discussions (0204).
function _flTalkAiNoteHtml() {
  return flTalkToAi() ? '<span class="fl-talk-aichip" title="The workspace\u2019s AI assistant and MCP can read this discussion (the owner\u2019s setting, Settings \u203a Security).">' + flMsg('ui.talk.ai_note', null, "AI can read this") + '</span>' : '';
}
function _flTalkResolved(rows) { const last = (rows || []).filter(x => x.kind !== 'comment').pop(); return !!(last && last.kind === 'resolve'); }

// ---- The composer and its @ picker ----
function _flTalkComposerHtml(slot) {
  // Dan, 29 Oct: a grey box with no outline that starts one line high and grows as you type, the send button inside it,
  // a finished @name blue and removed whole by Backspace. Enter sends; Shift+Enter is a new line.
  return `<div class="fl-talk-compose">
      <div class="fl-talk-pick" id="fl-talk-pick-${slot}" hidden></div>
      <div class="fl-talk-replying" id="fl-talk-replying-${slot}" hidden></div>
      <div class="fl-talk-field">${slot === 'drawer' ? `<div class="fl-talk-viewnote" id="fl-talk-viewnote" role="status" hidden><i class="fl-warn" aria-hidden="true"></i><span><span class="fl-talk-viewnote-t">Your screen differs from the view as shared. Your comment keeps what you see: others get an “as you saw it” link.</span> <button type="button" class="fl-talk-viewnote-back" onclick="flTalkViewMatch()" title="Put the screen back as the view was shared">Back to the view</button></span><button type="button" class="fl-talk-viewnote-x" onclick="flTalkViewNoteDismiss()" title="Dismiss" aria-label="Dismiss">✕</button></div>` : ''}
        <div class="fl-talk-field-in"><div class="fl-talk-hl" id="fl-talk-hl-${slot}" aria-hidden="true"></div>
          <textarea id="fl-talk-in-${slot}" rows="1" maxlength="4000" placeholder="${flMsg('ui.talk.composer_ph', null, "@ to mention")}" aria-label="Write a comment"></textarea></div>
        <button class="fl-talk-send" type="button" onclick="flTalkPost('${slot}')" title="${flMsg('ui.talk.send_title', null, "Send (Enter)")}" aria-label="${flMsg('ui.test.send', null, "Send")}"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M8 13V3.5M3.8 7.6L8 3.4l4.2 4.2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      </div>
      <div class="fl-talk-actions"><span class="fl-talk-aud">${_flTalkAiNoteHtml()}</span>
        <button class="btn btn-sm fl-talk-fill" type="button" id="fl-talk-res-${slot}" onclick="flTalkResolve('${slot}')">Resolve</button></div>
    </div>`;
}
// The finished @names in the box: picked ones, and any typed out in full that name someone who can see it. [start, end).
function _flTalkMentionSpans(slot, type, id, text) {
  const names = new Set((_flTalkPicked[slot] || new Map()).keys());
  (_flTalkPeople.get(`${_flTalkApi() ? _flTalkApi().ws() : ''}|${type}:${id}`) || []).forEach(p => p.name && names.add(p.name));
  const out = [];
  [...names].sort((a, b) => b.length - a.length).forEach(n => {
    const at = '@' + n;
    for (let i = text.indexOf(at); i >= 0; i = text.indexOf(at, i + at.length)) {
      const end = i + at.length;
      if (/[\w]/.test(text[end] || '')) continue;   // "@Ann" inside "@Anna"
      if (!out.some(r => i < r[1] && end > r[0])) out.push([i, end]);
    }
  });
  return out.sort((a, b) => a[0] - b[0]);
}
const _flTalkPicked = {};   // slot → Map(name → id)
function _flTalkComposerWire(slot, type, id) {
  const ta = document.getElementById('fl-talk-in-' + slot), pick = document.getElementById('fl-talk-pick-' + slot);
  if (!ta || !pick) return;
  _flTalkPicked[slot] = new Map();
  // The send button turns blue once there's something to post (one blue button, Jun, 27 Oct).
  const send = ta.closest('.fl-talk-compose') && ta.closest('.fl-talk-compose').querySelector('.fl-talk-send');
  const hl = document.getElementById('fl-talk-hl-' + slot);
  const paint = () => {
    if (send) send.classList.toggle('is-ready', ta.value !== '');
    ta.style.height = 'auto'; ta.style.height = (ta.scrollHeight + (ta.offsetHeight - ta.clientHeight)) + 'px';   // one line, growing to the CSS max-height
    if (!hl) return;
    const v = ta.value, spans = _flTalkMentionSpans(slot, type, id, v);
    let html = '', at = 0;
    spans.forEach(([a, b]) => { html += esc(v.slice(at, a)) + `<span class="fl-talk-hl-at">${esc(v.slice(a, b))}</span>`; at = b; });
    hl.innerHTML = html + esc(v.slice(at)) + '\u200b';   // the zero-width space keeps a last empty line's height
    hl.scrollTop = ta.scrollTop;
  };
  ta.addEventListener('input', paint); ta.addEventListener('scroll', () => { if (hl) hl.scrollTop = ta.scrollTop; });
  paint();
  let sel = 0, list = [];
  const query = () => { const m = /(^|\s)@([^\s@]{0,40})$/.exec(ta.value.slice(0, ta.selectionStart)); return m ? m[2] : null; };
  const draw = async () => {
    const q = query();
    if (q === null) { pick.hidden = true; return; }
    const people = await _flTalkPeopleFor(type, id), me = _flTalkMe();
    list = people.filter(p => p.id !== me && p.name.toLowerCase().includes(q.toLowerCase())).slice(0, 8);
    sel = Math.min(sel, Math.max(0, list.length - 1));
    pick.innerHTML = list.length ? list.map((p, i) => `<div class="fl-talk-pi${i === sel ? ' is-sel' : ''}" data-i="${i}"><b>${esc(p.name)}</b> <span class="fl-talk-muted">${esc(p.email || '')}</span></div>`).join('')
      : _flTalkAlone() ? `<div class="fl-talk-pi fl-talk-pi-invite"><span class="fl-talk-muted">No one else in this workspace yet.</span>${_flTalkInviteBtn()}</div>`
      : '<div class="fl-talk-pi fl-talk-muted">Nobody else who can see this matches</div>';
    pick.hidden = false;
  };
  const choose = (p) => {
    if (!p) return;
    const at = ta.selectionStart, before = ta.value.slice(0, at).replace(/@([^\s@]{0,40})$/, '@' + p.name + ' ');
    ta.value = before + ta.value.slice(at);
    ta.selectionStart = ta.selectionEnd = before.length;
    _flTalkPicked[slot].set(p.name, p.id);
    pick.hidden = true; ta.focus(); paint();
  };
  ta.addEventListener('input', () => { sel = 0; draw(); });
  ta.addEventListener('keydown', e => {
    if (!pick.hidden && list.length) {
      if (e.key === 'ArrowDown') { sel = (sel + 1) % list.length; draw(); e.preventDefault(); return; }
      if (e.key === 'ArrowUp') { sel = (sel - 1 + list.length) % list.length; draw(); e.preventDefault(); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { choose(list[sel]); e.preventDefault(); return; }
    }
    if (e.key === 'Escape') { if (!pick.hidden) pick.hidden = true; else if (_flTalkReply[slot]) flTalkReplyTo(slot, null); }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); flTalkPost(slot); return; }
    // A finished @name goes in one Backspace (or Delete from its start), like a chip.
    if ((e.key === 'Backspace' || e.key === 'Delete') && ta.selectionStart === ta.selectionEnd) {
      const c = ta.selectionStart, r = _flTalkMentionSpans(slot, type, id, ta.value).find(([a, b]) => e.key === 'Backspace' ? c > a && c <= b : c >= a && c < b);
      if (r) { e.preventDefault(); ta.setRangeText('', r[0], r[1], 'start'); ta.dispatchEvent(new Event('input')); }
    }
  });
  pick.addEventListener('mousedown', e => { const it = e.target.closest('[data-i]'); if (it) { e.preventDefault(); choose(list[+it.dataset.i]); } });
}
// The @names still in the text: picked ones by id; one typed by hand that names a member who can't see it is refused
// here with why (2B-7), as the server would.
async function _flTalkMentions(slot, text) {
  const cur = _flTalkCtx[slot], ids = [], blocked = [];
  const people = await _flTalkPeopleFor(cur.type, cur.id), everyone = await _flTalkPeopleFor('', '');
  const names = [...new Set(everyone.map(p => p.name))].sort((a, b) => b.length - a.length);
  text = _flTalkMentionNames(text, names);
  let rest = text;
  names.forEach(n => {
    if (!rest.includes('@' + n)) return;
    rest = rest.split('@' + n).join('');
    const p = people.find(x => x.name === n);
    if (p) ids.push(p.id); else blocked.push(n);
  });
  (_flTalkPicked[slot] || new Map()).forEach((id, n) => { if (text.includes('@' + n) && !ids.includes(id)) ids.push(id); });
  return { ids, blocked, text };
}
// Jun, 4 Nov: "@dan take a look" went out unmentioned (only "@Dan Liu", picked or typed exactly, counted). A typed
// @name in any case, or one word of a name ("@dan", "@chen") that only one person's name has, becomes their full name.
// Two people share the word: left as typed. Not inside a word (an email address).
function _flTalkMentionNames(text, names) {
  const low = names.map(n => [n, n.toLowerCase(), n.toLowerCase().split(/\s+/)]);
  return String(text).replace(/(^|[^\w@.])@([\p{L}\p{N}](?:[\p{L}\p{N}'’.-]*[\p{L}\p{N}])?(?: [\p{L}\p{N}](?:[\p{L}\p{N}'’.-]*[\p{L}\p{N}])?)?)/gu, (m, pre, typed) => {
    const t = typed.toLowerCase();
    if (names.includes(typed)) return m;
    const whole = low.filter(([, l]) => l === t);
    if (whole.length === 1) return pre + '@' + whole[0][0];
    // One word typed (a second word after it is the sentence's): the person whose name has it, if only one does.
    const first = t.split(' ')[0], tail = typed.slice(typed.split(' ')[0].length);
    if (first.length < 2) return m;
    const hit = low.filter(([, , w]) => w.includes(first));
    return hit.length === 1 ? pre + '@' + hit[0][0] + tail : m;
  });
}
// Dan, 29 Oct: no error notes under the box. Only an empty box (the placeholder showing) doesn't send; a space is a
// comment. An @name for someone who can't see the record goes as plain text, unmentioned.
// Sending shows the comment at once, greyed, and empties the box; then "✓ Sent" under it, or a (!) beside it that
// sends it again, with Delete. Sends go one at a time, in the order written.
const FL_TALK_DELETE_MS = 5 * 60 * 1000;
const _flTalkOut = [];          // { id: 'out-…', slot, type, entity, body, mentions, reply_to, context, state: 'sending' | 'failed', at }
const _flTalkSent = new Set();  // comment ids sent from this tab ("✓ Sent" on the latest)
let _flTalkQueue = Promise.resolve();
function _flTalkOutRows(cur) {
  const me = _flTalkMe(), u = (() => { try { return window.__pro.getCurrentUser() || {}; } catch (_) { return {}; } })();
  return _flTalkOut.filter(o => o.type === cur.type && o.entity === cur.id).map(o => ({ id: o.id, kind: 'comment', author: me, author_name: u.displayName || u.email || '',
    author_email: u.email || '', body: o.body, mentions: o.mentions, reply_to: o.reply_to, created_at: o.at, out: o.state }));
}
function _flTalkRepaint(slot, bottom) {
  const cur = _flTalkCtx[slot]; if (!cur || !cur.rows) return;
  const box = document.getElementById(slot === 'req' ? 'fl-talk-req-thread' : 'fl-talk-body');
  if (!box || (slot === 'drawer' && cur.view === 'requests')) return;
  const top = box.scrollTop, atEnd = box.scrollHeight - top - box.clientHeight < 60;   // at the bottom: stay there
  box.innerHTML = (slot !== 'drawer' && cur.reqs.length ? `<div class="fl-talk-lh">${flMsg('ui.page.requests', null, "Requests")}</div>${cur.reqs.map(_flTalkReqRowHtml).join('')}` : '') + _flTalkThreadHtml(cur.rows.concat(_flTalkOutRows(cur)), null, slot, cur.unread);
  box.scrollTop = bottom || atEnd ? box.scrollHeight : top;
}
async function flTalkPost(slot) {
  const cur = _flTalkCtx[slot], ta = document.getElementById('fl-talk-in-' + slot);
  if (!cur || !ta || ta.value === '') return;
  // The server trims spaces off the ends (0203), so a comment of only spaces keeps them as no-break spaces.
  const body = ta.value.trim() ? ta.value.replace(/^\s+|\s+$/g, '') : ta.value.replace(/ /g, '\u00a0');
  const { ids, blocked, text: said } = await _flTalkMentions(slot, body);
  // 17 Nov: said, not silent (the comment still goes, the name as plain text: Dan, 29 Oct).
  if (blocked.length && typeof toast === 'function') { const t = FL_TALK_TYPES[cur.type];
    toast(`${blocked.join(' and ')} can’t see this ${t ? t.noun : 'record'}, so they weren’t told.`, 'info', { duration: 8000 }); }
  const o = { id: 'out-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), slot, type: cur.type, entity: cur.id, body: said, mentions: ids.slice(0, 20),
    reply_to: _flTalkReply[slot] || null, context: slot !== 'drawer' ? null : FL_TALK_TYPES[cur.type] && FL_TALK_TYPES[cur.type].view ? _flTalkViewContext(cur.type, cur.id)
      : _flTalkRecordContext(cur.type, cur.id), state: 'sending', at: new Date().toISOString() };
  _flTalkOut.push(o);
  ta.value = ''; ta.dispatchEvent(new Event('input')); _flTalkPicked[slot] = new Map(); flTalkReplyTo(slot, null); ta.focus();
  _flTalkRepaint(slot, true);
  _flTalkSend(o);
}
function _flTalkSend(o) {
  _flTalkQueue = _flTalkQueue.then(async () => {
    let d = null;
    try { d = await _flTalkApi().rpc('fl_comment_add', { p_type: o.type, p_id: o.entity, p_body: o.body, p_mentions: o.mentions, p_kind: 'comment', p_reply_to: o.reply_to, p_context: o.context }); } catch (_) {}
    const cur = _flTalkCtx[o.slot], here = cur && cur.type === o.type && cur.id === o.entity;
    if (!d || !d.ok) { o.state = 'failed'; if (here) _flTalkRepaint(o.slot); return; }
    _flTalkOut.splice(_flTalkOut.indexOf(o), 1);
    if (d.comment && d.comment.id) _flTalkSent.add(d.comment.id);
    // 0249: the server keeps the screen only when it names no other restricted project's records: say so, never silently.
    if (o.context && o.context.screen && d.comment && !(d.comment.context && d.comment.context.screen) && typeof toast === 'function')
      toast('Posted without the link to your screen: it shows records from a restricted project that not everyone in this discussion can see.', 'info', { duration: 9000 });
    if (here) { if (d.comment && cur.rows && !cur.rows.some(x => x.id === d.comment.id)) cur.rows.push(d.comment); _flTalkRepaint(o.slot); cur.repaint = true; _flTalkLoad(o.slot); }
    _flTalkRefreshBars();
  });
}
function flTalkRetry(oid) {
  const o = _flTalkOut.find(x => x.id === oid); if (!o || o.state !== 'failed') return;
  o.state = 'sending'; _flTalkRepaint(o.slot); _flTalkSend(o);
}
function flTalkDropOut(oid) {
  const i = _flTalkOut.findIndex(x => x.id === oid); if (i < 0) return;
  const o = _flTalkOut.splice(i, 1)[0]; _flTalkRepaint(o.slot);
}
async function flTalkResolve(slot) {
  const cur = _flTalkCtx[slot]; if (!cur) return;
  const kind = _flTalkResolved(cur.rows) ? 'reopen' : 'resolve';
  const d = await _flTalkApi().rpc('fl_comment_add', { p_type: cur.type, p_id: cur.id, p_body: null, p_mentions: [], p_kind: kind });
  if (!d || !d.ok) { toast(_flTalkErr(d)); return; }
  await _flTalkLoad(slot);
}
// Delete (Dan, 29 Oct; was Retract): no dialog, your own comment, within 5 minutes of sending. Its text no longer shows:
// "You unsent a message." in its place (fl_comment_retract keeps the row for the audit trail).
function flTalkRetract(cid) {
  const all = ['drawer', 'req'].map(k => _flTalkCtx[k]).filter(Boolean), row = all.map(c => (c.rows || []).find(x => x.id === cid)).find(Boolean);
  if (!row || Date.now() - Date.parse(row.created_at) > FL_TALK_DELETE_MS) return;
  row.retracted_at = new Date().toISOString();
  all.forEach(c => { if ((c.rows || []).includes(row)) _flTalkRepaint(c === _flTalkCtx.drawer ? 'drawer' : 'req'); });
  _flTalkApi().rpc('fl_comment_retract', { p_comment: cid, p_reason: null }).then(d => {
    if (!d || !d.ok) { row.retracted_at = null; toast(_flTalkErr(d)); }
    _flTalkLoad('drawer'); _flTalkLoad('req'); _flTalkRefreshBars();
  });
}
// The top bar's Discuss button, shown only while the record has no discussion (the bar takes over once it has one).
// Discuss goes first in the top bar, after the page's About ⓘ (and its <template>): the ⓘ stays beside the title, as on
// every other page (Jun, 22 Dec: Stability and Find by Results had it between Discuss and Open in).
function _flTalkTbPut(tb, html) {
  let at = tb.firstElementChild;
  if (!at || !at.classList.contains('btn-info-subtle')) { tb.insertAdjacentHTML('afterbegin', html); return; }
  if (at.nextElementSibling && at.nextElementSibling.tagName === 'TEMPLATE') at = at.nextElementSibling;
  at.insertAdjacentHTML('afterend', html);
}
function _flTalkTopbarBtn(type, id, show) {
  const tb = document.getElementById('topbar-actions');
  if (!tb) return;
  const key = type + ':' + id, cur = tb.querySelector('.fl-talk-tb');
  if (show && cur && cur.dataset.talkKey === key) return;   // already there: left alone, so it doesn't flicker
  tb.querySelectorAll('.fl-talk-tb').forEach(b => b.remove());
  if (!show) return;
  _flTalkTbPut(tb, `<button class="btn btn-secondary fl-talk-tb" type="button" data-talk-key="${esc(key)}" onclick="flTalkOpen('${escJsAttr(type)}','${escJsAttr(id)}')" title="Start a discussion about this ${esc(FL_TALK_TYPES[type].noun)}: ask a question, note something, @mention someone${flTalkCanAsk() ? ', or request work' : ''}">
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg><span class="tb-cta-label">&nbsp;Discuss</span></button>`);
}
// ---- Free: Discuss locked, with an example thread (Jun, 27 Oct: Discussions as the Free → Pro step) ----
// Free is one device with no workspace to share, so the button opens Pro's dialog with what a thread on this record
// would look like. The same place and look as Pro's button; Pro's own replaces it (same class) once the tier resolves.
function flTalkTeaser() { return typeof hasFeature === 'function' && !hasFeature('talk.comments'); }
function _flTalkTeaserBtn(type, id) {
  const tb = document.getElementById('topbar-actions');
  if (!tb || !flTalkTeaser()) return;
  tb.querySelectorAll('.fl-talk-tb').forEach(b => b.remove());
  _flTalkTbPut(tb, `<button class="btn btn-secondary fl-talk-tb" data-of="first" type="button" onclick="flTalkUpsell('${escJsAttr(type)}','${escJsAttr(id)}')" title="Comments and @mentions on this ${esc(FL_TALK_TYPES[type].noun)}, with your colleagues. Pro">
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg><span class="tb-cta-label">&nbsp;Discuss</span>&nbsp;<span class="fl-pro" aria-hidden="true"></span></button>`);
}
// The example: one question, one reply with an @mention, resolved. Jun, 27 Oct: "add some fun to it, like using famous
// football players and analogies"; then roles, not real players' names (publicity rights). [who asks, the question, the
// reply after @who, the resolve line].
const _FL_TALK_EXAMPLE = {
  ingredient: ['The Captain', 'New lot, and the CoA shows a higher acid value. Still in the squad?', 'checked it: within spec. Starting lineup.', 'Resolved by you · back in the squad'],
  equipment:  ['The Keeper', 'The viscometer read high this morning. Calibrated lately, or is it diving?', 'calibrated Monday. I’ll check the spindle before kick-off.', 'Resolved by you · no VAR needed'],
  project:    ['The Coach', 'Stability samples in by Friday? That’s our final whistle.', 'three are in the oven already. No extra time needed.', 'Resolved by you · full time'],
  parameter:  ['The Referee', 'Viscosity at 25 °C or 40 °C for this method? Two reports used different temperatures.', 'it’s 25 °C, as written. I’ll flag the other report.', 'Resolved by you · back to the rulebook'],
  template:   ['The Manager', 'Should this panel add a pH check? Half the reports skip it.', 'added it as required from the next batch.', 'Resolved by you · squad named'],
  supplier:   ['The Scout', 'Their last two lots came in late and one CoA was missing. Keep them on the list?', 'asked for a corrective action; they’re on watch.', 'Resolved by you · on the bench'],
  '':         ['The Striker', 'Viscosity came in at 3,400 cP. That’s offside: spec is 3,000. Rerun at 25 °C?', 'on it, and I’m subbing in the other thickener lot.', 'Resolved by you · full time'],
};
function _flTalkDemoHtml(type, id) {
  const [who, ask, reply, done] = _FL_TALK_EXAMPLE[type] || _FL_TALK_EXAMPLE[''];
  const on = FL_TALK_TYPES[type] && id ? _flTalkRecLabel(type, id) : '';
  const c = (name, mine, ago, body) => `<div class="fl-talk-c${mine ? ' is-mine' : ''}">${_flTalkAvatar(name)}<div class="fl-talk-c-main">
      <div class="fl-talk-c-head"><b>${esc(name)}</b><span class="fl-talk-muted">${ago}</span></div><div class="fl-talk-c-body">${body}</div></div></div>`;
  return `<div class="fl-talk-demo" role="img" aria-label="An example discussion">
      <div class="fl-talk-demo-head"><span class="fl-talk-kicker">Example</span>${on ? `<b>${esc(on)}</b>` : ''}</div>
      ${c(who, false, '2 h ago', esc(ask))}
      ${c('You', true, '1 h ago', `<span class="fl-talk-at">@${esc(who)}</span> ${esc(reply)}`)}
      <div class="fl-talk-sys is-resolve"><svg class="fl-rv-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>${esc(done)}</div>
    </div>`;
}
// `source` tags the Upgrade click: the locked Discuss button, after Share as file, or an @ in a Notebook note.
function flTalkUpsell(type, id, source) {
  if (typeof proUpsell === 'function') proUpsell('talk.comments', { preview: _flTalkDemoHtml(type, id), source: source || 'gate:talk.comments' });
}
// Free, once per visit: the line under a Share as file toast, and the hint when an @ is typed in a Notebook note.
function flTalkTeaseOnce(key) {
  if (!flTalkTeaser()) return false;
  try { if (sessionStorage.getItem('fl_talk_tease_' + key)) return false; sessionStorage.setItem('fl_talk_tease_' + key, '1'); } catch (_) {}
  return true;
}

function _flTalkRefreshBars() { document.querySelectorAll('.fl-talk-bar[data-hydrated]').forEach(b => b.removeAttribute('data-hydrated')); flTalkHydrate(); }

// ---- Asking: the request dialog ----
// A refused request (Jun, 10 Nov): the dialog shakes and the field at fault turns red and takes focus, besides the
// toast. The red clears as soon as that field changes.
const _FL_REQ_FIELD = { 'bad-title': 'fl-req-title', 'no-assignee': 'fl-req-who', 'cant-ask': 'fl-req-who', 'too-long': 'fl-req-note' };
function _flTalkReqRefuse(err) { flMarkRefused(_FL_REQ_FIELD[err] || null); }
async function flTalkAsk(type, id, edit) {
  if (!flTalkCanAsk() && !edit) return;
  const people = (await _flTalkPeopleFor(type || '', id || '')).filter(p => p.canAsk);
  const r = edit || {};
  const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`;
  showModal(edit ? flMsg('ui.talk.req_edit_title', { req: _flTalkReq(edit) }, "Edit {{req}}") : flMsg('ui.talk.req_work_title', null, "Request work"), `
    ${type ? `<p class="fl-talk-on">${flMsg('ui.talk.req_on_pre', { noun: esc(FL_TALK_TYPES[type].noun), label: "<b>" + esc(_flTalkRecLabel(type, id)) + "</b>" }, "On {{noun}} {{label}}")}</p>` : ''}
    <div class="form-grid ${edit ? '' : 'cols-3'} fl-req-form">
      ${!type && !edit ? `<div class="form-group span-3"><label for="fl-req-on">On <span class="fl-talk-muted">${flMsg('ui.talk.req_on_opt', null, "(optional: a formula, batch, sample, test report or project)")}</span></label>
        <input id="fl-req-on" type="text" list="fl-req-recs" autocomplete="off" placeholder="${flMsg('ui.talk.req_uid_ph', null, "Type a UID or a name, e.g. FORM-0012")}" oninput="_flTalkAskPick(this)">
        <datalist id="fl-req-recs">${_flTalkAskRecords().map(x => `<option value="${esc(x.label)}"></option>`).join('')}</datalist></div>` : ''}
      <div class="form-group ${edit ? 'span-2' : 'span-3'}"><label for="fl-req-title">What</label><input id="fl-req-title" type="text" maxlength="200" value="${esc(r.title || '')}" placeholder="${flMsg('ui.talk.req_what_ph', null, "e.g. 1 kg batch for the stability study")}"></div>
      ${edit ? '' : `<div class="form-group"><label for="fl-req-kind">Kind</label><select id="fl-req-kind">${Object.entries(FL_TALK_KINDS).map(([k, l]) => opt(k, l, type === 'formulation' ? 'batch' : (type === 'sample' || type === 'batch' || type === 'ingredient') ? 'tests' : type === 'testResult' ? 'review' : 'other')).join('')}</select></div>`}
      <div class="form-group"><label for="fl-req-who">${flMsg('ui.talk.req_for', null, "For")}</label><select id="fl-req-who"><option value="">${flMsg('ui.talk.req_choose', null, "Choose a person…")}</option>${people.map(p => opt(p.id, p.name, r.assignee)).join('')}</select></div>
      <div class="form-group"><label for="fl-req-due">Due</label><input id="fl-req-due" type="date" value="${esc(r.due || '')}" oninput="_flTalkDueNote()" onchange="_flTalkDueNote()">
        <span class="fl-req-due-quick">${[[1, '1 day'], [7, '1 week'], [30, '1 month']].map(([d, l]) => `<button type="button" class="fl-chip-btn" onclick="_flTalkDueIn(${d}, this)">${l}</button>`).join('')}</span>
        <span id="fl-req-due-note" class="fl-talk-late" hidden>This date has passed: it will show as late.</span></div>
      <div class="form-group ${edit ? 'span-2' : 'span-3'}"><label for="fl-req-note">Note <span class="fl-talk-muted">(optional)</span></label><textarea id="fl-req-note" rows="3" maxlength="4000" placeholder="${flMsg('ui.talk.req_note_ph', null, "Anything they should know: the lot to use, the method, where it's going")}">${esc(r.note || '')}</textarea></div>
    </div>
    <p class="fl-req-hint">Only people who can see ${type ? 'this record' : 'it'} and whose role records work are listed. They see it under For you and in their morning email.</p>`,
  () => {
    const v = k => ((document.getElementById(k) || {}).value || '').trim();
    const p = { title: v('fl-req-title'), assignee: v('fl-req-who'), due: v('fl-req-due'), note: v('fl-req-note') };
    if (!p.title) { toast(_FL_TALK_ERR['bad-title']); _flTalkReqRefuse('bad-title'); return false; }
    if (!p.assignee) { toast(_FL_TALK_ERR['no-assignee']); _flTalkReqRefuse('no-assignee'); return false; }
    // QA, 20 Nov: Maria asked herself to review her own report; it was sent, and she could never approve it.
    if (!edit && v('fl-req-kind') === 'review' && _flTalkReviewMaker(type || (_flTalkAskOn && _flTalkAskOn.type), id || (_flTalkAskOn && _flTalkAskOn.id), p.assignee)) {
      toast(`${_flTalkName(p.assignee)} made or changed this record, so someone else has to review it.`); _flTalkReqRefuse('no-assignee'); return false;
    }
    const api = _flTalkApi();
    // Handed to someone else while blocked: it starts over as Open for them (Maria inherited Leo's block, 20 Nov).
    if (edit && edit.status === 'blocked' && p.assignee && p.assignee !== edit.assignee) p.status = 'open';
    const go = edit ? api.rpc('fl_request_update', { p_id: edit.id, p, p_seen: edit.updated_at })
      : api.rpc('fl_request_create', { p: Object.assign(p, { kind: v('fl-req-kind') || 'other',
          entityType: type || (_flTalkAskOn && _flTalkAskOn.type) || null, entityId: id || (_flTalkAskOn && _flTalkAskOn.id) || null }) });
    go.then(d => {
      if (d && d.error === 'changed' && edit) { _flTalkEditClash(edit, p); return; }
      if (!d || !d.ok) { toast(_flTalkErr(d, d && d.name)); _flTalkReqRefuse(d && d.error); return; }
      if (edit) _flTalkReassignNote(edit, d.request);
      _modalOnCancel = null; closeModal();   // saved: not a cancel (the request reopens below)
      toast(edit ? flMsg('ui.talk.req_updated', null, "Request updated.") : flMsg('ui.talk.req_sent', { req: _flTalkReq(d.request), who: _flTalkName(d.request.assignee) }, "{{req}} sent to {{who}}."));
      // On the Requests page, a filter that would hide what you just sent (On me, Late) moves to Asked by me (17 Nov).
      if (!edit && d.request.assignee !== _flTalkMe() && ['mine', 'overdue'].includes(_flReqPage.f)) _flReqPage.f = 'asked';
      _flTalkLoad('drawer'); _flTalkRefreshBars(); flTalkInboxRefresh(); _flReqPageReload();   // the open drawer shows it at once, not at the next 20 s check
      if (edit) flTalkOpenRequest(edit.id);
      else _flTalkReviewSend(d.request);
    });
    return false;
  }, false, null, edit ? flMsg('ui.docs.save', null, "Save") : flMsg('ui.talk.send_request', null, "Send request"));
  _flTalkAskOn = null;
  if (edit) {
    // Jun, 27 Oct: Save stays off until something changes; Cancel (or ×) goes back to the request, not out of it.
    const ids = ['fl-req-title', 'fl-req-who', 'fl-req-due', 'fl-req-note'], val = () => ids.map(k => ((document.getElementById(k) || {}).value || '').trim()).join('\u0001');
    const was = val(), save = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
    const check = () => { if (save) save.disabled = val() === was; };
    ids.forEach(k => { const el = document.getElementById(k); if (el) { el.addEventListener('input', check); el.addEventListener('change', check); } });
    document.querySelectorAll('#modal-backdrop .fl-chip-btn').forEach(b => b.addEventListener('click', () => setTimeout(check, 0)));
    check();
    _modalOnCancel = () => flTalkOpenRequest(edit.id);
  }
  _flTalkDueNote();
  setTimeout(() => { try { document.getElementById('fl-req-title').focus(); } catch (_) {} }, 50);
}
// Handoff sim, 20 Nov: Maria asked Olu to review her report, and Olu had no Approve button, because a Review request
// did not send the record for review. Asking for a review of a formula or test report now sends it too, when it is
// not already sent or approved and the asker may send it. A refusal says why in its own toast.
// Whether `uid` made or changed a formula or test report (the server's rule: a maker can't approve their own work).
// A Run tests / Prepare samples request placed on an INGREDIENT (incoming QC, 21 Nov sim): the work is a sample taken
// from one of its lots, or that sample's report, which the server's lookup (batches, formulas, projects) doesn't cover.
function _flTalkFoundLotWork(r) {
  if (!r || r.entity_type !== 'ingredient' || !r.entity_id || (r.kind !== 'tests' && r.kind !== 'samples')) return null;
  const since = new Date(r.created_at).getTime(), me = r.assignee;
  const mineAfter = x => x && x._made && x._made.by === me && new Date(x.createdAt || 0).getTime() > since;
  const lots = new Set((db.lots || []).filter(l => l && l.ingredientId === r.entity_id).map(l => l.id));
  const ss = (db.samples || []).filter(s => s && lots.has(s.lotId));
  const newest = a => a.sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)))[0];
  if (r.kind === 'tests') {
    const ids = new Set(ss.map(s => s.id));
    const t = newest((db.testResults || []).filter(t => t && ids.has(t.sampleId) && mineAfter(t)));
    if (t) return { type: 'testResult', id: t.id, uid: t.uid };
  }
  const s = newest(ss.filter(mineAfter));
  return s ? { type: 'sample', id: s.id, uid: s.uid } : null;
}
function _flTalkReviewMaker(type, id, uid) {
  if (!uid || typeof FL_REVIEW_KINDS === 'undefined' || !FL_REVIEW_KINDS[type] || typeof flReviewMakers !== 'function') return false;
  const rec = _flTalkRec(type, id); if (!rec) return false;
  const sent = rec.review && rec.review.sent;
  return flReviewMakers(rec).includes(uid) || !!(sent && sent.by === uid && rec.review.state === 'sent');
}
// A Review request whose record someone else has approved since (QA, 20 Nov: Dan approved the report Olu was asked to
// review, and Olu's request sat Open with no word of it). Who and when, for the request dialog's offer; null otherwise.
function _flTalkReviewedElsewhere(req) {
  if (!req || req.kind !== 'review' || typeof FL_REVIEW_KINDS === 'undefined' || !FL_REVIEW_KINDS[req.entity_type]) return null;
  const rec = _flTalkRec(req.entity_type, req.entity_id), rv = rec && rec.review;
  if (!rv || rv.state !== 'approved' || !rv.by || rv.by === req.assignee) return null;
  if (rv.at && req.created_at && String(rv.at) < String(req.created_at)) return null;
  return { by: rv.by, uid: rec.uid || '', type: req.entity_type, id: req.entity_id };
}
function _flTalkReviewSend(req) {
  if (!req || req.kind !== 'review' || typeof flReviewAct !== 'function' || typeof FL_REVIEW_KINDS === 'undefined') return false;
  const k = FL_REVIEW_KINDS[req.entity_type], rec = k && _flTalkRec(req.entity_type, req.entity_id);
  if (!rec || typeof flReviewOn !== 'function' || !flReviewOn()) return false;
  if (!['none', 'returned'].includes(flReviewState(rec)) || !_flRvCan(k.write)) return false;
  flReviewAct(req.entity_type, req.entity_id, 'send');
  return true;
}
// The other end: the reviewer approved or returned it, so their open Review request on that record is done, with the
// record linked (Olu approved, and REQ-0044 still said In progress). Quiet when there is none.
async function flTalkReviewDone(type, id) {
  try {
    const me = _flTalkMe(), api = _flTalkApi(); if (!me || !api) return;
    const d = await api.read('fl_requests', { entity_id: id });
    const open = ((d && d.ok && d.rows) || []).filter(x => x.kind === 'review' && x.entity_type === type && x.entity_id === id
      && x.assignee === me && !['done', 'cancelled'].includes(x.status));
    for (const x of open) {
      const u = await api.rpc('fl_request_update', { p_id: x.id, p: { status: 'done', doneType: type, doneId: id }, p_seen: x.updated_at });
      if (u && u.ok) toast(`${_flTalkReq(u.request)}: done.`, 'success');
    }
    if (open.length) { _flTalkLoad('drawer'); _flTalkRefreshBars(); flTalkInboxRefresh(); _flReqPageReload(); }
  } catch (_) {}
}
// Someone changed the request while you were editing it (17 Nov: Maria's note was thrown away because Dan clicked Unblock).
// Only its status moved: your edit goes through on the fresh copy. One of the things you edit moved too: the form stays
// open with your typing, says who-knows-what changed, and the next Save applies yours.
async function _flTalkEditClash(edit, p) {
  const api = _flTalkApi(), cur = await api.read('fl_requests', { id: edit.id }), r = cur && cur.ok && cur.rows[0];
  if (!r) { toast(_flTalkErr(cur && cur.ok ? { error: 'not-found' } : cur)); return; }
  const same = ['title', 'assignee', 'due', 'note'].every(k => (r[k] || '') === (edit[k] || ''));
  edit.updated_at = r.updated_at; ['title', 'assignee', 'due', 'note', 'status'].forEach(k => { edit[k] = r[k]; });
  if (['done', 'cancelled'].includes(r.status)) { toast(`${_flTalkReq(r)} was ${r.status === 'done' ? 'marked done' : 'cancelled'} meanwhile, so it can’t be edited.`); _modalOnCancel = null; closeModal(); flTalkOpenRequest(edit.id); return; }
  if (!same) { toast('Someone else edited this request meanwhile. Your changes are still here: Save again to apply them over theirs.', 'info', { duration: 9000 }); return; }
  // The status may be what moved (Leo blocked it while Dan was handing it to Maria): the reopen is decided on the fresh copy.
  if (r.status === 'blocked' && p.assignee && p.assignee !== r.assignee) p.status = 'open'; else delete p.status;
  const d = await api.rpc('fl_request_update', { p_id: edit.id, p, p_seen: r.updated_at });
  if (!d || !d.ok) { toast(_flTalkErr(d, d && d.name)); if (!(d && d.error === 'changed')) _flTalkReqRefuse(d && d.error); return; }
  _flTalkReassignNote({ id: edit.id, assignee: r.assignee }, d.request);
  _modalOnCancel = null; closeModal(); toast('Request updated.');
  _flTalkLoad('drawer'); _flTalkRefreshBars(); flTalkInboxRefresh(); _flReqPageReload();
  flTalkOpenRequest(edit.id);
}
// Reassigned (17 Nov: it just vanished from Leo's inbox): a line on the request's own thread that mentions the person it
// was taken from, so they are told where it went. Not when they did it themselves.
function _flTalkReassignNote(was, now) {
  if (!was || !now || !was.assignee || was.assignee === now.assignee || was.assignee === _flTalkMe()) return;
  const from = _flTalkName(was.assignee), to = _flTalkName(now.assignee);
  if (from === 'someone') return;
  _flTalkApi().rpc('fl_comment_add', { p_type: 'request', p_id: now.id || was.id, p_body: `Reassigned from @${from} to ${to}.`, p_mentions: [was.assignee], p_kind: 'comment', p_reply_to: null, p_context: null })
    .then(() => { _flTalkLoad('req'); }).catch(() => {});
}
// A due date already past is allowed (logging late work) but said, so a slip of the year is caught (17 Nov).
function _flTalkDueNote() {
  const el = document.getElementById('fl-req-due'), n = document.getElementById('fl-req-due-note'); if (!el || !n) return;
  n.hidden = !(el.value && typeof flTodayIso === 'function' && el.value < flTodayIso());
}
// Due-date shortcuts (Jun, 27 Oct): days from today, the person's own day (flTodayIso, never UTC).
function _flTalkDueIn(days, btn) {
  const inp = document.getElementById('fl-req-due'); if (!inp) return;
  const d = new Date();
  if (days === 30) d.setMonth(d.getMonth() + 1); else d.setDate(d.getDate() + days);   // "1 month": the same day next month
  inp.value = flTodayIso(d);
  _flTalkDueNote();
  document.querySelectorAll('.fl-req-due-quick .fl-chip-btn').forEach(b => b.classList.toggle('is-on', b === btn));
}
// + New request from the Requests page: link a record by typing its UID or name (Jun, 27 Oct: "go next").
let _flTalkAskOn = null;
function _flTalkAskRecords() {
  const out = [];
  [['formulation', 'formulations'], ['batch', 'batches'], ['sample', 'samples'], ['testResult', 'testResults'], ['project', 'projects']].forEach(([type, coll]) => {
    (db[coll] || []).forEach(r => { if (r && !r.deletedAt && !r._trashed) { const nm = r.name || r.reportName || r.label || '', l = (r.uid && nm && nm !== r.uid ? `${r.uid} · ${nm}` : (r.uid || nm)).trim(); out.push({ type, id: r.id, label: `${l} (${FL_TALK_TYPES[type].noun})` }); } });
  });
  return out.slice(0, 2000);
}
// The record typed: the people who can see it replace the For list (walls: someone off a restricted project's staff
// isn't offered); no match (or cleared): everyone again.
async function _flTalkAskPick(inp) {
  const hit = _flTalkAskRecords().find(x => x.label === inp.value) || null;
  if ((hit && _flTalkAskOn && hit.id === _flTalkAskOn.id) || (!hit && !_flTalkAskOn)) return;
  _flTalkAskOn = hit;
  const sel = document.getElementById('fl-req-who'); if (!sel) return;
  const cur = sel.value, people = (await _flTalkPeopleFor(hit ? hit.type : '', hit ? hit.id : '')).filter(p => p.canAsk);
  sel.innerHTML = '<option value="">Choose a person…</option>' + people.map(p => `<option value="${esc(p.id)}"${p.id === cur ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  const kind = document.getElementById('fl-req-kind');
  if (hit && kind && kind.value === 'other') kind.value = hit.type === 'formulation' ? 'batch' : (hit.type === 'sample' || hit.type === 'batch') ? 'tests' : hit.type === 'testResult' ? 'review' : 'other';
}

// ---- Pro: a locked Request that says what Team adds (Jun, 27 Oct). Shown only in Pro shared workspaces (Team members
// without the role see nothing). Dan, 29 Oct: "Talk to us" opens TTLab's own message form (browsers often block a
// mailto from opening), and "Don't show again" takes the note and the locked button away on this device for good.
// Jun, 30 Oct: shorter, and no "dismiss" (the person it's for starts it, flags it blocked or marks it done).
const FL_TALK_TEAM_LINE = flMsg('ui.talk.team_line', null, "Ask a team member for work on this record, with a due date.");
function _flTalkNudgeOff() { try { return localStorage.getItem('formlab_team_req_nudge') === 'off'; } catch (_) { return false; } }
function _flTalkNudgeOn() { return flTalkOn() && !flTalkTeam() && !_flTalkNudgeOff(); }
function _flTalkTeamLockHtml(type, id) {
  if (!_flTalkNudgeOn()) return '';
  return `<button class="btn btn-sm fl-talk-fill fl-talk-teamlock" type="button" onclick="flTalkTeamTeaser('${escJsAttr(type)}','${escJsAttr(id)}')" title="${flMsg('ui.talk.team_lock_tip', null, "Ask a team member for work, with a due date. Part of TTLab Team")}">${flMsg('ui.audit.action.request', null, "Request")} <span class="fl-team-badge">${flMsg('ui.fldrop.badge_team', null, "Team")}</span></button>`;
}
function _flTalkNudgeHtml() {
  return `<div class="fl-talk-nudge"><div class="fl-talk-nudge-t"><span class="fl-team-badge">Team</span> ${esc(FL_TALK_TEAM_LINE)}</div>
      <div class="fl-talk-nudge-acts"><button class="btn btn-sm fl-talk-fill" type="button" data-fl-team-cta="short" onclick="flTalkTeamTalk()">${esc(_flTalkTeamCtaLabel(true))}</button>
        <button class="btn btn-sm fl-talk-nudge-off" type="button" onclick="flTalkNudgeHide()">${flMsg('ui.talk.nudge_off', null, "Don’t show again")}</button></div></div>`;
}
// 8 Dec (Jun): the Team note and teaser offer the self-serve Team trial (js/team-trial.js), and fall back to the
// "Talk to us about Team" form when it doesn't apply.
function _flTalkTeamCtaLabel(short) {
  if (typeof flTeamCtaSync === 'function') { setTimeout(() => flTeamCtaSync(), 0); return flTeamCtaLabel(short); }
  return 'Talk to us about Team';
}
function flTalkTeamTalk() {
  try { closeModal(); } catch (_) {}
  if (typeof flTeamCta === 'function') { flTeamCta('team:requests'); return; }
  if (typeof openFeedbackModal === 'function') openFeedbackModal({ source: 'team:requests' });
}
function flTalkNudgeHide() {
  try { localStorage.setItem('formlab_team_req_nudge', 'off'); } catch (_) {}
  try { closeModal(); } catch (_) {}
  document.querySelectorAll('.fl-talk-teamlock, .fl-talk-nudge').forEach(b => b.remove());
  const cur = _flTalkCtx.drawer;
  if (cur) { if (cur.view === 'requests' && !_flTalkHasReqView(cur)) cur.view = 'comments'; cur.sig = null; _flTalkLoad('drawer'); }
  toast('Team requests hidden');
}
function flTalkTeamTeaser(type, id) {
  const due = (() => { const d = new Date(); d.setDate(d.getDate() + 7); return typeof flTodayIso === 'function' ? flTodayIso(d) : ''; })();
  showModal(`Requests come with <span class="fl-team-badge">Team</span>`, `
    <div class="fl-talk-reqhead is-open fl-team-demo" role="img" aria-label="An example request"><span class="fl-talk-chip is-open">Open</span>
      <b>REQ-0012</b> ${esc(type === 'sample' ? 'Run viscosity and pH at 25 °C' : type === 'formulation' ? '1 kg batch for the stability study' : 'Check this before Friday')}
      <span class="fl-talk-muted" style="margin-left:auto">for a team member · due ${esc(due)}</span></div>
    <p style="margin:0;font-size:13px">${esc(FL_TALK_TEAM_LINE)}</p>`,
    () => { flTalkTeamTalk(); return false; }, false, null, _flTalkTeamCtaLabel());
}

// ---- A request: its page in a dialog (fields, the moves allowed to you, "Mark done?", its thread) ----
async function flTalkOpenRequest(rid) {
  const d = await _flTalkApi().read('fl_requests', { id: rid });
  const r = d && d.ok && d.rows[0];
  if (!r) { toast(_flTalkErr(d && d.ok ? { error: 'not-found' } : d)); return; }
  await Promise.all([_flTalkPeopleFor('', ''), _flTalkMembers()]);
  const me = _flTalkMe(), mine = r.assignee === me, asker = r.asked_by === me, mgr = !!(_flTalkCaps() || []).includes('member.manage');
  const closed = ['done', 'cancelled'].includes(r.status);
  // One blue button: the next step for you (Jun, 27 Oct). The person it's for: Start, then Mark done; Unblock when blocked.
  // The asker or a manager has no step of their own on an open request: Edit stays grey, Cancel request a quiet red.
  const btn = (label, js, kind) => `<button class="btn ${kind === 'primary' ? 'btn-primary' : kind === 'danger' ? 'btn-secondary fl-btn-danger-quiet' : 'btn-secondary'} btn-sm" type="button" onclick="${js}">${label}</button>`;
  const moves = [
    mine && r.status === 'open' ? btn(flMsg('ui.talk.btn_start', null, "Start"), `flTalkMove('${r.id}','in_progress')`, _flTalkCanMakeBatch(r) ? '' : 'primary') : '',
    mine && r.status === 'blocked' ? btn(flMsg('ui.talk.btn_unblock', null, "Unblock"), `flTalkMove('${r.id}','in_progress')`, 'primary') : '',
    // A batch asked for on a formula starts from here (dogfooding 26 Nov: Raj went to the formula to find Make Batch).
    mine && !closed && _flTalkCanMakeBatch(r) ? btn(flMsg('ui.talk.btn_make_batch', null, "Make the batch"), `flTalkMakeBatch('${r.id}')`, r.status !== 'blocked' ? 'primary' : '') : '',
    mine && !closed ? btn(flMsg('ui.talk.btn_mark_done', null, "Mark done"), `flTalkDoneWith('${r.id}')`, r.status === 'in_progress' && !_flTalkCanMakeBatch(r) ? 'primary' : '') : '',
    mine && !closed && r.status !== 'blocked' ? btn(flMsg('ui.talk.status_blocked', null, "Blocked"), `flTalkBlock('${r.id}')`) : '',
    (asker || mgr) && !closed ? btn(flMsg('ui.cli.act_edit', null, "Edit"), `flTalkEditRequest('${r.id}')`) : '',
    (asker || mgr) && !closed ? btn(flMsg('ui.talk.btn_cancel_req', null, "Cancel request"), `flTalkCancel('${r.id}')`, 'danger') : '',
    closed && (mine || asker || mgr) ? btn(flMsg('ui.talk.reopen', null, "Reopen"), `flTalkMove('${r.id}','open')`) : '',
  ].join('');
  // A closed request names who closed it and when (dogfooding 10 Dec: REQ-0091, a customer notice, said Done and nothing else).
  _flTalkCtx.req = { type: 'request', id: r.id, rows: null, reqs: [], req: r };
  showModal(`${_flTalkReq(r)} · ${esc(r.title)}`, `
    <div class="fl-talk-reqhead is-${esc(r.status)}"><span class="fl-talk-chip is-${esc(r.status)}">${esc(FL_TALK_STATUS[r.status])}</span>
      <span class="fl-talk-kind">${esc(FL_TALK_KINDS[r.kind] || r.kind)}</span>
      ${r.entity_type ? `<a onclick="_flTalkOpenRec('${escJsAttr(r.entity_type)}','${escJsAttr(r.entity_id)}')">${esc(_flTalkRecLabel(r.entity_type, r.entity_id))}</a>` : ''}</div>
    <div class="detail-grid fl-talk-grid">
      <div><div class="fl-talk-k">For</div><span class="fl-talk-who">${_flTalkAvatar(_flTalkName(r.assignee), r.assignee, 22)}${_flTalkNameHtml(_flTalkName(r.assignee))}</span></div>
      <div><div class="fl-talk-k">Asked by</div>${esc(_flTalkName(r.asked_by) !== 'someone' ? _flTalkName(r.asked_by) : (r.asked_by_email || ''))}, ${esc(_flTalkWhen(r.created_at))}</div>
      <div><div class="fl-talk-k">Due</div>${esc(r.due || flMsg('ui.talk.no_date', null, "No date"))}${r.due && !closed && r.due < (typeof flTodayIso === 'function' ? flTodayIso() : '') ? ' <span class="fl-talk-late">' + flMsg('ui.talk.late', null, "late") + '</span>' : ''}</div>
      ${r.status === 'blocked' ? `<div><div class="fl-talk-k">Blocked on</div>${esc(r.blocked_reason || '')}</div>` : ''}
      ${closed && r.closed_at ? `<div><div class="fl-talk-k">${r.status === 'done' ? 'Done' : 'Cancelled'}</div>${esc(_flTalkName(r.updated_by) !== 'someone' ? _flTalkName(r.updated_by) : 'someone')}, ${esc(_flTalkWhen(r.closed_at))}</div>` : ''}
      ${r.done_id ? `<div><div class="fl-talk-k">Done with</div><a onclick="_flTalkOpenRec('${escJsAttr(r.done_type)}','${escJsAttr(r.done_id)}')">${esc(_flTalkRecUid(r.done_type, r.done_id))}</a></div>` : ''}
    </div>
    ${r.note ? `<div class="fl-talk-note">${_flTalkLinkUids(esc(r.note)).replace(/\n/g, '<br>')}</div>` : ''}
    <div id="fl-talk-found"></div>
    <div class="fl-talk-moves">${moves}</div>
    <div id="fl-talk-req-thread"><span class="fl-talk-muted">Loading…</span></div>
    ${flTalkCanComment() ? _flTalkComposerHtml('req') : ''}`, null, true, null, flMsg('ui.common.close', null, "Close"));
  // Nothing to save here: the × and Esc close it; a blue Close would compete with the next step.
  { const ft = document.querySelector('#modal-backdrop .modal-footer'); if (ft) ft.remove(); }
  _flTalkComposerWire('req', 'request', r.id);
  if (mine || asker) flTalkMarkSeen(['r:' + r.id]);
  await _flTalkLoad('req');
  // 2B-4: the work it asked for, made by the assignee after it, offered as the way to close it.
  if (mine && !closed) {
    let f = await _flTalkApi().rpc('fl_request_found', { p_id: r.id });
    if (!(f && f.id)) f = _flTalkFoundLotWork(r);
    const box = document.getElementById('fl-talk-found');
    if (box && f && f.id) document.querySelectorAll('.fl-talk-moves .btn-primary').forEach(b => { b.classList.remove('btn-primary'); b.classList.add('btn-secondary'); });
    if (box && f && f.id) box.innerHTML = `<div class="fl-talk-found">Found <a onclick="_flTalkOpenRec('${escJsAttr(f.type)}','${escJsAttr(f.id)}')">${esc(f.uid || _flTalkRecLabel(f.type, f.id))}</a>, ${r.kind === 'review' ? 'reviewed' : 'made'} by you after this request. Mark it done?
      <button class="btn btn-primary btn-sm" type="button" onclick="flTalkMove('${r.id}','done','${escJsAttr(f.type)}','${escJsAttr(f.id)}')">Mark done</button></div>`;
    const el = !(f && f.id) && _flTalkReviewedElsewhere(r);
    if (box && el) box.innerHTML = `<div class="fl-talk-found"><a onclick="_flTalkOpenRec('${escJsAttr(el.type)}','${escJsAttr(el.id)}')">${esc(el.uid || _flTalkRecLabel(el.type, el.id))}</a> was approved by ${esc(_flTalkName(el.by))} since this request. Mark it done?
      <button class="btn btn-primary btn-sm" type="button" onclick="flTalkMove('${r.id}','done','${escJsAttr(el.type)}','${escJsAttr(el.id)}')">Mark done</button></div>`;
  }
}
// "Make a batch" on a formula: the person it's for opens New Batch from the request, with the formula, the quantity its
// title names ("5 kg batch of …"), and a description that names the request. An open request is started first. The
// batch then shows as "Found …, made by you after this request" (2B-4), which closes it.
function _flTalkCanMakeBatch(r) {
  const c = _flTalkCaps();
  return !!(r && r.kind === 'batch' && r.entity_type === 'formulation' && r.entity_id && r.status !== 'blocked'
    && (db.formulations || []).some(f => f && f.id === r.entity_id) && (!c || c.includes('batch.record'))
    && typeof openBatchModal === 'function');
}
function _flTalkBatchQty(title) {
  const m = /(\d+(?:[.,]\d+)?)\s*(kg|g|mg|t|lb|oz|L|mL|l|ml)\b/.exec(String(title || ''));
  if (!m) return null;
  const unit = { l: 'L', ml: 'mL' }[m[2]] || m[2];
  return { qty: m[1].replace(',', '.'), unit };
}
async function flTalkMakeBatch(rid) {
  const cur = await _flTalkApi().read('fl_requests', { id: rid }); const r = cur && cur.ok && cur.rows[0];
  if (!r || !_flTalkCanMakeBatch(r)) return;
  if (r.status === 'open') await flTalkMove(rid, 'in_progress', null, null, null, false);
  closeModal();
  const q = _flTalkBatchQty(r.title);
  const draft = { formulationId: r.entity_id, status: 'In Progress', preparedBy: typeof flMyName === 'function' ? flMyName() : '',
    description: `${_flTalkReq(r)}: ${r.title || ''}`.slice(0, 120) };
  if (q) { draft.targetQuantity = q.qty; draft.unit = q.unit; }
  if (r.note) draft.notes = String(r.note);   // the asker's instructions ride along (dogfooding 26 Nov: "use the Lonza wax lot" was left behind)
  setTimeout(() => openBatchModal(null, r.entity_id, null, draft), 0);
}
// Mark done, naming the record that finished it (supplier-swap sim, 19 Nov: Dan made the formula, so the "Found …"
// offer, which looks for the assignee's own work, had nothing, and the request closed with no link). Optional: blank
// marks it done as before. A UID alone ("FORM-0064") finds its record too.
function _flTalkDoneRec(text) {
  const t = String(text || '').trim(); if (!t) return null;
  const recs = _flTalkAskRecords(), up = t.toUpperCase();
  return recs.find(x => x.label === t) || recs.find(x => x.label.toUpperCase().startsWith(up + ' ') || x.label.toUpperCase().startsWith(up + ' (')) || null;
}
function flTalkDoneWith(rid) {
  showModal(flMsg('ui.talk.btn_mark_done', null, "Mark done"), `
    <div class="form-group"><label for="fl-done-with">Done with <span class="fl-talk-muted">(optional: the formula, batch, sample, test report or project)</span></label>
      <input id="fl-done-with" type="text" list="fl-done-recs" autocomplete="off" placeholder="${flMsg('ui.talk.req_uid_ph', null, "Type a UID or a name, e.g. FORM-0012")}">
      <datalist id="fl-done-recs">${_flTalkAskRecords().map(x => `<option value="${esc(x.label)}"></option>`).join('')}</datalist></div>`,
  () => {
    const typed = ((document.getElementById('fl-done-with') || {}).value || '').trim();
    const hit = _flTalkDoneRec(typed);
    if (typed && !hit) { toast('No formula, batch, sample, test report or project matches that. Pick one from the list, or leave it blank.'); return false; }
    _modalOnCancel = null; closeModal();
    flTalkMove(rid, 'done', hit ? hit.type : null, hit ? hit.id : null);
    return false;
  }, false, null, 'Mark done');
  _modalOnCancel = () => flTalkOpenRequest(rid);
  setTimeout(() => { try { document.getElementById('fl-done-with').focus(); } catch (_) {} }, 50);
}
async function flTalkEditRequest(rid) {
  const d = await _flTalkApi().read('fl_requests', { id: rid }); const r = d && d.ok && d.rows[0];
  if (r) { closeModal(); flTalkAsk(r.entity_type, r.entity_id, r); }
}
// Cancel ends the request and tells the person it's for, so it asks first (Jun, 27 Oct). The reason, if any, is
// posted on the request's own thread, where both of them read it.
// An open request card follows the request (17 Nov: Dan's card still said Done after Maria reopened and cancelled it; only
// its thread was live). Redrawn only when the request itself changed, and what you were typing in it is kept.
const _flTalkReqSig = r => [r.status, r.title, r.assignee, r.due, r.note, r.blocked_reason, r.done_type, r.done_id].join('\u0001');
async function _flTalkReqFresh() {
  const cur = _flTalkCtx.req; if (!cur || !cur.req || !document.getElementById('fl-talk-req-thread')) return;
  const d = await _flTalkApi().read('fl_requests', { id: cur.id }); const r = d && d.ok && d.rows[0];
  if (!r || _flTalkCtx.req !== cur || !document.getElementById('fl-talk-req-thread') || _flTalkReqSig(r) === _flTalkReqSig(cur.req)) return;
  const ta = document.getElementById('fl-talk-in-req'), draft = ta ? ta.value : '', had = ta && document.activeElement === ta;
  await flTalkOpenRequest(cur.id);
  const t2 = document.getElementById('fl-talk-in-req');
  if (t2 && draft) { t2.value = draft; t2.dispatchEvent(new Event('input')); if (had) t2.focus(); }
}
async function flTalkCancel(rid) {
  const cur = await _flTalkApi().read('fl_requests', { id: rid }); const r = cur && cur.ok && cur.rows[0];
  if (!r) return;
  const who = r.assignee === _flTalkMe() ? '' : ` ${_flTalkName(r.assignee)} is told.`;
  showModal(flMsg('ui.talk.cancel_title', { req: _flTalkReq(r) }, "Cancel {{req}}?"), `<p style="margin:0 0 10px;font-size:13px;color:var(--text-muted)">${esc(r.title)}.${esc(who)}</p>
    <input id="fl-talk-cancel" type="text" maxlength="500" style="width:100%" placeholder="Why (optional), e.g. the client dropped the variant">`, () => {
    const why = ((document.getElementById('fl-talk-cancel') || {}).value || '').trim();
    (async () => {
      if (why) await _flTalkApi().rpc('fl_comment_add', { p_type: 'request', p_id: rid, p_body: `Cancelled: ${why}`, p_mentions: [], p_kind: 'comment', p_reply_to: null, p_context: null });
      await flTalkMove(rid, 'cancelled');
    })();
  }, false, () => flTalkOpenRequest(rid), flMsg('ui.talk.btn_cancel_req', null, "Cancel request"));
  const ft = document.querySelector('#modal-backdrop .modal-footer');
  if (ft) { const no = ft.querySelector('.btn-secondary'), yes = ft.querySelector('.btn-primary');
    if (no) no.textContent = 'Keep it';
    if (yes) { yes.classList.remove('btn-primary'); yes.classList.add('btn-danger'); } }
  setTimeout(() => { try { document.getElementById('fl-talk-cancel').focus(); } catch (_) {} }, 50);
}
function flTalkBlock(rid) {
  showModal(flMsg('ui.talk.status_blocked', null, "Blocked"), `<p style="margin:0 0 10px;font-size:13px;color:var(--text-muted)">Say what it’s waiting for. The person who asked sees it.</p>
    <input id="fl-talk-block" type="text" maxlength="500" style="width:100%" placeholder="e.g. Out of glycerin until Monday">`, () => {
    const why = ((document.getElementById('fl-talk-block') || {}).value || '').trim();
    if (!why) { toast(_FL_TALK_ERR['reason-needed']); return false; }
    flTalkMove(rid, 'blocked', null, null, why);
  }, false, null, 'Mark blocked');
}
// A step that would otherwise leave no line on the request's own thread (unhappy-path sim, 20 Nov: a reopened request
// showed only "Cancelled: …", and a block's reason was gone once it was unblocked). Cancel and reassign already say so.
function _flTalkStepNote(was, status, why) {
  if (status === 'blocked' && why) return `Blocked on: ${why}`;
  if (status === 'open' && ['done', 'cancelled'].includes(was)) return 'Reopened.';
  return '';
}
async function flTalkMove(rid, status, doneType, doneId, why, quiet) {
  const cur = await _flTalkApi().read('fl_requests', { id: rid }); const r = cur && cur.ok && cur.rows[0];
  if (!r) return;
  const p = { status };
  if (why) p.blockedReason = why;
  if (doneType) { p.doneType = doneType; p.doneId = doneId; }
  const d = await _flTalkApi().rpc('fl_request_update', { p_id: rid, p, p_seen: r.updated_at });
  if (!d || !d.ok) { toast(_flTalkErr(d)); return; }
  const said = (quiet || d.unchanged) ? '' : _flTalkStepNote(r.status, status, why);   // already there (a second tab): no second line
  if (said) { try { await _flTalkApi().rpc('fl_comment_add', { p_type: 'request', p_id: rid, p_body: said, p_mentions: [], p_kind: 'comment', p_reply_to: null, p_context: null }); } catch (_) {} }
  const t = toast(flMsg('ui.talk.move_toast', { req: _flTalkReq(d.request), status: FL_TALK_STATUS[d.request.status] }, "{{req}}: {{status}}."), 'success', status === 'done' ? { duration: 10000 } : undefined);
  // Done asks nothing (Reopen undoes it); the toast offers Undo, back to where it was (Jun, 27 Oct).
  if (status === 'done' && t && r.status !== 'done') {
    const u = document.createElement('button'); u.type = 'button'; u.className = 'toast-action'; u.textContent = flMsg('ui.test.undo', null, "Undo");
    u.addEventListener('click', ev => { ev.stopPropagation(); const x = t.querySelector('.toast-close'); if (x) x.click();
      flTalkMove(rid, r.status === 'open' ? 'open' : r.status, null, null, r.status === 'blocked' ? r.blocked_reason : null, true); });
    t.insertBefore(u, t.querySelector('.toast-close'));
  }
  closeModal(); _flTalkLoad('drawer'); _flTalkRefreshBars(); flTalkInboxRefresh(); _flReqPageReload();
  await flTalkOpenRequest(rid);
  // The step lands like a review step: the new status pops in, a ring in its colour, a check drawn on Done.
  const st = d.request.status, pill = document.querySelector('.fl-talk-reqhead .fl-talk-chip');
  if (pill) {
    if (st === 'done') pill.insertAdjacentHTML('afterbegin', '<svg class="fl-rv-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>');
    pill.classList.add('fl-talk-pop');
    _flTalkRing(document.querySelector('.fl-talk-reqhead'), st === 'done' ? 'done' : st === 'blocked' || st === 'cancelled' ? 'warn' : null);
  }
}

// ---- The Requests page (Projects › Requests): list and board, filters ----
// 22 Nov (Jun: "can we add sort to the table? ... enhance searchability"): a header sorts (again = the other way), and
// Status, Kind and Person narrow the list beside the scope. The search also reads the note, kind, status and due date.
let _flReqPage = { rows: null, f: 'mine', q: '', mode: 'list', sort: { col: 'due', dir: 1 }, st: '', kind: '', who: '' };
const _FL_REQ_COLS = [['request', flMsg('ui.audit.type.request', null, "Request")], ['kind', flMsg('ui.col.kind', null, "Kind")], ['status', flMsg('ui.col.status', null, "Status")], ['on', flMsg('ui.talk.col_on', null, "On")], ['for', flMsg('ui.talk.req_for', null, "For")], ['by', flMsg('ui.talk.col_asked_by', null, "Asked by")], ['asked', flMsg('ui.talk.col_asked', null, "Asked")], ['due', flMsg('ui.talk.req_due', null, "Due")]];
function _flReqSort(col) {
  const s = _flReqPage.sort;
  _flReqPage.sort = s.col === col ? { col, dir: -s.dir } : { col, dir: 1 };
  _flReqDraw();
}
function _flReqSortVal(x, col) {
  if (col === 'request') return x.number || 0;
  if (col === 'kind') return String(FL_TALK_KINDS[x.kind] || x.kind || '').toLowerCase();
  if (col === 'status') return Object.keys(FL_TALK_STATUS).indexOf(x.status);
  if (col === 'on') return (x.entity_type ? _flTalkRecLabel(x.entity_type, x.entity_id) : '').toLowerCase();
  if (col === 'for') return String(_flTalkName(x.assignee) || '').toLowerCase();
  if (col === 'by') return String(_flTalkName(x.asked_by) || '').toLowerCase();
  if (col === 'asked') return String(x.created_at || '');
  return String(x.due || '');
}
// Blank values (no due date, no record) stay at the bottom whichever way the column runs.
function _flReqSorted(rows) {
  const { col, dir } = _flReqPage.sort;
  return rows.slice().sort((a, b) => {
    const va = _flReqSortVal(a, col), vb = _flReqSortVal(b, col), ea = va === '', eb = vb === '';
    if (ea !== eb) return ea ? 1 : -1;
    const c = typeof va === 'number' ? va - vb : String(va).localeCompare(String(vb));
    return (c * dir) || (String(a.due || '9999').localeCompare(String(b.due || '9999'))) || (b.number - a.number);
  });
}
// Column widths (Jun, 22 Nov: "make the column width adjustable?"): drag a header's right edge; double-click it to go
// back to automatic. Kept per person as a synced view preference. A drag or a click on the handle never sorts.
const _FL_REQ_COLW = 'formlab_req_colw';
function _flReqColW() { try { const o = JSON.parse(localStorage.getItem(_FL_REQ_COLW) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (_) { return {}; } }
function _flReqColWSave(o) { const v = JSON.stringify(o); if (typeof saveViewPref === 'function') saveViewPref(_FL_REQ_COLW, v); else { try { localStorage.setItem(_FL_REQ_COLW, v); } catch (_) {} } }
function _flReqResize() {
  const table = document.getElementById('fl-req-table'); if (!table) return;
  const ths = Array.from(table.querySelectorAll('thead th')), W = _flReqColW();
  const put = (i, w) => {
    const px = w ? w + 'px' : '';
    ths[i].style.width = ths[i].style.minWidth = ths[i].style.maxWidth = px;
    table.querySelectorAll('tbody tr').forEach(tr => { const td = tr.children[i]; if (!td) return;
      // A narrowed column wraps its text (Jun, 22 Nov: "auto wrap?"); nothing is cut off.
      td.style.maxWidth = px; td.style.whiteSpace = w ? 'normal' : (i > 5 ? 'nowrap' : ''); td.style.overflowWrap = w ? 'anywhere' : ''; });
  };
  ths.forEach((th, i) => {
    const key = th.dataset.col;
    th.style.position = 'relative';
    if (W[key] > 0) put(i, W[key]);
    const h = document.createElement('span'); h.className = 'col-rh'; th.appendChild(h);
    h.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); });
    h.addEventListener('dblclick', e => { e.stopPropagation(); e.preventDefault(); const o = _flReqColW(); delete o[key]; _flReqColWSave(o); put(i, 0); });
    h.addEventListener('mousedown', e => {
      e.stopPropagation(); e.preventDefault();
      const x0 = e.clientX, w0 = th.getBoundingClientRect().width; let w = 0;
      const move = ev => { w = Math.round(Math.max(60, w0 + ev.clientX - x0)); put(i, w); };
      const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
        if (w) { const o = _flReqColW(); o[key] = w; _flReqColWSave(o); } };
      document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
    });
  });
}
function _flReqSet(k, v) { _flReqPage[k] = v; _flReqDraw(); }
function _flReqClear() {
  Object.assign(_flReqPage, { q: '', st: '', kind: '', who: '' });
  ['fl-req-q', 'fl-req-st', 'fl-req-kindf', 'fl-req-whof'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  _flReqDraw();
}
// Everyone a request here is for or was asked by, by name.
function _flReqWhoOpts() {
  const el = document.getElementById('fl-req-whof'); if (!el) return;
  const ids = [...new Set((_flReqPage.rows || []).flatMap(x => [x.assignee, x.asked_by]).filter(Boolean))];
  const ppl = ids.map(id => [id, _flTalkName(id) || '']).filter(p => p[1]).sort((a, b) => a[1].localeCompare(b[1]));
  if (_flReqPage.who && !ids.includes(_flReqPage.who)) _flReqPage.who = '';
  el.innerHTML = `<option value="">Anyone</option>${ppl.map(([id, n]) => `<option value="${esc(id)}"${_flReqPage.who === id ? ' selected' : ''}>${esc(n)}</option>`).join('')}`;
}
async function renderRequestsPage() {
  const title = document.getElementById('page-title'), bar = document.getElementById('topbar-actions'), content = document.getElementById('content');
  if (title) title.textContent = flMsg('ui.page.requests', null, 'Requests');
  if (bar) bar.innerHTML = flTalkCanAsk() ? '<button class="btn btn-primary" onclick="flTalkAsk()">+ ' + flMsg('ui.talk.new_request', null, "New request") + '</button>' : '';
  if (!flTalkTeam()) { content.innerHTML = `<div class="card"><div class="card-body fl-talk-muted">${_FL_TALK_ERR['not-team']}</div></div>`; return; }
  const f = (k, l) => `<option value="${k}"${_flReqPage.f === k ? ' selected' : ''}>${l}</option>`;
  content.innerHTML = `${typeof _projSectionTabsHtml === 'function' ? _projSectionTabsHtml('requests') : ''}
    <div class="card list-card"><div class="card-header"><div class="fl-talk-tools">
      <input type="text" id="fl-req-q" placeholder="${flMsg('ui.talk.search_req_ph', null, "Search title, number, record, person or note")}" value="${esc(_flReqPage.q)}" oninput="_flReqPage.q=this.value;_flReqDraw()">
      <select data-fl-form-dd="asis" aria-label="Which requests" onchange="_flReqPage.f=this.value;_flReqDraw()">${f('mine', flMsg('ui.talk.filter_on_me', null, "On me"))}${f('asked', flMsg('ui.talk.filter_asked', null, "Asked by me"))}${f('overdue', flMsg('ui.talk.filter_overdue', null, "Late"))}${f('open', flMsg('ui.talk.filter_all_open', null, "All open"))}${f('all', flMsg('ui.talk.filter_all_closed', null, "All, closed too"))}</select>
      <select data-fl-form-dd="asis" id="fl-req-st" aria-label="Status" onchange="_flReqSet('st',this.value)"><option value="">${flMsg('ui.talk.any_status', null, "Any status")}</option>${Object.entries(FL_TALK_STATUS).map(([k, l]) => `<option value="${k}"${_flReqPage.st === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <select data-fl-form-dd="asis" id="fl-req-kindf" aria-label="Kind" onchange="_flReqSet('kind',this.value)"><option value="">Any kind</option>${Object.entries(FL_TALK_KINDS).map(([k, l]) => `<option value="${k}"${_flReqPage.kind === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
      <select data-fl-form-dd="asis" id="fl-req-whof" aria-label="Person" onchange="_flReqSet('who',this.value)"><option value="">${flMsg('ui.audit.anyone', null, "Anyone")}</option></select>
      <span id="fl-req-count" class="fl-req-count fl-talk-muted" aria-live="polite"></span>
      <div class="fl-talk-seg" id="fl-req-mode" role="group" aria-label="Show as">${['list', 'board'].map(m => `<button type="button" data-mode="${m}" class="${_flReqPage.mode === m ? 'is-on' : ''}" aria-pressed="${_flReqPage.mode === m}" onclick="_flReqMode('${m}')">${m === 'list' ? 'List' : 'Board'}</button>`).join('')}</div>
    </div></div><div class="card-body" id="fl-req-page"><span class="fl-talk-muted">Loading…</span></div></div>`;
  await _flTalkPeopleFor('', '');
  const d = await _flTalkApi().read('fl_requests', {});
  _flReqPage.rows = d && d.ok ? d.rows : null;
  if (currentView === 'requests') { _flReqWhoOpts(); _flReqDraw(); }
}
// List / Board: the buttons are drawn once with the page, so the click moves the highlight itself (Jun, 29 Oct:
// "board button doesn't light up").
function _flReqMode(m) {
  _flReqPage.mode = m;
  document.querySelectorAll('#fl-req-mode [data-mode]').forEach(b => {
    const on = b.dataset.mode === m;
    b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on));
  });
  _flReqDraw();
}
function _flReqPageReload() { if (typeof currentView !== 'undefined' && currentView === 'requests') renderRequestsPage(); }
function _flReqDraw() {
  const box = document.getElementById('fl-req-page'); if (!box) return;
  const all = _flReqPage.rows;
  if (!all) { box.innerHTML = '<span class="fl-talk-muted">' + flMsg('ui.talk.req_load_error', null, "Couldn’t load the requests. Check the connection.") + '</span>'; return; }
  const me = _flTalkMe(), today = typeof flTodayIso === 'function' ? flTodayIso() : '';
  const open = x => !['done', 'cancelled'].includes(x.status);
  const q = _flReqPage.q.trim().toLowerCase(), P = _flReqPage;
  // A picked status wins over the scope's "open only": On me + Done lists what I finished.
  const live = x => P.st ? true : open(x);
  const rows = _flReqSorted(all.filter(x => ({ mine: live(x) && x.assignee === me, asked: x.asked_by === me, overdue: open(x) && x.due && x.due < today, open: live(x), all: true })[P.f])
    .filter(x => (!P.st || x.status === P.st) && (!P.kind || x.kind === P.kind) && (!P.who || x.assignee === P.who || x.asked_by === P.who))
    .filter(x => !q || [_flTalkReq(x), x.title, x.note, x.blocked_reason, FL_TALK_KINDS[x.kind], FL_TALK_STATUS[x.status], x.due, _flTalkName(x.assignee), _flTalkName(x.asked_by),
      x.entity_type ? _flTalkRecLabel(x.entity_type, x.entity_id) : '', x.entity_type ? _flTalkRecUid(x.entity_type, x.entity_id) : ''].some(s => String(s || '').toLowerCase().includes(q))));
  const narrowed = !!(q || P.st || P.kind || P.who);
  // The count sits in the toolbar row, not on a line of its own (Jun, 22 Nov: "some wasted space").
  const cEl = document.getElementById('fl-req-count');
  if (cEl) cEl.innerHTML = all.length ? `${rows.length} of ${all.length}${narrowed ? ' · <a onclick="_flReqClear()">Clear</a>' : ''}` : '';
  if (!rows.length) { box.innerHTML = all.length ? ('<p class="fl-talk-muted" style="margin:0">' + flMsg('ui.talk.nothing_here', null, "Nothing here.") + '</p>') : ('<p class="fl-talk-muted" style="margin:0">' + flMsg('ui.talk.no_requests', null, "No requests yet. Ask for work from a record’s Request button, or + New request.") + '</p>'); return; }
  const card = x => `<a class="fl-req-card is-${esc(x.status)}" onclick="flTalkOpenRequest('${escJsAttr(x.id)}')"><b>${_flTalkReq(x)}</b> ${esc(x.title)}
      <span class="fl-talk-muted">${esc(_flTalkName(x.assignee))}${x.due ? ' · due ' + esc(x.due) : ''}${open(x) && x.due && x.due < today ? ' <span class="fl-talk-late">late</span>' : ''}</span></a>`;
  if (_flReqPage.mode === 'board') {
    box.innerHTML = `<div class="fl-req-board">${Object.keys(FL_TALK_STATUS).map(st => { const l = rows.filter(x => x.status === st);
      return `<div class="fl-req-col"><div class="fl-talk-lh">${FL_TALK_STATUS[st]} (${l.length})</div>${l.map(card).join('')}</div>`; }).join('')}</div>`;
    return;
  }
  const arrow = c => P.sort.col === c && typeof sortIndicatorHtml === 'function' ? sortIndicatorHtml(P.sort.dir > 0 ? 'asc' : 'desc') : '';
  const th = ([c, l]) => `<th data-col="${c}" onclick="_flReqSort('${c}')" aria-sort="${P.sort.col === c ? (P.sort.dir > 0 ? 'ascending' : 'descending') : 'none'}" style="cursor:pointer;white-space:nowrap">${l}${arrow(c)}</th>`;
  const day = v => v ? (typeof flLocalDay === 'function' ? flLocalDay(v) : '') : '';
  box.innerHTML = `<div class="table-wrap"><table class="fl-band" id="fl-req-table"><thead><tr>${_FL_REQ_COLS.map(th).join('')}</tr></thead><tbody>${rows.map(x => `
    <tr onclick="flTalkOpenRequest('${escJsAttr(x.id)}')" style="cursor:pointer"><td><b>${_flTalkReq(x)}</b> ${esc(x.title)}</td>
      <td>${esc(FL_TALK_KINDS[x.kind] || x.kind || '')}</td>
      <td><span class="fl-talk-chip is-${esc(x.status)}">${esc(FL_TALK_STATUS[x.status])}</span></td>
      <td>${x.entity_type ? esc(_flTalkRecLabel(x.entity_type, x.entity_id)) : ''}</td><td>${esc(_flTalkName(x.assignee))}</td><td>${esc(_flTalkName(x.asked_by))}</td>
      <td style="white-space:nowrap">${esc(day(x.created_at))}</td>
      <td style="white-space:nowrap">${esc(x.due || '')}${open(x) && x.due && x.due < today ? ' <span class="fl-talk-late">late</span>' : ''}</td></tr>`).join('')}</tbody></table></div>`;
  _flReqResize();
}

// ---- The Discussions page (Projects › Discussions): every thread in the workspace, one row each ----
// Jun, 27 Oct: "where does one go to read all discussion regardless of the item?". A thread is a record's comments
// (or a request's); the row says where, the latest word and who, how many, and whether it's resolved. Walls apply
// (the rows come back only for what this person can see).
let _flDiscPage = { rows: null, f: 'open', q: '', on: 'all' };   // on: 'all' | 'records' | 'views' (Jun, 4 Nov)
async function renderDiscussionsPage() {
  const title = document.getElementById('page-title'), bar = document.getElementById('topbar-actions'), content = document.getElementById('content');
  if (title) title.textContent = flMsg('ui.page.discussions', null, 'Discussions');
  if (bar) bar.innerHTML = '';
  if (!flTalkOn()) { content.innerHTML = `<div class="card"><div class="card-body fl-talk-muted">${_FL_TALK_ERR['not-shared']}</div></div>`; return; }
  const f = (k, l) => `<option value="${k}"${_flDiscPage.f === k ? ' selected' : ''}>${l}</option>`;
  content.innerHTML = `${typeof _projSectionTabsHtml === 'function' ? _projSectionTabsHtml('discussions') : ''}
    <div class="card list-card"><div class="card-header"><div class="fl-talk-tools">
      <input type="text" placeholder="${flMsg('ui.talk.search_disc_ph', null, "Search record, comment or person")}" value="${esc(_flDiscPage.q)}" oninput="_flDiscPage.q=this.value;_flDiscDraw()">
      <select data-fl-form-dd="asis" onchange="_flDiscPage.f=this.value;_flDiscDraw()">${f('open', flMsg('ui.talk.status_open', null, "Open"))}${f('mine', flMsg('ui.talk.filter_mentions', null, "Mentions me"))}${f('started', flMsg('ui.talk.filter_part', null, "I took part"))}${f('all', flMsg('ui.talk.filter_all_resolved', null, "All, resolved too"))}</select>
      <select data-fl-form-dd="asis" onchange="_flDiscPage.on=this.value;_flDiscDraw()" aria-label="On what">${['all', 'records', 'views'].map(k => `<option value="${k}"${(_flDiscPage.on || 'all') === k ? ' selected' : ''}>${{ all: 'Records and views', records: 'Records', views: 'Shared views' }[k]}</option>`).join('')}</select>
    </div></div><div class="card-body" id="fl-disc-page"><span class="fl-talk-muted">Loading…</span></div></div>`;
  const [c, r] = await Promise.all([_flTalkApi().read('fl_comments', {}), _flTalkApi().read('fl_requests', {}), _flTalkPeopleFor('', ''), _flTalkMembers()]);
  const reqs = new Map((r && r.ok ? r.rows : []).map(x => [x.id, x]));
  if (!c || !c.ok) { _flDiscPage.rows = null; }
  else {
    const by = new Map();
    _flTalkNoteViews(c.rows);
    await _flTalkViewsCatchUp(c.rows);
    c.rows.forEach(x => { const k = `${x.entity_type}:${x.entity_id}`; if (!by.has(k)) by.set(k, []); by.get(k).push(x); });
    _flDiscPage.rows = [...by.entries()].map(([k, list]) => {
      const live = list.filter(x => x.kind === 'comment' && !x.retracted_at);
      const last = live[live.length - 1] || list[list.length - 1];
      return { type: list[0].entity_type, id: list[0].entity_id, list, live, last, req: list[0].entity_type === 'request' ? reqs.get(list[0].entity_id) : null,
               resolved: _flTalkResolved(list), at: list[list.length - 1].created_at };
    }).filter(t => t.live.length).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }
  // Opening the page is seeing what's new: rows keep their dot for this visit (from the time before), the count clears.
  _flDiscPage.seenBefore = _flDiscSeen();
  _flDiscSeenNow(); _flDiscOpened.clear(); _flDiscNew = { n: 0, keys: new Set(), ws: _flDiscNew.ws }; _flDiscNewDraw();
  if (currentView === 'discussions') _flDiscDraw();
}
function _flDiscWhere(t) {
  if (t.type === 'request') return t.req ? `${_flTalkReq(t.req)} · ${t.req.title}` : flMsg('ui.talk.a_request', null, "A request");
  const T = FL_TALK_TYPES[t.type];
  return `${_flTalkRecLabel(t.type, t.id)}${T ? '' : ''}`;
}
function _flDiscDraw() {
  const box = document.getElementById('fl-disc-page'); if (!box) return;
  const all = _flDiscPage.rows;
  if (!all) { box.innerHTML = '<span class="fl-talk-muted">' + flMsg('ui.talk.disc_load_error', null, "Couldn’t load the discussions. Check the connection.") + '</span>'; return; }
  const me = _flTalkMe(), q = _flDiscPage.q.trim().toLowerCase();
  const rows = all.filter(t => ({ open: !t.resolved && !_flDiscViewClosed(t), mine: t.list.some(x => (x.mentions || []).includes(me) && !x.retracted_at),
                                  started: t.list.some(x => x.author === me), all: true })[_flDiscPage.f])
    .filter(t => { const v = /^view:/.test(t.type || ''); return _flDiscPage.on === 'views' ? v : _flDiscPage.on === 'records' ? !v : true; })
    .filter(t => !q || [_flDiscWhere(t), ...t.live.map(x => x.body), ...t.live.map(x => x.author_name)].some(s => String(s || '').toLowerCase().includes(q)));
  if (!rows.length) { box.innerHTML = `<p class="fl-talk-muted" style="margin:0">${all.length ? flMsg('ui.talk.nothing_here', null, "Nothing here.") : flMsg('ui.talk.no_discussions', null, "No discussions yet. Start one from any record: Discuss in the top bar.")}</p>`; return; }
  box.innerHTML = rows.map(t => {
    const T = FL_TALK_TYPES[t.type], noun = t.type === 'request' ? 'request' : T && T.view ? `${T.page || 'shared'} view` : (T ? T.noun : 'record');
    const open = t.type === 'request' ? `flTalkOpenRequest('${escJsAttr(t.id)}')` : `flTalkGoTo('${escJsAttr(t.type)}','${escJsAttr(t.id)}','${escJsAttr((t.last.context && t.last.context.tab) || '')}')`;
    const people = [...new Set(t.live.map(x => x.author))].slice(0, 4);
    const mentioned = t.list.some(x => (x.mentions || []).includes(me) && !x.retracted_at);
    const unread = _flTalkUnread().by.get(`${t.type}:${t.id}`) || 0;
    const sb = _flDiscPage.seenBefore, fresh = !unread && sb && t.live.some(x => x.author !== me && String(x.created_at) > sb);
    return `<a class="fl-disc-row${t.resolved || _flDiscViewClosed(t) ? ' is-resolved' : ''}${unread ? ' is-unread' : ''}${fresh ? ' is-fresh' : ''}" onclick="${open}">
        <span class="fl-disc-faces">${people.map(u => _flTalkAvatar(_flTalkName(u), u, 24)).join('')}</span>
        <span class="fl-disc-main">
          <span class="fl-disc-where"><span class="fl-disc-noun">${esc(noun)}</span> <b>${esc(_flDiscWhere(t))}</b>
            ${t.resolved ? '<span class="fl-talk-chip is-done">' + flMsg('ui.talk.resolved', null, "Resolved") + '</span>' : ''}${mentioned ? '<span class="fl-talk-chip is-open">@ ' + flMsg('ui.rv.you', null, "you") + '</span>' : ''}</span>
          <span class="fl-disc-last"><b>${_flTalkWhoHtml(t.last)}</b>: ${esc(String(t.last.body || '').slice(0, 160))}${String(t.last.body || '').length > 160 ? '…' : ''}</span>
        </span>
        <span class="fl-disc-meta">${unread ? `<span class="fl-talk-newb"><i class="fl-talk-dot" aria-hidden="true"></i>${flMsg('ui.rv.new_count', { n: unread }, "{{n}} new")}</span>` : fresh ? '<i class="fl-disc-freshdot" title="New since you last looked" aria-label="New since you last looked"></i>' : ''}<span class="fl-disc-n">${t.live.length}</span><span class="fl-talk-muted">${esc(_flTalkAgo(t.at))}</span></span>
      </a>`;
  }).join('');
}

// ---- New in Discussions (Jun, 13 Nov): a quiet dot for comments that aren't addressed to you ----
// Mentions, replies and threads you've written in reach the bell. Everything else new since you last opened
// Projects › Discussions shows only as a still dot on Projects and a count on the Discussions tab: no bell, no email,
// no animation. "Last opened" is a synced view preference (formlab_disc_seen), so it follows you across devices.
const _FL_DISC_SEEN = 'formlab_disc_seen';
let _flDiscNew = { n: 0, keys: new Set(), ws: null };
const _flDiscOpened = new Set();   // threads opened since: their news is read, so not counted again
function flDiscNewCount() { return _flDiscNew.n; }
function _flDiscSeen() { try { return localStorage.getItem(_FL_DISC_SEEN) || ''; } catch (_) { return ''; } }
function _flDiscSeenNow() {
  const v = new Date().toISOString();
  if (typeof saveViewPref === 'function') saveViewPref(_FL_DISC_SEEN, v); else { try { localStorage.setItem(_FL_DISC_SEEN, v); } catch (_) {} }
}
async function flDiscNewRefresh() {
  const api = _flTalkApi();
  if (!flTalkOn() || !api || typeof api.newSince !== 'function') { _flDiscNew = { n: 0, keys: new Set(), ws: null }; _flDiscNewDraw(); return; }
  const seen = _flDiscSeen();
  if (!seen) { _flDiscSeenNow(); return; }   // first time here: start counting from now, never a flood of old ones
  const ws = api.ws(), r = await api.newSince(seen);
  if (ws !== api.ws() || !r || !r.ok) return;
  const mine = _flTalkUnread().ids;   // already in the bell: not counted twice
  const rows = r.rows.filter(x => !mine.has(x.id) && !_flDiscOpened.has(`${x.entity_type}:${x.entity_id}`));
  _flDiscNew = { n: rows.length, keys: new Set(rows.map(x => `${x.entity_type}:${x.entity_id}`)), ws };
  _flDiscNewDraw();
}
function _flDiscNewDraw() {
  const n = _flDiscNew.n, nav = document.getElementById('nav-projects');
  if (nav) {
    let d = nav.querySelector('.fl-disc-navdot');
    if (n && !d) { nav.insertAdjacentHTML('beforeend', '<i class="fl-disc-navdot" aria-hidden="true"></i>'); d = nav.querySelector('.fl-disc-navdot'); }
    if (d) { if (n) d.title = `${n} new comment${n === 1 ? '' : 's'} in Discussions`; else d.remove(); }
  }
  document.querySelectorAll('.inv-section-tab').forEach(b => {
    if (!/navigate\('discussions'\)/.test(b.getAttribute('onclick') || '')) return;
    let c = b.querySelector('.fl-disc-tabn');
    if (n && !c) { b.insertAdjacentHTML('beforeend', '<span class="fl-disc-tabn"></span>'); c = b.querySelector('.fl-disc-tabn'); }
    if (c) { if (n) c.textContent = String(n); else c.remove(); }
  });
}

// ---- What the AI assistant sees of discussions and requests (js/gemini.js buildDbContext) ----
// They aren't in the device's copy of the workspace, so a copy is fetched just before a question (walls apply: these
// are the person's own reads). The owner's switch that keeps restricted projects from the AI (flAiDb) applies too.
let _flTalkAi = null;
async function flTalkAiRefresh() {
  if (!flTalkOn() || !flTalkToAi()) { _flTalkAi = null; return; }   // 0204: nothing fetched while the owner keeps them out
  const ws = _flTalkApi().ws();
  if (_flTalkAi && _flTalkAi.ws === ws && Date.now() - _flTalkAi.at < 30000) return;
  const [c, r] = await Promise.all([_flTalkApi().read('fl_comments', {}), _flTalkApi().read('fl_requests', {}), _flTalkPeopleFor('', '')]);
  if (!c || !c.ok || !r || !r.ok) return;
  _flTalkNoteViews(c.rows);   // a view's name for its thread, shared or not
  _flTalkAi = { ws, at: Date.now(), comments: c.rows, requests: r.rows };
}
// 0204: the owner's switch (Settings › Security): off, the AI assistant gets none of it.
function flTalkToAi() { try { const p = window.__pro.getMemberPolicy(); return !p || p.talkToAi !== false; } catch (_) { return true; } }
function flTalkAiRows() {
  const a = _flTalkAi;
  if (!flTalkToAi()) return null;
  if (!a || a.ws !== (_flTalkApi() && _flTalkApi().ws())) return null;
  let ok = () => true;
  if (typeof flAiLeavesOutRestricted === 'function' && flAiLeavesOutRestricted()) {
    const shown = new Set((flAiDb().projects || []).map(p => p.id));
    ok = x => !x.project_id || shown.has(x.project_id);
  }
  return { comments: a.comments.filter(ok), requests: a.requests.filter(ok), label: _flTalkRecLabel, name: _flTalkName, req: _flTalkReq };
}

// ---- The inbox: the bell's rows (review pill + For you list) ----
let _flTalkInbox = null;
let _flTalkInboxAt = 0;
let _flTalkInboxWs = null;
function flTalkInboxStale() { return Date.now() - _flTalkInboxAt > 60000 || _flTalkInboxWs !== _flTalkApi().ws(); }   // the 60 s poll's pace; live events refresh sooner
async function flTalkInboxRefresh() {
  if (!flTalkOn()) { _flTalkInbox = null; return; }
  _flTalkInboxAt = Date.now();   // before the call: the pill asks again only after a minute (or in another workspace)
  const ws = _flTalkApi().ws();
  if (_flTalkInboxWs !== ws) _flTalkInbox = null;   // another workspace's rows never show here
  _flTalkInboxWs = ws;
  const d = await _flTalkApi().rpc('fl_inbox', {});
  if (ws !== _flTalkApi().ws()) return;
  _flTalkInbox = d && Array.isArray(d.assigned) ? d : null;
  if (_flTalkInbox) await _flTalkViewsCatchUp([...(_flTalkInbox.mentions || []), ...(_flTalkInbox.replies || [])]);
  await _flTalkPeopleFor('', '');
  _flTalkInboxDrawn();
  flDiscNewRefresh();   // the quiet "new in Discussions" count rides the same cadence; not awaited
}
// Seen on view (Jun, 27 Oct: "when 'for you' card has multiple items, update on the spot after an item is viewed"): the
// local inbox drops what you just saw at once (pill, badges, the Dashboard's For you rows), then the server records it
// and the inbox is read again. Requests on you stay listed while open (they're work, not news); only their "new" goes.
function flTalkMarkSeen(items) {
  const ib = _flTalkInbox, set = new Set(items);
  if (ib) {
    const hit = x => set.has('c:' + x.id);
    [...(ib.mentions || []), ...(ib.replies || [])].forEach(x => { if (hit(x)) x.seen = true; });
    (ib.assigned || []).forEach(x => { if (set.has('r:' + x.id)) x.seen = true; });
    ib.asked = (ib.asked || []).filter(x => !set.has('r:' + x.id));
    _flTalkInboxDrawn();
  }
  return _flTalkApi().rpc('fl_inbox_mark', { p_items: items }).then(() => flTalkInboxRefresh());
}
// Everything that shows the inbox, redrawn from it (no fetch).
function _flTalkInboxDrawn() {
  if (typeof flReviewPillUpdate === 'function') flReviewPillUpdate();
  _flTalkBadges();
  if (typeof currentView !== 'undefined' && currentView === 'dashboard' && typeof dashRefreshPanel === 'function') dashRefreshPanel('needs-attention');
}
// Unread (Jun, 27 Oct: "new/unread messages should indicate by flashing or animating"): the comments addressed to me
// (mentions, replies, my threads' news) not yet seen, by thread. From the inbox; marking a thread read happens on view.
function _flTalkUnread() {
  const ib = _flTalkInbox, by = new Map(), ids = new Set();
  if (!ib) return { by, ids };
  [...(ib.mentions || []), ...(ib.replies || [])].filter(x => !x.seen).forEach(x => {
    if (ids.has(x.id)) return;
    ids.add(x.id); const k = `${x.type}:${x.entityId}`; by.set(k, (by.get(k) || 0) + 1);
  });
  return { by, ids };
}
// Put the "n new" badges where threads show (record bars, the Discussions page) without fetching anything.
function _flTalkBadges() {
  const { by } = _flTalkUnread();
  document.querySelectorAll('.fl-talk-bar').forEach(bar => {
    const n = by.get(`${bar.dataset.talkType}:${bar.dataset.talkId}`) || 0, pill = bar.querySelector('.fl-talk-pill');
    bar.classList.toggle('has-unread', n > 0); bar.dataset.unread = String(n);
    let b = pill && pill.querySelector('.fl-talk-newb');
    if (n && pill && !b) { pill.insertAdjacentHTML('beforeend', '<span class="fl-talk-newb"></span>'); b = pill.querySelector('.fl-talk-newb'); }
    if (b) { if (n) b.innerHTML = `<i class="fl-talk-dot" aria-hidden="true"></i>${n} new`; else b.remove(); }
  });
  if (typeof currentView !== 'undefined' && currentView === 'discussions') _flDiscDraw();
  // The panel's tabs too (13 Nov): a reply in a thread you moved away from gets its dot.
  const strip = document.querySelector('#fl-talk-drawer .fl-talk-tabs');
  if (strip) { const html = _flTalkTabsHtml(); if (strip.innerHTML !== html) { strip.innerHTML = html; _flTalkStripEdges(strip); } }
}
// What the bell counts: unseen mentions, requests on me not yet seen (or late), requests I asked that changed, and (0202)
// unseen replies to me and news in my threads (folded into "mentions" on the pill: both are words addressed to you).
function flTalkInboxCounts() {
  const ib = _flTalkInbox; if (!ib) return { mentions: 0, assigned: 0, asked: 0 };
  return { mentions: ib.mentions.filter(x => !x.seen).length + (ib.replies || []).filter(x => !x.seen).length,
           assigned: ib.assigned.length, asked: ib.asked.length };   // every open request on you, as the list and the Dashboard count them (27 Oct)
}
// Topics (Jun, 28 Oct: "messages about the same item, can they be merged in expandable topic"): the new mentions and
// replies grouped by the record (or request) they're on, newest topic first. Each: { type, id, label, msgs (oldest first) }.
const _flTalkReqKnown = new Map();   // request id → row (or null while it is being fetched)
function flTalkTopics() {
  const ib = _flTalkInbox; if (!ib) return [];
  const seen = new Set(), by = new Map();
  [...ib.mentions.filter(x => !x.seen).map(x => ({ ...x, why: 'mention' })), ...(ib.replies || []).filter(x => !x.seen)].forEach(x => {
    if (seen.has(x.id)) return; seen.add(x.id);
    const k = `${x.type}:${x.entityId}`;
    if (!by.has(k)) by.set(k, { type: x.type, id: x.entityId, msgs: [] });
    by.get(k).msgs.push(x);
  });
  // A request that is neither on you nor asked by you (you were mentioned, or it was reassigned away: 17 Nov) is looked
  // up once, so its line reads "REQ-0017 · …" and not "a request".
  const reqLabel = id => { const r = (ib.assigned || []).concat(ib.asked || [], _flReqPage.rows || []).find(q => q.id === id) || _flTalkReqKnown.get(id);
    if (!r && !_flTalkReqKnown.has(id)) { _flTalkReqKnown.set(id, null);
      _flTalkApi().read('fl_requests', { id }).then(d => { const x = d && d.ok && d.rows[0]; if (x) { _flTalkReqKnown.set(id, x); if (typeof window !== 'undefined') window.dispatchEvent(new Event('fl-talk')); } }).catch(() => {}); }
    return r ? `${_flTalkReq(r)} · ${r.title}` : 'a request'; };
  return [...by.values()].map(t => {
    t.msgs.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    t.label = t.type === 'request' ? reqLabel(t.id) : _flTalkRecLabel(t.type, t.id);
    t.last = t.msgs[t.msgs.length - 1];
    return t;
  }).sort((a, b) => String(b.last.at).localeCompare(String(a.last.at)));
}
function _flTalkTopicJs(t, m) { return `flTalkGoTo('${escJsAttr(t.type)}','${escJsAttr(t.id)}','${escJsAttr(((m || t.msgs[0]).tab) || '')}'${m ? `,'${escJsAttr(m.id)}'` : ''})`; }
// The one thing the bell counts, when it counts exactly one: opened straight from the top pill (js/review.js), as the
// Dashboard's chips do (Jun, 27 Oct). null when there are none or several (the pill then opens the For you list).
function flTalkInboxSingle() {
  const ib = _flTalkInbox; if (!ib) return null;
  const topics = flTalkTopics(), reqs = [...ib.assigned, ...ib.asked];
  if (topics.length + reqs.length !== 1) return null;   // several messages on ONE record are one topic: open it
  const t = topics[0];
  return t ? () => flTalkGoTo(t.type, t.id, t.msgs[0].tab || '') : () => flTalkOpenRequest(reqs[0].id);
}
// The Dashboard's For you rows (Needs attention, pinned on top; js/views/dashboard.js).
function flTalkInboxRows() {
  const ib = _flTalkInbox; if (!ib) return [];
  const today = typeof flTodayIso === 'function' ? flTodayIso() : '', out = [];
  const reqItem = x => ({ label: `${_flTalkReq(x)} · ${x.title}${x.due ? ' · due ' + x.due : ''}${x.due && x.due < today && ['open', 'in_progress', 'blocked'].includes(x.status) ? ' · late' : ''}${x.status === 'blocked' ? ' · blocked' : ''}`,
    tip: x.status === 'blocked' && x.blocked_reason ? `Blocked on: ${x.blocked_reason}` : '', js: `flTalkOpenRequest('${escJsAttr(x.id)}')` });
  if (ib.assigned.length) out.push({ key: 'talk-assigned', severity: ib.assigned.some(x => x.due && x.due < today) ? 'high' : 'med', forYou: true, count: ib.assigned.length,
    label: ib.assigned.length > 1 ? 'requests on you' : 'request on you', js: 'flReviewOpenList()', items: ib.assigned.map(reqItem) });
  if (ib.asked.length) out.push({ key: 'talk-asked', severity: 'med', forYou: true, count: ib.asked.length,
    label: ib.asked.length > 1 ? 'of your requests moved' : 'of your requests moved', js: 'flReviewOpenList()', items: ib.asked.map(reqItem) });
  // New mentions and replies: one row, one chip per record ("SAMP-LD-0004 · 3 new"), as in the pill's list (28 Oct).
  const topics = flTalkTopics(), n = topics.reduce((a, t) => a + t.msgs.length, 0);
  if (n) out.push({ key: 'talk-new', severity: 'med', forYou: true, count: n,
    label: `new comment${n > 1 ? 's' : ''}${topics.length > 1 ? ` in ${topics.length} discussions` : ''}`, js: 'flReviewOpenList()',
    items: topics.map(t => ({ label: `${t.label} · ${t.msgs.length} new`, tip: `${t.last.by || ''}: ${t.last.body || ''}`, js: _flTalkTopicJs(t) })) });
  return out;
}
// The For you list's own sections (js/review.js puts them under the reviews).
function flTalkInboxHtml() {
  const ib = _flTalkInbox; if (!ib) return '';
  const today = typeof flTodayIso === 'function' ? flTodayIso() : '';
  const req = x => `<a class="fl-review-li" onclick="closeModal();flTalkOpenRequest('${escJsAttr(x.id)}')"><span class="fl-review-li-name">${_flTalkReq(x)} · ${esc(x.title)}</span>
      <span class="fl-review-li-sub">${esc(FL_TALK_STATUS[x.status])}${x.due ? ' · due ' + esc(x.due) : ''}${x.due && x.due < today ? ' · <span class="fl-talk-late">late</span>' : ''}${x.seen ? '' : ' · new'}</span></a>`;
  const asked = x => `<a class="fl-review-li" onclick="closeModal();flTalkOpenRequest('${escJsAttr(x.id)}')"><span class="fl-review-li-name">${_flTalkReq(x)} · ${esc(x.title)}</span>
      <span class="fl-review-li-sub">${_flTalkNameHtml(_flTalkName(x.updated_by))}: ${esc(FL_TALK_STATUS[x.status].toLowerCase())}${x.status === 'blocked' && x.blocked_reason ? ', ' + esc(x.blocked_reason) : ''}</span></a>`;
  // Jun, 27 Oct: "it says 2, but when opens, it shows 4": the list shows what the pill counts, the new ones (a seen
  // mention lives on in its thread and Projects › Discussions).
  const all = flTalkTopics(), topics = all.slice(0, 15);
  // A topic: the record, how many are new and from whom, the latest line; ▸ shows each message (opens at that one).
  const msg = (t, x) => `<a class="fl-review-li fl-fy-msg" onclick="${esc(_flTalkTopicJs(t, x))}"><span class="fl-review-li-name">${_flTalkNameHtml(x.by)} <span class="fl-fy-why">${x.why === 'mention' ? flMsg('ui.talk.why_mention', null, "mentioned you") : x.why === 'reply' ? flMsg('ui.talk.why_reply', null, "replied to you") : flMsg('ui.talk.why_wrote', null, "wrote")}</span></span>
      <span class="fl-review-li-sub"><q>${esc(x.body || '')}</q> · ${esc(_flTalkAgo(x.at))}</span></a>`;
  const topic = t => { const who = [...new Set(t.msgs.map(x => x.by).filter(Boolean))];
    return `<div class="fl-fy-topic"><a class="fl-review-li fl-fy-head" onclick="${esc(_flTalkTopicJs(t))}">
        <span class="fl-review-li-name">${esc(t.label)} <span class="fl-fy-n">${t.msgs.length} new</span></span>
        <span class="fl-review-li-sub">${who.map(_flTalkNameHtml).join(', ')} · ${esc(_flTalkAgo(t.last.at))}: <q>${esc(String(t.last.body || '').slice(0, 120))}</q></span></a>
      ${t.msgs.length > 1 ? `<button type="button" class="fl-fy-exp" aria-expanded="false" title="Show each message" onclick="event.stopPropagation();const o=this.parentNode.classList.toggle('is-open');this.setAttribute('aria-expanded',o)"><svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      <div class="fl-fy-msgs">${t.msgs.map(x => msg(t, x)).join('')}</div>` : ''}</div>`; };
  const newN = all.reduce((a, t) => a + t.msgs.length, 0);
  return (ib.assigned.length ? `<div class="fl-review-lh">Requests on you (${ib.assigned.length})</div>${ib.assigned.map(req).join('')}` : '')
    + (ib.asked.length ? `<div class="fl-review-lh">Your requests that moved (${ib.asked.length})</div>${ib.asked.map(asked).join('')}` : '')
    + (topics.length ? `<div class="fl-review-lh">${newN} new in ${all.length} discussion${all.length > 1 ? 's' : ''}</div>${topics.map(topic).join('')}` : '')
    + (flTalkTeam() ? `<a class="fl-talk-all" onclick="closeModal();navigate('requests')">${flMsg('ui.talk.all_requests', null, "All requests ›")}</a>` : '');
}

// Live: a request or comment landing moves the bell and redraws an open thread (the realtime channel, js/pro/index.js).
// Jun, 27 Oct: "make sure message delivery doesn't require an exit of the discussion viewer or the item". Realtime is the
// fast path; while a thread is open and the tab is in view, a quiet check every 20 s catches anything a dropped socket
// missed (it redraws only when something changed, so typing, a reply in progress and the scroll stay as they are).
if (typeof window !== 'undefined') {
  setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (_flTalkCtx.drawer) _flTalkLoad('drawer');
    if (_flTalkCtx.req) { _flTalkLoad('req'); _flTalkReqFresh(); }
  }, 20000);
  let _flTalkTimer = null;
  window.addEventListener('fl-talk', () => {
    clearTimeout(_flTalkTimer);
    _flTalkTimer = setTimeout(() => {
      flTalkInboxRefresh();
      _flTalkLoad('drawer'); _flTalkLoad('req'); _flTalkReqFresh();
      _flTalkRefreshBars(); _flReqPageReload();
      if (typeof currentView !== 'undefined' && currentView === 'discussions') renderDiscussionsPage();
    }, 400);
  });
}
