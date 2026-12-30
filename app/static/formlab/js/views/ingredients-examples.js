var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// EXAMPLE INGREDIENTS — a curated starter library (Free), with ✦ Suggest (Pro)
// ------------------------------------------------------------
// Jun, 2026-10-22: "should I build a pre packaged ingredient library like Equipment, so people can browse
// examples and easy import common ingredients?" → "yes, build it free and Pro get suggest".
// The same picker as Equipment / Test Methods / Panels / Step Presets (category chips, search, list +
// preview, "In library" marks), on data/ingredient-examples.json (fetched on first open):
//   • ~300 common raw materials in 16 groups (lubricants, crop protection, construction, pharma, plastics added 12-04), generic / INCI names (no trade names), CAS checked against
//     PubChem, molecular weights from PubChem (single compounds only), typical density and active %.
//   • No hazard data ships: after import, Safety › Lookup safety (PubChem) fills it from the source.
//   • Redundancy check (Jun: "make sure when adding to library, redundancy check is done"): an example
//     already in the library — same example, name, CAS, INCI or an alias — is marked In library, and the
//     import skips it and says which, unless "Also add a second copy" is ticked.
//   • ✦ Suggest (Pro, ai.analysis — AI in a workflow): describe the product, the assistant picks from this
//     list only (never invents an ingredient), ticks the picks not already in the library and shows why.
//   • Starter sets (ingredients.starterSets; Pro from 22 Oct, Free from 17 Dec with Example formulas): 29 product types (12 for more industries added 12-04)
//     in the data's `sets`, each a fixed list with every ingredient's role. Same result as Suggest (ticks,
//     a chip, the roles) without an AI key.
// ============================================================

let _ingExCache = null;
let _ingExSel = new Set();
let _ingExPreviewKey = null;
let _ingExCat = null;          // a category, '__suggested__', or null (All)
let _ingExQuery = '';
let _ingExHideInLib = false;
let _ingExDupOk = false;       // "Also add a second copy of ones already in my library"
let _ingExSuggest = null;      // { prompt, picks: Map(key → why), set? } from the last ✦ Suggest or starter set

async function _ingExLoad() {
  if (_ingExCache) return _ingExCache;
  try {
    const res = await fetch('data/ingredient-examples.json', { cache: 'reload' });
    if (!res.ok) throw new Error('fetch failed: ' + res.status);
    _ingExCache = await res.json();
    return _ingExCache;
  } catch (e) {
    console.error('Failed to load example ingredients', e);
    return null;
  }
}

// ---- Redundancy: what in the library an example matches, if anything ----
const _ingExNorm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const _ingExCasNorm = (s) => String(s || '').replace(/\s+/g, '').replace(/^0+/, '');
// The chemical name an example implies: its own, else its name without the grade ("… (30%)").
const _ingExChemName = (e) => e.chemicalName || String(e.name || '').replace(/\s*\(\d+(?:\.\d+)?%\)\s*$/, '');
function _ingExIndex() {
  const keys = new Map(), names = new Map(), cas = new Map(), bases = new Map();
  (db.ingredients || []).forEach(r => {
    if (!r || r._deleted) return;
    if (r.exampleKey) keys.set(r.exampleKey, r);
    [r.name, r.chemicalName, ...(Array.isArray(r.aliases) ? r.aliases : [])].forEach(n => { const k = _ingExNorm(n); if (k && !names.has(k)) names.set(k, r); });
    const c = _ingExCasNorm(r.cas); if (c && !cas.has(c)) cas.set(c, r);
    const b = _ingExBase(r.name); if (b) bases.set(b, bases.has(b) && bases.get(b) !== r ? null : r);   // null = two share it
  });
  return { keys, names, cas, bases };
}
// The library record an example would duplicate, or null.
function _ingExMatch(ex, idx) {
  if (!ex) return null;
  const i = idx || _ingExIndex();
  return i.keys.get(ex.key)
    || (ex.cas && i.cas.get(_ingExCasNorm(ex.cas)))
    || i.names.get(_ingExNorm(ex.name)) || (ex.inci && i.names.get(_ingExNorm(ex.inci)))
    // Common names (dogfood 12 Dec: "Salt (table)" went in beside "Salt (NaCl)"): an alias, or the name without its
    // bracket, against a library name without its bracket, when only one record has that.
    || (ex.aliases || []).map(a => i.names.get(_ingExNorm(a))).find(Boolean)
    || [ex.name, ...(ex.aliases || [])].map(n => i.bases && i.bases.get(_ingExBase(n))).find(Boolean)
    || null;
}
// A name without its bracketed grade or form: "Salt (NaCl)" → "salt", "Butter (unsalted)" → "butter".
function _ingExBase(s) { return _ingExNorm(String(s || '').replace(/\s*\([^)]*\)\s*/g, ' ')); }
// The example a typed food name means, from the loaded list (null when it isn't loaded yet or nothing fits):
// its name, an alias or the name without its bracket, singular or plural ("Eggs" → Whole egg, "Flour" → Wheat flour).
function flExampleForName(name, data) {
  const list = ((data || _ingExCache) || {}).ingredients || [];
  const k = _ingExNorm(name), b = _ingExBase(name);
  if (!k) return null;
  const forms = new Set([k, b, k.replace(/s$/, ''), b.replace(/s$/, ''), k + 's'].filter(Boolean));
  const hit = e => [e.name, e.inci, ...(e.aliases || [])].some(n => n && (forms.has(_ingExNorm(n)) || forms.has(_ingExBase(n))));
  return list.find(e => e.category === 'Food & nutrition' && hit(e)) || list.find(hit) || null;
}
function _ingExInLibBadge(m) {
  return `<span class="fl-ex-inlib" data-tip="${esc(flMsg('ui.ingex.inlib_tip', { p0: m.uid || '', p1: m.name || '' }, "Already in your library as {{p0}} {{p1}}").replace(/\s+/g, ' ').trim())}">${flMsg('ui.ingex.in_lib', null, "In library")}</span>`;
}

async function openIngredientExamplesPicker() {
  _ingExSel = new Set(); _ingExPreviewKey = null; _ingExCat = null; _ingExQuery = ''; _ingExHideInLib = false; _ingExDupOk = false; _ingExSuggest = null;
  showModal(flMsg('ui.ingex.modal_ingredients', null, "⊞ Example ingredients"), `<div style="padding:40px;text-align:center;color:var(--dk-muted, #64748b)">${flMsg('ui.tpl.ex_loading', null, "Loading examples…")}</div>`, () => _ingExImport(), /*wide*/ true, null, flMsg('ui.tpl.ex_import_btn', null, "⇣ Import selected"));
  const data = await _ingExLoad();
  const body = document.querySelector('.modal-body');
  if (!body) return;
  if (!data) { body.innerHTML = `<div style="padding:40px;text-align:center;color:var(--dk-red-fg, #b91c1c)">${flMsg('ui.ingex.load_error', null, "Couldn't load the examples. Check the connection and try again.")}</div>`; return; }
  _ingExRender();
}

// Search (DF-1216 P2): every word must hit somewhere in the example's name, INCI, CAS, function, aliases or a starter
// set it is in (its name, aliases and the role it plays there), so "tin catalyst" finds dibutyltin dilaurate (name +
// function) and "polyurethane", "PU" or "2K PU" find the 2K PU set's items. A word of one or two letters only hits a
// whole word: "PU" is not "all-purpose" or "purified".
function _ingExTokens(q) { return _ingExNorm(q).split(' ').filter(Boolean); }
function _ingExHits(hay, toks) {
  return toks.every(t => t.length > 2 ? hay.includes(t) : new RegExp('(^|[^a-z0-9])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])').test(hay));
}
// key → the text of the starter sets an example is in: "2K PU clear coat polyurethane urethane PU … urethane catalyst".
let _ingExSetTextCache = null;
function _ingExSetText(data) {
  const sets = (data && data.sets) || [];
  if (_ingExSetTextCache && _ingExSetTextCache.sets === sets) return _ingExSetTextCache.map;
  const map = new Map();
  sets.forEach(st => (st.items || []).forEach(it => {
    map.set(it.key, [map.get(it.key), st.name, ...(st.aliases || []), it.role].filter(Boolean).join(' | '));
  }));
  _ingExSetTextCache = { sets, map };
  return map;
}
// The starter sets the search names ("polyurethane" → 2K PU clear coat): the list shows their items; a hint above it
// offers the set in one click (Pro) or says it is Pro (Free, who can still tick the items).
function _ingExSetsForQuery(data) {
  const toks = _ingExTokens(_ingExQuery);
  if (!toks.length) return [];
  return ((data && data.sets) || []).filter(st => _ingExHits([st.name, st.group, ...(st.aliases || [])].join(' | ').toLowerCase(), toks));
}
function _ingExSetHintHtml(data) {
  const hit = _ingExSetsForQuery(data);
  if (!hit.length || _ingExCat === '__suggested__') return '';
  const pro = typeof hasFeature !== 'function' || hasFeature('ingredients.starterSets');
  const links = hit.slice(0, 3).map(st => `<a href="#" onclick="event.preventDefault();_ingExApplySet('${escJsAttr(st.key)}')">${esc(st.name)}</a>`).join(', ');
  return `<div class="ing-ex-set-hint" style="margin:-4px 0 8px;font-size:12px;color:var(--dk-muted, #64748b)">${hit.length === 1 ? flMsg('ui.ingex.starter_set_one', null, "Starter set") : flMsg('ui.ingex.starter_set_many', null, "Starter sets")}: ${links}${pro ? '' : `${_ingExProBadge}. ${hit.length === 1 ? flMsg('ui.ingex.free_tick_one', null, "On Free, tick its items below.") : flMsg('ui.ingex.free_tick_many', null, "On Free, tick their items below.")}`}</div>`;
}
function _ingExFiltered(data) {
  let list = data.ingredients || [];
  if (_ingExCat === '__suggested__') list = list.filter(e => _ingExSuggest && _ingExSuggest.picks.has(e.key));
  else if (_ingExCat) list = list.filter(e => e.category === _ingExCat);
  const toks = _ingExTokens(_ingExQuery);
  if (toks.length) {
    const sets = _ingExSetText(data);
    list = list.filter(e => _ingExHits([e.name, e.inci, e.cas, e.function, e.category, e.chemicalName, ...(e.aliases || []), sets.get(e.key) || ''].filter(Boolean).join(' | ').toLowerCase(), toks));
  }
  if (_ingExHideInLib) { const idx = _ingExIndex(); list = list.filter(e => !_ingExMatch(e, idx)); }
  // Within a category, the name hits come first (dogfood 17 Dec, F1: "water" listed 1-Methoxy-2-propanol, a
  // water-miscible solvent, above Water (deionized)): 0 = every word a whole word of the name or INCI, 1 = in the
  // name or INCI, 2 = found elsewhere (function, aliases, a starter set).
  const tier = !toks.length ? null : e => {
    const nm = [e.name, e.inci].filter(Boolean).join(' | ').toLowerCase();
    if (toks.every(t => new RegExp('(^|[^a-z0-9])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])').test(nm))) return '0';
    return toks.every(t => nm.includes(t)) ? '1' : '2';
  };
  return flExSort(list, data.categories, e => e.category, tier);
}

function _ingExRender() {
  if (typeof setTimeout === 'function') setTimeout(_ingExCountBtn, 0);
  const data = _ingExCache, body = document.querySelector('.modal-body');
  if (!data || !body) return;
  const list = _ingExFiltered(data), idx = _ingExIndex();
  const all = data.ingredients || [];
  const nIn = all.filter(e => _ingExMatch(e, idx)).length;
  const chip = (key, label) => {
    const on = (_ingExCat || null) === (key || null);
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="_ingExSetCat(${key ? `'${escJsAttr(key)}'` : 'null'})">${esc(label)}</button>`;
  };
  const chips = [
    chip(null, flMsg('ui.ingex.chip_all', { p0: all.length }, "All ({{p0}})")),
    ...(_ingExSuggest && _ingExSuggest.picks.size ? [chip('__suggested__', _ingExSuggest.set ? flMsg('ui.ingex.chip_named', { p0: _ingExSuggest.prompt, p1: _ingExSuggest.picks.size }, "{{p0}} ({{p1}})") : flMsg('ui.ingex.chip_suggested', { p0: _ingExSuggest.picks.size }, "✦ Suggested ({{p0}})"))] : []),
    ...(data.categories || []).map(c => chip(c, flMsg('ui.ingex.chip_named', { p0: c, p1: all.filter(e => e.category === c).length }, "{{p0}} ({{p1}})"))),
  ].join('');
  if (!list.some(e => e.key === _ingExPreviewKey)) _ingExPreviewKey = list[0] ? list[0].key : null;
  const preview = list.find(e => e.key === _ingExPreviewKey);
  const rows = flExListHtml(list, !_ingExCat || _ingExCat === '__suggested__', e => e.category, e => _ingExRowHtml(e, idx));
  body.innerHTML = `
    <div style="padding:6px 12px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:10px;margin-bottom:10px;font-size:12px;color:var(--dk-amber-fg, #78350f);line-height:1.5">
      <span class="fl-warn" aria-hidden="true"></span> ${flMsg('ui.ingex.typical_warn', null, "<strong>Typical values:</strong> check yours against the SDS. No hazards; after import use <strong>Lookup safety (PubChem)</strong>.")}
    </div>
    <div style="margin-bottom:10px;display:flex;flex-wrap:wrap;align-items:center;gap:12px">
      <input id="ing-ex-search" type="text" placeholder="${flMsg('ui.ingex.search_ph', null, "Search name, INCI, CAS, function or product…")}" value="${esc(_ingExQuery)}" oninput="_ingExSetQuery(this.value)" style="flex:1 1 240px;min-width:0;padding:6px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
      ${flExLibToggleHtml(nIn, _ingExHideInLib, '_ingExSetHideInLib')}
    </div>
    <div class="ing-ex-chips">${chips}</div>
    <div id="ing-ex-set-hint">${_ingExSetHintHtml(data)}</div>
    ${_ingExSuggestRowHtml()}
    <div class="ing-ex-panes">
      <div id="ing-ex-list" style="overflow-y:auto;min-height:0;border:1px solid var(--border);border-radius:10px;padding:6px;background:var(--dk-subtle, #fafbff)">
        ${rows || _ingExNoMatchHtml()}
      </div>
      <div id="ing-ex-preview" style="overflow-y:auto;min-height:0;border:1px solid var(--border);border-radius:10px;padding:14px;background:var(--dk-surface, #fff)">
        ${preview ? _ingExPreviewHtml(preview, idx) : `<div style="padding:30px;text-align:center;color:var(--dk-faint, #94a3b8);font-size:12.5px">${flMsg('ui.ingex.no_match', null, "No example matches.")}</div>`}
      </div>
    </div>
    <div id="ing-ex-foot" style="margin-top:12px;padding:8px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:10px;font-size:12px;color:var(--dk-text-3, #475569);display:flex;align-items:center;gap:10px;flex-wrap:wrap">
      ${_ingExFootHtml(idx)}
    </div>`;
}

function _ingExFootHtml(idx) {
  const n = _ingExSel.size;
  const dup = [..._ingExSel].map(k => (_ingExCache.ingredients || []).find(e => e.key === k)).filter(e => e && _ingExMatch(e, idx)).length;
  return `<strong style="color:${n ? 'var(--dk-sky-fg, #0369a1)' : 'var(--dk-faint, #94a3b8)'}">${n}</strong>
    <span>${n === 1 ? flMsg('ui.ingex.foot_sel_one', null, "ingredient selected") : flMsg('ui.ingex.foot_sel_many', null, "ingredients selected")}${dup ? flMsg('ui.ingex.foot_dup', { p0: dup }, ", {{p0}} already in your library") : ''}.</span>
    ${dup ? `<label style="display:inline-flex;align-items:center;gap:5px;margin-left:auto;font-size:11.5px;cursor:pointer"><input type="checkbox" ${_ingExDupOk ? 'checked' : ''} onchange="_ingExDupOk=this.checked;_ingExRefreshFoot()" /> ${flMsg('ui.ingex.also_second_copy', null, "Also add a second copy of those")}</label>`
      : `<span style="margin-left:auto;color:var(--dk-faint, #94a3b8);font-size:11px">${flMsg('ui.ingex.imported_ordinary', null, "Imported ingredients are ordinary records you can edit or delete.")}</span>`}`;
}
function _ingExRefreshFoot() { const f = document.getElementById('ing-ex-foot'); if (f) f.innerHTML = _ingExFootHtml(_ingExIndex()); }

function _ingExRowHtml(e, idx) {
  const m = _ingExMatch(e, idx), on = _ingExSel.has(e.key), pv = _ingExPreviewKey === e.key, k = escJsAttr(e.key);
  const why = _ingExSuggest && _ingExSuggest.picks.get(e.key);
  return `<div class="ing-ex-row${pv ? ' preview' : ''}${m ? ' fl-ex-row-inlib' : ''}" data-key="${esc(e.key)}" onclick="_ingExPreview('${k}')" style="display:flex;gap:10px;padding:8px 10px;cursor:pointer;border-radius:8px;border:1px solid ${pv ? 'var(--dk-blue-line, #bfdbfe)' : 'transparent'};background:${pv ? 'var(--dk-blue-bg, #eff6ff)' : (on ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent')};margin-bottom:3px">
    <input type="checkbox" ${on ? 'checked' : ''} onclick="event.stopPropagation();_ingExToggle('${k}')" style="margin-top:2px;width:14px;height:14px;cursor:pointer" />
    <div style="flex:1;min-width:0">
      <div style="font-size:13px;font-weight:600;color:var(--dk-text, #0f172a);line-height:1.3">${esc(e.name)}${m ? _ingExInLibBadge(m) : ''}</div>
      <div style="font-size:11.5px;color:var(--dk-muted, #64748b);margin-top:2px">${esc(e.function || '')}${e.cas ? ` · <span class="fl-val" translate="no">${flMsg('ui.ingex.cas_label', { p0: esc(e.cas) }, "CAS {{p0}}")}</span>` : ''}</div>
      ${why ? `<div style="font-size:11px;color:var(--dk-blue-fg, #1d4ed8);margin-top:2px">${_ingExSuggest.set ? '' : '✦ '}${esc(why)}</div>` : ''}
    </div>
  </div>`;
}

function _ingExAllergenText(e) {
  const a = Array.isArray(e && e.allergens) ? e.allergens : [];
  const cat = typeof PROP_ALLERGEN_CATALOG !== 'undefined' ? PROP_ALLERGEN_CATALOG : [];
  return a.map(v => (cat.find(c => c.value === v) || {}).label || v).join(', ');
}
// The label's headline lines, in its order; the import brings every value the example has.
function _ingExNutritionText(e) {
  const n = e && e.nutrition;
  if (!n || typeof n !== 'object') return '';
  const L = [['energy', 'kcal', ''], ['fat', 'g', flMsg('ui.ingex.nut_fat', null, "fat ")], ['carb', 'g', flMsg('ui.ingex.nut_carb', null, "carb ")], ['sugar', 'g', flMsg('ui.ingex.nut_sugars', null, "sugars ")], ['protein', 'g', flMsg('ui.ingex.nut_protein', null, "protein ")], ['sodium', 'mg', flMsg('ui.ingex.nut_sodium', null, "sodium ")]];
  return L.filter(([k]) => Number.isFinite(+n[k])).map(([k, u, w]) => `${w}${+n[k]} ${u}`).join(' · ');
}
// The datasheet values an example brings for the Reactive groups section: NaOH SAP 0.135 g NaOH/g, EEW 187 g/eq.
function _ingExReactiveRows(e) {
  if (!Array.isArray(e.reactiveGroups) || typeof _FL_RX_FORM_PICK === 'undefined') return [];
  return e.reactiveGroups.filter(g => g && g.basis && Number.isFinite(+g.value)).map(g => {
    const unit = (typeof _FL_RX_FORM_UNIT !== 'undefined' && _FL_RX_FORM_UNIT[g.basis]) || '';
    const grp = typeof FL_RX_GROUPS !== 'undefined' && FL_RX_GROUPS[g.group] ? FL_RX_GROUPS[g.group].label : g.group;
    return g.basis === 'f' ? [grp, flMsg('ui.ingex.per_molecule', { p0: +g.value }, "{{p0}} per molecule")] : [flMsg('ui.ingex.reactive_typical', { p0: _FL_RX_FORM_PICK[g.basis] || g.basis }, "{{p0}} (typical)"), `${+g.value}${unit && unit !== '%' ? ' ' : ''}${unit}`];
  });
}
function _ingExPreviewHtml(e, idx) {
  const m = _ingExMatch(e, idx || _ingExIndex());
  const rows = [
    [flMsg('ui.col.category', null, "Category"), e.category], [flMsg('ui.audit.field.class', null, "Class"), e.ingredientClass], [flMsg('ui.col.function', null, "Function"), e.function], ['INCI', e.inci], ['CAS', e.cas],
    [flMsg('ui.audit.field.chemical_name', null, "Chemical name"), e.chemicalName], [flMsg('ui.ingf.molecular_weight_short', null, "Molecular weight"), e.mw != null ? `${e.mw} g/mol` : ''], [flMsg('ui.col.state', null, "State"), e.state],
    [flMsg('ui.ingex.density_typical', null, "Density (typical)"), e.density != null ? `${e.density} g/mL` : ''], [flMsg('ui.ingex.active_typical', null, "Active % (typical)"), e.purity != null ? `${e.purity}%` : ''],
    [flMsg('ui.ingex.hlb_typical', null, "HLB (typical)"), e.hlb != null ? String(e.hlb) : ''], [/monomer/i.test(e.function || '') ? flMsg('ui.ingex.tg_homopolymer_typical', null, "Tg, homopolymer (typical)") : flMsg('ui.ingex.tg_typical', null, "Tg (typical)"), e.tg != null ? `${e.tg} °C` : ''],
    ..._ingExReactiveRows(e), ['SMILES', e.smiles || ''],
    // Food examples (Jun, 12 Dec): what the import brings for the label, seen before the tick.
    [flMsg('ui.audit.field.allergens', null, "Allergens"), _ingExAllergenText(e)], [flMsg('ui.ingex.nutrition_typical', null, "Nutrition per 100 g (typical)"), _ingExNutritionText(e)],
  ].filter(([, v]) => v);
  const why = _ingExSuggest && _ingExSuggest.picks.get(e.key);
  return `
    <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:6px">
      <div style="font-size:14px;font-weight:600;color:var(--dk-text, #0f172a);min-width:0">${esc(e.name)}${m ? _ingExInLibBadge(m) : ''}</div>
      <span class="badge badge-blue fl-val" style="font-size:11px;white-space:nowrap">${esc(e.category)}</span>
    </div>
    ${why ? `<div style="margin:4px 0 8px;padding:6px 9px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:8px;font-size:11.5px;color:var(--dk-blue-fg, #1e3a8a)">${_ingExSuggest.set ? flMsg('ui.ingex.in_set', { p0: esc(_ingExSuggest.prompt) }, "In {{p0}}: ") : '✦ '}${esc(why)}</div>` : ''}
    <table style="width:100%;border-collapse:collapse"><tbody>${rows.map(([k, v]) => `<tr>
      <td style="padding:4px 8px;font-size:11.5px;color:var(--dk-muted, #64748b);width:38%;vertical-align:top">${esc(k)}</td>
      <td style="padding:4px 8px;font-size:12px;color:var(--dk-text, #0f172a)${k === 'SMILES' ? ';word-break:break-all;font-family:var(--font-mono, ui-monospace, monospace);font-size:11px' : ''}"${k === 'CAS' || k === 'SMILES' ? ' class="fl-val" translate="no"' : ''}>${esc(String(v))}</td></tr>`).join('')}</tbody></table>
    ${e.notes ? `<div style="margin-top:10px;padding:8px 10px;background:var(--dk-subtle, #f8fafc);border-left:3px solid var(--dk-line, #cbd5e1);border-radius:4px;font-size:11.5px;color:var(--dk-text-3, #475569);line-height:1.5">${esc(e.notes)}</div>` : ''}
    ${m ? `<div style="margin-top:10px;font-size:11.5px;color:var(--dk-amber-fg, #92400e)">${flMsg('ui.ingex.already_in_lib_detail', { p0: esc(m.uid || ''), p1: esc(m.name || '') }, "Already in your library as <strong>{{p0}} {{p1}}</strong>; the import skips it unless you ask for a second copy.")}</div>` : ''}`;
}

// Nothing in the chosen category: say how many the search finds in All, one click away (dogfood 15 Dec: "calcium
// carbonate" under Coatings said "No example matches" while Fillers had it).
function _ingExNoMatchHtml() {
  const st = 'padding:20px;text-align:center;color:var(--dk-faint, #94a3b8)';
  if (!_ingExCat || !_ingExQuery) return `<div style="${st}">${flMsg('ui.ingex.no_match', null, "No example matches.")}</div>`;
  const was = _ingExCat; _ingExCat = null;
  let n = 0; try { n = _ingExFiltered(_ingExCache).length; } finally { _ingExCat = was; }
  if (!n) return `<div style="${st}">${flMsg('ui.ingex.no_match', null, "No example matches.")}</div>`;
  const where = was === '__suggested__' ? flMsg('ui.ingex.the_suggestions', null, "the suggestions") : was;
  return `<div style="${st}">${flMsg('ui.ingex.none_in', { p0: esc(where) }, "None in {{p0}}.")} <a href="#" onclick="event.preventDefault();_ingExSetCat(null)">${flMsg('ui.ingex.in_all_examples', { p0: n }, "{{p0}} in All examples")}</a></div>`;
}
function _ingExSetCat(c) { _ingExCat = c || null; _ingExPreviewKey = null; _ingExRender(); }
function _ingExSetQuery(q) {
  _ingExQuery = q || '';
  const list = _ingExFiltered(_ingExCache), idx = _ingExIndex();
  if (!list.some(e => e.key === _ingExPreviewKey)) _ingExPreviewKey = list[0] ? list[0].key : null;
  const l = document.getElementById('ing-ex-list'), p = document.getElementById('ing-ex-preview');
  if (l) l.innerHTML = flExListHtml(list, !_ingExCat || _ingExCat === '__suggested__', e => e.category, e => _ingExRowHtml(e, idx)) || _ingExNoMatchHtml();
  const pe = list.find(e => e.key === _ingExPreviewKey);
  if (p) p.innerHTML = pe ? _ingExPreviewHtml(pe, idx) : '';
  const h = document.getElementById('ing-ex-set-hint'); if (h) h.innerHTML = _ingExSetHintHtml(_ingExCache);
}
function _ingExSetHideInLib(on) {
  _ingExHideInLib = !!on;
  // Hidden rows must not be imported unseen: hiding un-ticks them (as on Equipment, 32w).
  if (on) { const idx = _ingExIndex(); (_ingExCache.ingredients || []).forEach(e => { if (_ingExMatch(e, idx)) _ingExSel.delete(e.key); }); }
  _ingExRender();
}
function _ingExPreview(key) {
  _ingExPreviewKey = key;
  const e = (_ingExCache.ingredients || []).find(x => x.key === key), p = document.getElementById('ing-ex-preview');
  if (p && e) { p.innerHTML = _ingExPreviewHtml(e); p.scrollTop = 0; }
  document.querySelectorAll('.ing-ex-row').forEach(r => {
    const k = r.getAttribute('data-key'), pv = k === key;
    r.style.background = pv ? 'var(--dk-blue-bg, #eff6ff)' : (_ingExSel.has(k) ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent');
    r.style.borderColor = pv ? 'var(--dk-blue-line, #bfdbfe)' : 'transparent';
  });
}
// The import button says how many it will add (dogfood 17 Dec, round 10: "Import selected" never counted), and waits for a tick.
function _ingExCountBtn() {
  const b = [...document.querySelectorAll('.modal .btn-primary')].find(x => /^⇣ Import/.test(x.textContent.trim()));
  if (!b) return;
  b.textContent = _ingExSel.size ? flMsg('ui.ingex.import_n', { p0: _ingExSel.size }, "⇣ Import {{p0}} selected") : flMsg('ui.tpl.ex_import_btn', null, "⇣ Import selected");
  b.disabled = !_ingExSel.size;
}
function _ingExToggle(key) {
  if (_ingExSel.has(key)) _ingExSel.delete(key); else _ingExSel.add(key);
  _ingExCountBtn();
  const e = (_ingExCache.ingredients || []).find(x => x.key === key), m = _ingExSel.has(key) && _ingExMatch(e);
  if (m && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-examples.message.toast.88ab1b9a57", { defaultValue: "\"{{p0}}\" is already in your library as {{p1}}. The import skips it unless you tick \"Also add a second copy\".", p0: e.name, p1: m.uid || m.name }) : (`"${e.name}" is already in your library as ${m.uid || m.name}. The import skips it unless you tick "Also add a second copy".`)));
  document.querySelectorAll('.ing-ex-row').forEach(r => {
    const k = r.getAttribute('data-key'), on = _ingExSel.has(k), cb = r.querySelector('input[type="checkbox"]');
    if (cb) cb.checked = on;
    if (k !== _ingExPreviewKey) r.style.background = on ? 'var(--dk-amber-bg, #fffbeb)' : 'transparent';
  });
  _ingExRefreshFoot();
}

// ---- Import, with the redundancy check ----
// An example's typical nutrition → custom fields the Label tab reads (energy in kcal, the minerals and cholesterol in mg,
// vitamin D in mcg, the rest in g; all per 100 g, as USDA lookup writes them).
const _ING_EX_NUT_UNIT = { energy: 'kcal', cholesterol: 'mg', sodium: 'mg', calcium: 'mg', iron: 'mg', potassium: 'mg', vit_d: 'mcg' };
function _ingExNutritionFields(e) {
  const n = e && e.nutrition;
  if (!n || typeof n !== 'object') return [];
  return Object.keys(n).filter(k => Number.isFinite(+n[k])).map(k => ({ name: k, value: +n[k], unit: (_ING_EX_NUT_UNIT[k] || 'g') + '/100g' }));
}
function _ingExImport() {
  if (!_ingExCache || !_ingExSel.size) { flRefuse(flMsg('ui.ingex.tick_one', null, "Tick at least one ingredient to import.")); return false; }
  const picks = (_ingExCache.ingredients || []).filter(e => _ingExSel.has(e.key));
  let idx = _ingExIndex();
  const made = [], skipped = [];
  picks.forEach(e => {
    const m = _ingExMatch(e, idx);
    if (m && !_ingExDupOk) { skipped.push(flMsg('ui.ingex.skipped_as', { p0: e.name, p1: m.uid || m.name }, "{{p0}} (as {{p1}})")); return; }
    const rec = createIngredient(_ingExRecord(e));
    if (rec) { made.push(rec); idx = _ingExIndex(); }   // a second pick of the same CAS in one go is caught too
  });
  _ingExImportSay(made, skipped);
  if (typeof renderIngredients === 'function' && currentView === 'ingredients') renderIngredients();
  if (!made.length) return false;   // all skipped: keep the picker open to choose again
  return true;
}
// The library record an example becomes (the picker and Paste rows both use it).
function _ingExRecord(e) {
  return {
    exampleKey: e.key, name: e.name, ingredientClass: e.ingredientClass || '', function: e.function || '',
      cas: e.cas || '', chemicalName: _ingExChemName(e),
      // INCI, then the common names ("Flour", "Baking soda"), so a pasted formula finds the record by either.
      aliases: [...new Set([e.inci, ...(e.aliases || [])].filter(Boolean))],
      ...(e.inci ? { inci: e.inci } : {}),   // its own field too, for the cosmetic ingredient list (round 10)
      state: e.state || '', density: e.density != null ? e.density : null, densityUnit: 'g/mL',
      ...(e.mw != null ? { mw: e.mw } : {}), ...(e.purity != null ? { purity: e.purity } : {}),
      // Typical HLB (in Surfactant details, its home: the form edits it there), Tg (a monomer's: its homopolymer's, for the Fox blend) and structure (Jun, 12 Dec: "fill them in").
      ...(e.hlb != null ? { surfactantDetails: { hlb: e.hlb } } : {}), ...(e.tg != null ? { tg: e.tg } : {}), ...(e.smiles ? { smiles: e.smiles } : {}),
      // Datasheet groups (js/reactive.js): epoxy resins, hardeners, isocyanates, polyols.
      ...(Array.isArray(e.reactiveGroups) && e.reactiveGroups.length ? { reactiveGroups: e.reactiveGroups.map(g => ({ ...g })) } : {}),
      // A counted part (a candle's wick): its count unit, weight per piece, and "Not mixed in".
      ...(e.stockUnit ? { stockUnit: e.stockUnit } : {}), ...(e.unitMass ? { unitMass: { ...e.unitMass } } : {}), ...(e.notMixedIn ? { notMixedIn: true } : {}),
      notes: e.notes || '', grade: '', supplier: '', catalog: '', storage: '',
      // Food examples (Jun, 12 Dec: "fix all 6"): typical nutrition per 100 g as the label's custom fields, and the
      // allergen chips, so a food formula gets its Label tab (and Free its teaser) right away.
      allergens: Array.isArray(e.allergens) ? e.allergens.slice() : [], dietaryFlags: Array.isArray(e.dietaryFlags) ? e.dietaryFlags.slice() : [], customFields: _ingExNutritionFields(e),
  };
}
// The "7 ticked, then Import selected" notice goes once the import is done (dogfood 20 Dec, round 13).
var _ingExTickToast = null;
function _ingExImportSay(made, skipped) {
  try { const x = _ingExTickToast && _ingExTickToast.querySelector && _ingExTickToast.querySelector('.toast-close'); if (x) x.click(); } catch (_) {}
  _ingExTickToast = null;
  const parts = [];
  if (made.length) parts.push(flMsg(made.length === 1 ? 'ui.ingex.imported_one' : 'ui.ingex.imported_many', { p0: made.length }, made.length === 1 ? "Imported {{p0}} ingredient. Set grade, supplier and cost to yours, and use Lookup safety (PubChem) for hazards." : "Imported {{p0}} ingredients. Set grade, supplier and cost to yours, and use Lookup safety (PubChem) for hazards.") + (made.some(m => (m.customFields || []).length) ? flMsg('ui.ingex.food_nutrition_note', null, " Food nutrition is typical: use your supplier’s values on a label.") : ''));
  if (skipped.length) parts.push(flMsg('ui.ingex.skipped_prefix', { p0: skipped.length, p1: skipped.slice(0, 5).join(', ') }, "Skipped {{p0}} already in your library: {{p1}}") + (skipped.length > 5 ? flMsg('ui.frg.and_more', { p0: skipped.length - 5 }, " and {{p0}} more") : '') + '.');
  toast(parts.join('\n\n') || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-examples.message.toast.d2e76456c7", { defaultValue: "Nothing imported." }) : ('Nothing imported.')));
}

// ---- ✦ Suggest (Pro): the assistant picks from this list for a described product ----
const _ingExProBadge = '<span class="asm-designer-pro-badge" style="font-size:10px;font-weight:700;padding:0 5px;border-radius:999px;margin-left:2px">Pro</span>';
function _ingExSetSelectHtml() {
  const sets = (_ingExCache && _ingExCache.sets) || [];
  if (!sets.length) return '';
  const pro = typeof hasFeature !== 'function' || hasFeature('ingredients.starterSets');
  const groups = [...new Set(sets.map(x => x.group))];
  const cur = _ingExSuggest && _ingExSuggest.set;
  return `<select id="ing-ex-set" onchange="_ingExApplySet(this.value)" data-tip="${flMsg('ui.ingex.set_select_tip', null, "Tick the usual ingredients for a product type")}${pro ? '' : ' (Pro)'}" style="flex:none;max-width:220px;height:28px;padding:0 24px 0 9px;border:1px solid var(--border);border-radius:10px;font-size:12.5px">
      <option value="">${flMsg('ui.ingex.starter_set_one', null, "Starter set")}${pro ? '' : ' · Pro'}…</option>
      ${groups.map(g => `<optgroup label="${esc(g)}">${sets.filter(x => x.group === g).map(x => `<option value="${esc(x.key)}"${cur === x.key ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>`).join('')}
    </select>`;
}
// On Free, a starter set or ✦ Suggest says it is Pro INSIDE the picker. The Pro dialog replaced the picker, and its
// Got it left an empty Ingredients page (dogfooding 14 Dec, DF-1214 #1): the ticks and the search were gone too.
function _ingExProNoteShow(featureKey) {
  const row = document.querySelector('.ing-ex-suggest');
  if (!row) { if (typeof proUpsell === 'function') proUpsell(featureKey); return; }
  let el = document.getElementById('ing-ex-pro-note');
  if (!el) { el = document.createElement('div'); el.id = 'ing-ex-pro-note'; row.insertAdjacentElement('afterend', el); }
  const what = featureKey === 'ai.analysis' ? flMsg('ui.ingex.pro_suggest', null, "✦ Suggest is part of TTLab Pro.") : flMsg('ui.ingex.pro_sets', null, "Starter sets are part of TTLab Pro: pick a product type and its usual ingredients are ticked.");
  el.style.cssText = 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:-4px 0 10px;padding:7px 11px;border-radius:10px;font-size:12.5px;background:var(--dk-indigo-bg, #eef2ff);color:var(--dk-indigo-fg, #3730a3)';
  el.innerHTML = `<span style="flex:1 1 260px">${what} ${flMsg('ui.ingex.pro_note_rest', null, "On Free, tick the ones you want below.")}</span>
    <button type="button" class="btn btn-pro btn-sm" onclick="if(typeof openProUpgrade==='function')openProUpgrade('gate:${featureKey}')">${flMsg('ui.feat.upgrade_pro', null, "✦ Upgrade to Pro")}</button>`;
}
// A starter set ticks its ingredients the way ✦ Suggest does (Pro, no key): the roles show in the list and preview.
function _ingExApplySet(key) {
  if (!key) return;
  if (typeof hasFeature === 'function' && !hasFeature('ingredients.starterSets')) {
    const sel = document.getElementById('ing-ex-set'); if (sel) sel.value = '';
    _ingExProNoteShow('ingredients.starterSets');
    return;
  }
  const set = ((_ingExCache && _ingExCache.sets) || []).find(x => x.key === key);
  if (!set) return;
  const known = new Map((_ingExCache.ingredients || []).map(e => [e.key, e]));
  const picks = new Map();
  (set.items || []).forEach(it => { if (known.has(it.key)) picks.set(it.key, it.role || ''); });
  _ingExSuggest = { prompt: set.name, picks, set: set.key };
  const idx = _ingExIndex();
  let have = 0;
  picks.forEach((_, k) => { if (_ingExMatch(known.get(k), idx)) have++; else _ingExSel.add(k); });
  _ingExCat = '__suggested__'; _ingExPreviewKey = null;
  _ingExRender();
  _ingExTickToast = toast(flMsg('ui.ingex.set_ticked', { p0: set.name, p1: picks.size - have }, "{{p0}}: {{p1}} ticked") + (have ? flMsg('ui.ingex.set_ticked_dup', { p0: have }, ", {{p0}} already in your library") : '') + flMsg('ui.ingex.set_untick', null, ". Untick any you don't want, then Import selected."));
}
function _ingExSuggestRowHtml() {
  const pro = typeof hasFeature !== 'function' || hasFeature('ai.analysis');
  return `<div class="ing-ex-suggest" style="display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap">
    ${_ingExSetSelectHtml()}
    ${pro ? `<input id="ing-ex-suggest-q" type="text" placeholder="${flMsg('ui.ingex.suggest_ph', null, "Or describe the product for ✦ Suggest, e.g. a sulfate-free shampoo")}" value="${esc(_ingExSuggest && !_ingExSuggest.set ? _ingExSuggest.prompt : '')}"
      onkeydown="if(event.key==='Enter'){event.preventDefault();ingExSuggest();}" style="flex:1 1 300px;min-width:0;padding:6px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px" />` : ''}
    <button type="button" class="btn btn-secondary btn-sm" id="ing-ex-suggest-btn" onclick="ingExSuggest()" data-tip="${flMsg('ui.ingex.suggest_tip', null, "The AI assistant picks the usual ingredients for it from this list and ticks the ones you don't have yet")}">${flMsg('ui.ingex.suggest_btn', null, "✦ Suggest")}${pro ? '' : ' ' + _ingExProBadge}</button>
  </div>`;
}
async function ingExSuggest() {
  if (typeof hasFeature === 'function' && !hasFeature('ai.analysis')) { _ingExProNoteShow('ai.analysis'); return; }
  const q = (document.getElementById('ing-ex-suggest-q')?.value || '').trim();
  if (!q) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-examples.message.toast.6c9efccd0e", { defaultValue: "Describe the product first, e.g. \"a sulfate-free shampoo\"." }) : ('Describe the product first, e.g. "a sulfate-free shampoo".'))); return; }
  const key = typeof getGeminiKey === 'function' ? getGeminiKey() : '';
  if (!key) { if (typeof promptGeminiKey === 'function') promptGeminiKey(); else toast(flMsg('ui.find.set_ai_key', null, "Set an AI key first. Open the AI assistant and click the settings icon.")); return; }
  const btn = document.getElementById('ing-ex-suggest-btn');
  if (btn) { btn.disabled = true; btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-examples.text.assigned.fdad47cff5", { defaultValue: "✦ Suggesting…" }) : ('✦ Suggesting…')); }
  try {
    const list = (_ingExCache.ingredients || []).map(e => `${e.key} | ${e.name} | ${e.function || ''} | ${e.category}`).join('\n');
    const sys = `You help a formulator start an ingredient library. From the LIST below ONLY (never invent an ingredient), pick the ingredients a typical formula for the user's product would use: usually 6 to 15, the core of a working starting formula, not every option. Answer with JSON only, no prose and no code fence: [{"key":"<key from the list>","why":"<its role in this product, at most 8 words>"}].\n\nLIST (key | name | function | group):\n${list}`;
    const ans = await callAiAPI(key, sys, [{ role: 'user', content: q }], null, null);
    const m = String(ans || '').match(/\[[\s\S]*\]/);
    let arr = []; try { arr = m ? JSON.parse(m[0]) : []; } catch (_) { arr = []; }
    const known = new Set((_ingExCache.ingredients || []).map(e => e.key));
    const picks = new Map();
    (Array.isArray(arr) ? arr : []).forEach(x => { if (x && known.has(x.key) && !picks.has(x.key)) picks.set(x.key, String(x.why || '').slice(0, 80)); });
    if (!picks.size) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-examples.message.toast.3dbdaa7fdd", { defaultValue: "No suggestion came back for that. Try describing the product another way." }) : ('No suggestion came back for that. Try describing the product another way.'))); return; }
    _ingExSuggest = { prompt: q, picks, set: null };
    const idx = _ingExIndex();
    let have = 0;
    picks.forEach((_, k) => { const e = (_ingExCache.ingredients || []).find(x => x.key === k); if (_ingExMatch(e, idx)) have++; else _ingExSel.add(k); });
    _ingExCat = '__suggested__'; _ingExPreviewKey = null;
    _ingExRender();
    _ingExTickToast = toast(flMsg('ui.ingex.suggest_result', { p0: picks.size, p1: q, p2: picks.size - have }, "✦ {{p0}} suggested for \"{{p1}}\": {{p2}} ticked") + (have ? flMsg('ui.ingex.set_ticked_dup', { p0: have }, ", {{p0}} already in your library") : '') + flMsg('ui.ingex.set_untick', null, ". Untick any you don't want, then Import selected."));
  } catch (e) {
    toast(flMsg('ui.ingex.suggest_failed_prefix', null, "✦ Suggest didn’t work: ") + (e && e.message ? e.message : String(e)));
  } finally {
    const b = document.getElementById('ing-ex-suggest-btn');
    if (b) { b.disabled = false; b.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-examples.html.template.57c2f996b2", { defaultValue: "✦ Suggest" }) : ('✦ Suggest')); }
  }
}

// ---- New Ingredient: the examples as you type the name (Jun, 22 Oct: "yes, build both") ----
// Typing two or more letters into a NEW ingredient's name lists matching examples (name, INCI, chemical name or
// CAS) under the field. Picking one fills the form (chemical name, CAS, INCI as an alias, class, state, function,
// density, MW, active %, notes when empty) and remembers which example it came from, so the library knows it
// later. An example already in the library shows where it is, with Open, instead of filling a duplicate.
let _ingExPrefillKey = null;
function ingExNameReset() { _ingExPrefillKey = null; const b = document.getElementById('f-name-ex'); if (b) b.remove(); }
async function ingExNameSuggest(inp) {
  if (!inp || (typeof _currentEditIngId !== 'undefined' && _currentEditIngId)) return;   // new ingredients only
  const q = _ingExNorm(inp.value);
  let box = document.getElementById('f-name-ex');
  if (q.length < 2) { if (box) box.remove(); return; }
  const data = await _ingExLoad();
  if (!data || _ingExNorm(inp.value) !== q) return;   // typed on meanwhile: the newer call answers
  const casQ = _ingExCasNorm(q);
  const hits = (data.ingredients || []).filter(e =>
    [e.name, e.inci, e.chemicalName].some(n => _ingExNorm(n).includes(q)) || (casQ.length >= 3 && _ingExCasNorm(e.cas).startsWith(casQ)))
    .sort((a, b) => (_ingExNorm(a.name).startsWith(q) ? 0 : 1) - (_ingExNorm(b.name).startsWith(q) ? 0 : 1) || a.name.localeCompare(b.name))
    .slice(0, 6);
  if (!hits.length || (hits.length === 1 && _ingExNorm(hits[0].name) === q && _ingExPrefillKey === hits[0].key)) { if (box) box.remove(); return; }
  if (!box) {
    box = document.createElement('div');
    box.id = 'f-name-ex'; box.className = 'ing-ex-namebox'; box.setAttribute('role', 'listbox');
    inp.insertAdjacentElement('afterend', box);
  }
  const idx = _ingExIndex();
  box.innerHTML = `<div class="ing-ex-namehead">${flMsg('ui.ingex.name_head', null, "Example ingredients")}</div>` + hits.map(e => {
    const m = _ingExMatch(e, idx);
    return m
      ? `<div class="ing-ex-nameopt is-inlib"><span><strong>${esc(e.name)}</strong> <span class="ing-ex-namemeta">${flMsg('ui.ingex.inlib_as', { p0: esc(m.uid || ''), p1: esc(m.name || '') }, "already in your library as {{p0}} {{p1}}")}</span></span>
          <a onmousedown="event.preventDefault();closeModal();navigate('ingredient-detail','${escJsAttr(m.id)}')">${flMsg('ui.cli.act_open', null, "Open")}</a></div>`
      : `<div class="ing-ex-nameopt" role="option" onmousedown="event.preventDefault();ingExNameFill('${escJsAttr(e.key)}')"><span><strong>${esc(e.name)}</strong> <span class="ing-ex-namemeta">${esc(e.function || '')}${e.cas ? ' · ' + flMsg('ui.ingex.cas_label', { p0: esc(e.cas) }, "CAS {{p0}}") : ''}</span></span></div>`;
  }).join('');
}
function _ingExSetVal(id, v, force) {
  const el = document.getElementById(id);
  if (!el || v == null || v === '') return;
  if (!force && el.value) return;
  el.value = v;
}
function ingExNameFill(key) {
  const e = ((_ingExCache && _ingExCache.ingredients) || []).find(x => x.key === key);
  if (!e) return;
  _ingExPrefillKey = e.key;
  _ingExSetVal('f-name', e.name, true);
  const nm = document.getElementById('f-name'); if (nm) nm.dataset.prev = e.name;
  const chem = document.getElementById('f-chemname'); if (chem) { chem.value = _ingExChemName(e); chem.dataset.touched = '1'; }
  _ingExSetVal('f-cas', e.cas, true);
  _ingExSetVal('f-inci', e.inci, true);
  if (e.inci) {
    const al = document.getElementById('f-aliases');
    if (al && !al.value.split(/[,;]/).some(x => _ingExNorm(x) === _ingExNorm(e.inci))) al.value = al.value.trim() ? `${al.value.trim()}, ${e.inci}` : e.inci;
  }
  const cls = document.getElementById('f-ingclass');
  if (cls && e.ingredientClass && [...cls.options].some(o => o.value === e.ingredientClass)) {
    cls.value = e.ingredientClass; cls.dataset.userSet = '1';
    if (typeof _onIngClassChange === 'function') _onIngClassChange(e.ingredientClass);
  }
  const st = document.getElementById('f-state');
  if (st && e.state && [...st.options].some(o => o.value === e.state)) { st.value = e.state; if (typeof toggleOtherInput === 'function') toggleOtherInput('f-state'); }
  if (e.function) { const fi = document.getElementById('f-function-custom'); if (fi && typeof _ingAddCustomChip === 'function') { fi.value = e.function; _ingAddCustomChip('f-function', 'function'); } }
  if (e.density != null) { _ingExSetVal('f-density', String(e.density), true); _ingExSetVal('f-density-unit', 'g/mL', true); }
  if (e.mw != null) _ingExSetVal('f-mw', String(e.mw), true);
  if (e.purity != null) _ingExSetVal('f-purity', String(e.purity), true);
  _ingExSetVal('f-notes', e.notes, false);
  const box = document.getElementById('f-name-ex'); if (box) box.remove();
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-examples.message.toast.deb8c6e1d8", { defaultValue: "Filled from the example \"{{p0}}\". Typical values: check them against your SDS. Lookup safety (PubChem) after saving adds hazards.", p0: e.name }) : (`Filled from the example "${e.name}". Typical values: check them against your SDS. Lookup safety (PubChem) after saving adds hazards.`)));
}
// The key to save as exampleKey, or nothing (js/views/ingredients-form.js reads it on create).
function ingExPrefillKey() { return _ingExPrefillKey || ''; }

// ============================================================
// Example formulas (Jun, 17 Dec: "Free"): a starting-point formula per starter set, with typical amounts
// (data/formula-examples.json). Import adds the ingredients the library lacks (from Example ingredients, as the
// ingredient picker does) and one Draft formula; water or the balance row is q.s. Typical starting points, not
// tested formulas, and no OTC drugs (hand sanitizer, tablets are left out of the data).
// ============================================================
let _fexCache = null, _fexPick = null;
async function _fexLoad() {
  if (_fexCache) return _fexCache;
  try {
    const res = await fetch('data/formula-examples.json', { cache: 'reload' });
    if (!res.ok) throw new Error('fetch failed: ' + res.status);
    _fexCache = await res.json();
  } catch (e) { console.error('Failed to load example formulas', e); return null; }
  return _fexCache;
}
async function openFormulaExamplesPicker() {
  _fexPick = null;
  showModal(flMsg('ui.ingex.formula_modal', null, "⊞ Example formulas"), `<div style="padding:40px;text-align:center;color:var(--dk-muted, #64748b)">${flMsg('ui.tpl.ex_loading', null, "Loading examples…")}</div>`, () => _fexImport(), /*wide*/ true, null, flMsg('ui.ingex.import_formula_btn', null, "⇣ Import formula"));
  const [fx, ex] = await Promise.all([_fexLoad(), _ingExLoad()]);
  const body = document.querySelector('.modal-body');
  if (!body) return;
  if (!fx || !ex) { body.innerHTML = `<div style="padding:40px;text-align:center;color:var(--dk-red-fg, #b91c1c)">${flMsg('ui.ingex.load_error', null, "Couldn't load the examples. Check the connection and try again.")}</div>`; return; }
  _fexPick = _fexFirstPick(fx.formulas);
  _fexRender();
  document.querySelector('#fex-list .fex-row[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
}
// Opens on the one the library is ready for (dogfood 20 Dec: the candle set was just imported, and it opened on
// Shampoo): the example with the most of its ingredients there, from two thirds up and not made yet; else the first.
function _fexFirstPick(list) {
  const idx = _ingExIndex(), made = new Set((db.formulations || []).map(f => f && f.exampleKey).filter(Boolean));
  let best = null, top = 0.66;
  (list || []).forEach(f => {
    if (made.has(f.key)) return;
    const share = f.rows.filter(r => { const e = _fexExample(r.key); return e && _ingExMatch(e, idx); }).length / f.rows.length;
    if (share > top) { best = f.key; top = share; }
  });
  return best || ((list || [])[0] || {}).key || null;
}
function _fexExample(k) { return ((_ingExCache && _ingExCache.ingredients) || []).find(e => e.key === k) || null; }
function _fexRender() {
  const body = document.querySelector('.modal-body');
  if (!body || !_fexCache) return;
  const list = _fexCache.formulas || [];
  const groups = [...new Set(list.map(f => f.group))];
  const left = groups.map(g => `<div class="fex-group">${esc(g)}</div>` + list.filter(f => f.group === g).map(f =>
    `<button type="button" class="fex-row" data-key="${esc(f.key)}" aria-current="${f.key === _fexPick}" onclick="_fexSelect('${escJsAttr(f.key)}')">${esc(f.name)}</button>`).join('')).join('');
  body.innerHTML = `<div class="fex-wrap"><div class="fex-list" id="fex-list">${left}</div><div class="fex-detail" id="fex-detail">${_fexDetailHtml()}</div></div>`;
}
function _fexDetailHtml() {
  const f = (_fexCache && (_fexCache.formulas || []).find(x => x.key === _fexPick));
  if (!f) return '';
  const idx = _ingExIndex();
  const rows = f.rows.map(r => {
    const e = _fexExample(r.key), have = e && _ingExMatch(e, idx);
    return `<tr><td>${esc(e ? e.name : r.key)}${have ? '' : '<span class="fex-new">' + flMsg('ui.test.word_new', null, "new") + '</span>'}</td>
      <td class="num fl-val">${r.count ? `${r.count} ${esc(r.unit)}` : `${r.balance ? '<span class="fex-qs">q.s.</span>' : ''}${(+r.pct).toFixed(2)}%`}</td>
      <td class="role">${esc(r.role || '')}</td></tr>`;
  }).join('');
  const adds = f.rows.filter(r => { const e = _fexExample(r.key); return e && !_ingExMatch(e, idx); }).length;
  const reused = f.rows.length - adds, steps = (f.steps || []);
  return `<h3 class="fex-title">${esc(f.name)}</h3>
    <div class="fex-note">${esc(f.note || '')}</div>
    <table class="fex-table"><thead><tr><th>${flMsg('ui.col.ingredient', null, "Ingredient")}</th><th class="num">% w/w</th><th>${flMsg('ui.col.role', null, "Role")}</th></tr></thead><tbody>${rows}</tbody></table>
    ${steps.length ? `<div class="fex-sec">${flMsg('ui.ingex.procedure', null, "Procedure")}</div><ol class="fex-steps">${steps.map(t => `<li>${esc(t)}</li>`).join('')}</ol>` : ''}
    <div class="fex-foot">${adds ? flMsg(adds === 1 ? 'ui.ingex.adds_one' : 'ui.ingex.adds_many', { p0: adds }, adds === 1 ? "Adds {{p0}} ingredient to your library" : "Adds {{p0}} ingredients to your library") : flMsg('ui.ingex.adds_none', null, "Adds no ingredients")}${reused ? flMsg('ui.ingex.reuses', { p0: reused }, ", reuses {{p0}} you already have") : ''}${steps.length === 1 ? flMsg('ui.ingex.then_draft_one', { p0: steps.length }, ", then a Draft formula with {{p0}} procedure step.") : flMsg('ui.ingex.then_draft_many', { p0: steps.length }, ", then a Draft formula with {{p0}} procedure steps.")} ${flMsg('ui.ingex.typical_start', null, "A typical starting point, not a tested formula.")}</div>`;
}
// Picking repaints only the detail pane and the row highlight: a full _fexRender rebuilt the left list, so it jumped
// back to the top and lost the scroll (Jun, 17 Dec: "select a category refocuses the left table").
function _fexSelect(key) {
  _fexPick = key;
  const d = document.getElementById('fex-detail');
  if (!d) { _fexRender(); return; }
  d.innerHTML = _fexDetailHtml();
  document.querySelectorAll('#fex-list .fex-row').forEach(b => b.setAttribute('aria-current', String(b.getAttribute('data-key') === key)));
}
// A name no formula in the library holds yet, so a second import never collides with the user's own work
// (Jun, 17 Dec: "try to avoid conflict with existing library items"). The ingredients already reuse what's there,
// through _ingExMatch (example key, CAS, name, INCI, alias, or the name without its bracket).
function _fexFreeName(name) {
  const taken = new Set((db.formulations || []).map(f => String(f && f.name || '').trim().toLowerCase()));
  if (!taken.has(String(name).trim().toLowerCase())) return name;
  for (let i = 2; i < 200; i++) { const t = `${name} (${i})`; if (!taken.has(t.toLowerCase())) return t; }
  return `${name} (${Date.now()})`;
}
function _fexImport() {
  if (typeof flWriteRefused === 'function' && flWriteRefused('_fexImport()')) return false;
  const f = _fexCache && (_fexCache.formulas || []).find(x => x.key === _fexPick);
  if (!f) { flRefuse(flMsg('ui.ingex.pick_formula', null, "Pick an example formula.")); return false; }
  let idx = _ingExIndex();
  const ids = [], made = [];
  f.rows.forEach(r => {
    const e = _fexExample(r.key);
    if (!e) return;
    let ing = _ingExMatch(e, idx);
    if (!ing) { ing = createIngredient(_ingExRecord(e)); if (ing) { made.push(ing); idx = _ingExIndex(); } }
    if (ing) ids.push({ r, ing });
  });
  if (!ids.length) { flRefuse(flMsg('ui.ingex.cant_add', null, "Couldn't add this example's ingredients.")); return false; }
  const all = ids.map(x => x.ing.id);
  const composition = ids.map(({ r, ing }) => ({ ingredientId: ing.id, ...(r.count ? { amount: r.count, unit: r.unit } : { amount: +r.pct, unit: 'wt%' }),
    role: r.balance ? (typeof QS_ROLE !== 'undefined' ? QS_ROLE : flMsg('ui.ingex.balance_qs', null, "Balance (q.s.)")) : ((typeof _fmRoleFromIngredient === 'function' && _fmRoleFromIngredient(ing.id, all, r.role)) || '') }));
  // The example says which label it gets, so a wall paint never offers an INCI list on a guess.
  const rec = createFormulation({ name: _fexFreeName(f.name), status: 'Draft', type: f.type || '', labelKind: f.labelKind || 'auto',
    description: `${f.note || ''} ${flMsg('ui.ingex.formula_desc', null, "A typical starting point from Example formulas, not a tested formula.")}`.trim(),
    composition, steps: (f.steps || []).map(t => ({ description: t })), exampleKey: f.key });
  if (!rec) return false;
  if (typeof toast === 'function') toast(flMsg('ui.ingex.formula_added', { p0: rec.uid, p1: f.name }, "{{p0}} {{p1}} added") + (made.length ? flMsg(made.length === 1 ? 'ui.ingex.with_new_one' : 'ui.ingex.with_new_many', { p0: made.length }, made.length === 1 ? ", with {{p0}} new ingredient" : ", with {{p0}} new ingredients") : '') + '.');
  setTimeout(() => navigate('formulation-detail', rec.id), 0);
  return true;
}
