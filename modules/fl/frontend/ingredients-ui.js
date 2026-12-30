/* Part of the formlab Ingredient UI ported into BioManager's fl module.
 * Copyright (c) 2026 FormVix Software Solutions LLC (proprietary).
 * Derived from formlab/js/views/ingredients.js and ingredients-form.js:
 * the class list, card/detail/table/group renderers and the two pilot
 * class panels. Storage, Supabase and localStorage preferences are gone;
 * callers hand in a plain list of records.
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
    return `<article class="rounded-lg p-3 border bg-surface" style="border-color:${c.border}">
      <div class="text-[15px] font-semibold mb-2" style="color:${c.accent}">${esc(ing.name)}</div>
      ${body}
      ${chipRow('Hazards', ing.pictograms, ing.ing_class)}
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

  function classPanelHtml(ingClass, ing) {
    const extra = ing.extra || {};
    if (ingClass === 'extract') {
      return detailCard('extract', 'Botanical extract', [
        row('Botanical name', extra.botanical_name),
        row('Source type', extra.source_type),
        row('Allergens', (ing.allergens || []).join(', ')),
      ].join(''));
    }
    if (ingClass === 'small-molecule') {
      return detailCard('small-molecule', 'Molecular structure', row('SMILES', extra.smiles));
    }
    return '';
  }

  const api = { ING_CLASS_VALUES, groupKey, detailCard, card, renderIngredients, classPanelHtml };
  if (typeof window !== 'undefined') window.FlIngredients = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
