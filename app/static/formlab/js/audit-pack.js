var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// THE AUDIT PACK (Team 3C part 2, step 5; docs/team/AUDIT_3C_DESIGN.md section 6)
// ============================================================
// One ZIP for whoever may check the audit trail (audit.check: the owner, lab managers, QA reviewers, auditors), for a
// date range or everything, built in the browser from server reads, the way exports are:
//   audit-trail.csv      every chained row (0188's fl_audit_rows: the caller's own read, so walls apply), old and new
//                        values, UTC and local time, the fingerprints and hash_input (the exact text fingerprinted)
//   earlier-activity.csv rows written by devices before the server trail began (outside the chain)
//   signatures.csv       every e-signature (ES1, 0173)
//   packages.csv         every tech-transfer package (3B, 0174), with its fingerprint and status
//   chain-check.txt      the server's check now, and this pack's own recount (every fingerprint recomputed here)
//   README.txt           what each file is, and how to recompute the chain in a few lines of Python
// The download is itself a chained row in the trail (fl_audit_pack_logged). It is the auditor's way out by design
// (3C-5b "pack-print"), so it isn't held to the list-export ability; the restricted-exports switch doesn't apply
// either (walled rows are only ever the caller's own reads).
(function () {
  // ---- A ZIP writer, store-only (no compression): enough for text, no library. --------------------------------------
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function dosTime(d) {
    return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
             date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
  }
  // files: [{ name, data: string | Uint8Array }] → Uint8Array of the whole archive.
  function flZipStore(files, when) {
    const enc = new TextEncoder(), dt = dosTime(when || new Date());
    const parts = [], central = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, dt.time, true); h.setUint16(12, dt.date, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, dt.time, true); c.setUint16(14, dt.date, true); c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((n, p) => n + p.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
    const all = [...parts, ...central, new Uint8Array(e.buffer)];
    const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
    let at = 0; for (const p of all) { out.set(p, at); at += p.length; }
    return out;
  }

  // ---- CSV: BOM, a header row, every cell quoted when it needs it (house rule: BOM on every CSV). --------------------
  // The app's csvCell (utils.js): RFC 4180 quoting, and a ' before a cell a spreadsheet would run as a formula
  // (=, +, -, @); the README's script takes that mark off again before it compares.
  function cell(v) {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : v;
    if (typeof csvCell === 'function') return csvCell(s);
    const t = String(s);
    return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }
  function csv(headers, rows) { return '﻿' + [headers, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n'; }

  const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'local'; } catch (_) { return 'local'; } })();
  function local(iso) {
    if (!iso) return '';
    try { return new Date(iso).toLocaleString('sv-SE', { timeZone: TZ === 'local' ? undefined : TZ }).replace(' ', 'T'); } catch (_) { return iso; }
  }
  async function sha256(s) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
  }

  // ---- Reading ---------------------------------------------------------------------------------------------------------
  async function pages(fetchPage) {
    const out = [];
    for (let i = 0; i < 100000; i++) {
      const r = await fetchPage(out);
      if (r.error) throw new Error(r.error.message || String(r.error));
      out.push(...(r.data || []));
      if (!r.data || r.data.length < 1000) break;
    }
    return out;
  }
  async function readAll(SB, ws, from, to, say) {
    say((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.audit-pack.ui.call.b1820d5acb", { defaultValue: "Reading the audit trail…" }) : ('Reading the audit trail…')));
    const trail = await pages(got => SB.rpc('fl_audit_rows', { p_ws: ws, p_after: got.length ? got[got.length - 1].seq : 0, p_limit: 1000, p_from: from, p_to: to }));
    say((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.audit-pack.ui.call.9f9729ecf6", { defaultValue: "Read {{p0}} trail rows. Earlier activity, signatures, packages…", p0: trail.length.toLocaleString() }) : (`Read ${trail.length.toLocaleString()} trail rows. Earlier activity, signatures, packages…`)));
    const ranged = (q, col) => { if (from) q = q.gte(col, from); if (to) q = q.lt(col, to); return q; };
    const earlier = await pages(got => ranged(SB.from('audit_log').select('ts, actor_email, actor_name, action, entity_type, entity_id, summary, extra, source, device_ts')
      .eq('workspace_id', ws).is('seq', null), 'ts').order('ts').order('id').range(got.length, got.length + 999));
    const signatures = await pages(got => ranged(SB.from('fl_signatures').select('signed_at, signer_name, signer_email, meaning, entity_table, entity_id, uid, version, content_hash, reason, method, project_id, id')
      .eq('workspace_id', ws), 'signed_at').order('signed_at').order('id').range(got.length, got.length + 999));
    const packages = await pages(got => ranged(SB.from('deliverables').select('number, version, kind, status, source_table, source_id, source_uid, source_version, recipient, content_hash, issued_at, issued_by_name, issued_by_email, signature_id, superseded_at, supersede_reason, revoked_at, revoke_reason, id')
      .eq('workspace_id', ws), 'issued_at').order('issued_at').order('id').range(got.length, got.length + 999));
    const check = await SB.rpc('fl_audit_verify', { p_ws: ws });
    return { trail, earlier, signatures, packages, check: check.error ? { error: check.error.message } : check.data };
  }

  // This pack's own recount: every fingerprint recomputed here, each link, and the gaps (rows this pack doesn't hold).
  async function recount(trail) {
    let bad = [], links = [], gaps = [];
    for (let i = 0; i < trail.length; i++) {
      const r = trail[i];
      if (await sha256(r.hash_input) !== r.hash) bad.push(r.seq);
      if (i > 0) {
        const prev = trail[i - 1];
        if (+r.seq !== +prev.seq + 1) gaps.push(`${+prev.seq + 1}–${+r.seq - 1}`);
        else { try { if (JSON.parse(r.hash_input)[0] !== prev.hash) links.push(r.seq); } catch (_) { links.push(r.seq); } }
      }
    }
    return { bad, links, gaps };
  }

  // ---- The files -------------------------------------------------------------------------------------------------------
  function files(d, meta) {
    const T = d.trail.map(r => [r.seq, r.ts, local(r.ts), r.source, r.actor_name, r.actor_email, r.action, r.entity_type, r.entity_id, r.uid, r.name,
      r.summary, r.changes, r.reason, r.extra && r.extra.reasonMissing ? 'yes' : '', r.extra, r.device_ts, r.prev_hash, r.hash, r.hash_input]);
    const E = d.earlier.map(r => [r.ts, local(r.ts), r.source || 'device', r.actor_name, r.actor_email, r.action, r.entity_type, r.entity_id, r.summary, r.extra, r.device_ts]);
    const S = d.signatures.map(s => [s.signed_at, local(s.signed_at), s.signer_name, s.signer_email, s.meaning, s.entity_table, s.entity_id, s.uid, s.version, s.content_hash, s.reason, s.method, s.id]);
    const P = d.packages.map(p => [p.number, p.version, p.kind, p.status, p.source_table, p.source_id, p.source_uid, p.source_version, p.recipient, p.content_hash,
      p.issued_at, p.issued_by_name, p.issued_by_email, p.signature_id, p.superseded_at, p.supersede_reason, p.revoked_at, p.revoke_reason, p.id]);
    const c = d.check || {}, rc = meta.recount;
    const first = d.trail[0], last = d.trail[d.trail.length - 1];
    const missing = d.trail.filter(r => r.extra && r.extra.reasonMissing).length;
    const check = [
      flMsg('ui.audpack.chk_title', { p0: meta.workspace }, "Audit pack: {{p0}}"),
      flMsg('ui.audpack.chk_made', { p0: meta.made, p1: meta.who, p2: TZ }, "Made {{p0}} (UTC) by {{p1}}; local times in {{p2}}."),
      flMsg('ui.audpack.chk_range', { p0: meta.range }, "Range: {{p0}}."),
      '',
      flMsg('ui.audpack.chk_server', null, "The server's check, now (fl_audit_verify):"),
      c.error ? flMsg('ui.audpack.chk_could_not_run', { p0: c.error }, "  could not run: {{p0}}") : flMsg('ui.audpack.chk_server_result', { p0: c.intact ? flMsg('ui.audpack.chk_intact', null, "INTACT") : flMsg('ui.audpack.chk_broken', null, "BROKEN"), p1: c.rows != null ? c.rows + ' ' + flMsg('ui.frg.word_row_many', null, "rows") : '', p2: c.intact ? '' : flMsg('ui.audpack.chk_first_problem', { p0: c.at, p1: c.problem }, " · first problem at row #{{p0}} ({{p1}})") }, "  {{p0}}: {{p1}}{{p2}}"),
      c.head ? flMsg('ui.audpack.chk_head', { p0: c.head }, "  newest fingerprint (head): {{p0}}") : '',
      c.trimmedThrough ? flMsg('ui.audpack.chk_trimmed', { p0: c.trimmedThrough }, "  the chain starts after row #{{p0}} (a retention, with Part 11 controls off)") : '',
      '',
      flMsg('ui.audpack.chk_recount', null, "This pack's own recount (every fingerprint recomputed in the browser that made it):"),
      flMsg('ui.audpack.chk_pack_rows', { p0: d.trail.length, p1: first ? flMsg('ui.audpack.chk_pack_rows_span', { p0: first.seq, p1: last.seq }, " (#{{p0}} to #{{p1}})") : '' }, "  rows in this pack: {{p0}}{{p1}}"),
      flMsg('ui.audpack.chk_bad', { p0: rc.bad.length ? rc.bad.join(', ') : flMsg('ui.list.none', null, "none") }, "  fingerprints that don't match their row: {{p0}}"),
      flMsg('ui.audpack.chk_links', { p0: rc.links.length ? rc.links.join(', ') : flMsg('ui.list.none', null, "none") }, "  rows that don't link to the one before: {{p0}}"),
      flMsg('ui.audpack.chk_gaps', { p0: rc.gaps.length ? rc.gaps.join(', ') : flMsg('ui.list.none', null, "none") }, "  gaps (rows not in this pack: outside the range, or behind restricted projects you can't see): {{p0}}"),
      flMsg('ui.audpack.chk_missing_reasons', { p0: missing }, "  changes to approved work saved without a reason (\"No reason given\"): {{p0}}"),
      '',
    ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\r\n');
    const readme = [
      flMsg('ui.audpack.rm_title', { p0: meta.workspace }, "TTLab audit pack: {{p0}}"),
      flMsg('ui.audpack.rm_made', { p0: meta.made, p1: meta.who, p2: meta.range }, "Made {{p0}} (UTC) by {{p1}}. Range: {{p2}}."),
      '',
      'audit-trail.csv',
      flMsg('ui.audpack.rm_trail_a', null, "  Every row of the audit trail the server wrote, in order (seq). time_utc is the server's time; time_local is the"),
      flMsg('ui.audpack.rm_trail_b', { p0: TZ }, "  same moment in {{p0}}. changes holds each changed field as {field: [old, new]}. reason is the reason for change"),
      flMsg('ui.audpack.rm_trail_c', null, "  given with the save; reason_missing is \"yes\" for a change to approved work saved without one."),
      flMsg('ui.audpack.rm_trail_d', null, "  Each row carries prev_hash (the row before's fingerprint), hash (this row's) and hash_input, the exact text the"),
      flMsg('ui.audpack.rm_trail_e', null, "  fingerprint is taken over: SHA-256 of hash_input (UTF-8) is hash, hash_input's first element is prev_hash, and"),
      flMsg('ui.audpack.rm_trail_f', null, "  its other elements are the row's own columns (the script below compares them, so an edited column shows too)."),
      flMsg('ui.audpack.rm_trail_g', null, "  A row can't be changed, removed or put in another order without the fingerprints after it no longer matching."),
      'earlier-activity.csv',
      flMsg('ui.audpack.rm_earlier', null, "  Activity written by devices before the server trail began. Kept as it was, outside the chain."),
      'signatures.csv',
      flMsg('ui.audpack.rm_sig_a', null, "  Every electronic signature: who signed, its meaning (approved, override, withdrawn, released), the record and"),
      flMsg('ui.audpack.rm_sig_b', null, "  version, and content_hash, the fingerprint of the record's content as signed."),
      'packages.csv',
      flMsg('ui.audpack.rm_pkg_a', null, "  Every tech-transfer package: number, version, status (issued, superseded, revoked), the formula and version it"),
      flMsg('ui.audpack.rm_pkg_b', null, "  freezes, and content_hash, the fingerprint of the frozen content."),
      flMsg('ui.audpack.rm_csv_cell', null, "In every CSV a cell that starts with =, +, - or @ has a ' in front, so a spreadsheet shows it instead of running it."),
      'chain-check.txt',
      flMsg('ui.audpack.rm_chain_check', null, "  The server's check of the whole trail when this pack was made, and this pack's own recount."),
      '',
      flMsg('ui.audpack.rm_recompute', null, "To recompute the chain yourself (Python 3, nothing to install):"),
      '',
      '  import csv, hashlib, json',
      '  TEXT = {"actor_email": 4, "actor_name": 5, "action": 6, "record_type": 7, "record_id": 8,',
      '          "record_code": 9, "record_name": 10, "summary": 11, "reason": 13}',
      '  JSON = {"changes": 12, "extra": 14}',
      '  def plain(v):  # the \' a spreadsheet-safe cell starts with, before =, +, -, @',
      '      return v[1:] if v[:1] == "\'" and v[1:2] in ("=", "+", "-", "@", "\\t", "\\r", "\\n") else v',
      '  def utc(s):  # a UTC time to microseconds, however it is written',
      '      s = s.replace("Z", "+00:00"); d, _, f = s[:s.rindex("+")].partition(".")',
      '      return d + "." + (f + "000000")[:6]',
      '  prev = None',
      '  for r in csv.DictReader(open("audit-trail.csv", encoding="utf-8-sig", newline="")):',
      '      r = {k: plain(v or "") for k, v in r.items()}',
      '      body = json.loads(r["hash_input"])',
      '      if hashlib.sha256(r["hash_input"].encode("utf-8")).hexdigest() != r["hash"]: print("row", r["seq"], "changed")',
      '      if body[1] != int(r["seq"]): print("row", r["seq"], "out of place")',
      '      if utc(r["time_utc"]) != utc(body[2]): print("row", r["seq"], "time differs from what was fingerprinted")',
      '      for col, i in TEXT.items():',
      '          if (r[col] or None) != body[i]: print("row", r["seq"], col, "differs from what was fingerprinted")',
      '      for col, i in JSON.items():',
      '          if (json.loads(r[col]) if r[col] else None) != body[i]: print("row", r["seq"], col, "differs from what was fingerprinted")',
      '      if prev is not None and body[0] != prev: print("row", r["seq"], "not linked to the row before")',
      '      prev = r["hash"]',
      '  print("checked")',
      '',
      flMsg('ui.audpack.rm_pin_a', null, "The newest fingerprint (in chain-check.txt) pins the trail up to this pack: keep a copy outside TTLab, and no"),
      flMsg('ui.audpack.rm_pin_b', null, "later rewrite of these rows can go unnoticed."),
      '',
    ].join('\r\n');
    return [
      { name: 'audit-trail.csv', data: csv(['seq', 'time_utc', `time_local (${TZ})`, 'source', 'actor_name', 'actor_email', 'action', 'record_type', 'record_id',
        'record_code', 'record_name', 'summary', 'changes', 'reason', 'reason_missing', 'extra', 'device_time_utc', 'prev_hash', 'hash', 'hash_input'], T) },
      { name: 'earlier-activity.csv', data: csv(['time_utc', `time_local (${TZ})`, 'source', 'actor_name', 'actor_email', 'action', 'record_type', 'record_id', 'summary', 'extra', 'device_time_utc'], E) },
      { name: 'signatures.csv', data: csv(['signed_at_utc', `signed_at_local (${TZ})`, 'signer_name', 'signer_email', 'meaning', 'record_table', 'record_id', 'record_code',
        'version', 'content_hash', 'reason', 'method', 'signature_id'], S) },
      { name: 'packages.csv', data: csv(['number', 'version', 'kind', 'status', 'source_table', 'source_id', 'source_code', 'source_version', 'recipient', 'content_hash',
        'issued_at_utc', 'issued_by_name', 'issued_by_email', 'signature_id', 'superseded_at_utc', 'supersede_reason', 'revoked_at_utc', 'revoke_reason', 'package_id'], P) },
      { name: 'chain-check.txt', data: check },
      { name: 'README.txt', data: readme },
    ];
  }

  // ---- Making one, and the dialog --------------------------------------------------------------------------------------
  async function flAuditPackBuild(opts) {
    const SB = window.__supabase, p = window.__pro, user = p && p.getCurrentUser ? p.getCurrentUser() : null;
    if (!SB || !user || !user.workspaceId) throw new Error(flMsg('ui.audpack.err_signin', null, "Sign in to a Team workspace first."));
    // Every record's old and new values: for anyone but an auditor it is a whole-workspace export, so the members'
    // export setting and the Bulk export ability apply (logged by the pack's own trail row, not twice). An auditor's
    // way out by design (3C-5b), so not for them.
    const auditor = typeof flIsAuditorCaps === 'function' && flIsAuditorCaps(window.flMyCaps);
    if (!auditor && typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'the audit pack', { format: 'zip', audit: false })) {
      throw new Error(flMsg('ui.audpack.err_export_limited', null, "Exports are limited for your role in this workspace, so the audit pack isn\u2019t available to you."));
    }
    const ws = user.workspaceId, say = opts.say || (() => {});
    const d = await readAll(SB, ws, opts.from || null, opts.to || null, say);
    say((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.audit-pack.ui.call.d35c41f5f0", { defaultValue: "Recomputing every fingerprint…" }) : ('Recomputing every fingerprint…')));
    const rc = await recount(d.trail);
    const made = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const range = opts.from || opts.to ? flMsg('ui.audpack.range_between', { p0: opts.fromLabel || flMsg('ui.audpack.range_start', null, "the start"), p1: opts.toLabel || flMsg('ui.audpack.range_now', null, "now") }, "{{p0}} to {{p1}}") : flMsg('ui.audpack.range_all', null, "everything");
    const zip = flZipStore(files(d, { workspace: user.workspaceName || ws, made, who: user.email || '', range, recount: rc }));
    const logged = await SB.rpc('fl_audit_pack_logged', { p_ws: ws, p_from: opts.from || null, p_to: opts.to || null, p_rows: d.trail.length });
    if (logged.error || !(logged.data && logged.data.ok)) throw new Error(flMsg('ui.audpack.err_log_failed', null, "The download couldn’t be recorded in the audit trail, so the pack wasn’t saved. Try again."));
    const name = 'audit-pack-' + String(user.workspaceName || 'workspace').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) + '-' + made.slice(0, 10) + '.zip';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    return { rows: d.trail.length, recount: rc, check: d.check, name };
  }

  window.proAuditPackDialog = function () {
    showModal(flMsg('ui.audpack.dialog_title', null, "Download audit pack"), `
      <p style="margin:0 0 10px;font-size:13px;line-height:1.5">${flMsg('ui.audpack.dialog_intro', null, "One ZIP: the audit trail with old and new values and its fingerprints, signatures, packages, the chain check and a README on checking it yourself. The download is recorded in the audit trail.")}</p>
      <div style="display:flex;gap:12px;flex-wrap:wrap">
        <div class="form-group" style="margin:0"><label>${flMsg('ui.audpack.from', null, "From")} <span style="color:var(--text-muted);font-weight:400">${flMsg('ui.tt.optional', null, '(optional)')}</span></label><input id="ap-from" type="date"></div>
        <div class="form-group" style="margin:0"><label>${flMsg('ui.audpack.to', null, "To")} <span style="color:var(--text-muted);font-weight:400">${flMsg('ui.audpack.optional_included', null, '(optional, included)')}</span></label><input id="ap-to" type="date"></div>
      </div>
      <div style="font-size:12px;color:var(--text-muted);margin-top:6px">${flMsg('ui.audpack.leave_empty', null, "Leave both empty for everything.")}</div>
      <div id="ap-status" aria-live="polite" style="font-size:12.5px;margin-top:10px"></div>`, () => {
      const f = (document.getElementById('ap-from') || {}).value, t = (document.getElementById('ap-to') || {}).value;
      if (f && t && t < f) { flRefuse(flMsg('ui.audpack.err_date_order', null, '"To" is before "From".'), 'ap-to'); return false; }
      // Whole local days: from the start of From to the end of To.
      const from = f ? new Date(f + 'T00:00:00').toISOString() : null, to = t ? new Date(new Date(t + 'T00:00:00').getTime() + 864e5).toISOString() : null;
      const st = document.getElementById('ap-status'), go = document.querySelector('#modal-backdrop .btn-primary');
      const say = (m) => { if (st) st.textContent = m; };
      if (go) go.disabled = true;
      flAuditPackBuild({ from, to, fromLabel: f || null, toLabel: t || null, say }).then(r => {
        closeModal();
        const ok = !r.recount.bad.length && !r.recount.links.length && (!r.check || r.check.intact !== false);
        toast(flMsg('ui.audpack.toast_saved', { p0: r.rows.toLocaleString(), p1: ok ? flMsg('ui.audpack.toast_ok', null, ', every fingerprint checks out') : flMsg('ui.audpack.toast_problem', null, ': the chain check found a problem (see chain-check.txt)') }, "Audit pack saved: {{p0}} trail rows{{p1}}."));
      }, e => { say(''); if (go) go.disabled = false; toast(flMsg('ui.audpack.toast_failed', { p0: e && e.message || e }, "Couldn’t make the audit pack: {{p0}}")); });
      return false;   // stays open while it builds
    }, false, null, flMsg('ui.audpack.btn_build', null, "Build and download"));
  };

  if (typeof window !== 'undefined') { window.flZipStore = flZipStore; window.flAuditPackBuild = flAuditPackBuild; }
})();
