// ============================================================
// DOE MATRIX — paste-data source ("analyze any table" grain)
//
// All paste-related code lives here, extracted from assembler.js so the
// main file stays focused on db-grain logic. Two blocks were merged:
//   (1) state + helpers + role chips (was lines 15-152)
//   (2) render shell + table + modal + clear (was lines 3307-3425)
//
// Cross-file contract (with assembler.js):
//   - reads/writes: _asmCols, _asmState, _asmAnalyze
//                   (declared up top in assembler.js)
//   - is called by: renderDoeMatrix()  -> _asmRenderPaste()
//                   (short-circuits when rowGrain === 'paste')
//   - exposes onclick handlers (global functions): _asmSetPasteRoleAt,
//     _asmSetPasteRole, _asmOpenPasteModal, _asmClearPaste, _asmRenderPaste
//
// Load order: must come AFTER assembler.js so _asmAnalyze (declared
// later in assembler.js, ~line 1716) is already in scope at module load
// time. Nothing here runs at load except the _asmPaste IIFE, which
// touches only its own state, so loading after is safe.
// ============================================================

// ---- Pasted-data source (analyze-only grain) ----------------
// An ad-hoc data table the user pastes in (TSV/CSV) so the DOE Matrix's
// analyze overlay — correlation heatmap, scatter+regression, 3D surface,
// regression Designer — can run on numbers that don't live in TTLab's own
// records. Persisted in localStorage (not db) so it survives reload without
// bloating the export. Each column becomes a synthetic `param:<header>`
// column; each row a synthetic record carrying `_cells`. Everything reads
// through the same _asmState + asmCellVal seam the db grains use, so the
// analyze code lights up unchanged. Composition/cost/deviation/lineage
// features are inherently db-bound and simply don't appear here.
let _asmPaste = (function () {
  try { return JSON.parse(localStorage.getItem('formlab_asm_paste') || 'null') || { headers: [], rows: [] }; }
  catch { return { headers: [], rows: [] }; }
})();
function _asmPasteSave() {
  try { localStorage.setItem('formlab_asm_paste', JSON.stringify(_asmPaste)); } catch (_) {}
}

// Parse one pasted cell as a number, REFUSING anything a comma makes ambiguous.
//
// `parseFloat` stops at the first character it cannot read and returns what it
// got so far, so "1,234.5" silently becomes 1 — and 1 is finite, so every
// downstream guard waves it through. A viscosity of 1,234.5 cP entered the
// notebook as 1 cP with nothing on screen to say so. Found driving
// EDGE_CASE_TEST_PLAN 9.2, 2026-07-24.
//
// Guessing is not a fix: "1,234" is 1234 in the US and 1.234 in much of Europe,
// and picking one silently is the same failure wearing a different coat. So a
// separator-shaped cell containing a comma is reported as ambiguous and the
// caller decides — never converted to a number here.
//
// The test is not "contains a comma" but "did parseFloat stop MID-NUMBER": take
// the prefix parseFloat would consume and look at what follows it. A grouping
// character followed by another digit means the number was cut in half. That also
// catches the Swiss apostrophe ("1'234.5") and space grouping ("1 234,5"), which a
// comma-only test misses and which truncate every bit as silently.
//
// A trailing UNIT is deliberately untouched, because the test requires a digit
// AFTER the separator: "1.5 mg" stays 1.5 as before, but "1,5 mg" is ambiguous.
//
// The class also covers - / : so DATES and RANGES are caught, not just grouped
// numbers. Pasting a date column was the same bug in a different coat:
// "2026-01-05" scored as numeric and stored 2026, "05/01/2026" stored 5, and the
// column looked like clean data. Found driving EDGE_CASE_TEST_PLAN 9.3.
// Sign and exponent survive because the head consumes them first: "-5" has an
// empty remainder, and "1e-5" continues with 'e', not a separator.
function _asmPasteNum(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (s === '') return { n: null, ambiguous: false, empty: true };
  const head = s.match(/^[+-]?(?:\d+\.?\d*|\.\d+)/);
  if (head && /^[,'’\s \-\/:]\d/.test(s.slice(head[0].length))) {
    return { n: null, ambiguous: true, empty: false };
  }
  const n = parseFloat(s);
  return { n: isFinite(n) ? n : null, ambiguous: false, empty: false };
}

// Every cell a separator made ambiguous, for the warning banner. Reported per column
// so the message can name where to look instead of just counting.
function _asmPasteAmbiguousCells() {
  const headers = _asmPaste.headers || [], rows = _asmPaste.rows || [];
  const out = [];
  const isNum = _asmPasteColIsNumeric();
  headers.forEach((h, ci) => {
    const hits = [];
    rows.forEach((r, ri) => { if (_asmPasteNum(r[ci]).ambiguous) hits.push({ row: ri + 1, raw: String(r[ci]).trim() }); });
    // What actually happened to the cell depends on where the COLUMN landed, and
    // the banner has to say the true one: a column that fell below the numeric bar
    // keeps every value as text (nothing lost, just not chartable), while a mixed
    // column stays numeric and the ambiguous cells are withheld as empty.
    if (hits.length) out.push({ header: h, count: hits.length, sample: hits[0], numericCol: isNum[ci] });
  });
  return out;
}

// Per-column "is this data numeric?" (≥60% of non-empty cells parse finite).
// An ambiguous cell does NOT count toward the numeric share. That is deliberate:
// a column written entirely in comma-decimal style then falls below the bar and
// is treated as text, which PRESERVES what the user pasted (line 90 keeps the raw
// string) instead of blanking every cell in it. Mixed columns stay numeric, and
// only the ambiguous cells are withheld.
function _asmPasteColIsNumeric() {
  const headers = _asmPaste.headers || [], rows = _asmPaste.rows || [];
  return headers.map((h, ci) => {
    let num = 0, tot = 0;
    rows.forEach(r => {
      const v = r[ci];
      if (v == null || String(v).trim() === '') return;
      tot++;
      if (_asmPasteNum(v).n != null) num++;
    });
    return tot > 0 && num / tot >= 0.6;
  });
}

// DOE column roles for the pasted table: 'meta' | 'input' | 'output'.
// Auto-seeded for any header without a saved role: text → meta, numeric →
// input, and the right-most numeric column → output (the common "responses
// on the right" convention). User picks override and persist; stale headers
// are pruned. These roles drive the analyze layer's input/output defaults.
function _asmEnsurePasteRoles() {
  const headers = _asmPaste.headers || [];
  if (!_asmPaste.roles) _asmPaste.roles = {};
  const roles = _asmPaste.roles;
  const isNum = _asmPasteColIsNumeric();
  const lastNumericIdx = isNum.lastIndexOf(true);
  headers.forEach((h, ci) => {
    if (roles[h]) return;                       // keep an explicit choice
    if (!isNum[ci]) roles[h] = 'meta';
    else if (ci === lastNumericIdx) roles[h] = 'output';
    else roles[h] = 'input';
  });
  Object.keys(roles).forEach(k => { if (!headers.includes(k)) delete roles[k]; });
  return roles;
}

// Build synthetic { records, metaCols, ingCols, paramCols } from _asmPaste.
// Each column carries its DOE role; columns marked 'meta' are flagged
// non-numeric so the analyze layer treats them as labels/colour-by rather
// than chartable axes (even when their cells happen to be numbers).
function _asmPasteRecordsAndCols() {
  const headers = _asmPaste.headers || [];
  const rows = _asmPaste.rows || [];
  const roles = _asmEnsurePasteRoles();
  const dataNum = _asmPasteColIsNumeric();
  const paramCols = headers.map((h, ci) => {
    const role = roles[h] || (dataNum[ci] ? 'input' : 'meta');
    return { key: 'param:' + h, label: h, type: 'parameter', role, dataNumeric: dataNum[ci], numericLike: dataNum[ci] && role !== 'meta', measTypes: ['scalar'] };
  });
  const records = rows.map((r, i) => {
    const cells = {};
    headers.forEach((h, ci) => {
      const raw = r[ci];
      // Withhold rather than truncate: an ambiguous cell in a numeric column
      // becomes empty, which reads downstream as "no measurement" — honest — and
      // never as a plausible wrong one. The banner says how many and where.
      if (dataNum[ci]) { const p = _asmPasteNum(raw); cells['param:' + h] = p.n == null ? '' : p.n; }
      else cells['param:' + h] = (raw == null ? '' : String(raw));
    });
    return { _rowId: 'paste:' + i, _type: 'paste', _formulas: [], _measurements: [], _runs: [], _meta: { 'meta:row': 'Row ' + (i + 1) }, _cells: cells };
  });
  return { records, metaCols: [{ key: 'meta:row', label: 'Row', type: 'meta' }], ingCols: [], paramCols };
}

const _ASM_ROLE_STYLE = {
  meta:   { bg: '#64748b', label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-paste.ui.object.0eecf280f6", { defaultValue: "Meta" }) : ('Meta')) },
  input:  { bg: '#2563eb', label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-paste.ui.object.cf4fa5d037", { defaultValue: "Input" }) : ('Input')) },
  output: { bg: '#16a34a', label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-paste.ui.object.75b542a9ea", { defaultValue: "Output" }) : ('Output')) },
};

// Segmented Meta·Input·Output toggle (+ a "⚠ text" hint) for one column.
// `ci` is the column's index in `_asmPaste.headers` — passing it (instead
// of the label) lets us route clicks through an integer index, so headers
// containing apostrophes / quotes / brackets can't break the onclick
// attribute (older string-escape was fragile with double-quotes).
function _asmRoleChipsHtml(col, ci) {
  const seg = ['meta', 'input', 'output'].map(rl => {
    const on = col.role === rl, st = _ASM_ROLE_STYLE[rl];
    return `<button type="button" onclick="_asmSetPasteRoleAt(${ci},'${rl}')" title="Mark ${esc(col.label)} as ${st.label}" style="border:none;border-radius:6px;padding:2px 7px;font-size:10px;font-weight:600;cursor:pointer;background:${on ? st.bg : 'transparent'};color:${on ? '#fff' : 'var(--dk-faint, #94a3b8)'}">${st.label}</button>`;
  }).join('');
  const hint = !col.dataNumeric && col.role !== 'meta' ? ` <span style="font-weight:400;color:#f59e0b;font-size:9.5px" title="This column isn't numeric, so it can't be charted as an input/output."><span class="fl-warn" aria-hidden="true"></span> text</span>` : '';
  return `<div style="margin-top:5px;display:inline-flex;gap:2px;padding:2px;background:var(--dk-raised, #f1f5f9);border-radius:8px">${seg}</div>${hint}`;   // the pick-one rule: backdrop, 8 = 6 + 2
}

// "N inputs · M outputs · K meta" summary (inner HTML of the counts span).
function _asmPasteCountsHtml(cols) {
  const nIn = cols.filter(c => c.role === 'input').length;
  const nOut = cols.filter(c => c.role === 'output').length;
  const nMeta = cols.filter(c => c.role === 'meta').length;
  return `<span style="color:var(--dk-blue-fg, #2563eb);font-weight:600">${nIn} input${nIn === 1 ? '' : 's'}</span> · <span style="color:var(--dk-green-fg, #16a34a);font-weight:600">${nOut} output${nOut === 1 ? '' : 's'}</span> · ${nMeta} meta`;
}

// Set a column's DOE role from the preview chips. Patches the affected DOM in
// place — chips, count summary, Analyze button state — and re-seeds the
// analyze layer, WITHOUT rebuilding the table (so scroll position + focus are
// preserved; a full renderDoeMatrix() would jump the table back to the top).
// Index-based wrapper used by the rolechip onclick (see _asmRoleChipsHtml).
// Looks up the header from _asmPaste.headers[ci] so the click handler
// never has to encode user-provided strings into an HTML attribute.
function _asmSetPasteRoleAt(ci, role) {
  const h = (_asmPaste.headers || [])[ci];
  if (h == null) return;
  _asmSetPasteRole(h, role);
}

function _asmSetPasteRole(header, role) {
  if (!['meta', 'input', 'output'].includes(role)) return;
  if (!_asmPaste.roles) _asmPaste.roles = {};
  _asmPaste.roles[header] = role;
  _asmPasteSave();
  // Rebuild the synthetic columns/records + re-seed inputs/outputs (no DOM).
  const built = _asmPasteRecordsAndCols();
  _asmCols = { metaCols: built.metaCols, ingCols: [], paramCols: built.paramCols };
  _asmState = { rows: built.records, visibleCols: [...built.metaCols, ...built.paramCols] };
  _asmAnalyze.designerInputs = built.paramCols.filter(c => c.role === 'input' && c.numericLike).map(c => c.key);
  _asmAnalyze.designerOutputs = built.paramCols.filter(c => c.role === 'output' && c.numericLike).map(c => c.key);
  // Surgical DOM updates.
  const ci = built.paramCols.findIndex(c => c.label === header);
  const chipWrap = document.getElementById('asm-rolechip-' + ci);
  if (chipWrap && built.paramCols[ci]) chipWrap.innerHTML = _asmRoleChipsHtml(built.paramCols[ci], ci);
  const counts = document.getElementById('asm-paste-counts');
  if (counts) counts.innerHTML = _asmPasteCountsHtml(built.paramCols);
  const analyzeBtn = document.getElementById('asm-paste-analyze');
  if (analyzeBtn) {
    const numericCount = built.paramCols.filter(c => c.numericLike).length;
    analyzeBtn.disabled = numericCount < 2;
  }
}

// ---- Pasted-data shell (analyze-only) -----------------------
// Self-contained render for the 'paste' grain: a compact toolbar (grain
// switch + paste/edit + Analyze launch) over a read-only preview table.
// Sets _asmState/_asmCols so the existing analyze overlay (asmOpenScatter →
// heatmap / scatter+regression / 3D / Designer) operates on the pasted
// columns with no other changes.
function _asmRenderPaste() {
  const built = _asmPasteRecordsAndCols();
  _asmCols = { metaCols: built.metaCols, ingCols: [], paramCols: built.paramCols };
  _asmState = { rows: built.records, visibleCols: [...built.metaCols, ...built.paramCols] };
  // Seed the analyze layer's input/output selection from the column roles so
  // the Designer (and heatmap IO axes) default correctly for pasted data.
  _asmAnalyze.designerInputs = built.paramCols.filter(c => c.role === 'input' && c.numericLike).map(c => c.key);
  _asmAnalyze.designerOutputs = built.paramCols.filter(c => c.role === 'output' && c.numericLike).map(c => c.key);
  const hasData = built.records.length > 0;
  const numericCount = built.paramCols.filter(c => c.numericLike).length;
  const grainSel = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-paste.ui.var.64aba93ee3", { defaultValue: "<select onchange=\"setAsmRowGrain(this.value)\" class=\"asm-toolbar-select\" data-fl-form-dd=\"toolbar\" title=\"Switch the row source. TTLab data uses your stored formulas / batches / samples / tests. External (Paste) keeps you on the pasted table.\"> <optgroup label=\"TTLab data\"> <option value=\"formulation\">Formula</option> <option value=\"batch\">Batch</option> <option value=\"sample\">Sample</option> <option value=\"test\">Test Report</option> <option value=\"lineageRoot\">Lineage Root (origin + descendants)</option> </optgroup> <optgroup label=\"External\"> <option value=\"paste\" selected>⎘ Paste any table</option> </optgroup> </select>" }) : (`<select onchange="setAsmRowGrain(this.value)" class="asm-toolbar-select" data-fl-form-dd="toolbar" title="Switch the row source. TTLab data uses your stored formulas / batches / samples / tests. External (Paste) keeps you on the pasted table.">
      <optgroup label="TTLab data">
        <option value="formulation">Formula</option>
        <option value="batch">Batch</option>
        <option value="sample">Sample</option>
        <option value="test">Test Report</option>
        <option value="lineageRoot">Lineage Root (origin + descendants)</option>
      </optgroup>
      <optgroup label="External">
        <option value="paste" selected>⎘ Paste any table</option>
      </optgroup>
    </select>`));
  document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-paste.html.template.35f8b931df", { defaultValue: "{{p0}} <div class=\"card asm-toolbar-card\"> <div class=\"asm-toolbar\"><div class=\"asm-toolbar-left\"> <div class=\"asm-toolbar-group\" title=\"Paste any numeric table and analyze it with the DOE Matrix's stats; no TTLab records needed.\"> <span class=\"asm-toolbar-step\">1</span><span class=\"asm-toolbar-grouplbl\">Rows</span> <div class=\"asm-toolbar-controls\"> {{p1}} <button class=\"btn btn-secondary btn-sm\" onclick=\"_asmOpenPasteModal()\" title=\"Paste or edit a data table (TSV/CSV). First row = column headers.\"><img class=\"emoji-icon\" src=\"icns-svg/menu-bar/formulas.svg?v=43baf9c27f\" alt=\"\"> {{p2}}</button> {{p3}} </div> </div> <div class=\"asm-toolbar-divider\"></div> <div class=\"asm-toolbar-group\" title=\"Run the analysis overlay on the pasted columns.\"> <span class=\"asm-toolbar-step\">2</span><span class=\"asm-toolbar-grouplbl\">Analyze</span> <div class=\"asm-toolbar-controls\"> <button id=\"asm-paste-analyze\" class=\"btn btn-primary fl-viewer-ok btn-sm\" {{p4}} onclick=\"asmOpenScatter()\" title=\"Open the analysis overlay: correlation heatmap, scatter + regression, 3D surface, and the regression Designer.\"><img class=\"emoji-icon\" src=\"icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f\" alt=\"\" style=\"filter:brightness(0)invert(1)\"> Analyze</button> </div> </div> </div></div> </div> {{p5}} {{p6}}", p0: _asmMatrixTabBarHtml('analyze'), p1: grainSel, p2: hasData ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-paste.html.template.5bd06586e2", { defaultValue: "Edit data" }) : ('Edit data')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-paste.html.template.33f0fb699e", { defaultValue: "Paste data" }) : ('Paste data')), p3: hasData ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-paste.html.template.54cd45aed6", { defaultValue: "<button class=\"btn btn-secondary btn-sm\" onclick=\"_asmClearPaste()\" title=\"Clear the pasted table\">✕ Clear</button>" }) : (`<button class="btn btn-secondary btn-sm" onclick="_asmClearPaste()" title="Clear the pasted table">✕ Clear</button>`)) : '', p4: numericCount < 2 ? 'disabled' : '', p5: hasData ? _asmPasteCommaWarningHtml() : '', p6: hasData ? _asmPasteTableHtml(built) : _asmPasteEmptyHtml() }) : (`
    ${_asmMatrixTabBarHtml('analyze')}
    <div class="card asm-toolbar-card">
      <div class="asm-toolbar"><div class="asm-toolbar-left">
        <div class="asm-toolbar-group" title="Paste any numeric table and analyze it with the DOE Matrix's stats; no TTLab records needed.">
          <span class="asm-toolbar-step">1</span><span class="asm-toolbar-grouplbl">Rows</span>
          <div class="asm-toolbar-controls">
            ${grainSel}
            <button class="btn btn-secondary btn-sm" onclick="_asmOpenPasteModal()" title="Paste or edit a data table (TSV/CSV). First row = column headers."><img class="emoji-icon" src="icns-svg/menu-bar/formulas.svg?v=43baf9c27f" alt=""> ${hasData ? 'Edit data' : 'Paste data'}</button>
            ${hasData ? `<button class="btn btn-secondary btn-sm" onclick="_asmClearPaste()" title="Clear the pasted table">✕ Clear</button>` : ''}
          </div>
        </div>
        <div class="asm-toolbar-divider"></div>
        <div class="asm-toolbar-group" title="Run the analysis overlay on the pasted columns.">
          <span class="asm-toolbar-step">2</span><span class="asm-toolbar-grouplbl">Analyze</span>
          <div class="asm-toolbar-controls">
            <button id="asm-paste-analyze" class="btn btn-primary fl-viewer-ok btn-sm" ${numericCount < 2 ? 'disabled' : ''} onclick="asmOpenScatter()" title="Open the analysis overlay: correlation heatmap, scatter + regression, 3D surface, and the regression Designer."><img class="emoji-icon" src="icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt="" style="filter:brightness(0)invert(1)"> Analyze</button>
          </div>
        </div>
      </div></div>
    </div>
    ${hasData ? _asmPasteCommaWarningHtml() : ''}
    ${hasData ? _asmPasteTableHtml(built) : _asmPasteEmptyHtml()}
  `));
}

// Persistent, not a toast: the affected cells stay wrong-looking (blank, or a
// text column that will not chart) for as long as the table is loaded, so the
// explanation has to stay too. A toast would be gone before the user noticed the
// gap it was explaining.
function _asmPasteCommaWarningHtml() {
  const amb = _asmPasteAmbiguousCells();
  if (!amb.length) return '';
  const total = amb.reduce((a, c) => a + c.count, 0);
  const cols = amb.slice(0, 3).map(c =>
    `<strong>${esc(c.header)}</strong> (${c.count}, e.g. row ${c.sample.row}: <code>${esc(c.sample.raw)}</code>) — ${
      c.numericCol ? 'those cells left empty' : 'kept as text, so this column will not chart'}`).join('; ');
  const more = amb.length > 3 ? `; and ${amb.length - 3} more column${amb.length - 3 === 1 ? '' : 's'}` : '';
  return `
    <div class="card" style="border-left:3px solid #f59e0b;background:var(--dk-amber-bg, #fffbeb)">
      <div style="font-size:12.5px;line-height:1.55;color:var(--dk-amber-fg, #78350f)">
        <strong>${total} cell${total === 1 ? '' : 's'} not read as numbers.</strong> They look like dates, ranges or grouped numbers rather than single values.<br>
        ${cols}${more}.<br>
        <span style="color:var(--dk-amber-fg, #92400e)">A comma is a decimal point in some locales and a thousands separator in others,
        so <code>1,234</code> could mean 1234 or 1.234 — and a date or a range is not a single number at all.
        TTLab will not guess, and will not silently truncate: <code>1,234.5</code> would otherwise have
        been read as <code>1</code>, and <code>2026-01-05</code> as <code>2026</code>. Re-export with a dot
        decimal, split date columns out, or find-and-replace the separator, then paste again.</span>
      </div>
    </div>`;
}

function _asmPasteEmptyHtml() {
  return `<div class="card" style="margin-top:14px"><div style="padding:40px 24px;text-align:center;color:var(--text-muted)">
    <div style="margin-bottom:10px"><img src="icns-svg/menu-bar/formulas.svg?v=43baf9c27f" alt="" style="width:40px;height:40px;opacity:.45"></div>
    <div style="font-size:15px;font-weight:600;color:var(--text);margin-bottom:6px">Analyze any data table</div>
    <div style="font-size:13px;line-height:1.55;max-width:520px;margin:0 auto 14px">Paste rows from Excel, Google Sheets, or a CSV — process settings, yields, measurements, anything numeric. The first row becomes column headers; numeric columns can be charted, correlated, regressed, and run through the Designer, exactly like TTLab's own data.</div>
    <button class="btn btn-primary" onclick="_asmOpenPasteModal()">Paste data</button>
  </div></div>`;
}

function _asmPasteTableHtml(built) {
  const cols = built.paramCols;
  const rows = built.records;
  const head = `<th style="text-align:left;padding:7px 10px;border-bottom:2px solid var(--border);font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);white-space:nowrap;vertical-align:top">#</th>`
    + cols.map((c, ci) => `<th style="text-align:left;padding:7px 10px;border-bottom:2px solid var(--border);font-size:11.5px;color:var(--text);white-space:nowrap;vertical-align:top"><div>${esc(c.label)}</div><span id="asm-rolechip-${ci}">${_asmRoleChipsHtml(c, ci)}</span></th>`).join('');
  const body = rows.map((r, i) => `<tr style="border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
      <td style="padding:6px 10px;color:var(--dk-faint, #94a3b8);font-size:12px">${i + 1}</td>
      ${cols.map(c => { const v = r._cells[c.key]; return `<td style="padding:6px 10px;font-size:12.5px;${c.dataNumeric ? 'text-align:right;font-variant-numeric:tabular-nums' : ''}">${v === '' || v == null ? '<span style="color:var(--dk-dim, #cbd5e1)">—</span>' : esc(String(v))}</td>`; }).join('')}
    </tr>`).join('');
  return `<div class="card" style="margin-top:14px">
    <div class="card-header"><h2 style="font-size:14px">Pasted data <span style="font-size:12px;font-weight:400;color:var(--text-muted)">· ${rows.length} row${rows.length === 1 ? '' : 's'} · <span id="asm-paste-counts">${_asmPasteCountsHtml(cols)}</span></span></h2></div>
    <div style="padding:6px 16px 0;font-size:11.5px;color:var(--text-muted)">Set each column's role — <strong style="color:var(--dk-blue-fg, #2563eb)">Inputs</strong> are the factors you control, <strong style="color:var(--dk-green-fg, #16a34a)">Outputs</strong> the responses you measure, <strong style="color:var(--dk-muted, #64748b)">Meta</strong> the labels. Roles drive the Designer, scatter axes, and correlation heatmap.</div>
    <div class="table-wrap" style="max-height:520px;overflow:auto;padding-bottom:14px"><table style="width:100%;border-collapse:collapse"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>
  </div>`;
}

function _asmClearPaste(_confirmed) {
  if (!_confirmed) { confirmDataAction({ title: 'Clear pasted data', message: 'Remove the pasted table? This only clears the DOE Matrix scratch table — none of your lab data is affected.', confirmLabel: 'Clear', danger: true, onConfirm: () => _asmClearPaste(true) }); return; }
  _asmPaste = { headers: [], rows: [] };
  _asmPasteSave();
  renderDoeMatrix();
}

function _asmOpenPasteModal() {
  const cur = (_asmPaste.headers && _asmPaste.headers.length)
    ? [_asmPaste.headers.join('\t'), ...(_asmPaste.rows || []).map(r => r.join('\t'))].join('\n') : '';
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-paste.dialog.modal.c9e7e74745", { defaultValue: "Paste data table" }) : ('Paste data table')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-paste.dialog.modal.59c6c2e897", { defaultValue: "<div style=\"font-size:12.5px;color:var(--text-muted);margin-bottom:8px;line-height:1.5\">Paste rows from Excel, Sheets, or CSV. The <strong>first row becomes column headers</strong>.</div> <textarea id=\"asm-paste-ta\" spellcheck=\"false\" style=\"width:100%;min-height:240px;font-family:ui-monospace,Menlo,monospace;font-size:12.5px;padding:10px;border:1px solid var(--border);border-radius:10px;white-space:pre;overflow:auto\" placeholder=\"Temp&#9;Time&#9;Yield&#10;160&#9;30&#9;82&#10;180&#9;30&#9;88&#10;200&#9;45&#9;91\">{{p0}}</textarea>", p0: esc(cur) }) : (`
    <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:8px;line-height:1.5">Paste rows from Excel, Sheets, or CSV. The <strong>first row becomes column headers</strong>.</div>
    <textarea id="asm-paste-ta" spellcheck="false" style="width:100%;min-height:240px;font-family:ui-monospace,Menlo,monospace;font-size:12.5px;padding:10px;border:1px solid var(--border);border-radius:10px;white-space:pre;overflow:auto" placeholder="Temp&#9;Time&#9;Yield&#10;160&#9;30&#9;82&#10;180&#9;30&#9;88&#10;200&#9;45&#9;91">${esc(cur)}</textarea>
  `)), () => {
    const text = document.getElementById('asm-paste-ta')?.value || '';
    if (!text.trim()) { _asmPaste = { headers: [], rows: [] }; _asmPasteSave(); renderDoeMatrix(); return; }
    // Parsing, saving (JSON.stringify) and rendering a large table all run on
    // the main thread and can freeze for a noticeable beat on big pastes.
    // Run them behind a busy overlay so the spinner paints first. Letting the
    // modal close (return undefined) before the heavy work keeps the UI honest.
    const _run = () => {
      const parsed = (typeof _trParsePastedText === 'function') ? _trParsePastedText(text) : null;
      let matrix = parsed && parsed.rows ? parsed.rows.map(r => r.cells) : null;
      if (!matrix || !matrix.length) {
        // Fallback parse: split on newlines, autodetect tab vs comma.
        const lines = text.split(/\r?\n/).filter(l => l.trim() !== '');
        const delim = (lines[0].indexOf('\t') >= 0) ? '\t' : ',';
        matrix = lines.map(l => l.split(delim).map(c => c.trim()));
      }
      if (!matrix.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.assembler-paste.message.toast.fc9df80ba8", { defaultValue: "Could not read any rows from that text." }) : ('Could not read any rows from that text.'))); return; }
      const headerLikely = !(parsed && parsed.format) || parsed.format.headerLikely !== false;
      let headers, rows;
      if (headerLikely && matrix.length > 1) {
        headers = matrix[0].map((h, i) => String(h).trim() || ('Col ' + (i + 1)));
        rows = matrix.slice(1);
      } else {
        const n = matrix[0].length;
        headers = Array.from({ length: n }, (_, i) => 'Col ' + (i + 1));
        rows = matrix;
      }
      // Dedupe header keys (column keys must be unique).
      const seen = {};
      headers = headers.map(h => { let k = h; while (seen[k]) k += '·2'; seen[k] = 1; return k; });
      // Normalize each row to the header width.
      rows = rows.map(r => { const a = r.slice(0, headers.length); while (a.length < headers.length) a.push(''); return a; });
      _asmPaste = { headers, rows };
      _asmPasteSave();
      renderDoeMatrix();
    };
    if (typeof busyOverlay === 'function') busyOverlay('Loading table…', _run);
    else _run();
  });
}
