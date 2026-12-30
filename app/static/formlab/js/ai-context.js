// ============================================================
// AI CONTEXT RETRIEVAL — pick which records the ✦ Ask AI prompt carries.
// ------------------------------------------------------------
// buildDbContext() (js/gemini.js) used to ship the WHOLE workspace on every
// turn (60–80k tokens on a real workspace; the answer is a few hundred). This
// module decides, per question, which rows are worth sending; buildDbContext
// renders exactly those with its unchanged row formatters, plus a small
// "spine" (totals + a name index) so the model still knows what exists.
//
// Pure: takes the db + the question + the conversation, returns a pick spec.
// No DOM, no globals — unit-tested in test/ai-retrieval.test.js.
//
// Plan + invariants: docs/AI_RETRIEVAL_CONTEXT_PLAN.md
//   1. any record NAMED in this turn / the last two user turns / the last
//      assistant answer (by UID) is present in full;
//   2. a question about a whole TYPE ("which formulas…", "how many batches…")
//      gets that type's full section;
//   3. totals are always stated (the spine, rendered by buildDbContext);
//   4. actions resolve against the live db, never against this context.
// ============================================================
(function (root) {
  'use strict';

  // Collection nouns → db collection. Plurals / synonyms the user actually types.
  const TYPE_NOUNS = {
    formulations: ['formula', 'formulas', 'formulation', 'formulations', 'recipe', 'recipes', 'product', 'products'],
    ingredients:  ['ingredient', 'ingredients', 'raw material', 'raw materials', 'material', 'materials', 'chemical', 'chemicals'],
    batches:      ['batch', 'batches', 'run', 'runs', 'production'],
    samples:      ['sample', 'samples'],
    testResults:  ['test', 'tests', 'report', 'reports', 'test report', 'test reports', 'result', 'results', 'measurement', 'measurements', 'reading', 'readings'],
    parameters:   ['method', 'methods', 'test method', 'test methods', 'parameter', 'parameters'],
    templates:    ['panel', 'panels', 'test panel', 'test panels'],
    equipment:    ['equipment', 'instrument', 'instruments', 'device', 'devices'],
    projects:     ['project', 'projects'],
    lots:         ['lot', 'lots', 'inventory', 'stock'],
    suppliers:    ['supplier', 'suppliers', 'vendor', 'vendors'],
    procedureTemplates: ['preset', 'presets', 'step preset', 'step presets', 'procedure', 'procedures'],
    doeDesigns:   ['doe', 'design', 'designs', 'experiment', 'experiments'],
    notebookEntries: ['notebook', 'note', 'notes', 'eln', 'observation', 'observations'],
  };
  // Attribute / topic words → the collections whose rows carry that data. A
  // question about "procedures" is answered from the formula rows (their
  // `procedure (n steps)` line) as much as from step presets; "cost" lives on
  // ingredients AND formulas; "hazards" only on ingredients. Treated like the
  // collection nouns above for the widening rule.
  const TOPIC_WORDS = {
    formulations: ['procedure', 'procedures', 'step', 'steps', 'process', 'composition', 'recipe', 'cost', 'costs', 'price', 'prices', 'pricing', 'expensive', 'cheapest', 'cheap', 'theoretical', 'regulatory', 'compliance', 'shelf life', 'stability'],
    procedureTemplates: ['procedure', 'procedures', 'step', 'steps'],
    ingredients: ['cost', 'costs', 'price', 'prices', 'pricing', 'expensive', 'cheapest', 'cheap', 'hazard', 'hazards', 'ghs', 'safety', 'sds', 'flammable', 'toxic', 'corrosive', 'pictogram', 'pictograms', 'regulatory', 'reach', 'tsca', 'inci', 'compliance', 'restricted', 'density', 'purity', 'molecular weight', 'glass transition', 'hlb', 'reorder', 'on hand', 'cas'],
    parameters: ['spec', 'specs', 'specification', 'specifications', 'limit', 'limits', 'tolerance'],
    lots: ['reorder', 'on hand', 'expiry', 'expired', 'expiring'],
    samples: ['stability', 'shelf life', 'storage'],
    testResults: ['stability', 'shelf life', 'failed', 'failures', 'out of spec', 'oos'],
    batches: ['yield', 'yields', 'process'],
  };
  // Cues that a question ranges over a whole collection. STRONG cues force the
  // full section even when a specific record is also named ("compare all
  // formulas in the Marble project"); WEAK cues only count when nothing of that
  // type was named ("which formulas use water" → all formulas; "what is in the
  // QC Panel" → just that panel).
  const AGG_STRONG_RE = /\b(how many|count|most|least|highest|lowest|best|worst|top|bottom|all|every|each|average|mean|median|total|sum|list|rank|ranking|compare|similar|distribution|outlier|outliers|cheapest|expensive|oldest|newest|trend|trends)\b|[<>≥≤]/i;
  const AGG_WEAK_RE   = /\b(which|what|any|show|find|failed|failing|passed|passing|over|under|above|below|between)\b/i;
  const AGG_RE = new RegExp(AGG_STRONG_RE.source + '|' + AGG_WEAK_RE.source, 'i');
  const TIME_RE = /\b(recent|recently|latest|lately|last (?:week|month|year|\d+ days?)|today|yesterday|this (?:week|month|year)|newest)\b/i;
  const UID_RE = /\b[A-Za-z]{2,8}-\d{1,6}\b/g;
  // Tokens that never identify a record on their own.
  const STOP = new Set(('a an the and or of for to in on at by with from as is are was were be been it its this that these those ' +
    'my our your their his her what which who how many much when where why do does did can could should would will ' +
    'me us you them i we show list find get give tell about into than then there here have has had not no yes please ' +
    'formula formulas formulation formulations ingredient ingredients batch batches sample samples test tests report reports ' +
    'result results method methods parameter parameters panel panels equipment project projects lot lots supplier suppliers ' +
    'record records data workspace all any every each some new old high low best worst top most least ' +
    'value values number numbers name names uid id type status version').split(/\s+/));

  const SHIP_STOP = new Set('shipped shipment shipping ship sent send delivered delivery order orders customer customers destination reference trial sample samples stock'.split(' '));
  const lc = (s) => String(s == null ? '' : s).toLowerCase();
  const words = (s) => lc(s).replace(/[^\p{L}\p{N}\s.'%-]/gu, ' ').split(/\s+/).filter(Boolean);
  const sig = (s) => words(s).filter(w => w.length >= 3 && !STOP.has(w));

  // Name fields consulted per collection (uid always).
  const FIELDS = {
    formulations: ['name', 'family', 'application', 'tags'],
    ingredients:  ['name', 'chemicalName', 'cas', 'inci', 'tradeName', 'tags', 'supplier'],
    batches:      ['process', 'lotNumber', 'description', 'location'],
    samples:      ['name'],
    testResults:  ['reportName'],
    parameters:   ['name', 'analyte'],
    templates:    ['name'],
    equipment:    ['name', 'model', 'manufacturer'],
    projects:     ['name', 'customer', 'lead'],
    lots:         ['lotNumber', 'holdReason', 'disposeNote'],
    suppliers:    ['name'],
    procedureTemplates: ['name'],
    doeDesigns:   ['name'],
    notebookEntries: [],
  };
  const COLLS = Object.keys(FIELDS);

  // Does this record's naming match the question? Exact UID, exact CAS, the
  // full name appearing in the text, or ≥2 significant name tokens present
  // (≥1 when the name is a single word of ≥4 chars, e.g. "water", "niacinamide").
  function matches(rec, coll, ctx) {
    if (!rec) return false;
    const uid = lc(rec.uid);
    if (uid && ctx.uids.has(uid)) return true;
    const fields = FIELDS[coll] || [];
    for (let i = 0; i < fields.length; i++) {
      let v = rec[fields[i]];
      if (Array.isArray(v)) v = v.join(' ');
      if (v == null || v === '') continue;
      const s = lc(v).trim();
      if (fields[i] === 'cas') { if (ctx.text.includes(s)) return true; continue; }
      if (s.length >= 4 && ctx.text.includes(s)) return true;
      const nt = sig(s);
      if (!nt.length) continue;
      const hit = nt.filter(t => ctx.tokens.has(t)).length;
      if (hit >= 2) return true;
      if (hit === 1 && nt.length === 1 && nt[0].length >= 4) return true;
    }
    // Who a batch shipped to lives in its ledger notes ("Shipped to Luma Skincare, PO 7731"): one telling word of the
    // note in the question is enough ("which batch went to Luma?", "PO 7731"), the shipping words themselves aside.
    if (coll === 'batches' && Array.isArray(rec.stockLedger)) {
      for (let i = 0; i < rec.stockLedger.length; i++) {
        const le = rec.stockLedger[i], nt = sig(le && [le.customer, le.note].filter(Boolean).join(' ')).filter(t => t.length >= 4 && !SHIP_STOP.has(t));
        if (nt.some(t => ctx.tokens.has(t))) return true;
      }
    }
    // Short exact names ("pH", "Tg") — whole-word match only.
    const nm = lc(rec.name || rec.reportName || '').trim();
    if (nm && nm.length < 4 && ctx.words.has(nm)) return true;
    return false;
  }

  // Ordered id set: insertion order = priority (direct hits first).
  function addTo(pick, coll, ids, cap) {
    if (!ids || !ids.length) return;
    if (pick[coll] === 'all') return;
    const set = pick[coll] || (pick[coll] = new Set());
    for (let i = 0; i < ids.length; i++) {
      if (cap != null && set.size >= cap) break;
      if (ids[i] != null) set.add(ids[i]);
    }
  }

  // Bounded graph expansion from the direct hits.
  function expand(db, pick, direct, LIM) {
    const F = db.formulations || [], I = db.ingredients || [], B = db.batches || [], S = db.samples || [],
          T = db.testResults || [], P = db.parameters || [], TP = db.templates || [], L = db.lots || [];
    const byId = (arr) => { const m = new Map(); arr.forEach(x => x && m.set(x.id, x)); return m; };
    const fById = byId(F), bById = byId(B), sById = byId(S);
    const samplesOfBatch = (bid) => S.filter(s => s.batchId === bid);
    const testsOfSamples = (sids) => { const set = new Set(sids); return T.filter(t => set.has(t.sampleId)); };
    const ids = (arr) => arr.map(x => x.id);

    (direct.formulations || []).forEach(f => {
      addTo(pick, 'ingredients', (f.composition || []).map(c => c.ingredientId).filter(Boolean), LIM.ing);
      addTo(pick, 'formulations', (f.composition || []).map(c => c.formulationId).filter(Boolean), LIM.form);
      if (f.projectId) addTo(pick, 'projects', [f.projectId]);
      const bs = B.filter(b => b.formulationId === f.id).slice(0, LIM.batch);
      addTo(pick, 'batches', ids(bs), LIM.batch);
      const ss = S.filter(s => s.formulationId === f.id || (s.batchId && bs.some(b => b.id === s.batchId))).slice(0, LIM.samp);
      addTo(pick, 'samples', ids(ss), LIM.samp);
      addTo(pick, 'testResults', ids(testsOfSamples(ids(ss)).slice(0, LIM.test)), LIM.test);
      addTo(pick, 'doeDesigns', (db.doeDesigns || []).filter(d => d.projectId && d.projectId === f.projectId).map(d => d.id), 5);
    });
    (direct.ingredients || []).forEach(ing => {
      addTo(pick, 'formulations', ids(F.filter(f => (f.composition || []).some(c => c.ingredientId === ing.id)).slice(0, LIM.form)), LIM.form);
      addTo(pick, 'lots', ids(L.filter(l => l.ingredientId === ing.id).slice(0, LIM.lot)), LIM.lot);
      const sup = (ing.sources || []).map(s => s && s.supplierId).filter(Boolean);
      addTo(pick, 'suppliers', sup, 5);
    });
    (direct.batches || []).forEach(b => {
      if (b.formulationId) addTo(pick, 'formulations', [b.formulationId], LIM.form);
      if (b.parentBatchId) addTo(pick, 'batches', [b.parentBatchId], LIM.batch);
      const ss = samplesOfBatch(b.id).slice(0, LIM.samp);
      addTo(pick, 'samples', ids(ss), LIM.samp);
      addTo(pick, 'testResults', ids(testsOfSamples(ids(ss)).slice(0, LIM.test)), LIM.test);
      const f = fById.get(b.formulationId);
      if (f) addTo(pick, 'ingredients', (f.composition || []).map(c => c.ingredientId).filter(Boolean), LIM.ing);
    });
    (direct.samples || []).forEach(s => {
      if (s.batchId) addTo(pick, 'batches', [s.batchId], LIM.batch);
      const b = bById.get(s.batchId);
      const fid = s.formulationId || (b && b.formulationId);
      if (fid) addTo(pick, 'formulations', [fid], LIM.form);
      addTo(pick, 'testResults', ids(testsOfSamples([s.id]).slice(0, LIM.test)), LIM.test);
    });
    (direct.testResults || []).forEach(t => {
      const s = sById.get(t.sampleId);
      if (s) { addTo(pick, 'samples', [s.id], LIM.samp); if (s.batchId) addTo(pick, 'batches', [s.batchId], LIM.batch); }
      const b = s && bById.get(s.batchId);
      const fid = t.formulationId || (s && s.formulationId) || (b && b.formulationId);
      if (fid) addTo(pick, 'formulations', [fid], LIM.form);
    });
    (direct.parameters || []).forEach(p => {
      const nm = lc(p.name);
      addTo(pick, 'testResults', ids(T.filter(t => (t.measurements || t.values || []).some(m => lc(m.parameter) === nm)).slice(0, LIM.test)), LIM.test);
      addTo(pick, 'templates', ids(TP.filter(tp => (tp.parameters || []).some(x => lc(x.parameter || x.name) === nm)).slice(0, 10)), 10);
    });
    (direct.templates || []).forEach(tp => {
      const names = new Set((tp.parameters || []).map(x => lc(x.parameter || x.name)));
      addTo(pick, 'parameters', ids(P.filter(p => names.has(lc(p.name))).slice(0, 30)), 30);
      // Reports created from the panel — its usage (the Usage tab's cohort).
      addTo(pick, 'testResults', ids(T.filter(t => t.templateId === tp.id).slice(0, LIM.test)), LIM.test);
    });
    // Equipment: the reports with a measurement whose RESOLVED instrument is
    // this unit (row → method → run default, by id or exact name) + batches
    // that record it as used equipment.
    (direct.equipment || []).forEach(eq => {
      const nm = lc(eq.name);
      const pmById = new Map(P.map(p => [p.id, p])), pmByName = new Map(P.map(p => [lc(p.name), p]));
      const isMine = (id, name) => (id && id === eq.id) || (!id && nm && lc(name) === nm);
      const hit = T.filter(t => (t.measurements || t.values || []).some(m => {
        if (m.equipmentId || m.instrument) return isMine(m.equipmentId, m.instrument);
        const pm = m.parameterId ? pmById.get(m.parameterId) : pmByName.get(lc(m.parameter));
        if (pm && (pm.equipmentId || pm.equipment)) return isMine(pm.equipmentId, pm.equipment);
        return isMine(t.equipmentId, t.instrument);
      }));
      addTo(pick, 'testResults', ids(hit.slice(0, LIM.test)), LIM.test);
      addTo(pick, 'batches', ids(B.filter(b => isMine(b.equipmentUsedId, b.equipmentUsed) || (Array.isArray(b.equipmentUsedList) && b.equipmentUsedList.some(e => e && isMine(e.equipmentId, e.name)))).slice(0, LIM.batch)), LIM.batch);
    });
    (direct.projects || []).forEach(pr => {
      const fs = F.filter(f => f.projectId === pr.id).slice(0, LIM.projForm);
      addTo(pick, 'formulations', ids(fs), LIM.projForm);
      addTo(pick, 'batches', ids(B.filter(b => fs.some(f => f.id === b.formulationId)).slice(0, LIM.projForm)), LIM.projForm);
    });
    (direct.lots || []).forEach(l => { if (l.ingredientId) addTo(pick, 'ingredients', [l.ingredientId], LIM.ing); });
    (direct.doeDesigns || []).forEach(d => { if (d.projectId) addTo(pick, 'projects', [d.projectId]); });
  }

  function recentIds(arr, n) {
    const key = (r) => String(r.updatedAt || r.date || r.preparedDate || r.createdAt || '');
    return (arr || []).slice().sort((a, b) => key(b).localeCompare(key(a))).slice(0, n).map(r => r.id);
  }

  /**
   * Decide what the prompt carries for this turn.
   * @param {object} db            the workspace (live db or a test fixture)
   * @param {string} question      the new user message
   * @param {Array}  history       [{role:'user'|'assistant', content}] — prior turns
   * @param {object} [opts]        { lean } — Groq: smaller expansion caps
   * @returns {{ pick: Object<string, Set<string>|'all'>, stats: object }}
   *   pick[coll] = Set of ids (insertion order = priority) or 'all' (full section)
   */
  function aiRetrieveContext(db, question, history, opts) {
    db = db || {}; opts = opts || {};
    const lean = !!opts.lean;
    const LIM = lean
      ? { ing: 15, form: 10, batch: 8, samp: 8, test: 10, lot: 8, projForm: 15 }
      : { ing: 40, form: 25, batch: 20, samp: 20, test: 30, lot: 20, projForm: 50 };

    // --- text under consideration: this question + last 2 user turns + UIDs
    //     the assistant itself cited last time (it always cites UIDs)
    const h = Array.isArray(history) ? history : [];
    const users = h.filter(t => t && t.role === 'user').slice(-2).map(t => String(t.content || ''));
    const lastA = h.slice().reverse().find(t => t && t.role === 'assistant');
    const citedUids = lastA ? (String(lastA.content || '').match(UID_RE) || []) : [];
    const text = lc([question].concat(users).join(' \n '));
    const qOnly = lc(question);
    const uids = new Set((text.match(UID_RE) || []).concat(citedUids).map(lc));
    const wordSet = new Set(words(text));
    const tokens = new Set(sig(text));
    const ctx = { text, uids, words: wordSet, tokens };

    // --- direct hits
    const direct = {}, pick = {};
    let directCount = 0;
    COLLS.forEach(coll => {
      const arr = db[coll] || [];
      const hits = [];
      for (let i = 0; i < arr.length && hits.length < 25; i++) if (matches(arr[i], coll, ctx)) hits.push(arr[i]);
      if (hits.length) { direct[coll] = hits; addTo(pick, coll, hits.map(r => r.id)); directCount += hits.length; }
    });

    // --- type-level: a collection noun in THIS question, and either no specific
    //     record named or an aggregate/filter cue → the whole section.
    const typeAll = [];
    const agg = AGG_RE.test(qOnly), strong = AGG_STRONG_RE.test(qOnly);
    const hasWord = (n) => new RegExp('\\b' + n.replace(/ /g, '\\s+') + '\\b', 'i').test(qOnly);
    Object.keys(TYPE_NOUNS).forEach(coll => {
      const noun = TYPE_NOUNS[coll].some(hasWord);
      const topic = !noun && (TOPIC_WORDS[coll] || []).some(hasWord);
      if (!noun && !topic) return;
      const directHere = (direct[coll] || []).length;
      // A collection noun widens unless a record of that type is named (strong
      // cue overrides). A topic word ("cost", "procedure") widens only when the
      // turn names NO record at all — "what about its cost?" after citing a
      // formula stays on that formula.
      const widen = noun ? (!directHere || strong) : (!directCount || strong);
      if (widen) { pick[coll] = 'all'; typeAll.push(coll); }
    });
    // A parameter named with an aggregate cue but no entity noun ("which have the
    // highest pH?") → entities are formulas by default (Find by Results' model).
    if (direct.parameters && agg && !typeAll.length && !direct.formulations && !direct.batches && !direct.samples) {
      pick.formulations = 'all'; typeAll.push('formulations');
    }

    // --- expansion from direct hits (bounded)
    expand(db, pick, direct, LIM);

    // --- temporal cue with nothing named → most recent activity
    const temporal = TIME_RE.test(qOnly);
    if (temporal && !directCount) {
      const targets = typeAll.length ? [] : ['batches', 'samples', 'testResults'];
      targets.forEach(coll => addTo(pick, coll, recentIds(db[coll], 30), 30));
    }

    let picked = 0;
    Object.keys(pick).forEach(k => { if (pick[k] !== 'all') picked += pick[k].size; });
    const stats = { direct: directCount, picked, allTypes: typeAll.slice(), temporal, empty: !Object.keys(pick).length };
    return { pick, stats };
  }

  root.aiRetrieveContext = aiRetrieveContext;
  root._aiRetrieval = { TYPE_NOUNS, TOPIC_WORDS, AGG_RE, AGG_STRONG_RE, AGG_WEAK_RE, TIME_RE, matches, sig };
})(typeof window !== 'undefined' ? window : globalThis);
