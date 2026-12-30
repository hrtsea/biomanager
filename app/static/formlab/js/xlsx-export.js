var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// XLSX EXPORT (Pro — export.xlsx)
// ------------------------------------------------------------
// Real .xlsx export for any data table. Lazy-loads SheetJS from the same CDN
// the app already uses for chart.js / quill / html2canvas, but ONLY on first
// use — so there's no startup cost and the app stays bundler-free. Mirrors
// exportTableCSV: reads the visible table via getTableData(), honoring the
// current filter, sort, and visible columns.
//
// Gating: Pro (hasFeature('export.xlsx')). Free users get the upsell. CSV stays
// free for everyone (exportTableCSV).
// ============================================================

var _xlsxLibPromise = null;
function _ensureXlsxLib() {
  if (typeof XLSX !== 'undefined') return Promise.resolve();
  if (_xlsxLibPromise) return _xlsxLibPromise;
  _xlsxLibPromise = new Promise(function (resolve, reject) {
    var s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
    s.integrity = 'sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw';
    s.crossOrigin = 'anonymous';
    s.onload = function () { resolve(); };
    s.onerror = function () { _xlsxLibPromise = null; reject(new Error('xlsx load failed')); };
    document.head.appendChild(s);
  });
  return _xlsxLibPromise;
}

// Excel limits sheet names to 31 chars and forbids \ / ? * [ ] :
function _xlsxSheetName(name) {
  return String(name || 'Sheet1').replace(/\.xlsx$/i, '').replace(/[\\\/?*\[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet1';
}

var _XLSX_CELL_MAX = 32767;   // Excel's limit: one cell over it failed the whole file
var _XLSX_TEXT_COL = /\b(id|uid|version|lot|cas|code|sku)\b/i;   // these look like numbers and aren't
// A plain number goes in as a number, so SUM works, with its decimals kept on show ("1.50", not 1.5). IDs, versions,
// leading zeros, units and anything past Excel's 15 digits stay text. Too-long text is cut; `st.cut` counts those.
function _xlsxCell(v, header, st) {
  var s = String(v == null ? '' : v);
  if (s.length > _XLSX_CELL_MAX) { if (st) st.cut++; return s.slice(0, _XLSX_CELL_MAX); }
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s) || s === '-0' || _XLSX_TEXT_COL.test(String(header || ''))) return s;
  if (s.replace(/[-.]/g, '').length > 15) return s;
  var dot = s.indexOf('.');
  var cell = { t: 'n', v: Number(s) };
  if (dot >= 0) cell.z = '0.' + '0'.repeat(s.length - dot - 1);
  return cell;
}

// The Excel menu item's lock, for an account without the feature.
function flXlsxLockHtml() {
  return (typeof hasFeature === 'function' && !hasFeature('export.xlsx')) ? ' <span class="fl-pro" aria-hidden="true"></span>' : '';
}

async function exportTableXLSX(tableId, filename) {
  var _d = (typeof getTableData === 'function') ? getTableData(tableId) : null;
  var _recs = (typeof _tableRecords === 'function') ? _tableRecords(_d) : [];
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', flMsg('ui.xlsxe.export_what', null, "an Excel file of a list"), { records: _recs, format: 'Excel' })) return;   // what members can take out (0114); EX1
  if (typeof hasFeature === 'function' && !hasFeature('export.xlsx')) {
    if (typeof proUpsell === 'function') proUpsell('export.xlsx');
    return;
  }
  var data = (typeof getTableData === 'function') ? getTableData(tableId) : null;
  if (!data || !data.headers || !data.headers.length) {
    if (typeof toast === 'function') toast(flMsg('ui.eclip.nothing_to_export', null, "Nothing to export."));
    return;
  }
  try {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.xlsx-export.message.toast.6113933e20", { defaultValue: "Preparing Excel file…" }) : ('Preparing Excel file…')));
    await _ensureXlsxLib();
  } catch (e) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.xlsx-export.message.toast.061ed858d0", { defaultValue: "Could not load the Excel exporter (offline?). Use CSV instead." }) : ('Could not load the Excel exporter (offline?). Use CSV instead.')));
    return;
  }
  try {
    var mark = typeof flRestrictedMarkText === 'function' ? flRestrictedMarkText(_recs) : '';
    var st = { cut: 0 };
    var rows = data.rows.map(function (r) { return r.map(function (v, c) { return _xlsxCell(v, data.headers[c], st); }); });
    var aoa = (mark ? [[mark], []] : []).concat([data.headers], rows);   // EX1: the mark heads the sheet
    var ws = XLSX.utils.aoa_to_sheet(aoa);
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, _xlsxSheetName(filename));
    var fname = String(filename || 'export');
    XLSX.writeFile(wb, fname.endsWith('.xlsx') ? fname : fname + '.xlsx');
    if (st.cut && typeof toast === 'function') toast(st.cut === 1 ? flMsg('ui.xlsxe.toast_cut_one', { p0: st.cut }, "{{p0}} long cell cut at Excel's 32,767-character limit.") : flMsg('ui.xlsxe.toast_cut_many', { p0: st.cut }, "{{p0}} long cells cut at Excel's 32,767-character limit."));
  } catch (e) {
    console.warn('[xlsx] export failed', e);
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.xlsx-export.message.toast.f5bb00e198", { defaultValue: "Excel export failed — use CSV instead." }) : ('Excel export failed — use CSV instead.')));
  }
}

if (typeof window !== 'undefined') {
  window.exportTableXLSX = exportTableXLSX;
  window.flXlsxLockHtml = flXlsxLockHtml;
}
