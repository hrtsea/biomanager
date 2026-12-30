var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// ENTITY CLIPBOARD — copy/paste a library entity (+ its dependency
// closure) from one workspace into another.
// ------------------------------------------------------------
// Full JSON Import REPLACES the whole db; this is ADDITIVE. Copy stashes
// the entity plus everything it references (transitively) in a dedicated
// localStorage key (survives a workspace switch in the same browser; no
// clipboard-permission friction) and also writes the JSON to the OS
// clipboard. Paste re-creates the records in the CURRENT workspace:
// dependencies are deduped against the destination by a natural key (so we
// don't duplicate "Water"), everything created gets fresh id/uid via the
// real create*() helpers (audit + cloud-sync hooks fire), and every
// cross-entity reference is remapped old-id → new-id.
//
// Plan + reference graph: docs/ENTITY_COPY_PASTE_PLAN.md
// ============================================================
(function () {
  'use strict';

  const CLIP_KEY = 'formlab_clipboard';
  // The clipboard auto-expires so a stale "Paste" button doesn't linger forever
  // after a copy — the cross-workspace copy→paste flow is short-lived. Pruned on
  // the next read once older than this; bundles with no timestamp (copied before
  // auto-expiry shipped) are treated as expired so already-stuck clipboards clear.
  const CLIP_TTL_MS = 6 * 60 * 60 * 1000;   // 6 hours

  // Spacing, case and Unicode form don't make a different name ("Propylene  glycol").
  const _key = (v) => String(v == null ? '' : v).normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  function sameStr(a, b) { return _key(a) === _key(b); }

  // Per-kind config: collection, the create* helper (resolved by name at
  // call-time to dodge load-order), dedup predicate, dependency extraction
  // (returns [[kind, oldId], …]) and reference remap (rewrites ref fields
  // in-place through the old→new id map).
  // A formula's recipe as one comparable string: every row's ingredient or
  // sub-formula, amount and unit, order-free.
  const _num = (v) => (v === '' || v == null || !isFinite(+v)) ? String(v == null ? '' : v) : String(+v);
  const _recipeSig = (f) => (f.composition || []).map(r => [r.ingredientId || '', r.formulationId || '', _num(r.amount), String(r.unit || '').toLowerCase()].join('|')).sort().join(';');
  // What "already here" means per kind, for the import dialog.
  const _MATCH_RULE = {
    ingredient: flMsg('ui.eclip.match_ingredient', null, "same name, and CAS where both have one"), parameter: flMsg('ui.eclip.match_same_name', null, "same name"), equipment: flMsg('ui.eclip.match_equipment', null, "same name and model"),
    formulation: flMsg('ui.eclip.match_recipe', null, "same name and recipe"), template: flMsg('ui.eclip.match_same_name', null, "same name"), procedureTemplate: flMsg('ui.eclip.match_same_name', null, "same name"),
  };

  // Relink every reference in a pasted record through the old→new id map, by
  // rule (17u — Team's test/clipboard-refs.test.js): any string, array entry or
  // object key that is a copied record's old id becomes its id here, and so does
  // 'custom:<id>' (a test method's own ranked scale, named on panels too). The
  // per-kind remaps used to list fields and missed step equipment lists, step
  // ingredient / sub-formula lists, a step preset's equipmentList and the scale
  // keys. Same rule as a whole-workspace copy (js/pro/wsimport.js).
  const _own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function _relinkStr(s, map) {
    if (_own(map, s)) return map[s];
    return s.indexOf('custom:') === 0 && _own(map, s.slice(7)) ? 'custom:' + map[s.slice(7)] : s;
  }
  function _relink(rec, map) {
    const stack = [rec], seen = new Set();
    while (stack.length) {
      const v = stack.pop();
      if (!v || typeof v !== 'object' || seen.has(v)) continue;
      seen.add(v);
      if (Array.isArray(v)) { v.forEach((x, i) => { if (typeof x === 'string') v[i] = _relinkStr(x, map); else if (x && typeof x === 'object') stack.push(x); }); continue; }
      Object.keys(v).forEach(k => {
        if (v === rec && (k === 'id' || k === 'uid')) return;
        let x = v[k];
        if (typeof x === 'string') x = v[k] = _relinkStr(x, map);
        else if (x && typeof x === 'object') stack.push(x);
        if (_own(map, k)) { v[map[k]] = x; delete v[k]; }
      });
    }
  }
  // A link to a record that never travels on the clipboard (a formula's project
  // or DOE design): kept when this workspace has that very record — a paste
  // back into the same workspace — and dropped otherwise, so it can't point
  // into a workspace this one doesn't see.
  function _keepIfHere(rec, field, coll) {
    if (rec[field] && !(db[coll] || []).some(x => x && x.id === rec[field])) delete rec[field];
  }
  // A formula's project doesn't travel, but its name does (_clipProjectName, written at
  // copy): pasted into another workspace, the formula joins the project there with the
  // same name, when exactly one live project has it (Jun, 2026-10-08). None or several →
  // it arrives without a project, as before. Back in its own workspace it keeps its own.
  function _relinkProjectByName(f) {
    const name = f._clipProjectName; delete f._clipProjectName;
    if (!f.projectId || (db.projects || []).some(x => x && x.id === f.projectId)) return;
    const same = name ? (db.projects || []).filter(x => x && !x._trashed && !x.deletedAt && sameStr(x.name, name)) : [];
    if (same.length === 1) f.projectId = same[0].id; else delete f.projectId;
  }
  const _eqIds = (list) => (list || []).map(e => e && e.equipmentId).filter(Boolean);
  // A link into a collection that never travels, dropped unless this workspace has that record.
  function _dropForeign(o, field, coll) {
    if (o[field] && !(db[coll] || []).some(x => x && x.id === o[field])) delete o[field];
  }

  const REG = {
    ingredient: {
      coll: 'ingredients', createFn: 'createIngredient', label: flMsg('ui.eclip.kind_ingredient', null, "ingredient"), listView: 'ingredients',
      dedup: (a, b) => sameStr(a.name, b.name) && sameStr(a.cas, b.cas),
      // Same name and one side has no CAS: the same material, written down less fully.
      near: (a, b) => sameStr(a.name, b.name) && (!_key(a.cas) || !_key(b.cas)),
      deps: () => [], remap: () => {},
      // Stock counts belong to the jar on this shelf, not the record: a copy arrives
      // untracked. A supplier link names a record of the sending workspace; the name
      // stays, and ensureSupplierEntities links it here by name.
      shed: (ing) => {
        delete ing.stockOnHand; delete ing.stockBase; delete ing.stockBaseFrom;
        _dropForeign(ing, 'supplierId', 'suppliers'); _dropForeign(ing, 'manufacturerId', 'suppliers');
        (ing.sources || []).forEach(s => { if (s) { _dropForeign(s, 'supplierId', 'suppliers'); _dropForeign(s, 'manufacturerId', 'suppliers'); } });
      },
    },
    parameter: {
      coll: 'parameters', createFn: 'createParameter', label: flMsg('ui.eclip.kind_test_method', null, "test method"), listView: 'parameters',
      dedup: (a, b) => sameStr(a.name, b.name),
      // Its instrument comes along (matched by name and model if it's already here).
      deps: (p) => p.equipmentId ? [['equipment', p.equipmentId]] : [],
      remap: (p, map) => _relink(p, map),
      shed: (p) => { p.attachmentIds = []; },   // db.attachments rows don't travel
    },
    equipment: {
      coll: 'equipment', createFn: 'createEquipment', label: flMsg('ui.eclip.kind_equipment', null, "equipment"), listView: 'equipment',
      dedup: (a, b) => sameStr(a.name, b.name) && sameStr(a.model, b.model),
      deps: () => [], remap: () => {},
      // The calibration history belongs to the physical unit, as duplicateEquipment (22p).
      shed: (e) => { delete e.calibrations; e.attachmentIds = []; },
    },
    formulation: {
      coll: 'formulations', createFn: 'createFormulation', label: flMsg('ui.eclip.kind_formula', null, "formula"), listView: 'formulations',
      // Name AND recipe: a name-only match reused the local formula and silently
      // dropped an incoming recipe that differed (Jun, 2026-09-30). `b` arrives
      // remapped (see instantiate), so its rows name this workspace's ids.
      dedup: (a, b) => sameStr(a.name, b.name) && _recipeSig(a) === _recipeSig(b),
      deps: (f) => {
        const out = [];
        (f.composition || []).forEach(r => {
          if (r.ingredientId)  out.push(['ingredient', r.ingredientId]);
          if (r.formulationId) out.push(['formulation', r.formulationId]); // nested sub-formula
        });
        (f.steps || []).forEach(s => {
          if (s.equipmentId) out.push(['equipment', s.equipmentId]);
          _eqIds(s.equipmentList).forEach(id => out.push(['equipment', id]));
          (s.ingredientIds || []).forEach(id => id && out.push(['ingredient', id]));
          (s.subFormulaIds || []).forEach(id => id && out.push(['formulation', id]));
        });
        return out;
      },
      remap: (f, map) => {
        _relink(f, map);
        // Projects and DOE designs don't travel. The project relinks by name;
        // a DOE design is kept only in its own workspace.
        _relinkProjectByName(f);
        _keepIfHere(f, 'doeDesignId', 'doeDesigns');
        _keepIfHere(f, 'startedFromId', 'formulations');
      },
      // A review is the sending workspace's (the server's, 0163): it doesn't come along. On Team,
      // Approved and Under Review follow the review, so the copy starts as Draft, as the server sets it.
      shed: (f) => {
        delete f.review; delete f._made;
        if (typeof window !== 'undefined' && Array.isArray(window.flMyCaps) && (f.status === 'Approved' || f.status === 'Under Review')) f.status = 'Draft';
      },
    },
    template: {
      coll: 'templates', createFn: 'createTemplate', label: flMsg('ui.eclip.kind_test_panel', null, "test panel"), listView: 'templates',
      dedup: (a, b) => sameStr(a.name, b.name),
      deps: (t) => {
        const out = [];
        (t.parameters  || []).forEach(p => { if (p.parameterId) out.push(['parameter', p.parameterId]); });
        (t.instruments || []).forEach(i => { if (i.equipmentId) out.push(['equipment', i.equipmentId]); });
        return out;
      },
      remap: (t, map) => _relink(t, map),
    },
    procedureTemplate: {
      coll: 'procedureTemplates', createFn: 'createProcedureTemplate', label: flMsg('ui.eclip.kind_step_preset', null, "step preset"), listView: 'procedure-templates',
      dedup: (a, b) => sameStr(a.name, b.name),
      deps: (p) => {
        const out = [];
        if (p.equipmentId) out.push(['equipment', p.equipmentId]);
        _eqIds(p.equipmentList).forEach(id => out.push(['equipment', id]));   // the authoritative list
        (p.instruments || []).forEach(i => { if (i.equipmentId) out.push(['equipment', i.equipmentId]); });
        return out;
      },
      remap: (p, map) => _relink(p, map),
    },
  };

  function _find(coll, id) { return (db[coll] || []).find(x => x.id === id); }

  // Gather seed entities + everything they reference, transitively.
  // seeds: [[kind, id], …]. Returns [{ kind, entity(deep clone), seed:bool }, …].
  function _collectClosure(seeds) {
    const collected = {};
    const seedKeys = {}; seeds.forEach(s => { seedKeys[s[0] + ':' + s[1]] = true; });
    const queue = seeds.slice();
    while (queue.length) {
      const pair = queue.shift();
      const k = pair[0], eid = pair[1], key = k + ':' + eid;
      if (collected[key]) continue;
      const r = REG[k]; if (!r) continue;
      const ent = _find(r.coll, eid); if (!ent) continue;
      collected[key] = { kind: k, entity: JSON.parse(JSON.stringify(ent)), seed: !!seedKeys[key] };
      // The project's name travels with the formula, for _relinkProjectByName on paste.
      if (k === 'formulation' && ent.projectId) {
        const p = _find('projects', ent.projectId);
        if (p && p.name) collected[key].entity._clipProjectName = p.name;
      }
      r.deps(ent).forEach(d => queue.push(d));
    }
    return Object.values(collected);
  }

  // Materialize {kind, entity} items into the CURRENT workspace. Dependencies
  // dedup against the destination by natural key (reused, not duplicated);
  // items whose "kind:oldId" is in opts.forceCreate are always created (the
  // paste primary). New records get fresh id/uid via create*() and all
  // cross-entity refs are remapped old→new, in dependency order. Returns
  // { idMap, recs(byOldId), created:{kind:n}, matched:{kind:n} }.
  function _applyBundle(items, opts) {
    opts = opts || {};
    const force = opts.forceCreate || {};
    // A bundle can come from a file or another workspace: unsafe ids out first
    // (flScrubRecordIds, utils.js), so no unmapped reference lands raw.
    if (typeof flScrubRecordIds === 'function') items = items.filter(it => it && it.entity && flScrubRecordIds(it.entity));
    const idMap = {}, recs = {}, created = {}, matched = {}, matchedKeys = {}, renamed = [];
    const dry = !!opts.dryRun;   // plan only: nothing is created, nothing saved
    const hasId = {}; items.forEach(it => { hasId[it.entity.id] = true; });
    const depOldIds = (it) => REG[it.kind].deps(it.entity).map(d => d[1]);
    const ready = (it) => depOldIds(it).every(oid => idMap[oid] != null || !hasId[oid]);
    function instantiate(it) {
      const r = REG[it.kind]; if (!r) return;
      const ent = JSON.parse(JSON.stringify(it.entity));
      const oldId = ent.id;
      const forced = !!force[it.kind + ':' + oldId];
      if (!forced) {
        // Compare in THIS workspace's ids: a formula's rows are remapped first.
        const probe = JSON.parse(JSON.stringify(ent)); r.remap(probe, idMap);
        // Not a record in the Trash; and one an earlier import of this file added as "… (imported)"
        // is the same one, so importing a file twice adds nothing the second time.
        const live = (db[r.coll] || []).filter(x => x && !x._trashed && !x.deletedAt);
        const again = probe.name ? { ...probe, name: probe.name + ' (imported)' } : null;
        const exist = live.find(x => r.dedup(x, probe)) || (again && live.find(x => r.dedup(x, again)))
          || (r.near && live.find(x => r.near(x, probe)));
        if (exist) { idMap[oldId] = exist.id; matched[it.kind] = (matched[it.kind] || 0) + 1; matchedKeys[it.kind + ':' + oldId] = true; return; }
      }
      // Same name but not a match (a different recipe, CAS or model): it comes
      // in beside yours, named so the two can be told apart.
      if (!forced && ent.name && (db[r.coll] || []).some(x => x && !x._trashed && !x.deletedAt && sameStr(x.name, ent.name))) {
        ent.name += ' (imported)'; renamed.push({ kind: it.kind, name: ent.name });
      }
      if (dry) { idMap[oldId] = '~new:' + oldId; created[it.kind] = (created[it.kind] || 0) + 1; return; }
      r.remap(ent, idMap);
      if (r.shed) r.shed(ent);
      delete ent.id; delete ent.uid; delete ent.createdAt; delete ent.updatedAt;
      // A test method's own ranked scale is keyed 'custom:<its id>': mint the id
      // here so the key names the copy (createParameter keeps a given id).
      const selfScale = it.kind === 'parameter' && ent.scaleKey === 'custom:' + oldId;
      if (selfScale && typeof uid === 'function') { ent.id = uid(); ent.scaleKey = 'custom:' + ent.id; }
      // Its own file entries (new ids, no inherited file Trash): attachment
      // lookups go by id, so sharing the source's ids confused the two records.
      if (typeof flFreshFileCopies === 'function') Object.assign(ent, flFreshFileCopies(ent));
      delete ent._trashedFiles; delete ent._delFiles; delete ent._purgedFiles;
      if (forced) { const clash = (db[r.coll] || []).some(x => sameStr(x.name, ent.name)); if (clash && ent.name) ent.name += ' (copied)'; }
      const createFn = (typeof window !== 'undefined') ? window[r.createFn] : null;
      let rec;
      if (typeof createFn === 'function') rec = createFn(ent);
      else { ent.id = ent.id || uid(); db[r.coll] = db[r.coll] || []; db[r.coll].push(ent); rec = ent; }
      // A create helper that mints its own id regardless: point the key at it.
      if (selfScale && rec && rec.scaleKey !== 'custom:' + rec.id) rec.scaleKey = 'custom:' + rec.id;
      idMap[oldId] = rec.id; recs[oldId] = rec;
      created[it.kind] = (created[it.kind] || 0) + 1;
    }
    let remaining = items.slice(), guard = 0;
    while (remaining.length && guard++ < 5000) {
      let batch = remaining.filter(ready);
      if (!batch.length) batch = remaining.slice();   // cycle/missing dep → force the rest
      batch.forEach(it => { remaining = remaining.filter(x => x !== it); instantiate(it); });
    }
    // The records CREATED here (not the matched ones), for the file re-homing.
    const createdRecs = items.filter(it => recs[it.entity.id] && REG[it.kind])
      .map(it => ({ coll: REG[it.kind].coll, id: recs[it.entity.id].id, entity: it.kind }));
    return { idMap, recs, created, matched, matchedKeys, renamed, createdRecs };
  }

  // Files on records that came from another workspace point at ITS Storage:
  // give them their own copy here (flRehomeForeignFiles, doc-blobs.js). Runs
  // after the records exist; no-op without a cloud workspace.
  function _rehomeFiles(res) {
    if (typeof flRehomeForeignFiles !== 'function' || !res || !res.createdRecs || !res.createdRecs.length) return Promise.resolve(0);
    return flRehomeForeignFiles(res.createdRecs).catch(e => { console.warn('[clipboard] re-home files', e); return 0; });
  }

  const _sumCounts = (m) => Object.keys(m).reduce((s, k) => s + m[k], 0);
  const _describeCounts = (m) => Object.keys(m)
    .map(k => { const n = m[k], lbl = REG[k] ? REG[k].label : k; return n + ' ' + lbl + (n === 1 ? '' : 's'); })
    .join(', ');

  // -------- Copy: build the closure bundle, stash it --------------
  // 2F: a restricted record (or a record carrying a restricted sub-formula) leaves its wall when copied or
  // shared as a file: only someone who may cross walls (owner, lab managers); their crossing is logged.
  function _flCopyCrossBlocked(kind, id) {
    if (typeof flCanCrossWalls !== 'function' || typeof flRecordProject !== 'function') return false;
    const coll = (REG[kind] && REG[kind].coll) || ({ formulation: 'formulations', batch: 'batches', sample: 'samples', project: 'projects', doeDesign: 'doeDesigns' })[kind];
    const rec = coll && (db[coll] || []).find(x => x && x.id === id);
    if (!rec) return false;
    const R = (typeof _flRestrictedIds === 'function') ? _flRestrictedIds() : new Set();
    const projs = [flRecordProject(kind, rec), ...((kind === 'formulation' ? rec.composition || [] : []).map(c => {
      const s = c && c.formulationId && (db.formulations || []).find(f => f && f.id === c.formulationId);
      return s ? s.projectId : '';
    }))].filter(p => p && R.has(p));
    if (!projs.length) return false;
    if (!flCanCrossWalls()) { if (typeof toast === 'function') toast(typeof FL_WALL_CROSS_MSG !== 'undefined' ? FL_WALL_CROSS_MSG : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.entity-clipboard.message.toast.46f3d4e354", { defaultValue: "Restricted project." }) : ('Restricted project.'))); return true; }
    try { if (typeof _audit === 'function') _audit('copy', kind, id, flMsg('ui.eclip.audit_copied_restricted', { p0: rec.uid || rec.name || id }, "Copied {{p0}} out of a restricted project")); } catch (_) {}
    return false;
  }
  function flCopyEntity(kind, id) {
    if (_flCopyCrossBlocked(kind, id)) return;
    const reg = REG[kind];
    if (!reg) return;
    const items = _collectClosure([[kind, id]]);
    // EX1: the records copied out decide the log (and the switch); the gate sees them all.
    if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', flMsg('ui.eclip.reason_copy', null, "records copied to another workspace"), { records: items.map(it => it.entity), format: 'copy' })) return;   // what members can take out (0114)
    const primary = items.find(it => it.kind === kind && it.entity.id === id);
    if (!primary) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.entity-clipboard.message.toast.af5fa49237", { defaultValue: "Could not copy — record not found." }) : ('Could not copy — record not found.'))); return; }
    const bundle = { __formlab: 'entity-clip', v: 1, ts: Date.now(), kind, primaryId: id, items };
    const json = JSON.stringify(bundle);
    try { localStorage.setItem(CLIP_KEY, json); } catch (_) {}
    try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(json).catch(() => {}); } catch (_) {}
    const depCount = bundle.items.length - 1;
    const nm = primary.entity.name || primary.entity.uid || '';
    if (typeof toast === 'function') {
      toast(flMsg('ui.eclip.copied_toast', { p0: reg.label, p1: nm, p2: depCount ? (depCount > 1 ? flMsg('ui.eclip.linked_record_many', { p0: depCount }, "+ {{p0}} linked records") : flMsg('ui.eclip.linked_record_one', { p0: depCount }, "+ {{p0}} linked record")) : '' }, "Copied {{p0}} \"{{p1}}\"{{p2}}. Open another workspace and Paste."));
    }
    // The clipboard just changed, but a list topbar computes its Paste button
    // at render time — so re-render the current view if it's a library list,
    // making the Paste button appear immediately (and correctly hide a stale
    // one when a different kind was just copied). No re-render on detail/other
    // views, which never show a Paste button.
    const _listViews = Object.keys(REG).map(k => REG[k].listView);
    if (typeof currentView !== 'undefined' && _listViews.indexOf(currentView) >= 0 && typeof navigate === 'function') {
      navigate(currentView, typeof _currentParams !== 'undefined' ? _currentParams : null, true);
    }
  }

  // -------- Read the stashed bundle (localStorage) ----------------
  function _readClip() {
    let raw = null;
    try { raw = localStorage.getItem(CLIP_KEY); } catch (_) {}
    if (!raw) return null;
    let b = null;
    try { b = JSON.parse(raw); } catch (_) { return null; }
    if (!b || b.__formlab !== 'entity-clip' || !Array.isArray(b.items)) return null;
    // Auto-expire: a clipboard older than the TTL (or one with no timestamp —
    // copied before auto-expiry shipped) is dropped so the Paste button vanishes.
    if (!b.ts || (Date.now() - b.ts) > CLIP_TTL_MS) {
      try { localStorage.removeItem(CLIP_KEY); } catch (_) {}
      return null;
    }
    return b;
  }

  // The kind currently on the TTLab clipboard, or null. Lists use this to
  // decide whether to surface a Paste button.
  function flClipboardKind() { const b = _readClip(); return b ? b.kind : null; }

  // -------- Paste: dedup deps, re-mint, remap, create -------------
  function flPasteEntities() {
    if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return null;
    const bundle = _readClip();
    if (!bundle) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.entity-clipboard.message.toast.723fdd3030", { defaultValue: "Nothing to paste — copy an entity first." }) : ('Nothing to paste — copy an entity first.'))); return null; }
    // The primary is always created (paste = "add a copy here"); deps dedup.
    const force = {}; force[bundle.kind + ':' + bundle.primaryId] = true;
    const res = _applyBundle(bundle.items, { forceCreate: force });
    if (typeof saveDB === 'function') saveDB();
    _rehomeFiles(res);   // background: the paste shows at once, file copies follow (38j)
    const rec = res.recs[bundle.primaryId] || null;
    if (rec && typeof flashNewRow === 'function') flashNewRow(rec.id);
    const reg = REG[bundle.kind];
    const newLinked = _sumCounts(res.created) - (rec ? 1 : 0), matched = _sumCounts(res.matched);
    const bits = [];
    if (newLinked > 0) bits.push(flMsg('ui.eclip.new_linked', { p0: newLinked }, "{{p0}} new linked"));
    if (matched > 0) bits.push(flMsg('ui.eclip.matched_existing', { p0: matched }, "{{p0}} matched existing"));
    if (bundle.kind === 'formulation' && rec && rec.projectId) {
      const p = (db.projects || []).find(x => x && x.id === rec.projectId);
      if (p) bits.push(flMsg('ui.eclip.in_project', { p0: p.name || p.uid || '' }, "in project \"{{p0}}\""));
    }
    if (typeof toast === 'function') {
      toast(flMsg('ui.eclip.pasted_toast', { p0: reg ? reg.label : flMsg('ui.eclip.kind_entity', null, "entity"), p1: rec ? (rec.name || rec.uid || '') : '', p2: bits.length ? ' · ' + bits.join(', ') : '' }, "Pasted {{p0}} \"{{p1}}\"{{p2}}."));
    }
    // Refresh the current list so the pasted record shows.
    if (typeof navigate === 'function' && typeof currentView !== 'undefined') {
      navigate(currentView, typeof _currentParams !== 'undefined' ? _currentParams : null, true);
    }
    return rec;
  }

  // -------- A: selectable bundle export / additive import ----------
  const _stamp = () => { try { return flTodayIso(); } catch (_) { return 'export'; } };

  // A bundle is handed to someone outside this workspace, so its files travel
  // INSIDE it (base64, like a full Export): it used to carry only references to
  // this workspace's Storage, which the colleague can't read (38j). Deleted
  // files (a record's file Trash) stay behind; an import drops them anyway.
  async function _inlineBundleFiles(items) {
    if (typeof inflateDocsForExport !== 'function') return items;
    const shaped = {};
    items.forEach(it => {
      const c = REG[it.kind].coll;
      const e = { ...it.entity }; delete e._trashedFiles; delete e._delFiles; delete e._purgedFiles;
      (shaped[c] = shaped[c] || []).push(e);
    });
    const inflated = await inflateDocsForExport(shaped);
    const next = {};
    return items.map(it => {
      const c = REG[it.kind].coll, i = next[c] = (next[c] || 0) + 1;
      return { ...it, entity: inflated[c][i - 1] };
    });
  }

  // Export seeds [[kind,id],…] + their closure as a downloadable .json bundle.
  async function flExportBundle(seeds) {
    seeds = (seeds || []).filter(s => s && REG[s[0]]);
    if (!seeds.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.entity-clipboard.message.toast.a8c9f31f55", { defaultValue: "Select at least one record to export." }) : ('Select at least one record to export.'))); return; }
    if (seeds.some(s => _flCopyCrossBlocked(s[0], s[1]))) return;   // 2F
    let items = _collectClosure(seeds);
    if (!items.length) { if (typeof toast === 'function') toast(flMsg('ui.eclip.nothing_to_export', null, "Nothing to export.")); return; }
    const _recs = items.map(it => it.entity);
    if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', flMsg('ui.eclip.export_reason', null, "records as a shared file"), { records: _recs, format: 'JSON bundle' })) return;   // what members can take out (0114); EX1
    try { items = await _inlineBundleFiles(items); } catch (e) { console.warn('[clipboard] embed bundle files', e); }
    let exportedAt = ''; try { exportedAt = new Date().toISOString(); } catch (_) {}
    const bundle = { __formlab: 'entity-bundle', v: 1, exportedAt, items };
    const _mark = typeof flRestrictedMarkText === 'function' ? flRestrictedMarkText(_recs) : '';
    if (_mark) bundle.restricted = _mark;   // EX1: the file says it
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `formlab-bundle-${_stamp()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (_) {} }, 1000);
    const seedCount = items.filter(it => it.seed).length, linked = items.length - seedCount;
    // Free, once per visit (Jun, 27 Oct): a file for a colleague is the moment Discussions are for.
    const tease = typeof flTalkTeaseOnce === 'function' && flTalkTeaseOnce('sharefile');
    const msg = flMsg(seedCount > 1 ? 'ui.eclip.exported_many' : 'ui.eclip.exported_one', { p0: seedCount, p1: linked ? flMsg('ui.eclip.linked_count', { p0: linked }, "+ {{p0}} linked") : '', p2: a.download }, seedCount > 1 ? "Exported {{p0}} records{{p1}} → {{p2}}" : "Exported {{p0}} record{{p1}} → {{p2}}");
    const el = typeof toast === 'function' ? toast(tease ? msg + '\n' + flMsg('ui.eclip.pro_discuss', null, "On Pro: send a link and discuss it on the record.") : msg, null, tease ? { duration: 12000 } : undefined) : null;
    if (tease && el && typeof document !== 'undefined') {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'toast-action'; btn.textContent = flMsg('ui.nb.see_how', null, "See how");
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const x = el.querySelector('.toast-close'); if (x) x.click();
        if (typeof flTalkUpsell === 'function') flTalkUpsell(seeds.length === 1 ? seeds[0][0] : '', seeds.length === 1 ? seeds[0][1] : '', 'talk:sharefile');
      });
      const msgEl = el.querySelector('.toast-msg');
      if (msgEl) msgEl.after(btn); else el.appendChild(btn);
    }
  }

  // Bulk-bar convenience: export everything checked in a table body.
  function flExportSelected(kind, tbodyId) {
    if (typeof getBulkSelected !== 'function') return;
    flExportBundle((getBulkSelected(tbodyId) || []).map(id => [kind, id]));
  }

  // What an import WOULD do, from the same ordered pass as the real one
  // (dryRun): a formula counts as "already here" only when its ingredients do
  // too, which a per-item check could not know.
  function _bundleDryRun(items, opts) {
    const clone = JSON.parse(JSON.stringify(items));
    const res = _applyBundle(clone, Object.assign({}, opts || {}, { dryRun: true }));
    return { add: res.created, reuse: res.matched, matchedKeys: res.matchedKeys, renamed: res.renamed };
  }

  // The records the sender picked (not the ingredients and equipment that came
  // along). A bundle without seed flags treats every item as picked.
  function _bundleSeeds(items) {
    const seeds = items.filter(it => it && it.seed);
    return seeds.length ? seeds : items.filter(Boolean);
  }
  function _copiesForce(items) {
    const f = {}; _bundleSeeds(items).forEach(it => { if (it.entity) f[it.kind + ':' + it.entity.id] = true; }); return f;
  }

  // Additive import: dedup EVERYTHING (idempotent merge — reuse what exists,
  // create what's new). Unlike paste, there's no forced-copy primary.
  // Files that arrive inline (base64 dataUrl on ingredient documents or on
  // record.fileAttachments[]) move to IndexedDB (+ Storage on Pro) BEFORE the
  // save, exactly as a full Import does (_migrateDocBlobs, js/db.js).
  // opts.copies: the picked records come in as new copies even when an equal
  // one is here (their ingredients and equipment are still reused).
  async function flImportBundleData(bundle, opts) {
    const items = (bundle && bundle.items) || [];
    const res = _applyBundle(items, { forceCreate: (opts && opts.copies) ? _copiesForce(items) : {} });
    if (typeof _migrateDocBlobs === 'function') { try { await _migrateDocBlobs(); } catch (_) {} }
    if (typeof saveDB === 'function') saveDB();
    await _rehomeFiles(res);   // files still pointing at another workspace get a copy here (38j)
    return res;
  }

  function importBundleClick() {
    const inp = document.getElementById('import-bundle-file');
    if (inp) inp.click();
  }

  function importBundle(event) {
    const file = event && event.target && event.target.files && event.target.files[0];
    if (event && event.target) event.target.value = '';   // allow re-importing the same file
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      let b;
      try { b = JSON.parse(e.target.result); } catch (_) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.entity-clipboard.message.toast.6ee1fba3ff", { defaultValue: "Could not parse the file — not valid JSON." }) : ('Could not parse the file — not valid JSON.'))); return; }
      const ok = b && (b.__formlab === 'entity-bundle' || b.__formlab === 'entity-clip') && Array.isArray(b.items);
      if (!ok) {
        // The usual mix-up: a full Export is a backup of the whole workspace.
        const full = b && ((b.fair && b.data) || Array.isArray(b.ingredients));
        if (typeof toast === 'function') toast(full
          ? flMsg('ui.eclip.full_export_error', null, "This is a full Export (a backup), not a bundle. Restore it with Danger zone → Import JSON, which replaces everything.")
          : flMsg('ui.eclip.not_bundle_error', null, "Not a TTLab bundle. Bundles are made with “Share as file” (a record’s ⋯ menu, or the list’s bulk Export menu)."));
        return;
      }
      const dry = _bundleDryRun(b.items);
      const nAdd = _sumCounts(dry.add), nReuse = _sumCounts(dry.reuse);
      const seedsHere = _bundleSeeds(b.items).filter(it => dry.matchedKeys[it.kind + ':' + it.entity.id]).length;
      const rules = Object.keys(dry.reuse).map(k => _MATCH_RULE[k]).filter((v, i, a) => v && a.indexOf(v) === i).join('; ');
      const reuseLine = nReuse
        ? flMsg('ui.eclip.reuse_line', { p0: esc(_describeCounts(dry.reuse)), p1: rules ? ` (${esc(rules)})` : '' }, "Already here, reused not duplicated: {{p0}}{{p1}}.") : '';
      const renameLine = dry.renamed.length
        ? flMsg('ui.eclip.rename_head', null, "\n\nSame name as one of yours but different, so added beside it:/n") + dry.renamed.slice(0, 6).map(x => `  • ${esc(x.name)}`).join('\n')
          + (dry.renamed.length > 6 ? flMsg('ui.eclip.rename_more', { p0: dry.renamed.length - 6 }, "\n  • …and {{p0}} more") : '') : '';
      const done = (res) => {
        const created = _sumCounts(res.created), matched = _sumCounts(res.matched);
        if (typeof toast === 'function') toast(created
          ? flMsg('ui.eclip.imported_added', { p0: created, p1: matched ? flMsg('ui.eclip.imported_matched', { p0: matched }, ", {{p0}} already here") : '' }, "Imported bundle: {{p0}} added{{p1}}.")
          : flMsg(matched === 1 ? 'ui.eclip.imported_none_one' : 'ui.eclip.imported_none_many', { p0: matched }, matched === 1 ? "Nothing added: all {{p0}} record is already here." : "Nothing added: all {{p0}} records are already here."));
        if (typeof navigate === 'function' && typeof currentView !== 'undefined') navigate(currentView, typeof _currentParams !== 'undefined' ? _currentParams : null, true);
      };
      const apply = async () => {
        const res = await flImportBundleData(b);
        done(res);
      };
      const applyCopies = async () => {
        const res = await flImportBundleData(b, { copies: true });
        done(res);
      };
      const head = flMsg(b.items.length > 1 ? 'ui.eclip.bundle_holds_many' : 'ui.eclip.bundle_holds_one', { p0: b.items.length }, b.items.length > 1 ? "This bundle holds {{p0}} records.\n\n" : "This bundle holds {{p0}} record.\n\n");
      const keep = flMsg('ui.eclip.import_additive', null, "\n\nImport is additive: your current data is kept.");
      if (typeof confirmDataAction !== 'function') { apply(); return; }
      if (!nAdd) {
        // Everything is here already (the common case: importing a file back
        // into the workspace it came from). Say so, and offer the one useful
        // action instead of an Import that adds nothing (Jun, 2026-09-30).
        confirmDataAction({
          title: flMsg('ui.eclip.import_bundle_title', null, "Import bundle"),
          message: head + flMsg('ui.eclip.nothing_new', { p0: reuseLine, p1: seedsHere === 1 ? flMsg('ui.eclip.add_one_copy', null, "the picked record again as a copy") : flMsg('ui.eclip.add_many_copies', { p0: seedsHere }, "the {{p0}} picked records again as copies") }, "Nothing new to add. {{p0}}\n\n“Import as copies” adds {{p1}} named “… (copied)”.") + keep,
          confirmLabel: flMsg('ui.eclip.import_as_copies', null, "Import as copies"), onConfirm: applyCopies,
        });
        return;
      }
      confirmDataAction({
        title: flMsg('ui.eclip.import_bundle_title', null, "Import bundle"),
        message: head + flMsg('ui.eclip.will_add', { p0: esc(_describeCounts(dry.add)) }, "Will add: {{p0}}.") + (reuseLine ? `\n${reuseLine}` : '') + renameLine + keep,
        confirmLabel: flMsg('ui.toolbar.import', null, "Import"), onConfirm: apply,
        ...(seedsHere ? { secondaryLabel: flMsg('ui.eclip.import_all_copies', null, "Import all as copies"), onSecondary: applyCopies } : {}),
      });
    };
    reader.readAsText(file);
  }

  const _COPY_ICON  = '<img class="svg-icon" src="icns-svg/actions/duplicate.svg?v=dcbf5dcc5c" alt="" aria-hidden="true">';
  const _EXPORT_ICON = (typeof ICON !== 'undefined' && ICON.export) ? ICON.export : '';
  const _PASTE_ICON = '<img class="svg-icon" src="icns-svg/menu-bar/formulas.svg?v=43baf9c27f" alt="" aria-hidden="true">';

  // Copy-button HTML for an entity detail header. `cls` lets a caller match
  // the surrounding button sizing (default full-size secondary).
  function flCopyBtnHtml(kind, id, label, cls) {
    const reg = REG[kind]; if (!reg) return '';
    const lbl = label || reg.label;
    return `<button class="${cls || 'btn btn-secondary'}" data-of="always" onclick="flCopyEntity('${kind}','${id}')" title="${flMsg('ui.eclip.copy_btn_title', { p0: esc(lbl) }, "Copy this {{p0}} to paste into another of your workspaces (same browser)")}">${_COPY_ICON} ${flMsg('ui.eclip.copy_to_workspace', null, "Copy to another workspace")}</button>`;
  }

  // "Share as file" for an entity detail header: downloads this record + its
  // dependency closure as a bundle .json — the hand-to-a-colleague path (they
  // load it via Data → Import bundle (add)). Same engine as the bulk-bar
  // "Export bundle", surfaced where a single record is in front of the user.
  function flShareFileBtnHtml(kind, id, label, cls) {
    const reg = REG[kind]; if (!reg) return '';
    const lbl = label || reg.label;
    return `<button class="${cls || 'btn btn-secondary'}" data-of="always" onclick="flExportBundle([['${kind}','${id}']])" title="${flMsg('ui.eclip.share_file_title', { p0: esc(lbl) }, "Download this {{p0}} with its ingredients, equipment and files as a bundle a colleague can import.")}">${_EXPORT_ICON} ${flMsg('ui.eclip.share_as_file', null, "Share as file")}</button>`;
  }

  // The sharing trio every detail page parks in ⋯, in one fixed order:
  //   Copy link · Share as file · Copy to another workspace
  // Copy link carries data-of-sep="before" so the group sits under its own
  // divider (topbar-overflow.js drops the divider when the group leads the menu).
  // `small` → btn-sm variants (Equipment / Test Methods / Panels / Presets bars).
  // `opts.sep === false` → no divider of its own (the caller already opened an
  // output group, e.g. the formula page's Print sits directly above the trio).
  function flShareTrioHtml(kind, id, label, small, opts) {
    const cls = small ? 'btn btn-secondary btn-sm' : 'btn btn-secondary';
    const withSep = !(opts && opts.sep === false);
    const SEP = 'data-of="always" data-of-sep="before"';
    let link = (typeof window !== 'undefined' && typeof window.flShareBtnHtml === 'function') ? window.flShareBtnHtml(kind, id, !!small) : '';
    let file = flShareFileBtnHtml(kind, id, label, cls);
    const copy = flCopyBtnHtml(kind, id, label, cls);
    if (withSep) {
      // No Pro share link (Free / local) → the file button opens the group instead.
      if (link) link = link.replace('data-of="always"', SEP);
      else file = file.replace('data-of="always"', SEP);
    }
    return link + file + copy;
  }

  // Paste-button HTML for a list topbar — only when the clipboard holds `kind`.
  function flPasteBtnHtml(kind, label, cls) {
    if (flClipboardKind() !== kind) return '';
    return `<button class="${cls || 'btn btn-secondary'}" onclick="flPasteEntities()" title="${flMsg('ui.eclip.paste_btn_title', { p0: esc(label) }, "Paste the {{p0}} copied from another workspace (adds it here; linked records are matched or created)")}">${_PASTE_ICON} ${flMsg('ui.eclip.paste_label', { p0: esc(label) }, "Paste {{p0}}")}</button>`;
  }

  // Copy item for a card's ⋮ kebab menu (plain button, matches kebab styling).
  function flCopyMenuItemHtml(kind, id) {
    if (!REG[kind]) return '';
    return `<button onclick="event.stopPropagation();if(typeof _closeCardKebab==='function')_closeCardKebab(this);flCopyEntity('${kind}','${id}')">${_COPY_ICON} ${flMsg('ui.common.copy', null, "Copy")}</button>`;
  }

  if (typeof window !== 'undefined') {
    window.flCopyEntity      = flCopyEntity;
    window.flPasteEntities   = flPasteEntities;
    window.flClipboardKind   = flClipboardKind;
    window.flCopyBtnHtml     = flCopyBtnHtml;
    window.flShareFileBtnHtml = flShareFileBtnHtml;
    window.flShareTrioHtml    = flShareTrioHtml;
    window.flPasteBtnHtml    = flPasteBtnHtml;
    window.flCopyMenuItemHtml = flCopyMenuItemHtml;
    window.flExportBundle    = flExportBundle;
    window.flExportSelected  = flExportSelected;
    window.importBundleClick = importBundleClick;
    window.importBundle      = importBundle;
  }
})();
