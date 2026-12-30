var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// GHS LABEL — a printable hazard label for a formula (GL1, Jun 19 Nov: "build ... GHS label")
// ============================================================
// Pre-filled from the formula's ingredients (the same roll-up as the Safety tab: every pictogram, the most severe
// signal word, the H and P statements, and which ingredients bring them), then edited before printing: a lab decides
// what applies at the mixture's concentrations. It is NOT a regulatory mixture classification, so the editor says so
// and the print carries "Classification from ingredient data; verify before use" unless it is unticked.
// The edits are kept per formula on this device (localStorage), never on the formula: changing an approved formula
// drops its approval, and a label draft must not. The supplier block is remembered once per device.
// Print: a label export (js/viewer-gate.js EXPORT.label), allowed at every export level; walls still refuse.

const FL_GHS_SIZES = { '4x6': { w: '4in', h: '6in', label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.ghs-label.ui.object.36fb57b970", { defaultValue: "4 × 6 in" }) : ('4 × 6 in')) }, '4x4': { w: '4in', h: '4in', label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.ghs-label.ui.object.37d9ae248b", { defaultValue: "4 × 4 in" }) : ('4 × 4 in')) }, a6: { w: '105mm', h: '148mm', label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.ghs-label.ui.object.f985650981", { defaultValue: "A6 (105 × 148 mm)" }) : ('A6 (105 × 148 mm)')) } };
const _GHS_SUPPLIER_KEY = 'formlab_ghs_supplier';
const _ghsDraftKey = fid => 'formlab_ghs_label:' + fid;
function _ghsLs(k, v) {
  try { if (v === undefined) return JSON.parse(localStorage.getItem(k) || 'null'); localStorage.setItem(k, JSON.stringify(v)); } catch (_) {}
  return null;
}

// The roll-up: leaf ingredients (sub-formulas flattened) by weight, each one's GHS data merged.
function flGhsRollup(f) {
  const flat = (typeof _flattenComposition === 'function') ? _flattenComposition(f)
    : { rows: (f.composition || []).filter(c => c.ingredientId).map(c => ({ ingredientId: c.ingredientId, _weight: 0 })) };
  const byIng = new Map();
  (flat.rows || []).forEach(r => { if (r.ingredientId) byIng.set(r.ingredientId, (byIng.get(r.ingredientId) || 0) + (r._weight || 0)); });
  const list = [...byIng.entries()].map(([id, w]) => ({ ing: (db.ingredients || []).find(i => i.id === id), w })).filter(x => x.ing).sort((a, b) => b.w - a.w);
  const rank = s => s === 'Danger' ? 2 : s === 'Warning' ? 1 : 0;
  const pict = [], h = new Map(), p = new Map(), hazardous = [], missing = [];
  let signal = '';
  const desc = (c, own) => (typeof ghsDescribe === 'function' ? ghsDescribe(c, own) || '' : ((own || {})[c] || ''));
  list.forEach(({ ing, w }) => {
    const s = ing.safety || {};
    const any = (s.pictograms || []).length || (s.hazardStatements || []).length || s.signalWord;
    if (!any) { missing.push(ing.name || ing.uid); return; }
    const sw = (typeof ghsSignalWordOf === 'function' ? ghsSignalWordOf(s) : s.signalWord);
    if (rank(sw) > rank(signal)) signal = sw;
    (s.pictograms || []).forEach(k => { if (!pict.includes(k)) pict.push(k); });
    (s.hazardStatements || []).forEach(c => { if (!h.has(c) || !h.get(c)) h.set(c, desc(c, s.hazardDescriptions)); });
    (s.precautionaryStatements || []).forEach(c => { if (!p.has(c) || !p.get(c)) p.set(c, desc(c, s.precautionaryDescriptions)); });
    if ((s.hazardStatements || []).length) hazardous.push({ name: ing.name || ing.uid, pct: w > 0 ? +(w * 100).toFixed(1) : null });
  });
  const sort = m => [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).map(([code, d]) => ({ code, desc: d }));
  return { pictograms: pict, signal, h: sort(h), p: sort(p), hazardous, missing };
}

function flGhsLabel(fid) {
  const f = (db.formulations || []).find(x => x.id === fid);
  if (!f || typeof showModal !== 'function') return;
  const r = flGhsRollup(f);
  const saved = _ghsLs(_ghsDraftKey(fid)) || {};
  const on = (list, code) => !Array.isArray(list) || list.includes(code);   // nothing saved yet: everything ticked
  const G = (typeof GHS_PICTOGRAMS !== 'undefined') ? GHS_PICTOGRAMS : {};
  const sup = _ghsLs(_GHS_SUPPLIER_KEY) || '';
  const idents = saved.idents != null ? saved.idents
    : r.hazardous.slice(0, 4).map(x => x.name + (x.pct != null ? ` (${x.pct}%)` : '')).join(', ');
  const box = (cls, code, text, checked) => `<label class="fl-ghs-opt"><input type="checkbox" class="${cls}" value="${esc(code)}"${checked ? ' checked' : ''}> <b>${esc(code)}</b> ${esc(text || '')}</label>`;
  const sizeOpts = Object.entries(FL_GHS_SIZES).map(([k, s]) => `<option value="${k}"${(saved.size || '4x6') === k ? ' selected' : ''}>${esc(s.label)}</option>`).join('');
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.ghs-label.dialog.modal.2423c5a762", { defaultValue: "GHS label — {{p0}}", p0: f.name || f.uid }) : ('GHS label — ' + (f.name || f.uid))), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.ghs-label.dialog.modal.2d2842ba2d", { defaultValue: "<p class=\"fl-ghs-warn\">Pre-filled from the ingredients' safety data. This is not a mixture classification: untick what does not apply at this formula's concentrations before you print.{{p0}}</p> <div class=\"form-grid\"> <div class=\"form-group span-2\"><label for=\"ghs-name\">Product name</label><input id=\"ghs-name\" type=\"text\" maxlength=\"120\" value=\"{{p1}}\"></div> <div class=\"form-group\"><label for=\"ghs-signal\">Signal word</label><select id=\"ghs-signal\">{{p2}}</select></div> <div class=\"form-group\"><label for=\"ghs-size\">Label size</label><select id=\"ghs-size\">{{p3}}</select></div> <div class=\"form-group span-2\"><label>Pictograms</label><div class=\"fl-ghs-picts\">{{p4}}</div></div> <div class=\"form-group span-2\"><label>Hazard statements</label><div class=\"fl-ghs-list\">{{p5}}</div></div> <div class=\"form-group span-2\"><label>Precautionary statements</label><div class=\"fl-ghs-list\">{{p6}}</div></div> <div class=\"form-group span-2\"><label for=\"ghs-idents\">Contains <span class=\"fl-talk-muted\">(hazardous ingredients named on the label)</span></label><input id=\"ghs-idents\" type=\"text\" maxlength=\"300\" value=\"{{p7}}\"></div> <div class=\"form-group\"><label for=\"ghs-net\">Net contents</label><input id=\"ghs-net\" type=\"text\" maxlength=\"40\" placeholder=\"e.g. 1 L\" value=\"{{p8}}\"></div> <div class=\"form-group\"><label for=\"ghs-lot\">Lot / batch</label><input id=\"ghs-lot\" type=\"text\" maxlength=\"40\" placeholder=\"e.g. BATCH-0055\" value=\"{{p9}}\"></div> <div class=\"form-group span-2\"><label for=\"ghs-supplier\">Supplier <span class=\"fl-talk-muted\">(name, address, phone; remembered on this device)</span></label><textarea id=\"ghs-supplier\" rows=\"3\" maxlength=\"400\">{{p10}}</textarea></div> <label class=\"fl-ghs-opt span-2\"><input type=\"checkbox\" id=\"ghs-draft\"{{p11}}> Print \"Classification from ingredient data; verify before use\"</label> </div>", p0: r.missing.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.ghs-label.dialog.modal.9bea7625f7", { defaultValue: "No safety data on {{p0}}{{p1}}.", p0: esc(r.missing.slice(0, 3).join(', ')), p1: r.missing.length > 3 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.ghs-label.dialog.modal.87f5346d3e", { defaultValue: "and {{p0}} more", p0: r.missing.length - 3 }) : (` and ${r.missing.length - 3} more`)) : '' }) : (` No safety data on ${esc(r.missing.slice(0, 3).join(', '))}${r.missing.length > 3 ? ` and ${r.missing.length - 3} more` : ''}.`)) : '', p1: esc(saved.name != null ? saved.name : (f.name || '')), p2: ['Danger', 'Warning', ''].map(s => `<option value="${s}"${(saved.signal != null ? saved.signal : r.signal) === s ? ' selected' : ''}>${s || flMsg('ui.common.none', null, "None")}</option>`).join(''), p3: sizeOpts, p4: r.pictograms.length ? r.pictograms.map(k => `<label class="fl-ghs-pict">${typeof ghsPictogramSvg === 'function' ? ghsPictogramSvg(k, 40) : ''}<span>${esc((G[k] || {}).name || k)}</span><input type="checkbox" class="ghs-pict" value="${esc(k)}"${on(saved.pictograms, k) ? ' checked' : ''}></label>`).join('') : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.ghs-label.dialog.modal.5678cba122", { defaultValue: "<span class=\"fl-ghs-none\">None from the ingredients</span>" }) : ('<span class="fl-ghs-none">None from the ingredients</span>')), p5: r.h.length ? r.h.map(x => box('ghs-h', x.code, x.desc, on(saved.h, x.code))).join('') : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.ghs-label.dialog.modal.e45639549f", { defaultValue: "<span class=\"fl-ghs-none\">None</span>" }) : ('<span class="fl-ghs-none">None</span>')), p6: r.p.length ? r.p.map(x => box('ghs-p', x.code, x.desc, on(saved.p, x.code))).join('') : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.ghs-label.dialog.modal.e45639549f", { defaultValue: "<span class=\"fl-ghs-none\">None</span>" }) : ('<span class="fl-ghs-none">None</span>')), p7: esc(idents), p8: esc(saved.net || ''), p9: esc(saved.lot || ''), p10: esc(sup), p11: saved.draft === false ? '' : ' checked' }) : (`
    <p class="fl-ghs-warn">Pre-filled from the ingredients' safety data. This is not a mixture classification: untick what does not apply at this formula's concentrations before you print.${r.missing.length ? ` No safety data on ${esc(r.missing.slice(0, 3).join(', '))}${r.missing.length > 3 ? ` and ${r.missing.length - 3} more` : ''}.` : ''}</p>
    <div class="form-grid">
      <div class="form-group span-2"><label for="ghs-name">Product name</label><input id="ghs-name" type="text" maxlength="120" value="${esc(saved.name != null ? saved.name : (f.name || ''))}"></div>
      <div class="form-group"><label for="ghs-signal">Signal word</label><select id="ghs-signal">${['Danger', 'Warning', ''].map(s => `<option value="${s}"${(saved.signal != null ? saved.signal : r.signal) === s ? ' selected' : ''}>${s || flMsg('ui.common.none', null, "None")}</option>`).join('')}</select></div>
      <div class="form-group"><label for="ghs-size">Label size</label><select id="ghs-size">${sizeOpts}</select></div>
      <div class="form-group span-2"><label>Pictograms</label><div class="fl-ghs-picts">${r.pictograms.length ? r.pictograms.map(k => `<label class="fl-ghs-pict">${typeof ghsPictogramSvg === 'function' ? ghsPictogramSvg(k, 40) : ''}<span>${esc((G[k] || {}).name || k)}</span><input type="checkbox" class="ghs-pict" value="${esc(k)}"${on(saved.pictograms, k) ? ' checked' : ''}></label>`).join('') : '<span class="fl-ghs-none">None from the ingredients</span>'}</div></div>
      <div class="form-group span-2"><label>Hazard statements</label><div class="fl-ghs-list">${r.h.length ? r.h.map(x => box('ghs-h', x.code, x.desc, on(saved.h, x.code))).join('') : '<span class="fl-ghs-none">None</span>'}</div></div>
      <div class="form-group span-2"><label>Precautionary statements</label><div class="fl-ghs-list">${r.p.length ? r.p.map(x => box('ghs-p', x.code, x.desc, on(saved.p, x.code))).join('') : '<span class="fl-ghs-none">None</span>'}</div></div>
      <div class="form-group span-2"><label for="ghs-idents">Contains <span class="fl-talk-muted">(hazardous ingredients named on the label)</span></label><input id="ghs-idents" type="text" maxlength="300" value="${esc(idents)}"></div>
      <div class="form-group"><label for="ghs-net">Net contents</label><input id="ghs-net" type="text" maxlength="40" placeholder="e.g. 1 L" value="${esc(saved.net || '')}"></div>
      <div class="form-group"><label for="ghs-lot">Lot / batch</label><input id="ghs-lot" type="text" maxlength="40" placeholder="e.g. BATCH-0055" value="${esc(saved.lot || '')}"></div>
      <div class="form-group span-2"><label for="ghs-supplier">Supplier <span class="fl-talk-muted">(name, address, phone; remembered on this device)</span></label><textarea id="ghs-supplier" rows="3" maxlength="400">${esc(sup)}</textarea></div>
      <label class="fl-ghs-opt span-2"><input type="checkbox" id="ghs-draft"${saved.draft === false ? '' : ' checked'}> Print "Classification from ingredient data; verify before use"</label>
    </div>`)),
  () => { flGhsLabelPrint(fid); return false; }, true, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.ghs-label.dialog.modal.f4e60d7229", { defaultValue: "Print label" }) : ('Print label')));
}

// Read the editor, remember it, print one label.
function _ghsRead() {
  const v = id => ((document.getElementById(id) || {}).value || '').trim();
  const ticks = cls => [...document.querySelectorAll('#modal-backdrop .' + cls)].filter(x => x.checked).map(x => x.value);
  return { name: v('ghs-name'), signal: v('ghs-signal'), size: v('ghs-size') || '4x6', pictograms: ticks('ghs-pict'), h: ticks('ghs-h'), p: ticks('ghs-p'),
           idents: v('ghs-idents'), net: v('ghs-net'), lot: v('ghs-lot'), supplier: v('ghs-supplier'), draft: !!(document.getElementById('ghs-draft') || {}).checked };
}
function flGhsLabelHtml(f, d, r) {
  const desc = (list, codes) => (list || []).filter(x => codes.includes(x.code));
  const G = (typeof GHS_PICTOGRAMS !== 'undefined') ? GHS_PICTOGRAMS : {};
  return `<div class="ghs-label">
    <div class="ghs-name">${esc(d.name || f.name || '')}</div>
    ${d.idents ? `<div class="ghs-idents">${flMsg('ui.ghs.print_contains', { p0: esc(d.idents) }, "Contains: {{p0}}")}</div>` : ''}
    ${d.pictograms.length ? `<div class="ghs-picts">${d.pictograms.map(k => typeof ghsPictogramSvg === 'function' ? `<span title="${esc((G[k] || {}).name || k)}">${ghsPictogramSvg(k, 64)}</span>` : '').join('')}</div>` : ''}
    ${d.signal ? `<div class="ghs-signal">${esc(d.signal.toUpperCase())}</div>` : ''}
    ${d.h.length ? `<div class="ghs-sec">${desc(r.h, d.h).map(x => `<div><b>${esc(x.code)}</b> ${esc(x.desc)}</div>`).join('')}</div>` : ''}
    ${d.p.length ? `<div class="ghs-sec ghs-p">${desc(r.p, d.p).map(x => `<div><b>${esc(x.code)}</b> ${esc(x.desc)}</div>`).join('')}</div>` : ''}
    <div class="ghs-foot">${d.net ? `<div>${flMsg('ui.ghs.print_net', { p0: esc(d.net) }, "Net contents: {{p0}}")}</div>` : ''}${d.lot ? `<div>${flMsg('ui.ghs.print_lot', { p0: esc(d.lot) }, "Lot: {{p0}}")}</div>` : ''}${d.supplier ? `<div class="ghs-sup">${esc(d.supplier)}</div>` : ''}</div>
    ${d.draft ? `<div class="ghs-draft">${flMsg('ui.ghs.draft_footer', null, "Classification from ingredient data; verify before use.")}</div>` : ''}
  </div>`;
}
function flGhsLabelPrint(fid) {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('label', flMsg('ui.ghs.export_what', null, "a GHS label"))) return;   // what members can take out (0114)
  const f = (db.formulations || []).find(x => x.id === fid);
  if (!f) return;
  const d = _ghsRead();
  _ghsLs(_ghsDraftKey(fid), { name: d.name, signal: d.signal, size: d.size, pictograms: d.pictograms, h: d.h, p: d.p, idents: d.idents, net: d.net, lot: d.lot, draft: d.draft });
  _ghsLs(_GHS_SUPPLIER_KEY, d.supplier);
  const sz = FL_GHS_SIZES[d.size] || FL_GHS_SIZES['4x6'];
  const win = typeof flOpenPrintWindow === 'function' ? flOpenPrintWindow('width=620,height=820') : null;
  if (!win) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.ghs-label.message.toast.c653dabca0", { defaultValue: "Couldn’t open the print view. Try again." }) : ('Couldn’t open the print view. Try again.'))); return; }
  const css = `@page{size:${sz.w} ${sz.h};margin:0}body{margin:0;font:11px/1.3 Helvetica,Arial,sans-serif;color:#000}
    .ghs-label{box-sizing:border-box;width:${sz.w};min-height:${sz.h};padding:0.18in;border:2px solid #000;display:flex;flex-direction:column;gap:6px}
    .ghs-name{font-size:17px;font-weight:800}.ghs-idents{font-size:10px}
    .ghs-picts{display:flex;flex-wrap:wrap;gap:6px}.ghs-signal{font-size:18px;font-weight:900;letter-spacing:.04em}
    .ghs-sec{font-size:10px}.ghs-sec div{margin-bottom:1px}.ghs-p{font-size:9.5px}
    .ghs-foot{margin-top:auto;font-size:9.5px;border-top:1px solid #000;padding-top:4px}.ghs-sup{white-space:pre-line;margin-top:2px}
    .ghs-draft{font-size:8.5px;font-style:italic}`;
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc((d.name || f.name || flMsg('ui.ghs.title', null, "GHS label")))}</title><style>${css}</style></head><body>
    ${flGhsLabelHtml(f, d, flGhsRollup(f))}
    <script>window.onload=()=>setTimeout(()=>window.print(),250)<\/script></body></html>`);
  win.document.close();
  if (typeof flPreparePrintWindow === 'function') flPreparePrintWindow(win);
  if (typeof closeModal === 'function') closeModal();
}
