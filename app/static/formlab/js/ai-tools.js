var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// AI TOOLS — the assistant looks data up instead of being sent it (Phase 4, prototype).
// ------------------------------------------------------------
// Context mode "Tools" (AI drawer → Context: Focused / Full / Tools). Each turn the model gets
// a small prompt (instructions + workspace totals + a lookup guide) and four read-only tools.
// When it needs data it calls one; TTLab runs it HERE, on this device, against the same
// records the other modes send (flAiDb: restricted projects stay out when the owner says so),
// and sends back only the rows asked for. Rows are rendered by buildDbContext's own formatters,
// so the model reads the same table shapes as in Focused / Full.
//
// Read-only by design: edits stay formlab-action cards the user confirms.
// Claude and Gemini only (Groq's small models call tools poorly → Focused).
// Plan: docs/AI_RETRIEVAL_CONTEXT_PLAN.md, Phase 4.
// ============================================================

// Lookups (21o): a soft budget the model manages (it decides what is excessive), and a hard stop well past it.
const AI_TOOL_SOFT_ROUNDS = 6;         // told to the model: aim to answer within this many rounds
const AI_TOOL_MAX_ROUNDS = 12;         // hard stop; the last round can't look anything up and must answer
const AI_TOOL_RESULT_CAP = 30000;      // chars per tool result (~7.5k tokens)
const AI_TOOL_ROW_DEFAULT = 20, AI_TOOL_ROW_MAX = 200;

// Tool type word → db collection, smart-search view, field list.
const _AI_TOOL_TYPES = {
  formulas:      { coll: 'formulations',       view: '_smartFormulationView',       vocab: '_smartFormulationVocab' },
  ingredients:   { coll: 'ingredients',        view: '_smartIngredientView',        vocab: '_smartIngredientVocab' },
  batches:       { coll: 'batches',            view: '_smartBatchView',             vocab: '_smartBatchVocab' },
  samples:       { coll: 'samples',            view: '_smartSampleView',            vocab: '_smartSampleVocab' },
  test_reports:  { coll: 'testResults',        view: '_smartTestResultView',        vocab: '_smartTestResultVocab' },
  test_methods:  { coll: 'parameters',         view: '_smartParameterView',         vocab: '_smartParameterVocab' },
  test_panels:   { coll: 'templates',          view: '_smartTemplateView',          vocab: '_smartTemplateVocab' },
  step_presets:  { coll: 'procedureTemplates', view: '_smartProcedureTemplateView', vocab: '_smartProcedureTemplateVocab' },
  equipment:     { coll: 'equipment',          view: '_smartEquipmentView',         vocab: '_smartEquipmentVocab' },
  projects:      { coll: 'projects',           view: '_smartProjectView',           vocab: '_smartProjectVocab' },
  lots:          { coll: 'lots',               view: '_aiLotView',                  vocab: '_aiLotVocab' },
  suppliers:     { coll: 'suppliers' },
  doe_designs:   { coll: 'doeDesigns' },
  notebook:      { coll: 'notebookEntries' },
};
const _AI_TOOL_TYPE_ENUM = Object.keys(_AI_TOOL_TYPES);
// buildDbContext's section title for each collection (projects render their own table).
const _AI_TOOL_SECTION = {
  formulations: 'FORMULAS', ingredients: 'INGREDIENTS', batches: 'BATCHES', samples: 'SAMPLES', testResults: 'TEST REPORTS',
  parameters: 'TEST METHODS', templates: 'TEST PANELS', procedureTemplates: 'STEP PRESETS', equipment: 'EQUIPMENT',
  projects: 'Projects', lots: 'LOTS', suppliers: 'SUPPLIERS', doeDesigns: 'DOE DESIGNS', notebookEntries: 'NOTEBOOK / ELN',
};

// Provider-neutral definitions (JSON Schema subset both Claude and Gemini accept). Kept short: they go
// with every request. The type list lives once, in the guide, not as an enum on each tool.
const _AI_T = { type: 'string', description: 'Record type (see the guide).' };
const AI_TOOL_DEFS = [
  {
    name: 'find_records',
    description: 'Rows of one type matching a smart-search query (field ops > < >= <= == != contains, AND OR NOT, `uid in [A, B]`, measured parameters as fields, cost per kg) or plain words in names. No query: newest first. Pass `fields` for just those columns (much smaller); omit for full rows.',
    parameters: { type: 'object', properties: { type: _AI_T, query: { type: 'string' }, fields: { type: 'array', items: { type: 'string' }, description: 'Columns besides uid and name, e.g. ["status", "pH", "cost"].' }, limit: { type: 'integer', description: `Default ${AI_TOOL_ROW_DEFAULT}, max ${AI_TOOL_ROW_MAX}.` } }, required: ['type'] },
  },
  {
    name: 'get_records',
    description: 'Records by UID or name (any types), with linked records (a formula brings its batches, samples, test reports).',
    parameters: { type: 'object', properties: { refs: { type: 'array', items: { type: 'string' } } }, required: ['refs'] },
  },
  {
    name: 'stats',
    description: 'Exact count / sum / mean / median / min / max of a numeric field, optionally filtered by a query and grouped by a field. No field: count only.',
    parameters: { type: 'object', properties: { type: _AI_T, field: { type: 'string' }, query: { type: 'string' }, group_by: { type: 'string' } }, required: ['type'] },
  },
  {
    name: 'list_fields',
    description: 'Field names a query may use for one type, custom fields and measured parameters included.',
    parameters: { type: 'object', properties: { type: _AI_T }, required: ['type'] },
  },
  {
    name: 'get_instructions',
    description: 'TTLab instructions for one topic, trimmed to the question. Fetch before writing any formlab-action block or answering a how-to / feature question.',
    parameters: { type: 'object', properties: {
      topic: { type: 'string', enum: ['navigation', 'write', 'analyze', 'screen_map', 'glossary', 'workflows'] },
      about: { type: 'string', description: 'Optional extra words for what you need (e.g. "formula versions restore").' },
    }, required: ['topic'] },
  },
];

// The instructions behind get_instructions: each section trims itself to the words it is given.
const AI_INSTRUCTION_CAP = 14000;
const _AI_INSTRUCTIONS = {
  navigation: (w) => typeof _aiNavPromptSection === 'function' ? _aiNavPromptSection(w) : '',
  write:      (w) => typeof _aiWritePromptSection === 'function' ? _aiWritePromptSection(w) : '',
  analyze:    (w) => typeof _aiAnalyzePromptSection === 'function' ? _aiAnalyzePromptSection(w) : '',
  screen_map: (w) => typeof _aiUiMapSection === 'function' ? _aiUiMapSection(w) : '',
  glossary:   (w) => typeof _aiGlossarySection === 'function' ? _aiGlossarySection(w) : '',
  workflows:  ()  => typeof _aiWorkflowsPromptSection === 'function' ? _aiWorkflowsPromptSection() : '',
};
const _AI_INSTRUCTION_NONE = { write: flMsg('ui.ai.tools.no_write', null, "Changing records is not available to this user."), analyze: flMsg('ui.ai.tools.no_analyze', null, "Running analyses is not available to this user."), workflows: flMsg('ui.ai.tools.no_workflows', null, "This user has no saved workflows.") };

// A question that plainly needs one topic gets it in the prompt, saving a round.
function aiToolsUpfront(query) {
  const q = String(query || '').trim().toLowerCase();
  const out = [];
  if (/^(please\s+)?(create|add|make|new|update|edit|change|set|log|record|mark|delete|remove|rename|duplicate|clone|copy|move|assign)\b/.test(q)) out.push('write');
  if (/^(please\s+)?(show|open|go to|take me|display|pull up|list|filter)\b/.test(q)) out.push('navigation');
  return out;
}

// The tools-mode guide (replaces CONTEXT REQUESTS).
function aiToolsPromptSection() {
  return `
DATA LOOKUP: records are NOT in this prompt (only totals). Look them up before answering anything about the data; never guess a record, value or count.
- names a record or refers back ("FORM-004", "the TiO2", "that batch") → get_records
- which / list / show / compare over a type → find_records with a smart-search query; pass \`fields\` with only the columns the answer needs
- how many / average / total / highest / lowest → stats (exact; don't sum rows yourself)
- unsure of a field name → list_fields
- definitions (in doubt, retest, holds, CoA, release panel, same-day readings): get_instructions('glossary') has the app's rules
- in doubt: "In doubt" is the app's own mark, nothing else: a reading whose instrument failed (or was out of tolerance at) a calibration after its last good one, in that window (from the last good calibration up to the failure, or to the repair's pass: the readings BEFORE the failure are the ones in doubt), or that was saved while the instrument was Out of service → find_records test_reports \`inDoubt == true\` with fields ["doubtReason"]. Only those are In doubt; never call a result in doubt from notes, drift or a guess (you may raise such concerns separately, as your own observation)
- Needs Attention, by the same rules (use these, never infer): readings out of spec / near a spec limit = each parameter's LATEST reading per formula → formulas \`outOfSpec == true AND exploration == false\` / \`nearLimit == true AND exploration == false\` (outOfSpecParams / nearLimitParams name them; the Dashboard counts formula × parameter); a report's own near-limit readings → test_reports \`nearLimit == true\`; stability studies at risk → formulas \`stabilityAtRisk == true\` (the Dashboard counts each stabilityAtRiskParams entry, formula × parameter × condition: give that count); incomplete reports → test_reports \`incomplete == true\`; reviews → test_reports / formulas \`review == sent\` (waiting) or \`returned\`; samples overdue for testing → samples \`overdue == true\`; low stock → ingredients \`lowStock == true\`; documents expiring → ingredients \`docsExpiring > 0\`; regulatory re-check overdue → \`regStale == true\`; trial sources awaiting qualification → ingredients \`trialSources > 0\`; lots expiring or expired → lots \`(expiringSoon == true OR expired == true) AND depleted == false\`; lots on hold → lots \`onHold == true AND depleted == false\`; lot QC out of spec, still in use → lots \`qc == fail AND onHold == false AND depleted == false\`; lots from a disqualified source → lots \`disqualifiedSource == true AND depleted == false\`; batches on hold → batches \`onHold == true AND stockLeft > 0\`; batches that owe stock → \`owesStock == true\`; instruments due or failed → equipment \`calStatus\`; their reports in doubt → equipment \`inDoubtReports > 0\`
- holds: batches on hold → find_records batches \`onHold == true\` (holdReason says why); made with a lot now on hold, held or not → \`heldLot == true\` (heldLots names it); made with one lot → \`lots contains BIT-9912\`
Types: ${_AI_TOOL_TYPE_ENUM.join(', ')}.
INSTRUCTIONS: before writing a \`formlab-action\` block (navigate, create / update records, run an analysis, run a workflow) or answering how to do something in TTLab / what a feature is, call get_instructions for the topic (navigation, write, analyze, workflows, screen_map, glossary), unless it is already below.
Call independent tools together in one round. Aim to answer within about ${AI_TOOL_SOFT_ROUNDS} rounds of lookups; you judge when more would add little, and stats is one call where many finds would be. If a full answer would take far more, answer from what you have and say which part you didn't check. UIDs in your answer must come from tool results.
If a lookup comes back starting with "Error:", fix the call once if the error says how (a wrong field or type name) and retry. If it fails again, or can't be fixed, tell the user an error occurred while searching the database, quote the error, and don't guess an answer around it. (0 matches is a result, not an error.)
Test results: \`results:\` roll one point per TEST DATE (replicates averaged); a parameter under several run conditions is listed once per arm: never average across arms, say which arm a number is from. A bare parameter in a query is the primary arm; other arms are their own fields (\`pH_40_C\`).`;
}

// Lots had no search view, so "lots on hold / expiring / from a disqualified source" could only be matched by name
// (Jun, 30 Nov: "make sure AI search is consistent"). The fields follow the app's own marks: lotStatus (expired,
// expiring within 30 days, depleted), resolveLotSource (the approved source's status), flLotQcState (incoming QC).
function _aiLotView(l) {
  const mk = typeof _smartProxy === 'function' ? _smartProxy : (o) => o;
  if (!l) return mk({});
  const src = _aiToolDb();
  const ing = (src.ingredients || []).find(i => i && i.id === l.ingredientId) || null;
  const st = typeof lotStatus === 'function' ? lotStatus(l, Date.now()) : {};
  let source = null; try { source = (typeof resolveLotSource === 'function' && ing) ? resolveLotSource(l, ing) : null; } catch (_) {}
  let qc = ''; try { qc = typeof flLotQcState === 'function' ? (flLotQcState(l.id).word || '') : ''; } catch (_) {}
  const status = st.status || l.status || 'active';
  return mk({
    uid: l.uid || '', name: l.lotNumber || l.uid || '', lotNumber: l.lotNumber || '',
    ingredient: ing ? (ing.name || '') : '', ingredientUid: ing ? (ing.uid || '') : '',
    supplier: (source && (source.supplier || source.manufacturer)) || l.supplier || '',
    status, onHold: status === 'hold', holdReason: l.holdReason || '',   // quarantine / rejected: status
    receivedDate: l.receivedDate || '', expiryDate: l.expiryDate || '',
    expired: !!st.expired, expiringSoon: !!st.expiringSoon, daysToExpiry: st.daysToExpiry == null ? null : st.daysToExpiry,
    depleted: !!st.depleted, remaining: l.qtyRemaining != null ? Number(l.qtyRemaining) : null, unit: l.unit || '',
    sourceStatus: source ? (source.status || '') : '', disqualifiedSource: !!(source && source.status === 'disqualified'),
    qc,   // '' (no QC sample) | none (not tested) | open | pass | fail
    purity: l.purity != null ? l.purity : null,
  });
}
function _aiLotVocab() {
  return ['uid', 'lotNumber', 'ingredient', 'ingredientUid', 'supplier', 'status', 'onHold', 'holdReason', 'receivedDate', 'expiryDate',
    'expired', 'expiringSoon', 'daysToExpiry', 'depleted', 'remaining', 'unit', 'sourceStatus', 'disqualifiedSource', 'qc', 'purity'];
}

function _aiToolDb() { return typeof _flAiSourceDb === 'function' ? _flAiSourceDb() : (typeof flAiDb === 'function' ? flAiDb() : db); }
const _aiToolFn = (n) => (n && typeof window !== 'undefined' && typeof window[n] === 'function') ? window[n] : (n && typeof globalThis[n] === 'function' ? globalThis[n] : null);

// The smart-search view of a record, with an ingredient's `cost` in $/kg (own currency), as the rows show it.
// The list's search box compares the raw price in its own unit (0.30 per egg); the AI reads $/kg columns.
function _aiToolView(t) {
  const base = _aiToolViewBase(t);
  if (!base) return null;
  // Every type gets the local days it was added and last edited, so "what did I add today" and "edited this
  // week" are one query (added == 2026-12-17), not a guess from UIDs (Jun, 17 Dec).
  const day = (v) => (v && typeof flLocalDay === 'function') ? flLocalDay(v) : '';
  return (r) => { const v = base(r); if (v && r) { v.added = day(r.createdAt); v.edited = day(r.updatedAt) || v.added; } return v; };
}
function _aiToolViewBase(t) {
  const spec = _AI_TOOL_TYPES[t], view = spec && _aiToolFn(spec.view);
  if (!view) return null;
  // A test report's pass/fail roll-up (the dump's `result` column) is not a list-search field; here it is,
  // so "how many tests passed" is one stats call (it took 4 lookups and no answer without it).
  if (spec.coll === 'testResults') return (r) => { const v = view(r); try { if (typeof _testRollupStatus === 'function') v.result = _testRollupStatus(r.measurements, r.templateId, r) || ''; } catch (_) {} return v; };
  if (spec.coll !== 'ingredients' || typeof costPerKgInOwnCurrency !== 'function') return view;
  return (r) => { const v = view(r); try { const k = r.cost && r.cost.value != null && r.cost.value !== '' ? costPerKgInOwnCurrency(r.cost, r.density, r.densityUnit, r.unitMass) : null; if (k != null && isFinite(k)) v.cost = k; } catch (_) {} return v; };
}

// Records of a type matching a query: smart predicate when it is one, else every word in uid/name/etc.
function _aiToolMatch(t, query) {
  const spec = _AI_TOOL_TYPES[t];
  if (!spec) throw new Error(flMsg('ui.ai.tools.unknown_type', { p0: t, p1: _AI_TOOL_TYPE_ENUM.join(', ') }, "unknown type \"{{p0}}\" (use one of: {{p1}})"));
  const src = _aiToolDb();
  let all = (src[spec.coll] || []).filter(Boolean);
  // Newest first, as the dump lists them: by the made / test date, and by the day it was ADDED where that is blank
  // (a Planned batch) or the type has none (formulas, ingredients). Undated used to sort last, so "my latest batch"
  // found an old one (Jun, 17 Dec).
  const NEWEST = { batches: 'preparedDate', samples: 'preparedDate', testResults: 'testDate', formulations: null, ingredients: null };
  if (spec.coll in NEWEST) {
    const dk = NEWEST[spec.coll];
    const added = (r) => (r && r.createdAt && typeof flLocalDay === 'function') ? flLocalDay(r.createdAt) : '';
    const key = (r) => String((dk && r[dk]) || '').slice(0, 10) || added(r);
    all = all.map((r, i) => [r, key(r), i]).sort((x, y) => (x[1] && y[1]) ? (y[1].localeCompare(x[1]) || y[2] - x[2]) : (x[1] ? -1 : y[1] ? 1 : x[2] - y[2])).map(x => x[0]);
  }
  const q = String(query || '').trim();
  if (!q) return { spec, rows: all };
  const view = _aiToolView(t);
  if (view && typeof _smartIsQuery === 'function' && _smartIsQuery(q)) {
    const pred = compileSmartQuery(q);   // throws a readable message on a bad query → returned to the model
    return { spec, rows: pred ? all.filter(r => pred(view(r))) : all, smart: true };
  }
  const ws = q.toLowerCase().split(/\s+/).filter(w => w.length > 1);
  // An ingredient also matches by its lots' numbers: a recall notice names the lot, not the material.
  const lotNos = new Map();
  if (spec.coll === 'ingredients') (src.lots || []).forEach(l => { if (l && !l._trashed && !l.deletedAt && l.ingredientId) lotNos.set(l.ingredientId, (lotNos.get(l.ingredientId) || '') + ' ' + [l.lotNumber, l.uid].filter(Boolean).join(' ')); });
  const hay = (r) => [r.uid, r.name, r.chemicalName, r.cas, r.lotNumber, r.title, r.supplier, r.description, r.notes, (r.aliases || []).join(' '), lotNos.get(r.id)].filter(Boolean).join(' ').toLowerCase();
  return { spec, rows: all.filter(r => { const h = hay(r); return ws.every(w => h.includes(w)); }) };
}

// Render picked records with buildDbContext's formatters, keeping only the sections asked for.
function _aiToolRender(provider, pick, keepColls) {
  const txt = buildDbContext(provider, { focus: { pick, stats: { picked: 1 } } });
  const want = new Set(keepColls.map(c => _AI_TOOL_SECTION[c]).filter(Boolean));
  const out = txt.split('\n## ').slice(1).filter(s => [...want].some(w => s.startsWith(w + ' (') || s.startsWith(w + '\n')));
  // The dump's "(N)" is the collection's size and its "… and N more" lines describe the dump's own cut;
  // here the first line of the result says how many matched, so both would mislead.
  let s = out.map(x => '## ' + x).join('\n\n').replace(/^(## [A-Z][A-Z /]+) \(\d+\)$/gm, '$1').split('\n').filter(l => !l.startsWith('… and ')).join('\n');
  if (s.length > AI_TOOL_RESULT_CAP) s = s.slice(0, AI_TOOL_RESULT_CAP) + '\n' + flMsg('ui.ai.tools.cut_narrow', null, "… (cut at the size cap: narrow the query or lower limit)");
  return s;
}

// Just the asked-for columns, read from the smart-search view (the same values a query compares).
function _aiToolColumns(t, rows, want) {
  const view = _aiToolView(t);
  const cell = (v) => {
    if (v == null || v === '') return '-';
    if (Array.isArray(v)) return v.length ? v.map(x => (x && typeof x === 'object') ? (x.name || x.uid || JSON.stringify(x)) : x).join(', ') : '-';
    if (typeof v === 'object') return JSON.stringify(v);
    if (typeof v === 'number') return String(_aiRound(v));
    return String(v).replace(/\s+/g, ' ').slice(0, 200);
  };
  const lines = [flMsg('ui.ai.tools.columns_head', { p0: want.join(' | ') }, "columns: uid | name | {{p0}}")];
  const unknown = new Set(want);
  rows.forEach(r => {
    const v = view ? view(r) : r;
    lines.push([r.uid || '-', r.name || r.reportName || r.title || '-', ...want.map(f => { const x = v[f]; if (x !== undefined) unknown.delete(f); return cell(x); })].join(' | '));
  });
  if (unknown.size) lines.push(flMsg('ui.ai.tools.no_such_field', { p0: [...unknown].join(', ') }, "(no such field: {{p0}}; list_fields shows the names)"));
  let s = lines.join('\n');
  if (s.length > AI_TOOL_RESULT_CAP) s = s.slice(0, AI_TOOL_RESULT_CAP) + '\n' + flMsg('ui.ai.tools.cut_cap', null, "… (cut at the size cap)");
  return s;
}

function _aiToolNum(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  const n = parseFloat(String(v == null ? '' : v).replace(/[$,%\s]/g, ''));
  return isFinite(n) ? n : null;
}
const _aiRound = (n) => Math.abs(n) >= 1 ? Math.round(n * 100) / 100 : Math.round(n * 10000) / 10000;

// Run one tool call. Returns the text sent back to the model (errors included: the model can fix its call).
function aiRunTool(name, args, provider, ctx) {
  args = args || {};
  try {
    if (name === 'get_instructions') {
      const f = _AI_INSTRUCTIONS[args.topic];
      if (!f) throw new Error(flMsg('ui.ai.tools.unknown_topic', { p0: args.topic, p1: Object.keys(_AI_INSTRUCTIONS).join(', ') }, "unknown topic \"{{p0}}\" (use one of: {{p1}})"));
      let txt = String(f(((ctx && ctx.query) || '') + ' ' + (args.about || '')) || '').trim();
      if (!txt) return _AI_INSTRUCTION_NONE[args.topic] || flMsg('ui.ai.tools.nothing_topic', null, "Nothing for that topic.");
      if (txt.length > AI_INSTRUCTION_CAP) txt = txt.slice(0, AI_INSTRUCTION_CAP) + '\n' + flMsg('ui.ai.tools.cut_about', null, "… (cut: call again with a narrower \"about\")");
      return txt;
    }
    if (name === 'list_fields') {
      const spec = _AI_TOOL_TYPES[args.type];
      if (!spec) throw new Error(flMsg('ui.ai.tools.bad_type', { p0: args.type }, "unknown type \"{{p0}}\""));
      const v = _aiToolFn(spec.vocab);
      if (!v) return flMsg('ui.ai.tools.no_fields', { p0: args.type }, "{{p0}}: no smart-search fields; find_records matches plain words in names.");
      return flMsg('ui.ai.tools.fields_list', { p0: args.type, p1: (args.type === 'test_reports' ? [flMsg('ui.ai.tools.field_result', null, "result (the report\u2019s pass/fail roll-up)")] : []).concat(v(), [flMsg('ui.ai.tools.field_added', null, "added (day created)"), flMsg('ui.ai.tools.field_edited', null, "edited (day last saved)")]).join(', ') }, "{{p0}} fields: {{p1}}");
    }
    if (name === 'find_records') {
      const { spec, rows } = _aiToolMatch(args.type, args.query);
      const lim = Math.max(1, Math.min(AI_TOOL_ROW_MAX, parseInt(args.limit, 10) || AI_TOOL_ROW_DEFAULT));
      if (!rows.length) return flMsg('ui.ai.tools.zero_match', { p0: args.type, p1: args.query ? flMsg('ui.ai.tools.match_query', { p0: args.query }, " \"{{p0}}\"") : '' }, "0 {{p0}} match{{p1}}.");
      const shown = rows.slice(0, lim);
      const head = flMsg('ui.ai.tools.match_head', { p0: rows.length, p1: args.type, p2: args.query ? flMsg('ui.ai.tools.match_query', { p0: args.query }, " \"{{p0}}\"") : '', p3: rows.length > lim ? flMsg('ui.ai.tools.showing', { p0: lim }, "; showing {{p0}} (raise limit or narrow the query for the rest)") : '' }, "{{p0}} {{p1}} match{{p2}}{{p3}}.");
      const want = (Array.isArray(args.fields) ? args.fields : []).map(String).filter(f => f && !/^(uid|name)$/i.test(f)).slice(0, 12);
      if (want.length) return head + '\n' + _aiToolColumns(args.type, shown, want);
      if (spec.coll === 'projects') return head + '\n' + shown.map(p => [p.uid, p.name, p.status, p.lead, p.phase, p.customer].map(x => x || '-').join(' | ')).join('\n');
      return head + '\n' + _aiToolRender(provider, { [spec.coll]: new Set(shown.map(r => r.id)) }, [spec.coll]);
    }
    if (name === 'get_records') {
      const refs = (Array.isArray(args.refs) ? args.refs : [args.refs]).map(String).filter(Boolean).slice(0, 20);
      if (!refs.length) throw new Error(flMsg('ui.ai.tools.refs_empty', null, "refs is empty"));
      if (typeof aiRetrieveContext !== 'function') throw new Error(flMsg('ui.ai.tools.lookup_unavailable', null, "lookup unavailable"));
      // Retrieval already resolves UIDs, names, CAS and aliases and pulls linked records (invariant 1).
      const r = aiRetrieveContext(_aiToolDb(), refs.join(' ; '), [], { lean: provider === 'groq' });
      const pick = {}; Object.keys(r.pick || {}).forEach(k => { if (r.pick[k] !== 'all') pick[k] = r.pick[k]; });
      const colls = Object.keys(pick).filter(k => pick[k].size);
      if (!colls.length) return flMsg('ui.ai.tools.no_record', { p0: refs.map(x => `"${x}"`).join(', ') }, "No record found for {{p0}}. Try find_records with plain words.");
      const proj = colls.includes('projects') ? '\n## Projects\n' + (_aiToolDb().projects || []).filter(p => pick.projects.has(p.id)).map(p => [p.uid, p.name, p.status, p.lead, p.phase, p.customer, String(p.description || '').slice(0, 300)].map(x => x || '-').join(' | ')).join('\n') : '';
      return _aiToolRender(provider, pick, colls.filter(c => c !== 'projects')) + proj;
    }
    if (name === 'stats') {
      const { rows } = _aiToolMatch(args.type, args.query);
      const view = _aiToolView(args.type);
      const get = (r, f) => { if (!f) return undefined; if (view) { const v = view(r); return v[f]; } return r[f]; };
      const groups = new Map();
      rows.forEach(r => { const g = args.group_by ? String(get(r, args.group_by) ?? '(blank)') || '(blank)' : 'all'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); });
      const lines = [flMsg('ui.ai.tools.stats_head', { p0: rows.length, p1: args.type, p2: args.query ? flMsg('ui.ai.tools.matching_query', { p0: args.query }, " matching \"{{p0}}\"") : '', p3: args.field ? flMsg('ui.ai.tools.stats_field', { p0: args.field }, "; field {{p0}}") : '' }, "{{p0}} {{p1}}{{p2}}{{p3}}")];
      groups.forEach((rs, g) => {
        if (!args.field) { lines.push(flMsg('ui.ai.tools.count_only', { p0: g, p1: rs.length }, "{{p0}}: count {{p1}}")); return; }
        const pairs = rs.map(r => [r, _aiToolNum(get(r, args.field))]).filter(p => p[1] != null);
        if (!pairs.length) { lines.push(flMsg('ui.ai.tools.count_no_numeric', { p0: g, p1: rs.length, p2: args.field }, "{{p0}}: count {{p1}}, no numeric {{p2}}")); return; }
        const v = pairs.map(p => p[1]).sort((a, b) => a - b), sum = v.reduce((a, b) => a + b, 0);
        const med = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
        const lo = pairs.reduce((a, b) => b[1] < a[1] ? b : a), hi = pairs.reduce((a, b) => b[1] > a[1] ? b : a);
        lines.push(flMsg('ui.ai.tools.stats_line', { p0: g, p1: rs.length, p2: v.length, p3: _aiRound(sum), p4: _aiRound(sum / v.length), p5: _aiRound(med), p6: _aiRound(lo[1]), p7: lo[0].uid || '?', p8: _aiRound(hi[1]), p9: hi[0].uid || '?' }, "{{p0}}: count {{p1}} ({{p2}} with a value) · sum {{p3}} · mean {{p4}} · median {{p5}} · min {{p6}} ({{p7}}) · max {{p8}} ({{p9}})"));
      });
      return lines.join('\n');
    }
    throw new Error(flMsg('ui.ai.tools.unknown_tool', { p0: name }, "unknown tool \"{{p0}}\""));
  } catch (e) {
    return flMsg('ui.ai.tools.error_prefix', { p0: (e && e.message) || e }, "Error: {{p0}}");
  }
}

// Short status for the thinking bubble while a tool runs.
function aiToolLabel(name, args) {
  const t = String((args && args.type) || '').replace(/_/g, ' ');
  if (name === 'get_records') return flMsg('ui.ai.tools.looking_up', { p0: ((args && args.refs) || []).slice(0, 3).join(', ') }, "Looking up {{p0}}");
  if (name === 'stats') return flMsg('ui.ai.tools.counting', { p0: t }, "Counting {{p0}}");
  if (name === 'list_fields') return flMsg('ui.ai.tools.checking_fields', { p0: t }, "Checking {{p0}} fields");
  if (name === 'get_instructions') return flMsg('ui.ai.tools.reading_instructions', { p0: String((args && args.topic) || '').replace(/_/g, ' ') }, "Reading the {{p0}} instructions");
  return flMsg('ui.ai.tools.searching', { p0: t }, "Searching {{p0}}");
}

// ---- SSE: yield each parsed data: payload ----
async function* _aiToolSSE(res, signal) {
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = '';
  for (;;) {
    if (signal && signal.aborted) { try { reader.cancel(); } catch (_) {} const e = new Error('Aborted'); e.name = 'AbortError'; throw e; }
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, '').trim(); buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const p = line.slice(5).trim(); if (!p || p === '[DONE]') continue;
      try { yield JSON.parse(p); } catch (_) {}
    }
  }
}

// The tool loop. Streams each round's text through onToken; when a round ends in tool calls, runs
// them locally, reports through onTool(label), and asks again. Returns { text, rounds, calls, sentChars, usage }.
async function aiAnswerWithTools(key, provider, systemPrompt, history, signal, onToken, onTool, onAsk) {
  if (typeof flMemberAiAllowed === 'function' && !flMemberAiAllowed()) throw new Error((typeof flMemberAiOffWhy === 'function' ? flMemberAiOffWhy() : flMsg('ui.ai.tools.member_off', null, "The workspace owner has turned off the AI assistant for members of this workspace.")));
  const run = provider === 'claude' ? _aiToolRoundClaude : _aiToolRoundGemini;
  const sys = provider === 'claude' ? systemPrompt : String(systemPrompt || '').split(AI_PROMPT_CACHE_BREAK).join('');
  const st = { msgs: null, calls: 0, sentChars: 0, usage: { input: 0, cached: 0, output: 0 } };
  const lastUser = [...history].reverse().find(t => t.role === 'user');
  const ctx = { query: lastUser ? String(lastUser.content || '') : '' };
  for (let round = 0; round < AI_TOOL_MAX_ROUNDS; round++) {
    const last = round === AI_TOOL_MAX_ROUNDS - 1;
    // The last round can't call tools; without being told, Claude only thought and wrote nothing.
    if (last && st.msgs && st.msgs.length) {
      const m = st.msgs[st.msgs.length - 1], say = 'This is the last round: no more lookups. Answer now from the results above. Do not mention lookups, rounds or limits; if part of the question is unanswered, say which part you did not get to check (not that it does not exist).';
      if (Array.isArray(m.content)) m.content.push({ type: 'text', text: say });
      else if (Array.isArray(m.parts)) m.parts.push({ text: say });
    }
    const r = await run(key, sys, history, st, signal, onToken, last);
    if (!r.calls.length) {
      if (!r.text) throw new Error(round ? flMsg('ui.ai.tools.no_answer_after_lookup', { p0: provider === 'claude' ? 'Claude' : 'Gemini' }, "{{p0}} looked things up but wrote no answer. Try asking again, or more narrowly.") : flMsg('ui.ai.tools.no_response', { p0: provider === 'claude' ? 'Claude' : 'Gemini' }, "No response from {{p0}}."));
      return { text: r.text, rounds: round + 1, calls: st.calls, sentChars: st.sentChars, usage: st.usage, capped: last };
    }
    r.calls.forEach(c => { try { onTool && onTool(aiToolLabel(c.name, c.args)); } catch (_) {} });
    r.results = r.calls.map(c => aiRunTool(c.name, c.args, provider, ctx));
    st.calls += r.calls.length;
    r.commit(r.results);   // append the model's turn + the results to the running messages
    try { onAsk && onAsk(); } catch (_) {}   // the results go back: the model is thinking now (19f)
  }
  throw new Error(flMsg('ui.ai.tools.too_many_lookups', null, "The assistant kept looking things up without answering. Try a narrower question."));
}

// Claude: tools + streamed content blocks (text_delta, tool_use input_json_delta).
async function _aiToolRoundClaude(key, sys, history, st, signal, onToken, last) {
  if (!st.msgs) st.msgs = history.map(t => ({ role: t.role, content: t.content }));
  const cut = sys.indexOf(AI_PROMPT_CACHE_BREAK);
  const system = cut < 0 ? [{ type: 'text', text: sys, cache_control: { type: 'ephemeral' } }] : [
    { type: 'text', text: sys.slice(0, cut), cache_control: { type: 'ephemeral' } },
    { type: 'text', text: sys.slice(cut + AI_PROMPT_CACHE_BREAK.length) },
  ];
  // Cache the growing conversation too: each round re-reads everything before the newest results.
  const msgs = st.msgs.map((m, i) => (i === st.msgs.length - 1 && Array.isArray(m.content))
    ? { role: m.role, content: m.content.map((b, j) => j === m.content.length - 1 ? { ...b, cache_control: { type: 'ephemeral' } } : b) } : m);
  const body = {
    model: CLAUDE_MODEL, max_tokens: CLAUDE_MAX_TOKENS_STREAM, output_config: { effort: CLAUDE_EFFORT },
    system, messages: msgs, stream: true,
    tools: AI_TOOL_DEFS.map(d => ({ name: d.name, description: d.description, input_schema: d.parameters })),
    tool_choice: last ? { type: 'none' } : { type: 'auto' },
  };
  st.sentChars += JSON.stringify(body).length;
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify(body),
  });
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j?.error?.message || flMsg('ui.ai.tools.http_error', { p0: res.status }, "HTTP {{p0}}")); }
  const blocks = []; let text = '', stop = '';
  for await (const j of _aiToolSSE(res, signal)) {
    if (j.type === 'message_start' && j.message && j.message.usage) { st.usage.input += (j.message.usage.input_tokens || 0) + (j.message.usage.cache_creation_input_tokens || 0); st.usage.cached += j.message.usage.cache_read_input_tokens || 0; }
    else if (j.type === 'content_block_start') {
      const cb = j.content_block;
      blocks[j.index] = cb.type === 'tool_use' ? { type: 'tool_use', id: cb.id, name: cb.name, json: '' }
        : cb.type === 'text' ? { type: 'text', text: '' }
        : cb.type === 'thinking' ? { type: 'thinking', thinking: cb.thinking || '', signature: cb.signature || '' }
        : { type: cb.type, raw: cb };   // redacted_thinking etc.: sent back as received
    }
    else if (j.type === 'content_block_delta') {
      const b = blocks[j.index]; if (!b) continue;
      if (j.delta.type === 'text_delta') { b.text += j.delta.text || ''; text += j.delta.text || ''; try { onToken && onToken(text); } catch (_) {} }
      else if (j.delta.type === 'input_json_delta') b.json += j.delta.partial_json || '';
      else if (j.delta.type === 'thinking_delta') b.thinking += j.delta.thinking || '';
      else if (j.delta.type === 'signature_delta') b.signature += j.delta.signature || '';
    } else if (j.type === 'message_delta') { if (j.delta && j.delta.stop_reason) stop = j.delta.stop_reason; if (j.usage) st.usage.output += j.usage.output_tokens || 0; }
  }
  if (stop === 'refusal' && !text) throw new Error(flMsg('ui.ai.tools.claude_refused', null, "Claude declined to answer this request."));
  const uses = blocks.filter(b => b && b.type === 'tool_use').map(b => { let a = {}; try { a = b.json ? JSON.parse(b.json) : {}; } catch (_) {} return { id: b.id, name: b.name, args: a }; });
  return {
    text: text.trim(), calls: stop === 'tool_use' ? uses : [],
    commit(results) {
      // Thinking blocks go back with their signatures, or a tool turn after thinking is refused.
      const content = blocks.filter(b => b && (b.type !== 'text' || b.text)).map(b =>
        b.type === 'text' ? { type: 'text', text: b.text }
        : b.type === 'tool_use' ? { type: 'tool_use', id: b.id, name: b.name, input: uses.find(u => u.id === b.id).args }
        : b.type === 'thinking' ? { type: 'thinking', thinking: b.thinking, signature: b.signature }
        : b.raw);
      st.msgs.push({ role: 'assistant', content });
      st.msgs.push({ role: 'user', content: uses.map((u, i) => ({ type: 'tool_result', tool_use_id: u.id, content: results[i] })) });
    },
  };
}

// Gemini: functionDeclarations; the model's parts go back verbatim (Gemini 3 needs their thoughtSignature).
async function _aiToolRoundGemini(key, sys, history, st, signal, onToken, last) {
  if (!st.msgs) st.msgs = history.map(t => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.content }] }));
  const body = {
    system_instruction: { parts: [{ text: sys }] },
    contents: st.msgs,
    tools: [{ functionDeclarations: AI_TOOL_DEFS.map(d => ({ name: d.name, description: d.description, parameters: d.parameters })) }],
    toolConfig: { functionCallingConfig: { mode: last ? 'NONE' : 'AUTO' } },
    generationConfig: { temperature: 0.4, maxOutputTokens: AI_MAX_OUTPUT_TOKENS },
  };
  st.sentChars += JSON.stringify(body).length;
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:streamGenerateContent?alt=sse`, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body),
  });
  if (!res.ok) { const j = await res.json().catch(() => ({})); throw new Error(j?.error?.message || flMsg('ui.ai.tools.http_error', { p0: res.status }, "HTTP {{p0}}")); }
  const parts = []; let text = '', um = null;
  for await (const j of _aiToolSSE(res, signal)) {
    const ps = j?.candidates?.[0]?.content?.parts || [];
    ps.forEach(p => {
      parts.push(p);
      if (p.text && !p.thought) { text += p.text; try { onToken && onToken(text); } catch (_) {} }
    });
    if (j.usageMetadata) um = j.usageMetadata;   // cumulative; the last chunk has the round's totals
  }
  if (um) { const c = um.cachedContentTokenCount || 0; st.usage.input += (um.promptTokenCount || 0) - c; st.usage.cached += c; st.usage.output += um.candidatesTokenCount || 0; }   // Gemini's prompt count includes the cached part
  const calls = parts.filter(p => p.functionCall).map(p => ({ name: p.functionCall.name, args: p.functionCall.args || {} }));
  return {
    text: text.trim(), calls,
    commit(results) {
      st.msgs.push({ role: 'model', parts });
      st.msgs.push({ role: 'user', parts: calls.map((c, i) => ({ functionResponse: { name: c.name, response: { result: results[i] } } })) });
    },
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { AI_TOOL_DEFS, aiRunTool, aiToolsUpfront, aiToolLabel, aiToolsPromptSection, aiAnswerWithTools, _AI_TOOL_TYPES };
