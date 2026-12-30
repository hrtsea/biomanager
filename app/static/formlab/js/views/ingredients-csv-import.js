// ============================================================
// INGREDIENT CSV BULK IMPORT
//
// One of the biggest onboarding frictions for new prospects is moving
// their existing ingredient list out of Excel and into TTLab. This
// module is the answer:
//   1. User pastes CSV/TSV text or uploads a .csv / .txt file
//   2. We parse + auto-detect column mappings against ~20 known fields
//   3. User adjusts mappings if needed (per-column dropdown)
//   4. Dry-run preview shows: N create, M update (by CAS/name match),
//      K rows-with-errors. User can drill into the error list.
//   5. Apply commits to db, refreshes the list.
//
// Scope decisions for v1:
//   - CSV / TSV only. No XLSX. (Pasting from Excel still works — Excel
//     copies as TSV to the clipboard, which we auto-detect via delimiter
//     sniffing.)
//   - Top-level ingredient fields only. Tier II class-specific sub-
//     objects (pigmentDetails / sequenceDetails / etc.) are advanced and
//     would explode the column list. Users can fill those in after via
//     the regular edit modal.
//   - Per-ingredient match by UID, name, or a CAS only one ingredient has → update existing.
//   - No undo. The user gets a dry-run preview before commit; that's
//     the safety net.
// ============================================================

// Fields the user can map a CSV column to. Each entry declares the
// target key on the ingredient record, an auto-detect regex matched
// against the column header (case-insensitive), and a value-coercion
// flag (numeric or comma-split for aliases).
const _CSV_IMPORT_FIELDS = [
  { key: 'name',             label: 'Name *',              required: true,  match: /^(name|(raw\s*)?materials?(\s*name)?|ingredients?(\s*name)?|item(\s*name)?|(trade|product|common|commercial|material)\s*name|raw\s*mat(erial)?s?\.?|component|chemical)$/i },
  { key: 'inci',             label: 'INCI Name',                            match: /^inci(\s*names?)?$/i },
  { key: 'chemicalName',     label: 'Chemical Name',                        match: /^(chem.*name|iupac(\s*name)?|chemical)$/i },
  { key: 'cas',              label: 'CAS Number',                           match: /^cas(\s*(no\.?|number|#|rn))?$/i },
  { key: 'catalog',          label: 'Catalog #',                            match: /(catalog|sku|part\s*(no\.?|#|number))/i },
  { key: 'supplier',         label: 'Supplier',                             match: /^(supplier|vendor|manufacturer)$/i },
  { key: 'grade',            label: 'Grade',                                match: /^grade$/i },
  { key: 'state',            label: 'Physical State',                       match: /^(state|physical\s*state|form)$/i },
  { key: 'storage',          label: 'Storage',                              match: /^storage$/i },
  { key: 'function',         label: 'Function / Role',                      match: /^(function|role)$/i },
  { key: 'mw',               label: 'MW (g/mol)',         numeric: true,    match: /^(mw|m\.?w\.?|molecular\s*weight|molar\s*mass)$/i },
  { key: 'density',          label: 'Density',            numeric: true,    match: /^(density|specific\s*gravity)$/i },
  { key: 'densityUnit',      label: 'Density Unit',                         match: /density\s*unit/i },
  { key: 'smiles',           label: 'SMILES',                               match: /^smiles$/i },
  { key: 'notes',            label: 'Notes',                                match: /^(notes?|comments?|remarks?)$/i },
  { key: 'cost',             label: 'Cost (price/unit)',  numeric: true,    match: /^(cost|price|unit\s*price)(\s*(per|\/)\s*[a-z]+)?$/i },
  { key: 'costUnit',         label: 'Cost Unit',                            match: /(cost\s*unit|price\s*unit|per\s*unit)/i },
  { key: 'costCurrency',     label: 'Currency',                             match: /currency/i },
  { key: 'stockOnHand',      label: 'Stock On Hand',      numeric: true,    match: /^(stock(\s*on\s*hand)?|on\s*hand|qty(\s*in\s*stock)?|quantity)$/i },
  { key: 'stockUnit',        label: 'Stock Unit',                           match: /^(stock\s*unit|unit)$/i },
  { key: 'reorderThreshold', label: 'Reorder At',         numeric: true,    match: /reorder/i },
  { key: 'aliases',          label: 'Aliases (comma-sep)', multi: true,     match: /^(aliases?|synonyms?|alternate)$/i },
  { key: 'ingredientClass',  label: 'Class',                                match: /^(class|ingredient\s*class)$/i },
  { key: 'uid',              label: 'UID (to match)',                                match: /^(uid|id)$/i },
  // Reactive groups (js/reactive.js): datasheet columns, folded into reactiveGroups per row (flRxCsvFold).
  ...(typeof FL_RX_CSV !== 'undefined' ? FL_RX_CSV.map(c => ({ key: c.key, label: c.label, numeric: true, match: c.match })) : []),
];

const _ING_CLASSES_VALID = new Set([
  'small-molecule','surfactant','polymer','extract','fragrance','pigment','sequence','mixture','packaging'
]);

// ─── CSV parser helpers ───────────────────────────────────────────────────────

// Frequency-analysis delimiter detection. Scores tab, pipe, semicolon,
// comma by (average count per line) × (consistency = 1/(1+CV)). Text
// must already have \r normalized to \n before calling.
function _csvSniffDelimiter(text) {
  const candidates = ['\t', '|', ';', ','];
  const lines = text.split('\n').slice(0, 20).filter(l => l.trim());
  if (!lines.length) return ',';
  let best = ',', bestScore = -1;
  for (const d of candidates) {
    const counts = lines.map(l => {
      let n = 0, inQ = false;
      for (let i = 0; i < l.length; i++) {
        if (l[i] === '"') { inQ = !inQ; continue; }
        if (!inQ && l[i] === d) n++;
      }
      return n;
    });
    const avg = counts.reduce((a, b) => a + b, 0) / counts.length;
    if (avg < 1) continue;
    const variance = counts.reduce((a, b) => a + (b - avg) ** 2, 0) / counts.length;
    const cv = Math.sqrt(variance) / avg;
    const score = avg / (1 + cv);
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

// Strip parenthetical/bracketed unit suffixes from a header cell so
// fuzzy matching works: "MW (g/mol)" → "MW", "Density [g/cm³]" → "Density".
function _csvNormalizeHeader(h) {
  return h
    .replace(/\s*[\(\[\{].*?[\)\]\}]\s*/g, '')
    .replace(/\s*\*+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Skip preamble metadata rows at the top of a file. Finds the first
// line whose column count reaches ≥ 60% of the max seen in the first
// 20 lines. Returns { headerLineIdx, preambleCount }.
function _csvDetectHeaderLine(lines, delimiter) {
  const counts = lines.slice(0, 20).map(l => {
    let n = 1, inQ = false;
    for (let i = 0; i < l.length; i++) {
      if (l[i] === '"') { inQ = !inQ; continue; }
      if (!inQ && l[i] === delimiter) n++;
    }
    return n;
  });
  const maxCols = Math.max(...counts);
  if (maxCols <= 1) return { headerLineIdx: 0, preambleCount: 0 };
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] >= Math.ceil(maxCols * 0.6)) return { headerLineIdx: i, preambleCount: i };
  }
  return { headerLineIdx: 0, preambleCount: 0 };
}

// Null-like placeholder values — treated as empty (field absent) on import.
const _CSV_NULL_RX = /^(n\/?a|null|none|nd|n\.d\.|—|–|-{1,3}|\?|#n\/a|#value!|#ref!|#div\/0!|empty|missing|unknown|not\s+available|not\s+applicable)$/i;

// Smart numeric coercion. Handles:
//   • EU decimal commas when isEuLocale: "1.234,56"→1234.56, "92,09"→92.09
//   • Currency prefix/suffix: "$4.50" "€4,50"
//   • Trailing unit text: "25 kg" "108.14 g/mol"
//   • Null placeholders (returns null instead of NaN)
function _csvCoerceNumber(raw, isEuLocale) {
  let s = _csvNumCore(raw);
  if (!s) return null;
  if (isEuLocale) {
    // Period = thousands sep, comma = decimal sep
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    // Comma = thousands sep (remove), period = decimal sep
    s = s.replace(/,/g, '');
  }
  const v = parseFloat(s);
  return isFinite(v) ? v : null;
}

// Why a number read from a file can't be saved, or null. Stock alone can run below zero. Same ceiling as stock and amounts.
const _CSV_NUM_MAX = 1e9;
function _csvBadNumber(v, allowNegative) {
  if (v === null || !isFinite(v)) return 'isn’t a number';
  if (v < 0 && !allowNegative) return 'is negative';
  if (Math.abs(v) > _CSV_NUM_MAX) return 'is too large';
  return null;
}

// A cell's number as written, with currency, a trailing unit and digit-group spaces taken off: "€ 1 234,50 / kg" →
// "1234,50". '' for an empty or placeholder cell.
function _csvNumCore(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s || _CSV_NULL_RX.test(s)) return '';
  s = s.replace(/^(?:[A-Z]{3}\s+|US\$)/, '').replace(/^[€£¥₹$\s]+/, '').replace(/[€£¥₹$]+$/, '').trim();
  // strip trailing unit-like suffix (space then text, e.g. " kg", " g/mol", " %")
  s = s.replace(/\s*\/\s*[a-zA-Zµ]+$/, '').replace(/\s+[a-zA-Z°µ%][a-zA-Z0-9°µ/^-]*$/, '').trim();
  // A space, no-break space or thin space between digit groups is a thousands separator: "1 000,5".
  return s.replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?:\D|$))/g, '$1');
}

// Decimal comma or point, judged from the file's own numbers (QA sweep, 2 Nov): Excel in a European locale pastes
// tab-separated "92,09", which used to read as 9209. A number only one convention can write counts as a vote; a
// semicolon file is EU unless its numbers say otherwise, any other is EU only when they all say so.
const _CSV_EU_NUM = /^-?\d+,(?:\d{1,2}|\d{4,})$|^-?\d{1,3}(?:\.\d{3})+,\d+$|^-?\d{1,3}(?:\.\d{3}){2,}$/;
const _CSV_US_NUM = /^-?\d*\.(?:\d{1,2}|\d{4,})$|^-?\d{1,3}(?:,\d{3})+\.\d+$|^-?\d{1,3}(?:,\d{3}){2,}$/;
function _csvIsEuLocale(rows, colIdxs, delimiter) {
  let eu = 0, us = 0;
  (rows || []).forEach(r => (colIdxs || []).forEach(i => {
    const s = _csvNumCore(r[i]);
    if (_CSV_EU_NUM.test(s)) eu++; else if (_CSV_US_NUM.test(s)) us++;
  }));
  return delimiter === ';' ? !(us > 0 && eu === 0) : (eu > 0 && us === 0);
}

// A currency as the app stores it ("USD"): a symbol or a code in any case. '' when there is none.
const _CSV_CCY_SYMBOL = { 'US$': 'USD', '$': 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR' };
function _csvNormCurrency(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s || _CSV_NULL_RX.test(s)) return '';
  if (_CSV_CCY_SYMBOL[s]) return _CSV_CCY_SYMBOL[s];
  return /^[a-z]{3}$/i.test(s) ? s.toUpperCase() : s;
}
// The currency written on a price itself ("€4,50", "4.50 GBP", "USD 4.50"), '' when there is none.
function _csvCurrencyInPrice(raw) {
  const s = String(raw == null ? '' : raw).trim();
  const code = s.match(/^([A-Z]{3})\s|\s([A-Z]{3})$/);
  if (code) return code[1] || code[2];
  const sym = s.match(/^(US\$|[€£¥₹$])|([€£¥₹$])$/);
  return sym ? _CSV_CCY_SYMBOL[sym[1] || sym[2]] : '';
}
// The unit a price header names ("Price per kg", "Cost/lb", "Price ($/kg)" → kg, lb, kg); '' when it names none.
// Dogfood 11 Dec: "Price per kg" mapped to Cost Unit, so the prices were dropped.
function _csvPriceHeaderUnit(h) {
  const m = String(h || '').match(/(?:\bper|\/)\s*([a-z]+)\s*\)?\s*$/i);
  return m ? _csvNormCostUnit(m[1]) : '';
}
// A price unit the cost engine knows ("KG", "per kg", "/kg", "lbs", "litre" → kg, kg, kg, lb, L); anything else as
// written. '' when there is none.
function _csvNormCostUnit(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (!s || _CSV_NULL_RX.test(s)) return '';
  s = s.replace(/^(?:per\s+|\/\s*|1\s+)/i, '').trim();
  const words = { liter: 'L', liters: 'L', litre: 'L', litres: 'L', gallon: 'gal', gallons: 'gal', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg', gram: 'g', grams: 'g', pound: 'lb', pounds: 'lb', lbs: 'lb', kgs: 'kg', tonnes: 'tonne', tons: 'ton' };
  const w = words[s.toLowerCase()];
  if (w) return w;
  const known = [...Object.keys(typeof MASS_TO_KG !== 'undefined' ? MASS_TO_KG : {}), ...Object.keys(typeof VOL_TO_L !== 'undefined' ? VOL_TO_L : {})];
  return known.find(k => k === s) || known.find(k => k.toLowerCase() === s.toLowerCase()) || s;
}
// The cost object (js/cost.js: { value, currency, unit, source, updatedAt, history }) for an imported price, the old
// one kept in history. null when the row has no price or it says what is already on file.
function _csvCostFrom(value, currency, unit, prev) {
  if (value == null) return null;
  const old = prev && typeof prev === 'object' ? prev : null;
  const next = { value, currency: currency || (old && old.currency) || 'USD', unit: unit || (old && old.unit) || 'kg', source: 'csv', updatedAt: new Date().toISOString() };
  if (old && old.value === next.value && (old.currency || 'USD') === next.currency && (old.unit || 'kg') === next.unit) return null;
  if (old) { const { history: h, ...snap } = old; next.history = [snap, ...(h || [])].slice(0, 50); }
  return next;
}
// One spelling of a name for matching: case, repeated spaces and accents typed two ways all agree.
const _csvNameKey = s => String(s == null ? '' : s).normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

// ─── State ───────────────────────────────────────────────────────────────────

// State for the active import session — set when openCsvImportModal
// fires, mutated as the user navigates through the stages, cleared on
// close. Module-level rather than per-modal because the modal is
// re-rendered between stages and we need to preserve parsed data
// across rerenders.
let _csvImport = null;

function openCsvImportModal() {
  _csvImport = { stage: 'paste', text: '', delimiter: null, headers: [], rows: [], mapping: {}, preview: null };
  _renderCsvImportStage();
}

function _renderCsvImportStage() {
  if (!_csvImport) return;
  if (_csvImport.stage === 'paste') return _renderCsvPasteStage();
  if (_csvImport.stage === 'map')   return _renderCsvMapStage();
  if (_csvImport.stage === 'apply') return _renderCsvApplyStage();
}

function _renderCsvPasteStage() {
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.9a7f6634a1", { defaultValue: "Import ingredients" }) : ('Import ingredients')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.043995cac2", { defaultValue: "<div style=\"margin-bottom:14px;font-size:13px;color:var(--text)\"> Copy the cells in Excel and paste them here, headings included. Or upload a CSV file. </div> <div style=\"display:flex;gap:8px;margin-bottom:10px;align-items:center;flex-wrap:wrap\"> <label class=\"btn btn-secondary btn-sm\" style=\"cursor:pointer\"> {{p0}} Upload .csv / .txt <input type=\"file\" accept=\".csv,.txt,.tsv\" style=\"display:none\" onchange=\"_csvImportOnFile(this)\" /> </label> <span style=\"font-size:11.5px;color:var(--text-muted)\">or paste below <span class=\"fl-ar fl-ar-s\"></span></span> </div> <textarea id=\"csv-import-text\" placeholder=\"Name,CAS,Supplier,Grade,MW,Density&#10;Sodium Chloride,7647-14-5,Sigma,Reagent,58.44,2.165&#10;…\" style=\"width:100%;height:240px;font-family:ui-monospace,Menlo,monospace;font-size:12px;padding:8px;border:1px solid var(--border);border-radius:10px;resize:vertical\"></textarea> <div id=\"csv-import-error\" style=\"display:none;color:var(--dk-red-fg, #dc2626);font-size:12.5px;margin-top:8px\"></div> <div style=\"display:flex;justify-content:flex-end;gap:8px;margin-top:14px\"> <button class=\"btn btn-secondary\" onclick=\"closeModal()\">Cancel</button> <button class=\"btn btn-primary\" onclick=\"_csvImportParseAndContinue()\">Parse <span class=\"fl-ar fl-ar-e\"></span></button> </div>", p0: typeof ICON !== 'undefined' && ICON.upload ? ICON.upload : '<span class="fl-ar fl-ar-n"></span>' }) : (`
    <div style="margin-bottom:14px;font-size:13px;color:var(--text)">
      Copy the cells in Excel and paste them here, headings included. Or upload a CSV file.
    </div>
    <div style="display:flex;gap:8px;margin-bottom:10px;align-items:center;flex-wrap:wrap">
      <label class="btn btn-secondary btn-sm" style="cursor:pointer">
        ${typeof ICON !== 'undefined' && ICON.upload ? ICON.upload : '<span class="fl-ar fl-ar-n"></span>'} Upload .csv / .txt
        <input type="file" accept=".csv,.txt,.tsv" style="display:none" onchange="_csvImportOnFile(this)" />
      </label>
      <span style="font-size:11.5px;color:var(--text-muted)">or paste below <span class="fl-ar fl-ar-s"></span></span>
    </div>
    <textarea id="csv-import-text" placeholder="Name,CAS,Supplier,Grade,MW,Density&#10;Sodium Chloride,7647-14-5,Sigma,Reagent,58.44,2.165&#10;…"
              style="width:100%;height:240px;font-family:ui-monospace,Menlo,monospace;font-size:12px;padding:8px;border:1px solid var(--border);border-radius:10px;resize:vertical"></textarea>
    <div id="csv-import-error" style="display:none;color:var(--dk-red-fg, #dc2626);font-size:12.5px;margin-top:8px"></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px">
      <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" onclick="_csvImportParseAndContinue()">Parse <span class="fl-ar fl-ar-e"></span></button>
    </div>
  `)));
  document.querySelector('#modal-backdrop .modal-footer')?.remove();
}

function _csvImportOnFile(input) {
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    const ta = document.getElementById('csv-import-text');
    if (ta) ta.value = String(e.target.result || '');
  };
  reader.readAsText(file);
}

function _csvImportParseAndContinue() {
  const ta = document.getElementById('csv-import-text');
  const err = document.getElementById('csv-import-error');
  const rawText = (ta?.value || '').trim();
  if (!rawText) {
    if (err) { err.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.text.assigned.18205f8365", { defaultValue: "Paste some CSV/TSV content, or upload a file first." }) : ('Paste some CSV/TSV content, or upload a file first.')); err.style.display = ''; }
    return;
  }
  // Normalize all line endings first so every downstream step sees \n only
  const text = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  // Frequency-analysis delimiter sniff across up to 20 lines
  const delimiter = _csvSniffDelimiter(text);
  // Skip preamble metadata rows (e.g. "Created by: App" header blocks)
  const allLines = text.split('\n');
  const { headerLineIdx, preambleCount } = _csvDetectHeaderLine(allLines, delimiter);
  const dataText = preambleCount > 0 ? allLines.slice(headerLineIdx).join('\n') : text;
  // keepWide=true: preserve over-wide rows so _repairIngredientRow can fix
  // unquoted commas in chemical names (IUPAC names use commas heavily).
  const { headers, rows, parseError } = _parseCsvText(dataText, delimiter, true);
  if (parseError) {
    if (err) { err.textContent = parseError; err.style.display = ''; }
    return;
  }
  if (!headers.length || !rows.length) {
    if (err) { err.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.text.assigned.ba4915a0f8", { defaultValue: "No data rows detected. The first line must be column headers, with at least one row of values after." }) : ('No data rows detected. The first line must be column headers, with at least one row of values after.')); err.style.display = ''; }
    return;
  }
  _csvImport.text = text;
  _csvImport.delimiter = delimiter;
  _csvImport.isEuLocale = (delimiter === ';');
  _csvImport.preambleCount = preambleCount;
  _csvImport.headers = headers;
  _csvImport.rows = rows;
  _csvImport.wideRowCount = rows.filter(r => r.length > headers.length).length;
  _csvImport.mapping = _guessColumnMapping(headers);
  _csvImport.stage = 'map';
  _renderCsvImportStage();
}

// Full-text CSV/TSV tokenizer. Handles:
//   • UTF-8 BOM, \r\n / \r / \n line endings
//   • Multi-line quoted cells (newlines inside quotes preserved)
//   • "" and \" both escape a literal quote
//   • Per-row column drift: short rows padded, wide rows truncated to header
//   • Cell trimming + null-placeholder normalization (_CSV_NULL_RX → '')
//   • keepWide=true — skip truncation so callers can repair unquoted commas in fields
// Returns { headers, rows, parseError }.
function _parseCsvText(text, delimiter, keepWide = false) {
  // Normalize line endings and strip BOM
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const out = [[]];
  let cur = '', inQ = false, i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (inQ) {
      if (ch === '\\' && text[i+1] === '"') { cur += '"'; i += 2; continue; }   // \" escape
      if (ch === '"' && text[i+1] === '"')  { cur += '"'; i += 2; continue; }   // "" escape
      if (ch === '"') { inQ = false; i++; continue; }
      cur += ch; i++; continue;
    }
    if (ch === '"' && cur === '') { inQ = true; i++; continue; }
    if (ch === delimiter) { out[out.length-1].push(cur); cur = ''; i++; continue; }
    if (ch === '\n') { out[out.length-1].push(cur); cur = ''; out.push([]); i++; continue; }
    cur += ch; i++;
  }
  out[out.length-1].push(cur);
  if (inQ) return { headers: [], rows: [], parseError: 'Unterminated quote in CSV input — check that every opening " has a closing ".' };
  // Drop empty trailing row
  if (out.length > 1 && out[out.length-1].length === 1 && out[out.length-1][0] === '') out.pop();
  const headers = out.shift().map(h => h.trim());
  const colCount = headers.length;
  // A row of empty cells (",,,," at the end of an Excel export) is no row. Each row keeps its record number (_n, the
  // header being 1) so a message names the row the user sees.
  const rows = out
    .map((r, i) => {
      const cells = keepWide ? [...r] : r.slice(0, colCount);      // truncate unless caller needs raw width
      while (cells.length < colCount) cells.push('');              // pad short rows
      const clean = cells.map(c => { const t = c.trim(); return _CSV_NULL_RX.test(t) ? '' : t; });
      clean._n = i + 2;
      return clean;
    })
    .filter(r => r.some(c => c !== ''));
  return { headers, rows, parseError: null };
}

// Auto-assign known fields to columns based on header text. Returns
// { colIdx → fieldKey }. Tries the raw header first, then a normalized
// version (parenthetical suffixes stripped) so "MW (g/mol)" → "MW" works.
function _guessColumnMapping(headers) {
  const mapping = {};
  const usedFields = new Set();
  headers.forEach((h, idx) => {
    const hNorm = _csvNormalizeHeader(h);
    for (const f of _CSV_IMPORT_FIELDS) {
      if (usedFields.has(f.key)) continue;
      if (f.match.test(h) || (hNorm !== h && f.match.test(hNorm))) {
        mapping[idx] = f.key;
        usedFields.add(f.key);
        return;
      }
    }
  });
  return mapping;
}

function _renderCsvMapStage() {
  const { headers, rows, mapping } = _csvImport;
  const previewRows = rows.slice(0, 4);
  const fieldOpts = _CSV_IMPORT_FIELDS.map(f => `<option value="${f.key}">${f.label}</option>`).join('');
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.452b059df3", { defaultValue: "Import Ingredients · Map Columns" }) : ('Import Ingredients · Map Columns')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.6eb83933b7", { defaultValue: "<div style=\"margin-bottom:14px;font-size:13px;color:var(--text)\"> Confirm how each spreadsheet column maps to an ingredient field. Auto-detected matches are pre-selected; change any with the dropdowns. Columns marked <em>Skip</em> are ignored. <span style=\"color:var(--text-muted)\">Showing {{p0}} rows total · previewing first {{p1}}.{{p2}}</span> </div> {{p3}} <div style=\"overflow-x:auto;border:1px solid var(--border);border-radius:6px\"> <table style=\"width:100%;border-collapse:collapse;font-size:12.5px\"> <thead style=\"background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)\"> <tr>{{p4}}</tr> </thead> <tbody> {{p5}} </tbody> </table> </div> <div id=\"csv-import-warn\" style=\"display:none;color:var(--dk-amber-fg, #d97706);font-size:12.5px;margin-top:10px\"></div> <div style=\"display:flex;justify-content:space-between;align-items:center;margin-top:14px\"> <button class=\"btn btn-secondary\" onclick=\"_csvImport.stage='paste';_renderCsvImportStage()\"><span class=\"fl-ar fl-ar-w\"></span> Back</button> <div style=\"display:flex;gap:8px\"> <button class=\"btn btn-secondary\" onclick=\"closeModal()\">Cancel</button> <button class=\"btn btn-primary\" onclick=\"_csvImportBuildPreviewAndContinue()\">Preview <span class=\"fl-ar fl-ar-e\"></span></button> </div> </div>", p0: rows.length, p1: previewRows.length, p2: (_csvImport.preambleCount > 0) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.9d6ecf23fb", { defaultValue: "Skipped {{p0}} preamble line{{p1}}.", p0: _csvImport.preambleCount, p1: _csvImport.preambleCount === 1 ? '' : 's' }) : (` Skipped ${_csvImport.preambleCount} preamble line${_csvImport.preambleCount === 1 ? '' : 's'}.`)) : '', p3: _csvImport.wideRowCount > 0 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.b520c3fe5e", { defaultValue: "<div style=\"margin-bottom:10px;padding:7px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #78350f)\">⚠ {{p0}} row{{p1}} more columns than the header — likely unquoted commas in a text field (e.g. IUPAC chemical names like \"Propane-1,2,3-triol\"). The preview will attempt auto-repair. To avoid this, wrap such values in quotes in your CSV.</div>", p0: _csvImport.wideRowCount, p1: _csvImport.wideRowCount === 1 ? ' has' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.0415d24b4e", { defaultValue: "s have" }) : ('s have')) }) : (`<div style="margin-bottom:10px;padding:7px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #78350f)">⚠ ${_csvImport.wideRowCount} row${_csvImport.wideRowCount === 1 ? ' has' : 's have'} more columns than the header — likely unquoted commas in a text field (e.g. IUPAC chemical names like "Propane-1,2,3-triol"). The preview will attempt auto-repair. To avoid this, wrap such values in quotes in your CSV.</div>`)) : '', p4: headers.map((h, idx) => `
            <th style="padding:6px 8px;text-align:left;vertical-align:top;border-right:1px solid var(--dk-line-soft, #e2e8f0);min-width:140px">
              <div style="font-size:11px;font-weight:600;color:var(--dk-text-3, #475569);margin-bottom:3px;word-break:break-word">${esc(h)}</div>
              <select onchange="_csvImportSetMapping(${idx}, this.value)" style="width:100%;font-size:11.5px;padding:2px 4px">
                <option value="">— Skip —</option>
                ${_CSV_IMPORT_FIELDS.map(f => `<option value="${f.key}" ${mapping[idx] === f.key ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}
              </select>
            </th>`).join(''), p5: previewRows.map((r, ri) => `<tr style="${ri % 2 ? 'background:var(--dk-subtle, #fafbfc)' : ''}">
            ${r.slice(0, headers.length).map(cell => `<td style="padding:6px 8px;border-right:1px solid var(--dk-line-soft, #f1f5f9);font-family:ui-monospace,monospace;font-size:11.5px;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(cell)}">${esc(cell)}</td>`).join('')}
          </tr>`).join('') }) : (`
    <div style="margin-bottom:14px;font-size:13px;color:var(--text)">
      Confirm how each spreadsheet column maps to an ingredient field. Auto-detected matches are pre-selected;
      change any with the dropdowns. Columns marked <em>Skip</em> are ignored.
      <span style="color:var(--text-muted)">Showing ${rows.length} rows total · previewing first ${previewRows.length}.${(_csvImport.preambleCount > 0) ? ` Skipped ${_csvImport.preambleCount} preamble line${_csvImport.preambleCount === 1 ? '' : 's'}.` : ''}</span>
    </div>
    ${_csvImport.wideRowCount > 0 ? `<div style="margin-bottom:10px;padding:7px 10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #78350f)">⚠ ${_csvImport.wideRowCount} row${_csvImport.wideRowCount === 1 ? ' has' : 's have'} more columns than the header — likely unquoted commas in a text field (e.g. IUPAC chemical names like "Propane-1,2,3-triol"). The preview will attempt auto-repair. To avoid this, wrap such values in quotes in your CSV.</div>` : ''}
    <div style="overflow-x:auto;border:1px solid var(--border);border-radius:6px">
      <table style="width:100%;border-collapse:collapse;font-size:12.5px">
        <thead style="background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)">
          <tr>${headers.map((h, idx) => `
            <th style="padding:6px 8px;text-align:left;vertical-align:top;border-right:1px solid var(--dk-line-soft, #e2e8f0);min-width:140px">
              <div style="font-size:11px;font-weight:600;color:var(--dk-text-3, #475569);margin-bottom:3px;word-break:break-word">${esc(h)}</div>
              <select onchange="_csvImportSetMapping(${idx}, this.value)" style="width:100%;font-size:11.5px;padding:2px 4px">
                <option value="">— Skip —</option>
                ${_CSV_IMPORT_FIELDS.map(f => `<option value="${f.key}" ${mapping[idx] === f.key ? 'selected' : ''}>${esc(f.label)}</option>`).join('')}
              </select>
            </th>`).join('')}</tr>
        </thead>
        <tbody>
          ${previewRows.map((r, ri) => `<tr style="${ri % 2 ? 'background:var(--dk-subtle, #fafbfc)' : ''}">
            ${r.slice(0, headers.length).map(cell => `<td style="padding:6px 8px;border-right:1px solid var(--dk-line-soft, #f1f5f9);font-family:ui-monospace,monospace;font-size:11.5px;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(cell)}">${esc(cell)}</td>`).join('')}
          </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div id="csv-import-warn" style="display:none;color:var(--dk-amber-fg, #d97706);font-size:12.5px;margin-top:10px"></div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px">
      <button class="btn btn-secondary" onclick="_csvImport.stage='paste';_renderCsvImportStage()"><span class="fl-ar fl-ar-w"></span> Back</button>
      <div style="display:flex;gap:8px">
        <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="_csvImportBuildPreviewAndContinue()">Preview <span class="fl-ar fl-ar-e"></span></button>
      </div>
    </div>
  `)), null, true);
  document.querySelector('#modal-backdrop .modal-footer')?.remove();
}

function _csvImportSetMapping(colIdx, fieldKey) {
  if (!_csvImport) return;
  // If another column already has this field, swap it to empty so each
  // field is used at most once. Skip='' is allowed across many columns.
  if (fieldKey) {
    for (const k of Object.keys(_csvImport.mapping)) {
      if (+k !== colIdx && _csvImport.mapping[k] === fieldKey) delete _csvImport.mapping[k];
    }
    _csvImport.mapping[colIdx] = fieldKey;
  } else {
    delete _csvImport.mapping[colIdx];
  }
}

function _csvImportBuildPreviewAndContinue() {
  // Validate at least Name is mapped — without it we can't create rows.
  const mappedKeys = new Set(Object.values(_csvImport.mapping));
  if (!mappedKeys.has('name')) {
    const w = document.getElementById('csv-import-warn');
    if (w) { w.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.text.assigned.4d2cc8a407", { defaultValue: "You must map at least one column to \"Name *\" — without it we can't create ingredient records." }) : ('You must map at least one column to "Name *" — without it we can\'t create ingredient records.')); w.style.display = ''; }
    return;
  }
  const numCols = Object.keys(_csvImport.mapping).filter(ci => (_CSV_IMPORT_FIELDS.find(f => f.key === _csvImport.mapping[ci]) || {}).numeric).map(Number);
  _csvImport.isEuLocale = _csvIsEuLocale(_csvImport.rows, numCols, _csvImport.delimiter);
  _csvImport.preview = _buildImportPreview(_csvImport.rows, _csvImport.mapping, _csvImport.headers.length);
  _csvImport.stage = 'apply';
  _renderCsvImportStage();
}

// Repair an over-wide row where an unquoted comma in a text field (e.g.
// an IUPAC chemical name like "Propane-1,2,3-triol") split it into extra
// cells. Strategy: try merging (excess+1) consecutive cells starting at
// each column position, then validate the result using anchor columns
// (CAS-format and numeric fields) whose expected shape we know.
//
// Example (chemical name at col 2, excess=2):
//   ["Glycerin","56-81-5","Propane-1","2","3-triol","Sigma-Aldrich",...]  ← wide
//   start=2 → merge cols 2..4 → "Propane-1, 2, 3-triol"
//   CAS at col 1 = "56-81-5" ✓, MW at col 5 = "92.09" ✓ → repair accepted
function _repairIngredientRow(row, mapping, headerCount, isEuLocale) {
  if (row.length <= headerCount) {
    const padded = [...row];
    while (padded.length < headerCount) padded.push('');
    return padded;
  }
  const excess = row.length - headerCount;
  // Build anchor validators from the column mapping
  const anchors = [];
  for (const [ci, fk] of Object.entries(mapping)) {
    const idx = +ci;
    const fd = _CSV_IMPORT_FIELDS.find(f => f.key === fk);
    if (!fd) continue;
    if (fd.numeric) anchors.push({ idx, test: v => !v || _csvCoerceNumber(v, isEuLocale) !== null });
    if (fk === 'cas') anchors.push({ idx, test: v => !v || /^\d{1,7}-\d{2}-\d$/.test(v) });
  }
  if (!anchors.length) return row.slice(0, headerCount);
  // Try merging at each starting position
  for (let start = 0; start <= headerCount - 1; start++) {
    const mergeEnd = start + excess + 1;
    if (mergeEnd > row.length) break;
    const repaired = [
      ...row.slice(0, start),
      row.slice(start, mergeEnd).join(', '),
      ...row.slice(mergeEnd),
    ];
    if (repaired.length !== headerCount) continue;
    if (anchors.every(a => a.test((repaired[a.idx] || '').trim()))) return repaired;
  }
  return row.slice(0, headerCount);  // fallback: truncate
}

// Walk rows, apply the column mapping, classify each as create / update / error. Returns:
//   { creates: [{data, rowIdx}], updates: [{existing, patch, rowIdx, by}], errors: [{row, reason}], total }
// A row matches an ingredient by its UID, else its name, else an alias or a CAS only one ingredient has (a CAS not when that
// ingredient lists another supplier): several grades of glycerin share 56-81-5, and a CAS match used to update
// whichever came last (QA sweep, 2 Nov). Two rows for the same ingredient are an error, never two writes.
function _buildImportPreview(rows, mapping, headerCount) {
  const creates = [], updates = [], errors = [];
  const byUid = new Map(), byName = new Map(), byCas = new Map(), byAlias = new Map();   // an alias two share → null
  for (const ing of db.ingredients || []) {
    if (!ing || ing._trashed || ing.deletedAt) continue;
    if (ing.uid) byUid.set(String(ing.uid).trim().toLowerCase(), ing);
    const nk = _csvNameKey(ing.name);
    if (nk && !byName.has(nk)) byName.set(nk, ing);
    const cas = String(ing.cas || '').trim();
    if (cas) { if (!byCas.has(cas)) byCas.set(cas, []); byCas.get(cas).push(ing); }
    (ing.aliases || []).forEach(a => { const k = _csvNameKey(a); if (k) byAlias.set(k, byAlias.has(k) && byAlias.get(k) !== ing ? null : ing); });
  }
  const seen = new Map();   // the ingredient a row lands on → the first row that did
  const pre = (_csvImport && _csvImport.preambleCount) || 0;

  rows.forEach((row, ri) => {
    const rowNo = (row._n || ri + 2) + pre;
    const repaired = _repairIngredientRow(row, mapping, headerCount, _csvImport?.isEuLocale);
    const data = {};
    let badCell = null;   // a whole row is refused, so nothing bad is saved and nothing is lost in silence
    for (const colIdx of Object.keys(mapping)) {
      const field = mapping[colIdx];
      const fieldDef = _CSV_IMPORT_FIELDS.find(f => f.key === field);
      const raw = (repaired[+colIdx] || '').trim();
      if (!raw) continue;
      if (fieldDef.numeric) {
        const v = _csvCoerceNumber(raw, _csvImport?.isEuLocale);
        const why = _csvBadNumber(v, field === 'stockOnHand');
        if (why) { badCell = badCell || `${fieldDef.label.replace(/\s*\(.*$/, '')} "${raw}" ${why}.`; continue; }
        data[field] = v;
        if (field === 'cost') {
          const c = _csvCurrencyInPrice(raw); if (c) data._costCcy = c;
          if (!Object.values(mapping).includes('costUnit')) { const u = _csvPriceHeaderUnit((_csvImport && _csvImport.headers || [])[+colIdx]); if (u) data.costUnit = u; }
        }
      } else if (fieldDef.multi) {
        data[field] = raw.split(/[,;|]/).map(s => s.trim()).filter(Boolean);
      } else {
        data[field] = raw;
      }
    }
    if (!data.name) {
      errors.push({ row: rowNo, reason: 'Name is empty.' });
      return;
    }
    if (badCell) {
      errors.push({ row: rowNo, reason: badCell });
      return;
    }
    // Validate class if mapped: "Surfactants", "Small Molecule" read as the class they name.
    if (data.ingredientClass) {
      const c = data.ingredientClass.toLowerCase().trim().replace(/\s+/g, '-');
      const cls = [c, c.replace(/s$/, '')].find(x => _ING_CLASSES_VALID.has(x));
      if (!cls) {
        errors.push({ row: rowNo, reason: `Unknown class "${data.ingredientClass}". Valid: ${[..._ING_CLASSES_VALID].join(', ')}.` });
        return;
      }
      data.ingredientClass = cls;
    }
    // Validate CAS format if provided (warning, not error — some users
    // have legacy non-standard CAS values they want to keep)
    if (data.cas && !/^\d{1,7}-\d{2}-\d{1}$/.test(data.cas)) {
      data._warnCas = true;
    }
    const nameKey = _csvNameKey(data.name);
    let match = null, by = '';
    if (data.uid) { match = byUid.get(String(data.uid).trim().toLowerCase()) || null; if (match) by = 'uid'; }
    if (!match && byName.has(nameKey)) { match = byName.get(nameKey); by = 'name'; }
    if (!match && byAlias.get(nameKey)) { match = byAlias.get(nameKey); by = 'alias'; }
    if (!match && data.cas) {
      const list = byCas.get(data.cas) || [];
      const one = list.length === 1 ? list[0] : null;
      if (one && (!data.supplier || !one.supplier || _csvNameKey(one.supplier) === _csvNameKey(data.supplier))) { match = one; by = 'cas'; }
    }
    delete data.uid;   // a UID finds a record; a new record gets the next ING number
    const key = match ? 'id:' + match.id : 'name:' + nameKey;
    if (seen.has(key)) {
      errors.push({ row: rowNo, reason: `Same ingredient as row ${seen.get(key)}${match ? ` (${match.name})` : ''}. Remove or merge one.` });
      return;
    }
    seen.set(key, rowNo);
    if (typeof flRxCsvFold === 'function') flRxCsvFold(data, match);   // EEW / OHV / NCO % columns → reactiveGroups
    if (match) updates.push({ existing: match, patch: data, rowIdx: rowNo, by });
    else creates.push({ data, rowIdx: rowNo });
  });
  return { creates, updates, errors, total: rows.length };
}

// A preview row's fields as saved: the price as a cost object (js/cost.js), the supplier linked to its supplier
// record (as the ingredient form does), aliases added to the ones on file, and on a CAS match the record keeps its
// name, with the CSV's name as an alias.
function _csvImportRecord(data, existing, by) {
  const out = { ...data };
  const { cost: value, costCurrency, costUnit, _costCcy } = out;
  delete out.cost; delete out.costCurrency; delete out.costUnit; delete out._costCcy; delete out._warnCas;
  const cost = _csvCostFrom(value == null ? null : value, _csvNormCurrency(costCurrency) || _costCcy || '', _csvNormCostUnit(costUnit), existing && existing.cost);
  if (cost) out.cost = cost;
  if (out.supplier && typeof supplierEntityFor === 'function'
    && (!existing || !existing.supplierId || _csvNameKey(existing.supplier) !== _csvNameKey(out.supplier))) {
    const e = supplierEntityFor(out.supplier, 'supplier', 'ingredient CSV import');
    if (e) out.supplierId = e.id;
  }
  if (existing) {
    const names = [...(existing.aliases || []), ...(out.aliases || [])];
    if (by === 'cas' && _csvNameKey(out.name) !== _csvNameKey(existing.name)) { names.push(out.name); delete out.name; }
    else if (by !== 'uid') delete out.name;   // matched by that very name or an alias: keep the name on file
    const seenA = new Set();
    const merged = names.filter(a => { const k = _csvNameKey(a); if (!k || seenA.has(k) || k === _csvNameKey(out.name || existing.name)) return false; seenA.add(k); return true; });
    if (out.aliases || merged.length !== (existing.aliases || []).length) out.aliases = merged;
  }
  return out;
}

// The rows as they will be saved, new ones first (24 Dec: three counts said nothing of what went where).
function _csvImportRowsHtml(p) {
  const all = [...p.creates.map(c => ({ d: c.data, n: c.rowIdx, kind: 'New' })), ...p.updates.map(u => ({ d: u.patch, n: u.rowIdx, kind: 'Update' }))];
  if (!all.length) return '';
  const cols = _CSV_IMPORT_FIELDS.filter(f => f.key !== 'uid' && all.some(r => r.d[f.key] != null && r.d[f.key] !== '')).slice(0, 8);
  const cell = v => Array.isArray(v) ? v.join(', ') : String(v == null ? '' : v);
  return `<div class="csv-rows"><table><thead><tr><th>Row</th><th></th>${cols.map(f => `<th>${esc(f.label.replace(/\s*\*$/, ''))}</th>`).join('')}</tr></thead><tbody>${all.slice(0, 100).map(r =>
    `<tr><td>${r.n}</td><td class="csv-kind">${r.kind}</td>${cols.map(f => `<td class="fl-val" title="${esc(cell(r.d[f.key]))}">${esc(cell(r.d[f.key]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${
    all.length > 100 ? `<div style="margin-top:4px;font-size:12px;color:var(--text-muted)">and ${all.length - 100} more</div>` : ''}`;
}
function _renderCsvApplyStage() {
  const p = _csvImport.preview;
  if (!p) return;
  const errSection = p.errors.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.ui.var.62d5c53d4a", { defaultValue: "<details style=\"margin-top:8px\"> <summary style=\"cursor:pointer;color:var(--dk-red-fg, #b91c1c);font-weight:500\">Show {{p0}} error{{p1}}</summary> <ul style=\"margin:6px 0 0 18px;font-size:12px;color:var(--dk-red-fg, #7f1d1d);max-height:160px;overflow-y:auto\"> {{p2}} </ul> </details>", p0: p.errors.length, p1: p.errors.length === 1 ? '' : 's', p2: p.errors.map(e => `<li>Row ${e.row}: ${esc(e.reason)}</li>`).join('') }) : (`
    <details style="margin-top:8px">
      <summary style="cursor:pointer;color:var(--dk-red-fg, #b91c1c);font-weight:500">Show ${p.errors.length} error${p.errors.length === 1 ? '' : 's'}</summary>
      <ul style="margin:6px 0 0 18px;font-size:12px;color:var(--dk-red-fg, #7f1d1d);max-height:160px;overflow-y:auto">
        ${p.errors.map(e => `<li>Row ${e.row}: ${esc(e.reason)}</li>`).join('')}
      </ul>
    </details>`)) : '';
  const casWarnCount = p.creates.filter(c => c.data._warnCas).length + p.updates.filter(u => u.patch._warnCas).length;
  const casWarn = casWarnCount ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.ui.var.144a9a1c1d", { defaultValue: "<div style=\"margin-top:6px;font-size:12px;color:var(--dk-amber-fg, #b45309)\"><span class=\"fl-warn\" aria-hidden=\"true\"></span> {{p0}} row{{p1}} a non-standard CAS format — they'll still import, just flagged after save.</div>", p0: casWarnCount, p1: casWarnCount === 1 ? ' has' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.0415d24b4e", { defaultValue: "s have" }) : ('s have')) }) : (`<div style="margin-top:6px;font-size:12px;color:var(--dk-amber-fg, #b45309)"><span class="fl-warn" aria-hidden="true"></span> ${casWarnCount} row${casWarnCount === 1 ? ' has' : 's have'} a non-standard CAS format — they'll still import, just flagged after save.</div>`)) : '';
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.0261c524d8", { defaultValue: "Import Ingredients · Preview" }) : ('Import Ingredients · Preview')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.0e8fe9d69d", { defaultValue: "<div style=\"display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:14px\"> <div style=\"padding:10px 12px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:8px\"> <div style=\"font-size:11px;color:var(--dk-green-fg, #15803d);text-transform:uppercase;letter-spacing:.04em;font-weight:600\">Create</div> <div style=\"font-size:22px;font-weight:600;color:var(--dk-green-fg, #166534)\">{{p0}}</div> </div> <div style=\"padding:10px 12px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:8px\"> <div style=\"font-size:11px;color:var(--dk-blue-fg, #1d4ed8);text-transform:uppercase;letter-spacing:.04em;font-weight:600\">Update existing</div> <div style=\"font-size:22px;font-weight:600;color:var(--dk-blue-fg, #1e40af)\">{{p1}}</div> <div style=\"font-size:10.5px;color:#3b82f6;margin-top:2px\">matched by UID, name or CAS</div> </div> <div style=\"padding:10px 12px;background:{{p2}};border:1px solid {{p3}};border-radius:8px\"> <div style=\"font-size:11px;color:{{p4}};text-transform:uppercase;letter-spacing:.04em;font-weight:600\">Errors</div> <div style=\"font-size:22px;font-weight:600;color:{{p5}}\">{{p6}}</div> <div style=\"font-size:10.5px;color:{{p7}};margin-top:2px\">skipped</div> </div> </div> {{p8}} {{p9}} {{p10}} {{p11}} <div style=\"margin-top:8px;font-size:12px;color:var(--text-muted)\">Nothing is saved yet.</div> <div style=\"display:flex;justify-content:space-between;align-items:center;margin-top:14px\"> <button class=\"btn btn-secondary\" onclick=\"_csvImport.stage='map';_renderCsvImportStage()\"><span class=\"fl-ar fl-ar-w\"></span> Back</button> <div style=\"display:flex;gap:8px\"> <button class=\"btn btn-secondary\" onclick=\"closeModal()\">Cancel</button> <button class=\"btn btn-primary\" onclick=\"_csvImportApply()\" {{p12}}>{{p13}} Apply {{p14}} row{{p15}}</button> </div> </div>", p0: p.creates.length, p1: p.updates.length, p2: p.errors.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.a141a3b523", { defaultValue: "var(--dk-red-bg, #fef2f2)" }) : ('var(--dk-red-bg, #fef2f2)')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.fec91f8b87", { defaultValue: "var(--dk-subtle, #f8fafc)" }) : ('var(--dk-subtle, #f8fafc)')), p3: p.errors.length ? '#fecaca' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.7d827cdc9c", { defaultValue: "var(--border)" }) : ('var(--border)')), p4: p.errors.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.f78ebe7c8a", { defaultValue: "var(--dk-red-fg, #b91c1c)" }) : ('var(--dk-red-fg, #b91c1c)')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.f066b805b9", { defaultValue: "var(--dk-muted, #64748b)" }) : ('var(--dk-muted, #64748b)')), p5: p.errors.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.cd2e35b24a", { defaultValue: "var(--dk-red-fg, #991b1b)" }) : ('var(--dk-red-fg, #991b1b)')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.da41125b2b", { defaultValue: "var(--dk-text-3, #475569)" }) : ('var(--dk-text-3, #475569)')), p6: p.errors.length, p7: p.errors.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.12c9dc6d27", { defaultValue: "var(--dk-red-fg, #dc2626)" }) : ('var(--dk-red-fg, #dc2626)')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.87f0d9c3b5", { defaultValue: "var(--dk-faint, #94a3b8)" }) : ('var(--dk-faint, #94a3b8)')), p8: casWarn, p9: errSection, p10: p.updates.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.8ab149b0f8", { defaultValue: "<details style=\"margin-top:10px\"> <summary style=\"cursor:pointer;color:var(--dk-blue-fg, #1e3a8a);font-weight:500;font-size:12.5px\">Show {{p0}} match{{p1}} (will update existing records)</summary> <ul style=\"margin:6px 0 0 18px;font-size:12px;color:var(--dk-blue-fg, #1e3a8a);max-height:180px;overflow-y:auto\"> {{p2}} {{p3}} </ul> </details>", p0: p.updates.length, p1: p.updates.length === 1 ? '' : 'es', p2: p.updates.slice(0, 50).map(u => `<li><strong>${esc(u.existing.name)}</strong> (${esc(u.existing.uid || '—')}) <span class="fl-ar fl-ar-w"></span> row ${u.rowIdx}</li>`).join(''), p3: p.updates.length > 50 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.dialog.modal.e394f16f13", { defaultValue: "<li style=\"color:var(--dk-muted, #64748b)\">… and {{p0}} more</li>", p0: p.updates.length - 50 }) : (`<li style="color:var(--dk-muted, #64748b)">… and ${p.updates.length - 50} more</li>`)) : '' }) : (`
      <details style="margin-top:10px">
        <summary style="cursor:pointer;color:var(--dk-blue-fg, #1e3a8a);font-weight:500;font-size:12.5px">Show ${p.updates.length} match${p.updates.length === 1 ? '' : 'es'} (will update existing records)</summary>
        <ul style="margin:6px 0 0 18px;font-size:12px;color:var(--dk-blue-fg, #1e3a8a);max-height:180px;overflow-y:auto">
          ${p.updates.slice(0, 50).map(u => `<li><strong>${esc(u.existing.name)}</strong> (${esc(u.existing.uid || '—')}) <span class="fl-ar fl-ar-w"></span> row ${u.rowIdx}</li>`).join('')}
          ${p.updates.length > 50 ? `<li style="color:var(--dk-muted, #64748b)">… and ${p.updates.length - 50} more</li>` : ''}
        </ul>
      </details>`)) : '', p11: _csvImportRowsHtml(p), p12: p.creates.length === 0 && p.updates.length === 0 ? 'disabled' : '', p13: ICON.upload || '<span class="fl-ar fl-ar-n"></span>', p14: p.creates.length + p.updates.length, p15: (p.creates.length + p.updates.length) === 1 ? '' : 's' }) : (`
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:14px">
      <div style="padding:10px 12px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:8px">
        <div style="font-size:11px;color:var(--dk-green-fg, #15803d);text-transform:uppercase;letter-spacing:.04em;font-weight:600">Create</div>
        <div style="font-size:22px;font-weight:600;color:var(--dk-green-fg, #166534)">${p.creates.length}</div>
      </div>
      <div style="padding:10px 12px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:8px">
        <div style="font-size:11px;color:var(--dk-blue-fg, #1d4ed8);text-transform:uppercase;letter-spacing:.04em;font-weight:600">Update existing</div>
        <div style="font-size:22px;font-weight:600;color:var(--dk-blue-fg, #1e40af)">${p.updates.length}</div>
        <div style="font-size:10.5px;color:#3b82f6;margin-top:2px">matched by UID, name or CAS</div>
      </div>
      <div style="padding:10px 12px;background:${p.errors.length ? 'var(--dk-red-bg, #fef2f2)' : 'var(--dk-subtle, #f8fafc)'};border:1px solid ${p.errors.length ? '#fecaca' : 'var(--border)'};border-radius:8px">
        <div style="font-size:11px;color:${p.errors.length ? 'var(--dk-red-fg, #b91c1c)' : 'var(--dk-muted, #64748b)'};text-transform:uppercase;letter-spacing:.04em;font-weight:600">Errors</div>
        <div style="font-size:22px;font-weight:600;color:${p.errors.length ? 'var(--dk-red-fg, #991b1b)' : 'var(--dk-text-3, #475569)'}">${p.errors.length}</div>
        <div style="font-size:10.5px;color:${p.errors.length ? 'var(--dk-red-fg, #dc2626)' : 'var(--dk-faint, #94a3b8)'};margin-top:2px">skipped</div>
      </div>
    </div>
    ${casWarn}
    ${errSection}
    ${p.updates.length ? `
      <details style="margin-top:10px">
        <summary style="cursor:pointer;color:var(--dk-blue-fg, #1e3a8a);font-weight:500;font-size:12.5px">Show ${p.updates.length} match${p.updates.length === 1 ? '' : 'es'} (will update existing records)</summary>
        <ul style="margin:6px 0 0 18px;font-size:12px;color:var(--dk-blue-fg, #1e3a8a);max-height:180px;overflow-y:auto">
          ${p.updates.slice(0, 50).map(u => `<li><strong>${esc(u.existing.name)}</strong> (${esc(u.existing.uid || '—')}) <span class="fl-ar fl-ar-w"></span> row ${u.rowIdx}</li>`).join('')}
          ${p.updates.length > 50 ? `<li style="color:var(--dk-muted, #64748b)">… and ${p.updates.length - 50} more</li>` : ''}
        </ul>
      </details>` : ''}
    ${_csvImportRowsHtml(p)}
    <div style="margin-top:8px;font-size:12px;color:var(--text-muted)">Nothing is saved yet.</div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px">
      <button class="btn btn-secondary" onclick="_csvImport.stage='map';_renderCsvImportStage()"><span class="fl-ar fl-ar-w"></span> Back</button>
      <div style="display:flex;gap:8px">
        <button class="btn btn-secondary" onclick="closeModal()">Cancel</button>
        <button class="btn btn-primary" onclick="_csvImportApply()" ${p.creates.length === 0 && p.updates.length === 0 ? 'disabled' : ''}>${ICON.upload || '<span class="fl-ar fl-ar-n"></span>'} Apply ${p.creates.length + p.updates.length} row${(p.creates.length + p.updates.length) === 1 ? '' : 's'}</button>
      </div>
    </div>
  `)), null, true);
  document.querySelector('#modal-backdrop .modal-footer')?.remove();
}

function _csvImportApply() {
  const p = _csvImport.preview;
  if (!p) return;
  let nCreated = 0, nUpdated = 0;
  // Creates first so update merges happen on the canonical id
  for (const c of p.creates) {
    const data = _csvImportRecord(c.data, null, '');
    if (typeof createIngredient === 'function') {
      createIngredient(data);
      nCreated++;
    }
  }
  for (const u of p.updates) {
    const data = _csvImportRecord(u.patch, u.existing, u.by);
    if (typeof updateIngredient === 'function') {
      updateIngredient(u.existing.id, data);
      nUpdated++;
    }
  }
  closeModal();
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-csv-import.message.toast.bdf3f3c0af", { defaultValue: "Imported {{p0}} new · updated {{p1}} existing", p0: nCreated, p1: nUpdated }) : (`Imported ${nCreated} new · updated ${nUpdated} existing`)));
  if (typeof renderIngredients === 'function') renderIngredients();
  _csvImport = null;
}
