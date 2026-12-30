var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// EQUIPMENT CALIBRATION (Pro: equipment.calibration, build 22p)
// ------------------------------------------------------------
// Capture + due state for each instrument: how often it is calibrated
// (calIntervalMonths), a history of calibrations (calibrations[]: date, by,
// result, next due, certificate, notes), and what follows from them — OK /
// due soon / overdue / failed — on the equipment page, the Equipment list,
// Needs Attention, smart search, the AI and MCP.
//
// ENFORCEMENT is not here: flagging or blocking data recorded on an overdue
// or out-of-service instrument, and qualification records with review, are the
// Team slice (equipment.calibrationOps, features.js).
//
// Both fields ride the equipment record (the full record syncs as JSONB, so no
// migration). Free keeps the data and shows it read-only, as Regulatory does.
// ============================================================

const EQ_CAL_SOON_DAYS = 30;
// The longest interval taken as real (20 years). Anything above, at or below zero, or not a
// number counts as "no interval": a typo like 1e9 months used to throw in the date maths
// and take the Equipment list and the dashboard down with it.
const EQ_CAL_MAX_MONTHS = 240;
const EQ_CAL_RESULTS = [
  { value: 'pass',     label: flMsg('ui.audit.cal.pass', null, "Pass"),                 hint: flMsg('ui.ecal.hint_pass', null, "within tolerance as found") },
  { value: 'adjusted', label: flMsg('ui.audit.cal.adjusted_pass', null, "Adjusted, then pass"),  hint: flMsg('ui.ecal.hint_adjusted', null, "out of tolerance as found, adjusted and verified") },
  { value: 'fail',     label: flMsg('ui.audit.cal.fail', null, "Fail"),                 hint: flMsg('ui.ecal.hint_fail', null, "out of tolerance; take it out of service") },
];
const _EQ_CAL_RESULT_LABEL = Object.fromEntries(EQ_CAL_RESULTS.map(r => [r.value, r.label]));

// Today in LOCAL time (flTodayIso when utils.js is loaded; the MCP copy passes its own).
function _eqCalToday() {
  if (typeof flTodayIso === 'function') return flTodayIso();
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function eqCalOn() { return typeof hasFeature !== 'function' || hasFeature('equipment.calibration'); }
// Whole months, 1..EQ_CAL_MAX_MONTHS, else 0.
function eqCalInterval(e) {
  const n = Math.round(Number(e && e.calIntervalMonths));
  return (n >= 1 && n <= EQ_CAL_MAX_MONTHS) ? n : 0;
}
const _EQ_CAL_ISO = /^\d{4}-\d{2}-\d{2}$/;
// Ids go into onclick="fn('…')": escJsAttr (utils.js) also covers the ' that esc() leaves.
function _eqCalJs(v) { return typeof escJsAttr === 'function' ? escJsAttr(v) : String(v == null ? '' : v).replace(/[^\w-]/g, ''); }

// Newest first; entries without a date last. Two on the same day (a fail, then the
// adjusted re-calibration) are ordered by when they were logged, the later first.
function eqCalHistory(e) {
  const list = (e && Array.isArray(e.calibrations)) ? e.calibrations.filter(c => c && typeof c === 'object') : [];
  return list.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))
    || String(b.loggedAt || '').localeCompare(String(a.loggedAt || '')));
}

// Calendar months, clamped to the month's last day (Jan 31 + 1 mo = Feb 28/29), as
// flDateAddIso (utils.js) — kept here so the MCP server's vendored copy needs nothing else.
function _eqCalAddMonths(iso, months) {
  months = Math.round(Number(months));
  if (!_EQ_CAL_ISO.test(String(iso || '')) || !(months > 0) || months > EQ_CAL_MAX_MONTHS) return '';
  const [y, m, d] = String(iso).split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  if (!isFinite(first.getTime())) return '';
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))).toISOString().slice(0, 10);
}
function _eqCalDays(fromIso, toIso) {
  const a = Date.parse(fromIso + 'T00:00:00Z'), b = Date.parse(toIso + 'T00:00:00Z');
  return (isFinite(a) && isFinite(b)) ? Math.round((b - a) / 864e5) : null;
}

// The calibration state of one instrument, as of `todayIso` (default today).
//   state: 'none'    — not tracked (no interval, no history), or Retired
//          'never'   — an interval is set but it has never been calibrated
//          'failed'  — the latest calibration failed
//          'overdue' — past its due date
//          'soon'    — due within EQ_CAL_SOON_DAYS
//          'ok'
//   due: the next due date (the latest entry's own nextDue, else its date + the interval)
function eqCalStatus(e, todayIso) {
  const today = todayIso || _eqCalToday();
  const interval = eqCalInterval(e);
  const hist = eqCalHistory(e);
  const last = hist[0] || null;
  // Results are written lower-case; an imported "FAIL" is still a fail.
  const result = last ? String(last.result || '').trim().toLowerCase() : '';
  const base = { state: 'none', due: '', last: last ? (last.date || '') : '', lastResult: result, interval, daysToDue: null, count: hist.length };
  if (!e || e.status === 'Retired') return base;
  if (!last) return interval ? { ...base, state: 'never' } : base;
  // A failed instrument has no next due date: it needs a passing calibration first.
  if (result === 'fail') return { ...base, state: 'failed' };
  // A next due that is not a date (an import's "soon") falls back to the interval.
  const due = (_EQ_CAL_ISO.test(String(last.nextDue || '')) ? last.nextDue : '') || _eqCalAddMonths(last.date, interval) || '';
  const days = due ? _eqCalDays(today, due) : null;
  if (!due) return { ...base, state: 'ok' };
  const state = days < 0 ? 'overdue' : days <= EQ_CAL_SOON_DAYS ? 'soon' : 'ok';
  return { ...base, state, due, daysToDue: days };
}

const _EQ_CAL_TONE = {
  ok:      'background:var(--dk-green-bg, #dcfce7);color:var(--dk-green-fg, #166534)',
  soon:    'background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #92400e)',
  overdue: 'background:var(--dk-red-bg, #fee2e2);color:var(--dk-red-fg, #b91c1c)',
  failed:  'background:var(--dk-red-bg, #fee2e2);color:var(--dk-red-fg, #b91c1c)',
  never:   'background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #92400e)',
};
// One line: what the instrument's calibration says right now.
function eqCalStatusText(st) {
  if (!st || st.state === 'none') return '';
  const d = st.daysToDue;
  if (st.state === 'never') return flMsg('ui.ecal.never', null, "Never calibrated");
  if (st.state === 'failed') return flMsg('ui.ecal.failed', null, "Failed calibration");
  if (st.state === 'overdue') return flMsg('ui.ecal.overdue_due', { d: -d, due: st.due }, "Overdue {{d}} d · due {{due}}");
  if (st.state === 'soon') return d === 0 ? flMsg('ui.dash.sig.pull_today', null, "due today") : flMsg('ui.ecal.due_in_due', { d, due: st.due }, "Due in {{d}} d · {{due}}");
  return st.due ? flMsg('ui.ecal.ok_due', { due: st.due }, "OK · due {{due}}") : flMsg('ui.inv.ok', null, "OK");
}
// short: the state alone, for the Calibration card, whose row goes on to say Next due (30 Nov: "OK · due 2027-11-30"
// sat right before "Next due 2027-11-30"). The Equipment list keeps the date in its chip.
function eqCalChipHtml(st, short) {
  if (!st || st.state === 'none') return '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
  if (short) {
    const d = st.daysToDue;
    const t = { ok: flMsg('ui.inv.ok', null, "OK"), never: flMsg('ui.ecal.never', null, "Never calibrated"), failed: flMsg('ui.ecal.failed', null, "Failed calibration"), overdue: flMsg('ui.ecal.overdue', { d: -d }, "Overdue {{d}} d"), soon: d === 0 ? flMsg('ui.dash.sig.pull_today', null, "due today") : flMsg('ui.ecal.due_in', { d }, "Due in {{d}} d") }[st.state] || eqCalStatusText(st);
    return `<span class="badge eq-cal-chip" style="${_EQ_CAL_TONE[st.state] || ''};font-size:11px">${esc(t)}</span>`;
  }
  return `<span class="badge eq-cal-chip" style="${_EQ_CAL_TONE[st.state] || ''};font-size:11px" title="${esc(st.last ? flMsg('ui.ecal.last_calibrated', { date: st.last }, "Last calibrated {{date}}") + (st.lastResult ? ' (' + (_EQ_CAL_RESULT_LABEL[st.lastResult] || st.lastResult) + ')' : '') : flMsg('ui.ecal.no_log', null, "No calibration logged yet"))}">${esc(eqCalStatusText(st))}</span>`;
}
// Sort key for the list column: most urgent first when ascending.
function eqCalSortKey(e) {
  const st = eqCalStatus(e);
  const rank = { failed: 0, overdue: 1, never: 2, soon: 3, ok: 4, none: 9 }[st.state];
  return `${rank}|${st.due || '9999'}`;
}

// Readings to doubt after a calibration found the unit out of tolerance (dogfooding 28 Nov: RV-1 failed and nothing
// said which of its 8 reports came after its last pass). Every Fail or Adjusted (out of tolerance as found) entry opens
// a window: reports dated after the last good calibration before it, up to the failure's repair (the first good entry
// after it), or to today while it still fails; an Adjusted one ends at the adjustment. A window stays open until someone
// closes its review with a reason (e.calReviews, Jun 30 Nov: "Yes, do that"); later calibrations never close it (it
// used to close "two entries on", and two passes logged the same day cleared every doubt). Retested readings leave it
// on their own (the retest replaces them). `tests` = the reports that used this unit.
function eqCalReviews(e) { return (e && Array.isArray(e.calReviews)) ? e.calReviews.filter(r => r && r.calId) : []; }
// The review on a bad calibration entry, if one is closed (the latest word on it: closed, or reopened).
function eqCalReviewOf(e, calId) {
  const rs = eqCalReviews(e).filter(r => r.calId === calId).sort((x, y) => String(x.at || '').localeCompare(String(y.at || '')));
  const last = rs[rs.length - 1];
  return last && !last.reopened ? last : null;
}
// Every window, newest first: { calId, kind, at, since, until, fixedAt, review }.
// A failure with no good calibration on record before it looks back this far when the instrument has no interval set.
const EQ_CAL_LOOKBACK_MONTHS = 12;
function _eqCalSubMonths(iso, months) {
  const [y, m, d] = String(iso).split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 - months + 1, 0)).getUTCDate();
  const t = new Date(Date.UTC(y, m - 1 - months, Math.min(d, last)));
  return t.toISOString().slice(0, 10);   // a calendar date built in UTC, not "today": no time-zone shift
}
// Where a window starts, in words: "since its last good calibration (2026-08-28)", or for a look-back
// "since 2025-11-22 (one calibration interval before the failure; no good calibration on record before it)".
function eqCalSinceText(w) {
  if (!w || !w.since) return flMsg('ui.ecal.before_any_good', null, "before any good calibration on record");
  if (!w.lookBack) return flMsg('ui.ecal.since_last_good', { date: w.since }, "since its last good calibration ({{date}})");
  return flMsg('ui.ecal.since_lookback', { date: w.since, interval: w.lookBackDefault ? flMsg('ui.ecal.n_months', { n: w.lookBack }, "{{n}} months") : flMsg('ui.ecal.one_interval', null, "one calibration interval") }, "since {{date}} ({{interval}} before the failure; no good calibration on record before it)");
}
function eqCalWindows(e, todayIso) {
  const hist = eqCalHistory(e);
  const res = (c) => String((c && c.result) || '').trim().toLowerCase();
  const good = (c) => ['pass', 'adjusted'].includes(res(c));
  const out = [];
  hist.forEach((bad, i) => {
    const kind = res(bad);
    if (kind !== 'fail' && kind !== 'adjusted') return;
    const before = hist.slice(i + 1).find(good);
    let fixed = null; for (let j = i - 1; j >= 0; j--) { if (good(hist[j])) { fixed = hist[j]; break; } }
    const until = kind === 'adjusted' ? (bad.date || '') : ((fixed && fixed.date) || todayIso || _eqCalToday());
    // No good calibration on record before the failure (Jun, 1 Dec: "One interval back"): the window reaches back one
    // calibration interval from the failure (12 months when no interval is set), not to the instrument's first reading.
    let since = (before && before.date) || '', lookBack = 0, lookBackDefault = false;
    if (!since && _EQ_CAL_ISO.test(String(bad.date || ''))) {
      lookBack = eqCalInterval(e) || EQ_CAL_LOOKBACK_MONTHS; lookBackDefault = !eqCalInterval(e);
      since = _eqCalSubMonths(bad.date, lookBack);
    }
    // untilAt: when the calibration that ends the window was entered (the adjustment itself, or the repair's pass).
    // On that day, a report entered after it was taken on the corrected instrument (Jun, 1 Dec: RV-2's "Reference
    // check, after calibration" read In doubt because the window took the whole day).
    const ender = kind === 'adjusted' ? bad : (fixed && fixed.date === until ? fixed : null);
    const untilAt = (ender && ender.loggedAt) || '';
    out.push({ calId: bad.id || '', kind, at: bad.date || '', since, lookBack, lookBackDefault, until, untilAt, fixedAt: kind === 'fail' && fixed ? (fixed.date || '') : '', review: bad.id ? eqCalReviewOf(e, bad.id) : null });
  });
  return out;
}
function _eqCalWindowTests(w, tests) {
  const day = (t) => String((t && t.testDate) || '').split('T')[0];
  const after = (t) => !!(w.untilAt && t && t.createdAt && String(t.createdAt) > String(w.untilAt));
  return (tests || []).filter(t => { const d = day(t); return d && (!w.since || d > w.since) && (!w.until || d < w.until || (d === w.until && !after(t))); })
    .sort((a, b) => day(a).localeCompare(day(b)));
}
// ---- Batches made on it (dogfooding 24 Dec: BATCH-0260 was weighed on a balance that failed four days later, and nothing
// said so, because only tested batches were looked at) ----
// Every instrument a batch names: its Equipment Used list, or the single field older batches carry.
function eqCalBatchUses(e, b) {
  if (!e || !b) return false;
  const nm = String(e.name || '').trim().toLowerCase();
  const list = Array.isArray(b.equipmentUsedList) && b.equipmentUsedList.length ? b.equipmentUsedList : [{ name: b.equipmentUsed, equipmentId: b.equipmentUsedId }];
  return list.some(x => x && (x.equipmentId ? x.equipmentId === e.id : (!!nm && String(x.name || '').trim().toLowerCase() === nm)));
}
// The made batches of a window, by the day they were prepared; the same day rule as the reports'.
function _eqCalWindowBatches(w, e, batches) {
  return (batches || []).filter(b => {
    if (!b || b._trashed || b.deletedAt || ['Planned', 'Cancelled'].includes(b.status) || !eqCalBatchUses(e, b)) return false;
    const d = String(b.preparedDate || '').split('T')[0] || (typeof flLocalDay === 'function' ? flLocalDay(b.createdAt) : '');
    const after = !!(w.untilAt && b.createdAt && String(b.createdAt) > String(w.untilAt));
    return !!d && (!w.since || d > w.since) && (!w.until || d < w.until || (d === w.until && !after));
  });
}
// What a batch was made on that then failed: [{ eqId, calId, name, short, why }], one per instrument with an open window.
// Stands until that instrument's review is closed: no retest re-weighs a batch.
function eqCalBatchDoubts(equipment, b, todayIso) {
  const out = [];
  (equipment || []).forEach(e => {
    if (!e || e._trashed || !eqCalBatchUses(e, b)) return;
    const w = eqCalWindows(e, todayIso).find(x => !x.review && _eqCalWindowBatches(x, e, [b]).length);
    if (!w) return;
    const name = e.name || e.uid || 'an instrument', bad = w.kind === 'adjusted' ? 'was found out of tolerance' : 'failed calibration';
    out.push({ eqId: e.id, calId: w.calId, name, short: `${name} ${bad} ${w.at}`, why: `${name} ${bad} on ${w.at}, after this batch was made on it.` });
  });
  return out;
}
// The latest window still open (its review not closed), with its reports and batches; null when none is open.
// { calId, kind, at, since, until, fixedAt, tests, batches, made (the ones made on it), open (how many windows are open) }
function eqCalSuspect(e, tests, todayIso) {
  const open = eqCalWindows(e, todayIso).filter(w => !w.review);
  if (!open.length) return null;
  const w = open[0];
  const hit = _eqCalWindowTests(w, tests);
  const made = typeof _eqCalWindowBatches === 'function' && typeof db !== 'undefined' ? _eqCalWindowBatches(w, e, db.batches) : [];
  const batches = made.slice();
  hit.forEach(t => {
    const sm = (typeof db !== 'undefined' && db.samples || []).find(x => x && x.id === t.sampleId);
    const b = sm && sm.batchId ? (db.batches || []).find(x => x && x.id === sm.batchId && !x._trashed) : null;
    if (b && !batches.includes(b)) batches.push(b);
  });
  return { calId: w.calId, kind: w.kind, at: w.at, since: w.since, lookBack: w.lookBack, lookBackDefault: w.lookBackDefault, until: w.until, untilAt: w.untilAt, fixedAt: w.fixedAt, tests: hit, batches, made, open: open.length };
}
// A batch someone released since this calibration was logged: its hold was decided, so it isn't offered again
// (dogfooding 24 Dec: BATCH-0258, retested and released, still read "Put 1 batch on hold").
function eqCalBatchDecided(e, sus, b) {
  const h = b && b.fgHold, c = sus && ((e && e.calibrations) || []).find(x => x && x.id === sus.calId);
  return !!(h && h.releasedAt && String(h.at || '') >= String((c && c.loggedAt) || (sus && sus.at) || ''));
}
// What a review would close over: the reports whose doubted readings no retest replaced, and the batches still held or
// not decided. { tests, held, undecided }
function eqCalUnresolved(e, sus, tests) {
  const retested = new Set((tests || []).filter(t => t && !t._trashed && t.retestOf).map(t => t.retestOf));
  const held = b => !!(b.fgHold && b.fgHold.at && !b.fgHold.releasedAt);
  return { tests: sus.tests.filter(t => !retested.has(t.id)), held: sus.batches.filter(held),
    undecided: sus.batches.filter(b => !held(b) && !eqCalBatchDecided(e, sus, b)) };
}

// ---- Readings in doubt (Jun, 30 Nov: "Flag doubtful readings"; shared with the MCP server) ----
// A reading is in doubt when it was saved while its instrument was Out of service (m.instrumentOos, stamped by the app's
// test save) or it falls in a failed / out-of-tolerance calibration's window (eqCalSuspect). insOf(m, t) resolves a
// reading's instrument to { name, equipmentId } (the app's _trMeasInstrument; the MCP server passes it resolved).
// eqCalDoubtIndex: Map testId → [{ eqId, lname, why }]; eqCalReadingDoubt: { why } or null.
// Every instrument a reading was taken with: its own, then the ones named under Also used (24 Dec: solids by oven take an
// oven and a balance, and a reading could name only one).
function eqCalReadingUnits(m, t, insOf) {
  return [(insOf && insOf(m, t)) || {}, ...(m && Array.isArray(m.alsoUsed) ? m.alsoUsed : [])].filter(r => r && (r.equipmentId || r.name));
}
function eqCalDoubtIndex(equipment, tests, insOf, todayIso) {
  const map = new Map();
  (equipment || []).forEach(e => {
    if (!e || e._trashed) return;
    const open = eqCalWindows(e, todayIso).filter(w => !w.review);
    if (!open.length) return;   // nothing to doubt
    const lname = String(e.name || '').trim().toLowerCase();
    const match = (m, t) => eqCalReadingUnits(m, t, insOf).some(r => r.equipmentId ? r.equipmentId === e.id : (!!lname && String(r.name || '').trim().toLowerCase() === lname));
    const used = (tests || []).filter(t => t && (t.measurements || []).some(m => match(m, t)));
    const name = e.name || e.uid || flMsg('ui.test.instrument_fallback', null, "Instrument");
    open.forEach(w => {
      const hit = _eqCalWindowTests(w, used);
      if (!hit.length) return;
      const from = !w.since || w.lookBack ? eqCalSinceText(w) : flMsg('ui.ecal.after_last_good', { date: w.since }, "after its last good calibration ({{date}})");
      const why = w.kind === 'adjusted' ? flMsg('ui.ecal.taken_adjusted', { name, from, at: w.at }, "Taken on {{name}} {{from}}; it was found out of tolerance on {{at}}.")
        : w.fixedAt ? flMsg('ui.ecal.taken_before_repair', { name, from, fixedAt: w.fixedAt, at: w.at }, "Taken on {{name}} {{from}} and before the repair passed on {{fixedAt}}; it failed calibration on {{at}}.")
        : flMsg('ui.ecal.taken_failed', { name, from, at: w.at }, "Taken on {{name}} {{from}}; it failed calibration on {{at}} and has not passed since.");
      // short: the same in a few words, for compact uses (the AI context).
      const short = `${name} ${w.kind === 'adjusted' ? 'out of tolerance' : 'failed calibration'} ${w.at}`;
      const d = { eqId: e.id, lname, why, short };
      hit.forEach(t => { const l = map.get(t.id) || []; if (!l.some(x => x.eqId === d.eqId)) { l.push(d); map.set(t.id, l); } });
    });
  });
  return map;
}
function eqCalReadingDoubt(m, t, index, insOf) {
  if (!m) return null;
  if (m.instrumentOos) return { why: flMsg('ui.ecal.measured_oos', { name: m.instrumentOos.name || flMsg('ui.test.instrument_fallback', null, "Instrument"), at: m.instrumentOos.at ? ' (' + m.instrumentOos.at + ')' : '' }, "Measured while {{name}} was Out of service{{at}}."),
    short: `${m.instrumentOos.name || 'instrument'} Out of service${m.instrumentOos.at ? ' ' + m.instrumentOos.at : ''}` };
  const list = t && index ? index.get(t.id) : null;
  if (!list) return null;
  const units = eqCalReadingUnits(m, t, insOf);
  const hit = list.find(d => units.some(r => { const nm = String(r.name || '').trim().toLowerCase(); return r.equipmentId ? r.equipmentId === d.eqId : (!!nm && nm === d.lname); }));
  return hit ? { why: hit.why, short: hit.short } : null;
}

// ---- The Calibration card on the equipment page ----
function eqCalCardHtml(e) {
  const on = eqCalOn();
  const hist = eqCalHistory(e);
  if (!on && !hist.length && !e.calIntervalMonths) {
    return `<div class="card" style="margin-top:16px"><div class="card-header"><h2>${flMsg('ui.col.calibration', null, "Calibration")}</h2></div>
      <div class="card-body" style="text-align:center;padding:20px 18px">
        <div style="font-size:22px;line-height:1"><span class="fl-pro" aria-hidden="true"></span></div>
        <div style="margin-top:8px;font-weight:700;font-size:14px;color:var(--dk-blue-fg, #2563eb)">${flMsg('ui.ecal.pro_feature', null, "Calibration tracking is a Pro feature")}</div>
        <div style="margin:8px auto 14px;max-width:360px;font-size:12.5px;color:var(--text-muted);line-height:1.55">${flMsg('ui.ecal.pro_desc', null, "Set how often this instrument is calibrated, log each calibration with its certificate, and see what is due or overdue across the lab.")}</div>
        <button class="btn btn-primary btn-sm" onclick="proUpsell('equipment.calibration')">${flMsg('ui.stk.whats_in_pro', null, "What's in Pro?")}</button>
      </div></div>`;
  }
  const st = eqCalStatus(e);
  const interval = eqCalInterval(e);
  const files = Array.isArray(e.fileAttachments) ? e.fileAttachments : [];
  const certName = (id) => { const f = files.find(a => a && a.id === id); return f ? (f.name || f.title || f.url || flMsg('ui.frg.certificate', null, "Certificate")) : ''; };
  const editBtns = on ? `<div style="display:flex;gap:6px">
      <button class="btn btn-secondary btn-sm" onclick="openEqCalIntervalModal('${_eqCalJs(e.id)}')">${interval ? flMsg('ui.ecal.every_mo', { n: interval }, "Every {{n}} mo") : flMsg('ui.ecal.set_interval', null, "Set interval")}</button>
      <button class="btn btn-primary btn-sm" onclick="openEqCalLogModal('${_eqCalJs(e.id)}')">${flMsg('ui.ecal.log_cal_btn', null, "+ Log calibration")}</button>
    </div>` : `<button class="btn btn-secondary btn-sm" onclick="proUpsell('equipment.calibration')"><span class="fl-pro" aria-hidden="true"></span> Pro</button>`;
  const summary = st.state === 'none'
    ? `<div style="color:var(--text-muted);font-size:13px">${flMsg('ui.ecal.not_tracked', null, "Not tracked yet. Set how often it is calibrated, or log its last calibration.")}</div>`
    : `<div style="display:flex;flex-wrap:wrap;gap:10px 22px;align-items:center;font-size:13px">
        ${eqCalChipHtml(st, true)}
        <span><span style="color:var(--text-muted)">${flMsg('ui.ecal.last', null, "Last")}</span> <strong>${esc(st.last || '—')}</strong>${st.lastResult ? ` · ${esc(_EQ_CAL_RESULT_LABEL[st.lastResult] || st.lastResult)}` : ''}</span>
        <span><span style="color:var(--text-muted)">${flMsg('ui.audit.cal.next_due_label', null, "next due")}</span> <strong>${esc(st.due || '—')}</strong></span>
      </div>${st.state === 'failed' && e.status !== 'Out of service' ? `<div style="margin-top:10px;font-size:12.5px;color:var(--dk-red-fg, #b91c1c)">${flMsg('ui.ecal.failed_notice', null, "The latest calibration failed. Set the instrument <strong>Out of service</strong> (the status beside its name) until it passes again.")}</div>` : ''}${
      // Dogfooding, 22 Nov (pH meter back in service): the card read "OK · due 2027-11-22" under an Out of service
      // badge and said nothing, where a failed calibration says to take the unit out. The way back is said too.
      (st.lastResult === 'pass' || st.lastResult === 'adjusted') && e.status === 'Out of service' ? `<div style="margin-top:10px;font-size:12.5px;color:var(--dk-amber-fg, #92400e)">${flMsg('ui.ecal.passed_oos_notice', null, "The latest calibration passed, and the instrument is still <strong>Out of service</strong>. Set it <strong>In service</strong> (the status beside its name) when it is back in use.")}</div>` : ''}`;
  const sus = typeof _eqUsageTests === 'function' ? eqCalSuspect(e, _eqUsageTests(e)) : null;
  const susHtml = sus && (sus.tests.length || sus.batches.length) ? (() => {
    const uids = sus.tests.map(t => t.uid).filter(Boolean);
    // Counts, not a run of eight batch links and "+79" (30 Nov layout check): the Equipment report and Test Reports list them.
    const when = esc(eqCalSinceText(sus));
    const nT = sus.tests.length, nB = sus.batches.length;
    const n = [nT ? `<strong>${flMsg('ui.ecal.n_reports', { n: nT }, "{{n}} test report(s)")}</strong>` : '', nB ? `<strong>${flMsg('ui.bat.n_batches', { n: nB }, "{{n}} batches")}</strong>` : ''].filter(Boolean).join(' ' + flMsg('ui.rv.and', null, "and") + ' ');
    const link = (js, t) => `<a style="cursor:pointer;font-weight:600;color:inherit;text-decoration:underline;white-space:nowrap" onclick="${js}">${t}</a>`;
    const bUids = sus.batches.map(b => b.uid).filter(Boolean);
    const opens = [uids.length ? link(`openRecordsInList('test','${_eqCalJs(uids.join(','))}')`, flMsg('ui.ecal.open_reports', null, "Open reports")) : '', bUids.length ? link(`openRecordsInList('batches','${_eqCalJs(bUids.join(','))}')`, flMsg('ui.ecal.open_batches', null, "Open batches")) : ''].filter(Boolean).join(' · ');
    const head = sus.kind === 'adjusted' ? flMsg('ui.ecal.head_adjusted', { at: esc(sus.at), n, when }, "Found out of tolerance on {{at}}: {{n}} used it {{when}}.")
      : sus.fixedAt ? flMsg('ui.ecal.head_fixed', { at: esc(sus.at), fixedAt: esc(sus.fixedAt), n, when }, "Failed on {{at}}, passed again on {{fixedAt}}: {{n}} used it {{when}} until then.")
      : flMsg('ui.ecal.head_plain', { n, when }, "{{n}} used it {{when}}.");
    return `<div class="eq-cal-suspect" style="margin-top:10px;padding:8px 10px;border-radius:8px;font-size:12.5px;background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #92400e)">${head} ${flMsg('ui.ecal.check_retest', null, "Check whether to retest.")} ${opens}${(() => { const open = sus.batches.filter(b => !(b.fgHold && b.fgHold.at && !b.fgHold.releasedAt) && !['Planned', 'Cancelled', 'Failed'].includes(b.status) && !eqCalBatchDecided(e, sus, b)).length;
      // One step to hold what these readings went into (30 Nov, Jun: "Yes, add it"; 81 batches had to be held one by one).
      // A link like "Open reports" beside it (Jun: the button "looks ugly").
      // How many already are, once some are (dogfooding 30 Nov: after the hold the link just went away).
      const onHold = sus.batches.filter(b => b.fgHold && b.fgHold.at && !b.fgHold.releasedAt).length;
      const heldTxt = onHold ? ' · <span style="white-space:nowrap">' + flMsg('ui.dash.inv.hold_count', { n: onHold }, "{{n}} on hold") + '</span>' : '';
      return (open && typeof flEqHoldSuspectUI === 'function' ? ` · <a style="cursor:pointer;font-weight:600;color:inherit;text-decoration:underline;white-space:nowrap" onclick="flEqHoldSuspectUI('${_eqCalJs(e.id)}')">${flMsg('ui.ecal.put_hold', { n: open }, "Put {{n}} batch(es) on hold")}</a>` : '') + heldTxt; })()}${
      // Closing the review is a decision with a reason (Jun, 30 Nov): later calibrations no longer close it.
      typeof flEqCloseReviewUI === 'function' && sus.calId ? ` · <a style="cursor:pointer;font-weight:600;color:inherit;text-decoration:underline;white-space:nowrap" onclick="flEqCloseReviewUI('${_eqCalJs(e.id)}','${_eqCalJs(sus.calId)}')">${flMsg('ui.ecal.close_review', null, "Close the review")}</a>` : ''}${
      sus.open > 1 ? `<div style="margin-top:4px">${flMsg('ui.ecal.earlier_open', { n: sus.open - 1 }, "{{n}} earlier failure(s) is/are still open too.")}</div>` : ''}</div>`;
  })() : '';
  // Someone who may have hidden projects sees no batch or report of theirs here (dogfooding 24 Dec: Olu, QA, read nothing
  // at all under a failed balance that three restricted batches were weighed on).
  const _caps = typeof window !== 'undefined' ? window.flMyCaps : null;
  const wallHtml = sus && Array.isArray(_caps) && !_caps.includes('project.see_all')
    ? `<div class="eq-cal-walls" style="margin-top:8px;font-size:12.5px;color:var(--text-muted)">Restricted projects you're not in aren't counted. Ask a lab manager whether they used it.</div>` : '';
  // The latest closed review, when nothing is open: who closed it, why, and the way back.
  const lastClosed = !sus ? eqCalWindows(e).find(w => w.review) : null;
  const closedHtml = lastClosed ? `<div class="eq-cal-reviewed" style="margin-top:10px;font-size:12.5px;color:var(--text-muted)">${flMsg('ui.ecal.review_closed', { at: esc(lastClosed.at), kind: lastClosed.kind === 'adjusted' ? flMsg('ui.ecal.out_of_tolerance', null, "out of tolerance") : flMsg('ui.test.failed_calibration', null, "failed calibration"), by: lastClosed.review.by ? ' ' + flMsg('ui.ecal.review_by', { by: esc(lastClosed.review.by) }, "by <span translate=\"no\">{{by}}</span>") : '', on: lastClosed.review.at && typeof flLocalDay === 'function' ? ' ' + flMsg('ui.ecal.review_on', { date: esc(flLocalDay(lastClosed.review.at)) }, "on {{date}}") : '', reason: esc(lastClosed.review.reason || '') }, "Review of the {{at}} {{kind}} closed{{by}}{{on}}: {{reason}}")}${typeof flEqReopenReviewUI === 'function' ? ` · <a style="cursor:pointer;color:var(--primary);white-space:nowrap" onclick="flEqReopenReviewUI('${_eqCalJs(e.id)}','${_eqCalJs(lastClosed.calId)}')">${flMsg('ui.ecal.reopen', null, "Reopen")}</a>` : ''}</div>` : '';
  // Dates never wrap ("2026-11-/30" in a narrow window, 30 Nov Definition tab check). Performed by is a name or a service
  // provider: the browser's translator leaves it alone (Jun, 7 Dec), as on the review's "closed by".
  const rows = hist.map(c => `<tr>
      <td style="font-variant-numeric:tabular-nums;white-space:nowrap">${esc(c.date || '—')}</td>
      <td${c.by ? ' translate="no"' : ''}>${esc(c.by || '—')}</td>
      <td>${c.result ? `<span class="badge" style="${_EQ_CAL_TONE[c.result === 'fail' ? 'failed' : c.result === 'adjusted' ? 'soon' : 'ok']};font-size:11px">${esc(_EQ_CAL_RESULT_LABEL[c.result] || c.result)}</span>` : '—'}</td>
      <td style="font-variant-numeric:tabular-nums;white-space:nowrap">${esc((String(c.result || '').toLowerCase() === 'fail' ? '' : c.nextDue) || '—')}</td>
      <td>${c.certificateId && certName(c.certificateId) ? `<a style="color:var(--primary);cursor:pointer" onclick="attachOpenInTab('${_eqCalJs(c.certificateId)}')">${esc(certName(c.certificateId))}</a>` : (c.certificateRef ? esc(c.certificateRef) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>')}</td>
      <td style="color:var(--text-muted);max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(c.notes || '')}">${esc(c.notes || '')}</td>
      <td style="text-align:right;white-space:nowrap">${on ? `<button class="btn btn-secondary btn-sm" onclick="openEqCalLogModal('${_eqCalJs(e.id)}','${_eqCalJs(c.id)}')" title="${flMsg('ui.ecal.edit_cal', null, "Edit this calibration")}">${typeof ICON !== 'undefined' && ICON.edit ? ICON.edit : flMsg('ui.test.edit', null, "Edit")}</button>` : ''}</td>
    </tr>`).join('');
  const table = hist.length ? `<div class="table-wrap" style="margin-top:14px"><table class="eq-cal-table" data-std="eqCalibration">
      <thead><tr><th>${flMsg('ui.col.date', null, "Date")}</th><th>${flMsg('ui.test.performed_by', null, "Performed by")}</th><th>${flMsg('ui.col.result', null, "Result")}</th><th>${flMsg('ui.audit.cal.next_due_label', null, "next due")}</th><th>${flMsg('ui.frg.certificate', null, "Certificate")}</th><th>${flMsg('ui.col.notes', null, "Notes")}</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table></div>` : '';
  const freeNote = on ? '' : `<div style="margin-top:10px;font-size:12px;color:var(--text-muted)">${flMsg('ui.ecal.free_note', null, "Read-only on Free: your calibration records are kept. Logging and due-date alerts are Pro.")}</div>`;
  return `<div class="card" id="eq-cal-card" style="margin-top:16px">
    <div class="card-header" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><h2>${flMsg('ui.col.calibration', null, "Calibration")}</h2>${editBtns}</div>
    <div class="card-body">${summary}${susHtml}${wallHtml}${closedHtml}${table}${freeNote}</div></div>`;
}

// ---- Interval ----
function openEqCalIntervalModal(eqId) {
  if (!eqCalOn()) { proUpsell('equipment.calibration'); return; }
  const e = typeof getEquipment === 'function' ? getEquipment(eqId) : (db.equipment || []).find(x => x.id === eqId);
  if (!e) return;
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.dialog.modal.02cf67aec3", { defaultValue: "Calibration interval" }) : ('Calibration interval')), `
    <div class="form-group"><label>${flMsg('ui.ecal.calibrate_every', null, "Calibrate every")}</label>
      <div style="display:flex;align-items:center;gap:8px"><input id="eq-cal-interval" type="number" min="0" step="1" style="width:110px" value="${esc(eqCalInterval(e) || '')}" placeholder="12" max="${EQ_CAL_MAX_MONTHS}"> <span>${flMsg('ui.ecal.months', null, "months")}</span></div>
      <div style="font-size:12px;color:var(--text-muted);margin-top:6px">${flMsg('ui.ecal.interval_hint', null, "Sets the next due date from each calibration's date. Leave empty to stop tracking a due date (the history stays).")}</div>
    </div>`, () => {
    const raw = (document.getElementById('eq-cal-interval') || {}).value;
    const n = raw === '' ? null : Math.round(Number(raw));
    if (n != null && !(n >= 0)) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.message.toast.df148a4137", { defaultValue: "Enter a number of months." }) : ('Enter a number of months.'))); return false; }
    if (n > EQ_CAL_MAX_MONTHS) { toast(flMsg('ui.ecal.err_max_months', { n: EQ_CAL_MAX_MONTHS }, "Up to {{n}} months (20 years).")); return false; }
    updateEquipment(eqId, { calIntervalMonths: n || null });
    if (typeof renderEquipmentDetail === 'function') renderEquipmentDetail(eqId);
    return true;
  }, false, null, flMsg('ui.test.save', null, "Save"));
}

// ---- Log / edit a calibration ----
function _eqCalMe() {
  try { const p = (typeof window !== 'undefined') ? window.__pro : null; const me = (p && p.getCurrentUser) ? p.getCurrentUser() : null; return me ? (me.displayName || me.email || '') : ''; } catch (_) { return ''; }
}
// Fail clears and locks Next due; another result brings the interval's date back.
function _eqCalResultDue(sel, interval) {
  const d = document.getElementById('eq-cal-due'); if (!d || !sel) return;
  const fail = sel.value === 'fail';
  d.disabled = fail;
  // The +6 mo / +1 yr / +2 yr shortcuts sit in the label, on the box's top-right corner like every other date field (30
  // Nov, Jun: "+xx month should be on top of the date box like everywhere else"; the label line is the box's width in styles.css),
  // and go with it when a Fail leaves nothing to set.
  const q = document.getElementById('eq-cal-due-quick'); if (q) q.style.display = fail ? 'none' : '';
  // The hint says why the box is empty (dogfooding 30 Nov: "No interval set: enter it here" stayed under a locked box).
  const h = document.getElementById('eq-cal-due-hint');
  if (h) { if (!h.dataset.base) h.dataset.base = h.textContent; h.textContent = fail ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.text.assigned.a1a0ecf030", { defaultValue: "None while it fails: log a passing calibration after the repair." }) : ('None while it fails: log a passing calibration after the repair.')) : h.dataset.base; }
  if (fail) { d.dataset.was = d.value; d.value = ''; d.placeholder = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.attr.placeholder.ea8c361d7a", { defaultValue: "After it passes" }) : ('After it passes')); }
  else if (!d.value) d.value = d.dataset.was || _eqCalAddMonths((document.getElementById('eq-cal-date') || {}).value || _eqCalToday(), interval) || '';
}
function openEqCalLogModal(eqId, calId) {
  if (!eqCalOn()) { proUpsell('equipment.calibration'); return; }
  const e = typeof getEquipment === 'function' ? getEquipment(eqId) : (db.equipment || []).find(x => x.id === eqId);
  if (!e) return;
  const c = calId ? (e.calibrations || []).find(x => x && x.id === calId) : null;
  // EQ1 (0186): a Technician adds calibrations; changing or deleting a logged one stays with "Edit the shared libraries".
  const caps = typeof window !== 'undefined' ? window.flMyCaps : null;
  if (c && Array.isArray(caps) && !caps.includes('library.edit')) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.message.toast.738648964d", { defaultValue: "Your role can log new calibrations, not change a logged one. Ask a lab manager or a formulator." }) : ('Your role can log new calibrations, not change a logged one. Ask a lab manager or a formulator.')));
    return;
  }
  const interval = eqCalInterval(e);
  const date = c ? (c.date || '') : _eqCalToday();
  const hint = (t) => `<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;line-height:1.4">${t}</div>`;
  const body = `<div class="form-grid">
    <div class="form-group"><label>${flMsg('ui.ecal.date_calibrated', null, "Date calibrated *")}</label><input id="eq-cal-date" type="date" value="${esc(date)}" max="${_eqCalToday()}" onchange="_eqCalAutoDue(${interval})"></div>
    <div class="form-group"><label>${flMsg('ui.test.performed_by', null, "Performed by")}</label><input id="eq-cal-by" value="${esc(c ? (c.by || '') : _eqCalMe())}" placeholder="${flMsg('ui.ecal.by_placeholder', null, "Name, or the service provider")}" data-fl-person="equipment.calibrations[].by testResults.performedBy equipment.owner"></div>
    <div class="form-group span-2"><label>${flMsg('ui.col.result', null, "Result")} *</label>
      <select id="eq-cal-result" onchange="_eqCalResultDue(this, ${interval})">${EQ_CAL_RESULTS.map(r => `<option value="${r.value}"${(c ? c.result : 'pass') === r.value ? ' selected' : ''}>${esc(r.label)} — ${esc(r.hint)}</option>`).join('')}</select>
    </div>
    <div class="form-group"><label>${flMsg('ui.audit.cal.next_due_label', null, "next due")}<span id="eq-cal-due-quick"${c && c.result === 'fail' ? ' style="display:none"' : ''}>${typeof flDateQuickHtml === 'function' ? flDateQuickHtml('eq-cal-due', { from: 'eq-cal-date', fromLabel: flMsg('ui.ecal.calibration_date', null, "calibration date"), add: [[6, 'm'], [1, 'y'], [2, 'y']] }) : ''}</span></label>
      <input id="eq-cal-due" type="date" value="${esc(c ? (c.nextDue || '') : _eqCalAddMonths(date, interval))}" data-auto="${c && c.nextDue ? '0' : '1'}" oninput="this.dataset.auto='0'"${c && c.result === 'fail' ? ' disabled placeholder="' + flMsg('ui.ecal.after_passes', null, "After it passes") + '"' : ''}>
      <div id="eq-cal-due-hint" style="font-size:11.5px;color:var(--text-muted);margin-top:4px;line-height:1.4">${c && c.result === 'fail' ? flMsg('ui.ecal.due_none_fail', null, "None while it fails: log a passing calibration after the repair.") : interval ? flMsg('ui.ecal.due_from_interval', { n: interval }, "From the interval (every {{n}} months); change it for this one if needed.") : flMsg('ui.ecal.due_no_interval', null, "No interval set: enter it here, or set one on the Calibration card.")}</div>
    </div>
    <div class="form-group" id="eq-cal-cert-wrap">${_eqCalCertFieldHtml(e, c)}</div>
    <div class="form-group span-2"><label>${flMsg('ui.col.notes', null, "Notes")}</label><textarea id="eq-cal-notes" style="min-height:56px" placeholder="${flMsg('ui.ecal.notes_placeholder', null, "As-found / as-left readings, standards used, provider…")}">${esc(c ? (c.notes || '') : '')}</textarea></div>
  </div>`;
  showModal(c ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.dialog.modal.6f1e5e4336", { defaultValue: "Edit calibration" }) : ('Edit calibration')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.dialog.modal.df5fc46cfb", { defaultValue: "Log calibration" }) : ('Log calibration')), body, () => {
    const v = (id) => ((document.getElementById(id) || {}).value || '').trim();
    const rec = {
      id: c ? c.id : (typeof uid === 'function' ? uid() : 'cal' + Date.now()),
      date: v('eq-cal-date'), by: v('eq-cal-by'), result: v('eq-cal-result') || 'pass',
      // A failed unit has no next due: it needs a passing calibration first (eqCalStatus says the same; 28 Nov the row
      // still read 2027-05-28 under a header that said Next due —).
      nextDue: v('eq-cal-result') === 'fail' ? '' : v('eq-cal-due'), notes: v('eq-cal-notes'),
      certificateId: v('eq-cal-cert') || undefined, certificateRef: v('eq-cal-certref') || undefined,
      loggedAt: c ? (c.loggedAt || new Date().toISOString()) : new Date().toISOString(),
      loggedBy: c ? (c.loggedBy || '') : _eqCalMe(),
    };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rec.date)) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.message.toast.d53c309762", { defaultValue: "Enter the date it was calibrated." }) : ('Enter the date it was calibrated.'))); return false; }
    if (rec.date > _eqCalToday()) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.message.toast.e01ef4529b", { defaultValue: "The calibration date is in the future. Log it once it is done." }) : ('The calibration date is in the future. Log it once it is done.'))); return false; }
    if (rec.nextDue && rec.nextDue < rec.date) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.message.toast.37b1b0badd", { defaultValue: "Next due is before the calibration date." }) : ('Next due is before the calibration date.'))); return false; }
    Object.keys(rec).forEach(k => rec[k] === undefined && delete rec[k]);
    // The record as it is NOW: a calibration synced in from another device while this
    // dialog was open must not be dropped by a list read when it opened.
    const cur = (typeof getEquipment === 'function' ? getEquipment(eqId) : null) || e;
    const list = (cur.calibrations || []).filter(x => x && x.id !== rec.id);
    list.push(rec);
    const patch = { calibrations: list };
    // A new Fail takes an In-service instrument out of service in the same save (dogfooding 30 Nov: the result reads
    // "Fail — out of tolerance; take it out of service", yet Tara had to open the status dialog as a second step). A
    // calibrator may set In service / Out of service (0186); Retired is left alone.
    const outNow = !c && rec.result === 'fail' && (cur.status || 'In service') === 'In service';
    if (outNow) patch.status = 'Out of service';
    // The trail says why the status moved (30 Nov: an auditor saw "In service → Out of service" with no reason).
    const _why = outNow ? `In service → Out of service: failed calibration on ${rec.date}` : '';
    if (_why) { try { if (window.__pro && typeof window.__pro.setReason === 'function') window.__pro.setReason('equipment', eqId, _why); } catch (_) {} }
    updateEquipment(eqId, patch, _why ? { auditNote: _why } : undefined);
    if (typeof renderEquipmentDetail === 'function' && typeof currentView !== 'undefined' && currentView === 'equipment-detail') renderEquipmentDetail(eqId);
    toast(c ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.message.toast.058d69c79b", { defaultValue: "Calibration updated." }) : ('Calibration updated.')) : (rec.result === 'fail' ? (outNow ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.message.toast.127a3d91aa", { defaultValue: "Calibration logged as failed. The instrument is now Out of service until it passes." }) : ('Calibration logged as failed. The instrument is now Out of service until it passes.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.message.toast.559fe91e9c", { defaultValue: "Calibration logged as failed. Keep the instrument out of use until it passes." }) : ('Calibration logged as failed. Keep the instrument out of use until it passes.')))
      : (cur.status === 'Out of service' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.message.toast.206f5721ce", { defaultValue: "Calibration logged. The instrument is still Out of service." }) : ('Calibration logged. The instrument is still Out of service.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.message.toast.822d04a1cf", { defaultValue: "Calibration logged." }) : ('Calibration logged.')))));
    return true;
  }, false, null, c ? flMsg('ui.test.save', null, "Save") : flMsg('ui.ecal.log_cal_title', null, "Log calibration"));   // the standard width (30 Nov: "this modal view is too wide")
  if (c) {
    // Delete sits in the dialog's footer, left of the buttons.
    setTimeout(() => {
      const foot = document.querySelector('#modal-backdrop .modal-footer');
      if (foot && !foot.querySelector('.eq-cal-del')) foot.insertAdjacentHTML('afterbegin', `<button class="btn btn-danger btn-sm eq-cal-del" style="margin-right:auto" onclick="deleteEqCal('${_eqCalJs(eqId)}','${_eqCalJs(c.id)}')">${flMsg('ui.test.delete', null, "Delete")}</button>`);
    }, 0);
  }
}
// The Certificate field of Log calibration, with Upload on its label line (30 Nov, Jun: "should we add a button to
// upload certificate or failure report?" → "Yes, add it"). The file lands on the instrument's Attachments, as one
// uploaded there would, and is picked here. Adding a file here asks equipment.calibrate, as logging does (0266, Jun
// 30 Nov: a Technician attaches the certificate too; the server lets a calibrator add files, never change or remove one).
function _eqCalCertFieldHtml(e, c, pickId) {
  const files = Array.isArray(e.fileAttachments) ? e.fileAttachments : [];
  const sel = pickId || (c && c.certificateId) || '';
  const hint = (t) => `<div style="font-size:11.5px;color:var(--text-muted);margin-top:4px;line-height:1.4">${t}</div>`;
  const may = !(typeof flFileCapMissing === 'function' && flFileCapMissing('equipment', 'equipment.calibrate'));
  // A quiet link on the label line, like the date shortcuts (30 Nov, Jun: the documents' button above the field "is
  // ugly, maybe go back and make it subtle"; and no "…"). A span, not a button: a <label> adopts a button inside it.
  const up = may && typeof attachAdd === 'function' ? `<span class="fl-dq"><span class="fl-dq-link" role="button" tabindex="0" onclick="_eqCalUploadCert('${_eqCalJs(e.id)}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click();}">${flMsg('ui.att.upload', null, "Upload")}</span></span>` : '';
  const opts = `<option value="">${flMsg('ui.ingf.seq_none', null, "— None —")}</option>` + files.map(a => `<option value="${esc(a.id)}"${sel === a.id ? ' selected' : ''}>${esc(a.name || a.title || a.url || a.id)}</option>`).join('');
  return `<label>${flMsg('ui.frg.certificate', null, "Certificate")}${up}</label>
      ${files.length ? `<select id="eq-cal-cert">${opts}</select>` : `<input id="eq-cal-certref" value="${esc(c ? (c.certificateRef || '') : '')}" placeholder="${flMsg('ui.ecal.cert_no', null, "Certificate no.")}">`}
      ${hint(may ? flMsg('ui.ecal.cert_hint', null, "Upload the certificate or the failure report: it is kept on this instrument's Attachments.") : flMsg('ui.ecal.cert_hint_ro', null, "A lab manager or a formulator can attach the certificate to this instrument; then pick it here."))}`;
}
function _eqCalUploadCert(eqId) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.pdf,image/*,.doc,.docx,.xlsx,.csv,.txt';
  inp.onchange = async () => {
    const file = inp.files && inp.files[0]; if (!file) return;
    const v = typeof attachValidateFile === 'function' ? attachValidateFile(file) : { ok: true };
    if (!v.ok) { toast(v.reason); return; }
    const wrap = document.getElementById('eq-cal-cert-wrap');
    if (wrap) wrap.style.opacity = '.6';
    try {
      const id = await attachAdd('equipment', eqId, 'upload', { name: file.name, mime: file.type, size: file.size, blob: file, cap: 'equipment.calibrate' });
      const e = (typeof getEquipment === 'function' ? getEquipment(eqId) : null) || (db.equipment || []).find(x => x.id === eqId);
      if (wrap && e) wrap.innerHTML = _eqCalCertFieldHtml(e, null, id);
      toast(flMsg('ui.ecal.attached', { name: file.name }, "Attached \"{{name}}\" to this instrument."));
    } catch (err) { toast(err && err.message ? err.message : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.message.toast.6f05914e16", { defaultValue: "Could not attach the file." }) : ('Could not attach the file.'))); }
    finally { if (wrap) wrap.style.opacity = ''; }
  };
  inp.click();
}
// Keep "Next due" following the date while it hasn't been typed over.
function _eqCalAutoDue(interval) {
  const due = document.getElementById('eq-cal-due'), d = document.getElementById('eq-cal-date');
  if (!due || !d || due.dataset.auto !== '1' || !interval) return;
  due.value = _eqCalAddMonths(d.value, interval);
}
function deleteEqCal(eqId, calId) {
  const e = typeof getEquipment === 'function' ? getEquipment(eqId) : null;
  if (!e) return;
  const c = (e.calibrations || []).find(x => x && x.id === calId);
  if (!c) return;
  const go = () => {
    updateEquipment(eqId, { calibrations: (e.calibrations || []).filter(x => x && x.id !== calId) });
    if (typeof renderEquipmentDetail === 'function') renderEquipmentDetail(eqId);
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.equipment-calibration.message.toast.7b4d61b676", { defaultValue: "Calibration deleted." }) : ('Calibration deleted.')));
  };
  if (typeof closeModal === 'function') closeModal();
  if (typeof confirmDataAction !== 'function') { go(); return; }
  confirmDataAction({
    title: flMsg('ui.ecal.del_title', null, "Delete this calibration?"),
    message: flMsg('ui.ecal.del_msg', { date: esc(c.date || '—'), by: c.by ? ' ' + flMsg('ui.nb.by', null, "by") + ' <span translate="no">' + esc(c.by) + '</span>' : '' }, "The calibration of <strong>{{date}}</strong>{{by}} is removed from the history. The record's audit log keeps the change."),
    confirmLabel: flMsg('ui.test.delete', null, "Delete"), danger: true, onConfirm: go,
  });
}

// ---- Needs Attention (dashboard.js) ----
// Instruments failed, overdue, never calibrated (with an interval) or due within 30 days.
function eqCalAttentionRows(todayIso) {
  if (!eqCalOn()) return [];
  const rows = [];
  (db.equipment || []).forEach(e => {
    const st = eqCalStatus(e, todayIso);
    if (['failed', 'overdue', 'never', 'soon'].includes(st.state)) rows.push({ e, st });
  });
  const rank = { failed: 0, overdue: 1, never: 2, soon: 3 };
  return rows.sort((a, b) => (rank[a.st.state] - rank[b.st.state]) || ((a.st.daysToDue ?? -1e9) - (b.st.daysToDue ?? -1e9)));
}
