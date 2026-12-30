/* Part of the formlab Ingredient UI ported into BioManager's fl module.
 * Copyright (c) 2026 FormVix Software Solutions LLC (proprietary).
 * Derived from formlab/js/views/ingredients.js and ingredients-form.js:
 * the class list, filter chips, card/detail/table/group renderers and the
 * class-specific property panels. Storage, Supabase and localStorage
 * preferences are gone; callers hand in a plain list of records.
 */
(function () {
  'use strict';

  const esc = (v) => globalThis.BioHtml.escape(v);
  const tr = (s) => (typeof globalThis.t === 'function' ? globalThis.t(s) : s);
  const theme = (key) => globalThis._ING_CLASS_THEME[key] || globalThis._ING_CLASS_THEME.extract;

  const ING_CLASS_VALUES = [
    'small-molecule', 'surfactant', 'polymer', 'extract',
    'fragrance', 'pigment', 'sequence', 'mixture', 'packaging',
  ];

  // Ported from formlab/js/views/ingredients-form.js:_ING_CLASS_RELEVANT_ROWS.
  // '' (auto-detect) shows the shared structure panel only.
  const ING_CLASS_RELEVANT_ROWS = {
    '': ['smiles'],
    'small-molecule': ['smiles'],
    'surfactant': ['smiles', 'surfactant'],
    'polymer': ['smiles', 'polymer'],
    'pigment': ['smiles', 'pigment'],
    'fragrance': ['smiles', 'fragrance'],
    'extract': ['taxon', 'extract'],
    'sequence': ['sequence', 'seqDetails', 'taxon'],
    'mixture': ['smiles', 'mixture'],
    'packaging': ['packaging'],
  };

  function groupKey(ing, field) {
    const v = ing[field];
    return v == null || v === '' ? tr('Unassigned') : String(v);
  }

  function row(label, val) {
    if (val == null || val === '') return '';
    return `<div class="flex gap-2 text-[12px]"><span class="text-muted">${esc(tr(label))}</span><span>${esc(val)}</span></div>`;
  }

  function chipRow(label, items, themeKey) {
    if (!items || !items.length) return '';
    const c = theme(themeKey);
    const chips = items.map((v) => `<span class="rounded px-1.5 py-0.5 text-[11px] border" style="background:${c.bg};border-color:${c.border};color:${c.accent}">${esc(v)}</span>`).join(' ');
    return `<div class="flex flex-wrap items-center gap-1.5 mt-2"><span class="text-[12px] text-muted">${esc(tr(label))}</span>${chips}</div>`;
  }

  function detailCard(themeKey, title, innerHtml) {
    const c = theme(themeKey);
    return `<div class="rounded-lg p-3 border" style="background:${c.bg};border-color:${c.border}">
      <div class="text-[13px] font-semibold mb-2" style="color:${c.accent}">${esc(tr(title))}</div>
      ${innerHtml}
    </div>`;
  }

  function card(ing) {
    const c = theme(ing.ing_class);
    const body = [
      row('CAS', ing.cas),
      row('Grade', ing.grade),
      row('Function', ing.function),
      row('Supplier', ing.supplier),
    ].join('');
    const panels = classPanelHtml(ing.ing_class, ing);
    return `<article class="rounded-lg p-3 border bg-surface" style="border-color:${c.border}">
      <div class="text-[15px] font-semibold mb-2" style="color:${c.accent}">${esc(ing.name)}</div>
      ${body}
      ${chipRow('Hazards', pictogramsOf(ing), ing.ing_class)}
      ${panels ? `<div class="mt-2 space-y-2">${panels}</div>` : ''}
    </article>`;
  }

  function table(list) {
    const rows = list.map((ing) => {
      const c = theme(ing.ing_class);
      return `<tr class="border-t border-sand-200">
        <td class="py-1.5 font-medium" style="color:${c.accent}">${esc(ing.name)}</td>
        <td class="py-1.5">${esc(tr(ing.ing_class))}</td>
        <td class="py-1.5">${esc(ing.cas)}</td>
        <td class="py-1.5">${esc(ing.grade)}</td>
        <td class="py-1.5">${esc(ing.function)}</td>
      </tr>`;
    }).join('');
    return `<table class="w-full text-[13px]">
      <thead><tr class="text-left text-muted text-[12px]">
        <th class="py-1.5">${esc(tr('Name'))}</th><th class="py-1.5">${esc(tr('Class'))}</th>
        <th class="py-1.5">${esc(tr('CAS'))}</th><th class="py-1.5">${esc(tr('Grade'))}</th>
        <th class="py-1.5">${esc(tr('Function'))}</th>
      </tr></thead><tbody>${rows}</tbody></table>`;
  }

  function grouped(list, groupField) {
    const groups = new Map();
    for (const ing of list) {
      const key = groupKey(ing, groupField);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(ing);
    }
    return [...groups].map(([key, items]) => `<section class="mb-4">
      <h3 class="text-[15px] font-semibold mb-2">${esc(tr(key))} <span class="text-muted text-[12px]">(${items.length})</span></h3>
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">${items.map(card).join('')}</div>
    </section>`).join('');
  }

  function renderIngredients(list, options = {}) {
    const view = options.view || 'cards';
    if (view === 'table') return table(list);
    if (view === 'group') return grouped(list, options.groupField || 'ing_class');
    return `<div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">${list.map(card).join('')}</div>`;
  }

  // Panel definitions keyed by the data-class-row names above. Each `fields`
  // returns [label, value] pairs; empty values are dropped by row().
  const PANEL_DEFS = {
    smiles: { theme: 'small-molecule', title: 'Molecular structure',
      fields: (e) => [['SMILES', e.smiles]] },
    taxon: { theme: 'extract', title: 'Taxon',
      fields: (e) => [['Scientific name', e.scientific_name], ['NCBI ID', e.ncbi_id]] },
    extract: { theme: 'extract', title: 'Botanical extract',
      fields: (e, ing) => [
        ['Botanical name', e.botanical_name], ['Source type', e.source_type],
        ['Plant part', e.plant_part], ['Extraction method', e.extraction_method],
        ['Extract ratio', e.extract_ratio], ['Active marker', e.active_marker],
        ['Origin', e.origin], ['Certifications', (e.certifications || []).join(', ')],
        ['Allergens', (ing.allergens || []).join(', ')],
      ] },
    surfactant: { theme: 'surfactant', title: 'Surfactant details',
      fields: (e) => [['HLB', e.hlb], ['Charge', e.charge], ['CMC', e.cmc], ['Cloud point', e.cloud_point]] },
    polymer: { theme: 'polymer', title: 'Polymer details',
      fields: (e) => [
        ['Mn', e.mn], ['Mw', e.mw], ['PDI', e.pdi], ['Backbone', e.backbone],
        ['End-group', e.end_group], ['Monomer ratio', e.monomer_ratio],
        ['Repeat-unit SMILES', e.repeat_smiles],
      ] },
    pigment: { theme: 'pigment', title: 'Pigment details',
      fields: (e) => [
        ['Color Index', e.color_index], ['Hex Color', e.hex || e.hex_color],
        ['Particle size', e.particle_size], ['Oil absorption', e.oil_absorption],
        ['Lightfastness', e.lightfastness],
      ] },
    fragrance: { theme: 'fragrance', title: 'Fragrance details',
      fields: (e) => [['Olfactive family', e.olfactive_family], ['Note position', e.note_position]] },
    sequence: { theme: 'sequence', title: 'Sequence',
      fields: (e, ing) => [['Sequence', e.raw || ing.sequence?.raw]] },
    seqDetails: { theme: 'sequence', title: 'Peptide / Oligo details',
      fields: (e) => [
        ['HPLC purity (%)', e.purity], ['Salt form', e.salt_form], ['pI', e.pI],
        ['Lot assay (%)', e.lot_assay], ['Endotoxin', e.endotoxin],
      ] },
    mixture: { theme: 'mixture', title: 'Composition',
      fields: (e) => (e.components || []).flatMap((c) => [
        ['Component', c.cas ? `${c.name} (${c.cas})` : c.name],
        ['%', c.pct],
      ]) },
    packaging: { theme: 'packaging', title: 'Packaging details',
      fields: (e) => [
        ['Kind', e.kind], ['Material', e.material],
        ['Capacity', e.capacity && `${e.capacity.value ?? ''} ${e.capacity.unit || ''}`.trim()],
        ['Color', e.color], ['Size / neck finish', e.size],
      ] },
  };

  function classPanelHtml(ingClass, ing = {}) {
    const e = ing.extra || {};
    return (ING_CLASS_RELEVANT_ROWS[ingClass] || ING_CLASS_RELEVANT_ROWS['']).map((key) => {
      const def = PANEL_DEFS[key];
      const body = def.fields(e, ing).map(([label, val]) => row(label, val)).join('');
      return body ? detailCard(def.theme, def.title, body) : '';
    }).join('');
  }

  const pictogramsOf = (ing) => ing.pictograms || ing.safety?.pictograms || [];
  const allergensOf = (ing) => ing.allergens || ing.fragrance_allergens || [];
  const hasSequence = (ing) => !!(ing.sequence?.raw || ing.extra?.sequence);
  const hasTaxon = (ing) => !!(ing.taxon?.scientificName || ing.taxon?.ncbiId
    || ing.extra?.scientific_name || ing.extra?.botanical_name);

  const emptyFilters = () => ({
    grade: [], state: [], function: [], class: [], supplier: [], pictograms: [],
    frAllergen: [], used: 'all', hasSequence: 'all', hasTaxon: 'all',
  });

  function distinctValues(list, field) {
    const out = new Set();
    for (const ing of list) {
      const raw = field === 'function' ? String(ing.function || '').split('|') : [ing[field]];
      for (const v of raw) if (v != null && String(v).trim() !== '') out.add(String(v).trim());
    }
    return [...out].sort((a, b) => a.localeCompare(b));
  }

  // Ported from formlab/js/views/ingredients.js:filterIngredients: OR inside
  // a chip group, AND across groups; function is pipe-separated multi-value.
  function applyFilters(list, filters = emptyFilters()) {
    const match = (field, values) =>
      !filters[field].length || values.some((v) => filters[field].includes(v));
    let out = list.filter((ing) =>
      match('grade', [ing.grade]) &&
      match('state', [ing.state]) &&
      match('function', String(ing.function || '').split('|').map((s) => s.trim()).filter(Boolean)) &&
      match('class', [ing.ing_class]) &&
      match('supplier', [ing.supplier]) &&
      match('pictograms', pictogramsOf(ing)) &&
      match('frAllergen', allergensOf(ing)));
    if (filters.hasSequence !== 'all') {
      out = out.filter((ing) => hasSequence(ing) === (filters.hasSequence === 'yes'));
    }
    if (filters.hasTaxon !== 'all') {
      out = out.filter((ing) => hasTaxon(ing) === (filters.hasTaxon === 'yes'));
    }
    if (filters.used !== 'all') {
      out = out.filter((ing) => !!ing.used_in_formulas === (filters.used === 'used'));
    }
    return out;
  }

  function filterChipsHtml(list, filters = emptyFilters()) {
    const chip = (label, field, value, active) =>
      `<button type="button" class="rounded border px-2 py-0.5 text-[12px] ${active ? 'border-brand-300 bg-brand-50 font-semibold text-brand-700' : 'border-sand-200 bg-surface text-muted'}" data-on-click="flFilter" data-field="${esc(field)}" data-val="${esc(value)}" aria-pressed="${active}">${esc(tr(label))}</button>`;
    const group = (label, chips) => chips
      ? `<div class="flex flex-wrap items-center gap-1.5"><span class="text-[12px] text-muted">${esc(tr(label))}</span>${chips}</div>`
      : '';
    const sel = (field, values) => values.map((v) => chip(v, field, v, filters[field].includes(v))).join('');
    const tri = (field, opts) => opts.map(([v, label]) =>
      chip(label, field, v, filters[field] === v)).join('');
    const chosenAllergens = [...new Set([...list.flatMap(allergensOf), ...filters.frAllergen])].sort();
    const groups = [
      group('Grade', sel('grade', distinctValues(list, 'grade'))),
      group('State', sel('state', distinctValues(list, 'state'))),
      group('Function', sel('function', distinctValues(list, 'function'))),
      list.some((i) => i.ing_class) ? group('Class', sel('class', ING_CLASS_VALUES)) : '',
      group('Supplier', sel('supplier', distinctValues(list, 'supplier'))),
      group('Safety pictograms', sel('pictograms', [...new Set(list.flatMap(pictogramsOf))].sort())),
      group('Fragrance allergen', sel('frAllergen', chosenAllergens)),
      group('Used in formulas', tri('used', [['all', 'All'], ['used', 'Used'], ['unused', 'Unused']])),
      list.some(hasSequence) ? group('Sequence', tri('hasSequence', [['all', 'Any'], ['yes', 'Has'], ['no', 'None']])) : '',
      list.some(hasTaxon) ? group('Taxon', tri('hasTaxon', [['all', 'Any'], ['yes', 'Has'], ['no', 'None']])) : '',
    ].filter(Boolean).join('');
    return `<div class="space-y-2 rounded-lg border border-sand-200 bg-surface p-3">${groups}
      <button type="button" class="text-[12px] text-muted" data-on-click="flClearFilters">${esc(tr('Clear all'))}</button>
    </div>`;
  }

  const api = {
    ING_CLASS_VALUES, ING_CLASS_RELEVANT_ROWS, groupKey, detailCard, card,
    renderIngredients, classPanelHtml, emptyFilters, applyFilters, filterChipsHtml,
  };
  if (typeof window !== 'undefined') window.FlIngredients = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
