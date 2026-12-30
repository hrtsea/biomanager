var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// GLOBAL KEYBOARD SHORTCUTS
// ------------------------------------------------------------
// Tier A polish (#6): power-user hotkeys for the most common
// list-view actions. Suppressed while typing in inputs / textareas /
// contenteditable so it doesn't hijack real text entry.
//
//   N    → open the current view's "+ New" modal
//   /    → focus the current view's search input
//   S    → open scan-to-find (global, not per-view)
//   F    → open the feedback form (global, not per-view)
//   Esc  → close the topmost open modal
//   ?    → show this cheatsheet
//
// Per-view wiring lives in the maps below. Adding a new view means
// adding one row to each map; no other changes needed. View names
// match `currentView` (router.js) — extend there too if introducing
// a new sidebar entry.
// ============================================================

// view → name of the "open create modal" function in window scope.
// Resolved lazily so per-view files can register theirs without a
// load-order coupling. Missing → no-op.
const _HOTKEY_VIEW_NEW = {
  ingredients:         'openIngredientModal',
  formulations:        'openFormulationModal',
  batches:             'openBatchModal',
  samples:             'openSampleModal',
  templates:           'openTemplateModal',
  parameters:          'openParameterModal',
  equipment:           'openEquipmentModal',
  projects:            'openProjectModal',
  // No 'testing' here — opening a Test Report requires a sample
  // context that the list view doesn't carry. Users start from a
  // sample detail page (or the +Add Test from a batch).
};

// view → DOM id of the primary search input. Missing → no-op.
const _HOTKEY_VIEW_SEARCH = {
  ingredients:  'ing-search',
  formulations: 'form-search',
  batches:      'batch-search',
  samples:      'sample-search',
  templates:    'tmpl-search',
  parameters:   'param-search',
  equipment:    'equip-search',
  projects:     'proj-search',
  testing:      'tr-filter-q',
};

function _hotkeyIsEditableTarget(el) {
  if (!el) return false;
  const tag = (el.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (el.isContentEditable) return true;
  // Inside a contenteditable ancestor — covers Quill editors etc.
  if (el.closest && el.closest('[contenteditable="true"], .ql-editor')) return true;
  return false;
}

// Close the topmost open modal. Cycles through the known backdrop ids
// in close-priority order (most recently opened first). Returns true
// if something was closed so the keydown handler can preventDefault.
// Typed-into marker for the open form: only the person's own input counts (a value a form fills in itself doesn't).
if (typeof document !== 'undefined') {
  const mark = (e) => { if (!e.isTrusted) return; const bd = e.target && e.target.closest && e.target.closest('#modal-backdrop'); if (bd && !e.target.closest('.fl-esc-note')) bd.dataset.flTyped = '1'; };
  document.addEventListener('input', mark, true);
  document.addEventListener('change', mark, true);
}
// The first Esc on a typed-into form shows a note; true once it has been shown (the next Esc discards).
function _hotkeyDiscardAsked(modal) {
  const body = modal.querySelector('.modal-body');
  if (!body || body.querySelector(':scope > .fl-esc-note')) return true;
  const n = document.createElement('div');
  n.className = 'fl-stale-note fl-esc-note';
  n.setAttribute('role', 'alert');
  n.innerHTML = '<span>' + flMsg('ui.hk.discard_confirm', null, "Close without saving? What you typed here will be lost.") + '</span>'
    + '<button type="button" class="btn btn-sm btn-secondary" onclick="closeModal()">' + flMsg('ui.common.discard', null, "Discard") + '</button>'
    + '<button type="button" class="btn btn-sm btn-primary" onclick="this.parentElement.remove()">' + flMsg('ui.common.keep_editing', null, "Keep editing") + '</button>';
  body.prepend(n);
  // Going on with the form is "keep editing": the question goes, and the next Esc asks again. Left standing, it
  // turned a later Esc (meant for a field's suggestions) into a silent close (dogfooding 8 Dec: Ana typed two more
  // fields under the question, pressed Esc, and her test report was gone).
  const withdraw = (e) => {
    if (e && e.target && n.contains(e.target)) return;
    n.remove(); modal.removeEventListener('input', withdraw, true); modal.removeEventListener('pointerdown', withdraw, true);
  };
  modal.addEventListener('input', withdraw, true);
  modal.addEventListener('pointerdown', withdraw, true);
  try { body.scrollTop = 0; n.querySelector('.btn-primary').focus(); } catch (_) {}
  return false;
}
function _hotkeyCloseTopmostModal() {
  const prompt = document.getElementById('prompt-modal-backdrop');
  if (prompt) { prompt.remove(); return true; }
  const confirm = document.getElementById('confirm-action-backdrop');
  if (confirm) { confirm.remove(); return true; }
  // The stacked Define-unit dialog sits over the form that opened it: Esc
  // closes only it, never the form (build 31y).
  const defUnit = document.getElementById('define-unit-backdrop');
  if (defUnit) { defUnit.remove(); return true; }
  // Look up in USDA stacks over the ingredient form the same way (61g).
  const usda = document.getElementById('usda-backdrop');
  if (usda) { if (typeof ingUsdaClose === 'function') ingUsdaClose(); else usda.remove(); return true; }
  const modal = document.getElementById('modal-backdrop');
  if (modal) {
    // A form the person typed into asks first (dogfooding 3 Dec: Esc meant for a field's suggestions closed a New
    // Test Panel and its rows were gone). A second Esc, or Discard, closes it; Keep editing stays.
    if (modal.dataset.flTyped === '1' && !_hotkeyDiscardAsked(modal)) return true;
    if (typeof closeModal === 'function') closeModal();
    else modal.remove();
    return true;
  }
  return false;
}

// Is a dialog open (Settings, a form, a prompt)? Then / and N would act on the page behind it: / put the cursor in
// that page's search box, so what you typed next landed there (Jun, 29 Oct). S and F stay global on purpose.
function _hotkeyDialogOpen() {
  return [...document.querySelectorAll('.modal-backdrop, #modal-backdrop, #prompt-modal-backdrop, #confirm-action-backdrop, #define-unit-backdrop, #usda-backdrop')]
    .some(el => !el.hidden && el.getClientRects().length > 0);
}

function _hotkeyShowCheatsheet() {
  if (typeof showModal !== 'function') return;
  const rows = [
    ['N',   flMsg('ui.hk.new_record', null, "Create new record in the current view")],
    ['/',   flMsg('ui.hk.focus_search', null, "Focus the current view's search box")],
    ['S',   flMsg('ui.hk.scan', null, "Scan a barcode — jumps to the record")],
    ['F',   flMsg('ui.hk.feedback', null, "Send feedback — report a bug, ask a question, suggest a feature")],
    ['Esc', flMsg('ui.hk.close_modal', null, "Close the open modal")],
    ['?',   flMsg('ui.hk.show_cheatsheet', null, "Show this cheatsheet")],
    ['Shift + click Delete', flMsg('ui.hk.shift_delete', null, "In a row’s ⋮ menu, delete without the confirmation (still recoverable from Trash)")],
  ];
  const trHtml = rows.map(([k, desc]) => `
    <tr>
      <td style="padding:7px 14px 7px 0;white-space:nowrap;vertical-align:top">
        <kbd style="display:inline-block;padding:2px 8px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--dk-line, #cbd5e1);border-radius:6px;font-family:ui-monospace,Menlo,monospace;font-size:12.5px;font-weight:600;color:var(--dk-text, #0f172a);min-width:32px;text-align:center;box-shadow:0 1px 0 #cbd5e1">${k}</kbd>
      </td>
      <td style="padding:7px 0;font-size:13px;color:var(--dk-text-3, #475569);vertical-align:middle">${desc}</td>
    </tr>
  `).join('');
  showModal(
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.hotkeys.dialog.modal.9988534727", { defaultValue: "Keyboard shortcuts" }) : ('Keyboard shortcuts')),
    `
      <table style="width:100%;border-collapse:collapse">
        <tbody>${trHtml}</tbody>
      </table>
      <p style="margin-top:14px;font-size:11.5px;color:var(--dk-faint, #94a3b8);line-height:1.5">
        ${flMsg('ui.hk.footer', null, "Shortcuts ignore keys typed inside input fields, text areas, and the rich-text editor — click outside any input first if a hotkey doesn't fire.")}
      </p>
    `,
    null,        // no save callback
    false,       // not wide
    null,        // no cancel callback
    flMsg('ui.common.got_it', null, "Got it")     // primary button label
  );
}

document.addEventListener('keydown', (e) => {
  // Esc gets handled first and is allowed through editable elements
  // so users can dismiss a modal from a focused form field. Stop here
  // if we closed something; otherwise fall through (the keydown might
  // still mean something to the editable element).
  if (e.key === 'Escape') {
    if (e.defaultPrevented) return;   // a list or picker in the dialog took this Esc for itself (unit picker, 26 Nov)
    if (_hotkeyCloseTopmostModal()) {
      e.preventDefault();
      e.stopPropagation();
    }
    return;
  }

  // All other shortcuts are suppressed inside editable elements so we
  // never hijack real text input.
  if (_hotkeyIsEditableTarget(e.target)) return;

  // Modifier keys mean the user is doing a browser/OS shortcut —
  // never intercept Cmd+N / Ctrl+/ / etc.
  if (e.metaKey || e.ctrlKey || e.altKey) return;

  // ? → cheatsheet. Shift+/ on US layouts produces '?', and e.key
  // already encodes the shifted character, so no need to check shift.
  if (e.key === '?') {
    e.preventDefault();
    _hotkeyShowCheatsheet();
    return;
  }

  // / → focus search (not under a dialog: the search box is behind it)
  if (e.key === '/') {
    if (_hotkeyDialogOpen()) return;
    const id = _HOTKEY_VIEW_SEARCH[typeof currentView !== 'undefined' ? currentView : ''];
    const el = id ? document.getElementById(id) : null;
    if (el && typeof el.focus === 'function') {
      e.preventDefault();
      el.focus();
      if (typeof el.select === 'function') el.select();
    }
    return;
  }

  // N → open new-record modal for this view. Lowercase only — shift+N
  // (capital N) is also accepted because e.key reports the cased letter
  // and we don't want to require caps-off.
  if (e.key === 'n' || e.key === 'N') {
    if (_hotkeyDialogOpen()) return;
    const fnName = _HOTKEY_VIEW_NEW[typeof currentView !== 'undefined' ? currentView : ''];
    if (fnName && typeof window[fnName] === 'function') {
      e.preventDefault();
      window[fnName]();
    }
    return;
  }

  // S → scan-to-find. Unlike N and /, this one needs no per-view map: a scanned
  // UID resolves across every collection, so the action means the same thing from
  // anywhere in the app. Reached otherwise only by clicking the sidebar scan
  // button, which is a long trip when a scanner is already in your hand.
  if (e.key === 's' || e.key === 'S') {
    if (typeof openScanModal === 'function') {
      e.preventDefault();
      openScanModal();
    }
    return;
  }

  // F → feedback. Global for the same reason as S, but there is a second reason
  // here: the sidebar nav item that normally opens this is COVERED while the
  // Analyze workspace is full-screen (the overlay is z-index 200), which is
  // exactly when someone is most likely to hit something worth reporting. The
  // overlay's own keydown handler is document-level and doesn't stop propagation,
  // so this still fires there, and the modal backdrop (z-index 300) stacks above
  // the overlay. Same problem the overlay's inline "✦ AI" button solves for the
  // sidebar's assistant entry point.
  if (e.key === 'f' || e.key === 'F') {
    if (typeof openFeedbackModal === 'function') {
      e.preventDefault();
      openFeedbackModal();
    }
    return;
  }
});
