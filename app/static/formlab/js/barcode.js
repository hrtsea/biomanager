var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// BARCODES — label printing + scan-to-find (Tier 1)
// ------------------------------------------------------------
// Every record already carries a unique, stable UID (SAMP-001,
// ING-001, …) whose prefix encodes the entity type — so the UID
// IS the barcode payload; no schema change. We render Code128
// (1D — read by any keyboard-wedge scanner) via the vendored,
// battle-tested JsBarcode (local, no CDN → stays offline-capable).
//
// Two pieces:
//   1. Label printing — one record or a sheet of selected records,
//      each label = barcode + human-readable UID + name + a sub line.
//   2. Scan-to-find — a focused input that a wedge scanner types a
//      UID + Enter into (or you type manually); resolves the UID to
//      its record and navigates there.
//
// Camera-based scanning + QR deep links are deliberately Tier 2.
// ============================================================

// Entity → { collection, detail route } used to resolve a scanned UID
// and to look records up for label printing.
const _BC_ENTITY = {
  sample:            { coll: 'samples',            route: 'sample-detail' },
  ingredient:        { coll: 'ingredients',        route: 'ingredient-detail' },
  formulation:       { coll: 'formulations',       route: 'formulation-detail' },
  batch:             { coll: 'batches',            route: 'batch-detail' },
  testResult:        { coll: 'testResults',        route: 'test-detail' },
  project:           { coll: 'projects',           route: 'project-detail' },
  template:          { coll: 'templates',          route: 'template-detail' },
  procedureTemplate: { coll: 'procedureTemplates', route: 'procedure-template-detail' },
  parameter:         { coll: 'parameters',         route: 'parameter-detail' },
  equipment:         { coll: 'equipment',          route: 'equipment-detail' },
};

// Render Code128 for `text` as a standalone SVG string for embedding into a
// print window (the print window has no JS, so we serialize here). A small
// margin preserves the quiet zone scanners need. Returns '' on failure.
function barcodeSvgString(text, opts) {
  opts = opts || {};
  if (typeof JsBarcode !== 'function') return '';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  try {
    JsBarcode(svg, String(text || ''), {
      format: 'CODE128', displayValue: false,
      height: opts.height || 36, width: opts.barWidth || 1.5,
      margin: opts.margin != null ? opts.margin : 8,
      background: '#ffffff', lineColor: '#000000',
    });
  } catch (e) { return ''; }
  return svg.outerHTML;
}

// Render a QR code for `text` as a scalable SVG string (viewBox-based, so CSS
// sizes it). Uses the vendored qrcode-generator. Returns '' on failure.
function qrSvgString(text, opts) {
  opts = opts || {};
  if (typeof qrcode !== 'function') return '';
  try {
    const qr = qrcode(0, opts.ecl || 'M');   // type 0 = auto-size
    qr.addData(String(text || ''));
    qr.make();
    return qr.createSvgTag({ cellSize: opts.cellSize || 2, margin: opts.margin != null ? opts.margin : 2, scalable: true });
  } catch (e) { return ''; }
}

// Deep-link URL encoded in QR labels — opens the record in this deployment
// when scanned with a phone's native camera app. Built from the current origin
// at print time, so labels printed from production point at production.
function _bcDeepLink(uid) {
  const base = location.origin + location.pathname;
  return base + '#scan/' + encodeURIComponent(uid);
}

// ── Share a record by link (Pro collaboration) ──────────────────────────────
// A Pro user emails a colleague (a fellow workspace member) a permalink to any
// record so they jump straight to it. Reuses the QR deep-link resolver
// (#scan/<id>) — _bcConsumePendingScan + _bcTryCrossWorkspace already resolve the
// record after sign-in, switching workspaces if the recipient's active one
// differs. The link carries the immutable, globally-unique `id` (not the per-
// workspace uid), so it resolves unambiguously. Gated on Pro + cloud (a link is
// only useful to someone who shares the workspace).
const _FL_SHARE_TYPE_LABEL = { formulation: flMsg('ui.rv.noun_formula', null, "formula"), testResult: flMsg('ui.rv.noun_test_report', null, "test report"), procedureTemplate: flMsg('ui.bar.share_type_procedure', null, "procedure template") };
function _flShareTypeLabel(t) { return _FL_SHARE_TYPE_LABEL[t] || t; }

// LK1-1 (Jun, 17 Oct: "Copy link" on a record, Pro and Team): one click copies the record's link; the dialog
// confirms it and still offers Email. The link is the QR labels' #scan/<id>: the id is unique across all
// workspaces, so it finds the record in whichever of yours holds it, with the server's walls applied. A record
// that's missing or behind a wall answers the same way: "Not found, or you don't have access to it."
// Pro-gated button for a detail header. Returns '' for Free / local-only
// (single-device, nothing a colleague could open).
function flShareBtnHtml(entityType, id, small) {
  if (!_BC_ENTITY[entityType] || !id) return '';
  if (typeof hasFeature === 'function' && !hasFeature('cloud.sync')) return '';
  if (typeof isLocalMode === 'function' && isLocalMode()) return '';
  return '<button class="btn btn-secondary' + (small ? ' btn-sm' : '') + '" data-of="always" onclick="flShareRecord(\'' + entityType + '\',\'' + escJsAttr(id) + '\')" '
    + 'title="' + flMsg('ui.bar.share_copy_title', null, "Copy a link to this record. It opens for anyone in this workspace who can see it") + '"><span class="fl-ar fl-ar-ne" aria-hidden="true"></span> ' + flMsg('ui.bar.share_copy_link', null, "Copy link") + '</button>';
}

function _flRecordName(entityType, id) {
  const ent = _BC_ENTITY[entityType]; if (!ent) return '';
  const rec = (db[ent.coll] || []).find(x => x.id === id);
  return rec ? (rec.name || rec.uid || '') : '';
}

// Open the share dialog: the permalink with Copy + Email actions.
function flShareRecord(entityType, id) {
  if (!_BC_ENTITY[entityType]) return;
  const url = _bcDeepLink(id);
  const name = _flRecordName(entityType, id) || flMsg('ui.find.one_record', null, "record");
  const label = _flShareTypeLabel(entityType);
  const pro = (typeof window !== 'undefined') ? window.__pro : null;
  const me = (pro && pro.getCurrentUser) ? pro.getCurrentUser() : null;
  const sender = (me && (me.displayName || me.email)) || flMsg('ui.bar.share_sender', null, "A colleague");
  const subject = flMsg('ui.bar.share_subject', { p0: sender, p1: label, p2: name }, "{{p0}} shared a {{p1}} in TTLab: {{p2}}");
  const mailBody = flMsg('ui.bar.share_mail_body', { p0: label, p1: name, p2: url }, "Open this {{p0}} in TTLab:\n{{p1}}\n\n{{p2}}\n\n(You’ll need access to the shared workspace.)");
  const mailto = 'mailto:?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(mailBody);
  // Copied at once (LK1-1); the dialog says so, and still offers Email and a manual copy if the browser refused.
  let copied = false;
  try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(url).then(() => { const n = document.getElementById('fl-share-copied'); if (n) n.hidden = false; }, () => {}); copied = true; } } catch (_) {}
  const html =
    '<div id="fl-share-copied" class="fl-share-copied"' + (copied ? '' : ' hidden') + '>✓ ' + flMsg('ui.bar.link_copied', null, "Link copied") + '</div>'
    + '<div style="font-size:13px;color:var(--text);line-height:1.6">' + flMsg('ui.bar.share_opens', { p0: esc(name) }, "It opens <strong>{{p0}}</strong> for anyone in this workspace who can see it. Anyone else is told only that it wasn’t found or they don’t have access.") + '</div>'
    + '<div style="display:flex;gap:8px;margin-top:14px">'
    +   '<input id="fl-share-url" readonly value="' + esc(url) + '" onclick="this.select()" style="flex:1;padding:8px 10px;border:1px solid var(--border);border-radius:10px;font-size:12.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace" />'
    +   '<button class="btn btn-secondary" onclick="flShareCopy(this)">' + flMsg('ui.common.copy', null, "Copy") + '</button>'
    + '</div>'
    + '<div style="margin-top:14px"><a class="btn btn-secondary" href="' + mailto + '" style="text-decoration:none">' + flMsg('ui.bar.email_link', null, "✉ Email link") + '</a></div>'
    + '<div style="margin-top:12px;font-size:11.5px;color:var(--text-muted)">' + flMsg('ui.bar.share_recipients', null, "Recipients must be members of this workspace (and, for a restricted project, on its staff) to open it.") + '</div>';
  if (typeof showModal === 'function') showModal(flMsg('ui.bar.share_modal_title', { p0: label }, "Link to this {{p0}}"), html, null, false, null, flMsg('ui.common.done', null, "Done"));
  else { try { navigator.clipboard.writeText(url); if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.barcode.message.toast.2e484ee73c", { defaultValue: "Link copied" }) : ('Link copied'))); } catch (_) {} }
}

function flShareCopy(btn) {
  const inp = document.getElementById('fl-share-url'); if (!inp) return;
  const done = () => { if (btn) { const t = btn.textContent; btn.textContent = '✓ ' + flMsg('ui.common.copied', null, "Copied"); setTimeout(() => { btn.textContent = t; }, 1500); } };
  try { navigator.clipboard.writeText(inp.value).then(done, () => { inp.select(); try { document.execCommand('copy'); } catch (_) {} done(); }); }
  catch (_) { inp.select(); try { document.execCommand('copy'); } catch (__) {} done(); }
}

// Resolve scanned text → record. Accepts either a deep-link URL (extracts the
// #scan/<uid> part) or a bare UID (Code128 payload). Case-insensitive.
function _bcScanToken(text) {
  let t = String(text || '').trim();
  const m = t.match(/#scan\/([^?&#\s]+)/);
  if (m) { try { t = decodeURIComponent(m[1]); } catch (_) { t = m[1]; } }
  return t;
}
function _bcResolveScanText(text) { return _bcResolveUid(_bcScanToken(text)); }

// Local scan miss (Pro): the scanned id may live in ANOTHER of the user's
// workspaces. Ask the cloud — RLS-scoped to the user's memberships, so it can only
// ever find their own — and if it's elsewhere, offer to switch + open. `token` is
// the bare scanned payload (the record id for modern labels). `onMiss` runs when
// there's no cross-workspace hit (or not Pro); `onSwitching` runs just before the
// switch prompt (e.g. to close the scan modal).
async function _bcTryCrossWorkspace(token, onMiss, onSwitching) {
  try {
    const pro = (typeof window !== 'undefined') ? window.__pro : null;
    const cur = (pro && pro.getCurrentUser) ? pro.getCurrentUser() : null;
    if (pro && typeof pro.findRecordWorkspace === 'function' && cur && cur.workspaceId) {
      const found = await pro.findRecordWorkspace(token);
      if (found && found.workspaceId && found.workspaceId !== cur.workspaceId) {
        const ent = _BC_ENTITY[found.entityType];
        if (ent && ent.route) {
          if (typeof onSwitching === 'function') { try { onSwitching(); } catch (_) {} }
          const go = () => {
            try { sessionStorage.setItem('formlab_pending_scan', JSON.stringify({ route: ent.route, id: token })); } catch (_) {}
            if (typeof proSwitchWorkspace === 'function') proSwitchWorkspace(found.workspaceId);
          };
          if (typeof confirmDataAction === 'function') {
            confirmDataAction({ title: flMsg('ui.bar.other_ws_title', null, "Found in another workspace"),
              message: flMsg('ui.bar.other_ws_msg', { p0: esc(found.workspaceName) }, "This item is in “{{p0}}”. Switch to that workspace to open it?"),
              confirmLabel: flMsg('ui.bar.switch_open', null, "Switch & open"), onConfirm: go });
          } else { go(); }
          return true;
        }
      }
    }
  } catch (_) {}
  if (typeof onMiss === 'function') { try { onMiss(); } catch (_) {} }
  return false;
}

// A descriptive second line for a label, per entity type.
//
// A label is printed ONCE and then lives on a container for months, so this line
// carries only immutable or slow-changing facts. Anything that moves after
// printing makes the sticker lie, which is worse than omitting it: a lot's
// REMAINING quantity used to print here and was wrong the first time anyone drew
// from the lot, and an instrument's current bench goes stale the day it is moved.
// Those live in the app; the label gets what was true at manufacture/receipt.
function _bcLabelSub(rec, entityType) {
  const D = (v) => (v && typeof flLocalDay === 'function' ? flLocalDay(v) : String(v || '').slice(0, 10));   // stored time -> its local day; a plain date stays
  try {
    if (entityType === 'sample') {
      const f = (db.formulations || []).find(x => x.id === rec.formulationId);
      const b = (db.batches || []).find(x => x.id === rec.batchId);
      // Best-by is the whole point of a label on a vial. _sampleBestBy already
      // resolves it through the parent batch's formula when the sample came from
      // one, so reuse it rather than recomputing the precedence here.
      const bestBy = (typeof _sampleBestBy === 'function') ? _sampleBestBy(rec, b, f) : null;
      return [f ? f.name : '', rec.preparedDate || '', bestBy ? flMsg('ui.bar.best_by', { p0: D(bestBy) }, "best by {{p0}}") : '']
        .filter(Boolean).join(' · ');
    }
    if (entityType === 'ingredient') {
      return [rec.supplier || '', rec.grade || '', rec.cas ? 'CAS ' + rec.cas : ''].filter(Boolean).join(' · ');
    }
    if (entityType === 'batch') {
      const f = (db.formulations || []).find(x => x.id === rec.formulationId);
      const bestBy = (typeof batchBestByISO === 'function') ? batchBestByISO(rec, f) : null;
      return [f ? f.name : '', rec.preparedDate || '', bestBy ? flMsg('ui.bar.best_by', { p0: D(bestBy) }, "best by {{p0}}") : '']
        .filter(Boolean).join(' · ');
    }
    if (entityType === 'equipment') {
      // Asset tag leads: it is the lab's own permanent number for the unit and the
      // thing someone reads back off the tag. Location is deliberately NOT here.
      // The Serial field's own placeholder is "SN-00482", so people type the prefix
      // in. Only add ours when theirs isn't already there, or the label reads "SN SN-…".
      const sn = String(rec.serial || '').trim();
      return [rec.assetTag || '', rec.model || '', sn ? (/^sn[\s-]/i.test(sn) ? sn : 'SN ' + sn) : '']
        .filter(Boolean).join(' · ');
    }
    if (entityType === 'lot') {
      const recd = (rec.qtyReceived != null)
        ? [+(parseFloat(rec.qtyReceived) || 0).toFixed(3), rec.unit || '', flMsg('ui.bar.lot_recd', null, "recd")].filter(Boolean).join(' ')
        : '';
      // Assay is fixed for the received material and drives the weigh-out gross-up,
      // so it belongs on the container next to the lot number.
      const assay = (rec.purity != null && isFinite(parseFloat(rec.purity)))
        ? flMsg('ui.bar.lot_assay', { p0: +parseFloat(rec.purity) }, "{{p0}}% assay") : '';
      return [recd, assay, rec.supplier || '', rec.expiryDate ? flMsg('ui.bar.lot_exp', { p0: D(rec.expiryDate) }, "exp {{p0}}") : '']
        .filter(Boolean).join(' · ');
    }
  } catch (_) {}
  return '';
}

// One label block. style: 'code128' (1D, wedge scanners — default) | 'qr'
// (phone camera + deep link) | 'both'.
function _barcodeLabelHtml(rec, entityType, style) {
  style = style || 'code128';
  const isLot = entityType === 'lot';
  const uid = isLot ? (rec.lotNumber || rec.uid || rec.id || '') : (rec.uid || rec.id || '');   // human caption
  // PAYLOAD = the immutable, globally-unique record id, NOT the human uid. uids
  // are minted client-side (max+1) so two members/devices can mint the same one;
  // the id never collides, so the same physical label always resolves to the same
  // record on any synced device, and a uid renumber can't break a printed label.
  const scanId = rec.id || rec.uid || '';
  const name = isLot
    ? esc(((db.ingredients || []).find(i => i.id === rec.ingredientId) || {}).name || '')
    : esc(rec.name || rec.reportName || rec.description || '');
  const sub = esc(_bcLabelSub(rec, entityType));
  const bars = () => barcodeSvgString(scanId, { height: style === 'both' ? 28 : 34 }) || '<span style="color:var(--dk-red-fg, #b91c1c);font-size:10px">' + flMsg('ui.bar.barcode_unavailable', null, "barcode unavailable") + '</span>';
  const qr   = () => qrSvgString(_bcDeepLink(scanId)) || '<span style="color:var(--dk-red-fg, #b91c1c);font-size:10px">' + flMsg('ui.bar.qr_unavailable', null, "qr unavailable") + '</span>';
  let code;
  if (style === 'qr')        code = `<div class="bc-qr">${qr()}</div>`;
  else if (style === 'both') code = `<div class="bc-bars">${bars()}</div><div class="bc-qr bc-qr-sm">${qr()}</div>`;
  else                       code = `<div class="bc-bars">${bars()}</div>`;
  // Class-aware cover thumbnail for ingredients only — lets a chemist
  // spot a peptide / pigment / etc. on the rack without scanning. The
  // label is printed in a NEW WINDOW with no CSS-var context, so we
  // pass `static:true` so the cover uses literal hex colors instead of
  // var(--border) etc., and strips the onclick handler (print sheets
  // can't navigate).
  const cover = (entityType === 'ingredient' && typeof ingredientCoverHtml === 'function')
    ? `<div class="bc-cover">${ingredientCoverHtml(rec, 48, { static: true })}</div>` : '';
  // GHS hazard pictograms, ingredients only — a chemical container label without a
  // hazard mark is the one thing a chemist notices is missing. safety.js draws
  // these as self-contained inline SVG with literal hex colors (no CSS vars, no
  // external artwork), so they serialize into the print window exactly the way the
  // barcode does. Capped at four so a heavily-classified material can't push the
  // code off a small label; the full set stays on the ingredient's Safety tab.
  const ghs = (function () {
    if (entityType !== 'ingredient' || typeof ghsPictogramSvg !== 'function') return '';
    const keys = ((rec.safety && rec.safety.pictograms) || []).slice(0, 4);
    return keys.length ? `<div class="bc-ghs">${keys.map(k => ghsPictogramSvg(k, 28)).join('')}</div>` : '';
  })();
  return `<div class="bc-label bc-label-${style}">
    ${cover}
    ${code}
    <div class="bc-uid">${esc(uid)}</div>
    ${name ? `<div class="bc-name">${name}</div>` : ''}
    ${sub ? `<div class="bc-sub">${sub}</div>` : ''}
    ${typeof flProjRestricted === 'function' && typeof _flRecProject === 'function' && flProjRestricted(_flRecProject(rec)) ? '<div class="bc-sub" style="font-weight:700;letter-spacing:.04em">' + flMsg('ui.bar.restricted', null, "RESTRICTED") + '</div>' : ''}
    ${ghs}
  </div>`;
}

const _BC_LABEL_CSS = `
  *{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:var(--dk-text, #0f172a);padding:16px}
  h1{font-size:15px;font-weight:700;margin-bottom:2px}
  .meta{font-size:10px;color:var(--dk-muted, #64748b);margin-bottom:14px}
  /* Sizes are CSS-var driven. The ladder lives on BODY, not on .bc-sheet, because
     die-cut stock has no .bc-sheet wrapper — it lays labels out in absolutely
     positioned cells instead — and both layouts have to read the same vars. */
  body{--bc-w:300px;--bc-h:1.2in;--bc-bar:46px;--bc-qr:120px;--bc-qrsm:66px;--bc-uid:14px;--bc-name:12px;--bc-sub:10px;--bc-ghs:26px}
  body.bc-sz-small{--bc-w:220px;--bc-h:1in;--bc-bar:32px;--bc-qr:88px;--bc-qrsm:52px;--bc-uid:11.5px;--bc-name:10.5px;--bc-sub:9px;--bc-ghs:20px}
  body.bc-sz-large{--bc-w:384px;--bc-h:1.55in;--bc-bar:62px;--bc-qr:160px;--bc-qrsm:82px;--bc-uid:17px;--bc-name:13.5px;--bc-sub:11px;--bc-ghs:32px}
  /* Address-label stock (Avery 5160 and friends) is barely an inch tall, so it
     gets a rung below Small. Only ever auto-selected from the die height. */
  body.bc-sz-xs{--bc-w:auto;--bc-h:auto;--bc-bar:26px;--bc-qr:56px;--bc-qrsm:36px;--bc-uid:10px;--bc-name:8.5px;--bc-sub:7px;--bc-ghs:14px}
  /* An inch-tall die has no room for decoration. The ingredient cover thumbnail is
     48px plus its margin — over half the label — and keeping it clipped the
     sub-line off every address label. Hazard pictograms stay: they are not
     decoration. Done in CSS so label markup stays ladder-agnostic. */
  body.bc-sz-xs .bc-cover{display:none}
  body.bc-sz-xs .bc-name{line-height:1.15}
  body.bc-sz-xs .bc-sub{line-height:1.1}
  .bc-sheet{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;align-content:flex-start}
  .bc-label{width:var(--bc-w);min-height:var(--bc-h);border:1px solid var(--dk-line, #cbd5e1);border-radius:6px;padding:10px 12px;page-break-inside:avoid;text-align:center;background:var(--dk-surface, #fff);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px}
  .bc-cover{margin-bottom:4px}
  .bc-bars{width:100%}
  .bc-bars svg{display:block;width:100%;height:var(--bc-bar)}
  .bc-qr{display:flex;justify-content:center}
  .bc-qr svg{display:block;width:var(--bc-qr);height:var(--bc-qr)}
  .bc-qr-sm svg{width:var(--bc-qrsm);height:var(--bc-qrsm);margin-top:4px}
  /* ghsPictogramSvg() emits width/height ATTRIBUTES; these CSS rules override them
     so the row scales with the chosen label size (a presentational hint always
     loses to a stylesheet rule). */
  .bc-ghs{display:flex;justify-content:center;flex-wrap:wrap;gap:4px;margin-top:3px}
  .bc-ghs svg{display:block;width:var(--bc-ghs);height:var(--bc-ghs)}
  .bc-uid{font-family:ui-monospace,Menlo,monospace;font-size:var(--bc-uid);font-weight:700;letter-spacing:.04em}
  .bc-name{font-size:var(--bc-name);color:var(--dk-text, #1e293b);line-height:1.25;word-break:break-word}
  .bc-sub{font-size:var(--bc-sub);color:var(--dk-muted, #64748b);line-height:1.2;word-break:break-word}
  @media print{body{padding:8px}@page{margin:10mm}}`;

// Extra rules for die-cut stock, appended to _BC_LABEL_CSS when a stock is chosen.
// The page becomes an exact-size positioning canvas with ZERO printer margin (the
// stock's own margins are baked into the cell offsets), and each label fills its
// die exactly — no border and no radius, because the die cut is the edge.
function _bcStockCss(st) {
  const pw = (st.page === 'A4') ? '210mm' : '8.5in';
  const ph = (st.page === 'A4') ? '297mm' : '11in';
  // The type ladder is a fixed rung, but a die is an exact height, so the CODE
  // block (much the tallest element) is sized as a fraction of the die instead.
  // Without this the QR and Code128+QR styles overflowed every stock but the
  // largest and the sub-line was silently clipped off in print. Fractions leave
  // room for uid + name + sub + pictograms underneath, and they self-tune for any
  // stock added later rather than needing another hand-picked rung.
  const hPx = ((st.u === 'mm') ? st.h / 25.4 : st.h) * 96;
  // Fixed chrome (uid + name + sub + gaps) does not shrink proportionally, so it
  // eats a larger share of a short die. Address stock therefore gives the code a
  // smaller fraction than a 4-inch shipping label does.
  const tight = hPx < 120;
  const px  = (frac) => Math.round(hPx * frac) + 'px';
  // The cover thumbnail is decoration and costs ~52px. It earns its place only on
  // a die tall enough to spare it; hazard pictograms are information and always stay.
  const hideCover = hPx < 240;   // under 2.5in
  return `
  /* body[class] matches the ladder's own specificity (0,1,1) and comes later in
     source order, so these die-derived values win over body.bc-sz-*. A plain
     \`body\` selector would LOSE to the ladder and silently do nothing. */
  body[class]{--bc-bar:${px(tight ? 0.21 : 0.24)};--bc-qr:${px(tight ? 0.42 : 0.46)};--bc-qrsm:${px(tight ? 0.25 : 0.28)}${tight ? ';--bc-ghs:12px' : ''}}
  ${tight ? '.bc-ghs{margin-top:1px;gap:3px}.bc-cell .bc-label{padding:2px 4px}' : ''}
  ${hideCover ? '.bc-cover{display:none}' : ''}
  @page{size:${st.page === 'A4' ? 'A4' : 'letter'};margin:0}
  body{padding:0}
  .bc-page{position:relative;width:${pw};height:${ph};overflow:hidden;page-break-after:always;break-after:page}
  .bc-page:last-child{page-break-after:auto;break-after:auto}
  .bc-cell{position:absolute;overflow:hidden;display:flex}
  .bc-cell .bc-label{width:100%;height:100%;min-height:0;border:0;border-radius:0;padding:3px 5px;gap:1px}
  /* A die is a fixed height; a name is not. On plain paper the label simply grows,
     but here an unusually long name or supplier pushed the sub-line past the cut
     and overflow:hidden sliced it mid-glyph. Clamp instead, so the overflow is a
     visible ellipsis and the scan still resolves the full record. */
  .bc-cell .bc-name,.bc-cell .bc-sub{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;
    -webkit-line-clamp:2;line-clamp:2}
  ${tight ? '.bc-cell .bc-sub{-webkit-line-clamp:1;line-clamp:1}' : ''}
  /* Screen-only guides so the preview window is legible; they never print. */
  @media screen{
    body{background:var(--dk-raised-2, #e2e8f0);padding:16px 0}
    .bc-page{background:var(--dk-surface, #fff);margin:0 auto 16px;box-shadow:0 1px 4px rgba(0,0,0,.2)}
    .bc-cell{outline:1px dashed #cbd5e1;outline-offset:-1px}
  }`;
}

// ---- Die-cut label stock ---------------------------------------------
// Vendor-published geometry for the common sheets. Each entry is the page, the
// grid, the die size, the margin from the sheet edge to the FIRST label, and the
// pitch (die + gutter) between them. US stock stays in inches and A4 in
// millimetres — CSS takes either, so nothing is converted and nothing rounds.
// A flow entry ('plain') means the old free-floating sheet on ordinary paper.
//
// Sanity rule for anyone adding a stock: ml + (cols-1)*px + w must leave a right
// margin equal to ml, and mt + rows*py must not exceed the page height.
const BC_STOCKS = {
  plain: { label: flMsg('ui.bar.stock_plain', null, "Plain paper (flow layout)"), flow: true },
  a5160: { label: flMsg('ui.bar.stock_a5160', null, 'Avery 5160 / 8160 — 30 up, 2⅝" × 1"'),        page: 'letter', u: 'in', cols: 3, rows: 10, w: 2.625, h: 1,    mt: 0.5,  ml: 0.1875,  px: 2.75,   py: 1 },
  a5163: { label: flMsg('ui.bar.stock_a5163', null, 'Avery 5163 / 8163 — 10 up, 4" × 2"'),         page: 'letter', u: 'in', cols: 2, rows: 5,  w: 4,     h: 2,    mt: 0.5,  ml: 0.15625, px: 4.1875, py: 2 },
  a5164: { label: flMsg('ui.bar.stock_a5164', null, 'Avery 5164 — 6 up, 4" × 3⅓"'),                page: 'letter', u: 'in', cols: 2, rows: 3,  w: 4,     h: 3.33, mt: 0.5,  ml: 0.15625, px: 4.1875, py: 3.33 },
  l7160: { label: flMsg('ui.bar.stock_l7160', null, "Avery L7160 (A4) — 21 up, 63.5 × 38.1 mm"),   page: 'A4',     u: 'mm', cols: 3, rows: 7,  w: 63.5,  h: 38.1, mt: 15.1, ml: 7.2,     px: 66,     py: 38.1 },
};
function _bcStock(key) {
  const st = BC_STOCKS[key];
  return (st && !st.flow) ? st : null;
}
// The die decides the type ladder: on fixed geometry the user's Small/Medium/Large
// choice is meaningless, since the label cannot grow to fit it.
function _bcStockSize(st) {
  const hIn = (st.u === 'mm') ? st.h / 25.4 : st.h;
  if (hIn < 1.25) return 'xs';
  if (hIn < 1.9)  return 'small';
  if (hIn < 2.75) return 'medium';
  return 'large';
}
// Lay labels into absolutely positioned cells, page by page. `startAt` is 1-based
// and skips that many dies, so a sheet with the first rows already peeled off can
// be fed back through the printer.
function _bcStockPagesHtml(labels, st, startAt) {
  const per = st.cols * st.rows;
  const skip = Math.min(Math.max(1, parseInt(startAt, 10) || 1), per) - 1;
  const cells = new Array(skip).fill(null).concat(labels);
  const pages = [];
  for (let i = 0; i < cells.length; i += per) {
    const items = cells.slice(i, i + per).map(function (html, k) {
      if (!html) return '';            // an already-peeled die: leave it empty
      const c = k % st.cols, r = Math.floor(k / st.cols);
      return `<div class="bc-cell" style="left:${st.ml + c * st.px}${st.u};top:${st.mt + r * st.py}${st.u};width:${st.w}${st.u};height:${st.h}${st.u}">${html}</div>`;
    }).join('');
    pages.push(`<div class="bc-page">${items}</div>`);
  }
  return pages.join('');
}

// Copies is user-typed, so clamp rather than trust: blank/garbage -> 1.
function _bcClampCopies(n) {
  const c = parseInt(n, 10);
  if (!isFinite(c) || c < 1) return 1;
  return Math.min(50, c);
}

// Print a sheet of labels for the given record ids of one entity type.
// style: 'code128' (default) | 'qr' | 'both'. copies = identical labels per
// record (one physical container each: aliquots of a sample, several jars from a
// lot, a jar plus the box it lives in). Capped at 50 so a fat-fingered entry
// can't spool a hundred pages.
function printBarcodeLabels(entityType, ids, style, size, copies, stockKey, startAt) {
  // Lots have no _BC_ENTITY route (they open via their ingredient), but they DO
  // print labels — pull from db.lots directly.
  const coll = (entityType === 'lot') ? 'lots' : (_BC_ENTITY[entityType] || {}).coll;
  if (!coll && entityType !== 'location') return;
  size   = ['small', 'medium', 'large'].includes(size) ? size : 'medium';
  style  = ['code128', 'qr', 'both'].includes(style) ? style : 'code128';
  copies = _bcClampCopies(copies);
  const idSet = new Set(ids || []);
  // Locations are names, not records: each label carries LOC:<name> (flLocScanPayload), the name as its caption.
  const recs = entityType === 'location'
    ? [...idSet].map(n => ({ id: typeof flLocScanPayload === 'function' ? flLocScanPayload(n) : 'LOC:' + n, uid: n, name: flMsg('ui.col.location', null, "Location") }))
    : (db[coll] || []).filter(r => idSet.has(r.id));
  if (!recs.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.barcode.message.toast.26d325687f", { defaultValue: "Select at least one row to print labels." }) : ('Select at least one row to print labels.'))); return; }
  // Copies sit ADJACENT (aaabbb), not interleaved: you peel a run of identical
  // labels straight onto the containers of one record without re-sorting the sheet.
  const st = _bcStock(stockKey);
  // On die-cut stock the geometry, not the user, sets the type ladder.
  if (st) size = _bcStockSize(st);
  const each = recs.map(r => _barcodeLabelHtml(r, entityType, style));
  const flat = [];
  each.forEach(h => { for (let i = 0; i < copies; i++) flat.push(h); });
  const labels = flat.join('');
  const total = recs.length * copies;
  const title = flMsg('ui.bar.labels_title', { p0: recs.length, p1: entityType + (recs.length === 1 ? '' : 's') }, "Labels, {{p0}} {{p1}}");
  // Name the code type actually printed — a QR-only sheet used to be captioned
  // "Code128" because this line hard-coded it.
  const styleLabel = { code128: 'Code128', qr: 'QR', both: 'Code128 + QR' }[style];
  const meta = (total === 1 ? flMsg('ui.bar.label_one', { p0: total }, "{{p0}} label") : flMsg('ui.bar.label_many', { p0: total }, "{{p0}} labels")) + (copies > 1 ? flMsg('ui.bar.each_copies', { p0: copies }, " · {{p0}}× each") : '') + ' · ' + styleLabel + ' · ' + new Date().toLocaleString();
  const win = flOpenPrintWindow('width=900,height=700');
  if (!win) { if (typeof toast === 'function') toast(flMsg('ui.bar.print_view_failed', null, "Couldn’t open the print view. Try again.")); return; }
  // Die-cut stock prints EDGE TO EDGE with no page furniture: a heading would push
  // every label off its die by its own height. The caption belongs on plain paper
  // only, where the flow layout can absorb it.
  const body = st
    ? _bcStockPagesHtml(flat, st, startAt)
    : `<h1>${esc(title)}</h1><div class="meta">${esc(meta)}</div><div class="bc-sheet">${labels}</div>`;
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>${_BC_LABEL_CSS}${st ? _bcStockCss(st) : ''}</style></head><body class="bc-sz-${size}">
    ${body}
    <script>window.onload=()=>setTimeout(()=>window.print(),250)<\/script>
    </body></html>`);
  win.document.close();
  if (typeof flPreparePrintWindow === "function") flPreparePrintWindow(win);
}


// Label-style picker before printing. Lets the user choose Code128 (any
// wedge scanner), QR (phone camera + deep link), or both. Remembers the last
// choice in localStorage.
function openLabelPrintModal(entityType, ids) {
  const list = (ids || []).filter(Boolean);
  // EX1: labels of a restricted project's records are logged like an export, and each such label says Restricted.
  if (typeof flExportAllowed === 'function' && !flExportAllowed('label', 'labels', { records: typeof flRecordsByIds === 'function' ? flRecordsByIds(list) : [], format: 'labels', noBand: true })) return;   // what members can take out (0114)
  if (!list.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.barcode.message.toast.26d325687f", { defaultValue: "Select at least one row to print labels." }) : ('Select at least one row to print labels.'))); return; }
  if (typeof showModal !== 'function') { printBarcodeLabels(entityType, list); return; }
  const cur = localStorage.getItem('formlab_label_style') || 'code128';
  const curSize = localStorage.getItem('formlab_label_size') || 'medium';
  const curCopies = _bcClampCopies(localStorage.getItem('formlab_label_copies'));
  const curStock = BC_STOCKS[localStorage.getItem('formlab_label_stock')] ? localStorage.getItem('formlab_label_stock') : 'plain';
  // Selection highlight is CSS (.bc-style-opt:has(input:checked)), so it follows
  // the click; it used to be painted once at open and stayed on the old choice.
  const opt = (val, title, desc) => `<label class="bc-style-opt">
      <input type="radio" name="bc-style" value="${val}" ${cur===val?'checked':''}>
      <span style="flex:1;min-width:0"><span style="font-weight:600;font-size:13px;color:var(--text)">${title}</span><br><span style="font-size:11.5px;color:var(--text-muted);line-height:1.4">${desc}</span></span>
    </label>`;
  // Sheet comes first: on die-cut stock it decides the size, so Label size only
  // shows on plain paper (build 33w).
  showModal(flMsg('ui.tc.print_labels', null, "Print labels"), `
    <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:10px"><span id="bc-total">${(function(){const t=list.length*curCopies;return t === 1 ? flMsg('ui.bar.label_one', { p0: t }, "{{p0}} label") : flMsg('ui.bar.label_many', { p0: t }, "{{p0}} labels");})()}</span> · ${flMsg('ui.bar.choose_code_type', null, "choose a code type:")}</div>
    <div style="display:flex;flex-direction:column;gap:8px">
      ${opt('code128', flMsg('ui.bar.code_barcode', null, "Barcode (Code128)"), flMsg('ui.bar.code_barcode_desc', null, "Reads on any USB/Bluetooth wedge scanner. Best for desktop scan-to-find."))}
      ${opt('qr', flMsg('ui.bar.code_qr', null, "QR code"), flMsg('ui.bar.code_qr_desc', null, "Scannable by a phone camera — opens the record via a deep link. Needs a 2D scanner for wedge use."))}
      ${opt('both', flMsg('ui.bar.code_both', null, "Both"), flMsg('ui.bar.code_both_desc', null, "Code128 + a small QR on each label — works with wedge scanners and phone cameras."))}
    </div>
    <div class="bc-fields">
      <div class="bc-field bc-field-wide">
        <label for="bc-stock">${flMsg('ui.bar.sheet', null, "Sheet")}</label>
        <select id="bc-stock" onchange="_bcStockChange()">
          ${Object.keys(BC_STOCKS).map(k => `<option value="${k}" ${curStock===k?'selected':''}>${esc(BC_STOCKS[k].label)}</option>`).join('')}
        </select>
      </div>
      <div class="bc-field" id="bc-size-wrap">
        <label>${flMsg('ui.bar.label_size', null, "Label size")}</label>
        <input type="hidden" id="bc-size" value="${curSize}">
        <span class="asm-toggle-group stock-mode-seg" role="group" aria-label="${flMsg('ui.bar.label_size', null, "Label size")}">${['small', 'medium', 'large'].map(k =>
          `<button type="button" class="asm-toggle${curSize === k ? ' on' : ''}" data-v="${k}" aria-pressed="${curSize === k}" onclick="flSegPick(this, 'bc-size')">${k === 'small' ? flMsg('ui.bar.size_small', null, "Small") : k === 'medium' ? flMsg('ui.bar.size_medium', null, "Medium") : flMsg('ui.bar.size_large', null, "Large")}</button>`).join('')}</span>
      </div>
      <div class="bc-field">
        <label for="bc-copies">${flMsg('ui.bar.copies_label', null, "Copies of each")} <span class="bc-hint">${flMsg('ui.bar.copies_hint', null, "(one per container)")}</span></label>
        <input id="bc-copies" type="number" min="1" max="50" step="1" value="${curCopies}" oninput="_bcLabelCountSync(${list.length})" />
      </div>
      <div class="bc-field" id="bc-startat-wrap" style="display:${curStock==='plain'?'none':''}">
        <label for="bc-startat">${flMsg('ui.bar.start_label', null, "Start at label")} <span class="bc-hint">${flMsg('ui.bar.start_skip', null, "(skip peeled-off dies)")}</span></label>
        <input id="bc-startat" type="number" min="1" step="1" value="1" oninput="_bcStockChange()" />
      </div>
    </div>
    <div id="bc-stock-note" style="font-size:11.5px;color:var(--text-muted);margin-top:8px;line-height:1.45"></div>
  `, () => {
    const sel = document.querySelector('input[name="bc-style"]:checked')?.value || 'code128';
    const size = document.getElementById('bc-size')?.value || 'medium';
    const cop = _bcClampCopies(document.getElementById('bc-copies')?.value);
    const stk = BC_STOCKS[document.getElementById('bc-stock')?.value] ? document.getElementById('bc-stock').value : 'plain';
    const at  = document.getElementById('bc-startat')?.value;
    // saveViewPref, not setItem: these are declared in VIEW_PREF_KEYS, so a raw
    // write would leave the cloud copy authoritative and the next settings pull
    // would quietly undo the choice. The start-at offset is deliberately NOT
    // saved — it belongs to one physical sheet, not to the user.
    const put = (k, v) => { if (typeof saveViewPref === 'function') saveViewPref(k, v); else { try { localStorage.setItem(k, v); } catch (_) {} } };
    put('formlab_label_style', sel);
    put('formlab_label_size', size);
    put('formlab_label_copies', String(cop));
    put('formlab_label_stock', stk);
    printBarcodeLabels(entityType, list, sel, size, cop, stk, at);
  });
  requestAnimationFrame(() => {
    const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
    if (btn) btn.innerHTML = '<img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ' + flMsg('ui.nl.main.print', null, "Print");
    _bcStockChange();
  });
}

// Stock choice drives the rest of the dialog: on die-cut stock the label size is
// fixed by the die (so the size select goes read-only and shows what was picked),
// the start-at offset becomes meaningful, and it is worth saying out loud how many
// dies a sheet has and how many sheets this run will take.
function _bcStockChange() {
  const sel  = document.getElementById('bc-stock');
  const size = document.getElementById('bc-size');
  const wrap = document.getElementById('bc-startat-wrap');
  const at   = document.getElementById('bc-startat');
  const note = document.getElementById('bc-stock-note');
  if (!sel) return;
  const st = _bcStock(sel.value);
  if (wrap) wrap.style.display = st ? '' : 'none';
  // On die-cut stock the die sets the size, so the picker is hidden rather than
  // shown disabled on a value that no longer applies.
  const sizeWrap = document.getElementById('bc-size-wrap');
  if (sizeWrap) sizeWrap.style.display = st ? 'none' : '';
  if (st && at) at.max = String(st.cols * st.rows);
  if (!note) return;
  if (!st) { note.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.barcode.text.assigned.55f74d5f7d", { defaultValue: "Labels flow across the page with a printed outline, sized by the Label size above." }) : ('Labels flow across the page with a printed outline, sized by the Label size above.')); return; }
  const per = st.cols * st.rows;
  const total = (parseInt(document.getElementById('bc-total')?.textContent, 10) || 0);
  const skip = Math.min(Math.max(1, parseInt(at && at.value, 10) || 1), per) - 1;
  const sheets = Math.ceil((total + skip) / per) || 1;
  note.innerHTML = flMsg('ui.bar.stock_note', { p0: per, p1: st.cols, p2: st.rows, p3: sheets === 1 ? flMsg('ui.bar.sheet_one', { p0: sheets }, "{{p0}} sheet") : flMsg('ui.bar.sheet_many', { p0: sheets }, "{{p0}} sheets") }, "{{p0}} labels per sheet · {{p1}} × {{p2}} · this run needs {{p3}}.")
    + ' ' + flMsg('ui.bar.stock_scale_note', null, "Size is set by the die. Print at <strong>100% scale</strong> with page scaling off, or the labels will not line up.");
}

// Keep the modal's "N labels" line honest as the user types a copy count.
function _bcLabelCountSync(n) {
  const out = document.getElementById('bc-total');
  if (!out) return;
  const t = (parseInt(n, 10) || 0) * _bcClampCopies(document.getElementById('bc-copies')?.value);
  out.textContent = t === 1 ? flMsg('ui.bar.label_one', { p0: t }, "{{p0}} label") : flMsg('ui.bar.label_many', { p0: t }, "{{p0}} labels");
  _bcStockChange();
}

// LK1-1: a link or scan that finds nothing in any of your workspaces. Missing and walled answer alike (the
// server's walls hide the record, and saying more would say it exists). Local-only use keeps the device hint.
const FL_LINK_MISS = flMsg('ui.bar.link_miss', null, "Not found, or you don’t have access to it.");
function _bcCloudUser() {
  try { const p = window.__pro, u = p && p.getCurrentUser ? p.getCurrentUser() : null; return !!(u && u.workspaceId) && !(typeof isLocalMode === 'function' && isLocalMode()); } catch (_) { return false; }
}

// ---- Scan-to-find ----------------------------------------------------
// Resolve a scanned/typed UID to { entityType, route, id } across all
// collections (UIDs are globally unique). Case-insensitive.
function _bcResolveUid(scanned) {
  const raw = String(scanned || '').trim();
  if (!raw) return null;
  // A location label (Inventory › Locations, 34r): LOC:<name> opens that location's page, stock there or not.
  const loc = typeof flLocFromScan === 'function' ? flLocFromScan(raw) : null;
  if (loc) return { entityType: 'location', route: 'location-detail', id: loc, rec: { name: loc } };
  const U = raw.toUpperCase();
  for (const [entityType, ent] of Object.entries(_BC_ENTITY)) {
    const coll = db[ent.coll] || [];
    // New labels encode the immutable `id` (case-sensitive, globally unique);
    // old labels / typed input use the human `uid` (case-insensitive). Try id
    // first, then uid — so both work, and a uid renumber never breaks an id scan.
    const rec = coll.find(x => x.id === raw) || coll.find(x => (x.uid || '').toUpperCase() === U);
    if (rec) return { entityType, route: ent.route, id: rec.id, rec };
  }
  // Lots have no detail page of their own — a scanned lot opens its INGREDIENT's
  // Inventory tab (id = ingredientId) and flashes the lot row (lotId). Match on the
  // immutable id (modern labels), the uid, or the human lot number.
  const lot = (db.lots || []).find(x => x.id === raw)
    || (db.lots || []).find(x => (x.uid || '').toUpperCase() === U || (x.lotNumber || '').toUpperCase() === U);
  if (lot) return { entityType: 'lot', route: 'ingredient-detail', id: lot.ingredientId, rec: lot, lotId: lot.id };
  return null;
}
// Open a resolved scan hit. Lots route to their ingredient + flash the lot row.
function _bcOpenHit(hit) {
  if (!hit) return;
  if (hit.entityType === 'lot') _bcFlagLotFlash(hit.lotId, hit.id);
  // An email or QR link to something waiting for you: its review button is pointed out (review.js).
  if (typeof flReviewPoint === 'function' && (hit.entityType === 'formulation' || hit.entityType === 'testResult')) flReviewPoint(hit.entityType, hit.id);
  if (typeof navigate === 'function') navigate(hit.route, hit.id);
}
// Flag the ingredient's Inventory tab + amber-flash the scanned lot row on render.
function _bcFlagLotFlash(lotId, ingId) {
  try { _ingPendingOpenTab = 'inventory'; } catch (_) {}
  try { _ingReturnFlash = { ingId, rowId: 'ilot-' + lotId }; } catch (_) {}
}

// Scan modal: a focused input a wedge scanner types into (UID + Enter) — or
// you type by hand. On Enter it resolves + navigates; on miss it shows an
// inline message and stays open for the next scan.
function openScanModal() {
  if (typeof showModal !== 'function') return;
  // In-app camera scanning was tried on Chromium (native BarcodeDetector) and
  // Safari/iOS (jsQR) and proved unreliable in real-world testing — black
  // screens / stream death after permission grant, on both. Removed across
  // the board in favour of the OS Camera app, which always works.
  const cameraSection = `<div style="margin-top:12px;padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px;font-size:12.5px;color:var(--text);line-height:1.55">
        ${flMsg('ui.bar.phone_scan', null, "<strong>To scan with a phone:</strong> print a <strong>QR</strong> (or Both) label and point the phone's built-in <strong>Camera app</strong> at it. The phone shows an \"Open in …\" banner — tap it to open the record in TTLab. (The phone must already have your TTLab data loaded — data is per-device.)")}
      </div>`;
  showModal(flMsg('ui.bar.scan_title', null, "Scan"), `
    <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:8px;line-height:1.5">${flMsg('ui.bar.scan_hint', null, "Scan a barcode or enter a UID to find any record.")}</div>
    <div style="display:flex;gap:6px;align-items:stretch">
      <input id="bc-scan-input" autocomplete="off" spellcheck="false" placeholder="${flMsg('ui.bar.scan_ph', null, "e.g. SAMP-001")}" style="flex:1;min-width:0;padding:10px 12px;border:1px solid var(--border);border-radius:10px;font-family:ui-monospace,Menlo,monospace;font-size:15px;letter-spacing:.04em;text-transform:uppercase" />
      <button class="btn btn-primary" onclick="_bcScanSubmit()" style="flex:0 0 auto;white-space:nowrap">${flMsg('ui.find.find_label', null, "Find")}</button>
    </div>
    <div id="bc-scan-result" style="margin-top:10px;font-size:12.5px;min-height:18px"></div>
    ${cameraSection}
  `, null);
  requestAnimationFrame(() => {
    const save = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
    if (save) save.remove();
    const inp = document.getElementById('bc-scan-input');
    if (inp) {
      inp.focus();
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); _bcScanSubmit(); } });
    }
  });
}

function _bcScanSubmit() {
  const inp = document.getElementById('bc-scan-input');
  const out = document.getElementById('bc-scan-result');
  if (!inp) return;
  const val = inp.value.trim();
  if (!val) return;
  const hit = _bcResolveScanText(val);   // accepts a UID or a deep-link URL
  if (!hit) {
    // Miss in the active workspace → maybe it's in another of the user's
    // workspaces (Pro). Offer to switch; otherwise show not-found here.
    _bcTryCrossWorkspace(_bcScanToken(val),
      () => { if (out) out.innerHTML = `<span style="color:var(--danger)">${_bcCloudUser() ? esc(FL_LINK_MISS) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.barcode.html.template.9c807553bc", { defaultValue: "No record found for <strong>{{p0}}</strong>.", p0: esc(val.toUpperCase()) }) : (`No record found for <strong>${esc(val.toUpperCase())}</strong>.`))}</span>`; inp.select(); },
      () => { if (typeof closeModal === 'function') closeModal(); });
    return;
  }
  if (typeof closeModal === 'function') closeModal();
  _bcOpenHit(hit);
}

// ---- Deep links (QR opened in a browser) -----------------------------
// A QR label encodes `…/#scan/<UID>`. On load (and on hashchange while open)
// resolve it and navigate, then clear the hash so a reload returns home.
function _bcHandleDeepLink() {
  const m = (location.hash || '').match(/^#scan\/(.+)$/);
  if (!m) return false;
  let uid; try { uid = decodeURIComponent(m[1]); } catch (_) { uid = m[1]; }
  try { history.replaceState(null, '', location.pathname + location.search); } catch (_) {}
  // We're handling the live hash; drop the boot's stashed copy so the post-login
  // consumer (_bcConsumePendingScan) doesn't re-resolve the same target.
  try { localStorage.removeItem('formlab_scan_target'); } catch (_) {}
  // VT (0225): a shared view's id (the morning email's link to its discussion).
  if (/^sv_[A-Za-z0-9_-]+$/.test(uid) && typeof flTalkOpenViewLink === 'function') { flTalkOpenViewLink(uid); return true; }
  const hit = _bcResolveUid(uid);
  if (hit) { _bcOpenHit(hit); return true; }
  // Miss in the active workspace → first try the user's OTHER workspaces (Pro,
  // RLS-scoped). If found, offer to switch + open; otherwise fall back to the
  // local-first messages (empty DB on this device, or a plain not-found).
  _bcTryCrossWorkspace(uid, () => {
    const total = ['samples', 'ingredients', 'batches', 'formulations', 'equipment', 'parameters', 'testResults', 'projects']
      .reduce((n, k) => n + ((db[k] || []).length), 0);
    if (typeof toast === 'function') {
      toast(_bcCloudUser() ? FL_LINK_MISS
        : total === 0
        ? flMsg('ui.bar.no_local_data', { p0: uid }, "No TTLab data on this device yet — “{{p0}}” lives in another browser. TTLab stores data locally per-device: open TTLab where your data is, or import your JSON backup here first.")
        : flMsg('ui.bar.no_record_found_quoted', { p0: uid }, "No record found for “{{p0}}”."));
    }
  }, () => {});
  return false;
}
window.addEventListener('hashchange', () => { try { _bcHandleDeepLink(); } catch (_) {} });

// A QR scanned from a phone camera opens a FRESH browser context, so a Pro user
// gets bounced through /signin to revalidate — and that redirect DROPS the
// `#scan/<id>` hash (and /signin returns to `/?id=…`, also hashless). So the boot
// (index.html) stashes the scan target in localStorage BEFORE redirecting; we
// resolve it here once the app — and any re-login — has finished loading and the
// workspace data is in. Survives both the auth round-trip and a fresh sign-in.
function _bcConsumePendingScan() {
  let id = null;
  try { id = localStorage.getItem('formlab_scan_target'); } catch (_) {}
  if (!id) return false;
  try { localStorage.removeItem('formlab_scan_target'); } catch (_) {}
  // VT (0225): a shared view's id (the morning email's link to its discussion).
  if (/^sv_[A-Za-z0-9_-]+$/.test(id) && typeof flTalkOpenViewLink === 'function') { flTalkOpenViewLink(id); return true; }
  const hit = _bcResolveUid(id);
  if (hit) { _bcOpenHit(hit); return true; }
  // Not in the active workspace (or not synced) → try the user's other workspaces.
  _bcTryCrossWorkspace(id,
    () => { if (typeof toast === 'function') toast(_bcCloudUser() ? FL_LINK_MISS : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.barcode.message.toast.08eaff472e", { defaultValue: "Couldn’t find the scanned item in your data." }) : ('Couldn’t find the scanned item in your data.'))); },
    () => {});
  return false;
}

// NOTE: an in-app `openCameraScan()` (BarcodeDetector + jsQR fallback) was
// tried and ripped out on 2026-05-27 — black-screen failures in real-world use
// on both Safari (stream death / autoplay gesture loss after permission grant)
// and Chromium (post-scan-read). The supported phone flow is QR label + the
// device's native Camera app reading the deep link (`#scan/<UID>`) — handled
// by `_bcHandleDeepLink` above. See project_barcode_system.md.
