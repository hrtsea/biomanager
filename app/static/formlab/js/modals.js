// ============================================================
// MODAL HELPER
// ============================================================
// _modalCallback runs on submit (Save button → submitModal()).
// _modalOnCancel runs on close-without-save (Cancel / ✕ Close /
// backdrop click). Added because some flows (batch consumption confirm)
// need to roll back work-in-flight when the user backs out — Save
// records the change, Cancel must un-do anything we'd already started
// preparing. Both callbacks are cleared on submit so a Cancel that
// happens after a successful Save (unlikely but possible nested-modal
// case) doesn't double-fire.
// A drawn X, not the ✕ glyph: the glyph's weight and baseline shift with the
// system font, which is why the old button needed a box around it to look
// deliberate. Two strokes always land the same.
function flModalX(onclick) {
  return '<button class="fl-modal-x" onclick="' + (onclick || 'closeModal()') +
    '" title="Close" aria-label="Close">' +
    '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" ' +
      'stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg>' +
  '</button>';
}
const FL_MODAL_X = flModalX();
let _modalCallback = null;
let _modalOnCancel = null;
let _modalSubmitted = false;

// submitLabel: optional custom text for the primary footer button (default
// "Save"). Use when the action isn't a plain save — e.g. "Apply to 3",
// "Import", "Generate". Keeps modals visually consistent across the app
// while letting the verb match the actual action. Plain text only; the
// button styling (.btn-primary) stays fixed.
// Removed from a Team workspace while it was open: the page after the reload says so, once, and in words that stay
// (the toast before the reload was gone in 1.5 s). Set by _onRemovedHere (js/pro/index.js); kept a week at most.
// The account this browser is signed in as (supabase-js keeps it under sb-<project>-auth-token), or '' if unknown.
function flSignedInUid() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!/^sb-[a-z0-9]+-auth-token$/.test(k || '')) continue;
      const v = JSON.parse(localStorage.getItem(k) || 'null');
      const u = v && (v.user || (v.currentSession && v.currentSession.user));
      if (u && u.id) return String(u.id);
    }
  } catch (_) {}
  return '';
}
function flShowRemovedNotice() {
  let n = null;
  try { n = JSON.parse(localStorage.getItem('formlab_removed_notice') || 'null'); localStorage.removeItem('formlab_removed_notice'); if (n) sessionStorage.setItem('formlab_removed_shown', '1'); } catch (_) { return false; }
  if (!n || !n.at || Date.now() - n.at > 7 * 864e5 || typeof showModal !== 'function') return false;
  // The note is about one account; this browser may be signed in as another by now (a shared computer, Kai 11 Dec).
  if (n.uid && flSignedInUid() && flSignedInUid() !== n.uid) return false;
  const ws = n.name ? esc(n.name) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.var.d358f076ea", { defaultValue: "a Team workspace" }) : ('a Team workspace'));
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.dialog.modal.1fc548fd62", { defaultValue: "You were removed from {{p0}}", p0: ws }) : ('You were removed from ' + ws)),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.dialog.modal.e9fe4ca089", { defaultValue: "<p style=\"margin:0 0 10px;line-height:1.55\">You no longer have access to {{p0}}. Its records were cleared from this device; the work you did there stays in the workspace, under your name.</p> <p style=\"margin:0;line-height:1.55;color:var(--text-muted)\">If this is a mistake, ask the workspace owner or a lab manager to add you again.</p>", p0: ws }) : (`<p style="margin:0 0 10px;line-height:1.55">You no longer have access to ${ws}. Its records were cleared from this device; the work you did there stays in the workspace, under your name.</p>
     <p style="margin:0;line-height:1.55;color:var(--text-muted)">If this is a mistake, ask the workspace owner or a lab manager to add you again.</p>`)),
    null, false, null, 'OK');
  return true;
}
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('DOMContentLoaded', () => setTimeout(() => { try { flShowRemovedNotice(); } catch (_) {} }, 1800));
}
function showModal(title, bodyHtml, onSave, wide, onCancel, submitLabel) {
  _modalCallback = onSave;
  _modalOnCancel = onCancel || null;
  _modalSubmitted = false;
  const el = document.createElement('div');
  el.className = 'modal-backdrop';
  el.id = 'modal-backdrop';
  // No onSave: nothing to save, so the one button just closes (a version's View said "Save", Jun 23 Oct).
  const submit = submitLabel || (onSave ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.var.33437e43b9", { defaultValue: "Save" }) : ('Save')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.var.4c9b196d43", { defaultValue: "Close" }) : ('Close')));
  // Cancel earns its place only when the primary button DOES something. With no
  // onSave the primary is an acknowledgement ("Got it", "Done", "Close") and
  // Cancel is a second button that does the same thing under a worse name — two
  // ways out of a dialog nobody is trapped in. The ✕ still closes either way,
  // and still fires _modalOnCancel, so nothing loses its rollback.
  const cancelBtn = onSave
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.var.8273d6b54b", { defaultValue: "<button class=\"btn btn-secondary\" onclick=\"closeModal()\">Cancel</button>" }) : ('<button class="btn btn-secondary" onclick="closeModal()">Cancel</button>'))
    : '';
  el.innerHTML = `
    <div class="modal${wide === 'narrow' ? ' narrow' : wide === 'mid' ? ' mid' : wide === 'dlg' ? ' fl-dlg' : wide === 'dlg-w' ? ' fl-dlg fl-dlg-w' : wide ? ' wide' : ''}" onclick="event.stopPropagation()">   <!-- wide: 'dlg' | 'dlg-w' (the short dialogs, filled fields; DESIGN §10) | true | 'mid' (a short table, 7 Dec) | 'narrow' (one or two fields, 30 Nov) -->
      <div class="modal-header">
        <h3>${title}</h3>
        ${FL_MODAL_X}
      </div>
      <div class="modal-body">${bodyHtml}</div>
      <div class="modal-footer">
        ${cancelBtn}
        <button class="btn btn-primary" onclick="submitModal()">${esc(submit)}</button>
      </div>
    </div>
  `;
  // Only close when both mousedown AND mouseup land on the backdrop itself,
  // preventing accidental close when dragging a text selection out of an input.
  let _backdropMouseDownTarget = null;
  el.addEventListener('mousedown', e => { _backdropMouseDownTarget = e.target; });
  // A form someone has typed in stays open on a click outside it (17 Nov: a stray click beside a filled New
  // Ingredient form threw away the name, the price and eight USDA fields). The dialog shakes; Cancel and the X close.
  let _dirty = false;
  if (onSave) { const mark = () => { _dirty = true; }; el.addEventListener('input', mark); el.addEventListener('change', mark); }
  el.addEventListener('click', e => {
    if (!(e.target === el && _backdropMouseDownTarget === el)) return;
    if (_dirty) {
      const dlg = el.querySelector('.modal');
      if (dlg) { dlg.classList.add('fl-shaken'); dlg.classList.remove('fl-shake'); void dlg.offsetWidth; dlg.classList.add('fl-shake'); setTimeout(() => dlg.classList.remove('fl-shake'), 500); }
      return;
    }
    closeModal();
  });
  document.getElementById('modal-backdrop')?.remove();
  document.body.appendChild(el);
  // A read-only tab (another tab is editing, db.js 37s): say so on the form.
  if (onSave && typeof flTabIsEditor === 'function' && !flTabIsEditor() && typeof _flModalNotes === 'function') _flModalNotes(true);
  // Guard modal DATA (UIDs / numbers / formulas) from browser page-translation.
  if (typeof _guardDataFromTranslation === 'function') _guardDataFromTranslation(el);
  _flModalScrollCue(el, !!onSave);
}

// "More below" / "End of form" (build 39u). A long form (a test report, a
// method, a panel) scrolls inside the dialog, and the only sign of it was a
// faint shadow along the bottom edge, so it was easy to Save without seeing
// the rest. One small element at the END of the body does both jobs:
//   • position: sticky pins it to the bottom of the visible area while there is
//     more below — a "More below ⌄" pill (click to scroll on);
//   • scrolled to the end it sits in its own place after the last field and
//     reads "End of form" (forms only; a plain message just loses the pill).
// A dialog whose content fits shows neither: everything is already in view.
// Kept current on scroll, resize and any change to the body (drawers opening,
// rows added, a picker re-rendering its list, which also re-attaches it).
function _flModalScrollCue(backdrop, isForm) {
  const body = backdrop && backdrop.querySelector('.modal-body');
  if (!body || typeof MutationObserver === 'undefined') return;
  const cue = document.createElement('div');
  cue.className = 'fl-scroll-cue';
  cue.setAttribute('aria-hidden', 'true');
  cue.style.display = 'none';
  cue.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.html.template.f66a50126e", { defaultValue: "<span class=\"fl-scroll-cue-more\">More below <span class=\"fl-scroll-cue-arrow\"></span></span>{{p0}}", p0: isForm ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.html.template.84b7c159c6", { defaultValue: "<span class=\"fl-scroll-cue-end\">End of form</span>" }) : ('<span class="fl-scroll-cue-end">End of form</span>')) : '' }) : ('<span class="fl-scroll-cue-more">More below <span class="fl-scroll-cue-arrow"></span></span>'
    + (isForm ? '<span class="fl-scroll-cue-end">End of form</span>' : '')));
  cue.querySelector('.fl-scroll-cue-more').addEventListener('click', () => {
    body.scrollBy({ top: Math.max(120, Math.round(body.clientHeight * 0.75)), behavior: 'smooth' });
  });
  let raf = 0, mo = null;
  const stop = () => { if (mo) mo.disconnect(); window.removeEventListener('resize', schedule); };
  const set = (k, v) => { if (cue.getAttribute(k) !== v) cue.setAttribute(k, v); };
  function update() {
    raf = 0;
    if (!backdrop.isConnected) { stop(); return; }
    if (cue.parentNode !== body || body.lastElementChild !== cue) body.appendChild(cue);   // body re-rendered
    // Overflow of the CONTENT: the cue's own height (padding, no margin) is
    // taken back out, so showing it can never be what makes the body scroll.
    const own = cue.offsetHeight;
    const over = body.scrollHeight - own - body.clientHeight > 4;
    const disp = over ? '' : 'none';
    if (cue.style.display !== disp) cue.style.display = disp;
    if (!over) return;
    const atEnd = body.scrollTop + body.clientHeight >= body.scrollHeight - 2;
    set('data-state', atEnd ? 'end' : 'more');
  }
  function schedule() { if (!raf) raf = requestAnimationFrame(update); }
  body.appendChild(cue);
  body.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  mo = new MutationObserver(schedule);
  mo.observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'hidden', 'open'] });
  schedule();
  setTimeout(schedule, 300);   // late layout: fonts, images, rows added in a later frame
}

// The same "More below" pill for an inline editor (Jun, 23 Nov): the ingredient page's editor scrolls in the page
// with Cancel and Save pinned in a bar at the bottom (.ing-edit-bar), so it was as easy to Save without seeing the
// rest. The pill floats above that bar while there is more below, and a click scrolls on. Set up once; it finds the
// bar whenever the page changes or scrolls, and does nothing while no editor is open.
let _flBarCueRaf = 0;
function _flBarCueUpdate() {
  _flBarCueRaf = 0;
  const content = document.getElementById('content'), bar = content && content.querySelector('.ing-edit-bar');
  if (!bar) return;
  let cue = bar.querySelector(':scope > .fl-bar-cue');
  if (!cue) {
    cue = document.createElement('span');
    cue.className = 'fl-scroll-cue-more fl-bar-cue';
    cue.setAttribute('aria-hidden', 'true');
    cue.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.html.template.aa7f4e536f", { defaultValue: "More below <span class=\"fl-scroll-cue-arrow\"></span>" }) : ('More below <span class="fl-scroll-cue-arrow"></span>'));
    cue.addEventListener('click', () => content.scrollBy({ top: Math.max(120, Math.round(content.clientHeight * 0.75)), behavior: 'smooth' }));
    bar.appendChild(cue);
  }
  const more = content.scrollHeight - content.scrollTop - content.clientHeight > 24;
  const disp = more ? 'inline-flex' : 'none';
  if (cue.style.display !== disp) cue.style.display = disp;
}
function _flBarCueSchedule() { if (!_flBarCueRaf && typeof requestAnimationFrame === 'function') _flBarCueRaf = requestAnimationFrame(_flBarCueUpdate); }
function flBarCueInit() {
  const content = typeof document !== 'undefined' ? document.getElementById('content') : null;
  if (!content || content._flBarCue || typeof MutationObserver === 'undefined') return;
  content._flBarCue = true;
  content.addEventListener('scroll', _flBarCueSchedule, { passive: true });
  window.addEventListener('resize', _flBarCueSchedule);
  new MutationObserver(_flBarCueSchedule).observe(content, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'open'] });
}
if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', flBarCueInit); else flBarCueInit();
}

// App-wide Help & tips modal (both tiers). Launched from the account popup's
// "❓ Help & tips". Tier-aware: shows the cloud-sync section for Pro, an
// upgrade/how-to-move-data section for Free. Deep-links into Settings tabs.
const _KBD_STYLE = 'display:inline-block;padding:1px 6px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--dk-line, #cbd5e1);border-radius:4px;font-family:ui-monospace,Menlo,monospace;font-size:12px;font-weight:600;color:var(--dk-text, #0f172a);box-shadow:0 1px 0 #cbd5e1';
function openHelpModal() {
  const html = _helpHtml();
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.dialog.modal.5538c8dc07", { defaultValue: "Help &amp; tips" }) : ('Help &amp; tips')), html, null, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.dialog.modal.03c4e229c7", { defaultValue: "Got it" }) : ('Got it')));
  // Print sits beside the dismiss in the header (the footer's primary is "Got it").
  // Not .btn-sm: it has to stand the same 34px as the ✕ next to it, which the
  // .modal-header .btn rule gives it.
  try {
    const hdr = document.querySelector('#modal-backdrop .modal-header');
    const close = hdr && hdr.querySelector('.fl-modal-x');
    if (close) {
      const group = document.createElement('div');
      group.style.cssText = 'display:flex;align-items:center;gap:6px;margin-left:auto';
      close.replaceWith(group);
      group.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.html.template.bc8b840331", { defaultValue: "<button class=\"btn btn-secondary btn-print\" onclick=\"helpPrint()\"><img class=\"print-icon\" src=\"icns-svg/actions/printer.svg?v=c22bc95dcb\" alt=\"\"> Print PDF</button>" }) : ('<button class="btn btn-secondary btn-print" onclick="helpPrint()"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> Print PDF</button>'));
      group.appendChild(close);
    }
  } catch (_) {}
}
// Print-friendly copy of Help & tips: same content, links shown as plain text,
// through the shared print-window helper (mobile Print/Done bar etc.).
function helpPrint() {
  const html = _helpHtml();
  const win = flOpenPrintWindow();
  if (!win) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.message.toast.2a7dd29e4b", { defaultValue: "Couldn’t open the print view. Try again." }) : ('Couldn\u2019t open the print view. Try again.'))); return; }
  const ver = (document.getElementById('app-version') || {}).textContent || '';
  const base = (typeof _FMPRINT_CSS === 'string') ? _FMPRINT_CSS : '';   // the app's print-sheet stylesheet
  const logo = `${location.origin}/icns-svg/formlab-logos/logo-black.svg?v=51c613453d`;
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>TTLab — Help &amp; tips</title>
  <style>${base}
    body{max-width:760px;font-size:12.5px;line-height:1.55}
    h4{font-size:13px;margin:16px 0 5px;color:var(--dk-text, #0f172a)} ul{margin:0;padding-left:18px} li{margin:2px 0}
    a{color:var(--dk-text, #1e293b);text-decoration:none} a[href^="http"]:after{content:" (" attr(href) ")";color:var(--dk-muted, #64748b);font-size:11px}
    kbd{font-family:ui-monospace,Menlo,monospace;font-size:11px;border:1px solid var(--dk-line, #cbd5e1);border-radius:4px;padding:0 5px;background:var(--dk-subtle, #f8fafc)}
    h4.help-h4{display:flex;align-items:baseline;gap:6px}
    .help-ico{flex:0 0 auto;opacity:.4;font-size:11px;line-height:1}
    .help-ico img{width:11px;height:11px;vertical-align:-1px}
    table.help-keys{border-collapse:collapse;margin:2px 0 0}
    table.help-keys th{text-align:left;padding:2px 14px 2px 0;font-weight:400;white-space:nowrap;vertical-align:baseline}
    table.help-keys td{padding:2px 0;vertical-align:baseline}
    code{font-family:ui-monospace,Menlo,monospace;font-size:11.5px}
    img.svg-icon{width:13px;height:13px;vertical-align:-2px} .fl-ar{display:inline-block;width:10px;height:10px;vertical-align:-1px}
    .fl-ar:after{content:"→"} .fl-cloud:after{content:"☁"}
  </style></head><body>
    <header class="doc-header">
      <img class="doc-logo" src="${logo}" alt="TTLab">
      <h1>Help &amp; tips</h1>
      <table class="meta"><tr><th>App</th><td>TTLab ${ver}</td></tr><tr><th>Printed</th><td>${flTodayIso()}</td></tr><tr><th>Web</th><td>localhost:60000</td></tr></table>
    </header>
    ${html}
    <footer class="doc-footer">Generated ${new Date().toLocaleString()} · TTLab · © Zotlab.cn</footer>
    <script>setTimeout(()=>{window.print();},400)<\/script></body></html>`);
  win.document.close();
  if (typeof flPreparePrintWindow === 'function') flPreparePrintWindow(win);
}
// Shared bits. The kbd chip and the shortcut table are used by the modal and by
// the print sheet, which has its own stylesheet — so the modal carries inline
// styles and print overrides them, rather than either owning both.
const _KBD = k => '<kbd style="' + _KBD_STYLE + '">' + k + '</kbd>';
const _HELP_KEYS = [
  ['N',              'New entry in the current window'],
  ['/',              'Jump to the search box'],
  ['S',              'Scan a barcode or enter an ID'],
  ['F',              'Send feedback to the developer'],
  ['Esc',            'Close the currently open dialog'],
  ['?',              'Open the hotkeys menu'],
  ['⇧ + click', 'Fast delete a row without confirmation'],
];
function _helpKeyTable() {
  return '<table class="help-keys"><tbody>' +
    _HELP_KEYS.map(([k, what]) =>
      '<tr><th>' + _KBD(k) + '</th><td>' + what + '</td></tr>').join('') +
    '</tbody></table>';
}
// Section headings carry a marker, not an illustration. They were a mix of
// filled SVGs and text glyphs at whatever weight each happened to have, which
// made the icons louder than the headings they sat beside. One size, one
// muted tone, and the label does the work.
function _helpH4(icon, label) {
  return '<h4 class="help-h4">' +
    (icon ? '<span class="help-ico" aria-hidden="true">' + icon + '</span>' : '') +
    label + '</h4>';
}
const _HELP_UL = 'margin:0;padding-left:18px';
const _HELP_A = 'color:var(--primary);cursor:pointer';
const _HELP_CODE = 'font-family:ui-monospace,Menlo,monospace;font-size:12px;background:var(--dk-raised, #f1f5f9);border-radius:4px;padding:1px 5px';
const _c = t => '<code style="' + _HELP_CODE + '">' + t + '</code>';

function _helpHtml() {
  let isPro = false;
  try { isPro = !!(typeof window !== 'undefined' && window.__pro); } catch (_) {}
  const settings = tab => '<a onclick="closeModal();openSettingsModal(\'' + tab + '\')" style="' + _HELP_A + '">Settings <span class="fl-ar fl-ar-e"></span> ' + (tab === 'data' ? 'Data' : 'Account') + '</a>';

  const html =
    '<div style="font-size:13px;color:var(--dk-text-2, #334155);line-height:1.6">' +

      _helpH4('<img src="icns-svg/menu-bar/house.svg?v=894fdd9145" alt="">', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.call.a3a7ebf3b4", { defaultValue: "Resources &amp; getting started" }) : ('Resources &amp; getting started'))) +
      '<ul style="' + _HELP_UL + '">' +
        '<li>Build <strong>ingredients</strong>, craft <strong>formulas</strong>, make <strong>batches</strong>, pull <strong>samples</strong>, and record <strong>test reports</strong> — all in TTLab.</li>' +
        '<li><strong>Load a demo dataset</strong> (' + settings('data') + ') to explore what TTLab does with real data.</li>' +
        '<li><strong>Watch <a href="http://localhost:60000/demos" target="_blank" rel="noopener" style="color:var(--primary)">short demos</a></strong> to see TTLab in action.</li>' +
        '<li>The Dashboard’s <strong><em>“How TTLab fits together”</em></strong> is a map to every section of the process.</li>' +
        (typeof obGuideRestart === 'function'
          ? '<li>The <strong><a onclick="closeModal();obGuideRestart()" style="' + _HELP_A + '">guided first formula</a></strong> and the <strong><a onclick="flOpenTour(\'help\')" style="color:var(--primary);cursor:pointer">TTLab Tour</a></strong> walk the whole loop.</li>'
          : '<li>The <strong>guided first formula</strong> and the <strong><a onclick="flOpenTour(\'help\')" style="color:var(--primary);cursor:pointer">TTLab Tour</a></strong> walk the whole loop.</li>') +
        (typeof obResetFirstRun === 'function'
          ? '<li>Want the welcome screen back? <a onclick="closeModal();obResetFirstRun()" style="' + _HELP_A + '">Show it again</a>.</li>' : '') +
      '</ul>' +

      _helpH4('✦', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.call.eefd9487d8", { defaultValue: "Search &amp; AI assistant" }) : ('Search &amp; AI assistant'))) +
      '<ul style="' + _HELP_UL + '">' +
        '<li>The search box on every list takes free text <em>or</em> a query — ' + _c('status == ‘Approved’ AND cost &lt; 5') + ', or a test parameter such as ' + _c('pH &gt;= 3') + '. Press <strong>ⓘ</strong> in the search bar to learn more.</li>' +
        '<li>The <strong>✦ AI assistant</strong> (the ✦ icon in the bottom-left menu) answers questions about your data in plain language. It runs on your own API key from a provider.</li>' +
        '<li>The <strong>✦ Ask AI</strong> button runs the analysis straight from the data window you have open.</li>' +
      '</ul>' +

      _helpH4('<img src="icns-svg/workspace-files/hard-disk.svg?v=2889c2614c" alt="">',
              (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.call.48020bfaa8", { defaultValue: "Backups &amp; data restores <span style=\"font-weight:400;color:var(--dk-muted, #64748b)\">({{p0}})</span>", p0: settings('data') }) : ('Backups &amp; data restores <span style="font-weight:400;color:var(--dk-muted, #64748b)">(' + settings('data') + ')</span>'))) +
      '<ul style="' + _HELP_UL + '">' +
        '<li><strong>Export</strong> downloads a backup file of this workspace’s data to your local disk.</li>' +
        '<li><strong>Import</strong> replaces the data in place from a restore file, and downloads an automatic backup first.</li>' +
        '<li><strong>Share as file</strong> (any library’s <strong>⋯</strong> menu) downloads the selected record(s) to your local disk.</li>' +
        (isPro
          ? '<li><strong>Wipe all data</strong> erases your whole cloud storage and moves it to Trash, saving a backup in case it was accidental.</li>'
          : '<li><strong>Wipe all data</strong> clears this device, saving a backup in case it was accidental.</li>') +
        '<li>Backups save periodically as you work, and rolling one back is an option in Settings.</li>' +
        '<li>Everything you delete goes to <strong>Trash</strong> — in the sidebar nav.</li>' +
      '</ul>' +

      _helpH4('<span class="fl-cloud"></span>', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.call.236d2893a0", { defaultValue: "Cloud sync, workspaces &amp; labels" }) : ('Cloud sync, workspaces &amp; labels'))) +
      '<ul style="' + _HELP_UL + '">' +
        (isPro
          ? '<li><strong>Invite members</strong> to collaborate in your workspace — as read-only, or read &amp; write.</li>'
          : '<li>On <strong>Pro</strong> you can <strong>invite members</strong> to collaborate in your workspace, as read-only or read &amp; write.</li>') +
        '<li>If data looks out of sync, <strong>Sync to cloud</strong> (' + settings('account') + ') reloads it from the cloud. Otherwise every committed edit uploads on its own.</li>' +
        '<li>Local storage data is reachable from the <strong>workspace button</strong> at the top of the sidebar, or in Settings <span class="fl-ar fl-ar-e"></span> Workspaces.</li>' +
        '<li>If your cloud or local storage is full, TTLab refuses further writes and edits (' + settings('data') + ').</li>' +
        '<li>One device at a time per account — another device on the same account times this one out.</li>' +
        '<li><strong>Connect to MCP</strong> (' + settings('account') + ') lets an AI model read your TTLab workspace. Treat the token like a password.</li>' +
        '<li><strong>Print a barcode</strong> in Code128 or QR for any entry, to reach it with a scanner. Bring up the scan box with ' + _KBD('S') + '.</li>' +
      '</ul>' +

      (isPro ? '' :
        _helpH4('✦', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.call.bc7cc0bfb7", { defaultValue: "Going Pro" }) : ('Going Pro'))) +
        '<ul style="' + _HELP_UL + '">' +
          '<li><strong>Free</strong> keeps everything on this device. <strong>Pro</strong> adds cloud sync and multi-device access, a shared workspace, inventory with lot tracking, a rolling backup history, AI inside your workflows, and MCP access.</li>' +
          '<li>Upgrade from the account menu <span class="fl-ar fl-ar-e"></span> <strong>✦ Upgrade to Pro</strong>.</li>' +
          '<li>To bring Free data into Pro: <strong>Export</strong> here, then <strong>Import</strong> after signing in.</li>' +
        '</ul>') +

      _helpH4('⌨', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.call.0a6865572c", { defaultValue: "Keyboard shortcuts" }) : ('Keyboard shortcuts'))) +
      _helpKeyTable() +

      '<div style="margin-top:18px;padding-top:12px;border-top:1px solid var(--hairline);font-size:12px;color:var(--dk-muted, #64748b)">' +
        '<p style="margin:0"><strong>Questions or comments?</strong> Use the resources above, ' +
        '<a onclick="closeModal();openFeedbackModal()" style="' + _HELP_A + '">send feedback</a> (or ' + _KBD('F') + '), ' +
        'or mail <a href="mailto:support@Zotlab.cn" style="color:var(--primary)">support@Zotlab.cn</a> directly.</p>' +
        '<p style="margin:6px 0 0">' +
          '<a href="http://localhost:60000/demos" target="_blank" rel="noopener" style="color:var(--primary)">Demos</a> · ' +
          '<a href="http://localhost:60000/resources" target="_blank" rel="noopener" style="color:var(--primary)">Guides &amp; resources</a> · ' +
          '<a href="http://localhost:60000" target="_blank" rel="noopener" style="color:var(--primary)">localhost:60000</a>' +
        '</p>' +
      '</div>' +
    '</div>';
  return html;
}

// Send a Free user to the Pro sign-up + checkout funnel (localhost:60000/pro).
// The store is open (soft-launched 2026-06-20); this replaced the old "coming
// soon" modal. The Free shell can't call pro-checkout directly (it never loads
// js/pro/index.js), so /pro/ is the entry point: sign up → welcome → /prowall/
// → Lemon Squeezy checkout.
function openProUpgrade(source) {
  // Optional `source` tags WHERE the upgrade intent came from (e.g. 'backup_nudge',
  // account menu = undefined) so /admin can see which prompt drives Upgrade clicks.
  try { if (window.flTrack) window.flTrack('upgrade_cta_clicked', source ? { source: source } : undefined); } catch (_) {}
  // Signed in already (a Free account): the checkout dialog, right here. No account: /pro/ signs them up first.
  if (window.__supabase && document.body.classList.contains('free-account')) { flProCheckout('upgrade'); return; }
  try { window.location.assign('/pro/'); } catch (_) { window.location.href = '/pro/'; }
}

// ── Pro checkout dialog (Dan, 9 Dec): the paywall, in the app ────────────────────────────────────────
// One button opens Stripe on monthly; the Stripe page offers the switch to yearly (a price upsell set in
// Stripe on each monthly price), so nobody has to pick a plan before they can see the checkout.
//   'upgrade'  a Free account clicked Upgrade: closable.
//   'lapsed'   a Pro account whose subscription ended: blocks the app; resubscribe, or OK (TTLab Free).
//   'waiting'  joined a Team workspace, no seat yet: nothing to buy; check again, Free, or sign out.
// /prowall/ stays as the same thing on its own page, for the sign-in route.
const FL_PRO_FEATS = ['Cloud sync across all your devices', 'Team workspaces & real-time sharing', 'Inventory & lot tracking',
  'AI assistant, advanced DOE, branded exports', 'Document expiry & compliance', 'Formal SPC: control charts & Nelson rules'];
function flProCheckout(mode, opts) {
  opts = opts || {};
  const sb = window.__supabase;
  const blocking = mode !== 'upgrade';
  const tick = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
  const T = {
    upgrade: { title: 'Upgrade to TTLab Pro', sub: 'Add cloud sync, sharing and the Pro tools to your account.', go: 'Continue to checkout' },
    lapsed: { title: 'Your Pro subscription has ended', sub: 'Resubscribe to reopen your Pro workspace.', go: 'Resubscribe' },
    waiting: { title: 'You’ve joined ' + esc(opts.wsName || 'your team’s workspace'),
      sub: 'Before you can open it, the owner or a lab manager gives you a role, which comes with your seat. You don’t pay anything. Ask them if it takes a while.', go: 'Check again' },
  }[mode] || {};
  const buying = mode !== 'waiting';
  const body =
    `<p class="fl-pc-sub">${T.sub}</p>` +
    (opts.email ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.var.7637996123", { defaultValue: "<p class=\"fl-pc-acct\">Signed in as {{p0}}</p>", p0: esc(opts.email) }) : (`<p class="fl-pc-acct">Signed in as ${esc(opts.email)}</p>`)) : '') +
    (buying ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.var.1a4d01f889", { defaultValue: "<ul class=\"fl-pc-feats\">{{p0}}</ul> <div class=\"fl-pc-price\"><b>$99</b><span>/ month</span></div> <p class=\"fl-pc-note\">Or $83.25/mo on the annual plan ($999 billed yearly).</p>", p0: FL_PRO_FEATS.map((f) => `<li>${tick}<span>${esc(f)}</span></li>`).join('') }) : (`<ul class="fl-pc-feats">${FL_PRO_FEATS.map((f) => `<li>${tick}<span>${esc(f)}</span></li>`).join('')}</ul>
      <div class="fl-pc-price"><b>$99</b><span>/ month</span></div>
      <p class="fl-pc-note">Or $83.25/mo on the annual plan ($999 billed yearly).</p>`)) : '') +
    (mode === 'lapsed' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.var.31242f828e", { defaultValue: "<p class=\"fl-pc-safe\"><strong>Your data is safe.</strong> Nothing has been deleted. TTLab Free still opens the formulas on this device, and resubscribing restores cloud sync and sharing.</p>" }) : ('<p class="fl-pc-safe"><strong>Your data is safe.</strong> Nothing has been deleted. TTLab Free still opens the formulas on this device, and resubscribing restores cloud sync and sharing.</p>')) : '') +
    '<p class="fl-pc-err" role="alert"></p>';
  const el = document.createElement('div');
  el.className = 'modal-backdrop fl-pc-backdrop';
  el.id = blocking ? 'fl-paywall-backdrop' : 'modal-backdrop';   // the wall's own id: Esc and closeModal() never take it down
  el.innerHTML = `<div class="modal narrow fl-pc" role="dialog" aria-modal="true" aria-labelledby="fl-pc-title" onclick="event.stopPropagation()">
      <div class="modal-header"><h3 id="fl-pc-title">${T.title}</h3>${blocking ? '' : FL_MODAL_X}</div>
      <div class="modal-body">${body}</div>
      <div class="modal-footer">
        ${mode === 'waiting' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.html.template.7f95ed3f60", { defaultValue: "<button class=\"btn btn-link fl-pc-out\" type=\"button\">Sign out</button><span class=\"fl-pc-gap\"></span><button class=\"btn btn-secondary fl-pc-free\" type=\"button\">Use TTLab Free meanwhile</button>" }) : ('<button class="btn btn-link fl-pc-out" type="button">Sign out</button><span class="fl-pc-gap"></span><button class="btn btn-secondary fl-pc-free" type="button">Use TTLab Free meanwhile</button>'))
          : mode === 'lapsed' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.html.template.040f343875", { defaultValue: "<button class=\"btn btn-secondary fl-pc-free\" type=\"button\">OK</button>" }) : ('<button class="btn btn-secondary fl-pc-free" type="button">OK</button>'))   /* OK = carry on in TTLab Free (Dan, 9 Dec); no Sign out here */
          : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.html.template.754e56a18f", { defaultValue: "<button class=\"btn btn-secondary\" type=\"button\" onclick=\"closeModal()\">Not now</button>" }) : ('<button class="btn btn-secondary" type="button" onclick="closeModal()">Not now</button>'))}
        <button class="btn btn-primary fl-pc-go" type="button">${T.go}</button>
      </div></div>`;
  if (!blocking) el.addEventListener('click', (e) => { if (e.target === el) closeModal(); });
  document.getElementById(el.id)?.remove();
  document.body.appendChild(el);
  const $ = (s) => el.querySelector(s);
  const err = (m) => { $('.fl-pc-err').textContent = m || ''; };
  const toFree = () => {
    try { document.cookie = 'fv_tier=free; Max-Age=31536000; Path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : ''); } catch (_) {}
    location.replace('/?welcome=free');
  };
  $('.fl-pc-go').addEventListener('click', async () => {
    if (mode === 'waiting') {   // back through the Pro route, which re-checks the seat
      try { document.cookie = 'fv_tier=pro; Max-Age=31536000; Path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : ''); } catch (_) {}
      location.replace('/'); return;
    }
    err('');
    try { if (window.flTrack) window.flTrack('pro_checkout_clicked', { source: 'app_' + mode, plan: 'monthly' }); } catch (_) {}
    const btn = $('.fl-pc-go'); const label = btn.textContent;
    btn.disabled = true; btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.text.assigned.5256c3d4b3", { defaultValue: "Opening checkout…" }) : ('Opening checkout…'));
    try {
      if (!sb || !sb.functions) throw new Error('billing unavailable');
      const r = await sb.functions.invoke('pro-checkout', { body: { plan: 'monthly' } });
      if (r.error) throw r.error;
      const d = r.data || {};
      if (d.error === 'already_subscribed') {
        try { document.cookie = 'fv_tier=pro; Max-Age=31536000; Path=/; SameSite=Lax'; } catch (_) {}
        location.replace('/'); return;
      }
      if (!d.url) throw new Error('no checkout link');
      location.href = d.url;
    } catch (e) {
      btn.disabled = false; btn.textContent = label;
      err('Could not open checkout: ' + ((e && e.message) || 'try again') + '. Contact support@Zotlab.cn.');
    }
  });
  if (blocking) {
    $('.fl-pc-free').addEventListener('click', (e) => { e.target.disabled = true; e.target.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.text.assigned.a5132e4232", { defaultValue: "Switching…" }) : ('Switching…')); toFree(); });
    $('.fl-pc-out')?.addEventListener('click', async () => {
      try { if (sb) await sb.auth.signOut({ scope: 'local' }); } catch (_) {}
      try { localStorage.removeItem('fv_has_session'); } catch (_) {}
      try { document.cookie = 'fv_tier=; Max-Age=0; Path=/; SameSite=Lax'; } catch (_) {}
      location.replace('/signin/');
    });
  }
  setTimeout(() => { try { $('.fl-pc-go').focus(); } catch (_) {} }, 0);
}
// The wall for a signed-in account with no paid workspace (js/pro/index.js proShowPaywall): the same routing
// /prowall/ does, then the dialog. Entitled after all → reload. A seatless Team invitee → 'waiting'. Never paid →
// the Free app, still signed in. Ever paid → 'lapsed'. Any check that fails falls through to the next, as there.
async function flProWall() {
  const sb = window.__supabase;
  let session = null;
  try { session = sb && (await sb.auth.getSession())?.data?.session || null; } catch (_) {}
  if (!session?.user) { location.replace('/signin/'); return; }
  const email = session.user.email;
  try {
    const { data, error } = await sb.rpc('caller_is_entitled');
    if (!error && data === true) { try { document.cookie = 'fv_tier=pro; Max-Age=31536000; Path=/; SameSite=Lax'; } catch (_) {} location.replace('/'); return; }
  } catch (_) {}
  try {
    const { data: mem } = await sb.from('workspace_members').select('workspace_id, role, workspaces(name, tier)').eq('user_id', session.user.id);
    const team = (mem || []).filter((m) => m.role !== 'owner' && m.workspaces && ['team', 'enterprise', 'trial'].includes(m.workspaces.tier));
    for (const m of team) {
      const { data: seat, error } = await sb.rpc('fl_seat_here', { p_ws: m.workspace_id });
      if (!error && !seat) {
        try { if (window.flTrack) window.flTrack('prowall_route', { route: 'team-waiting' }); } catch (_) {}
        flProCheckout('waiting', { email, wsName: m.workspaces.name }); return;
      }
    }
  } catch (_) {}
  try {
    const { data, error } = await sb.rpc('caller_ever_paid');
    if (!error && data === false) {
      try { if (window.flTrack) window.flTrack('prowall_route', { route: 'free' }); } catch (_) {}
      try { document.cookie = 'fv_tier=free; Max-Age=31536000; Path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : ''); } catch (_) {}
      location.replace('/?welcome=free'); return;
    }
  } catch (_) {}
  try { document.cookie = 'fv_tier=pro; Max-Age=31536000; Path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : ''); } catch (_) {}
  try { if (window.flTrack) window.flTrack('prowall_route', { route: 'lapsed' }); } catch (_) {}
  flProCheckout('lapsed', { email });
}
if (typeof window !== 'undefined') { window.flProCheckout = flProCheckout; window.flProWall = flProWall; }

function closeModal() {
  const el = document.getElementById('modal-backdrop');
  if (el) el.remove();
  try { if (typeof flComboClose === 'function') flComboClose(); } catch (_) {}   // a suggestion list left open by one of its fields
  // Fire onCancel when the modal closes without a successful save. The
  // _modalSubmitted flag is set in submitModal AFTER the save callback
  // returns non-false, so a validation-failure return false leaves
  // _modalSubmitted falsy and onCancel still WOULD fire — but
  // submitModal also early-returns before reaching closeModal in that
  // case (modal stays open), so we never get here. The only paths into
  // closeModal with onCancel set + submitted false are Cancel button,
  // ✕ Close button, and backdrop click — all real cancellations.
  if (!_modalSubmitted && _modalOnCancel) {
    const cb = _modalOnCancel;
    _modalOnCancel = null;
    cb();
  }
}

function submitModal() {
  // Refused in a read-only tab: the form stays open, with what was typed, and
  // "Edit in this tab" on it (db.js 37s). Saving here would write this tab's
  // older copy over the editing tab's changes.
  if (_modalCallback && typeof flTabIsEditor === 'function' && !flTabIsEditor()) {
    if (typeof _flModalNotes === 'function') _flModalNotes(true);
    const n = document.querySelector('#modal-backdrop .fl-ro-note');
    if (n) { n.classList.remove('fl-flash'); void n.offsetWidth; n.classList.add('fl-flash'); }
    return;
  }
  // A teammate saved this record after the form opened (edit-watch.js, 11t):
  // Save waits for "Take theirs" or "Keep mine".
  if (_modalCallback && typeof flEditConflictPending === 'function' && flEditConflictPending()) return;
  if (_modalCallback) {
    const _ew = typeof flEditWatchSaving === 'function' ? flEditWatchSaving() : null;   // the record this save writes (18n)
    const result = _modalCallback();
    if (result === false) return;  // validation failure <span class="fl-ar fl-ar-e"></span> modal stays open
    if (_ew && typeof flEditWatchSaved === 'function') flEditWatchSaved(_ew, result);
  }
  // Mark submitted BEFORE closeModal so the closeModal's onCancel check
  // sees a successful save and skips firing the cancel callback.
  _modalSubmitted = true;
  _modalOnCancel = null;
  closeModal();
}

// ============================================================
// CONFIRM DATA ACTION (modal-based confirm + type-to-confirm)
// ------------------------------------------------------------
// Native confirm()/prompt() are unreliable in the embedded webview, so
// destructive / data-management flows (wipe, reset, demo loaders) use this
// in-app modal instead. Pass `confirmWord` (e.g. 'RESET' / 'LOAD') to gate
// the action behind an exact-match type-to-confirm; omit it for a simple
// confirm. `onConfirm` runs once the user confirms.
function confirmDataAction(opts) {
  const o = opts || {};
  const title = o.title || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.var.0757764d6a", { defaultValue: "Confirm" }) : ('Confirm'));
  const message = o.message || '';
  const confirmWord = o.confirmWord || null;
  const confirmLabel = o.confirmLabel || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.var.0757764d6a", { defaultValue: "Confirm" }) : ('Confirm'));
  const danger = !!o.danger;
  const onConfirm = o.onConfirm;
  // Optional third choice: a secondary action button between Cancel and the
  // primary (e.g. "Add a copy" beside "Remove & reload"). Never gated.
  const secondaryLabel = o.secondaryLabel || null;
  const onSecondary = o.onSecondary || null;
  // cooldownMs: instead of a retype, disable the confirm button and count it down
  // (e.g. 5s) so the user reads the warning before acting. Overrides confirmWord.
  const cooldownMs = o.cooldownMs || 0;
  // ackLabel: gate the confirm behind an "I understand" CHECKBOX (must be ticked)
  // — the one consistent gate for large bulk deletes (replaces the old mix of
  // type-to-confirm + bespoke per-view checkboxes). cooldownMs / confirmWord take
  // precedence, so it's ignored when either is set.
  const ackLabel = (!cooldownMs && !confirmWord && o.ackLabel) ? o.ackLabel : null;
  // optionLabel: an OPTION checkbox, not a gate — it never disables the confirm,
  // and its ticked state is handed to onConfirm(checked). For a destructive
  // action with an obvious follow-on ("also take its stock back out of on
  // hand"), pre-ticked and inside the same dialog beats a second modal or, as
  // before, no affordance at all. Independent of ackLabel, which gates.
  const optionLabel = o.optionLabel || null;
  const optionChecked = o.optionChecked !== false;
  // cancelLabel: rename Cancel when staying put is the answer ("Stay here").
  // quiet: the confirm is NOT the recommended path (an "Open anyway"), so it
  // drops the blue fill and nothing in the footer pulls the eye.
  const cancelLabel = o.cancelLabel || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.var.c70f9f4b09", { defaultValue: "Cancel" }) : ('Cancel'));
  const quiet = !!o.quiet;
  const _gated = cooldownMs || confirmWord || ackLabel;

  document.getElementById('confirm-action-backdrop')?.remove();
  const el = document.createElement('div');
  el.className = 'modal-backdrop';
  el.id = 'confirm-action-backdrop';
  // The confirm look (Dec 2026): the question is the title, naming the item; the
  // body is a short muted line on what happens; no × (Cancel and Esc close it);
  // a danger confirm is solid red. Long messages (an account delete, a demo
  // replace) get the wider box.
  const _plain = String(message).replace(/<[^>]*>/g, '');
  const _wide = !o.dlg && (o.wide || _plain.length > 360);   // dlg: the short-dialog look (filled field, gray Cancel)
  const _cdRing = (n) => `<span class="fl-cd-ring run" style="--fl-cd-ms:${n * 1000}ms" aria-hidden="true"><svg viewBox="0 0 18 18"><circle class="trk" cx="9" cy="9" r="8"/><circle class="arc" cx="9" cy="9" r="8"/></svg><b>${n}</b></span>`;
  el.innerHTML = `
    <div class="modal fl-confirm${_wide ? ' fl-confirm-wide' : ''}${o.dlg ? ' fl-dlg' : ''}" role="alertdialog" aria-modal="true" aria-labelledby="confirm-action-title" onclick="event.stopPropagation()">
      <div class="modal-header">
        <h3 id="confirm-action-title">${title}</h3>
      </div>
      <div class="modal-body">
        ${message ? `<div class="fl-confirm-msg">${message}</div>` : ''}
        ${(confirmWord && !cooldownMs) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.html.template.0a5e97228d", { defaultValue: "<div style=\"margin-top:14px\"> <label style=\"font-size:12.5px;color:var(--text-muted)\">Type <strong>{{p0}}</strong> {{p1}}</label> <input id=\"confirm-action-input\" autocomplete=\"off\" placeholder=\"{{p2}}\" style=\"width:100%;margin-top:6px;padding:9px 12px;border:1px solid var(--border);border-radius:10px;font-size:13.5px\" oninput=\"_syncConfirmActionBtn('{{p3}}')\" onkeydown=\"if(event.key==='Enter'){event.preventDefault();document.getElementById('confirm-action-go')?.click();}\"> </div>", p0: confirmWord, p1: o.dlg ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.html.template.46eb0f5199", { defaultValue: "to continue" }) : ('to continue')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.html.template.dc5e9607f0", { defaultValue: "to confirm:" }) : ('to confirm:')), p2: confirmWord, p3: confirmWord }) : (`
          <div style="margin-top:14px">
            <label style="font-size:12.5px;color:var(--text-muted)">Type <strong>${confirmWord}</strong> ${o.dlg ? 'to continue' : 'to confirm:'}</label>
            <input id="confirm-action-input" autocomplete="off" placeholder="${confirmWord}"
                   style="width:100%;margin-top:6px;padding:9px 12px;border:1px solid var(--border);border-radius:10px;font-size:13.5px"
                   oninput="_syncConfirmActionBtn('${confirmWord}')"
                   onkeydown="if(event.key==='Enter'){event.preventDefault();document.getElementById('confirm-action-go')?.click();}">
          </div>`)) : ''}
        ${optionLabel ? `
          <label class="fl-check-label" style="display:flex;align-items:flex-start;gap:8px;margin-top:14px;font-size:13px;cursor:pointer;color:var(--text)">
            <input type="checkbox" id="confirm-action-option" ${optionChecked ? 'checked' : ''} style="width:16px;height:16px;cursor:pointer;flex:0 0 auto;margin-top:1px">
            <span>${optionLabel}</span>
          </label>` : ''}
        ${ackLabel ? `
          <label class="fl-check-label" style="display:flex;align-items:flex-start;gap:8px;margin-top:14px;font-size:13px;cursor:pointer;color:var(--text)">
            <input type="checkbox" id="confirm-action-ack" style="width:16px;height:16px;cursor:pointer;flex:0 0 auto;margin-top:1px" oninput="_syncConfirmActionAck()">
            <span>${ackLabel}</span>
          </label>` : ''}
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" id="confirm-action-cancel" onclick="_closeConfirmAction()">${cancelLabel}</button>
        ${secondaryLabel ? `<button id="confirm-action-secondary" class="btn btn-secondary">${secondaryLabel}</button>` : ''}
        <button id="confirm-action-go" class="btn ${danger ? 'btn-danger fl-confirm-danger' : quiet ? 'btn-secondary' : 'btn-primary'}"
                ${_gated ? 'disabled style="opacity:.5;cursor:not-allowed"' : ''}>${confirmLabel}${cooldownMs ? _cdRing(Math.ceil(cooldownMs/1000)) : ''}</button>
      </div>
    </div>`;
  // Same backdrop-drag guard as showModal/promptModal: close only when the press
  // started on the backdrop, not when a text-selection drag ends there.
  let _caDown = null;
  el.addEventListener('mousedown', e => { _caDown = e.target; });
  el.addEventListener('click', e => { if (e.target === el && _caDown === el) _closeConfirmAction(); });
  document.body.appendChild(el);
  const _goBtn = el.querySelector('#confirm-action-go');
  // Cooldown countdown: keep the confirm disabled for N seconds so the warning is
  // actually read, then enable it.
  if (cooldownMs) {
    let _left = Math.ceil(cooldownMs / 1000);
    const _ring = _goBtn.querySelector('.fl-cd-ring'), _num = _ring && _ring.querySelector('b');
    const _tick = setInterval(() => {
      _left--;
      if (_left <= 0) {
        clearInterval(el._cdTimer); el._cdTimer = null;
        _goBtn.disabled = false; _goBtn.style.opacity = ''; _goBtn.style.cursor = '';
        if (_ring) { _ring.classList.add('done'); setTimeout(() => _ring.remove(), 220); }
      } else if (_num) { _num.textContent = _left; }
    }, 1000);
    el._cdTimer = _tick;   // cleared in _closeConfirmAction
  }
  _goBtn.addEventListener('click', () => {
    if (cooldownMs && _goBtn.disabled) return;
    if (confirmWord && !cooldownMs) {
      const v = (document.getElementById('confirm-action-input')?.value || '').trim();
      if (v !== confirmWord) return;
    }
    if (ackLabel && !document.getElementById('confirm-action-ack')?.checked) return;
    // Read the option BEFORE closing — _closeConfirmAction removes the backdrop,
    // so the checkbox is gone by the time onConfirm runs.
    const _opt = optionLabel ? !!document.getElementById('confirm-action-option')?.checked : false;
    _closeConfirmAction();
    try { if (typeof onConfirm === 'function') onConfirm(_opt); }
    catch (e) { console.error(e); toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.message.toast.1c7b056809", { defaultValue: "Action failed: {{p0}}", p0: e?.message || e }) : ('Action failed: ' + (e?.message || e)))); }
  });
  if (secondaryLabel) {
    el.querySelector('#confirm-action-secondary')?.addEventListener('click', () => {
      _closeConfirmAction();
      try { if (typeof onSecondary === 'function') onSecondary(); }
      catch (e) { console.error(e); toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.message.toast.1c7b056809", { defaultValue: "Action failed: {{p0}}", p0: e?.message || e }) : ('Action failed: ' + (e?.message || e)))); }
    });
  }
  // Focus: a field the dialog asks you to fill (type-to-confirm, or one in the message such as
  // a workflow's Reason); otherwise Cancel, so Enter never deletes by surprise.
  requestAnimationFrame(() => (document.getElementById('confirm-action-input')
    || el.querySelector('.fl-confirm-msg input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]), .fl-confirm-msg textarea')
    || document.getElementById('confirm-action-cancel'))?.focus());
}

function _closeConfirmAction() {
  const el = document.getElementById('confirm-action-backdrop');
  if (el && el._cdTimer) { clearInterval(el._cdTimer); el._cdTimer = null; }
  el?.remove();
}

function _syncConfirmActionBtn(word) {
  const btn = document.getElementById('confirm-action-go');
  const v = (document.getElementById('confirm-action-input')?.value || '').trim();
  if (!btn) return;
  const ok = v === word;
  btn.disabled = !ok;
  btn.style.opacity = ok ? '' : '.5';
  btn.style.cursor = ok ? '' : 'not-allowed';
}

// Checkbox-ack twin of _syncConfirmActionBtn — enable the confirm once ticked.
function _syncConfirmActionAck() {
  const btn = document.getElementById('confirm-action-go');
  const ok = !!document.getElementById('confirm-action-ack')?.checked;
  if (!btn) return;
  btn.disabled = !ok;
  btn.style.opacity = ok ? '' : '.5';
  btn.style.cursor = ok ? '' : 'not-allowed';
}

// The two delete notes. A bulk delete that goes to Trash has no gate (it can be
// undone); the count is on the button. Only a bulk PERMANENT delete of 10 or more
// (Empty Trash) holds its button 3 s (cooldownMs, the countdown ring).
const DELETE_NOTE_TRASH = 'You can recover this in Trash.';
const DELETE_NOTE_PERMANENT = "This can't be undone.";

// ============================================================
// CONFIRM DELETE
// ============================================================
function confirmDelete(type, id, label, ev) {
  // flKeepScroll re-renders in place without snapping the list back to the top.
  const k = (fn) => (typeof flKeepScroll === 'function') ? flKeepScroll(fn) : fn();
  const doDelete = () => {
    if (type === 'formulation')      { deleteFormulation(id); k(renderFormulations); }
    else if (type === 'ingredient')  { deleteIngredient(id);  k(renderIngredients); }
    else if (type === 'batch')       { deleteBatch(id);       k(renderBatches); }
    else if (type === 'sample')      { deleteSample(id);      k(renderSamples); }
    else if (type === 'template')    { deleteTemplate(id);    k(renderTemplates); }
    else if (type === 'project')     { deleteProject(id);     k(renderProjects); }
    // testResult was reachable from the test-report card menu but had no branch
    // here — the confirm dialog ran and deleted nothing. Now handled.
    else if (type === 'testResult')  { deleteTestResult(id);  k(renderTesting); }
  };

  // An ingredient in use (in a formula, or with lots / stock) gets the same
  // "This also affects" list as its detail page and the bulk delete (35k). The
  // row ⋮ / card ✕ Delete used to say only "moves it to Trash".
  const imp = (type === 'ingredient' && typeof _ingDeleteImpact === 'function') ? _ingDeleteImpact([id]) : null;
  // A formula other records depend on (parents, batches, samples) counts too (35m).
  const cascadeMsg = (type === 'formulation' && typeof _formulaDeleteCascadeMsg === 'function') ? _formulaDeleteCascadeMsg(id) : '';
  // A batch: samples, derived batches, blends, stock it would give back, finished goods (35o).
  const bimp = (type === 'batch' && typeof _batchDeleteImpact === 'function') ? _batchDeleteImpact([id])
    : (type === 'sample' && typeof _sampleDeleteImpact === 'function') ? _sampleDeleteImpact([id])   // a sample: reports + files, stock, blends, batch (35p)
    : (type === 'testResult' && typeof _testDeleteFilesLine === 'function' && _testDeleteFilesLine([id])) ? { lines: [_testDeleteFilesLine([id])], inUse: true }   // a report's files (35p)
    : (type === 'project' && typeof _projectDeleteImpact === 'function') ? _projectDeleteImpact([id])   // its formulas (35r)
    : (type === 'template' && typeof _templateDeleteImpact === 'function') ? _templateDeleteImpact([id]) : null;   // its reports (35z)
  const inUse = !!(imp && (imp.forms || imp.lots || imp.stocked)) || !!cascadeMsg || !!(bimp && bimp.inUse);

  // Fast delete: Shift+click the row ⋮ Delete skips the confirmation. Safe
  // because every delete goes to Trash (reversible) — see doDelete → _trashPush.
  // Not for an ingredient in use: formulas lose it and its stock goes to Trash,
  // which deserves the one look the confirmation gives.
  if (ev && ev.shiftKey && !inUse) {
    doDelete();
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.message.toast.4e24015838", { defaultValue: "Deleted \"{{p0}}\" → Trash", p0: label }) : (`Deleted "${label}" → Trash`)));
    return;
  }

  // Every type goes through _trashPush in db.js — copy now reflects
  // that reversibility (was misleadingly "cannot be undone").
  const base = 'You can recover this in Trash.';
  let message = base;
  // Formula-specific cascade: sub-formula parents + batches + samples
  // that reference this formula all degrade until it's restored. The
  // _formulaDeleteCascadeMsg helper (defined in formulations.js) is
  // also used by the detail-page deleteFormulationAndBack — single
  // source of truth so the two confirm paths can't drift.
  if (cascadeMsg) message = `${base}\n\n${cascadeMsg}`;
  if (bimp && bimp.lines.length) message = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.var.8224383cc0", { defaultValue: "{{p0}} This also affects: {{p1}}", p0: base, p1: bimp.lines.join('\n') }) : (`${base}\n\nThis also affects:\n${bimp.lines.join('\n')}`));
  if (imp) {
    const lines = [imp.formLine, imp.stockLine, imp.sourceLine].filter(Boolean);
    if (lines.length) message = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.var.8224383cc0", { defaultValue: "{{p0}} This also affects: {{p1}}", p0: base, p1: lines.join('\n') }) : (`${base}\n\nThis also affects:\n${lines.join('\n')}`));
  }
  confirmDataAction({ title: `Delete "${esc(label)}"?`, message, confirmLabel: 'Delete', danger: true, onConfirm: doDelete });
}

// ============================================================
// PROMPT MODAL (text-input replacement for native prompt())
// ------------------------------------------------------------
// Native prompt() returns null in the embedded webview, so single-value
// text inputs (rename, label, etc.) use this instead. onSubmit(value) runs
// with the trimmed value when the user confirms; cancelling does nothing.
function promptModal(opts) {
  const o = opts || {};
  const title = o.title || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.ui.var.494bc81651", { defaultValue: "Enter a value" }) : ('Enter a value'));
  const message = o.message || '';
  const defaultValue = o.defaultValue != null ? String(o.defaultValue) : '';
  const placeholder = o.placeholder || '';
  const confirmLabel = o.confirmLabel || 'OK';
  const required = o.required !== false; // default: non-empty required
  const onSubmit = o.onSubmit;
  // onCancel (optional): runs when the dialog closes without a submit (Cancel, ✕, a click outside).
  // A prompt still open is cancelled properly (its onCancel runs), not just removed.
  if (document.getElementById('prompt-modal-backdrop')) _closePromptModal();
  _promptOnCancel = typeof o.onCancel === 'function' ? o.onCancel : null;
  const el = document.createElement('div');
  el.className = 'modal-backdrop';
  el.id = 'prompt-modal-backdrop';
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.html.template.1af681befb", { defaultValue: "<div class=\"modal\" onclick=\"event.stopPropagation()\"> <div class=\"modal-header\"> <h3>{{p0}}</h3> {{p1}} </div> <div class=\"modal-body\"> {{p2}} <input id=\"prompt-modal-input\" {{p3}} placeholder=\"{{p4}}\" style=\"width:100%;padding:9px 12px;border:1px solid var(--border);border-radius:10px;font-size:13.5px\" onkeydown=\"if(event.key==='Enter'){event.preventDefault();document.getElementById('prompt-modal-go')?.click();}\"> </div> <div class=\"modal-footer\"> <button class=\"btn btn-secondary\" onclick=\"_closePromptModal()\">Cancel</button> <button id=\"prompt-modal-go\" class=\"btn btn-primary\">{{p5}}</button> </div> </div>", p0: title, p1: flModalX('_closePromptModal()'), p2: message ? `<div style="white-space:pre-wrap;font-size:13px;line-height:1.6;color:var(--text);margin-bottom:10px">${message}</div>` : '', p3: o.secret ? 'type="password" autocomplete="new-password" spellcheck="false" data-lpignore="true" data-1p-ignore' : 'autocomplete="off"', p4: placeholder.replace(/"/g,'&quot;'), p5: confirmLabel }) : (`
    <div class="modal" onclick="event.stopPropagation()">
      <div class="modal-header">
        <h3>${title}</h3>
        ${flModalX('_closePromptModal()')}
      </div>
      <div class="modal-body">
        ${message ? `<div style="white-space:pre-wrap;font-size:13px;line-height:1.6;color:var(--text);margin-bottom:10px">${message}</div>` : ''}
        <input id="prompt-modal-input" ${o.secret ? 'type="password" autocomplete="new-password" spellcheck="false" data-lpignore="true" data-1p-ignore' : 'autocomplete="off"'} placeholder="${placeholder.replace(/"/g,'&quot;')}"
               style="width:100%;padding:9px 12px;border:1px solid var(--border);border-radius:10px;font-size:13.5px"
               onkeydown="if(event.key==='Enter'){event.preventDefault();document.getElementById('prompt-modal-go')?.click();}">
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" onclick="_closePromptModal()">Cancel</button>
        <button id="prompt-modal-go" class="btn btn-primary">${confirmLabel}</button>
      </div>
    </div>`));
  // Close only when both mousedown AND mouseup land on the backdrop — otherwise
  // dragging a text selection out of the input (mouseup on backdrop) fires a
  // click on the backdrop and closes the dialog. (Same fix as showModal.)
  let _pmDown = null;
  el.addEventListener('mousedown', e => { _pmDown = e.target; });
  el.addEventListener('click', e => { if (e.target === el && _pmDown === el) _closePromptModal(); });
  document.body.appendChild(el);
  const input = el.querySelector('#prompt-modal-input');
  input.value = defaultValue;
  // secret (an API key): once typed it can't be copied, cut, dragged out or read back (no context menu either).
  if (o.secret) ['copy', 'cut', 'dragstart', 'contextmenu'].forEach(t => input.addEventListener(t, e => e.preventDefault()));
  el.querySelector('#prompt-modal-go').addEventListener('click', () => {
    const v = (input.value || '').trim();
    // Empty: said in words under the field, not only a red border (17 Nov: an empty reason for change did nothing visible).
    if (required && !v) {
      input.focus(); input.style.borderColor = '#dc2626';
      if (!input.parentNode.querySelector('.prompt-required')) {
        const n = document.createElement('div'); n.className = 'prompt-required'; n.setAttribute('role', 'alert');
        n.textContent = o.requiredMsg || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.text.assigned.c8df87d75b", { defaultValue: "This can’t be empty." }) : ('This can’t be empty.')); input.insertAdjacentElement('afterend', n);
        input.addEventListener('input', () => { n.remove(); input.style.borderColor = ''; }, { once: true });
      }
      return;
    }
    _promptOnCancel = null;
    _closePromptModal();
    try { if (typeof onSubmit === 'function') onSubmit(v); }
    catch (e) { console.error(e); toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.message.toast.1c7b056809", { defaultValue: "Action failed: {{p0}}", p0: e?.message || e }) : ('Action failed: ' + (e?.message || e)))); }
  });
  requestAnimationFrame(() => { input.focus(); input.select(); });
}

let _promptOnCancel = null;
function _closePromptModal() {
  document.getElementById('prompt-modal-backdrop')?.remove();
  const cb = _promptOnCancel; _promptOnCancel = null;
  if (cb) { try { cb(); } catch (e) { console.error(e); } }
}

// ============================================================
// Button busy-state helper
// ============================================================
// Usage:  var done = btnBusy(btn, 'Saving…');
//         try { await work(); } finally { done(); }
// Disables the button, replaces its content with a spinner + label,
// locks its width so the layout doesn't jump, then restores everything
// when done() is called.
function _escBtnLabel(s) { return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function btnBusy(btn, label) {
  if (!btn) return function () {};
  var origHTML    = btn.innerHTML;
  var origDisabled = btn.disabled;
  var origMinWidth = btn.style.minWidth;
  btn.style.minWidth = btn.offsetWidth + 'px';
  btn.disabled = true;
  btn.innerHTML = '<span class="fl-spinner"></span>' + _escBtnLabel(label || '');
  return function () {
    btn.disabled    = origDisabled;
    btn.innerHTML   = origHTML;
    btn.style.minWidth = origMinWidth;
  };
}
window.btnBusy = btnBusy;

// ============================================================
// Full-screen busy overlay (for heavy synchronous work)
// ============================================================
// Usage:  busyOverlay('Loading…', () => heavyWork());
// Paints a dimmed overlay + spinner, then runs `work` on the next frame
// so the browser can actually render the spinner before the main thread
// blocks. Hides the overlay when `work` resolves/returns (handles both
// sync functions and promises). Returns the work's result.
function showBusyOverlay(label) {
  var el = document.getElementById('fl-busy-overlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'fl-busy-overlay';
    document.body.appendChild(el);
  }
  el.innerHTML = '<div class="fl-busy-card"><span class="fl-spinner fl-spinner-lg"></span>'
    + '<span class="fl-busy-label"></span></div>';
  el.querySelector('.fl-busy-label').textContent = label || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.modals.text.assigned.c657bc42aa", { defaultValue: "Loading…" }) : ('Loading…'));
  el.style.display = 'flex';
  return el;
}
function hideBusyOverlay() {
  var el = document.getElementById('fl-busy-overlay');
  if (el) el.style.display = 'none';
}
function busyOverlay(label, work) {
  showBusyOverlay(label);
  return new Promise(function (resolve, reject) {
    // Getting the overlay actually ON SCREEN before the main thread blocks is
    // the whole point — and it's surprisingly finicky. requestAnimationFrame
    // fires BEFORE paint, and microtasks (Promise.then) flush before paint too,
    // so scheduling the work in either runs it before the spinner is ever
    // drawn. The reliable combo: rAF (gets us into a frame) → setTimeout
    // (macrotask, runs AFTER that frame's layout+paint completes). A small
    // delay also lets the CSS spin animation tick at least once.
    requestAnimationFrame(function () {
      setTimeout(function () {
        var r;
        try { r = work(); } catch (e) { hideBusyOverlay(); reject(e); return; }
        Promise.resolve(r)
          .then(function (v) { hideBusyOverlay(); resolve(v); })
          .catch(function (e) { hideBusyOverlay(); reject(e); });
      }, 40);
    });
  });
}
window.showBusyOverlay = showBusyOverlay;
window.hideBusyOverlay = hideBusyOverlay;
window.busyOverlay = busyOverlay;

// ── A dialog holds still once you start using it (18w — Jun, 2026-10-08) ─────
// Dialogs are centred in the window, so a hint or warning appearing under a
// field ("＋ New supplier…", "⚠ Did you mean…") made the dialog taller, it
// re-centred, and every row — the field being typed in, and its open ▾ list —
// jumped up by half the new height. Now:
//   • while it loads it stays centred (content arriving late still centres);
//   • from the first key, click or edit inside it, its top is held where it
//     is: later content grows it DOWNWARD only, and it moves up only as far as
//     it must to stay on screen (it never jumps for a shorter one);
//   • a window resize lets it centre again.
// Every dialog shares .modal-backdrop > .modal, whichever code opened it.
// The new top for a held dialog: keep `top`, unless the bottom would run past
// the window, then the least move up that fits (never above the padding).
function _flSteadyTop(top, height, viewH, pad) {
  const maxTop = viewH - pad - height;
  return Math.max(pad, Math.min(top, maxTop));
}
(function _flModalSteady() {
  if (typeof document === 'undefined' || typeof ResizeObserver === 'undefined') return;
  const PAD = 16;
  const ro = new ResizeObserver(entries => {
    for (const en of entries) {
      const m = en.target;
      if (!m.isConnected || m.dataset.flSteady !== '1') { ro.unobserve(m); continue; }
      const top = parseFloat(m.dataset.flTop) || PAD;
      const next = _flSteadyTop(top, m.getBoundingClientRect().height, window.innerHeight, PAD);
      if (Math.abs(next - top) > 0.5) { m.dataset.flTop = String(next); m.style.marginTop = (next - (parseFloat(m.dataset.flPad) || 0)) + 'px'; }
    }
  });
  function hold(m) {
    if (!m || m.dataset.flSteady === '1') return;
    const bd = m.parentElement;
    if (!bd || !bd.classList.contains('modal-backdrop')) return;
    // Where it sits at rest: offsetTop ignores the rise animation, so a key pressed while it is still arriving holds it in the right place.
    const top = bd.getBoundingClientRect().top + m.offsetTop;
    // Keep the backdrop's own top padding and set the margin below it: a dialog
    // sized as a share of the backdrop (Settings is height:100%) then still ends
    // a padding above the bottom instead of being pushed down onto the edge.
    const pad = parseFloat(getComputedStyle(bd).paddingTop) || 0;
    m.dataset.flSteady = '1';
    m.dataset.flTop = String(top);
    m.dataset.flPad = String(pad);
    bd.style.alignItems = 'flex-start';
    m.style.marginTop = (top - pad) + 'px';
    ro.observe(m);
  }
  function release() {
    document.querySelectorAll('.modal-backdrop > .modal[data-fl-steady="1"]').forEach(m => {
      ro.unobserve(m);
      delete m.dataset.flSteady; delete m.dataset.flTop; delete m.dataset.flPad;
      m.style.marginTop = '';
      if (m.parentElement) m.parentElement.style.alignItems = '';
    });
  }
  // Capture phase: runs BEFORE the field's own oninput, so the dialog is held
  // before the hint that would move it is drawn.
  const onUse = (e) => {
    const m = e.target && e.target.closest && e.target.closest('.modal-backdrop > .modal');
    if (m) hold(m);
  };
  ['input', 'keydown', 'pointerdown', 'change'].forEach(t => document.addEventListener(t, onUse, true));
  window.addEventListener('resize', release);
})();
