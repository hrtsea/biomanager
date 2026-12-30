var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// READ-ONLY MEMBERS: the write controls in the views (build 39y)
// ============================================================
// A read-only member of a cloud workspace has body.fv-viewer (js/pro/index.js),
// and every data-layer write already refuses for them ("View-only access…").
// So nothing can be SAVED — but most edit and delete controls still looked live:
// the row ⋮ menus (Edit / Duplicate / Delete), Edit on every detail page,
// attachment Upload / Link, a batch's actual-composition editor, Duplicate and
// Retest on a sample's reports. A click opened a form the member could fill in
// and then not save. The CSS gate only covers .btn-primary / .btn-danger, and
// those are only some of them.
//
// Here every control is judged by WHAT IT CALLS — its onclick / onchange
// handler — not by its look, so the dozens of views need no tagging and a new
// Edit button is covered the day it is written:
//   • a write control is greyed (.fl-ro-write) with a "View-only" tip, and its
//     click is stopped before the handler runs, with the usual nudge instead;
//   • a write field (onchange that saves) is made read-only;
//   • dialogs and the sidebar are left alone: a dialog reached from an allowed
//     control does its own gating (Settings → Data), and the workspace switcher
//     must keep working.
// Leaving read-only (role changed, or switching to your own workspace) undoes
// all of it on the next pass.
//
// ROLES AT WORK (Team 2A-3): in a Team workspace the app also knows the person's
// capabilities (window.flMyCaps, from fl_my_access; null everywhere else, so Pro
// is untouched). A write control is then greyed only when the role lacks the
// capability that control needs (js/role-gate-map.js), with the reason (RW3):
// "Your role (Technician) can't edit formulas." A viewer stays view-only as above.
(function () {
  // Writes that no name pattern catches.
  const WRITE = new Set([
    // A batch's Hold / Release and its CoA (customer drill, 29 Nov: a Viewer saw them live beside greyed stock buttons,
    // and each click was refused).
    'flBatchHoldUI', 'flBatchReleaseUI', 'flBatchCoaUI', 'flEqHoldSuspectUI', 'flEqCloseReviewUI', 'flEqReopenReviewUI',
    'addBatchActualIng', 'addMeasAttachmentClick', 'addSampleVariant', 'addStepIngredient', 'addVariantIngredient',
    'addCustomFieldRow', 'addInstrumentRowTo', 'applyProcedureTemplate',
    'clearBatchActual', 'clearCostOverride', 'clearSafetyGroup',
    'copyPlannedToBatchActual', 'copyProposalToBatchActual',
    'flBlendUseParentFormula', 'flSampleInsteadOfFormula',
    'saveBatchActual', 'saveBatchActualIng', 'saveBatchAsNewFormula', 'saveBatchProcedureNote', 'saveDocDates',
    'saveErpUrl', 'saveVariantField', 'saveVariantIng', '_saveIngCostInline', 'saveNotebookComposer',
    'resetBatchProcedureToFormula', 'resetBatchTheoreticalParams',
    'setBatchActualDeviation', 'setBatchActualIngRef', 'setCompositionNote', 'setCostOverride', 'setDefaultShelfLife',
    'setPrimarySourceUI', 'setVariantCanonical', 'setVariantDeviation', 'setVariantIngRef',
    '_attachOpenUploadMenu', '_attachOpenLinkModal', '_attachConfirmDelete', '_attachOnFilePick',
    'ingEditIdentification', 'ingTabSetEdit', 'ingInvSetEdit',
    // Lot actions no name pattern catches (inventory sim, 18 Nov: Dispose looked live for a QA reviewer).
    'holdLotUI', 'releaseLotUI', 'disposeLotUI', '_invReorderCommit', '_applyIngClassNow', '_updateSequenceProps',
    'removeDemoDataClick', 'restorePreviousData', 'fetchPricesFromErp', 'receiveLot',
    'retestTestResultUI', 'completeTestReportUI', 'bulkSetBatchesStatus', 'bulkSetEquipStatus', 'bulkSetInvReorder',
    'bulkMakeBatches', 'batchTakeOwedStock',   // 23h / 23i: create batches, take stock
    '_batchRecordYield', 'confirmBatchWeighoutStock',   // 25d: record yield, stock to the weigh-out
    'syncProposalFromBatch', 'batchComputeInChIKeys', 'fetchIngStructureFromTable', '_openIngCostInlineEdit',
    'handleTestAttachmentInput', 'pickTestAttachment', 'handleTestAttachmentDrop', '_onNotebookFilesPicked',
    // Workflows are each person's own (0087), so a viewer may build, rename, delete and run the ones that only
    // open, compare, report or analyse; only the Run of one that changes data is a write (15 Nov).
    'runWorkflowChanges',
    // DOE matrix: Send to DOE and "use as DOE factors" only fill this device's matrix scope / design factors
    // (db.assembler, never synced), so they stay usable (Jun, 14 Nov); creating the runs is the write.
    '_asmGenerateRunFromPage',   // Generate runs: creates the design's formulas (and the design)
    '_asmDoeDeleteDesign',   // Generate → a design's Delete: the shared design record to Trash
    // Dashboard's "Mark as Exploration" sets the shared projects' exploratory flag.
    'dashMarkExploration',
    // Columns view card: create the next level down, set status, retest/duplicate.
    '_pcNew', '_pcSetStatus', '_pcRetest',
    // Drag to reorder a formula's composition rows / steps (12k): the drag
    // starts are switched off for viewers, below (dashboard / project panel
    // layout and DOE columns are personal views and stay draggable).
    '_compDragStart', '_stepDragStart',
    // Card covers and the ingredient preview (12p): they edit the record and
    // save it directly, and "attachRemoveCover" doesn't start with remove…, so a
    // read-only member could clear a cover on their own copy. Same for pasting
    // records, overwriting a formula from a sample variant, and lot strategy.
    'attachRemoveCover', 'attachToggleCover', 'ingPreviewReset', 'ingPreviewUploadFile', 'ingPreviewFetchStructure',
    'ingPreviewMode', 'flPasteEntities', 'syncProposalFromVariant', 'setLotStrategy', 'setExportMark', 'setReportBrand', 'flReportBrandLogo',
    'lookupSafetyFromPubchem', 'lookupSafetyFromModal',
    // The Notebook's "Log a note" prompt opens the composer (12q): greyed like
    // any other write, since ⌘/Ctrl+Enter in it saved without a click.
    'expandNotebookComposer', 'retractNotebookEntryUI', '_nbInsertStart', '_nbMentionPick',
    // Clients (Team Phase 1): mark internal / use one spelling change records; + Project creates one.
    'toggleClientInternal', 'useClientSpelling', 'newProjectForClient',
    // A formula's pricing (target price / margin, its basis and currency) is saved on the shared formula (18 Oct:
    // a Technician could type a price, refused, then it came back). The cost / % basis are each person's view.
    'updateMarginCalc', 'setPricingBasis', 'setPricingFill', 'setPricingCurrency',
    // Shared saved views (SV1/SV2, js/saved-views.js): sharing and renaming one change the workspace's list.
    // Stop sharing (flSvUnshare) is left out on purpose: the server lets a sharer who became a Viewer take theirs back.
    'flSvShare', 'flSvRenameShared',
    // Reactive balance (js/reactive.js): a formula's target and Solve save the shared formula.
    'flRxOpenTarget', 'flRxSaveTarget', 'flRxOpenSolve', 'flRxApplySolve',
    // A batch's own best-by (49p): Reset changes the shared batch (Adjust… opens a Modal, caught by name).
    'resetBatchBestBy',
    // A formula's label serving (js/views/nutrition-label.js) is saved on the shared formula.
    'flNlSet',
    // An ingredient's French label name, typed on the Label tab (12 Dec), is saved on the shared ingredient.
    'flNlSetFr',
    // A formula's IFRA category, product use and dosage (js/fragrance.js) are saved on the shared formula.
    'flFrSet',
  ]);
  // Look like writes by name, but only read, view or print.
  const READ = new Set([
    'openReportModal', 'openLabelPrintModal', 'openSettingsModal', 'openFeedbackModal', 'openHelpModal',
    'openSubstructureSearch', 'openAvatarEditor', 'removeFormIngredientFilter', 'restoreTrashAndRefresh',
  ]);
  const WRITE_RX = new RegExp('^(?:'
    + 'confirmDelete\\w*|delete\\w*|duplicate\\w*|derive\\w*|customize\\w*|import\\w*|upload\\w*'
    + '|bulk(?:Set|Delete|Merge|Move)\\w*|restore\\w*'
    + '|remove(?!\\w*Filter)\\w*'
    + '|open\\w*Modal|open\\w*ExamplesPicker|openBlend\\w*|openRegisterBlend\\w*|openSupplierMerge\\w*|openTheoreticalParamPresets'
    + ')$');
  // EXPORTS (Jun, 14 Nov): what a member can take out (0114's level, EX1-1's Bulk export ability) was enforced at the
  // click (flExportAllowed refuses and says why), but the buttons looked live. Each export route by kind, as
  // test/export-gate.test.js keeps them, and the handlers that only lead into one (a list's Print, a menu's pick):
  // a control calling one is greyed with flExportRefusal's reason when this person can't export that kind.
  const EXPORT = {
    bulk: ['exportTableCSV', 'exportTableXLSX', 'printTable', 'lsPrintViewWindow', 'printIngredientsSelected', 'flCompareExportPrint',
      'bulkExportTests', 'asmDownloadMatrixCSV', 'asmExportCSV', 'asmExportJSON', 'asmPrintMatrix', '_faExportCSV', 'exportCompareCSV',
      'exportDOEMatrix', '_openComparePrintWindow', 'printAnalysis', '_bcExportCSV', '_batchComparePrint', 'exportProjectPivotCSV',
      'printProjectPivot', '_testCompareExportCSV', '_testCompareExportPDF', '_stabExportCSV', '_stabExportPDF', '_taExportCSV', '_taExportPDF',
      '_testCompareBrandedReport', '_stabBrandedReport', '_taBrandedReport',
      '_frExportCSV', 'exportAuditCsv', '_invReorderCsv', '_invReorderPrint', 'printDashboard', 'exportData', 'flExportBundle', 'flCopyEntity',
      '_asmCopyHeatmapTsv', '_asmExportCopyTextarea', 'aiCopyAnswer',
      // …and the handlers that only lead into one of those
      'flExportSelected', '_flCompareMenuPick', 'flCompareExportCSV', 'flCompareExportXLSX', '_backupExportNow', '_docLibExport',
      'printBatchesView', 'printFormulationsView', 'printIngredientsView', 'printProjectsView', 'printSamplesView', 'printTestResultsView'],
    report: [],   // RP1 (21 Nov): Trace / Report opens an on-screen preview at every level; its Print / Save as PDF button asks the level
    single: ['flPackagePrint', 'printTestReport', 'openFormulaPrintConfig', 'openBatchPrintConfig', 'openSamplePrintConfig', 'openIngredientPrintConfig',
      'flNlPrint', 'flNlCopyStatement', 'flInciCopy', 'stabExportPullCalendar'],   // the pull calendar: single, not bulk (Jun, 23 Nov)
    // Barcode labels and the stability pull list (23 Nov): bench work, allowed at every export level (Jun, 16 Nov);
    // only a restricted project's wall refuses
    label: ['openLabelPrintModal', 'invPrintLotLabels', 'equipPrintLabels', 'flGhsLabel', 'flGhsLabelPrint', 'stabPrintPullList'],   // GL1: a formula's GHS label
    image: ['_vizDownloadPNG', '_testCompareExportPNG', '_testCompareExportFullPNG', '_stabExportPNG', '_asmSaveAnalyzeImage', '_asmPrintAnalyzeReport', 'flNlSavePng'],
    file: ['attachDownload', 'attachOpenInTab', 'openDocBlob', 'openNotebookAttachment', 'openAttachment', 'downloadIngredientDoc', '_lotOpenCoa',
      '_docViewDownload', '_docViewPrint'],   // the Documents viewer (12 Dec)
  };
  const EXPORT_KIND = {};
  Object.keys(EXPORT).forEach(k => EXPORT[k].forEach(fn => { EXPORT_KIND[fn] = k; }));
  const EXPORT_WHAT = { bulk: 'lists or tables', report: 'record reports', single: 'single-record prints', image: 'images', file: 'attached files', label: 'labels' };
  // Why each export kind is refused for me now, or null when none is (then nothing is checked).
  function exportRefuser() {
    if (typeof flExportRefusal !== 'function') return null;
    const why = {}; let any = false;
    Object.keys(EXPORT).forEach(k => { try { why[k] = flExportRefusal(k, EXPORT_WHAT[k]); } catch (_) { why[k] = null; } if (why[k]) any = true; });
    return any ? (k => why[k]) : null;
  }
  function exportBlock(code, refuse) {
    if (!refuse || !code) return null;
    for (const fn of handlerFns(code)) {
      // The activity log's CSV is an auditor's to take, Bulk export or not (exportAuditCsv says the same).
      if (fn === 'exportAuditCsv' && typeof flIsAuditorCaps === 'function' && flIsAuditorCaps(caps())) continue;
      const k = EXPORT_KIND[fn]; if (k && refuse(k)) return refuse(k);
    }
    return null;
  }
  // A restricted project's wall (the owner's switch): the export buttons of its records grey with the reason. Marked
  // only, never stopped: the click runs, says the same and logs the blocked row. ids: the quoted arguments of the call.
  const wallSeen = new Map();
  function wallBlock(code) {
    if (!code || typeof flExportWallWhy !== 'function') return null;
    if (wallSeen.has(code)) return wallSeen.get(code);
    let why = null;
    if (handlerFns(code).some(fn => EXPORT_KIND[fn] || fn === 'openReportModal')) {
      const ids = []; String(code).replace(/'([^']+)'/g, (m, id) => { ids.push(id); return m; });
      try { why = ids.length ? flExportWallWhy(ids) : null; } catch (_) { why = null; }
    }
    wallSeen.set(code, why);
    return why;
  }
  const SKIP = /^(?:event|this|stopPropagation|preventDefault|setTimeout|requestAnimationFrame|JSON|String|Number|Math|esc|encodeURIComponent)$/;

  // The functions a handler string calls, in order: "event.stopPropagation();
  // _closeCardKebab(this);deleteFormulationAndBack('x')" → [_closeCardKebab, deleteFormulationAndBack].
  function handlerFns(code) {
    const out = [];
    String(code || '').replace(/(?:^|[^\w$.])([A-Za-z_$][\w$]*)\s*\(/g, (m, name) => { if (!SKIP.test(name)) out.push(name); return m; });
    return out;
  }
  function isWriteFn(name) { return !READ.has(name) && (WRITE.has(name) || WRITE_RX.test(name)); }
  function isWriteHandler(code) { return handlerFns(code).some(isWriteFn); }
  // With a capability list: the reason this handler is blocked for the role, or null. A write the map
  // doesn't know follows the page it's on (and a delete also needs trash.delete): it fails closed.
  function roleBlock(code, caps, view) {
    const map = typeof window !== 'undefined' && window.FL_ROLE_GATE;
    if (!map || !Array.isArray(caps)) return null;
    for (const fn of handlerFns(code)) {
      if (!isWriteFn(fn)) continue;
      let need = map.forHandler(fn, view) || map.forUnknown(fn, view);
      // confirmDelete('batch', …) names what it deletes: judge that, not the page (new-hire sim, 27 Nov: a sample's
      // Delete on a formula page told a Technician she "can't edit formulas").
      const typ = fn === 'confirmDelete' ? (/confirmDelete\(\s*'(\w+)'/.exec(String(code)) || [])[1] : null;
      if (typ && map.ENTITY && map.ENTITY[typ]) need = [map.ENTITY[typ], 'trash.delete'];
      const miss = map.missing(caps, need);
      if (miss) return map.message(caps, miss);
    }
    return null;
  }

  if (typeof window !== 'undefined') window.__flViewerGate = { handlerFns, isWriteFn, isWriteHandler, roleBlock, EXPORT, exportBlock };
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;

  const memberViewer = () => !!(document.body && document.body.classList.contains('fv-viewer'));
  // A read-only TAB (another tab is editing, js/db.js) is greyed the same way (Dan, 21 Oct), with its own reason.
  const tabRO = () => !!(document.body && document.body.classList.contains('fl-tab-ro'));
  const viewer = () => memberViewer() || tabRO();
  const lapsed = () => !!(document.body && document.body.classList.contains('fl-lapsed'));
  // Team has roles, not Editor/Viewer: the tooltip says so too (dogfooding 25 Nov: Kai's greyed buttons still said "make you an Editor"; the toast was fixed 17 Nov).
  const tip = () => (memberViewer() ? (lapsed() ? LAPSE_TIP : Array.isArray(window.flMyCaps) ? TEAM_TIP : TIP) : TAB_TIP);
  const caps = () => (Array.isArray(window.flMyCaps) ? window.flMyCaps : null);
  const view = () => (typeof currentView !== 'undefined' ? currentView : '');
  // Why this element's handlers are blocked for me now, or null.
  function blockOf(el, refuse) {
    if (!el || outOfScope(el)) return null;
    const codes = [el.getAttribute('onclick'), el.getAttribute('onchange'), el.getAttribute('oninput')];
    let why = null;
    if (viewer()) why = codes.some(isWriteHandler) ? tip() : null;
    else if (caps()) { for (const code of codes) { why = code && roleBlock(code, caps(), view()); if (why) break; } }
    if (!why && refuse) why = exportBlock(codes[0], refuse);
    if (!why) why = wallBlock(codes[0]);
    return why || null;
  }
  // For write functions that edit the record and save it themselves (not via
  // the gated db.js mutators): call first, return when true. Covers the paths
  // the click gate doesn't see — a dialog, or a call from code.
  window.flViewOnlyBlocked = function () { if (!viewer()) return false; nudge(tip()); return true; };
  const outOfScope = el => !!el.closest('#modal-backdrop, .modal-backdrop, #sidebar, .sidebar, .pro-ws-dropdown');
  const TIP = 'View-only access: ask the workspace owner to make you an Editor to change this.';
  const TEAM_TIP = 'View-only access: ask a workspace admin for a role that can change this.';
  const TAB_TIP = 'Read-only here: another TTLab tab is editing. Click “' + flMsg('ui.tab.edit_hint', null, "Edit in this tab") + '” to change this.';
  const LAPSE_TIP = 'Read-only: this workspace’s subscription ended. You can still view and export.';   // 4B (0211)
  let toastAt = 0;
  function nudge(why) {
    const t = Date.now();
    if (why === TAB_TIP && typeof flTabRoNudge === 'function') { flTabRoNudge(); return; }   // the note comes back instead
    if (t - toastAt < 2500) return;
    toastAt = t;
    // Team has roles, not Editor/Viewer (17 Nov: Ana, view-only on Team, was told to ask to be made "an Editor").
    const team = Array.isArray(window.flMyCaps);
    if (typeof toast === 'function') toast(why && why !== TIP ? why : team ? 'View-only access: ask a workspace admin for a role that can change this.' : TIP);
  }

  function mark() {
    wallSeen.clear();   // a restriction, a role or the switch may have changed since the last pass
    const refuse = exportRefuser();
    const on = viewer() || !!caps() || !!refuse;
    if (!on && !marked) return;
    marked = on;
    markDrags(on);   // exports alone mark no drags (it checks viewer / caps itself)
    document.querySelectorAll('[onclick], [onchange], [oninput], .fl-ro-write').forEach(el => {
      const why = on ? blockOf(el, refuse) : null, w = !!why;
      if (w === el.classList.contains('fl-ro-write') && (!w || el.getAttribute('data-tip') === why)) return;
      el.classList.toggle('fl-ro-write', w);
      const field = /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName);
      if (w) {
        // The reason replaces the control's own tip ("Download the plot" on a greyed PNG said nothing), kept to put back.
        if (!el.dataset.roTip && el.hasAttribute('data-tip')) el.dataset.roTipOrig = el.getAttribute('data-tip');
        el.setAttribute('data-tip', why); el.dataset.roTip = '1';
        if (field && !el.disabled) { el.disabled = true; el.dataset.roDisabled = '1'; }
      } else {
        if (el.dataset.roTip) {
          if (el.dataset.roTipOrig !== undefined) { el.setAttribute('data-tip', el.dataset.roTipOrig); delete el.dataset.roTipOrig; }
          else el.removeAttribute('data-tip');
          delete el.dataset.roTip;
        }
        if (el.dataset.roDisabled) { el.disabled = false; delete el.dataset.roDisabled; }
      }
    });
  }
  // Drag-to-reorder of shared data (12k): a viewer's row isn't draggable at all
  // (the data layer refused the drop anyway, but the grip invited it).
  function markDrags(on) {
    document.querySelectorAll('[ondragstart], [data-ro-drag]').forEach(el => {
      const code = el.getAttribute('ondragstart');
      const w = on && !outOfScope(el) && (viewer() ? isWriteHandler(code) : !!(caps() && roleBlock(code, caps(), view())));
      if (w) {
        if (el.dataset.roDrag) return;
        el.dataset.roDrag = el.getAttribute('draggable') || 'auto';
        el.setAttribute('draggable', 'false');
        el.classList.add('fl-ro-nodrag');
      } else if (el.dataset.roDrag) {
        el.setAttribute('draggable', el.dataset.roDrag === 'auto' ? 'true' : el.dataset.roDrag);
        delete el.dataset.roDrag;
        el.classList.remove('fl-ro-nodrag');
      }
    });
  }
  let raf = 0, tmo = 0, marked = false, again = false;
  // A redraw makes new buttons. The observer hears of it before the browser paints, so the first pass of a frame runs
  // right then: a blocked button is grey in the frame it appears in. It used to wait for the next frame, and a greyed
  // Save PNG flashed enabled on every redraw (Jun, 17 Nov). Further changes in the same frame (this pass's own class
  // changes among them) share one more pass at the frame's end, so a busy screen costs two passes a frame at most.
  // A tab in the background gets no animation frames, so the frame alone left a hidden tab's redraws unmarked until it
  // came forward (Team, 12 Dec: Leo, a Technician, saw the label's region buttons live). A timer ends the pass too.
  const flush = () => {
    if (raf) cancelAnimationFrame(raf);
    if (tmo && typeof clearTimeout === 'function') clearTimeout(tmo);
    raf = 0; tmo = 0;
    const more = again; again = false;
    if (more) mark();
  };
  const schedule = () => {
    if (raf || tmo) { again = true; return; }
    raf = requestAnimationFrame(flush);
    if (typeof setTimeout === 'function') tmo = setTimeout(flush, 250);
    mark();
  };

  // Stop the click before the inline handler runs (capture beats the target's
  // own onclick), and say why.
  document.addEventListener('click', e => {
    const refuse = exportRefuser();
    if (!viewer() && !caps() && !refuse) return;
    const el = e.target && e.target.closest && e.target.closest('[onclick]');
    if (!el || outOfScope(el)) return;
    const code = el.getAttribute('onclick');
    const why = (viewer() ? (isWriteHandler(code) ? tip() : null) : (caps() ? roleBlock(code, caps(), view()) : null))
      || exportBlock(code, refuse);
    if (!why) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    nudge(why);
    // Jun, 21 Nov ("shake Record shipment button if not allowed"): the refused control shakes, like a refused form.
    try { el.classList.remove('fl-shake'); void el.offsetWidth; el.classList.add('fl-shake'); setTimeout(() => el.classList.remove('fl-shake'), 450); } catch (_) {}
  }, true);

  window.__flViewerGate.refresh = mark;   // run a pass now (tests; a background tab defers rAF)
  // For writes that don't come from a click (Shift+Delete on ticked rows, js/list-shell.js): why this
  // handler code is blocked for me now, or null.
  window.flWriteBlocked = function (code) {
    if (viewer()) return isWriteHandler(code) ? tip() : null;
    const c = caps();
    return c ? roleBlock(code, c, view()) : null;
  };

  // For a setter that changes the record in memory and then saves it (flNlSet, flFrSet): call it FIRST, before any
  // change. true = refused (said why, the clicked control shakes): change nothing. The data layer's refusal comes after
  // the change, and its undo could not put the record back, so the toggle stayed moved while the server never got it.
  window.flWriteRefused = function (code) {
    const why = window.flWriteBlocked(code);
    if (!why) return false;
    nudge(why);
    try {
      const ev = window.event, el = ev && ev.target && ev.target.closest ? ev.target.closest('button, .btn, [role="button"]') : null;
      if (el) { el.classList.remove('fl-shake'); void el.offsetWidth; el.classList.add('fl-shake'); setTimeout(() => el.classList.remove('fl-shake'), 450); }
    } catch (_) {}
    return true;
  };

  const start = () => {
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'onclick'] });
    schedule();
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
