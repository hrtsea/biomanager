var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// ROLES AT WORK: which capability each write needs (Team 2A-3)
// ============================================================
// docs/team/ROLES_AT_WORK_DESIGN.md. The server decides (0136: each write rule asks its capability);
// this map lets the app say so first: js/viewer-gate.js greys a control the person's role can't use,
// with the reason (RW3), and js/pro/index.js refuses the save before it changes anything locally.
//   HANDLERS  every write control's handler (the names js/viewer-gate.js treats as writes) → [cap, T?]
//             T = it also moves a record to or from the trash (trash.delete). 'view' = the page decides
//             (VIEWS); 'any' = any write capability (personal workflows, pasting several kinds).
//   DATA      the data layer's save functions (the ones the viewer gate wraps) → [cap, T?]
//   ENTITY    record type → cap, for the inline saves (_persistAndSync, _attachPersist)
//   ROLES     the Team roles (0135, RW1), only to NAME a role in a message; the server holds the truth.
// A Pro owner or editor holds every capability, so none of this ever greys or refuses anything for
// Pro; a Pro viewer keeps the view-only gate exactly as before. test/role-gate-map.test.js keeps this
// complete (every write handler and every gated save has a capability) and ROLES equal to 0135 (+ 0186's EC).
(function () {
  const F = 'formula.edit', B = 'batch.record', R = 'result.enter', L = 'library.edit', I = 'inventory.move', N = 'notebook.write',
    P = 'project.edit', C = 'client.manage', D = 'data.import', V = 'view', A = 'any', T = true,
    RA = 'result.approve',   // changing a spec is a QA decision (Change spec, Jun SP-2)
    // EQ1 (0186): logging a calibration and In service / Out of service. Everyone with library.edit holds it too, and
    // the server limits a holder without library.edit to those two changes (fl_equipment_calibrate_guard).
    EC = 'equipment.calibrate',
    // 0190 (Jun, 23 Oct): the Lab defaults that change everyone's results (default shelf life, lot consumption).
    S = 'settings.edit',
    // LR1 (0252): a hold or a release of a lot (QA reviewers, and everyone who moves stock). IR = either one: the
    // Inventory tab's Edit opens for both, and each control inside asks its own.
    LR = 'lot.release', IR = 'inventory.move|lot.release', BH = 'batch.record|lot.release';   // BH: a finished-batch hold (0260)
  // 0272 (Jun, 7 Dec): closing or reopening a calibration review is a QA decision too. ECR: updateEquipment, which a QA
  // reviewer reaches only through the review (the server guard limits them to adding calReviews entries).
  const LRA = 'library.edit|result.approve', ECR = 'equipment.calibrate|result.approve';
  const HANDLERS = {
    // Bulk deletes: the selection bar is built by _bulkBarHtml from the name, so a scan of the markup
    // can't see them (Jun found them live for a Technician, 14 Oct). Every bulkDelete* is listed here.
    bulkDeleteBatches: [B, T], bulkDeleteSamples: [B, T], bulkDeleteTests: [R, T], bulkDeleteProjects: [P, T],
    bulkDeleteIngredients: [L, T], bulkDeleteEquipment: [L, T], bulkDeleteParameters: [L, T], bulkDeleteTemplates: [L, T],
    bulkDeleteProcedureTemplates: [L, T], bulkDeleteDocuments: [A, T],
    flBatchCoaUI: ['coa.issue'],   // a finished batch's Certificate of Analysis (22 Nov): lab managers, QA reviewers, the owner
    flBatchHoldUI: [BH], flBatchReleaseUI: [BH], flEqHoldSuspectUI: [BH],   // a finished batch's Hold / Release, and the calibration card's bulk hold (30 Nov) (0260, as _batchHoldMay; 29 Nov)
    // formula.edit
    _compDragStart: [F], flSetReleasePanel: [F], _asmGenerateRunFromPage: [F], _asmDoeDeleteDesign: [F, T],
    dashMarkExploration: [P],   // Dashboard: Mark as Exploration sets projects' exploratory flag
    bulkDeleteFormulas: [F, T], clearCostOverride: [F], deleteCompositionRow: [F], deleteFormulationAndBack: [F, T],
    duplicateFormulationUI: [F], openCompositionModal: [F], openCostOverrideModal: [F], openFormulationModal: [F], openFormulaExamplesPicker: [F], openPasteRecipesModal: [F], flLabelSwitch: [F],   // adds the missing ingredients, then a Draft formula
    openRegisterBlendAsFormulaModal: [F], openRegisterBlendBatchAsFormulaModal: [F], restoreFormulaVersionUI: [F],
    openStabPullScheduleModal: [F],   // Stability → Time points: each formula's pull months
    saveBatchAsNewFormula: [F], setCompositionNote: [F], setCostOverride: [F], syncProposalFromBatch: [F],
    syncProposalFromVariant: [F],
    openIngReplaceInFormulasModal: [F],   // an ingredient's Usage tab: Replace in formulas… (dogfood 11 Dec)
    // Reactive balance (js/reactive.js): target and Solve save the formula.
    flRxOpenTarget: [F], flRxSaveTarget: [F], flRxOpenSolve: [F], flRxApplySolve: [F],
    // Saved on the shared formula (18 Oct): pricing. (The cost / % basis are each person's view: not here.)
    updateMarginCalc: [F], setPricingBasis: [F], setPricingFill: [F], setPricingCurrency: [F],
    flNlSet: [F],   // a formula's label serving (js/views/nutrition-label.js)
    flMarkNotMixedIn: [L],   // Composition row: marks the ingredient Not mixed in (20 Dec)
    flNlSetFr: [L],   // an ingredient's French label name, from the Label tab (12 Dec): an ingredient edit
    flFrSet: [F],   // a formula's IFRA category, product use and dosage (js/fragrance.js)
    // Shared saved views (SV1/SV2, js/saved-views.js): any write role may share (the server's fl_ws_writing).
    flSvShare: [A], flSvRenameShared: [A],
    // Change spec on a set of test reports (js/views/spec-change.js): lab managers, QA reviewers, the owner.
    openSpecChangeModal: [RA],
    // batch.record
    addBatchActualIng: [B], addSampleVariant: [B], addVariantIngredient: [B], bulkSetBatchesStatus: [B],
    bulkMakeBatches: [B],   // Formulas → More → Make batches…: it saves batches, not formulas (a Technician was refused, 22 Nov)
    clearBatchActual: [B], confirmDeleteSampleFromBatch: [B, T], copyPlannedToBatchActual: [B],
    copyProposalToBatchActual: [B], customizeBatchProcedure: [B], deleteBatchAndBack: [B, T], deleteBatchStep: [B],
    deleteSampleAndBack: [B, T], deleteSampleVariant: [B], deriveBatchFrom: [B], duplicateBatchUI: [B],
    duplicateSample: [B], duplicateSampleUI: [B], openBatchModal: [B], openBatchStepModal: [B],
    openBlendBatchesModal: [B], flBlendUseParentFormula: [B], flSampleInsteadOfFormula: [B], openBlendSamplesModal: [B], openSampleModal: [B], removeBatchActualIng: [B],
    removeVariantIng: [B], resetBatchProcedureToFormula: [B], resetBatchTheoreticalParams: [B], saveBatchActual: [B],
    saveBatchActualIng: [B], _batchRecordYield: [B], saveBatchProcedureNote: [B], saveVariantField: [B], saveVariantIng: [B],
    setBatchActualDeviation: [B], setBatchActualIngRef: [B], setVariantCanonical: [B], setVariantDeviation: [B],
    setVariantIngRef: [B],
    // result.enter
    _pcRetest: [R], addMeasAttachmentClick: [R], completeTestReportUI: [R], deleteMeasAttachmentUI: [R],
    deleteTestAndRefresh: [R, T], deleteTestAttachmentUI: [R], duplicateTestResultUI: [R],
    handleTestAttachmentInput: [R], pickTestAttachment: [R], handleTestAttachmentDrop: [R], openTestModal: [R], openNewTestReportPicker: [R], openPasteResultsModal: [R], asmOpenResultsGrid: [R],
    openCondGapModal: [R],   // Needs Attention: fill in a run condition missing from reports (47z)
    // library.edit
    _applyIngClassNow: [L], _openIngCostInlineEdit: [L], _saveIngCostInline: [L], _updateSequenceProps: [L],
    addInstrumentRowTo: [L], batchComputeInChIKeys: [L], bulkMergeSuppliers: [L], bulkSetEquipStatus: [L],
    clearSafetyGroup: [L], confirmDeleteEquipment: [L, T], confirmDeleteParameter: [L, T],
    confirmDeleteProcedureTemplate: [L, T], confirmDeleteSupplier: [L, T], deleteEqCal: [L],
    deleteIngredientAndBack: [L, T], duplicateEquipmentUI: [L], duplicateParameterUI: [L], duplicateTemplateUI: [L],
    fetchIngStructureFromTable: [L], fetchPricesFromErp: [L], ingEditIdentification: [L],
    ingPreviewFetchStructure: [L], ingPreviewMode: [L], ingPreviewReset: [L], ingPreviewUploadFile: [L],
    ingTabSetEdit: [L], ingInvSetEdit: [IR], holdLotUI: [LR], releaseLotUI: [LR], disposeLotUI: [I], _invReorderCommit: [L], lookupSafetyFromModal: [L], lookupSafetyFromPubchem: [L], openDefineUnitModal: [L], _prefsDeleteUnit: [L],
    openEqCalIntervalModal: [L], openEqCalLogModal: [EC], openEquipStatusModal: [EC], flEqCloseReviewUI: [LRA], flEqReopenReviewUI: [LRA], openEquipmentExamplesPicker: [L], openIngredientExamplesPicker: [L], openEquipmentModal: [L],
    openErpPriceSyncModal: [L], openIngredientModal: [L], openIngredientSourceModal: [L],
    openParameterExamplesPicker: [L], openParameterModal: [L], openPriceImportModal: [L],
    openProcedureExamplesPicker: [L], openProcedureTemplateModal: [L], openSupplierMergeIntoModal: [L],
    openSupplierMergeThisIntoModal: [L], openSupplierModal: [L], openTemplateExamplesPicker: [L],
    openTemplateModal: [L], removeIngredientSourceUI: [L], removeSafetyCodeAndRefresh: [L],
    removeSafetyPictogramAndRefresh: [L], removeSdsAndRefresh: [L], removeSdsFromModal: [L], saveErpUrl: [L],
    setDefaultShelfLife: [S], setPrimarySourceUI: [L],
    // inventory.move
    batchTakeOwedStock: [I], confirmBatchWeighoutStock: [I], bulkMoveFinishedGoods: [I], bulkSetInvReorder: [I], deleteBatchMovement: [I],
    deleteLotUI: [I, T], openAdjustStockModal: [I], openBatchAddMaterialModal: [I], openBatchAdjustModal: [I], openBatchWriteOffModal: [I], openBatchBestByModal: [I], resetBatchBestBy: [I],
    openBatchMoveLocationModal: [I], openLocationMoveModal: [I], openLocationRenameModal: [I], flLocMoveItems: [I], flLocRename: [I], openBatchShipModal: [I], flShipmentResendCoaUI: [I], openDisposeExpiredModal: [I], openSampleReturnModal: [I],
    openInvStocktakeModal: [I], openLotAdjustModal: [I], openReceiveLotModal: [I], receiveLot: [I],
    restoreDisposedLotUI: [I, T], restoreWriteOffUI: [I, T], setLotStrategy: [S], setLabelKindDefault: [S], setExportMark: [S], setReportBrand: [S], flReportBrandLogo: [S],
    // notebook.write
    _onNotebookFilesPicked: [N], deleteNotebookEntryAndRefresh: [N, T], expandNotebookComposer: [N],
    retractNotebookEntryUI: [N], saveNotebookComposer: [N],
    _nbInsertStart: [N], _nbMentionPick: [N],   // 35u: the composer's Start from and @ record links
    // project.edit
    duplicateProjectUI: [P], newProjectForClient: [P], openProjectModal: [P],
    // client.manage
    bulkMergeClients: [C], confirmDeleteClient: [C, T], openClientMergeIntoModal: [C],
    openClientMergeThisIntoModal: [C], openClientModal: [C], toggleClientInternal: [C], useClientSpelling: [C],
    // data.import
    importBundle: [D], importBundleClick: [D], importData: [D], importDataClick: [D], openCsvImportModal: [D],
    removeDemoDataClick: [D], restorePreviousData: [D],
    // any (holds any write capability)
    flPasteEntities: [A], runWorkflowChanges: [A],   // a workflow that changes data; runWorkflow checks each step's role itself
    // view (the page you're on decides)
    _attachConfirmDelete: [V], _attachOnFilePick: [V], _attachOpenLinkModal: [V], _attachOpenUploadMenu: [V],
    _pcNew: [V], _pcSetStatus: [V], _stepDragStart: [V], addCustomFieldRow: [V], addStepIngredient: [V],
    applyProcedureTemplate: [V], attachRemoveCover: [V], attachToggleCover: [V], confirmDelete: [V, T],
    confirmDeleteTheoreticalParam: [V], deleteStep: [V], openScanModal: [V], openStepModal: [V],
    openTheoreticalParamModal: [V], openTheoreticalParamPresets: [V], removeDocFromModal: [V],
    removeStepEquipment: [V], removeStepRef: [V], saveDocDates: [V],
  };
  // 'view': the page you're on (currentView) names the records you're changing.
  const VIEWS = [
    [/^(formulation|formulations|doe-matrix)/, F], [/^(batch|batches|sample|samples)/, B],
    [/^(test|testing|stability)/, R],
    [/^(ingredient|supplier|equipment|template|parameter|procedure-template)/, L],
    [/^(inventory|finished-goods)/, I], [/^(project|client|dashboard)/, P],
  ];
  const DATA = {
    createProject: [P], updateProject: [P], duplicateProject: [P], deleteProject: [P, T],
    createIngredient: [L], updateIngredient: [L], deleteIngredient: [L, T],
    createFormulation: [F], updateFormulation: [F], duplicateFormulation: [F], deleteFormulation: [F, T],
    restoreFormulaVersion: [F], _snapshotFormulation: [F],
    createSample: [B], updateSample: [B], duplicateSample: [B], deleteSample: [B, T],
    createBatch: [B], updateBatch: [B], duplicateBatch: [B], deleteBatch: [B, T], setBatchHold: [BH], addBatchCoa: ['coa.issue'], voidBatchCoa: ['coa.issue'],
    createTemplate: [L], updateTemplate: [L], duplicateTemplate: [L], deleteTemplate: [L, T],
    createParameter: [L], updateParameter: [L], duplicateParameter: [L], deleteParameter: [L, T],
    createEquipment: [L], updateEquipment: [ECR], duplicateEquipment: [L], deleteEquipment: [L, T],
    createProcedureTemplate: [L], updateProcedureTemplate: [L], deleteProcedureTemplate: [L, T],
    createSupplier: [L], updateSupplier: [L], deleteSupplier: [L, T],
    createTestResult: [R], updateTestResult: [R], deleteTestResult: [R, T],
    createAttachment: [R], deleteAttachment: [R],
    createLot: [I], updateLot: [I], deleteLot: [I, T], receiveLot: [I], setLotHold: [LR],
    recordStockMovement: [I], setStockOnHand: [I], reverseSampleStockMovements: [I], reverseBatchStockMovements: [I],
    createDoeDesign: [F], updateDoeDesign: [F], deleteDoeDesign: [F, T],
    createClientRecord: [P], updateClientRecord: [P], deleteClientRecord: [P, T], linkProjectsToClients: [P],
    restoreFromTrash: ['trash.delete'], restoreTrashedFileById: ['trash.delete'],
    emptyTrash: ['trash.purge'], permanentlyDeleteFromTrash: ['trash.purge'],
    importData: [D],
    // 0190: the Lab defaults, by role (the server's fl_ws_settings_guard).
    setDefaultShelfLife: [S], setLotStrategy: [S], setLabelKindDefault: [S], setExportMark: [S], setReportBrand: [S], flReportBrandLogo: [S], addCustomUnit: [L], deleteCustomUnit: [L],   // 0191: the export mark; 0205: the letterhead
    saveInstrumentImportTemplate: [R], deleteInstrumentImportTemplate: [R],
  };
  const ENTITY = {
    project: P, client: P, formulation: F, formulaVersion: F, doeDesign: F, batch: B, sample: B, testResult: R, attachment: R,
    ingredient: L, supplier: L, template: L, parameter: L, equipment: L, procedureTemplate: L, lot: I, stockMovement: I, notebookEntry: N,
  };
  const ROLES = {
    'Lab manager': ['record.read', 'project.edit', 'formula.edit', 'batch.record', 'result.enter', 'result.approve', 'library.edit', EC, 'inventory.move',
      'notebook.write', 'trash.delete', 'trash.purge', 'data.export', 'data.import', 'audit.read', 'audit.check', 'member.invite', 'member.manage', 'role.assign',
      'client.manage', 'settings.edit', 'kiosk.manage', 'wall.cross_copy', 'coa.issue', 'project.restrict', 'project.see_all', 'project.staff', LR],
    'Formulator': ['record.read', 'project.edit', 'formula.edit', 'batch.record', 'result.enter', 'library.edit', EC, 'inventory.move', 'notebook.write',
      'trash.delete', 'data.export', 'data.import', LR],
    'Technician': ['record.read', 'batch.record', 'result.enter', 'inventory.move', 'notebook.write', EC, LR],
    'QA reviewer': ['record.read', 'result.approve', 'notebook.write', 'data.export', 'audit.read', 'audit.check', 'coa.issue', LR],   // audit.check: 0187
    'Viewer': ['record.read'],
    // 3C part 2 step 4 (0185, Team session): an outside auditor for a set time, read-only, on a free seat.
    'Auditor': ['record.read', 'project.see_all', 'audit.read', 'audit.check'],
    // IT-1 (0220): security and people in the Team admin; no record capability, so nothing in the app.
    'IT admin': ['member.manage', 'security.manage', 'admin_log.read'],
  };
  // The write capabilities (fl_table_caps' set, 0135): "any" means holding one of these.
  const WRITE = [P, F, B, R, L, I, N];
  const LABEL = {
    [F]: flMsg('ui.rgm.label_edit_formulas', null, "edit formulas"), [B]: flMsg('ui.rgm.label_record_batches', null, "record batches and samples"), [R]: flMsg('ui.rgm.label_enter_results', null, "enter test results"), [L]: flMsg('ui.rgm.label_edit_libraries', null, "edit the shared libraries"),
    [I]: flMsg('ui.rgm.label_move_stock', null, "move stock"), [N]: flMsg('ui.rgm.label_write_notebook', null, "write notebook entries"), [P]: flMsg('ui.rgm.label_edit_projects', null, "edit projects"), [C]: flMsg('ui.rgm.label_manage_clients', null, "manage clients"), [D]: flMsg('ui.rgm.label_import_data', null, "import data"),
    'trash.delete': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.role-gate-map.ui.object.59d1c9babe", { defaultValue: "move records to the trash" }) : ('move records to the trash')), 'trash.purge': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.role-gate-map.ui.object.9436f62643", { defaultValue: "empty the trash" }) : ('empty the trash')), [A]: flMsg('ui.rgm.label_change_records', null, "change records here"),
    [EC]: flMsg('ui.rgm.label_calibrate', null, "log calibrations or set equipment In service / Out of service"),
    [S]: flMsg('ui.rgm.label_lab_defaults', null, "change the Lab defaults (default shelf life, lot consumption)"),
    [LR]: flMsg('ui.rgm.label_lot_hold', null, "put lots on hold or release them"), [IR]: flMsg('ui.rgm.label_move_or_release', null, "move stock or release lots"),
    // DF-1214c #10: a Technician's CoA read "can't do this".
    'coa.issue': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.role-gate-map.ui.object.f00c8b2908", { defaultValue: "issue a Certificate of Analysis" }) : ('issue a Certificate of Analysis')), [BH]: flMsg('ui.rgm.label_batch_hold', null, "hold or release a batch"),
  };

  const viewCap = (view) => { for (const [rx, cap] of VIEWS) if (rx.test(String(view || ''))) return cap; return A; };
  const resolve = (spec, view) => (spec ? [spec[0] === V ? viewCap(view) : spec[0], ...(spec[1] ? ['trash.delete'] : [])] : null);
  // A write the map doesn't know fails closed: it follows the page it's on, and one named like a delete
  // also needs trash.delete (was: any write capability, which let a Technician see live delete buttons).
  const forUnknown = (name, view) => [viewCap(view), ...(/^(bulk)?delete|^confirmDelete|Trash/i.test(String(name || '')) ? ['trash.delete'] : [])];
  // The first capability in `needed` this person lacks, or null. 'any' = holds any write capability.
  function missing(caps, needed) {
    for (const c of needed || []) {
      if (c === A ? !WRITE.some(w => caps.includes(w)) : c.includes('|') ? !c.split('|').some(x => caps.includes(x)) : !caps.includes(c)) return c;
    }
    return null;
  }
  // "Technician", or "Formulator + QA reviewer" for two roles; null when the list matches no Team role.
  function roleName(caps) {
    const exact = Object.keys(ROLES).find(r => ROLES[r].length === caps.length && ROLES[r].every(c => caps.includes(c)));
    if (exact) return exact;
    const held = Object.keys(ROLES).filter(r => r !== 'Viewer' && ROLES[r].every(c => caps.includes(c)));
    const top = held.filter(r => !held.some(o => o !== r && ROLES[r].every(c => ROLES[o].includes(c))));
    const covered = new Set(top.flatMap(r => ROLES[r]));
    return top.length && caps.every(c => covered.has(c)) ? top.join(' + ') : null;
  }
  const ROLE_LABEL = {
    'Lab manager': flMsg('ui.proj.why_lab_manager', null, "Lab manager"),
    'Formulator': flMsg('ui.rgm.role_formulator', null, "Formulator"),
    'Technician': flMsg('ui.rgm.role_technician', null, "Technician"),
    'QA reviewer': flMsg('ui.rgm.role_qa_reviewer', null, "QA reviewer"),
    'Viewer': flMsg('ui.rgm.role_viewer', null, "Viewer"),
    'Auditor': flMsg('ui.proj.why_auditor', null, "Auditor"),
    'IT admin': flMsg('ui.rgm.role_it_admin', null, "IT admin"),
  };
  function message(caps, cap) {
    const who = roleName(caps);
    const whoLabel = who ? who.split(' + ').map(r => ROLE_LABEL[r] || r).join(' + ') : null;
    // Name the roles that can (DF-1215b L10: the CoA said "Ask a lab manager or the workspace owner" in one place and
    // "Ask QA or a lab manager" in another; a QA reviewer issues CoAs).
    // Lower case but acronyms kept ("QA reviewer", "IT admin"); "an" before a vowel sound ("an auditor", "an IT admin").
    const can = Object.keys(ROLES).filter(r => cap && ROLES[r].includes(cap))
      .map(r => (ROLE_LABEL[r] || r).split(' ').map(w => /^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase()).join(' '));
    const an = r => /^[a-z]/i.test(r) && !/[\u4e00-\u9fff]/.test(r) ? (/^([aeiou]|IT\b)/i.test(r) && !/^(QA|u[nsr]i)/i.test(r) ? 'an ' : 'a ') + r : r;
    const ask = !can.length ? flMsg('ui.rgm.ask_owner', null, "Ask the workspace owner.")
      : can.length === 1 ? flMsg('ui.rgm.ask_one', { p0: an(can[0]) }, `Ask ${an(can[0])} or the workspace owner.`)
      : flMsg('ui.rgm.ask_many', { p0: can.map(an).join(flMsg('ui.rgm.role_sep', null, ", ")) }, `Ask ${can.map(an).join(', ')}, or the workspace owner.`);
    const action = LABEL[cap] || flMsg('ui.rgm.label_do_this', null, "do this");
    return whoLabel
      ? flMsg('ui.rgm.msg_with_role', { p0: whoLabel, p1: action, p2: ask }, `Your role (${whoLabel}) can't ${action}. ${ask}`)
      : flMsg('ui.rgm.msg_no_role', { p1: action, p2: ask }, `Your role can't ${action}. ${ask}`);
  }
  const api = {
    HANDLERS, VIEWS, DATA, ENTITY, ROLES, WRITE, LABEL,
    forHandler: (name, view) => resolve(HANDLERS[name], view),
    forUnknown,
    forData: (name) => resolve(DATA[name]),
    forEntity: (type) => [ENTITY[type] || A],
    missing, roleName, message,
  };
  if (typeof window !== 'undefined') window.FL_ROLE_GATE = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
