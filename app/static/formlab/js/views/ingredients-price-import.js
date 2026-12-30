// ============================================================
// PRICE CSV IMPORT (wizard) — bulk-update ingredient costs
// from a spreadsheet or ERP export.
//
// Two-stage wizard: paste/upload → preview → apply.
// No column-mapping step — detection is fully automatic using
// the shared _csv* helpers from ingredients-csv-import.js.
//
// Supported column names (auto-detected, case-insensitive,
// parenthetical suffixes stripped):
//   Identifier (≥1):  uid, ingredient_id | name, ingredient | cas, cas_number
//   Price (required): cost, price, cost_value, price_value, unit_price
//   Currency (opt):   currency, ccy → default USD
//   Unit (opt):       unit, cost_unit, uom, per → default kg
//   Notes (opt):      notes, comments, remarks
//
// Delimiter, decimal convention (EU vs US), and preamble rows
// are all auto-detected via the shared _csvSniffDelimiter /
// _csvDetectHeaderLine / _csvCoerceNumber helpers.
// ============================================================

const _PRICE_IMPORT_FIELDS = [
  // Identifiers
  { key: 'uid',      match: /^(uid|ingredient[_\s]?id|ing[_\s]?id)$/i },
  { key: 'name',     match: /^(name|ingredient([_\s]?name)?|item([_\s]?name)?)$/i },
  { key: 'cas',      match: /^(cas([_\s]?(no\.?|number|#|rn))?)$/i },
  // Price fields
  { key: 'cost',     match: /^(cost([_\s]?value)?|price([_\s]?value)?|unit[_\s]?price)$/i },
  { key: 'currency', match: /^(currency|ccy|cur(rency)?)$/i },
  { key: 'unit',     match: /^(cost[_\s]?unit|price[_\s]?unit|price[_\s]?per|uom|per|unit)$/i },
  { key: 'notes',    match: /^(notes?|comments?|remarks?)$/i },
];

let _priceImport = null;

function openPriceImportModal() {
  _priceImport = { stage: 'paste' };
  _renderPriceImportStage();
}

function _renderPriceImportStage() {
  if (!_priceImport) return;
  if (_priceImport.stage === 'paste')   return _renderPriceImportPasteStage();
  if (_priceImport.stage === 'preview') return _renderPriceImportPreviewStage();
}

// ── Stage 1: paste / upload ───────────────────────────────────────────────────

function _renderPriceImportPasteStage() {
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.dialog.modal.8f5d01d98c", { defaultValue: "Import Ingredient Prices" }) : ('Import Ingredient Prices')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.dialog.modal.490d7974c0", { defaultValue: "<div style=\"margin-bottom:14px;font-size:13px;color:var(--text)\"> Paste rows from Excel/Sheets or upload a <code>.csv</code> / <code>.tsv</code> file. Include an <strong>identifier</strong> column (Name, CAS, or UID) and a <strong>price</strong> column (Cost, Price, or Unit Price). Delimiter, decimal style, and column names are auto-detected — European semicolon files and EU decimal commas work out of the box. </div> <div style=\"display:flex;gap:8px;margin-bottom:10px;align-items:center;flex-wrap:wrap\"> <label class=\"btn btn-secondary btn-sm\" style=\"cursor:pointer\"> {{p0}} Upload .csv / .tsv / .txt <input type=\"file\" accept=\".csv,.tsv,.txt\" style=\"display:none\" onchange=\"_priceImportOnFile(this)\" /> </label> <span style=\"font-size:11.5px;color:var(--text-muted)\">or paste below</span> </div> <textarea id=\"price-import-text\" placeholder=\"Name,Cost,Currency,Unit&#10;Glycerin (cosmetic),4.85,USD,kg&#10;Niacinamide (Vitamin B3),32.00,USD,kg&#10;…\" style=\"width:100%;height:220px;font-family:ui-monospace,Menlo,monospace;font-size:12px;padding:8px;border:1px solid var(--border);border-radius:10px;resize:vertical\"></textarea> <div id=\"price-import-error\" style=\"display:none;color:var(--dk-red-fg, #dc2626);font-size:12.5px;margin-top:8px\"></div> <div style=\"display:flex;justify-content:flex-end;gap:8px;margin-top:14px\"> <button class=\"btn btn-secondary\" onclick=\"closeModal()\">Cancel</button> <button class=\"btn btn-primary\" onclick=\"_priceImportParseAndPreview()\">Preview <span class=\"fl-ar fl-ar-e\"></span></button> </div>", p0: typeof ICON !== 'undefined' && ICON.upload ? ICON.upload : '' }) : (`
    <div style="margin-bottom:14px;font-size:13px;color:var(--text)">
      Paste rows from Excel/Sheets or upload a <code>.csv</code> / <code>.tsv</code> file.
      Include an <strong>identifier</strong> column (Name, CAS, or UID) and a <strong>price</strong>
      column (Cost, Price, or Unit Price). Delimiter, decimal style, and column names are
      auto-detected — European semicolon files and EU decimal commas work out of the box.
    </div>
    <div style="display:flex;gap:8px;margin-bottom:10px;align-items:center;flex-wrap:wrap">
      <label class="btn btn-secondary btn-sm" style="cursor:pointer">
        ${typeof ICON !== 'undefined' && ICON.upload ? ICON.upload : ''} Upload .csv / .tsv / .txt
        <input type="file" accept=".csv,.tsv,.txt" style="display:none" onchange="_priceImportOnFile(this)" />
      </label>
      <span style="font-size:11.5px;color:var(--text-muted)">or paste below</span>
    </div>
    <textarea id="price-import-text"
      placeholder="Name,Cost,Currency,Unit&#10;Glycerin (cosmetic),4.85,USD,kg&#10;Niacinamide (Vitamin B3),32.00,USD,kg&#10;…"
      style="width:100%;height:220px;font-family:ui-monospace,Menlo,monospace;font-size:12px;padding:8px;border:1px solid var(--border);border-radius:10px;resize:vertical"></textarea>
    <div id="price-import-error" style="display:none;color:var(--dk-red-fg, #dc2626);font-size:12.5px;margin-top:8px"></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px">
      <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="_priceImportParseAndPreview()">Preview <span class="fl-ar fl-ar-e"></span></button>
    </div>
  `)));
  document.querySelector('#modal-backdrop .modal-footer')?.remove();
}

function _priceImportOnFile(input) {
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    const ta = document.getElementById('price-import-text');
    if (ta) ta.value = String(e.target.result || '');
  };
  reader.readAsText(file);
}

// ── Parse & build preview ─────────────────────────────────────────────────────

// Detect which column index maps to each logical field.
// Tries raw header, then normalized (parentheticals stripped).
function _detectPriceColumns(headers) {
  const cols = {};
  const used = new Set();
  headers.forEach((h, i) => {
    const norm = _csvNormalizeHeader(h);
    for (const f of _PRICE_IMPORT_FIELDS) {
      if (used.has(f.key)) continue;
      if (f.match.test(h) || (norm !== h && f.match.test(norm))) {
        cols[f.key] = i;
        used.add(f.key);
        return;
      }
    }
  });
  return cols;
}

function _priceImportParseAndPreview() {
  const ta  = document.getElementById('price-import-text');
  const err = document.getElementById('price-import-error');
  const rawText = (ta?.value || '').trim();
  if (!rawText) {
    if (err) { err.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.text.assigned.df5545bc29", { defaultValue: "Paste some CSV/TSV content, or upload a file first." }) : ('Paste some CSV/TSV content, or upload a file first.')); err.style.display = ''; }
    return;
  }
  // Normalize line endings (handles \r\n, \r-only, \n)
  const text = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const delimiter = _csvSniffDelimiter(text);
  const allLines = text.split('\n');
  const { headerLineIdx, preambleCount } = _csvDetectHeaderLine(allLines, delimiter);
  const dataText = preambleCount > 0 ? allLines.slice(headerLineIdx).join('\n') : text;
  // keepWide=true: don't truncate wide rows so _repairPriceRow can merge
  // unquoted commas in chemical names back together.
  const { headers, rows, parseError } = _parseCsvText(dataText, delimiter, true);
  if (parseError) {
    if (err) { err.textContent = parseError; err.style.display = ''; }
    return;
  }
  if (!headers.length || !rows.length) {
    if (err) { err.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.text.assigned.da4abbfd56", { defaultValue: "No data rows found. The first row must be column headers." }) : ('No data rows found. The first row must be column headers.')); err.style.display = ''; }
    return;
  }
  const cols = _detectPriceColumns(headers);
  if (cols.cost == null) {
    const tried = 'cost, price, cost_value, price_value, unit_price';
    if (err) { err.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.text.assigned.6fbb2520ad", { defaultValue: "No price column found. Looked for: {{p0}}. Check your header row.", p0: tried }) : (`No price column found. Looked for: ${tried}. Check your header row.`)); err.style.display = ''; }
    return;
  }
  if (cols.uid == null && cols.name == null && cols.cas == null) {
    if (err) { err.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.text.assigned.64e801cfe8", { defaultValue: "No identifier column. Include a Name, CAS, or UID column so ingredients can be matched." }) : ('No identifier column. Include a Name, CAS, or UID column so ingredients can be matched.')); err.style.display = ''; }
    return;
  }
  const isEuLocale = _csvIsEuLocale(rows, [cols.cost], delimiter);
  const detectedInfo = _buildPriceDetectedInfo(headers, cols, delimiter, preambleCount, isEuLocale);
  const preview = _buildPricePreview(rows, cols, isEuLocale, headers.length, preambleCount);
  Object.assign(_priceImport, { delimiter, isEuLocale, preambleCount, cols, headers, preview, detectedInfo });
  _priceImport.stage = 'preview';
  _renderPriceImportStage();
}

// Human-readable summary of what was auto-detected (shown in preview header).
function _buildPriceDetectedInfo(headers, cols, delimiter, preambleCount, isEuLocale) {
  const dName = { '\t': 'Tab (TSV)', '|': 'Pipe', ';': 'Semicolon (EU)', ',' : 'Comma' }[delimiter] || delimiter;
  const idCols = ['uid', 'name', 'cas'].filter(k => cols[k] != null).map(k => headers[cols[k]]).join(', ');
  const parts = [`Delimiter: ${dName}`];
  if (preambleCount > 0) parts.push(`Skipped ${preambleCount} preamble line${preambleCount === 1 ? '' : 's'}`);
  parts.push(`Identifier: ${idCols || '—'}`, `Price column: ${headers[cols.cost]}`);
  if (isEuLocale) parts.push('EU decimal commas (1,26 → 1.26)');
  return parts.join(' · ');
}

// Repair a wide row where an unquoted comma inside a chemical name split it
// into extra cells. Strategy: merge cells from the LEFT until the row hits
// headerCount, then verify the cost cell is now numeric. If it is, the repair
// succeeded; if not, fall back to plain truncation (the row will surface as
// "not found" rather than silently misattributing data).
//
// Example: "Glycerin, kosher,4.85,USD,kg" → 5 cells for 4-col header
//   excess=1, merge cols 0+1 → "Glycerin, kosher" | "4.85" | "USD" | "kg" ✓
function _repairPriceRow(row, headerCount, costColIdx, isEuLocale) {
  if (row.length <= headerCount) {
    // Short or exact — pad if needed, no repair required
    const padded = [...row];
    while (padded.length < headerCount) padded.push('');
    return padded;
  }
  const excess = row.length - headerCount;
  // Left-merge: re-join the first (excess+1) cells. Use ', ' (comma-space)
  // because trimming strips leading spaces from split cells, so "Glycerin, kosher"
  // becomes ["Glycerin","kosher"] and we need to restore the canonical form.
  const merged = [row.slice(0, excess + 1).join(', '), ...row.slice(excess + 1)];
  if (costColIdx != null) {
    const v = _csvCoerceNumber((merged[costColIdx] || '').trim(), isEuLocale);
    if (v !== null) return merged;  // repair validated — cost column is numeric
  }
  // Left-merge didn't produce a valid cost — truncate as fallback
  return row.slice(0, headerCount);
}

// Walk rows, match each to an ingredient, classify as update/noChange/skipped. A row matches by UID, else name or an
// alias only one ingredient has, else a CAS only one has: grades sharing a CAS never take each other's price (QA sweep, 2 Nov). No currency
// or unit column keeps the ones on file (a price list in euros used to turn €4.50 into $4.80); a currency written on
// the price itself ("€4,80") counts. A second row for the same ingredient is skipped, never a second write.
function _buildPricePreview(rows, cols, isEuLocale, headerCount, preambleCount = 0) {
  const updates = [], noChange = [], skipped = [];
  const byCas = new Map(), byUid = new Map(), byName = new Map(), byAlias = new Map();   // an alias two share → null
  for (const ing of db.ingredients) {
    if (!ing || ing._trashed || ing.deletedAt) continue;
    (ing.aliases || []).forEach(a => { const k = _csvNameKey(a); if (k) byAlias.set(k, byAlias.has(k) && byAlias.get(k) !== ing ? null : ing); });
    if (ing.uid)  byUid.set(String(ing.uid).trim().toLowerCase(), ing);
    const cas = String(ing.cas || '').trim();
    if (cas) { if (!byCas.has(cas)) byCas.set(cas, []); byCas.get(cas).push(ing); }
    const nk = _csvNameKey(ing.name);
    if (nk && !byName.has(nk)) byName.set(nk, ing);
  }
  const seen = new Map();
  rows.forEach((row, ri) => {
    const repaired = _repairPriceRow(row, headerCount, cols.cost, isEuLocale);
    const g = key => (cols[key] != null ? (repaired[cols[key]] || '').trim() : '');
    const uid  = g('uid'), name = g('name'), cas = g('cas');
    const rawCost = g('cost');
    const notes = g('notes');
    const costVal = _csvCoerceNumber(rawCost, isEuLocale);
    const label = name || cas || uid || `row ${ri + 2}`;
    if (costVal === null) {
      skipped.push({ label, reason: rawCost ? `unrecognized price "${rawCost}"` : 'price is empty' });
      return;
    }
    const badPrice = _csvBadNumber(costVal);
    if (badPrice) { skipped.push({ label, reason: `price "${rawCost}" ${badPrice}` }); return; }
    let ing = null;
    if (uid)  ing = byUid.get(uid.toLowerCase()) || null;
    if (!ing && name) ing = byName.get(_csvNameKey(name)) || byAlias.get(_csvNameKey(name)) || null;
    if (!ing && cas) {
      const list = byCas.get(cas) || [];
      if (list.length > 1) { skipped.push({ label, reason: `${list.length} ingredients share CAS ${cas}: add a Name or UID column` }); return; }
      ing = list[0] || null;
    }
    if (!ing) { skipped.push({ label, reason: 'ingredient not found in this workspace' }); return; }
    const rowNo = (row._n || ri + 2) + preambleCount;
    if (seen.has(ing.id)) { skipped.push({ label, reason: `same ingredient as row ${seen.get(ing.id)}` }); return; }
    seen.set(ing.id, rowNo);
    const prev = ing.cost && typeof ing.cost === 'object' ? ing.cost : null;
    const currency = _csvNormCurrency(g('currency')) || _csvCurrencyInPrice(rawCost) || (prev && prev.currency) || 'USD';
    const unit = _csvNormCostUnit(g('unit')) || (prev && prev.unit) || 'kg';
    const sameValue    = prev && prev.value === costVal;
    const sameCurrency = prev && (prev.currency || 'USD') === currency;
    const sameUnit     = prev && (prev.unit     || 'kg')  === unit;
    if (sameValue && sameCurrency && sameUnit) {
      noChange.push({ ing, costVal, currency, unit, notes, prev });
    } else {
      updates.push({ ing, costVal, currency, unit, notes, prev, isNew: !prev, rowIdx: rowNo });
    }
  });
  return { updates, noChange, skipped };
}

// Format a cost object → "$4.50/kg" or "€4.85/kg"
function _fmtCostEntry(cost) {
  if (!cost || cost.value == null) return '—';
  const sym = { USD: '$', EUR: '€', GBP: '£', JPY: '¥' }[cost.currency] || ((cost.currency || 'USD') + ' ');
  return `${sym}${Number(cost.value).toFixed(2)} / ${cost.unit || 'kg'}`;
}

// ── Stage 2: preview ──────────────────────────────────────────────────────────

function _renderPriceImportPreviewStage() {
  const p = _priceImport.preview;
  if (!p) return;
  const { updates, noChange, skipped } = p;

  const tblRows = updates.slice(0, 150).map(u => {
    const newFmt = _fmtCostEntry({ value: u.costVal, currency: u.currency, unit: u.unit });
    const badge  = u.isNew
      ? `<span style="font-size:10px;background:var(--dk-blue-bg, #eff6ff);color:var(--dk-blue-fg, #1d4ed8);border-radius:3px;padding:1px 5px;margin-left:4px">new</span>`
      : '';
    return `<tr>
      <td style="padding:5px 8px;font-size:12.5px">${esc(u.ing.name)}${badge}</td>
      <td style="padding:5px 8px;font-size:12px;color:var(--dk-faint, #94a3b8)">${esc(_fmtCostEntry(u.prev))}</td>
      <td style="padding:5px 8px;font-size:12px;color:var(--dk-text, #1e293b)">→</td>
      <td style="padding:5px 8px;font-size:12.5px;color:var(--dk-green-fg, #166534);font-weight:500">${esc(newFmt)}</td>
      <td style="padding:5px 8px;font-size:11.5px;color:var(--dk-muted, #64748b);max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(u.notes)}">${u.notes ? esc(u.notes) : ''}</td>
    </tr>`;
  }).join('');
  const moreBadge = updates.length > 150
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.ui.var.bf0e26a8b1", { defaultValue: "<tr><td colspan=\"5\" style=\"padding:5px 8px;font-size:11.5px;color:var(--dk-muted, #64748b)\">… and {{p0}} more</td></tr>", p0: updates.length - 150 }) : (`<tr><td colspan="5" style="padding:5px 8px;font-size:11.5px;color:var(--dk-muted, #64748b)">… and ${updates.length - 150} more</td></tr>`))
    : '';

  const skippedSection = skipped.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.ui.var.c8ccf4a636", { defaultValue: "<details style=\"margin-top:8px\"> <summary style=\"cursor:pointer;color:var(--dk-red-fg, #b91c1c);font-weight:500;font-size:12.5px\">{{p0}} row{{p1}} skipped</summary> <ul style=\"margin:6px 0 0 18px;font-size:12px;color:var(--dk-red-fg, #7f1d1d);max-height:120px;overflow-y:auto\"> {{p2}} </ul> </details>", p0: skipped.length, p1: skipped.length===1?'':'s', p2: skipped.map(r => `<li>${esc(r.label)} — ${esc(r.reason)}</li>`).join('') }) : (`
    <details style="margin-top:8px">
      <summary style="cursor:pointer;color:var(--dk-red-fg, #b91c1c);font-weight:500;font-size:12.5px">${skipped.length} row${skipped.length===1?'':'s'} skipped</summary>
      <ul style="margin:6px 0 0 18px;font-size:12px;color:var(--dk-red-fg, #7f1d1d);max-height:120px;overflow-y:auto">
        ${skipped.map(r => `<li>${esc(r.label)} — ${esc(r.reason)}</li>`).join('')}
      </ul>
    </details>`)) : '';

  const noChangeNote = noChange.length
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.ui.var.0ddbe742d3", { defaultValue: "<div style=\"font-size:12px;color:var(--dk-muted, #64748b);margin-top:6px\">{{p0}} row{{p1}} identical prices — skipped.</div>", p0: noChange.length, p1: noChange.length===1?' has':(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.ui.var.328e8fd5dc", { defaultValue: "s have" }) : ('s have')) }) : (`<div style="font-size:12px;color:var(--dk-muted, #64748b);margin-top:6px">${noChange.length} row${noChange.length===1?' has':'s have'} identical prices — skipped.</div>`))
    : '';

  const nothingNote = updates.length === 0
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.ui.var.c70eac6e93", { defaultValue: "<div style=\"margin-top:10px;padding:10px 12px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12.5px;color:var(--dk-amber-fg, #78350f)\"> All rows match current prices — nothing to update.</div>" }) : (`<div style="margin-top:10px;padding:10px 12px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12.5px;color:var(--dk-amber-fg, #78350f)">
         All rows match current prices — nothing to update.</div>`))
    : '';

  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.dialog.modal.82dec55d68", { defaultValue: "Import Prices · Preview" }) : ('Import Prices · Preview')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.dialog.modal.1354e058f3", { defaultValue: "<div style=\"font-size:11.5px;color:var(--dk-muted, #64748b);margin-bottom:12px\">{{p0}}</div> <div style=\"display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:10px\"> <div style=\"padding:10px 12px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:8px\"> <div style=\"font-size:11px;color:var(--dk-green-fg, #15803d);text-transform:uppercase;letter-spacing:.04em;font-weight:600\">Will update</div> <div style=\"font-size:22px;font-weight:600;color:var(--dk-green-fg, #166534)\">{{p1}}</div> </div> <div style=\"padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:8px\"> <div style=\"font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.04em;font-weight:600\">No change</div> <div style=\"font-size:22px;font-weight:600;color:var(--dk-text-3, #475569)\">{{p2}}</div> </div> <div style=\"padding:10px 12px;background:{{p3}};border:1px solid {{p4}};border-radius:8px\"> <div style=\"font-size:11px;color:{{p5}};text-transform:uppercase;letter-spacing:.04em;font-weight:600\">Skipped</div> <div style=\"font-size:22px;font-weight:600;color:{{p6}}\">{{p7}}</div> </div> </div> {{p8}}{{p9}}{{p10}} {{p11}} <div style=\"display:flex;justify-content:space-between;align-items:center;margin-top:14px\"> <button class=\"btn btn-secondary\" onclick=\"_priceImport.stage='paste';_renderPriceImportStage()\"><span class=\"fl-ar fl-ar-w\"></span> Back</button> <div style=\"display:flex;gap:8px\"> <button class=\"btn btn-secondary\" onclick=\"closeModal()\">Cancel</button> <button class=\"btn btn-primary\" onclick=\"_priceImportApply()\" {{p12}}> {{p13}} Apply {{p14}} update{{p15}} </button> </div> </div>", p0: esc(_priceImport.detectedInfo), p1: updates.length, p2: noChange.length, p3: skipped.length?(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.dialog.modal.c5c0898252", { defaultValue: "var(--dk-red-bg, #fef2f2)" }) : ('var(--dk-red-bg, #fef2f2)')):(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.dialog.modal.faf647c528", { defaultValue: "var(--dk-subtle, #f8fafc)" }) : ('var(--dk-subtle, #f8fafc)')), p4: skipped.length?'#fecaca':(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.dialog.modal.c64e5e04af", { defaultValue: "var(--border)" }) : ('var(--border)')), p5: skipped.length?(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.dialog.modal.2d8d52b590", { defaultValue: "var(--dk-red-fg, #b91c1c)" }) : ('var(--dk-red-fg, #b91c1c)')):(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.dialog.modal.6028b065c9", { defaultValue: "var(--dk-muted, #64748b)" }) : ('var(--dk-muted, #64748b)')), p6: skipped.length?(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.dialog.modal.649cdca0e6", { defaultValue: "var(--dk-red-fg, #991b1b)" }) : ('var(--dk-red-fg, #991b1b)')):(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.dialog.modal.a2e9d00b78", { defaultValue: "var(--dk-text-3, #475569)" }) : ('var(--dk-text-3, #475569)')), p7: skipped.length, p8: noChangeNote, p9: skippedSection, p10: nothingNote, p11: updates.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.dialog.modal.bc212e2e9d", { defaultValue: "<div style=\"overflow-x:auto;border:1px solid var(--border);border-radius:6px;margin-top:10px\"> <table style=\"width:100%;border-collapse:collapse\"> <thead style=\"background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)\"> <tr> <th style=\"padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:600\">Ingredient</th> <th style=\"padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:600\">Current</th> <th style=\"padding:5px 8px\"></th> <th style=\"padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:600\">New price</th> <th style=\"padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:600\">Notes</th> </tr> </thead> <tbody>{{p0}}{{p1}}</tbody> </table> </div>", p0: tblRows, p1: moreBadge }) : (`
      <div style="overflow-x:auto;border:1px solid var(--border);border-radius:6px;margin-top:10px">
        <table style="width:100%;border-collapse:collapse">
          <thead style="background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)">
            <tr>
              <th style="padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:600">Ingredient</th>
              <th style="padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:600">Current</th>
              <th style="padding:5px 8px"></th>
              <th style="padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:600">New price</th>
              <th style="padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:600">Notes</th>
            </tr>
          </thead>
          <tbody>${tblRows}${moreBadge}</tbody>
        </table>
      </div>`)) : '', p12: updates.length===0?'disabled':'', p13: typeof ICON !== 'undefined' && ICON.upload ? ICON.upload : '', p14: updates.length, p15: updates.length===1?'':'s' }) : (`
    <div style="font-size:11.5px;color:var(--dk-muted, #64748b);margin-bottom:12px">${esc(_priceImport.detectedInfo)}</div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:10px">
      <div style="padding:10px 12px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:8px">
        <div style="font-size:11px;color:var(--dk-green-fg, #15803d);text-transform:uppercase;letter-spacing:.04em;font-weight:600">Will update</div>
        <div style="font-size:22px;font-weight:600;color:var(--dk-green-fg, #166534)">${updates.length}</div>
      </div>
      <div style="padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:8px">
        <div style="font-size:11px;color:var(--dk-muted, #64748b);text-transform:uppercase;letter-spacing:.04em;font-weight:600">No change</div>
        <div style="font-size:22px;font-weight:600;color:var(--dk-text-3, #475569)">${noChange.length}</div>
      </div>
      <div style="padding:10px 12px;background:${skipped.length?'var(--dk-red-bg, #fef2f2)':'var(--dk-subtle, #f8fafc)'};border:1px solid ${skipped.length?'#fecaca':'var(--border)'};border-radius:8px">
        <div style="font-size:11px;color:${skipped.length?'var(--dk-red-fg, #b91c1c)':'var(--dk-muted, #64748b)'};text-transform:uppercase;letter-spacing:.04em;font-weight:600">Skipped</div>
        <div style="font-size:22px;font-weight:600;color:${skipped.length?'var(--dk-red-fg, #991b1b)':'var(--dk-text-3, #475569)'}">${skipped.length}</div>
      </div>
    </div>
    ${noChangeNote}${skippedSection}${nothingNote}
    ${updates.length ? `
      <div style="overflow-x:auto;border:1px solid var(--border);border-radius:6px;margin-top:10px">
        <table style="width:100%;border-collapse:collapse">
          <thead style="background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)">
            <tr>
              <th style="padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:600">Ingredient</th>
              <th style="padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:600">Current</th>
              <th style="padding:5px 8px"></th>
              <th style="padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:600">New price</th>
              <th style="padding:5px 8px;text-align:left;font-size:11px;color:var(--dk-text-3, #475569);font-weight:600">Notes</th>
            </tr>
          </thead>
          <tbody>${tblRows}${moreBadge}</tbody>
        </table>
      </div>` : ''}
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px">
      <button class="btn btn-secondary" onclick="_priceImport.stage='paste';_renderPriceImportStage()"><span class="fl-ar fl-ar-w"></span> Back</button>
      <div style="display:flex;gap:8px">
        <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="_priceImportApply()" ${updates.length===0?'disabled':''}>
          ${typeof ICON !== 'undefined' && ICON.upload ? ICON.upload : ''} Apply ${updates.length} update${updates.length===1?'':'s'}
        </button>
      </div>
    </div>
  `)), null, true);
  document.querySelector('#modal-backdrop .modal-footer')?.remove();
}

// ── Apply ─────────────────────────────────────────────────────────────────────

function _priceImportApply() {
  const p = _priceImport?.preview;
  if (!p) return;
  const changed = [];
  for (const u of p.updates) {
    const { ing, costVal, currency, unit } = u;
    const prev = ing.cost;
    const prevHistory = prev?.history || [];
    const newCost = { value: costVal, currency, unit, source: 'csv', updatedAt: new Date().toISOString() };
    if (prev) {
      const { history: _h, ...snap } = prev;
      newCost.history = [snap, ...prevHistory].slice(0, 50);
    } else {
      newCost.history = prevHistory;
    }
    ing.cost = newCost;
    if (typeof now === 'function') ing.updatedAt = now();
    changed.push(ing);
  }
  saveDB();
  if (typeof _proHook === 'function') changed.forEach(ing => _proHook('ingredient', 'update', ing));
  closeModal();
  if (typeof renderIngredients === 'function') renderIngredients();
  const sk = p.skipped.length;
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.message.toast.828e15cbf5", { defaultValue: "Price import complete: {{p0}} updated{{p1}}", p0: changed.length, p1: sk ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-price-import.message.toast.c4e73ecb2d", { defaultValue: ", {{p0}} skipped", p0: sk }) : (`, ${sk} skipped`)) : '' }) : (`Price import complete: ${changed.length} updated${sk ? `, ${sk} skipped` : ''}`)));
  _priceImport = null;
}
