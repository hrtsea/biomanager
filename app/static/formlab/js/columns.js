// ============================================================
// COLUMN MANAGER — hide, reorder, resize
// ============================================================
const COL_DEFS = {
  documents: ['document','type','linked','version','lot','expiry','source','uploaded','size'],
  // Order MUST match the <td> render order in renderProjectRows (projects.js),
  // so applyColConfig stamps each body cell with the right data-col — without
  // this entry the tds go unstamped and resize/hide/freeze silently no-op.
  projects: ['uid','name','status','phase','priority','lead','businessUnit','site','customer','startDate','targetLaunchDate','formCount','description','actions'],
  ingredients: ['uid','name','chemicalName','cas','supplier','grade','purity','mw','density','tg','reactive','cost','stock','reorderThreshold','smiles','structure','catalog','state','storage','function','hazards','formCount','notes','actions'],
  // Card-view atoms — Name is always shown; the rest can be toggled by the
  // Card fields picker in cards mode.
  'ingredients-cards': ['structure','uid','chemicalName','cas','grade','state','function','supplier','cost','stock','purity','tg','mw','density','hazards'],
  formulations: ['uid','projectName','name','version','type','family','status','ingCount','stepCount','sampleCount','batchCount','cost','updatedAt','lastTested','application','owner','regulatoryCategory','shelfLifeMonths','actions'],
  // Card-view atoms for the Formulas page. Name is always shown; the rest
  // can be toggled by the Card fields picker in cards/group mode.
  'formulations-cards': ['uid','projectName','version','type','status','ingCount','stepCount','sampleCount','cost','updatedAt','lastTested','application','owner','regulatoryCategory','shelfLifeMonths'],
  batches: ['uid','projectName','description','lineage','formulationName','preparedDate','preparedBy','targetQuantity','actualYield','actualVolume','expiry','cost','status','sampleCount','lastTested','actions'],
  // Card-view atoms for the Batches page. Description is always shown; the
  // rest can be toggled by the Card fields picker in cards/group mode.
  // 'lineage' renders the parent + process chip when the batch is derived;
  // 'descendants' renders a derived-count chip on origin batches with
  // children; 'testCount' is a separate signal from sampleCount;
  // 'actualsStatus' surfaces whether actualComposition is logged.
  'batches-cards': ['uid','projectName','formulationName','preparedDate','preparedBy','targetQuantity','actualYield','actualVolume','expiry','cost','status','sampleCount','testCount','lastTested','lineage','descendants','actualsStatus'],
  samples: ['uid','name','projectName','formulationName','batchUid','preparedDate','preparedBy','quantity','expiry','cost','status','testsCount','lastTested','actions'],
  // Card-view atoms for the Samples page. UID is always shown; the rest
  // can be toggled by the Card fields picker in cards/group mode.
  'samples-cards': ['projectName','formulationName','batchUid','preparedDate','preparedBy','quantity','cost','status','testsCount','lastTested'],
  testing: ['uid','sampleUid','batchUid','projectName','reportName','formulationName','testDate','performedBy','lab','instrument','measurementsCount','passfail','expand'],
  // Card-view atoms for the Test Reports page. ReportName is always shown;
  // the rest can be toggled by the Card fields picker in cards/group mode.
  'testing-cards': ['sampleUid','uid','projectName','formulationName','testDate','performedBy','lab','measurementsCount','passfail'],
  parameters: ['uid','name','category','type','defaultUnit','defaultMethod','spec','version','usage','actions'],
  // Card-view atoms for Test Methods. Name is always shown.
  'parameters-cards': ['uid','category','type','defaultUnit','defaultMethod','spec','version','usage'],
  equipment: ['uid','name','category','assetTag','model','manufacturer','location','status','calibration','usage','actions'],
  // Card-view atoms for Equipment. Name + status always shown.
  'equipment-cards': ['uid','category','assetTag','model','manufacturer','location','usage'],
  // Inventory roll-up (js/views/inventory.js). DERIVED rows (one per ingredient
  // for now; source-agnostic for batches/samples/finished-goods later), so the
  // order MUST match the <td data-col> render order in _inventoryRowsHtml.
  // 'thumb' is CARDS-ONLY (the ingredient cover beside the name; the table
  // never renders it — see _INV_CARDS_ONLY in inventory-engine.js).
  inventory: ['thumb','uid','name','family','supplier','onHand','reorder','value','daysOfStock','lotBalance','lotCount','nearestExpiry','daysToExpiry','actions'],
  materials: ['thumb','uid','name','family','supplier','onHand','reorder','value','daysOfStock','lotBalance','lotCount','nearestExpiry','daysToExpiry','actions'],
  'finished-goods': ['uid','name','type','family','project','location','onHand','batchCount','latestBatch','value','expiry','status','actions'],
  clients: ['thumb','uid','name','cliKind','projectCount','activeProjects','shipmentCount','lastShipped','spellings','code','contact','email','actions'],
  // Inventory › Shipments (8 Dec): one row per shipment (js/views/shipments.js).
  shipments: ['shipDate','uid','name','shipTo','shipQty','po','coaLabel','qcOpen','project','actions'],
  // Inventory › Locations (34r): one row per place stock is kept (js/views/locations.js).
  locations: ['name','itemCount','lotCount','batchCount','sampleCount','value','nearestExpiry','actions'],
  suppliers: ['thumb','uid','name','kind','country','ingredientCount','lotCount','onHandLots','onHandValue','qualified','trial','disqualified','lastReceived','contact','actions'],
  templates: ['uid','name','industry','description','paramCount','usage','actions'],
  // Card-view atoms for Test Panels. Name is always shown; the rest
  // are toggleable via the Card fields picker.
  'templates-cards': ['uid','industry','description','paramCount','specCoverage','usage'],
  procedureTemplates: ['name','industry','description','conditions','equipment','updatedAt','actions'],
  // Card-view atoms for Procedure Templates. Name is always shown.
  'procedureTemplates-cards': ['industry','description','conditions','equipment','updatedAt'],
  projects: ['uid','name','status','phase','priority','lead','businessUnit','site','customer','startDate','targetLaunchDate','formCount','description','actions'],
  // Card-view atoms for the Projects page. Name is always shown; the rest
  // can be toggled by the Card fields picker in cards/group mode.
  'projects-cards': ['uid','status','phase','priority','lead','businessUnit','site','customer','startDate','targetLaunchDate','formCount','description'],
  // Columns (Miller-column) view preview card — js/views/tree-columns.js. One
  // config per PREVIEWED level, shared by the Projects and Formulas hosts (a
  // batch preview is the same card on both). 'tiles' = the count-tile row.
  // The picker opens on the level currently in the preview (_pcOpenPicker).
  // testTally / lastTested / costPerKg / stockLeft / sampleAge / testValues are
  // computed, not stored: the card has room for what you'd otherwise open the
  // record for (build 11n).
  'columns-project': ['tiles','testTally','lastTested','lead','phase','priority','businessUnit','site','customer','startDate','targetLaunchDate','doeCount','notebookCount'],
  'columns-formula': ['tiles','testTally','lastTested','costPerKg','version','projectName','family','type','ingCount','stepCount','updatedAt','application','owner'],
  'columns-batch':   ['tiles','testTally','lastTested','stockLeft','targetQuantity','preparedDate','preparedBy','process','actualYield','expiry','lineage'],
  'columns-sample':  ['tiles','testTally','lastTested','sampleAge','preparedDate','preparedBy','quantity','location'],
  'columns-test':    ['testValues','testDate','performedBy','lab','instrument','measurementsCount','panel'],
};
const COL_LABELS = {
  // Documents register (12 Dec: the Columns menu showed these as raw lowercase keys).
  document:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.e9312c2148", { defaultValue: "Document" }) : ('Document')), linked:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.4003e8b4ab", { defaultValue: "Linked to" }) : ('Linked to')), lot:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.e5b232190b", { defaultValue: "Lot" }) : ('Lot')), source:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.c4135d70b9", { defaultValue: "Source" }) : ('Source')), uploaded:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.9e43b91595", { defaultValue: "Uploaded" }) : ('Uploaded')), size:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.dd775b4ab1", { defaultValue: "Size" }) : ('Size')),
  uid:'ID', name:'Name', chemicalName:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.d1c7cd1ccf", { defaultValue: "Chemical Name" }) : ('Chemical Name')), cas:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.faaf909cf5", { defaultValue: "CAS Number" }) : ('CAS Number')), supplier:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.12fad5f883", { defaultValue: "Supplier" }) : ('Supplier')), grade:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.8af7b470ca", { defaultValue: "Grade" }) : ('Grade')),
  mw:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.2b1d655202", { defaultValue: "MW (g/mol)" }) : ('MW (g/mol)')), density:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.f42b07baeb", { defaultValue: "Density (g/mL)" }) : ('Density (g/mL)')), purity:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.a260bf42a8", { defaultValue: "Purity (% active)" }) : ('Purity (% active)')), tg:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.b1c7b045b4", { defaultValue: "Tg (°C)" }) : ('Tg (°C)')), smiles:'SMILES', structure:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.a75b43da6f", { defaultValue: "Structure" }) : ('Structure')),
  catalog:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.eb2bc65bd9", { defaultValue: "Catalog #" }) : ('Catalog #')), state:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.ac74e29037", { defaultValue: "State" }) : ('State')), cost:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.820484afa0", { defaultValue: "Cost" }) : ('Cost')), /* formulations.cost = Total Cost */
  storage:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.38744ce269", { defaultValue: "Storage" }) : ('Storage')), function:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.8e8b44d643", { defaultValue: "Function" }) : ('Function')), hazards:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.5e5aac677f", { defaultValue: "Hazards" }) : ('Hazards')), formCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.a5515f446e", { defaultValue: "Used In" }) : ('Used In')), notes:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.938c71c4d3", { defaultValue: "Notes" }) : ('Notes')),
  projectName:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.6ddbbd016c", { defaultValue: "Project" }) : ('Project')), project:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.6ddbbd016c", { defaultValue: "Project" }) : ('Project')), version:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.d3fe820190", { defaultValue: "Version" }) : ('Version')), type:'Type', status:'Status',
  ingCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.770b575834", { defaultValue: "Ingredients" }) : ('Ingredients')), stepCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.cde1ae1ddf", { defaultValue: "Steps" }) : ('Steps')), sampleCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.0ec1eb1cb2", { defaultValue: "Samples" }) : ('Samples')), batchCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.5be58c3d88", { defaultValue: "Batches" }) : ('Batches')), family:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.8465a929bf", { defaultValue: "Family" }) : ('Family')), instrument:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.1692b6f11c", { defaultValue: "Instrument" }) : ('Instrument')), updatedAt:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.0db0093b04", { defaultValue: "Updated" }) : ('Updated')), calibration:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.f83ae6de5d", { defaultValue: "Calibration" }) : ('Calibration')),
  description:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.4bac215f22", { defaultValue: "Description" }) : ('Description')), formulationName:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.0db7ae5138", { defaultValue: "Formula" }) : ('Formula')), preparedDate:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.5a88362257", { defaultValue: "Prepared Date" }) : ('Prepared Date')),
  preparedBy:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.361a1dab19", { defaultValue: "Prepared By" }) : ('Prepared By')), targetQuantity:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.b97f3a1c8f", { defaultValue: "Target Qty" }) : ('Target Qty')), quantity:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.aee7d9e6d5", { defaultValue: "Quantity" }) : ('Quantity')),
  batchUid:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.8e8534c6db", { defaultValue: "Batch" }) : ('Batch')), testsCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.fbacee2549", { defaultValue: "Tests" }) : ('Tests')), sampleUid:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.fa651aca38", { defaultValue: "Sample" }) : ('Sample')), reportName:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.b0e68d21e1", { defaultValue: "Report Name" }) : ('Report Name')),
  testDate:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.fcd8b034e5", { defaultValue: "Date" }) : ('Date')), performedBy:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.25af21e420", { defaultValue: "Performed By" }) : ('Performed By')), lab:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.499e24610a", { defaultValue: "Lab" }) : ('Lab')), measurementsCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.39f161a196", { defaultValue: "Measurements" }) : ('Measurements')), passfail:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.fdfb001d45", { defaultValue: "Pass / Fail" }) : ('Pass / Fail')),
  paramCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.696b63e337", { defaultValue: "Parameters" }) : ('Parameters')), specCoverage:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.efea32a09d", { defaultValue: "Spec coverage" }) : ('Spec coverage')), usage:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.5f208bad34", { defaultValue: "Usage" }) : ('Usage')), industry:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.d2451a0e90", { defaultValue: "Industry" }) : ('Industry')),
  defaultUnit:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.2a6ed0e0e5", { defaultValue: "Default Unit" }) : ('Default Unit')), defaultMethod:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.9aaf562fc5", { defaultValue: "Default Method" }) : ('Default Method')), spec:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.4b9964f524", { defaultValue: "Spec" }) : ('Spec')), version:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.d3fe820190", { defaultValue: "Version" }) : ('Version')),
  model:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.c5fd4c718d", { defaultValue: "Model" }) : ('Model')), manufacturer:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.6fc4bf6725", { defaultValue: "Manufacturer" }) : ('Manufacturer')), location:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.f494f4d2b9", { defaultValue: "Location" }) : ('Location')),
  lineage:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.ba2b8c9731", { defaultValue: "Lineage (derived from)" }) : ('Lineage (derived from)')), descendants:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.8a2ba8a505", { defaultValue: "Derived batches" }) : ('Derived batches')), testCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.901cce455b", { defaultValue: "Test count" }) : ('Test count')), actualsStatus:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.3547ef04bf", { defaultValue: "Actuals logged" }) : ('Actuals logged')), actualYield:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.3936ae02af", { defaultValue: "Actual yield" }) : ('Actual yield')), actualVolume:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.852376f614", { defaultValue: "Actual volume" }) : ('Actual volume')),
  conditions:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.44b7dfcd51", { defaultValue: "Conditions" }) : ('Conditions')), equipment:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.e930364fe4", { defaultValue: "Equipment" }) : ('Equipment')),
  category:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.7a829a2055", { defaultValue: "Category" }) : ('Category')), assetTag:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.88e63f323e", { defaultValue: "Asset Tag" }) : ('Asset Tag')),
  stock:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.55b7f53dc6", { defaultValue: "Stock" }) : ('Stock')), reorderThreshold:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.c5e2076f89", { defaultValue: "Reorder At" }) : ('Reorder At')), reactive:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.6f77f4d114", { defaultValue: "Reactive groups" }) : ('Reactive groups')),
  onHand:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.4208a0fa32", { defaultValue: "On Hand" }) : ('On Hand')), reorder:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.c5e2076f89", { defaultValue: "Reorder At" }) : ('Reorder At')), lotBalance:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.fa530dd110", { defaultValue: "Lot Balance" }) : ('Lot Balance')), lotCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.a50767d6f6", { defaultValue: "Lots" }) : ('Lots')), nearestExpiry:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.64f5947038", { defaultValue: "Nearest Expiry" }) : ('Nearest Expiry')), daysToExpiry:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.9f24293ef3", { defaultValue: "Days Left" }) : ('Days Left')), daysOfStock:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.025a082012", { defaultValue: "Days of Stock" }) : ('Days of Stock')), value:'Value',
  latestBatch:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.8340fa0686", { defaultValue: "Last Made" }) : ('Last Made')), expiry:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.111cf179c7", { defaultValue: "Expiry" }) : ('Expiry')),
  kind:'Kind', country:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.3946816703", { defaultValue: "Country" }) : ('Country')), ingredientCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.770b575834", { defaultValue: "Ingredients" }) : ('Ingredients')), onHandLots:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.e308c2951e", { defaultValue: "Lots on Hand" }) : ('Lots on Hand')), onHandValue:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.92bfacc198", { defaultValue: "On-hand Value" }) : ('On-hand Value')), qualified:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.6f70d076a1", { defaultValue: "Qualified" }) : ('Qualified')), trial:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.36382c9e1f", { defaultValue: "Trial" }) : ('Trial')), disqualified:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.e5072ecbcd", { defaultValue: "Disqualified" }) : ('Disqualified')), lastReceived:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.b107a4a58d", { defaultValue: "Last Received" }) : ('Last Received')), contact:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.5c902397f3", { defaultValue: "Contact" }) : ('Contact')),
  lead:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.86f9f6788c", { defaultValue: "Lead" }) : ('Lead')), startDate:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.4227fc7865", { defaultValue: "Start Date" }) : ('Start Date')),
  phase:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.857b9ba8ca", { defaultValue: "Phase" }) : ('Phase')), priority:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.cd34bc1203", { defaultValue: "Priority" }) : ('Priority')), businessUnit:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.78fcc39d3f", { defaultValue: "Business Unit" }) : ('Business Unit')), site:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.0ce3766a90", { defaultValue: "Site" }) : ('Site')), customer:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.6457d2a64a", { defaultValue: "Client" }) : ('Client')),
  targetLaunchDate:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.d2e47ed1de", { defaultValue: "Target Launch" }) : ('Target Launch')),
  application:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.cbc9202ff4", { defaultValue: "Application" }) : ('Application')), owner:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.2aedf35415", { defaultValue: "Owner" }) : ('Owner')), regulatoryCategory:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.de6e9de410", { defaultValue: "Reg. Category" }) : ('Reg. Category')), shelfLifeMonths:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.6103288f44", { defaultValue: "Shelf Life" }) : ('Shelf Life')),
  tiles:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.d45a0a01a5", { defaultValue: "Count tiles" }) : ('Count tiles')), doeCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.50979643df", { defaultValue: "DOE designs" }) : ('DOE designs')), notebookCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.a26e14040a", { defaultValue: "Notebook entries" }) : ('Notebook entries')), panel:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.6e0cc35b89", { defaultValue: "Panel" }) : ('Panel')), process:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.c92b85099a", { defaultValue: "Process" }) : ('Process')),
  thumb:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.3483841f52", { defaultValue: "Thumbnail (cards)" }) : ('Thumbnail (cards)')),
  testTally:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.457a2cfb94", { defaultValue: "Results" }) : ('Results')), lastTested:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.9f8355f56d", { defaultValue: "Last tested" }) : ('Last tested')), costPerKg:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.34389feaf1", { defaultValue: "Cost / kg" }) : ('Cost / kg')), stockLeft:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.f7476a4537", { defaultValue: "Stock left" }) : ('Stock left')), sampleAge:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.8ce5a828e0", { defaultValue: "Age" }) : ('Age')), testValues:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.a69b995acd", { defaultValue: "Values (first 4)" }) : ('Values (first 4)')), itemCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.ebeaa0cf18", { defaultValue: "Items" }) : ('Items')), sampleCount:(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.object.0ec1eb1cb2", { defaultValue: "Samples" }) : ('Samples')),
};
// A column's name in pickers: the page's own name first (Inventory pages: cfg.colLabels, the same words as the
// table header), else the shared one. The Shipments picker listed shipDate, shipTo, qcOpen as raw keys (33q).
function flColLabel(view, k) {
  const cfg = (typeof _invCfgFor === 'function' && view) ? _invCfgFor(view) : null;
  return (cfg && cfg.colLabels && cfg.colLabels[k]) || COL_LABELS[k] || k;
}
const NO_HIDE_COLS = new Set(['actions','expand']);
const VIEW_TABLE_ID = {
  ingredients:'ing-table', formulations:'form-table', batches:'batch-table',
  samples:'samp-table', testing:'test-table', templates:'tmpl-table',
  parameters:'param-table', equipment:'equip-table',
  procedureTemplates:'ptmpl-table', projects:'proj-table',
  inventory:'inv-table', materials:'mat-table', 'finished-goods':'fg-table', suppliers:'sup-table', clients:'cli-table', shipments:'ship-table', locations:'loc-table',
};

// Fields that should start UNSELECTED (hidden) even though they're registered
// — used for optional card atoms that would otherwise clutter a compact card.
// Each key is seeded into cfg.hidden exactly once (tracked in cfg._offSeeded, so
// re-enabling it sticks and, since _offSeeded rides the synced colConfig, no
// other device re-hides it). Adding a NEW key here later default-hides it for
// everyone on next load without disturbing keys they've already chosen.
const DEFAULT_OFF_COLS = {
  // Documents (12 Dec): Document, Type and Uploaded by default; the rest show in the preview pane and stay one tick away.
  documents: ['linked', 'version', 'lot', 'expiry', 'source', 'size'],
  // Columns-view preview card: start with the short fact list the card shipped
  // with; the rest are one click away in the Preview fields picker.
  'columns-project': ['businessUnit', 'site', 'customer', 'startDate', 'targetLaunchDate'],
  'columns-formula': ['type', 'stepCount', 'updatedAt', 'application', 'owner', 'costPerKg'],
  'columns-batch': ['actualYield', 'expiry', 'lineage', 'stockLeft'],
  'columns-sample': ['location', 'sampleAge'],
  'columns-test': ['lab', 'instrument'],
  // Formulas TABLE: application / owner / regulatory category / shelf-life are
  // useful but niche — start hidden so the list stays scannable, one click away
  // in the Columns picker. (Also queryable via search, AI, MCP, and the detail.)
  'formulations': ['application', 'owner', 'regulatoryCategory', 'shelfLifeMonths', 'lastTested'],   // Last tested (25 Oct): one click away
  'formulations-cards': ['application', 'owner', 'regulatoryCategory', 'shelfLifeMonths', 'lastTested'],
  'ingredients-cards': ['tg', 'purity', 'mw', 'density', 'stock'],
  // The ingredients TABLE lists ~22 columns — far too wide out of the box. Hide
  // the niche/least-scanned ones by default; all stay one click away in the
  // Columns picker (and any user who already turned one on keeps it — _offSeeded).
  'ingredients': ['smiles', 'structure', 'storage', 'reorderThreshold', 'catalog', 'notes', 'reactive'],   // reactive: EEW / OHV / NCO % (28 Oct)
  // Inventory: keep the default table compact — Supplier + the two redundant-with-
  // inline columns (Lots count, Days Left) start hidden, one click away.
  'inventory': ['supplier', 'lotCount', 'daysToExpiry'],
  'materials': ['supplier', 'lotCount', 'daysToExpiry'],
  // Finished Goods: Family starts hidden (Value + Expiry are live once a shelf life is set).
  'finished-goods': ['family'],
  // Suppliers: contact details are a detail-page thing; keep the list to the roll-ups.
  'suppliers': ['contact'],
  // Actual volume is only meaningful once a measured density or volume is
  // logged — most batches won't have it, so keep it off by default. One click
  // away in the Columns / Card fields picker.
  'batches': ['actualVolume', 'projectName', 'lastTested'],
  'batches-cards': ['actualVolume', 'projectName', 'lastTested'],
  'samples': ['projectName', 'lastTested'],
  'samples-cards': ['projectName', 'lastTested'],
  'testing': ['projectName'],
  'testing-cards': ['projectName'],
};
// 0267 (Jun, 3 Dec): money columns, gone for a Viewer the owner hides cost from. Applied when a view reads its hidden
// set (flColHidden) and in the picker, never written into the saved config, so the Viewer's layout comes back as it
// was when the owner turns cost on again.
const FL_COST_COLS = new Set(['cost', 'value', 'onHandValue', 'costPerKg']);
function flColHidden(view) {
  const h = new Set(getColConfig(view).hidden);
  if (typeof flCostHidden === 'function' && flCostHidden()) FL_COST_COLS.forEach(k => h.add(k));
  return h;
}
function getColConfig(view) {
  if (!db.colConfig) db.colConfig = {};
  if (!db.colConfig[view]) db.colConfig[view] = { hidden: [], order: [], widths: {} };
  const cfg = db.colConfig[view];
  const offs = DEFAULT_OFF_COLS[view];
  if (offs) {
    if (!Array.isArray(cfg._offSeeded)) cfg._offSeeded = [];
    let changed = false;
    offs.forEach(k => {
      if (cfg._offSeeded.indexOf(k) === -1) {
        cfg._offSeeded.push(k);
        if (cfg.hidden.indexOf(k) === -1) { cfg.hidden.push(k); }
        changed = true;
      }
    });
    // Once per key. Persist AND (Pro) push: the seed used to save locally only,
    // so the cloud copy never learned `_offSeeded`/the seeded `hidden` entry. Every
    // settings pull then found local ≠ cloud, repainted the view, the repaint
    // re-seeded, and the next pull repainted again — the "list refreshes itself
    // every minute" loop on any view with a DEFAULT_OFF_COLS entry (Suppliers).
    if (changed) { try { _saveColConfig(); } catch (_) {} }
  }
  return cfg;
}

// Ordered, visible keys for a view: the saved order first (unknown keys
// dropped), then any defs added since, minus the hidden set. Same resolution
// the picker uses, for renderers that build from the config (Columns preview).
function colVisibleKeys(view) {
  const cfg = getColConfig(view), defs = COL_DEFS[view] || [];
  const base = cfg.order.length ? cfg.order : defs;
  const ordered = [...base.filter(k => defs.includes(k)), ...defs.filter(k => !base.includes(k))];
  const hid = flColHidden(view);
  return ordered.filter(k => !hid.has(k));
}

// Persist a column-config change: save locally AND (Pro) push it to the
// per-user cloud blob so column layout follows the user across devices. Called
// after every hidden/order/width mutation below.
function _saveColConfig() {
  saveDB();
  try { if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.onColConfigChanged === 'function') window.__pro.onColConfigChanged(); } catch (_) {}
}

// Apply stored column widths as a scoped <style> that caps BOTH the header
// and the cells (width + max-width). Under table-layout:auto the browser
// sizes a column to its widest cell's content, so an explicit width on the
// <th> alone is ignored — a column couldn't shrink below its content. Capping
// the cells' max-width lets a column truly narrow (cells ellipsis-truncate,
// headers wrap), while every UN-resized column keeps its nice auto-fit. One
// rule per resized column, rebuilt from cfg.widths; id-scoped to the table so
// it beats the per-column max-width defaults in the stylesheet.
function _renderColWidths(table, view) {
  if (!table.id) return;
  const cfg = getColConfig(view);
  // A view may fit the columns the user hasn't sized (the composition table, 28 Oct): those widths sit in
  // window.__flAutoColWidths[table.id], never in cfg, so they aren't saved as a choice. The user's widths win.
  const auto = (typeof window !== 'undefined' && window.__flAutoColWidths && window.__flAutoColWidths[table.id]) || {};
  // A fit may also narrow the user's own widths when the pane is too small for them (window.__flSqueezeColWidths,
  // the composition table, Jun 25 Dec: "make sure column width adjustment doesn't escape"). Never saved either.
  const squeeze = (typeof window !== 'undefined' && window.__flSqueezeColWidths && window.__flSqueezeColWidths[table.id]) || {};
  const widths = { ...auto, ...(cfg.widths || {}), ...squeeze };
  // min-width is REQUIRED for widening: under table-layout:auto a bare
  // width/max-width only lets a column shrink below content — it never grows
  // past it. Pinning min = max = the target makes the column exactly that wide
  // in both directions.
  const rules = Object.keys(widths).map(col =>
    `#${table.id} th[data-col="${col}"],#${table.id} td[data-col="${col}"]{width:${widths[col]}px;min-width:${widths[col]}px;max-width:${widths[col]}px;}`
  ).join('\n');
  const styleId = 'flcolw-' + table.id;
  let st = document.getElementById(styleId);
  if (!st) { st = document.createElement('style'); st.id = styleId; document.head.appendChild(st); }
  st.textContent = rules;
}

// Natural (content-fit) width of a column: the widest of its header's UNWRAPPED
// width (the header wraps, so it's temporarily forced single-line — else a
// header-driven column is underestimated, the "average overriding" bug) and its
// body cells (nowrap + ellipsis, so scrollWidth is the full content width).
// Width-INDEPENDENT, so it's cached and only recomputed on a double-click reset.
//
// Why no separate "≤ 2 rows" floor: the resize min is ¾×natural, and because
// natural now includes the header's true single-line width, a width of ¾×that
// wraps the header to at most ceil(1 / 0.75) = 2 rows. So the ¾ min already
// guarantees ≤ 2 header rows — a measured floor would be redundant (and
// table-layout:auto makes an in-place header-height probe unreliable anyway).
function _measureColMetrics(table, view, col) {
  const th = table.querySelector(`thead th[data-col="${col}"]`);
  const cfg = getColConfig(view);
  const saved = cfg.widths[col];
  let natural = 0, floor2 = 0;
  if (th) {
    // --- natural = true CONTENT width. scrollWidth returns max(content, element
    //     width), so a column WIDER than its content would report the column
    //     width, not the content. Squeeze the column to 1px first so header +
    //     cells overflow — then scrollWidth reflects the real content width. But
    //     content that is max-width:PERCENT of the cell (e.g. .proj-chip is
    //     max-width:100%) would collapse WITH the squeezed cell and hide its
    //     width, so a temp style neutralizes percentage max-widths on this
    //     column's cell content during the squeeze. Inline style (overrides the
    //     CSS class, applies synchronously — a dynamically-inserted <style> may
    //     not take effect before the synchronous scrollWidth read). ---
    const kids = [...table.querySelectorAll(`th[data-col="${col}"] *, td[data-col="${col}"] *`)];
    const savedMax = kids.map(el => el.style.maxWidth);
    kids.forEach(el => { el.style.maxWidth = 'none'; });
    cfg.widths[col] = 1; _renderColWidths(table, view);
    const prev = th.style.whiteSpace;
    th.style.whiteSpace = 'nowrap';                  // full single-line header width
    natural = th.scrollWidth;
    th.style.whiteSpace = prev;
    table.querySelectorAll(`tbody td[data-col="${col}"]`).forEach(c => { if (c.scrollWidth > natural) natural = c.scrollWidth; });
    natural = Math.max(natural, 24);
    kids.forEach((el, i) => { el.style.maxWidth = savedMax[i]; });   // real constraints back

    // --- floor2 = smallest width where the header wraps to ≤ 2 rows. The ≤2-row
    //     threshold uses the EMPIRICAL single-line header height (measured at full
    //     width, guaranteed 1 row) plus one more line — a purely computed
    //     line-box height under-estimates the real header row (icons / min-height)
    //     and made the check always fail (floor2 == natural → couldn't narrow). ---
    const csH = getComputedStyle(th);
    let lh = parseFloat(csH.lineHeight);
    if (!isFinite(lh)) lh = (parseFloat(csH.fontSize) || 12) * 1.3;
    cfg.widths[col] = Math.round(natural); _renderColWidths(table, view);
    const h1 = th.getBoundingClientRect().height;    // 1-row baseline at full width
    const max2RowH = h1 + lh + 2;
    let lo = 24, hi = Math.max(24, Math.round(natural)), best = hi;
    for (let i = 0; i < 8; i++) {
      const mid = Math.round((lo + hi) / 2);
      cfg.widths[col] = mid; _renderColWidths(table, view);
      if (th.getBoundingClientRect().height <= max2RowH) { best = mid; hi = mid; } else lo = mid;
    }
    floor2 = best;
    // Never narrower than the header's longest word or a number cell's value: "EFFE-CTIV-E WT%" over "56.24 / %"
    // (the flattened composition, 26 Dec). Two rows of header alone let a word break.
    const wrap0 = [th.style.whiteSpace, th.style.overflowWrap, th.style.wordBreak];
    th.style.whiteSpace = 'normal'; th.style.overflowWrap = 'normal'; th.style.wordBreak = 'normal';
    cfg.widths[col] = 1; _renderColWidths(table, view);
    let word = th.scrollWidth + (parseFloat(csH.paddingRight) || 0);
    [th.style.whiteSpace, th.style.overflowWrap, th.style.wordBreak] = wrap0;
    table.querySelectorAll(`tbody td.num[data-col="${col}"]`).forEach(c => { word = Math.max(word, c.scrollWidth + (parseFloat(getComputedStyle(c).paddingRight) || 0)); });
    floor2 = Math.max(floor2, Math.min(Math.ceil(word), Math.max(floor2, Math.round(natural) + 20)));
  } else {
    table.querySelectorAll(`tbody td[data-col="${col}"]`).forEach(c => { if (c.scrollWidth > natural) natural = c.scrollWidth; });
  }
  if (saved == null) delete cfg.widths[col]; else cfg.widths[col] = saved;
  _renderColWidths(table, view);                     // restore the live table
  return { natural, floor2 };
}
const _colMetricCache = {};
function _colMetrics(table, view, col, forceRecompute) {
  const key = view + '|' + col;
  if (forceRecompute || _colMetricCache[key] == null) _colMetricCache[key] = _measureColMetrics(table, view, col);
  return _colMetricCache[key];
}

// Freeze (sticky-left) the first VISIBLE data column on horizontal scroll —
// by POSITION, so it follows column reorder/hide instead of a hard-coded key.
// The checkbox col is pinned at left:0 by static CSS; this pins the first data
// column just past it (offset = the checkbox column's width). Re-injected on
// every applyColConfig so reorder / hide / resize keep it correct. Opaque
// backgrounds (incl. zebra + hover) so scrolled cells don't bleed through.
function _renderFrozenCols(table, view) {
  if (!table.id) return;
  const styleId = 'flfreeze-' + table.id;
  let st = document.getElementById(styleId);
  // Opt-out for short tables that never scroll sideways (a report's measurement
  // list): a pinned first column there is just a stray vertical rule.
  if (table.dataset.noFreeze != null) { if (st) st.textContent = ''; return; }
  // The frozen first column follows the "Freeze header column" preference: when
  // off, nothing is pinned — the ID/checkbox columns scroll horizontally with the
  // rest of the table. (The header ROW stays sticky vertically either way.)
  if (typeof lsFreezeColOn === 'function' && !lsFreezeColOn()) {
    if (st) st.textContent = '';
    return;
  }
  // Left anchor: when a selection checkbox column exists it's pinned at left:0 by
  // static CSS, and the first data column pins just to its right (left:checkboxWidth).
  // WITHOUT a checkbox column (bulk:false views like Finished Goods / Test Reports)
  // the first data column pins at left:0 itself — an opaque sticky cell that the
  // rest of the table scrolls under, same as any frozen first column.
  const cb = table.querySelector('thead th.bulk-check-col');
  // First data <th> that isn't hidden (display:none set by the hide loop above).
  const firstVisible = Array.from(table.querySelectorAll('thead th[data-col]'))
    .find(th => th.style.display !== 'none');
  const key = firstVisible && firstVisible.dataset.col;
  if (!key) { if (st) st.textContent = ''; return; }
  // A hidden checkbox column (Documents hides it: no checkmarks, 12 Dec) takes no room: pin at 0, not the 36px fallback.
  const off = (cb && getComputedStyle(cb).display !== 'none') ? (cb.offsetWidth || 36) : 0;     // right of checkbox, or left:0 when none
  if (!st) { st = document.createElement('style'); st.id = styleId; document.head.appendChild(st); }
  const p = '#' + table.id;
  st.textContent =
    // Sticky + opaque bg for header and body cells. NO box-shadow on the header
    // here — the base thead-th rule already paints its bottom underline + right
    // divider via box-shadow, and overriding it would drop the header's bottom
    // border (only the frozen column lost it).
    // The HEADER keeps its table's own header background (opaque already): giving it the
    // body's surface colour made the pinned ID header a different shade from every other
    // header in dark mode (Jun, 2026-10-13). Body cells take the list row colours.
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.text.assigned.98c9c938e8", { defaultValue: "{{p0}} th[data-col=\"{{p1}}\"],{{p2}} td[data-col=\"{{p3}}\"]{position:sticky;left:{{p4}}px;z-index:1;}", p0: p, p1: key, p2: p, p3: key, p4: off }) : (`${p} th[data-col="${key}"],${p} td[data-col="${key}"]{position:sticky;left:${off}px;z-index:1;}`)) +
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.text.assigned.e8af7108a6", { defaultValue: "{{p0}} td[data-col=\"{{p1}}\"]{background:var(--fl-list-row, var(--dk-surface, #fff));}", p0: p, p1: key }) : (`${p} td[data-col="${key}"]{background:var(--fl-list-row, var(--dk-surface, #fff));}`)) +
    // Body cells: add the right divider so the frozen block reads as pinned.
    // Match the row's background transition so the frozen cell fades in on hover
    // in sync with the rest of the row (else it snaps to the hover colour early).
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.text.assigned.15832d761a", { defaultValue: "{{p0}} td[data-col=\"{{p1}}\"]{box-shadow:inset -1px 0 0 var(--border);transition:background 0.1s;}", p0: p, p1: key }) : (`${p} td[data-col="${key}"]{box-shadow:inset -1px 0 0 var(--border);transition:background 0.1s;}`)) +
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.text.assigned.f30f2ee4da", { defaultValue: "{{p0}} thead th[data-col=\"{{p1}}\"]{z-index:3;}", p0: p, p1: key }) : (`${p} thead th[data-col="${key}"]{z-index:3;}`)) +
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.text.assigned.d96b44616f", { defaultValue: "{{p0}} tbody tr.row-band td[data-col=\"{{p1}}\"]{background:var(--fl-list-band, var(--dk-band, #eef1f6));}", p0: p, p1: key }) : (`${p} tbody tr.row-band td[data-col="${key}"]{background:var(--fl-list-band, var(--dk-band, #eef1f6));}`)) +
    // The row-hover colour through a variable Dark redefines (it was a fixed light blue,
    // a pale box on the pinned column of a dark row).
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.text.assigned.3a3855987c", { defaultValue: "{{p0}} tbody tr:hover td[data-col=\"{{p1}}\"]{background:var(--fl-row-hover, #dce8fc);}", p0: p, p1: key }) : (`${p} tbody tr:hover td[data-col="${key}"]{background:var(--fl-row-hover, #dce8fc);}`)) +
    // Selected rows: the frozen cell joins the blue selection fill + outline. It
    // keeps its right divider and gains the run-aware top/bottom edges (top only
    // on the run's first row, bottom only on the last — dropped between adjacent
    // selected rows) so the outline stays continuous across the frozen column.
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.text.assigned.2259e1c636", { defaultValue: "{{p0}} tbody tr.row-selected td[data-col=\"{{p1}}\"]{background:var(--primary-soft);box-shadow:inset -1px 0 0 var(--border);}", p0: p, p1: key }) : (`${p} tbody tr.row-selected td[data-col="${key}"]{background:var(--primary-soft);box-shadow:inset -1px 0 0 var(--border);}`)) +
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.text.assigned.9050bf3402", { defaultValue: "{{p0}} tbody tr.row-selected.sel-run-top td[data-col=\"{{p1}}\"]{box-shadow:inset -1px 0 0 var(--border),inset 0 1px 0 var(--primary);}", p0: p, p1: key }) : (`${p} tbody tr.row-selected.sel-run-top td[data-col="${key}"]{box-shadow:inset -1px 0 0 var(--border),inset 0 1px 0 var(--primary);}`)) +
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.text.assigned.772d0777d0", { defaultValue: "{{p0}} tbody tr.row-selected.sel-run-bottom td[data-col=\"{{p1}}\"]{box-shadow:inset -1px 0 0 var(--border),inset 0 -1px 0 var(--primary);}", p0: p, p1: key }) : (`${p} tbody tr.row-selected.sel-run-bottom td[data-col="${key}"]{box-shadow:inset -1px 0 0 var(--border),inset 0 -1px 0 var(--primary);}`)) +
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.text.assigned.3b735b1271", { defaultValue: "{{p0}} tbody tr.row-selected.sel-run-top.sel-run-bottom td[data-col=\"{{p1}}\"]{box-shadow:inset -1px 0 0 var(--border),inset 0 1px 0 var(--primary),inset 0 -1px 0 var(--primary);}", p0: p, p1: key }) : (`${p} tbody tr.row-selected.sel-run-top.sel-run-bottom td[data-col="${key}"]{box-shadow:inset -1px 0 0 var(--border),inset 0 1px 0 var(--primary),inset 0 -1px 0 var(--primary);}`)) +
    // Mousedown press feedback carries across the frozen cell too (light outline
    // before release commits the selection). Single row, so top + bottom always.
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.text.assigned.e74402cf66", { defaultValue: "{{p0}} tbody tr.row-pressed td[data-col=\"{{p1}}\"]{background:var(--dk-subtle, #f8fafc);box-shadow:inset -1px 0 0 var(--border),inset 0 1px 0 #bfdbfe,inset 0 -1px 0 #bfdbfe;}", p0: p, p1: key }) : (`${p} tbody tr.row-pressed td[data-col="${key}"]{background:var(--dk-subtle, #f8fafc);box-shadow:inset -1px 0 0 var(--border),inset 0 1px 0 #bfdbfe,inset 0 -1px 0 #bfdbfe;}`)) +
    // Press/select must be INSTANT on the frozen cell (the 0.1s transition above
    // is only for hover-sync — on mousedown it made the sticky column lag a beat
    // behind the rest of the row).
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.text.assigned.6b82d55d70", { defaultValue: "{{p0}} tbody tr.row-pressed td[data-col=\"{{p1}}\"],{{p2}} tbody tr.row-selected td[data-col=\"{{p3}}\"]{transition:none;}", p0: p, p1: key, p2: p, p3: key }) : (`${p} tbody tr.row-pressed td[data-col="${key}"],${p} tbody tr.row-selected td[data-col="${key}"]{transition:none;}`));
}

function colsBtn(view, label, iconOnly) {
  const lbl = label || 'Columns';
  if (iconOnly) {
    return `<button class="btn btn-secondary btn-sm" onclick="openColPicker('${view}',event.currentTarget)" style="white-space:nowrap" title="${esc(lbl)}" aria-label="${esc(lbl)}"><img class="svg-icon" src="icns-svg/actions/cogwheel.svg?v=647f3cf745" alt=""></button>`;
  }
  return `<button class="btn btn-secondary btn-sm" onclick="openColPicker('${view}',event.currentTarget)" style="white-space:nowrap"><img class="svg-icon" src="icns-svg/actions/cogwheel.svg?v=647f3cf745" alt=""> ${lbl}</button>`;
}

// Exportable text of one table cell. A cell can hold decorative, non-data
// content — most notably the favorite ★/☆ star (a literal glyph, so it survives
// textContent) — which was bleeding into the exported value and corrupting the
// Name column and its sort. Precedence: an explicit `data-export-value` wins
// (a view sets it where the visible cell fuses id+name or shows an abbreviation);
// otherwise drop the star and anything marked `data-export-skip`, then read the
// remaining text. Fast path: cells with no decoration read textContent directly.
function _lsCellExportText(td, forPrint) {
  if (!td) return '';
  // A cell whose list suits a file and not a narrow printed column gives print its short form.
  const pv = forPrint && td.dataset ? td.dataset.printValue : null;
  if (pv != null) return pv.trim().replace(/\s+/g, ' ');
  const dv = td.dataset ? td.dataset.exportValue : null;
  if (dv != null) return dv.trim().replace(/\s+/g, ' ');
  const clean = s => (s || '').trim().replace(/\s+/g, ' ');
  if (!td.querySelector('.fav-star, [data-export-skip]')) return clean(td.textContent);
  const clone = td.cloneNode(true);
  clone.querySelectorAll('.fav-star, [data-export-skip]').forEach(el => el.remove());
  return clean(clone.textContent);
}

function getTableData(tableId, opts) {
  const table = document.getElementById(tableId);
  if (!table) return { headers: [], rows: [] };
  // Use only the first <thead tr> — skips filter rows, checkbox columns (no data-col), and hidden/action cols
  const headerRow = table.querySelector('thead tr');
  const allThs = headerRow ? Array.from(headerRow.children).filter(el => el.tagName === 'TH') : [];
  const skip = new Set(['actions','expand','_actions']);
  const visible = allThs
    .map((th, i) => ({ th, i, col: th.dataset.col }))
    .filter(({ th, col }) => col && th.style.display !== 'none' && !skip.has(col)
      && !(th.classList.contains('fl-cost') && document.body.classList.contains('fl-cost-hidden')));   // 0267: CSS hides these, not inline
  // The header's own label: a control inside it (Formulas' "All" toggle) isn't part of the name (Team check, 6 Nov: "Ingredients All").
  const headerLabel = (th) => {
    const whole = th.textContent.replace(/[↑↓↕⠿]/g, '').trim();
    if (typeof th.cloneNode !== 'function') return whole;
    const c = th.cloneNode(true);
    c.querySelectorAll('button, input, select').forEach(x => x.remove());
    return c.textContent.replace(/[↑↓↕⠿]/g, '').trim() || whole;
  };
  const headers = visible.map(({ th }) => headerLabel(th));
  const rows = [], ids = [], rowIds = [];
  // The list's own rows: an expanded report's measurements table nests its own rows, and its header came out as a row.
  Array.from(table.tBodies).flatMap(b => Array.from(b.rows)).forEach(tr => {
    const tds = Array.from(tr.children);
    if (!tds.length) return;
    if (tds.some(td => (td.colSpan || 1) > 2)) return; // skip colspan expand rows
    if (tr.classList.contains('filter-row')) return;    // skip filter rows in tbody (safety)
    const cells = visible.map(({ i }) => _lsCellExportText(tds[i], !!(opts && opts.print)));
    if (cells.some(c => c)) { rows.push(cells); rowIds.push(tr.dataset.rowId || null); if (tr.dataset.rowId) ids.push(tr.dataset.rowId); }
  });
  // ES1 (Team): a list of formulas or test reports takes each row's approval out with it (CSV, XLSX and print alike).
  const sig = typeof flApprovalExportCells === 'function' ? flApprovalExportCells(rowIds) : null;
  if (sig) { headers.push(...sig.headers); rows.forEach((r, k) => r.push(...sig.cells[k])); }
  return { headers, rows, ids };   // ids: the rows' records (EX1: which restricted projects are in the export)
}
// EX1: the records behind a list's rows, for the export gate and the file's mark.
function _tableRecords(data) { return typeof flRecordsByIds === 'function' && data && data.ids ? flRecordsByIds(data.ids) : []; }

function exportTableCSV(tableId, filename) {
  const data = getTableData(tableId), recs = _tableRecords(data);
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a CSV of a list', { records: recs, format: 'CSV' })) return;   // what members can take out (0114); EX1
  const { headers, rows } = data;
  if (!headers.length) return;
  // Use shared csvCell helper — adds formula-injection guard. Falls
  // back to always-quote behavior if utils.js isn't loaded (defensive).
  const esc = (typeof csvCell === 'function')
    ? csvCell
    : s => `"${String(s).replace(/"/g, '""')}"`;
  const csv = [headers, ...rows].map(r => r.map(esc).join(',')).join('\r\n');
  const blob = new Blob(['﻿' + (typeof flRestrictedCsvPrefix === 'function' ? flRestrictedCsvPrefix(recs) : '') + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename.endsWith('.csv') ? filename : filename + '.csv';
  document.body.appendChild(a); a.click();
  document.body.removeChild(a); URL.revokeObjectURL(url);
}

function printTable(tableId, title) {
  const data = getTableData(tableId, { print: true }), recs = _tableRecords(data);
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a print of a list', { records: recs, format: 'print' })) return;   // what members can take out (0114); EX1
  let { headers, rows } = data;
  if (!headers.length) return;
  // A column with nothing in it on any row stays off paper, and a short value (an ID, a status, a date) stays on one
  // line (30 Nov, Equipment list: Asset tag, Location and Calibration printed a column of dashes; "EQP-/0002",
  // "In/service" broke in two).
  const _blank = c => { const v = String(c == null ? '' : c).trim(); return !v || v === '—' || v === '-'; };
  if (rows.length) {
    const keep = headers.map((h, i) => rows.some(r => !_blank(r[i])));
    if (keep.some(Boolean) && keep.some(k => !k)) { headers = headers.filter((h, i) => keep[i]); rows = rows.map(r => r.filter((c, i) => keep[i])); }
  }
  const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const _short = c => String(c == null ? '' : c).length <= 14;
  const thHtml = headers.map(h => `<th>${esc(h)}</th>`).join('');
  const tbodyHtml = rows.map((r, ri) =>
    `<tr class="${ri%2?'alt':''}">${r.map(c => `<td${_short(c) ? ' class="nw"' : ''}>${esc(c)}</td>`).join('')}</tr>`
  ).join('') || `<tr><td colspan="${headers.length}" style="text-align:center;color:#888">No data</td></tr>`;
  const win = flOpenPrintWindow('width=1000,height=700');
  if (!win) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.message.toast.f29e0b240a", { defaultValue: "Couldn’t open the print view. Try again." }) : ('Couldn\u2019t open the print view. Try again.'))); return; }
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
  <style>
    *{box-sizing:border-box;margin:0;padding:0}
    body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:11px;color:var(--dk-text, #1e293b);padding:24px}
    h1{font-size:16px;font-weight:700;margin-bottom:4px}
    .meta{font-size:10px;color:var(--dk-muted, #64748b);margin-bottom:16px}
    table{width:100%;border-collapse:collapse}
    th{background:var(--dk-raised, #f1f5f9);padding:6px 10px;text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.05em;border:1px solid var(--dk-line, #cbd5e1);font-weight:600}
    td{padding:6px 10px;border:1px solid var(--dk-line-soft, #e2e8f0);vertical-align:top}
    tr.alt td{background:var(--dk-subtle, #f8fafc)}
    td.nw{white-space:nowrap}
    .meta{color:var(--dk-text-3, #475569)}
    @media print{body{padding:12px}button{display:none}}
    ${headers.length > 8 ? `@page{size:landscape;margin:10mm}
    body{font-size:9.5px;width:960px}
    th{padding:4px 6px;font-size:8.5px;letter-spacing:.02em}
    td{padding:4px 6px}
    @media print{body{padding:0}}` : ''}
  </style></head>
  <body>
    ${typeof flRestrictedMarkHtml === 'function' ? flRestrictedMarkHtml(recs) : ''}
    <h1>${esc(title)}</h1>
    <div class="meta">Exported ${new Date().toLocaleString()} · ${rows.length} record${rows.length!==1?'s':''}</div>
    <table><thead><tr>${thHtml}</tr></thead><tbody>${tbodyHtml}</tbody></table>
    <script>
      // Every column on the page: a table still wider than a landscape page shrinks to fit.
      (function(){var t=document.querySelector('table');if(${headers.length > 8}&&t&&t.scrollWidth>960)document.body.style.zoom=Math.max(.5,960/t.scrollWidth);})();
      setTimeout(()=>{window.print();},400)
    <\/script>
  </body></html>`);
  win.document.close();
  if (typeof flPreparePrintWindow === "function") flPreparePrintWindow(win);
}

function applyColConfig(tableId, view) {
  const table = document.getElementById(tableId);
  if (!table) return;
  const cfg = getColConfig(view);
  const defs = COL_DEFS[view] || [];

  // Reorder thead using data-col → th mapping (idempotent)
  const headerRow = table.querySelector('thead tr');
  if (headerRow && cfg.order.length) {
    const keyToTh = {};
    Array.from(headerRow.children).forEach(th => { if (th.dataset.col) keyToTh[th.dataset.col] = th; });
    const orderedKeys = [...cfg.order, ...defs.filter(k => !cfg.order.includes(k))];
    orderedKeys.forEach(k => { if (keyToTh[k]) headerRow.appendChild(keyToTh[k]); });
  }

  // Stamp fresh tbody tds with data-col (in original defs order) — ONLY for tables
  // whose rows don't already carry it.
  //
  // The bulk-checkbox cell is identified by its CLASS, not by arithmetic. This
  // used to infer it as "tds.length === defs.length + 1", which silently fails
  // whenever a view renders a CONDITIONAL column. The documents register does:
  // `expiry` is Pro-gated, so on Free the row is bulk + 8 data cells = 9, and
  // COL_DEFS.documents is also 9 (it always lists expiry). The counts coincide,
  // the bulk cell is not skipped, and every cell is then stamped with the name of
  // the column BEFORE it — the checkbox becomes 'type', the type badge becomes
  // 'document', and so on. The reorder pass above then moves real columns by those
  // wrong keys, which is the visible misalignment Jun reported 2026-07-24.
  //
  // Counting cells to identify a cell is the bug; ask what the cell IS instead.
  // The second guard also matters: if the row already has data-col (every current
  // view emits it), we must not restamp by index, because index-stamping cannot
  // represent an absent conditional column.
  table.querySelectorAll('tbody tr').forEach(tr => {
    const tds = Array.from(tr.children);
    const skip = (tds[0] && tds[0].classList.contains('bulk-check-col')) ? 1 : 0;
    const dataTds = tds.slice(skip);
    if (dataTds.length === defs.length && !dataTds[0]?.dataset.col) {
      dataTds.forEach((td, i) => { td.dataset.col = defs[i]; });
    }
  });

  // Reorder tds to match current th order
  if (cfg.order.length) {
    const thOrder = Array.from(table.querySelectorAll('thead th')).map(th => th.dataset.col).filter(Boolean);
    table.querySelectorAll('tbody tr').forEach(tr => {
      const keyToTd = {};
      Array.from(tr.children).forEach(td => { if (td.dataset.col) keyToTd[td.dataset.col] = td; });
      thOrder.forEach(k => { if (keyToTd[k]) tr.appendChild(keyToTd[k]); });
    });
  }

  // Apply hiding by data-col
  const hiddenSet = flColHidden(view);
  Array.from(table.querySelectorAll('thead th')).forEach(th => {
    th.style.display = (th.dataset.col && hiddenSet.has(th.dataset.col)) ? 'none' : '';
  });
  table.querySelectorAll('tbody tr').forEach(tr => {
    Array.from(tr.children).forEach(td => {
      if (td.dataset.col) td.style.display = hiddenSet.has(td.dataset.col) ? 'none' : '';
    });
  });

  // Apply stored widths via a scoped style that caps header + cells, so a
  // resized column can shrink below its content (see _renderColWidths).
  _renderColWidths(table, view);

  // Freeze the checkbox (CSS, always col 1) + the first VISIBLE data column on
  // horizontal scroll. Position-based, not hard-coded: reorder/hide a column
  // and the freeze follows whatever is first.
  _renderFrozenCols(table, view);

  // Add resize handles and header drag-to-reorder
  enableColResize(table, view);
  enableColHeaderDrag(table, view);
}

// Freeze a fill-the-pane table's column widths at what they currently RENDER as,
// so a drag maps 1:1 (see the call site in enableColResize for the full why).
// Gated on the CSS that CAUSES the drift — a min-width that forces the table to
// fill its pane (`min-width:100%`, the two composition tables). Ordinary tables
// compute min-width:0px and are left completely alone, keeping their auto-fit.
// Note the gate can't be "do the declared widths match what's painted?": a table
// with no stored widths yet has nothing to compare, which is exactly the case
// that drifts worst.
function _pinRenderedWidths(table, view, cfg) {
  let minW = '';
  try { minW = getComputedStyle(table).minWidth || ''; } catch (_) { return; }
  if (!minW || minW === '0px' || minW === 'auto' || minW === 'none') return;
  cfg.widths = cfg.widths || {};
  const ths = [...table.querySelectorAll('thead th[data-col]')]
    .filter(th => !th.closest('tr.filter-row'));
  if (!ths.length) return;
  // Write what is already on screen, so pinning is visually a no-op — it only
  // makes the declared total equal the pane, leaving no slack to absorb the drag.
  let pinned = 0;
  ths.forEach(th => {
    const w = th.getBoundingClientRect().width;
    if (w > 0) { cfg.widths[th.dataset.col] = w; pinned++; }
  });
  if (pinned) _renderColWidths(table, view);
}

function enableColResize(table, view) {
  table.querySelectorAll('thead th').forEach(th => {
    if (th.closest('tr.filter-row')) return; // filter-row cells resize with their column automatically
    // Only this table's own columns: a table inside a cell (a test report's expanded rows) got handles that did
    // nothing, since its headers have no data-col (27 Nov).
    if (th.closest('table') !== table || !th.dataset.col) return;
    if (th.querySelector('.col-rh')) return;
    const h = document.createElement('span');
    h.className = 'col-rh';
    th.appendChild(h);
    // The handle sits inside the sortable <th>, so a plain click on it (or a
    // sub-2px nudge that doesn't count as a drag) bubbles to the header's
    // onclick="toggleSort" and resorts the table. Swallow clicks on the handle
    // itself — resizing should never sort. (Drags that end elsewhere are
    // covered by the _colResizeJustEnded guard in toggleSort.)
    h.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); });
    // Double-click the resize bar → auto-fit the column on its LEFT (its own
    // column) back to content width, by dropping the manual width override.
    h.addEventListener('dblclick', e => {
      e.stopPropagation(); e.preventDefault();
      const col = th.dataset.col;
      if (!col) return;
      const cfg = getColConfig(view);
      // The composition table fits its columns itself (_compAutoFit): a double-click gives a dragged column back to
      // that fit instead of pinning another width, so a drag is never for good (Jun, 1 Dec: "dragged", 25l).
      if (view === 'composition' && typeof _compRefit === 'function') {
        delete cfg.widths[col];
        db.colConfig[view] = cfg; _saveColConfig();
        _compRefit();
        return;
      }
      // Auto-fit to the column's CONTENT width. Setting an explicit width (rather
      // than clearing it back to the CSS auto width) is what lets the name /
      // description / chemicalName columns grow past their CSS max-width:240 cap,
      // so the longest value shows in full instead of being chopped. Capped so a
      // single very long outlier cell can't create a monster column.
      const m = _colMetrics(table, view, col, /*forceRecompute*/ true);
      if (m.natural) {
        cfg.widths[col] = Math.round(Math.min(m.natural, 560));
        db.colConfig[view] = cfg; _saveColConfig();
        _renderColWidths(table, view);
        if (typeof flFitChips === 'function') flFitChips(table);
      }
    });
    h.addEventListener('mousedown', e => {
      e.stopPropagation(); e.preventDefault();
      const col = th.dataset.col;
      const cfg = getColConfig(view);
      // PIN THE STRETCH SLACK before measuring. A table declared
      // `table-layout:fixed; width:max-content; min-width:100%` (the two
      // composition tables) is forced to fill its pane, so when the stored
      // widths total LESS than the pane the browser spreads the leftover across
      // every column. Two consequences while dragging: the column renders wider
      // than the width we asked for, and a +1px change is partly absorbed by the
      // slack shrinking elsewhere — so the edge crawls behind the cursor (drag
      // `notes` 150px right, the edge moves 3px). Snapshotting every column's
      // RENDERED width into cfg.widths first makes the declared total equal the
      // pane: no slack is left to absorb the drag, so every pixel maps 1:1 and
      // the table simply starts scrolling (wrappers are overflow-x:auto). No-op
      // on the ordinary tables, where declared already equals rendered.
      // What the user had sized before this drag: the pin below writes every column, but only the dragged one (and
      // the neighbour that gave or took its room) become choices on release (composition, Jun 25 Dec).
      const before = new Set(Object.keys(cfg.widths || {}));
      if (window.__flSqueezeColWidths) delete window.__flSqueezeColWidths[table.id];
      window._colResizing = true;
      _pinRenderedWidths(table, view, cfg);
      // Sub-pixel start width (offsetWidth rounds to an integer, which makes the
      // drag coarse/jumpy). Cells are box-sizing:border-box (see CSS) so this
      // border-box width maps 1:1 onto the width we set.
      const startX = e.clientX, startW = th.getBoundingClientRect().width;
      // Bounds relative to the column's cached natural (content-fit) width:
      //   • max = 1.5× natural — allows widening past content, but not absurdly.
      //   • min = ¾× natural, but HARD-floored at floor2 (the measured ≤2-row
      //     header width) so a narrow drag never wraps the header past 2 rows /
      //     clips a word — the 2-row rule wins over the ¾ target when they
      //     conflict. Then bounded by the current width so a drag never snaps
      //     the column the "wrong" way. Empty columns fall back to a 40px floor.
      // RE-MEASURE ON GRAB (forceRecompute), rather than trusting the cache. The
      // metrics are width-independent, so caching them is normally right — but a
      // cached floor2 can predate a header/content change (or a measurement taken
      // while the column sat at a different width), and a floor2 that reads LOW
      // lets the drag narrow past the ≤2-row header width the floor exists to
      // protect: observed on the composition table, a column dragged to 46px
      // against a true floor2 of 59, wrapping the header to four rows. One probe
      // per drag (the same one double-click already runs), not per mousemove.
      const m = col ? _colMetrics(table, view, col, /*forceRecompute*/ true) : { natural: 0, floor2: 0 };
      const natural = m.natural;
      // Max = 1.5× natural, but NEVER below "the current width + 400", and hard-
      // capped at 800. The old `Math.max(startW, natural * 1.5)` collapsed to
      // startW for any column already wider than 1.5× its content — and the
      // composition defaults are deliberately generous (notes 150px for 57px of
      // text, unit 90 for 56), so those columns computed a ceiling equal to their
      // own width and could not be widened AT ALL: the cursor moved, the edge
      // stood still. A ceiling that can mean "no growth" is the bug; 800 keeps
      // "not absurd".
      const maxW = col
        ? Math.max(startW, Math.min(800, Math.max(natural ? natural * 1.5 : 1200, startW + 400)))
        : Infinity;
      // Min = the measured ≤2-row header width (floor2), hard-floored at 40px.
      // The old ¾×natural soft-min blocked narrowing whenever a column was
      // already narrower than ¾ of its content width (common in Formulas, where
      // several columns hold wide content), so a left-drag couldn't reach the
      // real minimum. floor2 already stops the header wrapping past 2 rows.
      const minW = (col && natural) ? Math.max(40, Math.min(startW, m.floor2)) : 40;   // already narrower: a grab never jumps it wider
      // NARROWING A TABLE THAT FILLS ITS PANE (build 39w). Pinning removes the
      // slack at the start, but a narrower column makes the declared total LESS
      // than the pane again, and min-width:100% hands the difference back to
      // every column, the dragged one included — measured on the composition
      // table, a 40px drag left moved the edge 29px (Ingredient), 15 (% of
      // total), 11 (Role) and 3 (Notes). Jun: "mouse moves about 2× the divider".
      // So the room a narrower column gives up goes to its RIGHT-HAND
      // neighbour, like a split-pane divider: the edge follows the cursor 1:1,
      // the columns to its left stand still and the table still fills the pane.
      // A table already wider than its pane (scrolling) just shrinks first; the
      // neighbour only takes up what would otherwise leave the pane short.
      let fillW = 0, tableW0 = 0, nbCol = '', nbW0 = 0, nbMin = 40;
      if (col && cfg.widths && cfg.widths[col] != null) {
        try {
          const mw = getComputedStyle(table).minWidth || '';
          const wrap = table.parentElement;
          if (wrap && mw && mw !== '0px' && mw !== 'auto' && mw !== 'none') {
            const ws = getComputedStyle(wrap);
            fillW = wrap.clientWidth - (parseFloat(ws.paddingLeft) || 0) - (parseFloat(ws.paddingRight) || 0);
            tableW0 = table.getBoundingClientRect().width;
            let nb = th.nextElementSibling;
            while (nb && !(nb.dataset && nb.dataset.col && cfg.widths[nb.dataset.col] != null)) nb = nb.nextElementSibling;
            if (nb) { nbCol = nb.dataset.col; nbW0 = cfg.widths[nbCol]; nbMin = Math.max(40, _colMetrics(table, view, nbCol, true).floor2 || 0); }
          }
        } catch (_) { fillW = 0; }
      }
      let moved = false;
      const onMove = e => {
        if (Math.abs(e.clientX - startX) > 2) moved = true;
        let w = Math.min(maxW, Math.max(minW, startW + e.clientX - startX));  // fractional, capped
        if (col && nbCol && fillW > 0) {
          // Widening a table that fits its pane takes the room from the right-hand neighbour, down to its own floor,
          // so the table never runs past the pane (Jun, 25 Dec: "doesn't escape"). A table already scrolling widens.
          const slack = Math.max(0, fillW - tableW0);
          if (tableW0 <= fillW + 1 && w - startW > slack) w = Math.min(w, startW + slack + Math.max(0, nbW0 - nbMin));
          const short = fillW - (tableW0 + (w - startW));   // >0: room for the neighbour; <0: what it gives up
          cfg.widths[nbCol] = tableW0 <= fillW + 1 ? nbW0 + short : nbW0 + Math.max(0, short);
        }
        if (col) { cfg.widths[col] = w; _renderColWidths(table, view); }  // caps header + cells → live narrowing
        else { th.style.width = w + 'px'; th.style.minWidth = w + 'px'; }  // unkeyed cell fallback
        // NOTE: do NOT re-fit chips here. Re-collapsing on every mousemove makes
        // chips pop in/out and the truncation width chase the cursor (jumpy). The
        // column narrows live; the chip re-fit is deferred to mouseup (onUp).
      };
      const onUp = () => {
        window._colResizing = false;
        if (col && view === 'composition' && typeof _compRefit === 'function') {
          Object.keys(cfg.widths).forEach(k => { if (!before.has(k) && k !== col && k !== nbCol) delete cfg.widths[k]; });
          db.colConfig[view] = cfg; _saveColConfig();
          _compRefit();
        } else if (col) { db.colConfig[view] = cfg; _saveColConfig(); }  // cfg.widths[col] already set live
        if (typeof flFitChips === 'function') flFitChips(table);   // re-fit chips ONCE, to the final width
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        // If the user actually dragged, swallow the click browsers synthesise
        // after mouseup — otherwise it resorts the table. Two layers, because
        // the capture-swallow alone is unreliable when the click lands on the
        // th itself (its inline onclick was registered first, so it runs before
        // a mouseup-added capture listener at the target):
        //   1) a timestamp flag toggleSort() checks and ignores (bulletproof);
        //   2) the capture-phase swallow for clicks on the handle/children.
        if (moved) {
          window._colResizeJustEnded = Date.now();
          const swallow = ev => { ev.stopImmediatePropagation(); ev.preventDefault(); };
          th.addEventListener('click', swallow, { capture: true, once: true });
          setTimeout(() => th.removeEventListener('click', swallow, { capture: true }), 0);
        }
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  });
}

// ---- Data-table column header drag-to-reorder ----
let _colDragSrc = null; // col key being dragged

function enableColHeaderDrag(table, view) {
  Array.from(table.querySelectorAll('thead th')).forEach(th => {
    if (th.closest('tr.filter-row')) return;       // skip filter rows
    if (!th.dataset.col) return;                   // skip unkeyed cells (bulk checkbox)
    if (NO_HIDE_COLS.has(th.dataset.col)) return;  // actions / expand stay fixed
    if (th.dataset.dragInit) return;               // already wired up this session
    th.dataset.dragInit = '1';
    th.setAttribute('draggable', 'true');

    th.addEventListener('dragstart', e => {
      _colDragSrc = th.dataset.col;
      e.dataTransfer.effectAllowed = 'move';
      // Use setData as a required step (Firefox needs it)
      e.dataTransfer.setData('text/plain', th.dataset.col);
      setTimeout(() => { th.style.opacity = '0.45'; }, 0);
    });

    th.addEventListener('dragend', () => {
      th.style.opacity = '';
      _colDragSrc = null;
      table.querySelectorAll('thead th').forEach(t => t.classList.remove('col-drag-over'));
    });

    th.addEventListener('dragover', e => {
      if (!_colDragSrc || _colDragSrc === th.dataset.col) return;
      if (NO_HIDE_COLS.has(th.dataset.col)) return; // can't drop onto actions
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      table.querySelectorAll('thead th').forEach(t => t.classList.remove('col-drag-over'));
      th.classList.add('col-drag-over');
    });

    th.addEventListener('dragleave', () => th.classList.remove('col-drag-over'));

    th.addEventListener('drop', e => {
      e.preventDefault();
      th.classList.remove('col-drag-over');
      const srcKey = _colDragSrc;
      const dstKey = th.dataset.col;
      if (!srcKey || srcKey === dstKey) return;

      // Derive current order from the live DOM (includes any prior reorder)
      const allKeys = Array.from(table.querySelectorAll('thead th'))
        .filter(t => t.dataset.col)
        .map(t => t.dataset.col);
      const si = allKeys.indexOf(srcKey);
      const di = allKeys.indexOf(dstKey);
      if (si < 0 || di < 0) return;

      allKeys.splice(si, 1);
      allKeys.splice(di, 0, srcKey);

      const cfg = getColConfig(view);
      cfg.order = allKeys;
      db.colConfig[view] = cfg; _saveColConfig();
      applyColConfig(VIEW_TABLE_ID[view], view);
    });
  });
}

let _colPickerView = null;
// Dismiss the column picker from outside columns.js (e.g. when a kebab menu
// opens). The picker's own outside-click handler excludes its anchor button, so
// re-clicking that anchor (now the ⋯ trigger) wouldn't otherwise close it.
function closeColPicker() {
  if (document.getElementById('col-picker') && typeof flDropdownClose === 'function') flDropdownClose(true);
  document.getElementById('col-picker')?.remove();
  _colPickerView = null;
}
// Columns on the dropdown engine (Dec 2026): a checklist you drag to reorder, the view's own controls
// (cards per row, Freeze first column) above it, Reset below. The older panel below stays as the fallback.
function _colPickerEngine(view, btnEl) {
  const cfg = getColConfig(view);
  const defs = COL_DEFS[view] || [];
  const base = cfg.order.length ? cfg.order : defs;
  const ordered = [...base.filter(k => defs.includes(k)), ...defs.filter(k => !base.includes(k))];
  const tableRegion = document.querySelector('.list-card [id$="-table-region"]');
  const tableVisible = !!tableRegion && tableRegion.offsetParent !== null;
  const perRow = [typeof _ingPerRowControlHtml === 'function' ? _ingPerRowControlHtml(view) : '',
    typeof _formPerRowControlHtml === 'function' ? _formPerRowControlHtml(view) : '',
    typeof _tmplPerRowControlHtml === 'function' ? _tmplPerRowControlHtml(view) : '',
    typeof _docTreeControlHtml === 'function' ? _docTreeControlHtml(view) : ''].join('')
    .replace(/<select /g, '<select data-fl-native ');   // the OS list inside the menu: another dropdown would close this one
  const freeze = (tableVisible && typeof lsFreezeColOn === 'function')
    ? `<label><input type="checkbox" ${lsFreezeColOn() ? 'checked' : ''} onchange="lsSetFreezeCol(this.checked)" style="width:14px;height:14px;margin:0"> Freeze first column</label>` : '';
  // Documents in Cards: no columns to pick, only the Libraries switch (Dan, 12 Dec).
  const docCards = view === 'documents' && typeof _docLibView !== 'undefined' && _docLibView === 'cards';
  const rows = docCards ? [{ value: '__doctree', label: 'Libraries', on: typeof _docTreeOn === 'function' && _docTreeOn() }] : ordered.filter(k => !NO_HIDE_COLS.has(k) && !(FL_COST_COLS.has(k) && typeof flCostHidden === 'function' && flCostHidden()))
    .map(k => ({ value: k, label: flColLabel(view, k), on: !cfg.hidden.includes(k) }));
  _colPickerView = view;
  flDropdownOpen(btnEl, {
    style: { kind: 'picker', multi: true, search: false }, menuId: 'col-picker', reorder: !docCards,
    headerHtml: docCards ? '' : ((perRow + freeze) || ''), header: docCards ? '' : ((typeof _pcPickerTitle === 'function' && _pcPickerTitle(view)) || 'Columns'),
    rows, maxHeight: 460, align: 'right',
    footer: docCards ? undefined : [{ label: 'Reset', onclick: () => resetColConfig(view) }],
    onPick: (vals, row) => row.value === '__doctree' ? _docTreeSet(!!row.on) : toggleColVisibility(view, row.value, !!row.on),
    onReorder: (order) => {
      const all = [...order]; defs.forEach(k => { if (!all.includes(k)) all.push(k); });
      const c = getColConfig(view); c.order = all; db.colConfig[view] = c; _saveColConfig();
      applyColConfig(VIEW_TABLE_ID[view], view);
      if (view === 'documents' && typeof _docLibRefreshRows === 'function') _docLibRefreshRows();
      if (view.startsWith('columns-') && typeof _pcRefresh === 'function') _pcRefresh(false);
    },
  });
}
function openColPicker(view, btnEl) {
  if (typeof flDropdownOpen === 'function' && btnEl) {
    const was = document.getElementById('col-picker'), sameView = !!was && _colPickerView === view;
    if (was) closeColPicker();
    if (sameView) return;   // a second press on the same gear closes it
    return _colPickerEngine(view, btnEl);
  }
  const existing = document.getElementById('col-picker');
  if (existing) { existing.remove(); if (_colPickerView === view) { _colPickerView = null; return; } }
  _colPickerView = view;
  const cfg = getColConfig(view);
  const defs = COL_DEFS[view] || [];
  const ordered = [...(cfg.order.length ? cfg.order : defs).filter(k => defs.includes(k)),
                   ...defs.filter(k => !(cfg.order.length ? cfg.order : defs).includes(k))];
  const panel = document.createElement('div');
  panel.id = 'col-picker';
  // The freeze-column toggle only makes sense in table view — show it only when a
  // list table region is currently on screen (hidden in cards / group views).
  const _tableRegion = document.querySelector('.list-card [id$="-table-region"]');
  const _tableVisible = !!_tableRegion && _tableRegion.offsetParent !== null;
  const _stickyToggleHtml = (_tableVisible && typeof lsFreezeColOn === 'function') ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.ui.var.38976e6104", { defaultValue: "<label style=\"display:flex;align-items:center;gap:6px;font-size:13px;font-weight:400;margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid var(--border);cursor:pointer\"> <input type=\"checkbox\" {{p0}} onchange=\"lsSetFreezeCol(this.checked)\" style=\"cursor:pointer;width:14px;height:14px\" /> Freeze first column </label>", p0: lsFreezeColOn() ? 'checked' : '' }) : (`
    <label style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:400;margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid var(--border);cursor:pointer">
      <input type="checkbox" ${lsFreezeColOn() ? 'checked' : ''} onchange="lsSetFreezeCol(this.checked)" style="cursor:pointer;width:14px;height:14px" />
      Freeze first column
    </label>`)) : '';
  // Double-click-to-open speed moved to a global device preference (Settings →
  // Preferences → Interaction) — it's not table-specific and was unreachable
  // from card/group views. The freeze toggle stays here (genuinely per-table).
  panel.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.html.template.db16949c5e", { defaultValue: "{{p0}}{{p1}}{{p2}}{{p3}}{{p4}} {{p5}} <div style=\"font-size:11px;font-weight:400;text-transform:uppercase;letter-spacing:.5px;color:var(--text-muted);margin-bottom:8px\">{{p6}}</div> <ul id=\"col-picker-list\" style=\"list-style:none;padding:0;margin:0;max-height:300px;overflow-y:auto\"> {{p7}} </ul> <div style=\"margin-top:10px;display:flex;gap:6px;border-top:1px solid var(--border);padding-top:8px\"> <button class=\"btn btn-secondary btn-sm\" onclick=\"resetColConfig('{{p8}}')\">Reset</button> <button class=\"btn btn-secondary btn-sm\" onclick=\"document.getElementById('col-picker')?.remove();_colPickerView=null\">Close</button> </div>", p0: typeof _ingPerRowControlHtml === 'function' ? _ingPerRowControlHtml(view) : '', p1: typeof _formPerRowControlHtml === 'function' ? _formPerRowControlHtml(view) : '', p2: typeof _tmplPerRowControlHtml === 'function' ? _tmplPerRowControlHtml(view) : '', p3: typeof _ptmplPerRowControlHtml === 'function' ? _ptmplPerRowControlHtml(view) : '', p4: typeof _pcPickerExtraHtml === 'function' ? _pcPickerExtraHtml(view) : '', p5: _stickyToggleHtml, p6: (typeof _pcPickerTitle === 'function' && _pcPickerTitle(view)) || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.columns.html.template.603d3741ee", { defaultValue: "Columns" }) : ('Columns')), p7: ordered.filter(k => !NO_HIDE_COLS.has(k) && !(FL_COST_COLS.has(k) && typeof flCostHidden === 'function' && flCostHidden())).map(k => `
        <li data-key="${k}" draggable="true" class="col-picker-item" style="display:flex;align-items:center;gap:6px;padding:5px 4px;cursor:default;border-radius:4px;transition:background .1s">
          <span class="col-drag-grip" style="cursor:grab;color:var(--dk-faint, #94a3b8);font-size:16px;line-height:1">⠿</span>
          <input type="checkbox" id="colck-${k}" ${cfg.hidden.includes(k)?'':'checked'} onchange="toggleColVisibility('${view}','${k}',this.checked)" style="cursor:pointer;width:14px;height:14px" />
          <label for="colck-${k}" style="cursor:pointer;font-size:13px;font-weight:400;flex:1">${flColLabel(view, k)}</label>
        </li>`).join(''), p8: view }) : (`
    ${typeof _ingPerRowControlHtml === 'function' ? _ingPerRowControlHtml(view) : ''}${typeof _formPerRowControlHtml === 'function' ? _formPerRowControlHtml(view) : ''}${typeof _tmplPerRowControlHtml === 'function' ? _tmplPerRowControlHtml(view) : ''}${typeof _ptmplPerRowControlHtml === 'function' ? _ptmplPerRowControlHtml(view) : ''}${typeof _pcPickerExtraHtml === 'function' ? _pcPickerExtraHtml(view) : ''}
    ${_stickyToggleHtml}
    <div style="font-size:11px;font-weight:400;text-transform:uppercase;letter-spacing:.5px;color:var(--text-muted);margin-bottom:8px">${(typeof _pcPickerTitle === 'function' && _pcPickerTitle(view)) || 'Columns'}</div>
    <ul id="col-picker-list" style="list-style:none;padding:0;margin:0;max-height:300px;overflow-y:auto">
      ${ordered.filter(k => !NO_HIDE_COLS.has(k) && !(FL_COST_COLS.has(k) && typeof flCostHidden === 'function' && flCostHidden())).map(k => `
        <li data-key="${k}" draggable="true" class="col-picker-item" style="display:flex;align-items:center;gap:6px;padding:5px 4px;cursor:default;border-radius:4px;transition:background .1s">
          <span class="col-drag-grip" style="cursor:grab;color:var(--dk-faint, #94a3b8);font-size:16px;line-height:1">⠿</span>
          <input type="checkbox" id="colck-${k}" ${cfg.hidden.includes(k)?'':'checked'} onchange="toggleColVisibility('${view}','${k}',this.checked)" style="cursor:pointer;width:14px;height:14px" />
          <label for="colck-${k}" style="cursor:pointer;font-size:13px;font-weight:400;flex:1">${flColLabel(view, k)}</label>
        </li>`).join('')}
    </ul>
    <div style="margin-top:10px;display:flex;gap:6px;border-top:1px solid var(--border);padding-top:8px">
      <button class="btn btn-secondary btn-sm" onclick="resetColConfig('${view}')">Reset</button>
      <button class="btn btn-secondary btn-sm" onclick="document.getElementById('col-picker')?.remove();_colPickerView=null">Close</button>
    </div>`));
  const rect = btnEl.getBoundingClientRect();
  panel.style.cssText = `position:fixed;z-index:9999;background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:12px 14px;box-shadow:0 8px 24px rgba(0,0,0,.15);min-width:210px;top:${rect.bottom+4}px;left:${Math.min(rect.left, window.innerWidth-230)}px`;
  document.body.appendChild(panel);
  initPickerDrag(view);
  setTimeout(() => document.addEventListener('click', function h(e) {
    if (!panel.contains(e.target) && e.target !== btnEl) { panel.remove(); _colPickerView = null; document.removeEventListener('click', h); }
  }), 50);
}

function initPickerDrag(view) {
  const list = document.getElementById('col-picker-list');
  if (!list) return;
  let src = null;
  list.querySelectorAll('.col-picker-item').forEach(item => {
    item.addEventListener('dragstart', e => { src = item; e.dataTransfer.effectAllowed='move'; setTimeout(()=>item.style.opacity='0.4',0); });
    item.addEventListener('dragend', () => { if(src) src.style.opacity=''; src=null; });
    item.addEventListener('dragover', e => {
      e.preventDefault();
      if (!src || src === item) return;
      const r = item.getBoundingClientRect();
      item.parentNode.insertBefore(src, e.clientY > r.top + r.height/2 ? item.nextSibling : item);
    });
    item.addEventListener('drop', e => { e.preventDefault(); savePickerOrder(view); });
  });
}

function savePickerOrder(view) {
  const list = document.getElementById('col-picker-list');
  if (!list) return;
  const order = Array.from(list.querySelectorAll('.col-picker-item')).map(li => li.dataset.key);
  const defs = COL_DEFS[view] || [];
  defs.forEach(k => { if (NO_HIDE_COLS.has(k) && !order.includes(k)) order.push(k); });
  const cfg = getColConfig(view);
  cfg.order = order; db.colConfig[view] = cfg; _saveColConfig();
  applyColConfig(VIEW_TABLE_ID[view], view);
  if (view.startsWith('columns-') && typeof _pcRefresh === 'function') _pcRefresh(false);
}

function toggleColVisibility(view, key, visible) {
  const cfg = getColConfig(view);
  cfg.hidden = visible ? cfg.hidden.filter(k=>k!==key) : [...new Set([...cfg.hidden, key])];
  db.colConfig[view] = cfg; _saveColConfig();
  applyColConfig(VIEW_TABLE_ID[view], view);
  // Documents redraws its rows on a column change (Dan, 12 Dec), so widths and the pinned first column settle at once.
  if (view === 'documents' && typeof _docLibRefreshRows === 'function') _docLibRefreshRows();
  // Card-fields picker uses this same toggle but cards are re-rendered
  // through the entity's filter function rather than the column-config DOM patcher.
  if (view === 'ingredients-cards' && typeof filterIngredients === 'function') filterIngredients();
  if (view === 'formulations-cards' && typeof filterFormulations === 'function') filterFormulations();
  if (view === 'batches-cards' && typeof filterBatches === 'function') filterBatches();
  if (view === 'samples-cards' && typeof filterSamples === 'function') filterSamples();
  if (view === 'projects-cards' && typeof filterProjects === 'function') filterProjects();
  if (view === 'testing-cards' && typeof filterTestResults === 'function') filterTestResults();
  if (view === 'equipment-cards' && typeof filterEquipment === 'function') filterEquipment();
  if (view === 'parameters-cards' && typeof filterParameters === 'function') filterParameters();
  if (view === 'templates-cards' && typeof filterTemplates === 'function') filterTemplates();
  if (view === 'procedureTemplates-cards' && typeof filterProcedureTemplates === 'function') filterProcedureTemplates();
  // Columns-view preview card reads its field list at render time.
  if (view.startsWith('columns-') && typeof _pcRefresh === 'function') _pcRefresh(false);
  // Inventory views (Overview / Materials / Finished Goods) share ONE config view
  // for both table and cards (cfg.viewId, no "-cards" variant). applyColConfig above
  // patches the table, but cards read the config at render time — so in cards mode
  // re-render the list. (Table mode is already handled by applyColConfig.)
  if (['inventory', 'materials', 'finished-goods', 'suppliers', 'clients', 'shipments', 'locations'].includes(view)) {
    const cfg = (typeof _INV_CFGS !== 'undefined') ? _INV_CFGS[view] : null;
    const st = (cfg && typeof _invState === 'function') ? _invState(cfg) : null;
    if (st && (st.mode === 'cards' || key === 'project' || key === 'uid') && typeof renderInvList === 'function') renderInvList(cfg);
  }
  // The restricted lock sits on the project, else the ID, else the name (Jun, 19 Oct): a table only hides a column
  // with CSS, so re-draw the list when its Project or ID column comes or goes.
  if (key === 'projectName' || key === 'uid') {
    if (view === 'formulations' && typeof filterFormulations === 'function') filterFormulations();
    if (view === 'batches' && typeof filterBatches === 'function') filterBatches();
    if (view === 'samples' && typeof filterSamples === 'function') filterSamples();
    if (view === 'testing' && typeof filterTestResults === 'function') filterTestResults();
  }
}

function resetColConfig(view) {
  db.colConfig[view] = { hidden:[], order:[], widths:{} }; _saveColConfig();
  document.getElementById('col-picker')?.remove(); _colPickerView = null;
  // By name, looked up when used: a view whose script isn't on this page is skipped, not a ReferenceError (1 Dec).
  const rerenders = { ingredients:'renderIngredients', 'ingredients-cards':'renderIngredients', formulations:'renderFormulations', 'formulations-cards':'renderFormulations', batches:'renderBatches', 'batches-cards':'renderBatches', samples:'renderSamples', 'samples-cards':'renderSamples', testing:'renderTesting', 'testing-cards':'renderTesting', templates:'renderTemplates', parameters:'renderParameters', 'parameters-cards':'renderParameters', equipment:'renderEquipment', 'equipment-cards':'renderEquipment', projects:'renderProjects', 'projects-cards':'renderProjects', documents:'renderDocumentsLibrary', inventory:'renderInventory', materials:'renderMaterials', 'finished-goods':'renderFinishedGoods', suppliers:'renderSuppliers', clients:'renderClients', shipments:'renderShipments', locations:'renderLocations' };
  const _rr = rerenders[view] && (typeof window !== 'undefined' ? window[rerenders[view]] : null);
  if (typeof _rr === 'function') _rr();
  if (view.startsWith('columns-') && typeof _pcRefresh === 'function') _pcRefresh(false);
}
