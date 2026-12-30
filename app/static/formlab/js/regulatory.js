// ============================================================
// REGULATORY (Pro — regulatory.status)
// ------------------------------------------------------------
// Per-ingredient regulatory status keyed by jurisdiction, plus a
// formulation-level rollup of concerns. User-entered (TTLab provides the
// structure, not legal advice) — optionally seeded from SDS section-15 via
// the extraction pipeline in a later pass.
//
// Schema — ing.regulatory = [{
//   jurisdiction,  // 'REACH' | 'TSCA' | 'IECSC' | 'ENCS' | 'DSL'
//   status,        // see REG_STATUSES codes
//   note,          // free text
//   source,        // 'manual' (future: 'sds' | 'erp')
//   checkedDate,   // YYYY-MM-DD
// }]
// ============================================================

const REG_JURISDICTIONS = [
  { code: 'REACH', label: 'REACH', region: 'EU' },
  { code: 'TSCA',  label: 'TSCA',  region: 'US' },
  { code: 'IECSC', label: 'IECSC', region: 'China' },
  { code: 'ENCS',  label: 'ENCS',  region: 'Japan' },
  { code: 'DSL',   label: 'DSL',   region: 'Canada' },
];

const REG_STATUSES = [
  { code: 'listed',     label: 'Listed / Permitted',    color: 'var(--dk-green-fg, #15803d)' },
  { code: 'exempt',     label: 'Exempt',                color: 'var(--dk-green-fg, #15803d)' },
  { code: 'pending',    label: 'Pending registration',  color: 'var(--dk-amber-fg, #b45309)' },
  { code: 'restricted', label: 'Restricted',            color: 'var(--dk-amber-fg, #b45309)' },
  { code: 'not_listed', label: 'Not listed',            color: 'var(--dk-muted, #64748b)' },
  { code: 'banned',     label: 'Banned / Prohibited',   color: 'var(--danger)' },
];

// Severity for rollup + badges (higher = more concerning).
const REG_SEVERITY = { banned: 4, restricted: 3, pending: 3, not_listed: 1, listed: 0, exempt: 0 };

function regJurisdiction(code) { return REG_JURISDICTIONS.find(j => j.code === code) || null; }
function regStatusMeta(code) { return REG_STATUSES.find(s => s.code === code) || null; }
function ingRegulatory(ing) { return (ing && Array.isArray(ing.regulatory)) ? ing.regulatory : []; }
function regEntry(ing, code) { return ingRegulatory(ing).find(r => r.jurisdiction === code) || null; }

// ============================================================
// Provenance + staleness (Pro — part of regulatory.status). Each
// ing.regulatory[] entry carries `source` ('manual' | 'sds' | 'online') so an
// SDS-seeded value is distinguishable from a hand-entered one, plus checkedDate.
// These helpers are PURE (no DOM, no db, time passed in) so they're unit-tested.
// ============================================================
const REG_SOURCES = { manual: 'Manual', sds: 'SDS', online: 'Online' };
function regSourceLabel(src) { return REG_SOURCES[src] || 'Manual'; }
// The source to store: a user edit demotes a seeded ('sds'/'online') value to
// 'manual'; an untouched seeded value keeps its source.
function regResolveSource(filledSource, changed) {
  if (changed) return 'manual';
  return (filledSource && REG_SOURCES[filledSource]) ? filledSource : 'manual';
}
// Whole months (≈30.44 days) between a YYYY-MM-DD check date and now (millis).
// null when there's no date. Clamped at 0 (a future date isn't "negative old").
function regMonthsSince(checkedDate, nowMs) {
  if (!checkedDate) return null;
  const t = Date.parse(checkedDate);
  if (!isFinite(t) || !isFinite(nowMs)) return null;
  return Math.max(0, Math.floor(((nowMs - t) / 86400000) / 30.4375));
}
function regIsStale(checkedDate, nowMs, thresholdMonths) {
  const m = regMonthsSince(checkedDate, nowMs);
  const thr = isFinite(thresholdMonths) ? thresholdMonths : 12;
  return m != null && m >= thr;
}
// Provenance chip (+ a staleness hint when overdue) for a saved entry.
function _regProvChipHtml(source, checkedDate) {
  if (typeof esc !== 'function') return '';
  const colors = { sds: '#7c3aed', online: '#0369a1', manual: '#64748b' };
  const c = colors[source] || colors.manual;
  let html = '<span style="font-size:9.5px;padding:1px 5px;border-radius:6px;border:1px solid ' + c +
    ';color:' + c + ';white-space:nowrap" title="Source of this status">' + esc(regSourceLabel(source)) + '</span>';
  const nowMs = (typeof _regNowMs === 'function') ? _regNowMs() : Date.now();
  if (regIsStale(checkedDate, nowMs)) {
    const m = regMonthsSince(checkedDate, nowMs);
    html += ' <span style="font-size:9.5px;color:var(--dk-orange-fg, #9a3412);white-space:nowrap" title="Last checked ' + esc(checkedDate || '') +
      '. Consider re-verifying"><span class="fl-ar fl-redo"></span> ' + m + 'mo</span>';
  }
  return html;
}
// "✓ Checked today" (build 34g): re-verify a saved status without changing it.
// Staged like the rest of the form: the flag rides the status select and
// saveIngRegulatory applies today's date (and an audit line) on Save.
function _regRecheck(code) {
  const sel = document.getElementById('reg-st-' + code);
  if (!sel) return;
  sel.dataset.recheck = '1';
  const cell = document.getElementById('reg-chk-' + code);
  if (cell) cell.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.regulatory.html.template.ed01255628", { defaultValue: "{{p0}} <span style=\"color:var(--dk-blue-fg, #1d4ed8)\">(on Save)</span>", p0: esc(flTodayIso()) }) : (`${esc(flTodayIso())} <span style="color:var(--dk-blue-fg, #1d4ed8)">(on Save)</span>`));
  const btn = document.getElementById('reg-recheck-' + code);
  if (btn) { btn.disabled = true; btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.regulatory.text.assigned.b8f21762d4", { defaultValue: "✓ Marked" }) : ('✓ Marked')); }
  if (typeof _ingRegMarkDirty === 'function') _ingRegMarkDirty();
}
// User edited a jurisdiction's status/note → its provenance becomes manual.
function _regMarkEdited(code) {
  const sel = document.getElementById('reg-st-' + code);
  if (sel) sel.dataset.source = 'manual';
  if (typeof _ingRegMarkDirty === 'function') _ingRegMarkDirty();   // staged form → arm the unsaved guard
}

// Entries that warrant attention (restricted / banned / pending registration).
function regConcerns(ing) {
  return ingRegulatory(ing).filter(r => (REG_SEVERITY[r.status] || 0) >= 3);
}

// Count badge for the Regulatory tab label — red if any banned, amber otherwise.
function _regTabBadge(ing) {
  if (typeof hasFeature === 'function' && !hasFeature('regulatory.status')) return '';
  const c = regConcerns(ing);
  if (!c.length) return '';
  const color = c.some(r => r.status === 'banned') ? 'var(--danger)' : '#b45309';
  return `<span style="margin-left:5px;font-size:9.5px;background:${color};color:#fff;padding:0 5px;border-radius:8px;vertical-align:middle" title="${c.length} regulatory concern${c.length === 1 ? '' : 's'}">${c.length}</span>`;
}

// ============================================================
// Ingredient Regulatory tab
// ============================================================
function _ingRegulatoryHtml(ing, editing = false) {
  if (!ing || !ing.id) {
    return `<div class="card" style="margin-bottom:16px"><div class="card-body"><div style="font-size:12.5px;color:var(--text-muted)">Save the ingredient first to record regulatory status.</div></div></div>`;
  }
  const canReg = (typeof hasFeature === 'function') ? hasFeature('regulatory.status') : false;
  const casLine = ing.cas
    ? `Keyed to CAS <strong>${esc(ing.cas)}</strong>.`
    : `<span style="color:var(--dk-amber-fg, #b45309)">No CAS on this ingredient — add one for clarity.</span>`;

  if (!canReg) {
    // Free: show a read-only summary (if any) + Pro upsell.
    const entries = ingRegulatory(ing);
    const summary = entries.length
      ? `<div style="display:flex;flex-direction:column;gap:4px;margin-top:8px">${entries.map(r => _regReadonlyRow(r)).join('')}</div>`
      : `<div style="font-size:12.5px;color:var(--text-muted);font-style:italic;margin-top:6px">No regulatory status recorded.</div>`;
    return `<div class="card" style="margin-bottom:16px"><div class="card-body">
      <h3 class="ing-section-h">Regulatory Status</h3>
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:6px">${casLine}</div>
      ${summary}
      <div style="margin-top:12px;padding:10px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px;font-size:12.5px">
        ✦ <strong>Pro</strong> — track and edit per-jurisdiction regulatory status (REACH, TSCA, IECSC, ENCS, DSL) with a formulation-level rollup.
        <button class="btn btn-secondary btn-sm" style="margin-left:8px" onclick="proUpsell('regulatory.status')">Learn more</button>
      </div>
    </div></div>`;
  }

  // Pro, read mode: a compact read-only rollup (no editable controls) until the
  // tab's Edit button flips `editing`.
  if (!editing) {
    // Every jurisdiction in the declared order (the edit table's), so a market
    // nobody has checked reads "Not checked" instead of silently missing (34f).
    const entries = ingRegulatory(ing);
    const summary = entries.length
      ? `<div style="display:flex;flex-direction:column;gap:4px;margin-top:8px">${REG_JURISDICTIONS.map(j => _regReadonlyRow(regEntry(ing, j.code) || { jurisdiction: j.code })).join('')}</div>`
      : `<div style="font-size:12.5px;color:var(--text-muted);font-style:italic;margin-top:6px">No regulatory status recorded.</div>`;
    return `<div class="card" style="margin-bottom:16px"><div class="card-body">
      <h3 class="ing-section-h">Regulatory Status</h3>
      <div style="font-size:12px;color:var(--text-muted);margin-bottom:6px">${casLine} Status is user-entered — TTLab structures it, it isn't legal advice.</div>
      ${summary}
    </div></div>`;
  }

  const rows = REG_JURISDICTIONS.map(j => {
    const e = regEntry(ing, j.code) || {};
    const opts = `<option value="">—</option>` + REG_STATUSES.map(s => `<option value="${s.code}"${e.status === s.code ? ' selected' : ''}>${esc(s.label)}</option>`).join('');
    return `<tr>
      <td style="padding:6px 8px;white-space:nowrap"><strong>${esc(j.label)}</strong> <span style="color:var(--text-muted);font-size:11px">${esc(j.region)}</span></td>
      <td style="padding:6px 8px"><select id="reg-st-${j.code}" data-source="${esc(e.source || 'manual')}" onchange="_regMarkEdited('${j.code}')" style="height:38px;padding:0 10px;font-size:13px;border:1px solid var(--border);border-radius:10px;font-family:inherit;box-sizing:border-box">${opts}</select></td>
      <td style="padding:6px 8px"><input type="text" id="reg-note-${j.code}" value="${esc(e.note || '')}" oninput="_regMarkEdited('${j.code}')" placeholder="e.g. Annex XVII entry 28" style="height:38px;padding:0 12px;font-size:13px;border:1px solid var(--border);border-radius:10px;width:100%;font-family:inherit;box-sizing:border-box"></td>
      <td style="padding:6px 8px;color:var(--text-muted);font-size:11px;white-space:nowrap">${e.status ? `<span id="reg-chk-${j.code}">${(e.checkedDate ? esc(e.checkedDate) : '—') + ' ' + _regProvChipHtml(e.source || 'manual', e.checkedDate)}</span>
        <button type="button" class="btn btn-secondary btn-sm btn-mini" id="reg-recheck-${j.code}" style="margin-left:6px;padding:2px 8px;font-size:11px" onclick="_regRecheck('${j.code}')" data-tip="Confirm this status is still current: the checked date becomes today when you Save">✓ Checked today</button>` : '—'}</td>
    </tr>`;
  }).join('');

  return `<div class="card" style="margin-bottom:16px"><div class="card-body">
    <h3 class="ing-section-h">Regulatory Status</h3>
    <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px">${casLine} Status is user-entered — TTLab structures it, it isn't legal advice.</div>
    <table style="width:100%;border-collapse:collapse;font-size:12px">
      <thead><tr style="text-align:left;color:var(--text-muted);font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em">
        <th style="padding:4px 8px">Jurisdiction</th><th style="padding:4px 8px">Status</th><th style="padding:4px 8px">Note</th><th style="padding:4px 8px">Last checked</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div style="margin-top:14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      ${_regSeedBtnHtml(ing)}
    </div>
    ${_regSeedHelpHtml(ing)}
  </div></div>
  <div class="ing-edit-bar" style="position:sticky;bottom:0;z-index:5;display:flex;justify-content:flex-end;align-items:center;gap:8px;margin:16px calc(-1 * var(--fl-pad, 24px)) 0;padding:11px var(--fl-pad, 24px);background:var(--bg,#fff);border-top:1px solid var(--border);box-shadow:0 -4px 14px rgba(15,23,42,0.08)">
    <span class="ing-edit-dirty-hint" style="margin-right:auto;font-size:12px;color:var(--text-muted);display:none">● Unsaved changes</span>
    <button class="btn btn-secondary btn-sm" onclick="ingCancelRegulatory('${ing.id}')">Cancel</button>
    <button class="btn btn-primary btn-sm" onclick="ingSaveRegulatory('${ing.id}')">Save</button>
  </div>`;
}

// One-line explainer under the buttons: how Seed from SDS works, and — when no
// SDS is attached (button is disabled) — exactly where to add one.
function _regSeedHelpHtml(ing) {
  const sdsCount = (typeof ingDocuments === 'function') ? ingDocuments(ing, 'SDS').length : 0;
  const safetyLink = `<a href="#" onclick="switchIngTab('safety');return false" style="color:var(--dk-blue-fg, #2563eb);text-decoration:underline">Safety tab</a>`;
  const body = sdsCount
    ? `<strong>Seed from SDS</strong> reads <strong>section 15</strong> of this ingredient&rsquo;s most recent SDS with AI and pre-fills only the <em>empty</em> statuses above &mdash; it never overwrites what you&rsquo;ve entered. Review the results, then <strong>Save</strong>. (Needs an AI key in Settings.)`
    : `<strong>Seed from SDS</strong> waits for an SDS in the ${safetyLink}; it reads <strong>section 15</strong> to pre-fill the statuses above for review.`;
  return `<div style="margin-top:8px;font-size:11.5px;color:var(--text-muted);line-height:1.5">${sdsCount ? 'ℹ️ ' : '⚠️ '}${body}</div>`;
}

// "Seed from SDS" — reads section 15 of the attached SDS and pre-fills empty
// jurisdiction fields for review (Pro; needs an SDS attached + AI key).
function _regSeedBtnHtml(ing) {
  const sdsCount = (typeof ingDocuments === 'function') ? ingDocuments(ing, 'SDS').length : 0;
  return `<button class="btn btn-secondary btn-sm" onclick="seedRegulatoryFromSds('${ing.id}')" ${sdsCount ? 'title="Read regulatory info from the attached SDS (section 15)"' : 'disabled title="Attach an SDS first (Safety tab)"'}>Seed from SDS</button>`;
}

// NOTE: the "Look up online" button (automated registry lookup by CAS) was
// removed pending Team-version design — see docs/TIERING_AND_CLOUD_SYNC.md.
// The regulatory.lookup = team flag is kept as the reservation.

function _regReadonlyRow(r) {
  const j = regJurisdiction(r.jurisdiction); const s = regStatusMeta(r.status);
  const statusHtml = r.status
    ? `<span style="color:${s ? s.color : 'var(--text)'};font-weight:600">${esc(s ? s.label : r.status)}</span>`
    : `<span style="color:var(--text-muted);font-style:italic">Not checked</span>`;
  return `<div style="display:flex;align-items:center;gap:8px;font-size:12.5px;flex-wrap:wrap">
    <span style="min-width:120px"><strong>${esc(j ? j.label : r.jurisdiction)}</strong> <span style="color:var(--text-muted);font-size:11px">${esc(j ? j.region : '')}</span></span>
    ${statusHtml}
    ${r.note ? `<span style="color:var(--text-muted)">— ${esc(r.note)}</span>` : ''}
    ${r.status && r.checkedDate ? `<span style="color:var(--text-muted);font-size:11px">checked ${esc(r.checkedDate)}</span>` : ''}
    ${r.status ? _regProvChipHtml(r.source || 'manual', r.checkedDate) : ''}
  </div>`;
}

// "TSCA Listed / Permitted → Restricted; IECSC — → Not listed" for what changed
// between two saves ('' when nothing did; note-only edits say "note").
function _regChangeSummary(prev, next, rechecked) {
  const lbl = code => { const m = regStatusMeta(code); return m ? m.label : '—'; };
  const parts = [];
  REG_JURISDICTIONS.forEach(j => {
    const a = (prev || []).find(r => r.jurisdiction === j.code) || {};
    const b = (next || []).find(r => r.jurisdiction === j.code) || {};
    if ((a.status || '') !== (b.status || '')) parts.push(`${j.label} ${lbl(a.status)} → ${lbl(b.status)}`);
    else if ((a.note || '') !== (b.note || '')) parts.push(`${j.label} note`);
    else if (rechecked && rechecked.includes(j.code) && b.status) parts.push(`${j.label} re-checked (still ${lbl(b.status)})`);
  });
  return parts.join('; ');
}
function saveIngRegulatory(ingredientId) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing) return;
  const today = flTodayIso();
  const prev = ingRegulatory(ing);
  const out = [], rechecked = [];
  REG_JURISDICTIONS.forEach(j => {
    const sel = document.getElementById('reg-st-' + j.code);
    const status = sel?.value || '';
    const note = (document.getElementById('reg-note-' + j.code)?.value || '').trim();
    if (!status && !note) return;
    // Provenance: 'sds'/'online' if the field was seeded and left untouched;
    // _regMarkEdited resets it to 'manual' the moment the user changes it.
    const source = (sel && sel.dataset && sel.dataset.source) ? sel.dataset.source : 'manual';
    const before = prev.find(r => r.jurisdiction === j.code);
    // Keep the prior checkedDate only if status, note AND source are unchanged.
    const unchanged = before && before.status === status && (before.note || '') === note
      && (before.source || 'manual') === source;
    // "✓ Checked today" on an unchanged row re-dates it; a changed row is dated today anyway.
    const recheck = !!(sel && sel.dataset && sel.dataset.recheck === '1');
    if (recheck && unchanged) rechecked.push(j.code);
    const entry = { jurisdiction: j.code, status, note, source, checkedDate: (unchanged && !recheck) ? before.checkedDate : today };
    if (before && before.sourceUrl) entry.sourceUrl = before.sourceUrl;   // preserve citation (online, future)
    out.push(entry);
  });
  // A compliance change belongs in History (34f): saving wrote no audit line.
  const summary = _regChangeSummary(prev, out, rechecked);
  ing.regulatory = out;
  if (typeof now === 'function') ing.updatedAt = now();
  if (summary && typeof _audit === 'function') {
    _audit('update', 'ingredient', ing.id, `Updated regulatory status of "${ing.name || ing.uid}": ${summary}`, { fields: ['regulatory'] });
  }
  saveDB();
  if (typeof _proHook === 'function') _proHook('ingredient', 'update', ing);   // sync to workspace
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.regulatory.message.toast.040c22f219", { defaultValue: "Regulatory status saved." }) : ('Regulatory status saved.')), 'info');
  if (typeof renderIngredientDetail === 'function') renderIngredientDetail(ingredientId); // preserves active tab
}

// ============================================================
// SDS auto-seed (Pro) — pull section-15 inventory status from the SDS PDF and
// pre-fill the (empty) Regulatory form fields for review. Reuses the AI
// plumbing from gemini.js + doc-extract.js (incl. the "mock" dev key).
// ============================================================
function _sdsRegulatoryPrompt(ing) {
  return [
    `From section 15 (Regulatory information) of the attached Safety Data Sheet (PDF) for "${ing.name || ''}", determine the inventory status for each of these:`,
    `REACH (EU), TSCA (US), IECSC (China), ENCS (Japan), DSL (Canada).`,
    `Return ONLY JSON keyed by those codes: {"REACH":{"status":"...","note":"..."}, "TSCA":{...}, "IECSC":{...}, "ENCS":{...}, "DSL":{...}}.`,
    `status MUST be one of: listed, restricted, banned, not_listed, pending, exempt. Map SDS wording (e.g. "listed on the TSCA inventory" → listed, "not listed" → not_listed, "restricted under Annex XVII" → restricted). Keep note short. Omit a key entirely if the SDS doesn't mention that inventory. Do not invent.`,
  ].join('\n');
}

function _sdsRegulatoryMock(ing) {
  return {
    REACH: { status: 'listed', note: 'Registered under REACH' },
    TSCA:  { status: 'listed', note: 'On the TSCA inventory' },
    IECSC: { status: 'not_listed', note: '' },
    ENCS:  { status: 'listed', note: '' },
    DSL:   { status: 'listed', note: 'On the DSL' },
  };
}

async function _callSdsRegulatory(provider, key, doc, ing) {
  if (provider === 'mock') return _sdsRegulatoryMock(ing);
  if (typeof _runPdfExtract !== 'function') throw new Error('Extraction module not loaded.');
  return _runPdfExtract(provider, key, _sdsRegulatoryPrompt(ing), doc);
}

async function seedRegulatoryFromSds(ingredientId) {
  if (typeof hasFeature === 'function' && !hasFeature('regulatory.status')) { if (typeof docProUpsell === 'function') docProUpsell(); return; }
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing) return;
  const sds = (typeof ingDocuments === 'function') ? ingDocuments(ing, 'SDS') : [];
  if (!sds.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.regulatory.message.toast.985b0070bb", { defaultValue: "Attach an SDS first (Safety tab)." }) : ('Attach an SDS first (Safety tab).'))); return; }
  const ap = (typeof _aiKeyAndProvider === 'function') ? _aiKeyAndProvider() : null;
  if (!ap) return;
  const { key, provider } = ap;
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.regulatory.message.toast.60ff272dec", { defaultValue: "Reading regulatory info from SDS…" }) : ('Reading regulatory info from SDS…')), 'info');

  let raw;
  try { raw = await _callSdsRegulatory(provider, key, sds[sds.length - 1], ing); }
  catch (e) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.regulatory.message.toast.3ceaa2cd69", { defaultValue: "SDS regulatory read failed: {{p0}}", p0: e?.message || e }) : ('SDS regulatory read failed: ' + (e?.message || e)))); return; }

  // Pre-fill ONLY empty fields so manual / already-saved entries aren't clobbered.
  let filled = 0;
  REG_JURISDICTIONS.forEach(j => {
    const entry = raw ? raw[j.code] : null;
    if (!entry || !entry.status) return;
    const code = REG_STATUSES.some(s => s.code === entry.status) ? entry.status : '';
    if (!code) return;
    const sel = document.getElementById('reg-st-' + j.code);
    const note = document.getElementById('reg-note-' + j.code);
    if (sel && !sel.value) { sel.value = code; sel.dataset.source = 'sds'; filled++; }   // tag provenance
    if (note && !note.value && entry.note) note.value = String(entry.note).slice(0, 120);
  });
  if (filled && typeof _ingRegMarkDirty === 'function') _ingRegMarkDirty();   // seeded values are staged until Save
  if (typeof toast === 'function') toast(filled ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.regulatory.message.toast.10f51290df", { defaultValue: "Seeded {{p0}} jurisdiction{{p1}} from SDS — review and Save.", p0: filled, p1: filled === 1 ? '' : 's' }) : (`Seeded ${filled} jurisdiction${filled === 1 ? '' : 's'} from SDS — review and Save.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.regulatory.message.toast.cd14b80a5e", { defaultValue: "No new regulatory info found in the SDS (existing entries left as-is)." }) : ('No new regulatory info found in the SDS (existing entries left as-is).')), 'info');
}

// ============================================================
// Formulation rollup — aggregate ingredient concerns up a recipe.
// ============================================================
// Returns [{ ingredientId, ingredient, jurisdiction, region, status, statusLabel, note, color }]
function formulationRegConcerns(formulation) {
  if (!formulation) return [];
  let leaves = [];
  try {
    leaves = (typeof _flattenComposition === 'function') ? (_flattenComposition(formulation).rows || []) : (formulation.compositionFlattenedWtPct || []);
  } catch (e) { leaves = formulation.compositionFlattenedWtPct || []; }
  const out = [];
  const seen = new Set();
  leaves.forEach(leaf => {
    const ingId = leaf.ingredientId;
    if (!ingId || seen.has(ingId)) return;
    seen.add(ingId);
    const ing = db.ingredients.find(i => i.id === ingId);
    if (!ing) return;
    regConcerns(ing).forEach(r => {
      const j = regJurisdiction(r.jurisdiction); const s = regStatusMeta(r.status);
      out.push({ ingredientId: ingId, ingredient: ing.name, jurisdiction: r.jurisdiction, region: j ? j.region : '', status: r.status, statusLabel: s ? s.label : r.status, note: r.note || '', color: s ? s.color : 'var(--text)' });
    });
  });
  // Worst first.
  out.sort((a, b) => (REG_SEVERITY[b.status] || 0) - (REG_SEVERITY[a.status] || 0));
  return out;
}

// Prominent banner for the formulation detail — shown only when an ingredient
// in the recipe (incl. sub-formulas) is restricted/banned/pending somewhere.
function formulationRegBannerHtml(f) {
  if (typeof hasFeature === 'function' && !hasFeature('regulatory.status')) return '';
  const concerns = formulationRegConcerns(f);
  if (!concerns.length) return '';
  const hasBanned = concerns.some(c => c.status === 'banned');
  const bg = hasBanned ? 'var(--dk-red-bg, #fef2f2)' : 'var(--dk-amber-bg, #fffbeb)';
  const border = hasBanned ? 'var(--danger)' : '#f59e0b';
  const titleColor = hasBanned ? 'var(--danger)' : 'var(--dk-amber-fg, #92400e)';
  const byIng = {};
  concerns.forEach(c => { (byIng[c.ingredient] = byIng[c.ingredient] || []).push(c); });
  const items = Object.entries(byIng).map(([ingName, list]) =>
    `<li style="margin-bottom:2px"><strong>${esc(ingName)}</strong>: ${list.map(c => `<span style="color:${c.color};font-weight:600">${esc(c.statusLabel)}</span> in ${esc(c.jurisdiction)} (${esc(c.region)})${c.note ? ` — ${esc(c.note)}` : ''}`).join('; ')}</li>`
  ).join('');
  return `<div style="background:${bg};border:1px solid ${border};border-radius:8px;padding:12px 16px;margin-bottom:16px">
    <div style="font-size:13px;font-weight:700;color:${titleColor};margin-bottom:6px">⚖ Regulatory concerns (${concerns.length})</div>
    <ul style="margin:0;padding-left:18px;font-size:12.5px;color:#374151;line-height:1.5">${items}</ul>
  </div>`;
}
