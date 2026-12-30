// ============================================================
// INGREDIENTS
// ============================================================
const _ingFilters = { grade: new Set(), state: new Set(), function: new Set(), supplier: new Set(), pictograms: new Set(), class: new Set(), frAllergen: new Set(), used: 'all', hasSequence: 'all', hasTaxon: 'all' };
// 9-value ingredientClass enum — matches the dropdown in ingredients-form.js
// and the schema in MEMORY.md. Order is intentional (small-molecule first
// because it's the most common, sequence/mixture last because they're
// power-user concepts).
const _ING_CLASS_VALUES = [
  'small-molecule', 'surfactant', 'polymer', 'extract',
  'fragrance', 'pigment', 'sequence', 'mixture', 'packaging',
];
let _ingFilterRowVisible = false;
let _ingSearchQuery = '';
let _ingFavOnly = false;   // toolbar "★ Favorites" filter (module state)
// Default to Group view (by function / grade) — gives new users an
// at-a-glance read of the library clustered by Pigment / Resin /
// Solvent / etc. Existing users keep whatever they had saved.
// Normalize the saved view mode. A legacy build stored the singular 'card';
// the current code only handles 'cards' (plural) — an un-migrated 'card' matches
// no render branch and leaves the library BLANK (table region hidden, visual
// region empty). Migrate 'card' → 'cards' and clamp any unknown value to 'group'.
let _ingViewMode = (function () {
  let raw = null; try { raw = localStorage.getItem('formlab_ing_view_mode'); } catch (_) {}
  let v = (raw === 'card') ? 'cards' : raw;
  v = (v === 'cards' || v === 'table' || v === 'group') ? v : 'group';
  // Persist the migration through the SYNC path, and only when something really
  // changed. This key is in VIEW_PREF_KEYS, so a raw setItem is never just
  // local: with no dirty flag the next pull mirrors the stale cloud value
  // straight back, so a legacy 'card' is not "cleaned for good" for a Pro user,
  // it is silently re-migrated on every load and the cloud copy never heals.
  // Nothing to write when there was no saved value: 'group' is the default, not
  // a migration, and writing it would push a preference the user never chose.
  if (raw != null && v !== raw) {
    if (typeof saveViewPref === 'function') saveViewPref('formlab_ing_view_mode', v);
    else { try { localStorage.setItem('formlab_ing_view_mode', v); } catch (_) {} }
  }
  return v;
})();
let _ingGroupField = localStorage.getItem('formlab_ing_group_field') || 'function';
let _ingGroupColumnSort = localStorage.getItem('formlab_ing_group_col_sort') || 'auto';
// Cards-per-row (cards view, max 6) and groups-per-row (group view, max 5).
// 0 = Auto (responsive auto-fill). Controlled from the Columns/Card-fields picker.
let _ingCardsPerRow  = parseInt(localStorage.getItem('formlab_ing_cards_per_row')  || '0', 10) || 0;
let _ingGroupsPerRow = parseInt(localStorage.getItem('formlab_ing_groups_per_row') || '0', 10) || 0;
// Re-read these vars after a Pro cloud pull mirrors new values into
// localStorage (registered helper — see list-shell.js applyViewPrefsFromCloud).
registerViewPrefRehydrator(function () {
  let _v = null; try { _v = localStorage.getItem('formlab_ing_view_mode'); } catch (_) {}
  _ingViewMode = lsNormalizeViewMode(_v, 'group');
  _ingGroupField = localStorage.getItem('formlab_ing_group_field') || 'function';
  _ingGroupColumnSort = localStorage.getItem('formlab_ing_group_col_sort') || 'auto';
  _ingCardsPerRow  = parseInt(localStorage.getItem('formlab_ing_cards_per_row')  || '0', 10) || 0;
  _ingGroupsPerRow = parseInt(localStorage.getItem('formlab_ing_groups_per_row') || '0', 10) || 0;
});
function setIngCardsPerRow(n)  { _ingCardsPerRow  = Math.min(6, parseInt(n,10) || 0); saveViewPref('formlab_ing_cards_per_row',  _ingCardsPerRow);  filterIngredients(); }
function setIngGroupsPerRow(n) { _ingGroupsPerRow = Math.min(5, parseInt(n,10) || 0); saveViewPref('formlab_ing_groups_per_row', _ingGroupsPerRow); filterIngredients(); }
// Per-row control injected into the Columns picker (cards/group view only).
function _ingPerRowControlHtml(view) {
  if (view !== 'ingredients-cards') return '';
  const isGroup = _ingViewMode === 'group';
  const max = isGroup ? 5 : 6;
  const cur = isGroup ? _ingGroupsPerRow : _ingCardsPerRow;
  const setter = isGroup ? 'setIngGroupsPerRow' : 'setIngCardsPerRow';
  const label = isGroup ? 'Groups per row' : 'Cards per row';
  let opts = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.9798b5210c", { defaultValue: "<option value=\"0\"{{p0}}>Auto</option>", p0: !cur ? ' selected' : '' }) : (`<option value="0"${!cur ? ' selected' : ''}>Auto</option>`));
  for (let n = 1; n <= max; n++) opts += `<option value="${n}"${cur === n ? ' selected' : ''}>${n}</option>`;
  return `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;padding-bottom:10px;border-bottom:1px solid var(--border)">
    <label style="font-size:13px;font-weight:500">${label}</label>
    <select onchange="${setter}(this.value)" style="padding:5px 8px;border:1px solid var(--border);border-radius:6px;font-size:13px;background:var(--dk-surface, #fff)">${opts}</select>
  </div>`;
}
const _ING_FILTER_LS_KEY = 'formlab_ing_filter_v1';
const _ING_GROUP_OPTIONS = [
  { value: 'function',        label: 'Function' },
  { value: 'ingredientClass', label: 'Class' },
  { value: 'grade',           label: 'Grade' },
  { value: 'state',           label: 'Physical State' },
  { value: 'supplier',        label: 'Supplier' },
  { value: 'stockStatus',     label: 'Stock Status' },
];

// Derive a group key for an ingredient given a group-by field. Most
// fields are direct accessors; a couple need small transforms:
//   ingredientClass → empty/missing means "small-molecule" (the default
//                     class), not "Unspecified" — the form treats those
//                     identically, so the group view should too.
//   stockStatus     → derived from stockOnHand vs reorderThreshold:
//                     "Out", "Low", "In Stock", "Unknown".
function _ingGroupKey(ing, field) {
  if (field === 'ingredientClass') {
    const c = (ing.ingredientClass || '').trim();
    if (!c) return 'small-molecule';
    return c;
  }
  if (field === 'stockStatus') {
    const stk = parseFloat(ing.stockOnHand);
    if (!isFinite(stk)) return 'Unknown';
    if (stk <= 0) return 'Out of stock';
    const thr = parseFloat(ing.reorderThreshold);
    if (isFinite(thr) && stk < thr) return 'Low';
    return 'In stock';
  }
  return (ing[field] || '').trim() || 'Unspecified';
}
// Group column-sort options now live in list-shell.js (LS_GROUP_COL_SORT_OPTIONS).

function setIngGroupColumnSort(mode) {
  _ingGroupColumnSort = mode;
  saveViewPref('formlab_ing_group_col_sort', mode);
  filterIngredients();
}

// Inline-expand accordion inside the mobile ⋯ menu (Import / Export sections).
// Toggles only the clicked section open; leaves the parent menu open (no
// _closeAllCardKebabs) so the expanded options stay visible.
function toggleMoreAcc(btn) {
  const acc = btn.closest('.more-acc');
  if (acc) acc.classList.toggle('open');
}

function setIngViewMode(mode) {
  const next = (mode === 'cards' || mode === 'group') ? mode : 'table';
  if (next === _ingViewMode) return;
  // In place, like Test Reports and Projects (Jun, 30 Oct): a view change is a preference, not a page, so it adds
  // no history entry and Back can't replay an old one.
  _ingViewMode = next;
  saveViewPref('formlab_ing_view_mode', next);
  renderIngredients();
}

function setIngGroupField(field) {
  _ingGroupField = field;
  saveViewPref('formlab_ing_group_field', field);
  filterIngredients();
}

(function _loadIngFiltersFromLS() {
  try {
    const raw = localStorage.getItem(_ING_FILTER_LS_KEY);
    if (!raw) return;
    const s = JSON.parse(raw) || {};
    _ingSearchQuery = typeof s.q === 'string' ? s.q : '';
    ['grade', 'state', 'function', 'supplier', 'pictograms', 'class', 'frAllergen'].forEach(k => {
      if (Array.isArray(s[k])) _ingFilters[k] = new Set(s[k]);
    });
    if (typeof s.used === 'string') _ingFilters.used = s.used;
    if (typeof s.hasSequence === 'string') _ingFilters.hasSequence = s.hasSequence;
    if (typeof s.hasTaxon === 'string') _ingFilters.hasTaxon = s.hasTaxon;
    _ingFilterRowVisible = !!s.rowVisible;
  } catch {}
})();

function _persistIngFilters() {
  try {
    localStorage.setItem(_ING_FILTER_LS_KEY, JSON.stringify({
      q:         _ingSearchQuery,
      grade:     [..._ingFilters.grade],
      state:     [..._ingFilters.state],
      function:  [..._ingFilters.function],
      supplier:  [..._ingFilters.supplier],
      pictograms:[..._ingFilters.pictograms],
      class:     [..._ingFilters.class],
      frAllergen: [..._ingFilters.frAllergen],
      used:      _ingFilters.used,
      hasSequence: _ingFilters.hasSequence,
      hasTaxon:    _ingFilters.hasTaxon,
      rowVisible: _ingFilterRowVisible,
    }));
  } catch {}
}

function _distinctIngValues(field) {
  return [...new Set(db.ingredients.map(i => i[field]).filter(v => v != null && v !== ''))]
    .sort((a, b) => String(a).localeCompare(String(b)));
}

// Function/Role is pipe-separated multi-value — flatten across all ingredients
function _distinctIngFunctions() {
  return [...new Set(db.ingredients
    .flatMap(i => (i.function || '').split('|').map(s => s.trim()).filter(Boolean))
  )].sort((a, b) => a.localeCompare(b));
}

function _ingActiveFilterCount() {
  return _ingFilters.grade.size + _ingFilters.state.size + _ingFilters.function.size
       + _ingFilters.supplier.size + _ingFilters.pictograms.size
       + _ingFilters.class.size + _ingFilters.frAllergen.size
       + (_ingFilters.used !== 'all' ? 1 : 0)
       + (_ingFilters.hasSequence !== 'all' ? 1 : 0)
       + (_ingFilters.hasTaxon !== 'all' ? 1 : 0);
}

// Whether any ingredient in the library has these fields populated.
// We hide the corresponding chip group when nothing has the field, so
// legacy libraries (loaded before Tier 1 expansion) don't see noise.
function _ingLibraryHas(predicate) {
  for (const i of db.ingredients) if (i && predicate(i)) return true;
  return false;
}

// Render the Tier II detail panels on the ingredient detail page. All
// share a common pastel-themed card structure (mirrors the form panel
// per-class colors) with a header and a list of label/value rows. Each
// per-class function returns '' when its sub-object is missing or empty
// so the caller can just concatenate them.
//
// Palette lives in js/ingredient-classes.js (loaded before this file)
// so the form and detail surfaces never drift.
const _ING_DETAIL_THEME = _ING_CLASS_THEME;

function _ingDetailCard(themeKey, title, innerHtml, extraStyle = '') {
  if (!innerHtml) return '';
  const t = _ING_DETAIL_THEME[themeKey] || _ING_DETAIL_THEME.extract;
  // min-height keeps each property box a substantial, consistent size in VIEW
  // mode — closer to its edit-mode panel — so toggling view↔edit barely reflows.
  return `<div class="detail-field" style="grid-column:span 3;background:${t.bg};border:1px solid ${t.border};border-radius:8px;padding:12px 14px;min-height:96px;${extraStyle}">
    <div class="label" style="color:${t.accent};margin-bottom:8px">${esc(title)}</div>
    <div style="display:flex;flex-direction:column;gap:6px">${innerHtml}</div>
  </div>`;
}

function _row(label, val) {
  if (val == null || val === '') return '';
  return `<div style="display:flex;gap:6px;flex-wrap:wrap"><span style="color:var(--text-muted);font-size:11.5px;min-width:110px">${esc(label)}</span><span style="font-size:12.5px">${esc(String(val))}</span></div>`;
}

function _chipRow(label, items, themeKey) {
  if (!Array.isArray(items) || !items.length) return '';
  const t = _ING_DETAIL_THEME[themeKey] || _ING_DETAIL_THEME.extract;
  return `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><span style="color:var(--text-muted);font-size:11.5px;min-width:110px">${esc(label)}</span>${items.map(c => `<span style="display:inline-block;padding:1px 8px;border-radius:9999px;background:${t.chipOn};color:#fff;font-size:10.5px;font-weight:500">${esc(c)}</span>`).join('')}</div>`;
}

// Per-source-type detail labels — kept in sync with the form-side
// _ING_EXTRACT_LABELS so create / edit / view feel coherent.
const _ING_EXTRACT_DETAIL_LABELS = {
  plant:     { title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.8a6fe9d363", { defaultValue: "Botanical details" }) : ('Botanical details')),         part: 'Plant part',          method: 'Extraction method',  ratio: 'Extract ratio' },
  animal:    { title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.e3a133995e", { defaultValue: "Animal-source details" }) : ('Animal-source details')),     part: 'Body part / form',    method: 'Preparation method', ratio: 'Concentration ratio' },
  fungal:    { title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.a4e5cc8cc9", { defaultValue: "Fungal-source details" }) : ('Fungal-source details')),     part: 'Fruiting body / form',method: 'Preparation method', ratio: 'Extract ratio' },
  microbial: { title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.8d68d87aef", { defaultValue: "Microbial details" }) : ('Microbial details')),         part: 'Fraction',            method: 'Preparation method', ratio: 'Concentration' },
  marine:    { title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.89ca98330f", { defaultValue: "Marine-source details" }) : ('Marine-source details')),     part: 'Tissue / form',       method: 'Preparation method', ratio: 'Extract ratio' },
  other:     { title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.8769f52788", { defaultValue: "Biological details" }) : ('Biological details')),        part: 'Source material',     method: 'Preparation method', ratio: 'Concentration ratio' },
};

function _ingExtractDetailHtml(ed) {
  if (!ed) return '';
  const labels = _ING_EXTRACT_DETAIL_LABELS[ed.sourceType] || _ING_EXTRACT_DETAIL_LABELS.plant;
  return _ingDetailCard('extract', labels.title, [
    _row(labels.part,    ed.plantPart),
    _row(labels.method,  ed.extractionMethod),
    _row(labels.ratio,   ed.extractRatio),
    _row('Active marker', ed.activeMarker),
    _row('Origin',        ed.origin),
    _chipRow('Certifications', ed.certifications, 'extract'),
  ].filter(Boolean).join(''));
}

function _ingSequenceDetailHtml(sd, sequence) {
  if (!sd && !sequence) return '';
  const strip = sequence?.raw ? _peptideResidueStripHtml(sequence) : '';
  const rows = sd ? [
    _row('Purity',     sd.purity != null    ? `${sd.purity}%`    : null),
    _row('Salt form',  sd.saltForm),
    _row('pI',         sd.pI),
    _row('Lot assay',  sd.lotAssay != null  ? `${sd.lotAssay}%`  : null),
    _row('Endotoxin',  sd.endotoxin),
    _chipRow('Modifications', sd.modifications, 'sequence'),
  ].filter(Boolean).join('') : '';
  if (!strip && !rows) return '';
  // Surface the residue strip ABOVE the rows so the structure reads first.
  return _ingDetailCard('sequence', 'Peptide / Oligo details', [strip, rows].filter(Boolean).join(''));
}

function _ingPolymerDetailHtml(pd, fallbackSmiles) {
  if (!pd) return '';
  // Bracket notation renders when there's anything to show — backbone, a
  // drawable repeat unit, or any MW/Tg datum gives it a reason to appear.
  const bracket = (pd.backbone || pd.mn != null || pd.mw != null || _polymerRepeatSmiles(pd, fallbackSmiles))
    ? _polymerBracketHtml(pd, fallbackSmiles) : '';
  // Tg is shown in the general Properties grid (it's a thermal property of any
  // material, not polymer-specific), so it's intentionally not repeated here.
  const rows = [
    _row('Mn',            pd.mn  != null ? `${pd.mn} g/mol` : null),
    _row('Mw',            pd.mw  != null ? `${pd.mw} g/mol` : null),
    _row('PDI',           pd.pdi != null ? pd.pdi : null),
    _row('Backbone',      pd.backbone),
    _row('End-group',     pd.endGroup),
    _row('Monomer ratio', pd.monomerRatio),
  ].filter(Boolean).join('');
  return _ingDetailCard('polymer', 'Polymer details', [bracket, rows].filter(Boolean).join(''));
}

// Packaging (6 Dec): what the part is, what it is made of, what it holds.
function _ingPackagingDetailHtml(pk) {
  if (!pk) return '';
  const cap = pk.capacity && pk.capacity.value != null ? `${pk.capacity.value} ${pk.capacity.unit || ''}`.trim() : null;
  const rows = [
    _row('Kind',        pk.kind),
    _row('Material',    pk.material),
    _row('Capacity',    cap),
    _row('Color',       pk.color),
    _row('Size / neck', pk.size),
  ].filter(Boolean).join('');
  return _ingDetailCard('packaging', 'Packaging details', rows);
}

function _ingSurfactantDetailHtml(sfd) {
  if (!sfd) return '';
  const scale = sfd.hlb != null ? _surfactantHlbScaleHtml(sfd.hlb, sfd.charge) : '';
  const rows = [
    _row('HLB',         sfd.hlb != null ? sfd.hlb : null),
    _row('Charge',      sfd.charge),
    _row('CMC',         sfd.cmc),
    _row('Cloud point', sfd.cloudPoint != null ? `${sfd.cloudPoint} °C` : null),
  ].filter(Boolean).join('');
  return _ingDetailCard('surfactant', 'Surfactant details', [scale, rows].filter(Boolean).join(''));
}

function _ingPigmentDetailHtml(pgd) {
  if (!pgd) return '';
  const swatch = pgd.hex ? _pigmentSwatchHtml(pgd.hex, pgd.colorIndex) : '';
  // Each of L*, a*, b* is saved on its own; show whichever are set (35t). It
  // used to need all three, so one or two entered values were never shown.
  const labParts = [['L*', pgd.labL], ['a*', pgd.labA], ['b*', pgd.labB]].filter(([, v]) => v != null && v !== '');
  const labStr = labParts.length
    ? `${labParts.map(([k, v]) => `${k} ${esc(String(v))}`).join('  ')}  <span style="color:var(--text-muted);font-size:11px">(D65/2°)</span>`
    : null;
  const rows = [
    _row('Color Index',     pgd.colorIndex),
    _row('Hex',             pgd.hex),
    labStr ? `<div class="detail-field"><div class="label">CIE L*a*b*</div><div class="value" style="font-family:ui-monospace,monospace;font-size:13px">${labStr}</div></div>` : '',
    _row('Particle size',   pgd.particleSize != null ? `${pgd.particleSize} μm (D50)` : null),
    _row('Oil absorption',  pgd.oilAbsorption != null ? `${pgd.oilAbsorption} g/100g` : null),
    _row('Lightfastness',   pgd.lightfastness != null ? `${pgd.lightfastness} / 8 Blue Wool` : null),
  ].filter(Boolean).join('');
  return _ingDetailCard('pigment', 'Pigment details', [swatch, rows].filter(Boolean).join(''));
}

function _ingMixtureDetailHtml(mc) {
  if (!mc?.length) return '';
  let total = 0;
  const bodyRows = mc.map(c => {
    if (c.pct != null) total += c.pct;
    return `<tr>
      <td style="padding:5px 8px;font-size:13px;border-bottom:1px solid var(--border)">${esc(c.name)}</td>
      <td style="padding:5px 8px;font-size:13px;text-align:right;font-family:ui-monospace,monospace;border-bottom:1px solid var(--border)">${c.pct != null ? c.pct + '%' : '—'}</td>
      <td style="padding:5px 8px;font-size:12px;color:var(--text-muted);font-family:ui-monospace,monospace;border-bottom:1px solid var(--border)">${esc(c.cas || '')}</td>
    </tr>`;
  }).join('');
  const rounded = Math.round(total * 100) / 100;
  const totalOk = total > 0 && Math.abs(rounded - 100) < 0.01;
  const totalRow = total > 0 ? `<tr>
    <td style="padding:5px 8px;font-size:12px;font-weight:600;color:var(--text-muted)">Total</td>
    <td style="padding:5px 8px;font-size:12px;font-weight:600;text-align:right;font-family:ui-monospace,monospace;color:${totalOk ? 'var(--dk-green-fg, #15803d)' : 'var(--dk-amber-fg, #d97706)'}">${rounded}%</td>
    <td></td>
  </tr>` : '';
  const html = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.d1c6e2bacc", { defaultValue: "<table style=\"width:100%;border-collapse:collapse;margin-bottom:8px\"> <thead><tr style=\"background:var(--dk-subtle, #f8fafc)\"> <th style=\"padding:5px 8px;font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);text-align:left;font-weight:600;border-bottom:1px solid var(--border)\">Component</th> <th style=\"padding:5px 8px;font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);text-align:right;font-weight:600;border-bottom:1px solid var(--border)\">%</th> <th style=\"padding:5px 8px;font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);text-align:left;font-weight:600;border-bottom:1px solid var(--border)\">CAS</th> </tr></thead> <tbody>{{p0}}{{p1}}</tbody> </table> <div style=\"font-size:11px;color:var(--text-muted);font-style:italic\">Documentation only — does not affect formula math</div>", p0: bodyRows, p1: totalRow }) : (`<table style="width:100%;border-collapse:collapse;margin-bottom:8px">
    <thead><tr style="background:var(--dk-subtle, #f8fafc)">
      <th style="padding:5px 8px;font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);text-align:left;font-weight:600;border-bottom:1px solid var(--border)">Component</th>
      <th style="padding:5px 8px;font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);text-align:right;font-weight:600;border-bottom:1px solid var(--border)">%</th>
      <th style="padding:5px 8px;font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);text-align:left;font-weight:600;border-bottom:1px solid var(--border)">CAS</th>
    </tr></thead>
    <tbody>${bodyRows}${totalRow}</tbody>
  </table>
  <div style="font-size:11px;color:var(--text-muted);font-style:italic">Documentation only — does not affect formula math</div>`));
  return _ingDetailCard('mixture', 'Composition', html);
}

function _ingFragranceDetailHtml(fd, ing) {
  if (!fd) return '';
  // Pyramid renders when any field is set; chips appear inside it so
  // the row-based fallback is empty for fragrance (everything's in the
  // pyramid). Keep _row entries as a safety net for fields the pyramid
  // doesn't yet visualize.
  const pyramid = (fd.olfactiveFamily || fd.note)
    ? _fragrancePyramidHtml(fd) : '';
  // IFRA limits, allergen content and the legacy category note (js/fragrance.js).
  const more = (ing && typeof flFrIngDetailHtml === 'function') ? flFrIngDetailHtml(ing) : '';
  return _ingDetailCard('fragrance', 'Fragrance details', pyramid + more);
}

// =========================== Tier III renderers ===========================

// Peptide residue strip — colored amino-acid chips with modification
// tokens as connectors. Accepts the same `sequence` shape stored on the
// ingredient ({ type, raw }). Tokenizes on `-` and on slash-delimited
// modification groups (e.g. `/5Phos/`), treating any token that's not
// all uppercase letters as a modification.
const _AA_GROUPS = {
  acidic:      { aa: new Set(['D','E']),                bg: '#fee2e2', border: '#fca5a5', text: '#991b1b' },
  basic:       { aa: new Set(['K','R','H']),            bg: '#dbeafe', border: '#93c5fd', text: '#1e3a8a' },
  aromatic:    { aa: new Set(['F','W','Y']),            bg: '#ede9fe', border: '#c4b5fd', text: '#5b21b6' },
  hydrophobic: { aa: new Set(['A','V','L','I','M']),    bg: '#fef3c7', border: '#fcd34d', text: '#92400e' },
  polar:       { aa: new Set(['S','T','N','Q']),        bg: '#cffafe', border: '#67e8f9', text: '#155e75' },
  special:     { aa: new Set(['C','G','P','O']),        bg: '#e2e8f0', border: '#cbd5e1', text: '#334155' },   // O = hydroxyproline (Hyp)
};

function _aaGroupOf(letter) {
  const u = (letter || '').toUpperCase();
  for (const g of Object.values(_AA_GROUPS)) if (g.aa.has(u)) return g;
  return null;
}

// A sequence's tokens, as the MW / pI math reads them (_seqSplit, js/peptide-compute.js): /…/ mods whole, any dash,
// spaces dropped. "Hyp" (hydroxyproline) is a residue, not a mod: it reads as its O letter. The free ends written out
// (H-…-OH) come back as `ends`, so they draw as end pills, not His and Hyp + His chips.
function _seqTokens(raw) {
  const t = typeof _seqSplit === 'function' ? _seqSplit(String(raw || '')) : String(raw || '').split('-').map(x => x.trim()).filter(Boolean);
  const e = typeof _seqFreeEnds === 'function' ? _seqFreeEnds(t) : { n: false, c: false };
  const out = t.map((x, i) => (e.n && i === 0) || (e.c && i === t.length - 1) ? x : /^hyp$/i.test(x) ? 'O' : x);
  out.ends = new Set([e.n ? 0 : -1, e.c ? t.length - 1 : -1]);
  return out;
}
function _peptideResidueStripHtml(sequence) {
  if (!sequence?.raw) return '';
  const segments = _seqTokens(sequence.raw);
  const isAATokenStrict = (tok) => /^[A-Z]+$/.test(tok); // all uppercase <span class="fl-ar fl-ar-e"></span> AA sequence
  const chips = [];
  segments.forEach((seg, idx) => {
    if (idx > 0) chips.push(`<span style="color:var(--dk-faint, #94a3b8);font-size:11px;margin:0 2px;align-self:center">—</span>`);
    if (isAATokenStrict(seg) && !segments.ends.has(idx)) {
      for (const letter of seg) {
        const g = _aaGroupOf(letter);
        if (g) {
          chips.push(`<span title="${esc(letter)}" style="display:inline-flex;align-items:center;justify-content:center;width:24px;height:26px;font-family:ui-monospace,monospace;font-size:12px;font-weight:700;background:${g.bg};color:${g.text};border:1px solid ${g.border};border-radius:4px">${esc(letter)}</span>`);
        } else {
          chips.push(`<span style="display:inline-flex;align-items:center;justify-content:center;width:24px;height:26px;font-family:ui-monospace,monospace;font-size:12px;background:var(--dk-surface, #fff);color:var(--dk-faint, #94a3b8);border:1px dashed var(--dk-line, #cbd5e1);border-radius:4px">${esc(letter)}</span>`);
        }
      }
    } else {
      // Treat as modification token (Pal, Ac, NH2, 5Phos, mA*, +A, etc.)
      chips.push(`<span style="display:inline-flex;align-items:center;height:26px;padding:0 8px;font-family:ui-monospace,monospace;font-size:11px;font-weight:600;background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569);border:1px solid var(--dk-line, #cbd5e1);border-radius:6px">${esc(seg)}</span>`);
    }
  });
  return `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px;padding-bottom:8px;border-bottom:1px solid rgba(126,34,206,0.15)">
    <span style="color:var(--text-muted);font-size:11.5px;min-width:110px">Residue strip</span>
    <div style="display:flex;gap:3px;flex-wrap:wrap;align-items:center">${chips.join('')}</div>
  </div>`;
}

// Pigment color swatch — a tile filled with the recorded hex, with the
// Color Index code rendered beside it. Trivial visual but immediately
// communicates the perceptual identity of the pigment in a way the
// numbers can't.
function _pigmentSwatchHtml(hex, ci) {
  if (!hex) return '';
  const safeHex = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#94a3b8';
  return `<div style="display:flex;gap:10px;align-items:center;margin-bottom:8px;padding-bottom:8px;border-bottom:1px solid rgba(190,24,93,0.15)">
    <div style="width:48px;height:48px;border-radius:8px;background:${safeHex};border:1px solid rgba(0,0,0,0.1);box-shadow:inset 0 1px 0 rgba(255,255,255,0.4)" title="${esc(safeHex)}"></div>
    <div style="display:flex;flex-direction:column;gap:2px">
      ${ci ? `<span style="font-family:ui-monospace,monospace;font-size:13px;font-weight:600;color:var(--dk-pink-fg, #be185d)">${esc(ci)}</span>` : ''}
      <span style="font-family:ui-monospace,monospace;font-size:11.5px;color:var(--dk-faint, #94a3b8)">${esc(safeHex)}</span>
    </div>
  </div>`;
}

// Surfactant HLB scale — horizontal 0-20 strip with a dot at the
// recorded HLB value and region markers showing the functional band
// (W/O emulsifier, wetting, O/W emulsifier, detergent, solubilizer).
function _surfactantHlbScaleHtml(hlb, charge) {
  if (hlb == null) return '';
  const pct = Math.max(0, Math.min(100, (hlb / 20) * 100));
  // Region tinting matches Griffin's classic HLB bands.
  return `<div style="margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid rgba(14,116,144,0.15)">
    <div style="display:flex;gap:10px;align-items:center;margin-bottom:6px">
      <span style="color:var(--text-muted);font-size:11.5px;min-width:110px">HLB</span>
      <strong style="font-size:14px;color:var(--dk-sky-fg, #0e7490)">${hlb}</strong>
      ${charge ? `<span style="display:inline-block;padding:1px 8px;border-radius:9999px;background:#0891b2;color:#fff;font-size:10.5px;font-weight:500">${esc(charge)}</span>` : ''}
    </div>
    <div style="position:relative;height:18px;border-radius:9px;overflow:hidden;background:linear-gradient(90deg,#fb923c 0%,#fb923c 20%,#fbbf24 20%,#fbbf24 45%,#34d399 45%,#34d399 65%,#60a5fa 65%,#60a5fa 80%,#a78bfa 80%);border:1px solid var(--dk-line-soft, #e2e8f0)">
      <div style="position:absolute;left:${pct}%;top:50%;transform:translate(-50%,-50%);width:14px;height:14px;border-radius:50%;background:var(--dk-surface, #fff);border:2px solid #0e7490;box-shadow:0 1px 3px rgba(0,0,0,0.25)"></div>
    </div>
    <div style="display:flex;justify-content:space-between;font-size:9.5px;color:var(--dk-muted, #64748b);margin-top:3px;font-family:ui-monospace,monospace">
      <span>0</span><span>W/O</span><span>wetting</span><span>O/W</span><span>detergent</span><span>solubilizer</span><span>20</span>
    </div>
  </div>`;
}

// Polymer bracket notation — the universal shorthand chemists draw for
// a repeat unit: [—repeat—]_n. Backbone-aware so the rendered fragment
// matches the recorded backbone (Polyethylene → CH₂—CH₂, Polyacrylate
// → CH₂—CH(COOR), Polyester → O—C(O)—…—O—, etc.). For backbones we
// don't have a canonical short fragment for, fall back to a generic
// `R` placeholder so the layout never breaks.
const _POLYMER_BACKBONE_REPEAT = {
  'Polyethylene':   'CH₂—CH₂',
  'Polypropylene':  'CH₂—CH(CH₃)',
  'Polystyrene':    'CH₂—CH(C₆H₅)',
  'Polyacrylate':   'CH₂—CH(COOR)',
  'Polymethacrylate':'CH₂—C(CH₃)(COOR)',
  'Polyurethane':   'O—C(O)—NH—R—NH—C(O)—O—R\'',
  'Polyester':      'O—C(O)—R—C(O)—O—R\'',
  'Polyamide':      'NH—C(O)—R—C(O)—NH—R\'',
  'Polycarbonate':  'O—C(O)—O—Ar',
  'Silicone':       'Si(R)₂—O',
  'Cellulose':      '[β-D-glucose]',
};

// Repeat-unit SMILES for the backbones whose repeat is unambiguous, using
// `*` dummy atoms as the chain attachment points — exactly how RDKit draws a
// polymer repeat unit. These power the *real structure* in the bracket; a
// user-entered polymerDetails.repeatSmiles always overrides them. Variable
// backbones (polyester/urethane/amide/carbonate/cellulose) are deliberately
// omitted — their repeat depends on the specific monomers, so we only draw
// those when the user supplies an explicit repeat-unit SMILES.
const _POLYMER_BACKBONE_SMILES = {
  'Polyethylene':    '*CC*',
  'Polypropylene':   '*CC(C)*',
  'Polystyrene':     '*CC(c1ccccc1)*',
  'Polyacrylate':    '*CC(C(=O)O)*',
  'Polymethacrylate':'*CC(C)(C(=O)OC)*',
  'Silicone':        '*[Si](C)(C)O*',
  'Natural rubber':  '*C/C(C)=C/C*',
};

// The repeat-unit SMILES to draw for a polymer, in one shared precedence so
// the detail row, the cover badge, and the preview never disagree:
//   1. explicit repeat-unit SMILES (the override field)
//   2. the ingredient's top-level SMILES — for polymers that field IS the
//      repeating unit (per the form copy), so reuse it rather than ignore it
//   3. the canonical backbone repeat from the table
// Returns '' when none apply (caller falls back to the text fragment).
function _polymerRepeatSmiles(pd, fallbackSmiles) {
  if (!pd) return '';
  return (pd.repeatSmiles && pd.repeatSmiles.trim())
    || (fallbackSmiles && fallbackSmiles.trim())
    || _POLYMER_BACKBONE_SMILES[pd.backbone]
    || '';
}

// SMILES@px → SVG-string cache. Keyed by size too because RDKit renders at
// fixed dimensions. Lets the card grid (which re-renders on every filter /
// sort / scroll) reuse a structure it already drew instead of re-hitting the
// WASM renderer — so each unique repeat unit is computed once per size.
const _polyRepeatSvgCache = new Map();

// Async filler: draw every polymer repeat-unit target currently in the DOM
// from its data-poly-smiles via local RDKit, replacing the text-fragment
// placeholder with the real structure. Invoked from both the detail page and
// the ingredient list/cards (≥80px covers emit a target; 44px table covers
// don't, so they stay lightweight brackets). Silent no-op if RDKit can't load
// or the SMILES won't parse — the text fragment in the DOM stays as fallback.
async function _renderPolymerRepeatUnits() {
  if (typeof renderSmilesToSvg !== 'function') return;
  const targets = document.querySelectorAll('[data-poly-smiles]');
  for (const el of targets) {
    if (el.dataset.polyRendered) continue;
    const smi = el.getAttribute('data-poly-smiles');
    if (!smi) continue;
    const px = parseInt(el.getAttribute('data-poly-size') || '34', 10);
    const key = smi + '@' + px;
    try {
      let svg = _polyRepeatSvgCache.get(key);
      if (svg === undefined) {
        svg = (await renderSmilesToSvg(smi, { width: Math.round(px * 2.4), height: px })) || '';
        _polyRepeatSvgCache.set(key, svg);
      }
      if (svg) {
        el.innerHTML = svg;
        const s = el.querySelector('svg');
        if (s) { s.style.maxWidth = '100%'; s.style.maxHeight = px + 'px'; s.style.width = 'auto'; s.style.height = 'auto'; }
        el.dataset.polyRendered = '1';
        el.style.padding = '0 2px';
      }
    } catch (_) { /* keep the text fragment */ }
  }
}

function _polymerBracketHtml(pd, fallbackSmiles) {
  if (!pd) return '';
  const repeat = _POLYMER_BACKBONE_REPEAT[pd.backbone] || 'repeat unit';
  const repeatSmiles = _polymerRepeatSmiles(pd, fallbackSmiles);
  // Chips for Mn / Mw / PDI under the bracket — only render the ones we have,
  // so the row doesn't show empty placeholders. (Tg is a general thermal
  // property shown in the Properties grid, not on the structure chip.)
  const chips = [
    pd.mn != null ? `M<sub>n</sub> ${pd.mn.toLocaleString()}` : null,
    pd.mw != null ? `M<sub>w</sub> ${pd.mw.toLocaleString()}` : null,
    pd.pdi != null ? `Đ ${pd.pdi}` : null,
  ].filter(Boolean).map(c =>
    `<span style="display:inline-block;padding:2px 9px;border-radius:9999px;background:#ea580c;color:#fff;font-size:11px;font-weight:500">${c}</span>`
  ).join('');
  return `<div style="margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid rgba(194,65,12,0.15)">
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
      <span style="color:var(--text-muted);font-size:11.5px;min-width:110px">Repeat unit</span>
      <span style="display:inline-flex;align-items:center;gap:2px;font-family:ui-monospace,monospace;font-size:14px;color:var(--dk-orange-fg, #c2410c);background:var(--dk-orange-bg, #fff7ed);border:1px solid var(--dk-orange-line, #fed7aa);border-radius:6px;padding:4px 10px">
        <span style="font-size:22px;font-weight:300;line-height:1">[</span>
        <span style="padding:0 4px"${repeatSmiles ? ` data-poly-smiles="${esc(repeatSmiles)}" data-poly-size="34"` : ''}>${esc(repeat)}</span>
        <span style="font-size:22px;font-weight:300;line-height:1">]</span>
        <sub style="font-style:italic;font-size:11px;margin-left:-1px">n</sub>
      </span>
    </div>
    ${chips ? `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"><span style="color:var(--text-muted);font-size:11.5px;min-width:110px"></span>${chips}</div>` : ''}
  </div>`;
}

// Fragrance olfactive pyramid — the classic perfumery 3-tier diagram
// (top / heart / base). The recorded note position is highlighted, the
// others fade. Olfactive family + IFRA category sit beside the pyramid
// as colored chips so a single glance carries all three pieces of data.
function _fragrancePyramidHtml(fd) {
  if (!fd) return '';
  const note = fd.note || '';
  const tier = (label, isActive) => {
    const bg     = isActive ? '#dc2626' : 'var(--dk-red-bg2, #fee2e2)';
    const fg     = isActive ? '#fff'    : 'var(--dk-red-fg, #b91c1c)';
    const border = isActive ? '#b91c1c' : 'var(--dk-red-line, #fecaca)';
    const opacity = note && !isActive ? '0.55' : '1';
    return `<div style="background:${bg};color:${fg};border:1px solid ${border};border-radius:4px;padding:3px 0;font-size:11px;font-weight:600;text-align:center;opacity:${opacity}">${label}</div>`;
  };
  // Trapezoidal stack — top is narrowest, base widest. Pure CSS.
  return `<div style="margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid rgba(185,28,28,0.15)">
    <div style="display:flex;gap:14px;align-items:flex-start">
      <span style="color:var(--text-muted);font-size:11.5px;min-width:110px;padding-top:4px">Note position</span>
      <div style="display:flex;flex-direction:column;gap:2px;width:120px">
        <div style="width:50%;margin:0 auto">${tier('TOP', note === 'Top')}</div>
        <div style="width:75%;margin:0 auto">${tier('HEART', note === 'Heart')}</div>
        <div style="width:100%">${tier('BASE', note === 'Base')}</div>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;padding-top:4px">
        ${fd.olfactiveFamily ? `<span style="display:inline-block;padding:2px 9px;border-radius:9999px;background:#dc2626;color:#fff;font-size:11px;font-weight:500;width:fit-content">${esc(fd.olfactiveFamily)}</span>` : ''}
      </div>
    </div>
  </div>`;
}

// ============================================================
// Defense-in-depth URL scheme allow-list for any user-supplied image
// src we hand to <img>. Modern browsers don't execute `javascript:` in
// img src, but accepting arbitrary schemes is a code smell and the
// guard rejects newline-injected URLs and `data:` URLs whose MIME type
// isn't an image. taxon.imageUrl and structureImg both pass through
// here. Returns true only for https://, http://, or data:image/...
function _isSafeImageUrl(url) {
  if (!url || typeof url !== 'string') return false;
  if (/[\s\n\r]/.test(url)) return false;  // newline injection / whitespace
  return /^(?:https?:\/\/|data:image\/)/i.test(url);
}

// INGREDIENT COVER — class-aware 44px-ish thumbnail
// Returns HTML for the most identity-forward visual per class:
//   small-molecule → 2D structure (if cached/fetchable)
//   pigment        → color swatch  (color IS the identity)
//   extract        → Wikipedia botanical photo (photo > structure)
//   sequence       → compact residue strip
//   polymer        → 2D structure if SMILES set, else bracket [—]ₙ
//   surfactant     → 2D structure if SMILES set, else "HLB N" badge
//   fragrance      → 2D structure if SMILES set, else mini pyramid
//   mixture        → first-component structure, else "MIX" badge
// Used in the ingredients list, picker tooltips, dashboard recent items.
// ============================================================
function ingredientCoverHtml(ing, size, opts) {
  opts = opts || {};
  size = size || 44;
  // Fill mode: render at 100% width/height so the cover stretches to
  // its container. Used by the card-grid thumb where each ingredient
  // gets a ~120px-tall thumb area. Otherwise fixed-pixel mode for the
  // table cell and other compact contexts.
  const fill   = !!opts.fill;
  // Static mode: omit onclick handlers + use literal hex colors instead
  // of CSS vars (var(--border) etc.) so the cover renders correctly in
  // a separate window like the barcode-label print sheet, which has no
  // access to the main app's CSS custom properties.
  const stat   = !!opts.static;
  const onClick = stat ? '' : `onclick="navigate('ingredient-detail','${ing.id}')"`;
  const cursor  = stat ? 'cursor:default' : 'cursor:pointer';
  const borderColor = stat ? '#cbd5e1' : 'var(--border)';
  // In fill mode the outer container (e.g. .ing-card-thumb) already
  // provides framing — adding our own 1px border creates a visible
  // double-border. Suppress it so the cover content reads as one box.
  const borderRule = fill ? '' : `border:1px solid ${borderColor};`;
  const dims = fill ? 'width:100%;height:100%' : `width:${size}px;height:${size}px`;
  const baseStyle = `${dims};${borderRule}border-radius:6px;${cursor};vertical-align:middle;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;background:var(--dk-subtle, #f8fafc)`;
  const cls = ing.ingredientClass || 'small-molecule';

  // 0. User-set cover photo wins over EVERY auto-derived glyph (structure,
  //    swatch, botanical photo, fallbacks). The cover toggle is opt-in, so if
  //    a user starred a photo they want to see it; the auto-image stays the
  //    default for the common case where no cover is set. Non-destructive:
  //    structureImg/taxon/etc. are untouched, so un-setting restores them.
  // A sequence ingredient the user explicitly set to "Residue strip" shows the
  // strip even over a cover thumb — fetching a structure PROMOTES the drawing
  // to coverThumb (tier 0) for tier-1 classes, which used to make the choice
  // impossible to reverse without "Use default preview" (2026-09-14).
  if (cls === 'sequence' && ing.sequence?.raw && ing.previewMode === 'sequence') {
    return _seqCoverHtml(ing, size, onClick, baseStyle);
  }
  if (ing.coverThumb) {
    // A cover thumb is usually a PHOTO (crop-to-fill), but a fetched structure
    // is PROMOTED into this slot too (see _refreshIngStructureFromUrl). A
    // structure must be shown whole: a long-chain molecule auto-crops to a
    // 160×26 strip, and object-fit:cover blew that up to fill the square and
    // clipped both ends — "PubChem draws outside the preview box" (2026-09-14).
    // Legacy records carry no coverKind: a promoted structure is a data: PNG/SVG
    // on an ingredient that has a structure source stamped; photos are remote
    // URLs (Wikipedia / NCBI) or JPEG uploads.
    const isStructure = ing.coverKind === 'structure'
      || (ing.coverKind !== 'photo' && (
            (!!ing.structureImg && ing.coverThumb === ing.structureImg)
         || /^data:image\/svg/.test(ing.coverThumb)
         || (!!ing.structureImgSrc && /^data:image\/png/.test(ing.coverThumb))));
    const fit = isStructure ? 'object-fit:contain;padding:8px;box-sizing:border-box;background:var(--dk-surface, #fff)' : 'object-fit:cover';
    return `<img src="${esc(ing.coverThumb)}"${isStructure ? ' class="fl-struct-img"' : ''} ${onClick} style="${baseStyle};${fit}" title="${esc(isStructure ? (ing.smiles || ing.name || '') : (ing.name || ''))}" alt="" />`;
  }

  // 1. Class-specific overrides — these BEAT structure because their
  //    glyph is more identity-forward than the underlying molecule.
  if (cls === 'pigment' && ing.pigmentDetails?.hex) {
    const safeHex = /^#[0-9a-fA-F]{6}$/.test(ing.pigmentDetails.hex) ? ing.pigmentDetails.hex : '#94a3b8';
    // A faint inner outline keeps a white / near-white pigment visible (TiO2's
    // #FFFFFF swatch vanished into the preview box); at preview size the swatch
    // also names itself, in ink that contrasts with the colour (build 34h).
    const n = parseInt(safeHex.slice(1), 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const light = (0.299 * r + 0.587 * g + 0.114 * b) > 150;
    const ci = ing.pigmentDetails.colorIndex || '';
    const label = size >= 100
      ? `<span style="font-size:12px;font-weight:600;line-height:1.35;text-align:center;color:${light ? 'rgba(15,23,42,.62)' : 'rgba(255,255,255,.85)'}">${ci ? esc(ci) + '<br>' : ''}<span style="font-family:ui-monospace,Menlo,monospace;font-weight:500;font-size:11px">${esc(safeHex.toUpperCase())}</span></span>`
      : '';
    return `<div ${onClick} style="${baseStyle};background:${safeHex};box-shadow:inset 0 0 0 1px rgba(15,23,42,0.12), inset 0 1px 0 rgba(255,255,255,0.4)" title="${esc(safeHex)}${ci ? '  ·  ' + esc(ci) : ''}">${label}</div>`;
  }
  if (cls === 'extract' && ing.taxon?.imageUrl && _isSafeImageUrl(ing.taxon.imageUrl)) {
    return `<img src="${esc(ing.taxon.imageUrl)}" ${onClick} style="${baseStyle};object-fit:cover" title="${esc(ing.taxon.scientificName || ing.name || '')}" onerror="this.style.display='none'" />`;
  }
  // Sequence: the residue strip is the FALLBACK, not the identity. Once the
  // peptide has a drawn structure (SMILES derived from the sequence, rendered
  // by RDKit) the molecule beats the letter tiles — tiles stay for oligos and
  // for peptides that have not been rendered yet (2026-09-14).
  if (cls === 'sequence' && ing.sequence?.raw && (!ing.structureImg || ing.previewMode === 'sequence')) {
    return _seqCoverHtml(ing, size, onClick, baseStyle);
  }
  // Polymer: the bracketed repeat unit [ … ]ₙ IS the canonical representation,
  // so when we can draw one it beats a cached full-molecule structure image
  // (a polymer isn't a single molecule). Only when no repeat unit is drawable
  // do we fall through to structureImg / the [abbrev]ₙ text fallback below.
  if (cls === 'polymer' && _polymerRepeatSmiles(ing.polymerDetails, ing.smiles)) {
    return _polymerBadgeHtml(ing.polymerDetails, size, onClick, baseStyle, ing.smiles);
  }

  // 2. Structure image (cached) — works for any class that has SMILES
  if (ing.structureImg && _isSafeImageUrl(ing.structureImg)) {
    return `<img src="${esc(ing.structureImg)}" class="fl-struct-img" ${onClick} style="${baseStyle};object-fit:contain" title="${esc(ing.smiles||'')}">`;
  }
  // No picture on THIS device, but a drawing or SMILES to make one from: draw it here, locally (BUG-006).
  if (ing.smiles || ing.structureMol) _ingDrawStructureLocally(ing.id);

  // 3. Class-specific FALLBACKS (no structure cached/available)
  if (cls === 'polymer' && (ing.polymerDetails?.backbone || ing.polymerDetails?.repeatSmiles)) {
    return _polymerBadgeHtml(ing.polymerDetails, size, onClick, baseStyle, ing.smiles);
  }
  if (cls === 'surfactant' && ing.surfactantDetails?.hlb != null) {
    return `<div ${onClick} style="${baseStyle};color:var(--dk-sky-fg, #0e7490);font-family:ui-monospace,monospace;font-weight:700;font-size:${Math.round(size*0.22)}px;line-height:1" title="HLB ${esc(String(ing.surfactantDetails.hlb))}"><div style="text-align:center"><div style="font-size:${Math.round(size*0.16)}px;color:#67e8f9;font-weight:500">HLB</div>${esc(String(ing.surfactantDetails.hlb))}</div></div>`;
  }
  // Fragrance default: the olfactory note pyramid. Always render it (even
  // when no note is tagged) so a fragrance ALWAYS reads as a fragrance
  // instead of falling through to the em-dash. With a note, its tier lights
  // up red; without one, all tiers stay soft-pink (neutral "note unspecified").
  if (cls === 'fragrance') {
    return _fragranceMiniPyramidHtml(ing.fragranceDetails?.note, size, onClick, baseStyle);
  }
  if (cls === 'mixture') {
    return `<div ${onClick} style="${baseStyle};color:var(--dk-violet-fg, #7c3aed);font-weight:700;font-size:${Math.round(size*0.22)}px;font-family:ui-monospace,monospace" title="Mixture">MIX</div>`;
  }

  // 4. Final fallback — "↗ fetch" button if we have a query to send,
  //    otherwise a quiet em-dash placeholder. Button is capped at 44px
  //    regardless of the cover's requested size: a 120px-wide thumb
  //    container with a 120px white button inside reads as a broken
  //    mega-button. Compact icon-button sitting in the thumb's gray
  //    background matches how every other action icon in the app
  //    looks (sample-row download, etc.).
  const buttonPx = Math.min(size, 44);
  // Static covers (inventory cards, printed labels) are non-interactive by
  // contract: the container's own click wins, and a label must never print a
  // button. So no fetch button there, just the quiet placeholder.
  if (stat) return '<span style="color:var(--dk-faint, #94a3b8)">—</span>';
  if (ing.smiles || ing.cas) {
    return `<button class="btn btn-secondary btn-sm btn-icon" onclick="event.stopPropagation();fetchIngStructureFromTable('${ing.id}',this)" title="Fetch structure from PubChem" style="width:${buttonPx}px;height:${buttonPx}px"><span class="fl-ar fl-ar-ne" aria-hidden="true"></span></button>`;
  }
  return '<span style="color:var(--text-muted)">—</span>';
}

// Compact residue-strip cover for sequence ingredients. Renders first
// few residues as small colored squares; mod tokens show as gray pills
// (named from 80px up, a dot on the small card cover).
// At 44px we can fit 4-5 tiny chips of ~7px each, enough to convey
// "this is a peptide" character (red=acidic, blue=basic, etc.).
function _seqCoverHtml(ing, size, onClick, baseStyle) {
  const tokens = _seqTokens(ing.sequence.raw);
  // Scale tile dimensions with cover size: 44px → 7×8 (5 tiles), 100px → ~14×18 (5 tiles per row, up to 2-3 rows)
  const tileW   = Math.max(7,  Math.round(size * 0.16));
  const tileH   = Math.max(8,  Math.round(size * 0.18));
  const fontPx  = Math.max(6,  Math.round(size * 0.13));
  const gap     = Math.max(1,  Math.round(size * 0.022));
  const padding = Math.max(2,  Math.round(size * 0.04));
  // Show up to ~10 tiles even at large sizes — wraps onto multiple rows
  const max = size >= 80 ? 10 : Math.floor(size / 9);
  const tiles = [];
  let count = 0;
  for (const [ti, tok] of tokens.entries()) {
    if (/^[A-Z]+$/.test(tok) && !tokens.ends.has(ti)) {
      for (const letter of tok) {
        if (count >= max) break;
        const g = _aaGroupOf(letter);
        const bg     = g ? g.bg : '#fff';
        const fg     = g ? g.text : '#94a3b8';
        const border = g ? g.border : '#cbd5e1';
        tiles.push(`<span style="display:inline-block;width:${tileW}px;height:${tileH}px;font-size:${fontPx}px;line-height:${tileH}px;text-align:center;font-weight:600;font-family:ui-monospace,monospace;background:${bg};color:${fg};border:0.5px solid ${border};border-radius:${Math.round(tileW*0.2)}px">${esc(letter)}</span>`);
        count++;
      }
    } else if (count < max && size >= 80) {
      // Room for the mod's name (Pal, Ac, NH2): a pill as wide as its text.
      tiles.push(`<span style="display:inline-block;min-width:${tileW}px;padding:0 ${Math.round(tileW*0.25)}px;box-sizing:border-box;height:${tileH}px;font-size:${Math.max(6, fontPx-1)}px;line-height:${tileH}px;text-align:center;font-weight:600;font-family:ui-monospace,monospace;white-space:nowrap;background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569);border:0.5px solid var(--dk-line, #cbd5e1);border-radius:${Math.round(tileW*0.2)}px">${esc(tok)}</span>`);
      count++;
    } else if (count < max) {
      tiles.push(`<span style="display:inline-block;width:${tileW}px;height:${tileH}px;font-size:${Math.max(5, fontPx-1)}px;line-height:${tileH}px;text-align:center;background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569);border:0.5px solid var(--dk-line, #cbd5e1);border-radius:${Math.round(tileW*0.2)}px">•</span>`);
      count++;
    }
    if (count >= max) break;
  }
  return `<div ${onClick} style="${baseStyle};flex-wrap:wrap;gap:${gap}px;padding:${padding}px" title="${esc(ing.sequence.raw)}">${tiles.join('')}</div>`;
}

// Industry-standard short abbreviations for the cover thumb. The detail
// panel already shows the full repeat unit (CH₂—CH₂ etc.) via
// _polymerBracketHtml; the cover is too narrow for that, so we abbreviate
// using the conventional polymer-class codes chemists already recognize.
// Polyamide gets PA (canonical industry), Polyacrylate gets PAc to avoid
// collision. Backbones not in this map fall back to a generic `~`.
const _POLYMER_BACKBONE_ABBREV = {
  'Polyethylene':    'PE',
  'Polypropylene':   'PP',
  'Polystyrene':     'PS',
  'Polyacrylate':    'PAc',
  'Polymethacrylate':'PMA',
  'Polyurethane':    'PU',
  'Polyester':       'PEs',
  'Polyamide':       'PA',
  'Polycarbonate':   'PC',
  'Silicone':        'Si',
  'Cellulose':       'Cel',
  'Natural rubber':  'NR',
};

// Compact polymer-class badge — `[ABBREV]ₙ` bracket icon. Backbone-
// specific so PE / PP / PU / Cel / etc. each get a distinct cover, matching
// the per-backbone repeat unit shown in the detail panel right below.
function _polymerBadgeHtml(pd, size, onClick, baseStyle, fallbackSmiles) {
  const abbrev = _POLYMER_BACKBONE_ABBREV[pd.backbone] || '~';
  // Abbreviation font scales smaller than the brackets so multi-char codes
  // (PAc, PMA, Cel) don't overflow the 44px cover. Single-char `~` keeps
  // the original size for legacy/unknown backbones.
  const abbrevFontPx = abbrev.length <= 1
    ? Math.round(size * 0.22)
    : Math.round(size * Math.max(0.14, 0.26 - abbrev.length * 0.025));
  // When we have a repeat-unit SMILES, expose it as a render target so the
  // detail-page filler (_renderPolymerRepeatUnits) upgrades this bracket to a
  // real structure. List/tooltip covers don't run the filler, so they keep the
  // lightweight `[abbrev]ₙ` shown here as the fallback.
  // Only larger covers (cards ~120px, detail preview 160px) become render
  // targets — the 44px table covers stay as the legible bracket glyph.
  const repeatSmiles = _polymerRepeatSmiles(pd, fallbackSmiles);
  // data-poly-smiles sits on the INNER target between the literal [ ] brackets,
  // so the filler swaps only the abbreviation for the structure and the [ ]ₙ
  // notation survives — matching the detail row. (Putting it on the outer div
  // would let innerHTML=svg wipe the brackets.)
  const dataAttr = (repeatSmiles && size >= 80) ? ` data-poly-smiles="${esc(repeatSmiles)}" data-poly-size="${Math.round(size * 0.62)}"` : '';
  return `<div ${onClick} style="${baseStyle};color:var(--dk-orange-fg, #c2410c);font-family:ui-monospace,monospace;font-size:${Math.round(size*0.34)}px;font-weight:300" title="${esc(pd.backbone || 'polymer')}"><span style="display:inline-flex;align-items:center;gap:1px;line-height:1"><span style="font-weight:300">[</span><span${dataAttr} style="font-size:${abbrevFontPx}px;margin:0 1px;font-weight:500">${esc(abbrev)}</span><span style="font-weight:300">]</span><sub style="font-size:${Math.round(size*0.16)}px;font-style:italic">n</sub></span></div>`;
}

// Compact fragrance pyramid — 3 stacked trapezoid rectangles, the
// recorded note position highlighted in red. At 44px reads as
// "fragrance" instantly even if you can't tell which note is active.
function _fragranceMiniPyramidHtml(note, size, onClick, baseStyle) {
  const lit = (which) => note === which ? '#dc2626' : '#fecaca';
  const inner = size - 8;
  const title = note ? `${esc(note)} note` : 'Fragrance — note unspecified';
  return `<div ${onClick} style="${baseStyle};padding:4px" title="${title}">
    <div style="display:flex;flex-direction:column;gap:1px;width:${inner}px">
      <div style="height:${Math.floor(inner/3.4)}px;width:40%;margin:0 auto;background:${lit('Top')};border-radius:1px"></div>
      <div style="height:${Math.floor(inner/3.4)}px;width:70%;margin:0 auto;background:${lit('Heart')};border-radius:1px"></div>
      <div style="height:${Math.floor(inner/3.4)}px;width:100%;background:${lit('Base')};border-radius:1px"></div>
    </div>
  </div>`;
}

function _ingFilterChipsHtml(field, values) {
  if (!values.length) return `<span style="color:var(--dk-faint, #94a3b8);font-size:12px;font-style:italic">none</span>`;
  return values.map(v => {
    const on = _ingFilters[field].has(v);
    const safe = escJsAttr(v);
    // Grade / function / supplier values are catalog names (fl-val keeps them out
    // of browser translation, 37z); State is a fixed list and translates.
    return `<button class="ing-filter-chip${on ? ' on' : ''}${field === 'state' ? '' : ' fl-val'}" onclick="toggleIngFilter('${field}','${safe}')">${esc(String(v))}</button>`;
  }).join('');
}

// Pictogram keys actually present somewhere in the ingredient library
function _distinctPictogramKeys() {
  const out = new Set();
  for (const ing of db.ingredients) (ing.safety?.pictograms || []).forEach(k => out.add(k));
  return [...out];
}

function _ingPictogramChipsHtml() {
  const present = _distinctPictogramKeys();
  if (!present.length) return `<span style="color:var(--dk-faint, #94a3b8);font-size:12px;font-style:italic">none on file</span>`;
  return present.map(k => {
    const on = _ingFilters.pictograms.has(k);
    const label = (typeof GHS_PICTOGRAMS !== 'undefined' && GHS_PICTOGRAMS[k]) ? GHS_PICTOGRAMS[k].label : k;
    const svg = (typeof ghsPictogramSvg === 'function') ? ghsPictogramSvg(k, 18) : '';
    return `<button class="ing-filter-chip ing-filter-chip-picto${on ? ' on' : ''}" onclick="toggleIngPictogramFilter('${k}')" title="${esc(label)}">
      <span class="picto-mini" aria-hidden="true">${svg}</span><span>${esc(label)}</span>
    </button>`;
  }).join('');
}

function _ingFilterRowHtml() {
  const grades    = _distinctIngValues('grade');
  const states    = _distinctIngValues('state');
  const funcs     = _distinctIngFunctions();
  const suppliers = _distinctIngValues('supplier');
  // Class chips: render the canonical 8-value enum so users can filter to
  // a class even when the library doesn't yet have anything in it. But
  // hide the whole group if *no* ingredient in the library carries an
  // ingredientClass — keeps the row uncluttered for legacy data.
  const hasAnyClass = _ingLibraryHas(i => !!i.ingredientClass);
  const hasAnySeq   = _ingLibraryHas(i => !!i.sequence?.raw);
  const hasAnyTax   = _ingLibraryHas(i => !!i.taxon?.scientificName || !!i.taxon?.ncbiId);
  const classChipsHtml = _ING_CLASS_VALUES.map(v => {
    const on = _ingFilters.class.has(v);
    return `<button class="ing-filter-chip${on ? ' on' : ''}" onclick="toggleIngFilter('class','${escJsAttr(v)}')" title="ingredientClass = ${esc(v)}">${esc(v)}</button>`;
  }).join('');
  const usedBtn = (val, label) =>
    `<button class="ing-filter-chip${_ingFilters.used === val ? ' on' : ''}" onclick="setIngUsedFilter('${val}')">${label}</button>`;
  const triBtn = (field, val, label) =>
    `<button class="ing-filter-chip${_ingFilters[field] === val ? ' on' : ''}" onclick="setIngTriFilter('${field}','${val}')">${label}</button>`;
  return `<div class="ing-filter-row" id="ing-filter-row" style="${_ingFilterRowVisible ? '' : 'display:none'}">
    <div class="ing-filter-group"><span class="ing-filter-label">Grade</span><div class="ing-filter-chips">${_ingFilterChipsHtml('grade', grades)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">State</span><div class="ing-filter-chips">${_ingFilterChipsHtml('state', states)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">Function</span><div class="ing-filter-chips">${_ingFilterChipsHtml('function', funcs)}</div></div>
    ${hasAnyClass ? `<div class="ing-filter-group"><span class="ing-filter-label">Class</span><div class="ing-filter-chips">${classChipsHtml}</div></div>` : ''}
    <div class="ing-filter-group"><span class="ing-filter-label">Supplier</span><div class="ing-filter-chips">${_ingFilterChipsHtml('supplier', suppliers)}</div></div>
    <div class="ing-filter-group"><span class="ing-filter-label">Safety pictograms</span><div class="ing-filter-chips">${_ingPictogramChipsHtml()}</div></div>
    ${(() => { const al = typeof flFrLibraryAllergens === 'function' ? flFrLibraryAllergens() : []; [..._ingFilters.frAllergen].forEach(n => { if (!al.includes(n)) al.push(n); });   // a picked one stays shown
      return al.length ? `<div class="ing-filter-group"><span class="ing-filter-label">Fragrance allergen</span><div class="ing-filter-chips">${_ingFilterChipsHtml('frAllergen', al)}</div></div>` : ''; })()}
    <div class="ing-filter-group"><span class="ing-filter-label">Used in formulas</span><div class="ing-filter-chips">${usedBtn('all','All')}${usedBtn('used','Used')}${usedBtn('unused','Unused')}</div></div>
    ${hasAnySeq ? `<div class="ing-filter-group"><span class="ing-filter-label">Sequence</span><div class="ing-filter-chips">${triBtn('hasSequence','all','Any')}${triBtn('hasSequence','yes','Has')}${triBtn('hasSequence','no','None')}</div></div>` : ''}
    ${hasAnyTax ? `<div class="ing-filter-group"><span class="ing-filter-label">Taxon</span><div class="ing-filter-chips">${triBtn('hasTaxon','all','Any')}${triBtn('hasTaxon','yes','Has')}${triBtn('hasTaxon','no','None')}</div></div>` : ''}
    <div class="ing-filter-group" style="margin-left:auto"><button class="btn btn-secondary btn-sm" onclick="clearIngFilters()">× Clear all</button></div>
  </div>`;
}

function renderIngredients() {
  // A view asked for in the nav params (the AI's open_list, a hand-off) is applied and saved once; the toggle itself
  // redraws in place (setXViewMode), so Back never replays a view.
  if (_currentParams?.viewMode) {
    let _vm = _currentParams.viewMode === 'card' ? 'cards' : _currentParams.viewMode;   // migrate legacy 'card'
    _ingViewMode = (_vm === 'cards' || _vm === 'table' || _vm === 'group') ? _vm : 'group';
    saveViewPref('formlab_ing_view_mode', _ingViewMode);
    // Applied once (an asked-for view: the AI's open_list, a hand-off), then dropped from the page's params, so its
    // history entry never carries a view to replay on Back (Jun, 30 Oct).
    const { viewMode: _vmDone, ...rest } = _currentParams; _currentParams = rest;
  }
  _updateIngHeaderCount(db.ingredients.length);   // page title carries the count now
  // Backfill button only renders when there's actual work to do — i.e.
  // some ingredient has a SMILES but no InChIKey yet. Hiding the button
  // when the library is already keyed keeps the toolbar uncluttered.
  const _ingBackfillCount = (db.ingredients || []).filter(i =>
    i && !i._trashed && i.smiles && !i.inchiKey
  ).length;
  const _ingBackfillItem = _ingBackfillCount > 0
    ? `<button onclick="_closeAllCardKebabs();batchComputeInChIKeys()" title="Computes the InChIKey for every ingredient with a SMILES and no key yet.">${ICON.molecule} Compute InChIKeys (${_ingBackfillCount})</button>`
    : '';
  // Substructure search — only useful when the library has at least a few
  // ingredients with SMILES (otherwise nothing to match against). Threshold of
  // 5 keeps the menu from offering a dead action for fresh libraries.
  const _ingSmilesCount = (db.ingredients || []).filter(i => i && !i._trashed && i.smiles).length;
  const _ingSubstructItem = _ingSmilesCount >= 5
    ? `<button onclick="_closeAllCardKebabs();openSubstructureSearch()" title="Find ingredients whose structure contains a SMARTS pattern (all phenols, all carboxylic acids).">${ICON.molecule} Substructure search…</button>`
    : '';
  // The "⋯" menu is the catch-all for secondary actions. It ALWAYS renders
  // because it now hosts the column/card-field picker (the old toolbar cogwheel),
  // which is always relevant; the two RDKit batch ops are appended only when
  // available (backfill work exists, or ≥5 SMILES to search). Anchored to
  // #ing-more-btn so the col-picker popup opens beneath the trigger.
  const _ingColsView = (_ingViewMode === 'cards' || _ingViewMode === 'group') ? 'ingredients-cards' : 'ingredients';
  const _ingColsLabel = (_ingViewMode === 'cards' || _ingViewMode === 'group') ? 'Card fields' : 'Columns';
  const _ingColsItem = `<button onclick="_closeAllCardKebabs();openColPicker('${_ingColsView}', document.getElementById('ing-more-btn'))" title="Choose which ${_ingColsLabel === 'Card fields' ? 'fields show on each card' : 'table columns are visible'}"><img class="svg-icon" src="icns-svg/actions/cogwheel.svg?v=647f3cf745" alt=""> ${_ingColsLabel}…</button>`;
  // Group controls (Group by + Column order) render inline in the toolbar now
  // (see `groupSelector` below), not in this menu.
  // Mobile only: Import / Export fold into this same ⋯ menu as inline-expand
  // accordions (so there's a single dropdown, no nested dots). Hidden on desktop
  // via CSS, where the separate Import ▾ / Export ▾ top-bar buttons show instead.
  const _ingMoreMobile = `
    <div class="ing-more-mobile">
      <div class="more-acc">
        <button class="more-acc-head" onclick="toggleMoreAcc(this)">${ICON.upload} Import <span class="fl-tri fl-tri-right more-acc-caret"></span></button>
        <div class="more-acc-sub">
          <button onclick="_closeAllCardKebabs();openIngredientExamplesPicker()">⊞ Example ingredients…</button>
          <button onclick="_closeAllCardKebabs();openCsvImportModal()">Import ingredients (Excel, CSV)…</button>
          <button onclick="_closeAllCardKebabs();openPriceImportModal()">Import prices (CSV)…</button>
          <button onclick="_closeAllCardKebabs();openErpPriceSyncModal()">ERP price sync…</button>
        </div>
      </div>
      <div class="more-acc">
        <button class="more-acc-head" onclick="toggleMoreAcc(this)">${ICON.export} Export <span class="fl-tri fl-tri-right more-acc-caret"></span></button>
        <div class="more-acc-sub">
          <button onclick="_closeAllCardKebabs();exportTableCSV('ing-table','ingredients')">CSV (.csv)</button>
          <button onclick="_closeAllCardKebabs();exportTableXLSX('ing-table','ingredients')">Excel (.xlsx)${typeof flXlsxLockHtml === 'function' ? flXlsxLockHtml() : ''}</button>
          <button onclick="_closeAllCardKebabs();printIngredientsView()">Print / PDF…</button>
        </div>
      </div>
    </div>`;
  // Columns/Card-fields now has its own cogwheel button in the toolbar (right of
  // Sort) on desktop, so inside the ⋯ menu it's MOBILE-ONLY (wrapped so CSS hides
  // it on desktop). On desktop the ⋯ therefore only carries the chemistry ops —
  // and if none are available it has nothing to show, so we hide it on desktop.
  const _ingColsItemMobile = `<div class="ing-more-mobile">${_ingColsItem}</div>`;
  const _ingMoreItems = `${_ingBackfillItem}${_ingSubstructItem}${_ingColsItemMobile}${_ingMoreMobile}`;
  const _ingMoreDesktopEmpty = !_ingBackfillItem && !_ingSubstructItem;
  const _ingChemMenu = `<span class="card-kebab-wrap${_ingMoreDesktopEmpty ? ' ing-more-mobileonly' : ''}" style="position:static;display:inline-flex">
        <button id="ing-more-btn" class="btn btn-secondary btn-icon-sq" onclick="_toggleCardKebab(this)" title="More: chemistry tools and (on phones) columns / import / export" aria-label="More options"><svg class="svg-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" style="vertical-align:-3px"><circle cx="3" cy="8" r="1.5" fill="currentColor"/><circle cx="8" cy="8" r="1.5" fill="currentColor"/><circle cx="13" cy="8" r="1.5" fill="currentColor"/></svg></button>
        <div class="card-kebab-menu">${_ingMoreItems}</div>
      </span>`;
  // Topbar order is intentional — left to right:
  //   1. Chemistry batch ops (RDKit-driven) — one "⋯" menu; only present when
  //      an op is available.
  //   2. Bulk ingest — ONE "Import ▾" dropdown (CSV / prices / ERP feed).
  //   3. "Export ▾" dropdown (CSV / Excel / PDF) — sits right of Import, same
  //      top-bar button style (built via the shared lsExportMenuHtml).
  //   4. Paste (copy/paste) button, when available.
  //   5. Primary CTA (rightmost): + Ingredient
  // The menus reuse the card-kebab dropdown plumbing (_toggleCardKebab + the
  // global outside-click/scroll close + fixed-position placement); the wrap's
  // absolute corner positioning is overridden to inline-flow for the toolbar.
  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.f4300c0c0f", { defaultValue: "{{p0}} <button class=\"btn btn-secondary ing-examples-btn\" data-tour=\"ingredients.examples\" onclick=\"openIngredientExamplesPicker()\" title=\"Import common raw materials from a curated list. Pro: starter sets and ✦ Suggest pick them for your product.\"><span class=\"fl-panels\" aria-hidden=\"true\"></span> Examples</button> {{p1}} {{p2}} <button class=\"btn btn-primary\" data-tour=\"ingredients.new\" onclick=\"openIngredientModal()\" title=\"Add Ingredient\" aria-label=\"Add Ingredient\">+<span class=\"ing-add-label\"> Ingredient</span></button>", p0: _ingChemMenu, p1: typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'ing-table', csvFilename: 'ingredients', pdfOnclick: 'printIngredientsView()', btnClass: 'btn btn-secondary', wrapClass: 'ing-topbar-dd',
      importTitle: 'Bring data in (spreadsheets, prices, ERP feed) or take the current view out (CSV, Excel, PDF)',
      importItems: `
        <button onclick="_closeAllCardKebabs();openCsvImportModal()" title="Paste from Excel or upload a CSV file">${ICON.upload} Import ingredients (Excel, CSV)…</button>
        <button onclick="_closeAllCardKebabs();openPriceImportModal()" title="Bulk-update ingredient prices from a CSV file: paste or upload, auto-detects delimiter, EU decimals, preamble rows, and column names">${ICON.upload} Import prices (CSV)…</button>
        <button onclick="_closeAllCardKebabs();openErpPriceSyncModal()" title="Pull ingredient prices from a configured ERP JSON feed (URL configured inside the dialog)">${ICON.sync} ERP price sync…</button>` }) : '', p2: typeof flPasteBtnHtml === 'function' ? flPasteBtnHtml('ingredient', 'ingredient') : '' }) : (`
    ${_ingChemMenu}
    <button class="btn btn-secondary ing-examples-btn" data-tour="ingredients.examples" onclick="openIngredientExamplesPicker()" title="Import common raw materials from a curated list. Pro: starter sets and ✦ Suggest pick them for your product."><span class="fl-panels" aria-hidden="true"></span> Examples</button>
    ${typeof lsExportMenuHtml === 'function' ? lsExportMenuHtml({ tableId: 'ing-table', csvFilename: 'ingredients', pdfOnclick: 'printIngredientsView()', btnClass: 'btn btn-secondary', wrapClass: 'ing-topbar-dd',
      importTitle: 'Bring data in (spreadsheets, prices, ERP feed) or take the current view out (CSV, Excel, PDF)',
      importItems: `
        <button onclick="_closeAllCardKebabs();openCsvImportModal()" title="Paste from Excel or upload a CSV file">${ICON.upload} Import ingredients (Excel, CSV)…</button>
        <button onclick="_closeAllCardKebabs();openPriceImportModal()" title="Bulk-update ingredient prices from a CSV file: paste or upload, auto-detects delimiter, EU decimals, preamble rows, and column names">${ICON.upload} Import prices (CSV)…</button>
        <button onclick="_closeAllCardKebabs();openErpPriceSyncModal()" title="Pull ingredient prices from a configured ERP JSON feed (URL configured inside the dialog)">${ICON.sync} ERP price sync…</button>` }) : ''}
    ${typeof flPasteBtnHtml === 'function' ? flPasteBtnHtml('ingredient', 'ingredient') : ''}
    <button class="btn btn-primary" data-tour="ingredients.new" onclick="openIngredientModal()" title="Add Ingredient" aria-label="Add Ingredient">+<span class="ing-add-label"> Ingredient</span></button>`));
  const activeCount = _ingActiveFilterCount();
  const viewToggle = lsViewToggleHtml(_ingViewMode, 'setIngViewMode');
  // Group controls (group-by + column-order) now live in the ⋯ menu, so the
  // toolbar row stays clean: Search · view switcher · Filter · Sort.
  // Group mode: inline Group-by + Column-order selects, placed in the toolbar
  // after the view switcher (and before the table). Wrapped so CSS can lay them
  // out / move them on small screens.
  const groupSelector = _ingViewMode === 'group'
    ? `<span class="ing-group-ctl">${lsGroupFieldHtml(_ING_GROUP_OPTIONS, _ingGroupField, 'setIngGroupField', 'Grouped by: ')}${lsGroupColSortHtml(_ingGroupColumnSort, 'setIngGroupColumnSort')}</span>`
    : '';
  const _initialSorted = _sortIngredients(db.ingredients);
  document.getElementById('content').innerHTML = `
    <div class="card list-card">
      <div class="card-header">
        <div class="ing-toolbar" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;flex:1">
          <span class="ing-search-wrap"><input id="ing-search" type="text" placeholder="Search & filter" oninput="flFilterDebounced('ing', filterIngredients)" title="Free-text search across name / CAS / supplier / hazard / lot number, OR a smart query." /><button type="button" class="ing-search-clear" onclick="_sfClear('ing-search')" title="Clear search" aria-label="Clear search">✕</button><button type="button" class="ing-search-info" aria-label="Search and filter help" onmouseenter="_ingSearchInfoEnter(this)" onmouseleave="_ingSearchInfoHide()" onclick="_ingSearchInfoToggle(this)"><span class="fl-info" aria-hidden="true" style="width:15px;height:15px"></span></button></span>
          ${groupSelector}
          <button id="ing-fav-toggle" type="button" class="btn btn-secondary btn-sm${_ingFavOnly ? ' btn-active' : ''}" onclick="toggleIngFavOnly()" title="Show only favorited ingredients" aria-label="Favorites only" aria-pressed="${_ingFavOnly}">${_ingFavOnly ? '★' : '☆'}</button>
          ${viewToggle}
          <button id="ing-filter-toggle" class="btn btn-secondary btn-sm ing-filter-btn" onclick="toggleIngFilterRow()" title="Show filters" aria-label="Filter">
            ${ICON.funnel}${activeCount ? ` <span class="ing-filter-badge">${activeCount}</span>` : ''}
          </button>
          ${_ingredientsToolbarHtml()}
        </div>
      </div>
      <div id="ing-search-status" style="display:none"></div>
      <div id="ing-bulk-bar-wrap" style="display:${_ingViewMode==='table'?'':'none'}">${_bulkBarHtml('ing-tbody','bulkDeleteIngredients()',
        '<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="ingBulkCompare()" title="Compare the selected ingredients side by side: identity, cost, physical, safety and regulatory fields, with differences highlighted">⇄ Compare</button>'
        + '<button class="btn btn-secondary btn-sm" onclick="asmDoeGenFactorsFromIngredients(getBulkSelected(_ingBulkRegion()))" title="Use these ingredients as DOE factors; opens the DOE Matrix → Generate to design a new batch of runs that varies them"><span class="fl-ar fl-ar-ne" aria-hidden="true"></span> Use as DOE factors</button>'
        + bulkExportMenuHtml([
          { icon: (typeof ICON!=="undefined"?ICON.barcode:""), label: 'Export as Labels', onclick: "openLabelPrintModal('ingredient', getBulkSelected(_ingBulkRegion()))" },
          { icon: '<img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt="">', label: 'Export as PDF', onclick: "printIngredientsSelected()" },
          { icon: (typeof ICON!=="undefined"?ICON.export:""), label: 'Share as file', onclick: "flExportSelected('ingredient', _ingBulkRegion())" }
        ])
      )}</div>
      <div id="ing-cards-bulk-bar-wrap" style="display:${_ingViewMode!=='table'?'':'none'}">${_bulkBarHtml('ing-visual-region','bulkDeleteIngredients()',
        '<button class="btn btn-primary fl-viewer-ok btn-sm" onclick="ingBulkCompare()" title="Compare the selected ingredients side by side: identity, cost, physical, safety and regulatory fields, with differences highlighted">⇄ Compare</button>'
        + '<button class="btn btn-secondary btn-sm" onclick="asmDoeGenFactorsFromIngredients(getBulkSelected(_ingBulkRegion()))" title="Use these ingredients as DOE factors; opens the DOE Matrix → Generate to design a new batch of runs that varies them"><span class="fl-ar fl-ar-ne" aria-hidden="true"></span> Use as DOE factors</button>'
        + bulkExportMenuHtml([
          { icon: (typeof ICON!=="undefined"?ICON.barcode:""), label: 'Export as Labels', onclick: "openLabelPrintModal('ingredient', getBulkSelected(_ingBulkRegion()))" },
          { icon: '<img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt="">', label: 'Export as PDF', onclick: "printIngredientsSelected()" },
          { icon: (typeof ICON!=="undefined"?ICON.export:""), label: 'Share as file', onclick: "flExportSelected('ingredient', _ingBulkRegion())" }
        ])
      )}</div>
      <div id="ing-table-region" style="display:${_ingViewMode==='table'?'':'none'}">${_renderIngTableHtml(_initialSorted)}</div>
      <div id="ing-visual-region" style="display:${_ingViewMode==='table'?'none':''}">${_ingViewMode==='table'?'':_renderIngVisualContent(_initialSorted)}</div>
    </div>
  `;
  // Restore persistent search + chip filter state so navigating away
  // and back doesn't reset the visible rows.
  const _searchInput = document.getElementById('ing-search');
  if (_searchInput && _ingSearchQuery) _searchInput.value = _ingSearchQuery;
  if (_ingSearchQuery || _ingActiveFilterCount() || _ingFavOnly) filterIngredients();

  requestAnimationFrame(() => {
    applyColConfig('ing-table','ingredients');
    _stripeIngRows();
    if (typeof flFitChips === 'function') flFitChips(document.getElementById('ing-table'));
    _restoreUsedInExpand();
    // A restored selection renders its checkboxes pre-checked, but nothing has
    // fired a change event — so surface the bulk bar for it (Formulas does the
    // same in its own render rAF). Without this you'd come back to ticked rows
    // and no bar to act on them.
    if (typeof _bulkUpdateBar === 'function') _bulkUpdateBar(_ingBulkRegion());
    // Upgrade polymer card covers (≥80px) to real repeat-unit structures.
    _renderPolymerRepeatUnits();
  });
}

// Renders the cards/group visual (non-table) region. The table is rendered
// separately and kept in the DOM (hidden in cards/group mode) so the
// toolbar's Sort / CSV / PDF / Columns actions keep working.
// The bulk-select container currently in view. Cards and Group both render into
// #ing-visual-region, so one helper covers all three view modes; the shared bulk
// engine is container-agnostic so nothing else needs to change.
function _ingBulkRegion() { return _ingViewMode === 'table' ? 'ing-tbody' : 'ing-visual-region'; }

// ---- Compare selected ingredients (multi-select → field matrix) -------------
// Mirrors the Test Method / Test Panel comparisons: rows = fields, columns =
// the selected ingredients, cells that differ from the first column highlighted.
// The point is substitution — putting two candidate raw materials side by side
// to see where they actually diverge (cost, solids, HLB, hazard, regulatory)
// rather than eyeballing two detail pages.
//
// Three sections are built from the DATA rather than a fixed list, because
// ingredients are not uniform: class-specific details (polymer / surfactant /
// pigment / sequence / extract), regulatory jurisdictions, and user-defined
// custom fields all vary per record. Each unions the keys present across the
// selection so a field only one ingredient carries still shows up as a gap.
const _ING_COMPARE_MAX = 8;   // beyond this the matrix stops being legible
let _ingCompareDiffOnly = false;
let _ingCompareList = [];
let _ingCompareNote = '';

function ingBulkCompare(idsArg) {
  // idsArg lets a caller (e.g. the AI assistant) seed the comparison directly;
  // otherwise read the current multi-select.
  const ids = (Array.isArray(idsArg) && idsArg.length) ? idsArg
    : ((typeof getBulkSelected === 'function') ? getBulkSelected(_ingBulkRegion()) : []);
  let ings = ids.map(id => (db.ingredients || []).find(x => x.id === id)).filter(Boolean);
  if (ings.length < 2) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.626a2a10c9", { defaultValue: "Select at least 2 ingredients to compare." }) : ('Select at least 2 ingredients to compare.'))); return; }
  _ingCompareNote = '';
  if (ings.length > _ING_COMPARE_MAX) { _ingCompareNote = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.825f6deaeb", { defaultValue: "Showing the first {{p0}} of {{p1}} selected.", p0: _ING_COMPARE_MAX, p1: ings.length }) : (`Showing the first ${_ING_COMPARE_MAX} of ${ings.length} selected.`)); ings = ings.slice(0, _ING_COMPARE_MAX); }
  _ingCompareList = ings;
  _ingCompareDiffOnly = false;
  _ingRenderCompareOverlay();
}

// Cost normalised to display currency per kg, so two ingredients priced in
// different units (or currencies) are actually comparable.
function _ingCmpCostPerKg(ing) {
  if (typeof costPerKgInOwnCurrency !== 'function') return '';
  const v = costPerKgInOwnCurrency(ing.cost, ing.density, ing.densityUnit, ing.unitMass);
  if (v == null || !isFinite(v)) return '';
  const ccy = (ing.cost && ing.cost.currency) || (typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : 'USD');
  return `${ccy} ${(+v).toFixed(2)} / kg`;
}

function _ingCompareSections(ings) {
  const row = (label, fn) => {
    const raw = ings.map(i => { let v; try { v = fn(i); } catch (_) { v = ''; } return String(v == null ? '' : v).trim(); });
    return { label, raw, vals: raw.map(v => v === '' ? '—' : v) };
  };
  // Union of keys across a per-class sub-object, in first-seen order.
  const unionRows = (getObj, labelFor) => {
    const keys = [];
    ings.forEach(i => { const o = getObj(i) || {}; Object.keys(o).forEach(k => { if (!keys.includes(k)) keys.push(k); }); });
    return keys.map(k => row(labelFor ? labelFor(k) : k, i => { const o = getObj(i) || {}; return o[k]; }));
  };
  const classDetails = i => Object.assign({},
    i.polymerDetails, i.surfactantDetails, i.pigmentDetails,
    i.sequenceDetails, i.extractDetails, i.fragranceDetails);
  // Chemistry keys that title-casing would mangle ("Pdi") or leave ambiguous
  // next to the top-level Molecular weight row ("Mn"/"Mw").
  const KEY_LABELS = {
    mn: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.e6aecf641b", { defaultValue: "Mn (number-average MW)" }) : ('Mn (number-average MW)')), mw: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.ffff5d1cbf", { defaultValue: "Mw (weight-average MW)" }) : ('Mw (weight-average MW)')), pdi: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.88b5fc0a4a", { defaultValue: "PDI (polydispersity)" }) : ('PDI (polydispersity)')),
    hlb: 'HLB', cmc: 'CMC', ph: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.f23fd40805", { defaultValue: "pH" }) : ('pH')), tg: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.0f6b66be6c", { defaultValue: "Tg" }) : ('Tg')), cas: 'CAS', inci: 'INCI', iodineValue: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.639280cb30", { defaultValue: "Iodine value" }) : ('Iodine value')),
  };
  const titleCase = k => KEY_LABELS[String(k).toLowerCase()]
    || String(k).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());

  const usedIn = i => (db.formulations || []).filter(f => (f.composition || []).some(c => c.ingredientId === i.id)).length;
  // Multi-source ingredients: every approved source, primary first (★), with a
  // non-qualified status flagged — so a supplier difference between two
  // ingredients is visible even when their PRIMARY happens to match.
  const _ingCmpSources = i => {
    const list = (typeof ingSources === 'function') ? ingSources(i) : [];
    if (!list.length) return i.supplier || '';
    const sorted = [...list].sort((a, b) => (b.primary ? 1 : 0) - (a.primary ? 1 : 0));
    return sorted.map(s => {
      const lbl = (typeof sourceLabel === 'function' ? sourceLabel(s) : s.supplier) || '—';
      return lbl + (s.primary ? ' ★' : '') + (s.status && s.status !== 'qualified' ? ` (${s.status})` : '');
    }).join('; ');
  };

  // Regulatory: one row per jurisdiction seen anywhere in the selection, so a
  // jurisdiction only one ingredient has been checked against reads as a gap
  // on the others rather than vanishing.
  const juris = [];
  ings.forEach(i => (i.regulatory || []).forEach(r => { const j = (r.jurisdiction || '').trim(); if (j && !juris.includes(j)) juris.push(j); }));
  const regRows = juris.map(j => row(j, i => {
    const e = (i.regulatory || []).find(r => (r.jurisdiction || '').trim() === j);
    return e ? (e.status || '') + (e.note ? ` — ${e.note}` : '') : '';
  }));

  // Custom fields: union by name, value + unit. Case-INSENSITIVE union — an
  // "INCI" field on one ingredient and an "inci" field on another are the same
  // field with inconsistent casing (real data has both, and titleCase() maps
  // them to the identical label anyway), so folding them collapses what used to
  // render as two identical "INCI" rows into one. Keep the first-seen spelling
  // for display (titleCase normalizes it); look values up case-insensitively.
  const cfNames = []; const cfSeen = new Set();
  ings.forEach(i => (i.customFields || []).forEach(c => {
    const n = (c.name || '').trim(); if (!n) return;
    const key = n.toLowerCase();
    if (!cfSeen.has(key)) { cfSeen.add(key); cfNames.push(n); }
  }));
  const cfRows = cfNames.map(n => row(titleCase(n), i => {
    const c = (i.customFields || []).find(x => (x.name || '').trim().toLowerCase() === n.toLowerCase());
    return c ? [c.value, c.unit].filter(v => v !== '' && v != null).join(' ') : '';
  }));

  const sections = [
    { title: 'Identity', rows: [
      row('Class', i => i.ingredientClass || 'small-molecule'),
      row('Function', i => i.function),
      row('Grade', i => i.grade),
      row('Physical state', i => i.state),
      row('CAS', i => i.cas),
      row('Molecular weight', i => i.mw),
      row('Purity (% active)', i => i.purity != null && i.purity !== '' ? `${i.purity}%` : ''),
    ] },
    { title: 'Commercial', rows: [
      row('Supplier', _ingCmpSources),
      ...((typeof flCostHidden === 'function' && flCostHidden()) ? [] : [   // 0267: no prices for a Viewer with cost hidden
      row('Cost / kg', _ingCmpCostPerKg),
      row('Cost (as entered)', i => i.cost && i.cost.value !== '' && i.cost.value != null
        ? `${i.cost.currency || ''} ${i.cost.value} / ${i.cost.unit || 'kg'}`.trim() : '')]),
      row('Stock on hand', i => i.stockOnHand != null && i.stockOnHand !== '' ? `${i.stockOnHand} ${i.stockUnit || ''}`.trim() : ''),
      row('Reorder at', i => i.reorderThreshold != null && i.reorderThreshold !== '' ? `${i.reorderThreshold} ${i.stockUnit || ''}`.trim() : ''),
      row('Storage', i => i.storage),
    ] },
    { title: 'Physical', rows: [
      row('Density', i => i.density ? `${i.density} ${i.densityUnit || 'g/mL'}` : ''),
      row('Glass transition (Tg)', i => { const t = i.tg != null && i.tg !== '' ? i.tg : (i.polymerDetails || {}).tg; return (t == null || t === '') ? '' : `${t} °C`; }),
    ] },
  ];
  const cd = unionRows(classDetails, titleCase).filter(r => r.label.toLowerCase() !== 'tg');
  if (cd.length) sections.push({ title: 'Class details', rows: cd });
  sections.push({ title: 'Safety (GHS)', rows: [
    row('Signal word', i => (typeof ghsSignalWordOf === 'function' ? ghsSignalWordOf(i.safety) : (i.safety || {}).signalWord)),
    row('Pictograms', i => ((i.safety || {}).pictograms || []).join(', ')),
    row('Hazard statements', i => ((i.safety || {}).hazardStatements || []).join(', ')),
    row('Precautionary statements', i => ((i.safety || {}).precautionaryStatements || []).join(', ')),
  ] });
  if (regRows.length) sections.push({ title: 'Regulatory', rows: regRows });
  if (cfRows.length) sections.push({ title: 'Custom fields', rows: cfRows });
  sections.push({ title: 'Usage', rows: [
    row('Used in formulas', i => String(usedIn(i))),
    row('Notes', i => i.notes),
  ] });
  return sections;
}

function _ingRenderCompareOverlay() {
  const ings = _ingCompareList;
  if (!ings || ings.length < 2) return;
  const sections = _ingCompareSections(ings);
  const isDiff = r => r.raw.some(v => v !== r.raw[0]);
  const nDiff = sections.reduce((a, s) => a + s.rows.filter(isDiff).length, 0);

  if (typeof flCompareSetSpec === 'function') {
    flCompareSetSpec({
      kind: 'ingredients', title: 'Compare Ingredients', filename: 'ingredient-comparison',
      diffOnly: _ingCompareDiffOnly,
      columns: ings.map(i => ({ name: i.name || '', uid: i.uid || '' })),
      sections: sections.map(sec => ({ title: sec.title,
        // Export copy: the on-screen primary-source ★ becomes the word "(primary)"
        // so a spreadsheet filter/sort never depends on a symbol glyph.
        rows: sec.rows.filter(r => !_ingCompareDiffOnly || isDiff(r)).map(r => ({ label: r.label, vals: r.vals.map(v => String(v).replace(/ ★/g, ' (primary)')) })) }))
        .filter(sec => sec.rows.length),
    });
  }

  const prev = document.getElementById('ing-compare-overlay');
  if (prev) prev.remove();
  const ov = document.createElement('div');
  ov.id = 'ing-compare-overlay';
  ov.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,0.55);display:flex;flex-direction:column';
  ov.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.deb732fdb1", { defaultValue: "<div style=\"display:flex;align-items:center;gap:12px;padding:11px 16px;background:#0f172a;color:#fff;flex-shrink:0\"> <span style=\"font-weight:600;font-size:13.5px\">Compare Ingredients ({{p0}})</span> <label style=\"display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dk-dim, #cbd5e1);cursor:pointer;user-select:none\"> <input type=\"checkbox\" id=\"ing-compare-diffonly\" {{p1}} onchange=\"_ingCompareDiffOnly=this.checked;_ingRenderCompareOverlay()\" style=\"width:14px;height:14px\"> Differences only{{p2}} </label> {{p3}} <span style=\"flex:1\"></span> {{p4}} <button class=\"btn btn-secondary btn-sm\" id=\"ing-compare-close\">✕ Close</button> </div> <div style=\"flex:1;min-height:0;padding:16px;overflow:hidden;display:flex;justify-content:center\"> <div style=\"background:var(--dk-surface, #fff);border-radius:8px;box-shadow:0 6px 30px rgba(0,0,0,0.3);max-width:100%;max-height:100%;align-self:flex-start;overflow:auto\"> {{p5}} </div> </div>", p0: ings.length, p1: _ingCompareDiffOnly ? 'checked' : '', p2: nDiff ? ` <span style="color:#93c5fd">(${nDiff})</span>` : '', p3: _ingCompareNote ? `<span style="font-size:11.5px;color:#93c5fd">${esc(_ingCompareNote)}</span>` : '', p4: typeof flCompareExportMenuHtml === 'function' ? flCompareExportMenuHtml() : '', p5: flCompareMatrixHtml({ cols: ings.map(i => ({ name: i.name, uid: i.uid })), sections, diffOnly: _ingCompareDiffOnly, emptyText: 'No differences — every field matches across the selected ingredients.' }) }) : (`
    <div style="display:flex;align-items:center;gap:12px;padding:11px 16px;background:#0f172a;color:#fff;flex-shrink:0">
      <span style="font-weight:600;font-size:13.5px">Compare Ingredients (${ings.length})</span>
      <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dk-dim, #cbd5e1);cursor:pointer;user-select:none">
        <input type="checkbox" id="ing-compare-diffonly" ${_ingCompareDiffOnly ? 'checked' : ''} onchange="_ingCompareDiffOnly=this.checked;_ingRenderCompareOverlay()" style="width:14px;height:14px">
        Differences only${nDiff ? ` <span style="color:#93c5fd">(${nDiff})</span>` : ''}
      </label>
      ${_ingCompareNote ? `<span style="font-size:11.5px;color:#93c5fd">${esc(_ingCompareNote)}</span>` : ''}
      <span style="flex:1"></span>
      ${typeof flCompareExportMenuHtml === 'function' ? flCompareExportMenuHtml() : ''}
      <button class="btn btn-secondary btn-sm" id="ing-compare-close">✕ Close</button>
    </div>
    <div style="flex:1;min-height:0;padding:16px;overflow:hidden;display:flex;justify-content:center">
      <div style="background:var(--dk-surface, #fff);border-radius:8px;box-shadow:0 6px 30px rgba(0,0,0,0.3);max-width:100%;max-height:100%;align-self:flex-start;overflow:auto">
        ${flCompareMatrixHtml({ cols: ings.map(i => ({ name: i.name, uid: i.uid })), sections, diffOnly: _ingCompareDiffOnly, emptyText: 'No differences — every field matches across the selected ingredients.' })}
      </div>
    </div>`));
  document.body.appendChild(ov);
  const close = () => { if (typeof flCompareCloseMenus === 'function') flCompareCloseMenus(); ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  ov.querySelector('#ing-compare-close').onclick = close;
  ov.addEventListener('click', e => { if (e.target === ov) close(); });
}

// Selection survives navigation (pick 3 → Send to DOE → come back → still picked),
// matching how Formulas keeps _fCompareIds. Ingredients had no persisted array at
// all, so even TABLE view dropped the selection on return. Hooks keep it in sync
// from whichever container is active.
let _ingSelectedIds = [];
if (typeof registerBulkSelHook === 'function') {
  registerBulkSelHook('ing-tbody',         ids => { _ingSelectedIds = ids.slice(); });
  registerBulkSelHook('ing-visual-region', ids => { _ingSelectedIds = ids.slice(); });
}

function _renderIngVisualContent(list) {
  if (_ingViewMode === 'cards' || _ingViewMode === 'card') return _renderIngCardsHtml(list);
  if (_ingViewMode === 'group') return _ingGroupsMostlySingles(list) ? _renderIngCardsHtml(list) : _renderIngGroupsHtml(list, _ingGroupField);
  return '';
}
// The default grouping, untouched, on a small library where nearly every group holds one card (dogfood 15 Dec: ten
// food ingredients made ten one-item Function groups): shown as cards until the library fills in or a group is picked.
function _ingGroupsMostlySingles(list) {
  let saved = null; try { saved = localStorage.getItem('formlab_ing_group_field') || localStorage.getItem('formlab_ing_view_mode'); } catch (_) {}
  if (saved || _ingGroupField !== 'function' || !Array.isArray(list) || list.length < 4 || list.length > 40) return false;
  const keys = new Set(list.map(i => String((i && i.function) || '').split('|')[0].trim().toLowerCase()));
  return keys.size >= list.length * 0.7;
}

// Toolbar for the Ingredients view: Sort + the column/card-field cogwheel
// (right of Sort, desktop-only — on phones it folds into the ⋯ menu). Export ▾
// lives in the top action bar.
function _ingredientsToolbarHtml() {
  const colsView = (_ingViewMode === 'cards' || _ingViewMode === 'group') ? 'ingredients-cards' : 'ingredients';
  const colsLabel = (_ingViewMode === 'cards' || _ingViewMode === 'group') ? 'Card fields' : 'Columns';
  const fieldsBtn = `<span class="ing-cols-btn">${colsBtn(colsView, colsLabel, true)}</span>`;
  return lsListToolbarHtml({
    view: 'ingredients',
    tableId: 'ing-table',
    csvFilename: 'ingredients',
    pdfOnclick: 'printIngredientsView()',
    fieldsBtn,           // cogwheel, right of Sort (desktop; hidden on phones)
    exportMenu: false,   // Export ▾ lives in the top action bar now (next to Import)
    compact: true,
  });
}

// PDF export of just the bulk-selected rows. Lives on the bulk bar
// next to "Labels" and "Delete Selected" so it only surfaces when
// the user has actively picked a subset. Mirrors the "CSV just these"
// pattern from DOE Matrix (commit 5e6b... task #86).
//
// Implementation: walk the live #ing-table tbody, collect rows whose
// dataset.rowId is in the selection set, build a print window with
// just those rows + the current visible headers. Reuses the same
// CSS as printTable() for consistent styling.
function printIngredientsSelected() {
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a PDF of selected ingredients')) return;   // what members can take out (0114)
  // Selection comes from whichever region is showing; the row WALK below still
  // uses #ing-table, which stays in the DOM (hidden) in cards/group mode.
  const selected = getBulkSelected(_ingBulkRegion());
  if (!selected.length) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.52b607a92c", { defaultValue: "Select at least one ingredient first." }) : ('Select at least one ingredient first.')));
    return;
  }
  const selectedSet = new Set(selected);
  const table = document.getElementById('ing-table');
  if (!table) return;
  // Headers: same visibility rules as getTableData — first thead tr,
  // skip checkbox / actions / hidden columns.
  const headerRow = table.querySelector('thead tr');
  const allThs = headerRow ? Array.from(headerRow.children).filter(el => el.tagName === 'TH') : [];
  const skipKeys = new Set(['actions','expand','_actions']);
  const visible = allThs
    .map((th, i) => ({ th, i, col: th.dataset.col }))
    .filter(({ th, col }) => col && th.style.display !== 'none' && !skipKeys.has(col));
  const headers = visible.map(({ th }) => th.textContent.replace(/[↑↓↕⠿]/g, '').trim());
  // Rows: only those whose data-row-id matches the selection.
  const rows = [];
  table.querySelectorAll('tbody tr[data-row-id]').forEach(tr => {
    if (!selectedSet.has(tr.dataset.rowId)) return;
    const tds = Array.from(tr.children);
    if (!tds.length) return;
    const cells = visible.map(({ i }) => (tds[i]?.textContent || '').trim().replace(/\s+/g, ' '));
    if (cells.some(c => c)) rows.push(cells);
  });
  if (!rows.length) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.56e695a045", { defaultValue: "No selected rows in the visible table — switch to Table view first." }) : ('No selected rows in the visible table — switch to Table view first.')));
    return;
  }
  // Render the print window — same shell as printTable() but with
  // our filtered rows.
  const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const title = `Ingredients · ${rows.length} selected`;
  const thHtml = headers.map(h => `<th>${esc(h)}</th>`).join('');
  const tbodyHtml = rows.map((r, ri) =>
    `<tr class="${ri%2?'alt':''}">${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`
  ).join('');
  const win = flOpenPrintWindow('width=1000,height=700');
  if (!win) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.ee9cc99ff1", { defaultValue: "Couldn’t open the print view. Try again." }) : ('Couldn\u2019t open the print view. Try again.')));
    return;
  }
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
    @media print{body{padding:12px}button{display:none}}
  </style></head>
  <body>
    <h1>${esc(title)}</h1>
    <div class="meta">Exported ${new Date().toLocaleString()} · ${rows.length} of ${selected.length} selected ingredient${rows.length!==1?'s':''}</div>
    <table><thead><tr>${thHtml}</tr></thead><tbody>${tbodyHtml}</tbody></table>
    <script>setTimeout(()=>{window.print();},400)<\/script>
  </body></html>`);
  win.document.close();
  if (typeof flPreparePrintWindow === "function") flPreparePrintWindow(win);
}

// View-aware PDF: clones the currently rendered visual region into a print
// window so the printed page matches what the user sees. Table mode keeps
// the existing printTable behavior (which already respects filter/sort/
// column visibility).
function printIngredientsView() {
  if (_ingViewMode === 'table') return printTable('ing-table', 'Ingredients');
  const region = document.getElementById('ing-visual-region');
  if (!region || !region.children.length) return printTable('ing-table', 'Ingredients');
  const count = _ingViewMode === 'cards'
    ? region.querySelectorAll('.ing-card').length
    : region.querySelectorAll('.ing-group-card').length;
  const extraMeta = _ingViewMode === 'group'
    ? `grouped by ${_ING_GROUP_OPTIONS.find(o => o.value === _ingGroupField)?.label || _ingGroupField}`
    : '';
  lsPrintViewWindow({ title: 'Ingredients', regionHtml: region.innerHTML, mode: _ingViewMode, count, extraMeta });
}

function _renderIngTableHtml(list) {
  return `<div class="table-wrap">
    <table id="ing-table">
      <thead>
        <tr>
          ${bulkCheckboxTh('ing-tbody')}
          ${thSort('ingredients','uid','ID')}
          ${thSort('ingredients','name','Name')}
          ${thSort('ingredients','chemicalName','Chemical Name')}
          ${thSort('ingredients','cas','CAS Number')}
          ${thSort('ingredients','supplier','Supplier')}
          ${thSort('ingredients','grade','Grade')}
          ${thSort('ingredients','purity','Purity')}
          ${thSort('ingredients','mw','MW (g/mol)')}
          ${thSort('ingredients','density','Density')}
          ${thSort('ingredients','tg','Tg (°C)')}
          ${thSort('ingredients','reactive','Reactive groups')}
          ${thSort('ingredients','cost','Cost')}
          ${thSort('ingredients','stock','Stock')}
          ${thSort('ingredients','reorderThreshold','Reorder At')}
          ${thSort('ingredients','smiles','SMILES')}
          ${thSort('ingredients','structure','Cover','text-align:center')}
          ${thSort('ingredients','catalog','Catalog #')}
          ${thSort('ingredients','state','State')}
          ${thSort('ingredients','storage','Storage')}
          ${thSort('ingredients','function','Function')}
          ${thSort('ingredients','hazards','Hazards')}
          ${thSort('ingredients','formCount','Used In')}
          <th data-col="notes">Notes</th><th data-col="actions" style="text-align:right">Actions</th>
        </tr>
      </thead>
      <tbody id="ing-tbody">${renderIngredientRows(list)}</tbody>
    </table>
  </div>`;
}

function _renderIngCardsHtml(list) {
  if (!list.length) return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">${_ingEmptyMsg()}</div>`;
  // Resolve hidden fields once per render
  const hidden = flColHidden('ingredients-cards');
  // Cards per row is a most, not a must (same as groups per row, 11 Dec): fewer cards when each would be under 180 px.
  return `<div class="ing-card-grid"${_ingCardsPerRow ? ` style="grid-template-columns:repeat(auto-fill,minmax(max(180px, calc((100% - ${(_ingCardsPerRow - 1) * 12}px) / ${_ingCardsPerRow})),1fr))"` : ''}>
    ${list.map(ing => _renderIngCardHtml(ing, hidden)).join('')}
  </div>`;
}

// Shared structure-cell renderer used by both card and group-card
// variants. Now routes through ingredientCoverHtml so pigments show
// color swatches, peptides show residue strips, etc. — not just SMILES
// structures. For full-card mode we render at ~100px and let the thumb
// container's CSS scale it to fit; for small mode we use 44px.
function _ingCardStructHtml(ing, opts) {
  opts = opts || {};
  const small = !!opts.small;
  if (small) {
    return `<div style="display:flex;align-items:center;justify-content:center;width:44px;height:44px">${ingredientCoverHtml(ing, 44)}</div>`;
  }
  // Full card thumb: pass fill:true so the cover stretches across the
  // whole thumb area (typically ~120px tall) instead of rendering at a
  // fixed 100px square centered in the box. Size of 120 sets the
  // *content* scaling (font sizes, residue-tile widths); the actual
  // outer dimensions are 100% × 100%.
  return ingredientCoverHtml(ing, 120, { fill: true });
}

// Optional numeric property atoms (Purity / Tg / MW / Density) for the ingredient
// cards. Default-OFF (DEFAULT_OFF_COLS in columns.js); only the enabled + present
// ones render, as one compact muted line. `compact` shrinks it for the group tile.
function _ingCardPropsHtml(ing, show, compact) {
  const bits = [];
  if (show('purity') && ing.purity != null && isFinite(parseFloat(ing.purity))) bits.push(`Purity ${+parseFloat(ing.purity)}%`);
  if (show('tg') && typeof _ingTg === 'function' && _ingTg(ing) != null) bits.push(`Tg ${_ingTg(ing)} °C`);
  if (show('mw') && ing.mw) bits.push(`MW ${ing.mw}`);
  if (show('density') && ing.density) bits.push(`ρ ${ing.density} ${ing.densityUnit || 'g/mL'}`);
  if (show('stock') && ing.stockOnHand != null && ing.stockOnHand !== '') bits.push(`Stock ${ing.stockOnHand} ${ing.stockUnit || ''}`.trim());
  if (!bits.length) return '';
  return `<div style="display:flex;flex-wrap:wrap;gap:2px 10px;margin-top:6px;font-size:${compact ? '10px' : '11px'};color:var(--text-muted)">${bits.map(b => `<span>${esc(b)}</span>`).join('')}</div>`;
}

function _renderIngCardHtml(ing, hidden) {
  hidden = hidden || flColHidden('ingredients-cards');
  const show = k => !hidden.has(k);
  const cost = (typeof formatCostPerUnit === 'function' && ing.cost) ? formatCostPerUnit(ing.cost) : '';
  const pictoHtml = (ing.safety?.pictograms || [])
    .map(k => (typeof ghsPictogramHtml === 'function' ? ghsPictogramHtml(k, { size: 24, withLabel: false }) : ''))
    .join('');
  const structHtml = _ingCardStructHtml(ing);
  const chemTag = show('chemicalName') && ing.chemicalName && ing.chemicalName !== ing.name
    ? `<div style="font-size:11.5px;color:var(--text-muted);font-style:italic;margin-top:2px">${esc(ing.chemicalName)}</div>`
    : '';
  const badges = `${show('grade') && ing.grade    ? `<span class="badge badge-blue fl-val">${esc(ing.grade)}</span>`  : ''}
                  ${show('state') && ing.state    ? `<span class="badge badge-gray">${esc(ing.state)}</span>`  : ''}
                  ${show('function') && ing.function ? (ing.function.split('|').map(s => s.trim()).filter(Boolean).map(fn => `<span class="badge badge-purple fl-val">${esc(fn)}</span>`).join('')) : ''}`.trim();
  const supplierStr = show('supplier') ? esc(ing.supplier || '') : '';
  const costStr     = show('cost') ? cost : '';
  const propsHtml   = _ingCardPropsHtml(ing, show);
  const safeName = escJsAttr(ing.name);
  return `<div class="ing-card" data-row-id="${ing.id}" onclick="navigate('ingredient-detail','${ing.id}')">
      <label class="card-select" onclick="event.stopPropagation()" title="Select for bulk actions"><input type="checkbox" class="bulk-row-cb" value="${ing.id}"${_ingSelectedIds.includes(ing.id)?' checked':''} onclick="event.stopPropagation()" onchange="bulkCbChange('ing-visual-region')"></label>
    <div class="card-kebab-wrap" onclick="event.stopPropagation()">
      <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="More actions" aria-label="More actions">⋮</button>
      <div class="card-kebab-menu">
        <button onclick="event.stopPropagation();_closeCardKebab(this);openIngredientModal('${ing.id}')">${ICON.edit} Edit</button>
        ${typeof flCopyMenuItemHtml === 'function' ? flCopyMenuItemHtml('ingredient', ing.id) : ''}
        <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDelete('ingredient','${ing.id}','${safeName}',event)">✕ Delete</button>
      </div>
    </div>
    ${show('structure') ? `<div class="ing-card-thumb">${structHtml}</div>` : ''}
    <div class="ing-card-body">
      <!-- The name gets the card's full width (the ID used to sit beside it and left a
           long name a column ~86px wide, Jun 2026-10-08); at most three lines, the
           rest on hover. The ID moves to the CAS line. -->
      <div class="fl-card-name" style="font-weight:600;font-size:14px;line-height:1.25;color:var(--text);word-break:break-word" data-tip-cropped data-tip="${esc(ing.name)}"><span onclick="event.stopPropagation()" style="margin-right:4px">${favStarHtml('ingredient', ing.id)}</span>${esc(ing.name)}${typeof ingExpiryIndicatorHtml === 'function' ? ingExpiryIndicatorHtml(ing) : ''}</div>
      ${chemTag}
      ${(show('cas') || show('uid')) ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:4px;min-width:0">
        ${show('cas') ? `<span style="font-family:monospace;font-size:11.5px;color:var(--text-muted);white-space:nowrap">${esc(ing.cas || '—')}</span>` : ''}
        ${show('uid') ? `<span style="font-family:monospace;font-size:10.5px;color:var(--text-muted);white-space:nowrap;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:1px 6px;min-width:0;overflow:hidden;text-overflow:ellipsis">${esc(ing.uid || '')}</span>` : ''}
      </div>` : ''}
      ${badges ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:6px">${badges}</div>` : ''}
      ${(supplierStr || costStr) ? `<div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:0 6px;margin-top:8px;font-size:11.5px">
        <div style="color:var(--text-muted);min-width:0;overflow-wrap:break-word" translate="no">${supplierStr}</div>
        <div style="font-weight:600;color:var(--text);white-space:nowrap;margin-left:auto">${costStr}</div>
      </div>` : ''}
      ${propsHtml}
      ${show('hazards') && pictoHtml ? `<div style="display:flex;gap:4px;margin-top:6px">${pictoHtml}</div>` : ''}
      <div class="card-select-gutter" aria-hidden="true"></div>
    </div>
  </div>`;
}

function _renderIngGroupsHtml(list, field) {
  if (!list.length) return `<div style="text-align:center;padding:32px;color:var(--text-muted);font-size:13px">${_ingEmptyMsg()}</div>`;
  const groups = new Map();
  for (const ing of list) {
    const key = _ingGroupKey(ing, field);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(ing);
  }
  // Order the columns according to the user's "Cols: …" choice. 'auto'
  // preserves the Map's insertion order, which equals the position of
  // each group's first member in the active item sort.
  let sortedKeys = [...groups.keys()];
  const mode = _ingGroupColumnSort || 'auto';
  if (mode === 'az') {
    sortedKeys.sort((a, b) => a.localeCompare(b));
  } else if (mode === 'za') {
    sortedKeys.sort((a, b) => b.localeCompare(a));
  } else if (mode === 'count-desc') {
    sortedKeys.sort((a, b) => groups.get(b).length - groups.get(a).length || a.localeCompare(b));
  } else if (mode === 'count-asc') {
    sortedKeys.sort((a, b) => groups.get(a).length - groups.get(b).length || a.localeCompare(b));
  }
  // 'Unspecified' always to the end so it doesn't disrupt the meaningful
  // ordering regardless of mode.
  const unspecIdx = sortedKeys.indexOf('Unspecified');
  if (unspecIdx >= 0) {
    sortedKeys.splice(unspecIdx, 1);
    sortedKeys.push('Unspecified');
  }
  const fieldLabel = _ING_GROUP_OPTIONS.find(o => o.value === field)?.label || field;
  const hidden = flColHidden('ingredients-cards');
  // Groups per row is a most, not a must (11 Dec: 5 per row on a phone made 60 px columns, a header one letter a
  // line): N columns when each gets 1/N of the board, fewer when that would be under 180 px.
  return `<div class="ing-group-board"${_ingGroupsPerRow ? ` style="grid-template-columns:repeat(auto-fill,minmax(max(180px, calc((100% - ${(_ingGroupsPerRow - 1) * 12}px) / ${_ingGroupsPerRow})),1fr))"` : ''}>
    ${sortedKeys.map(key => `
      <div class="ing-group-col" data-fl-group>
        <div class="ing-group-head" style="display:flex;align-items:flex-end;gap:8px">
          <div style="flex:1;min-width:0">
            <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.05em;color:rgba(255,255,255,0.65);font-weight:600">${esc(fieldLabel)}</div>
            <div style="font-weight:600;font-size:13.5px;margin-top:2px;color:#fff">${esc(key)}</div>
            <div style="font-size:11px;color:rgba(255,255,255,0.7);margin-top:2px">${groups.get(key).length} ingredient${groups.get(key).length===1?'':'s'}</div>
          </div>
          <label class="fl-group-all" title="Select all in this group for bulk actions" onclick="event.stopPropagation()"><input type="checkbox" class="fl-group-all-cb" onclick="event.stopPropagation();flGroupSelectToggle(this,'ing-visual-region')"></label>
        </div>
        <div class="ing-group-list">
          ${groups.get(key).map(ing => _renderIngGroupCardHtml(ing, hidden)).join('')}
        </div>
      </div>
    `).join('')}
  </div>`;
}

// Compact card for the kanban board. Honors the same `ingredients-cards`
// visibility config as the big cards in Cards view — the structure thumb
// is omitted (no room in a small tile); everything else (uid, chemicalName,
// cas, badges, supplier, cost, hazards) can be toggled on/off.
function _renderIngGroupCardHtml(ing, hidden) {
  hidden = hidden || flColHidden('ingredients-cards');
  const show = k => !hidden.has(k);
  const chemTag = show('chemicalName') && ing.chemicalName && ing.chemicalName !== ing.name
    ? `<div style="font-size:11px;color:var(--text-muted);font-style:italic">${esc(ing.chemicalName)}</div>`
    : '';
  const badges = `${show('grade') && ing.grade ? `<span class="badge badge-blue fl-val" style="font-size:10px">${esc(ing.grade)}</span>` : ''}
                  ${show('state') && ing.state ? `<span class="badge badge-gray" style="font-size:10px">${esc(ing.state)}</span>` : ''}
                  ${show('function') && ing.function ? (ing.function.split('|').map(s => s.trim()).filter(Boolean).map(fn => `<span class="badge badge-purple fl-val" style="font-size:10px">${esc(fn)}</span>`).join('')) : ''}`.trim();
  const supplierStr = show('supplier') ? esc(ing.supplier || '') : '';
  const costStr = show('cost') && ing.cost && typeof formatCostPerUnit === 'function' ? formatCostPerUnit(ing.cost) : '';
  const pictoHtml = show('hazards')
    ? (ing.safety?.pictograms || []).map(k => (typeof ghsPictogramHtml === 'function' ? ghsPictogramHtml(k, { size: 18, withLabel: false }) : '')).join('')
    : '';
  const structHtml = show('structure') ? _ingCardStructHtml(ing, { small: true }) : '';
  const safeName = escJsAttr(ing.name);
  return `<div class="ing-group-card" data-row-id="${ing.id}" onclick="navigate('ingredient-detail','${ing.id}')">
      <label class="card-select" onclick="event.stopPropagation()" title="Select for bulk actions"><input type="checkbox" class="bulk-row-cb" value="${ing.id}"${_ingSelectedIds.includes(ing.id)?' checked':''} onclick="event.stopPropagation()" onchange="bulkCbChange('ing-visual-region')"></label>
    <div class="card-kebab-wrap" onclick="event.stopPropagation()">
      <button class="card-kebab" onclick="event.stopPropagation();_toggleCardKebab(this)" title="More actions" aria-label="More actions">⋮</button>
      <div class="card-kebab-menu">
        <button onclick="event.stopPropagation();_closeCardKebab(this);openIngredientModal('${ing.id}')">${ICON.edit} Edit</button>
        ${typeof flCopyMenuItemHtml === 'function' ? flCopyMenuItemHtml('ingredient', ing.id) : ''}
        <button class="danger" onclick="event.stopPropagation();_closeCardKebab(this);confirmDelete('ingredient','${ing.id}','${safeName}',event)">✕ Delete</button>
      </div>
    </div>
    <div style="display:flex;gap:8px;align-items:flex-start">
      ${structHtml ? `<div style="flex-shrink:0">${structHtml}</div>` : ''}
      <div style="flex:1;min-width:0">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:0 6px">
          <div style="min-width:min(100%, 9em);flex:1">
            <div style="font-weight:500;font-size:13px;color:var(--text);overflow-wrap:break-word;hyphens:auto">${esc(ing.name)}${typeof ingExpiryIndicatorHtml === 'function' ? ingExpiryIndicatorHtml(ing) : ''}</div>
            ${chemTag}
          </div>
          ${show('uid') ? `<span style="font-family:monospace;font-size:10px;color:var(--text-muted);white-space:nowrap">${esc(ing.uid || '')}</span>` : ''}
        </div>
        ${show('cas') ? `<div style="font-family:monospace;font-size:11px;color:var(--text-muted);margin-top:2px">${esc(ing.cas || '')}</div>` : ''}
        ${badges ? `<div style="display:flex;flex-wrap:wrap;gap:3px;margin-top:4px">${badges}</div>` : ''}
        ${(supplierStr || costStr) ? `<div class="ing-gc-foot" style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 6px;margin-top:4px;font-size:11px">
          <div style="color:var(--text-muted);min-width:0;overflow-wrap:break-word" translate="no">${supplierStr}</div>
          <div style="font-weight:600;color:var(--text);white-space:nowrap;margin-left:auto">${costStr}</div>
        </div>` : ''}
        ${_ingCardPropsHtml(ing, show, true)}
        ${pictoHtml ? `<div style="display:flex;gap:3px;margin-top:4px">${pictoHtml}</div>` : ''}
      <div class="card-select-gutter" aria-hidden="true"></div>
      </div>
    </div>
  </div>`;
}

// Apply the active sort to an ingredient list. Centralized here so the
// table, cards, and group renderers all see the same row order.
function _sortIngredients(list) {
  return sortData(list, 'ingredients', (row, col) => {
    if (col === 'formCount')  return db.formulations.filter(f => (f.composition||[]).some(c => c.ingredientId === row.id)).length;
    if (col === 'structure')  return row.structureImg ? 1 : 0; // cached images sort to top
    if (col === 'hazards')    return (row.safety?.pictograms || []).length;
    if (col === 'chemicalName') return row.chemicalName || row.name || '';
    if (col === 'cost') {
      const own = costPerKgInOwnCurrency(row.cost, row.density, row.densityUnit, row.unitMass);
      if (own == null) return -1;  // missing prices sort to bottom on asc
      return convertCurrencySync(own, row.cost?.currency || 'USD', getDisplayCurrency()) ?? own;
    }
    if (col === 'stock') {
      const v = parseFloat(row.stockOnHand);
      return isFinite(v) ? v : -Infinity;
    }
    if (col === 'reorderThreshold') {
      const v = parseFloat(row.reorderThreshold);
      return isFinite(v) ? v : -Infinity;
    }
    if (col === 'purity') {
      const v = parseFloat(row.purity);
      return isFinite(v) ? v : -Infinity;   // missing purity sorts to bottom on asc
    }
    if (col === 'tg') {
      const v = (typeof _ingTg === 'function') ? _ingTg(row) : (row.tg ?? null);
      return (v == null) ? -Infinity : v;
    }
    if (col === 'reactive') return typeof flRxListText === 'function' ? flRxListText(row) : '';
    return row[col] ?? '';
  });
}

// Table, Cards, and Group all say it the same way. An empty library offers the ways to fill it.
function _ingEmptyMsg() {
  return (db.ingredients || []).some(x => x && !x.deletedAt) ? flNoMatchMsg('ingredients', 'ingredients')
    : `No ingredients yet.<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:12px"><button type="button" class="btn btn-primary btn-sm" onclick="openIngredientModal()">+ Ingredient</button><button type="button" class="btn btn-secondary btn-sm" onclick="openCsvImportModal()">Paste from Excel</button><button type="button" class="btn btn-secondary btn-sm" onclick="openIngredientExamplesPicker()">Browse examples</button></div>`;
}
function renderIngredientRows(list) {
  if (!list.length) return `<tr class="empty-row"><td colspan="24">${_ingEmptyMsg()}</td></tr>`;
  const maxMw = Math.max(...list.map(x => parseFloat(x.mw) || 0));
  const maxDensity = Math.max(...list.map(x => parseFloat(x.density) || 0));
  const maxForms = Math.max(...list.map(x => db.formulations.filter(f => (f.composition||[]).some(c => c.ingredientId === x.id)).length));
  return list.map(ing => {
    const usedIn = db.formulations.filter(f => (f.composition||[]).some(c => c.ingredientId === ing.id));

    return `<tr id="ing-row-${ing.id}" data-row-id="${ing.id}">
      ${bulkCheckboxTd(ing.id, 'ing-tbody', _ingSelectedIds.includes(ing.id))}
      <td><a style="cursor:pointer;font-family:monospace;font-size:12px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:2px 7px;color:var(--primary);text-decoration:none;white-space:nowrap" onclick="navigate('ingredient-detail','${ing.id}')" title="View ingredient">${esc(ing.uid||'—')}</a></td>
      <td><span onclick="event.stopPropagation()" style="margin-right:5px">${favStarHtml('ingredient', ing.id)}</span><a style="color:var(--primary);cursor:pointer;font-weight:600" onclick="event.stopPropagation();navigate('ingredient-detail','${ing.id}')">${esc(ing.name)}</a>${typeof ingExpiryIndicatorHtml === 'function' ? ingExpiryIndicatorHtml(ing) : ''}</td>
      <td style="color:var(--text-muted)">${esc(ing.chemicalName || ing.name || '—')}</td>
      <td>${esc(ing.cas || '—')}</td>
      <td>${esc(ing.supplier || '—')}</td>
      <td>${ing.grade ? `<span class="badge badge-blue fl-val">${esc(ing.grade)}</span>` : '—'}</td>
      <td data-col="purity" style="white-space:nowrap">${(ing.purity != null && isFinite(parseFloat(ing.purity))) ? `<strong>${+parseFloat(ing.purity)}</strong>%` : '—'}</td>
      <td>${ing.mw ? miniBar(ing.mw, maxMw, '#93c5fd') : '—'}</td>
      <td>${ing.density ? miniBar(ing.density, maxDensity, '#6ee7b7', `${ing.density} ${ing.densityUnit||'g/mL'}`) : '—'}</td>
      <td data-col="tg" style="white-space:nowrap">${(typeof _ingTg === 'function' && _ingTg(ing) != null) ? `${_ingTg(ing)} °C` : '—'}</td>
      <td data-col="reactive" style="white-space:nowrap">${(typeof flRxListText === 'function' && flRxListText(ing)) ? esc(flRxListText(ing)) : '—'}</td>
      <td data-col="cost" style="white-space:nowrap" title="${ing.cost?.source && !(typeof flCostHidden === 'function' && flCostHidden()) ? esc('Source: ' + ing.cost.source + (ing.cost.updatedAt ? ' · Updated ' + shortDate(ing.cost.updatedAt) : '')) : ''}">${formatCostPerUnit(ing.cost)}</td>
      <td data-col="stock" style="white-space:nowrap">${typeof _stockBadgeHtml === 'function' ? _stockBadgeHtml(ing) : '—'}</td>
      <td data-col="reorderThreshold" style="white-space:nowrap">${typeof _reorderThresholdCellHtml === 'function' ? _reorderThresholdCellHtml(ing) : '—'}</td>
      <td style="max-width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-family:monospace;font-size:11px" title="${esc(ing.smiles||'')}">${ing.smiles ? esc(ing.smiles) : '—'}</td>
      <td style="text-align:center">${ingredientCoverHtml(ing, 44)}</td>
      <td>${esc(ing.catalog || '—')}</td>
      <td>${ing.state ? `<span class="badge badge-blue">${esc(ing.state)}</span>` : '—'}</td>
      <td style="max-width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(ing.storage || '')}">${esc(ing.storage || '—')}</td>
      <td data-export-value="${esc((ing.function || '').split('|').map(s => s.trim()).filter(Boolean).join(', '))}" style="max-width:220px">
        ${ing.function
          ? `<div class="chip-fit">${ing.function.split('|').map(s => s.trim()).filter(Boolean).map(fn => `<span class="badge badge-purple fl-val" style="font-size:10px">${esc(fn)}</span>`).join('')}</div>`
          : '<span style="color:var(--text-muted)">—</span>'}
      </td>
      <td style="max-width:110px">${(ing.safety?.pictograms || []).length
        ? `<div class="chip-fit">${ing.safety.pictograms.map(k => typeof ghsPictogramHtml === 'function' ? ghsPictogramHtml(k, { size: 22, withLabel: false }) : '').join('')}</div>`
        : '<span style="color:var(--text-muted)">—</span>'}</td>
      <td class="usedin-cell" data-print-value="${usedIn.length}" data-export-value="${esc(_usedInExportText(ing, usedIn))}">
        <div style="display:flex;align-items:center;gap:8px">
          ${miniBar(usedIn.length, maxForms, '#a78bfa')}
          ${usedIn.length ? `<button class="usedin-pill" onclick="toggleUsedIn('${ing.id}',this)" title="Show formulas using this ingredient">${usedIn.length} <span class="fl-tri fl-tri-right"></span></button>` : ''}
        </div>
        ${usedIn.length ? `<div class="usedin-cell-list" id="usedin-c-${ing.id}"><div class="usedin-cell-grid"><div class="usedin-cell-clip">${_usedInCellHtml(ing, usedIn)}</div></div></div>` : ''}
      </td>
      <td class="notes-cell" style="max-width:140px" data-hoverpop="${esc(ing.notes || '')}"><span class="cell-clip">${esc(ing.notes || '—')}</span></td>
      <td data-col="actions" style="white-space:nowrap;text-align:right">${rowActionKebabHtml([
        { label: 'Edit', icon: ICON.edit, onclick: `openIngredientModal('${ing.id}')` },
        { label: 'Delete', icon: '<span class="fl-cross" aria-hidden="true"></span>', danger: true, onclick: `confirmDelete('ingredient','${ing.id}','${escJsAttr(ing.name)}',event)` },
      ])}</td>
    </tr>`;
  }).join('');
}

// The USED-IN list for a CSV or Excel cell: "Matte #01 v1.0 (20.62 wt%); Matte #02 v1.0 (46.67 wt%)".
function _usedInExportText(ing, usedIn) {
  return usedIn.map(f => {
    const comp = (f.composition || []).find(c => c.ingredientId === ing.id);
    const wt = comp && comp.amount != null && comp.amount !== '' ? `${comp.amount} ${comp.unit || 'wt%'}` : '';
    return f.name + (f.version ? ` v${f.version}` : '') + (wt ? ` (${wt})` : '');
  }).join('; ');
}

// Compact contents for the in-cell USED-IN list: one line per formula (name +
// version), clickable through to the formula. Kept narrow to fit the column.
function _usedInCellHtml(ing, usedIn) {
  return usedIn.map(f => {
    const comp = (f.composition || []).find(c => c.ingredientId === ing.id);
    const wt = comp && comp.amount != null && comp.amount !== '' ? `${comp.amount} ${comp.unit || 'wt%'}` : '';
    const label = esc(f.name) + (f.version ? ` v${esc(f.version)}` : '') + (wt ? ` — ${wt}` : '');
    return `<div class="usedin-cline" title="${label}" onclick="event.stopPropagation();navigate('formulation-detail','${f.id}')"><span class="usedin-cname">${esc(f.name)}${f.version ? ` <span class="usedin-cver">v${esc(f.version)}</span>` : ''}</span>${wt ? `<span class="usedin-cwt">${esc(wt)}</span>` : ''}</div>`;
  }).join('');
}

// Which ingredient rows have their USED-IN list expanded — persisted across
// filter/sort re-renders so typing in the search box doesn't collapse them.
let _ingUsedInExpanded = new Set();

// Expand / collapse the in-cell USED-IN list for one ingredient row.
function toggleUsedIn(id, btn) {
  const list = document.getElementById('usedin-c-' + id);
  if (!list) return;
  const open = list.classList.toggle('open');
  if (open) _ingUsedInExpanded.add(id); else _ingUsedInExpanded.delete(id);
  const tri = (btn || document.querySelector(`.usedin-pill[onclick*="'${id}'"]`))?.querySelector('.fl-tri');
  if (tri) tri.className = 'fl-tri ' + (open ? 'fl-tri-down' : 'fl-tri-right');
  _updateUsedInExpandAllBtn();
}

// Expand-all / collapse-all toggle (lives in the "Used In" column header). If
// any row is collapsed, expand every row; otherwise collapse them all.
function toggleAllUsedIn() {
  const lists = Array.from(document.querySelectorAll('#ing-table .usedin-cell-list'));
  const anyClosed = lists.some(l => !l.classList.contains('open'));
  lists.forEach(l => {
    const id = l.id.replace('usedin-c-', '');
    l.classList.toggle('open', anyClosed);
    if (anyClosed) _ingUsedInExpanded.add(id); else _ingUsedInExpanded.delete(id);
    const pill = document.querySelector(`.usedin-pill[onclick*="'${id}'"] .fl-tri`);
    if (pill) pill.className = 'fl-tri ' + (anyClosed ? 'fl-tri-down' : 'fl-tri-right');
  });
  _updateUsedInExpandAllBtn();
}

// Re-open the lists that were open before a re-render (no animation on restore),
// and refresh the expand-all button. Called after every table (re)render.
function _restoreUsedInExpand() {
  const tbl = document.getElementById('ing-table');
  if (!tbl) return;
  if (_ingUsedInExpanded.size) {
    tbl.classList.add('usedin-no-anim');                    // suppress the grid transition on restore
    _ingUsedInExpanded.forEach(id => {
      const list = document.getElementById('usedin-c-' + id);
      if (list) {
        list.classList.add('open');
        const tri = document.querySelector(`.usedin-pill[onclick*="'${id}'"] .fl-tri`);
        if (tri) tri.className = 'fl-tri fl-tri-down';
      }
    });
    requestAnimationFrame(() => tbl.classList.remove('usedin-no-anim'));
  }
  _injectUsedInExpandAllBtn();
  _updateUsedInExpandAllBtn();
}

// Inject the expand-all affordance into the "Used In" (formCount) header cell.
// Post-injection keeps thSort's sort behaviour intact; the button stops
// propagation so clicking it doesn't trigger a sort.
function _injectUsedInExpandAllBtn() {
  const th = document.querySelector('#ing-table thead th[data-col="formCount"]');
  if (!th || th.querySelector('.usedin-expand-all')) return;
  const btn = document.createElement('button');
  btn.className = 'usedin-expand-all';
  btn.type = 'button';
  btn.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.attr.title.82986c301a", { defaultValue: "Expand / collapse all Used-In panels" }) : ('Expand / collapse all Used-In panels'));
  btn.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.js.text.a2c98feb71", { defaultValue: "Expand or collapse all Used-In panels" }) : ('Expand or collapse all Used-In panels')));
  btn.innerHTML = '<span class="fl-tri fl-tri-right"></span>';
  btn.onclick = (e) => { e.stopPropagation(); e.preventDefault(); toggleAllUsedIn(); };
  th.appendChild(btn);
}

function _updateUsedInExpandAllBtn() {
  const btn = document.querySelector('#ing-table thead th[data-col="formCount"] .usedin-expand-all .fl-tri');
  if (!btn) return;
  const lists = Array.from(document.querySelectorAll('#ing-table .usedin-cell-list'));
  const allOpen = lists.length > 0 && lists.every(l => l.classList.contains('open'));
  btn.className = 'fl-tri ' + (allOpen ? 'fl-tri-down' : 'fl-tri-right');
}

// Build a lower-cased haystack of safety-related terms for free-text matching:
// H/P codes, their descriptions, pictogram keys, and human-readable labels.
function _safetyHaystack(ing) {
  const s = ing.safety;
  if (!s) return '';
  const parts = [];
  (s.hazardStatements || []).forEach(c => parts.push(c));
  (s.precautionaryStatements || []).forEach(c => parts.push(c));
  Object.values(s.hazardDescriptions || {}).forEach(d => parts.push(d));
  Object.values(s.precautionaryDescriptions || {}).forEach(d => parts.push(d));
  (s.pictograms || []).forEach(k => {
    parts.push(k);
    if (typeof GHS_PICTOGRAMS !== 'undefined' && GHS_PICTOGRAMS[k]) {
      parts.push(GHS_PICTOGRAMS[k].label);
      parts.push(GHS_PICTOGRAMS[k].h);
    }
  });
  return parts.join(' ').toLowerCase();
}

function toggleIngFavOnly() {
  _ingFavOnly = !_ingFavOnly;
  const b = document.getElementById('ing-fav-toggle');
  if (b) { b.classList.toggle('btn-active', _ingFavOnly); b.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.abe18bf6b8", { defaultValue: "{{p0}} Favorites", p0: _ingFavOnly ? '★' : '☆' }) : ((_ingFavOnly ? '★' : '☆') + ' Favorites')); }
  filterIngredients();
}

// Lot numbers + lot UIDs per ingredient, lower-cased, for the search box.
function _ingLotNos() {
  const m = new Map();
  (db.lots || []).forEach(l => {
    if (!l || l._trashed || l.deletedAt || !l.ingredientId) return;
    const t = [l.lotNumber, l.uid].filter(Boolean).join(' ').toLowerCase();
    if (t) m.set(l.ingredientId, ((m.get(l.ingredientId) || '') + ' ' + t).trim());
  });
  return m;
}
function filterIngredients() {
  _ingSearchQuery = (document.getElementById('ing-search')?.value || '');
  const rawQ = _ingSearchQuery.trim();
  let filtered = db.ingredients;

  // Smart-query branch via the shared engine. Falls through to
  // the legacy substring search when the input doesn't contain
  // structured-query syntax (>, <, ==, AND, OR, contains).
  const smart = (typeof runSmartFilter === 'function')
    ? runSmartFilter(rawQ, db.ingredients, _smartIngredientView, _smartIngredientVocab)
    : { filtered: db.ingredients, isSmart: false, error: '', analysis: null };
  // Same matching ladder as the composition picker (`formulations.js`):
  //   L1 — extended haystack (name + uid + cas + supplier + catalog +
  //        chemicalName + function + grade), OR'd with the page's own
  //        _safetyHaystack so hazard-code text search still works
  //   L2 — synonym dictionary expansion (TiO2 ↔ Titanium Dioxide, etc.)
  //   L4 — Levenshtein fuzzy fallback when L1+L2 return zero
  // Plain substring + safety fallback is kept as a defensive path for
  // the case where formulations.js hasn't loaded yet.
  let usedFuzzy = false;
  if (smart.isSmart) {
    filtered = smart.filtered;
  } else if (rawQ) {
    const q = rawQ.toLowerCase();
    // …or a lot of it: a supplier's recall names the lot ("BIT-9912"), not the ingredient (disposed lots too).
    const lotHay = _ingLotNos();
    const lotHit = i => (lotHay.get(i.id) || '').includes(q);
    if (typeof _ingMatchesQuery === 'function') {
      // …or a fragrance allergen it contains: "linalool" finds every source of linalool (js/fragrance.js).
      filtered = filtered.filter(i => _ingMatchesQuery(i, rawQ) || _safetyHaystack(i).includes(q) || lotHit(i) || (typeof flFrIngSearchHit === 'function' && flFrIngSearchHit(i, rawQ)));
      if (!filtered.length && rawQ.length >= 3 && typeof _ingFuzzyMatches === 'function') {
        filtered = db.ingredients.filter(i => _ingFuzzyMatches(i, rawQ));
        usedFuzzy = filtered.length > 0;
      }
    } else {
      filtered = filtered.filter(i =>
        (i.name || '').toLowerCase().includes(q) ||
        (i.cas || '').toLowerCase().includes(q) ||
        (i.supplier || '').toLowerCase().includes(q) ||
        _safetyHaystack(i).includes(q) || lotHit(i)
      );
    }
  }
  _renderSmartStatusInto('ing-search-status', smart);
  _renderIngFuzzyBanner(usedFuzzy ? rawQ : '');
  if (_ingFilters.grade.size)    filtered = filtered.filter(i => _ingFilters.grade.has(i.grade));
  if (_ingFilters.state.size)    filtered = filtered.filter(i => _ingFilters.state.has(i.state));
  if (_ingFilters.function.size) filtered = filtered.filter(i =>
    (i.function || '').split('|').map(s => s.trim()).filter(Boolean).some(r => _ingFilters.function.has(r)));
  if (_ingFilters.class.size)    filtered = filtered.filter(i => _ingFilters.class.has(i.ingredientClass));
  // Fragrance allergen (js/fragrance.js): every source of it, by its declared content or by being the substance itself.
  if (_ingFilters.frAllergen.size && typeof flFrIngAllergenNames === 'function') filtered = filtered.filter(i => flFrIngAllergenNames(i).some(n => _ingFilters.frAllergen.has(n)));
  if (_ingFilters.supplier.size) filtered = filtered.filter(i => _ingFilters.supplier.has(i.supplier));
  if (_ingFilters.pictograms.size) filtered = filtered.filter(i => {
    const pics = i.safety?.pictograms || [];
    for (const k of _ingFilters.pictograms) if (pics.includes(k)) return true;
    return false;
  });
  if (_ingFilters.hasSequence === 'yes') filtered = filtered.filter(i => !!i.sequence?.raw);
  else if (_ingFilters.hasSequence === 'no') filtered = filtered.filter(i => !i.sequence?.raw);
  if (_ingFilters.hasTaxon === 'yes') filtered = filtered.filter(i => !!(i.taxon?.scientificName || i.taxon?.ncbiId));
  else if (_ingFilters.hasTaxon === 'no') filtered = filtered.filter(i => !(i.taxon?.scientificName || i.taxon?.ncbiId));
  if (_ingFilters.used !== 'all') {
    const usedSet = new Set();
    db.formulations.forEach(f => (f.composition || []).forEach(c => usedSet.add(c.ingredientId)));
    filtered = _ingFilters.used === 'used'
      ? filtered.filter(i => usedSet.has(i.id))
      : filtered.filter(i => !usedSet.has(i.id));
  }
  if (_ingFavOnly && typeof isFavorite === 'function') filtered = filtered.filter(ing => isFavorite('ingredient', ing.id));
  // Apply sort once so every renderer (table, cards, group) sees the same
  // row order. Keep the table DOM populated even when hidden — that's
  // where Sort, CSV, PDF, and Columns get their data from.
  const sorted = _sortIngredients(filtered);
  const tableRegion = document.getElementById('ing-table-region');
  // Preserve scroll position across the re-render so filtering doesn't jump the
  // table back to the top ("send to front").
  const _prevScroll = tableRegion ? { top: tableRegion.scrollTop, left: tableRegion.scrollLeft } : null;
  if (tableRegion) tableRegion.innerHTML = _renderIngTableHtml(sorted);
  const visualRegion = document.getElementById('ing-visual-region');
  if (visualRegion) visualRegion.innerHTML = _renderIngVisualContent(sorted);
  applyColConfig('ing-table','ingredients');
  _stripeIngRows();
  if (typeof flFitChips === 'function') flFitChips(document.getElementById('ing-table'));
  _restoreUsedInExpand();                                   // re-open panels that were open pre-filter
  if (tableRegion && _prevScroll) { tableRegion.scrollTop = _prevScroll.top; tableRegion.scrollLeft = _prevScroll.left; }
  _bulkUpdateBar(_ingBulkRegion());
  _updateIngFilterBadge();
  _updateIngHeaderCount(filtered.length);
  _persistIngFilters();
  // Draw polymer repeat-unit structures into the freshly-rendered card covers
  // (cached by SMILES, so re-filtering/sorting doesn't re-run the renderer).
  _renderPolymerRepeatUnits();
}

// Drop the shared smart-status HTML into a given slot. Used by every
// list page that wires up smart search; lives in this file because
// it's small and bonded to the same DOM patterns the list pages use.
function _renderSmartStatusInto(slotId, smart) {
  // Paint now if the slot is already live (the oninput path). But this fn is
  // also called from a view's pure list-filter WHILE its render function is
  // still assembling innerHTML: the slot we paint here is either absent yet, or
  // is the OLD slot about to be wiped by the committing innerHTML — either way
  // the "smart query active" strip would vanish on a view-mode toggle / nav-back.
  // So always schedule an idempotent re-paint on the next frame, which targets
  // whatever slot is live once the DOM has committed.
  const slot = document.getElementById(slotId);
  if (slot) _paintSmartStatusSlot(slot, smart);
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      const s2 = document.getElementById(slotId);
      if (s2) _paintSmartStatusSlot(s2, smart);
    });
  }
}
function _paintSmartStatusSlot(slot, smart) {
  const html = (typeof _smartStatusHtml === 'function') ? _smartStatusHtml(smart) : '';
  if (!html) { slot.style.display = 'none'; slot.innerHTML = ''; return; }
  slot.style.display = '';
  slot.innerHTML = html;
}

// Amber "did you mean" banner under the search box when the matcher
// fell through to the fuzzy/Levenshtein pass. Mirrors the picker's
// banner so the two surfaces feel identical. Lazily mounted next to
// the smart-search status slot so existing layout isn't disturbed.
function _renderIngFuzzyBanner(query) {
  let banner = document.getElementById('ing-search-fuzzy-banner');
  if (!query) {
    if (banner) banner.remove();
    return;
  }
  if (!banner) {
    const status = document.getElementById('ing-search-status');
    if (!status || !status.parentNode) return;
    banner = document.createElement('div');
    banner.id = 'ing-search-fuzzy-banner';
    banner.style.cssText = 'padding:6px 14px;background:var(--dk-amber-bg2, #fef3c7);border-top:1px solid var(--dk-amber-line, #fde68a);color:var(--dk-amber-fg, #92400e);font-size:12px';
    status.parentNode.insertBefore(banner, status.nextSibling);
  }
  banner.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.811c2646e3", { defaultValue: "No exact matches — showing close spellings of \"{{p0}}\".", p0: query }) : (`No exact matches — showing close spellings of "${query}".`));
}

function _updateIngFilterBadge() {
  const btn = document.getElementById('ing-filter-toggle');
  if (!btn) return;
  _applyFilterToggleVisualState(btn, _ingFilterRowVisible, _ingActiveFilterCount(), true);
}

function _updateIngHeaderCount(shown) {
  const el = document.getElementById('page-title');
  if (!el) return;
  const total = db.ingredients.length;
  el.textContent = shown === total ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.81634145c7", { defaultValue: "Ingredients ({{p0}})", p0: total }) : (`Ingredients (${total})`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.15128b9e10", { defaultValue: "Ingredients ({{p0}} of {{p1}})", p0: shown, p1: total }) : (`Ingredients (${shown} of ${total})`));
}

// Zebra-stripe the VISIBLE data rows (white / light-grey alternating). CSS
// :nth-child can't do this because hidden "used-in-formula" expand rows are
// interleaved as siblings; we band every other actual data row instead.
function _stripeIngRows() { flStripeRows('#ing-table tbody'); }

// Filter opens as a near-fullscreen modal (≈5% padding all round) with a
// backdrop, instead of an inline row — the chip groups can get long, so the
// body scrolls. Clicking the backdrop or pressing Esc closes it.
function toggleIngFilterRow() {
  if (document.getElementById('ing-filter-overlay')) { closeIngFilterOverlay(); return; }
  _ingFilterRowVisible = true;   // _ingFilterRowHtml() renders its chips visible
  const back = document.createElement('div');
  back.id = 'ing-filter-overlay';
  back.className = 'ing-filter-backdrop';
  back.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.9a9de1ac42", { defaultValue: "<div class=\"ing-filter-overlay\" role=\"dialog\" aria-modal=\"true\" aria-label=\"Filter ingredients\"> <div class=\"ing-filter-overlay-head\"> <span>Filter</span> <button class=\"ing-filter-overlay-close\" onclick=\"closeIngFilterOverlay()\" aria-label=\"Close filters\"><span class=\"fl-cross\" aria-hidden=\"true\"></span></button> </div> <div class=\"ing-filter-overlay-body\">{{p0}}</div> </div>", p0: _ingFilterRowHtml() }) : (`
    <div class="ing-filter-overlay" role="dialog" aria-modal="true" aria-label="Filter ingredients">
      <div class="ing-filter-overlay-head">
        <span>Filter</span>
        <button class="ing-filter-overlay-close" onclick="closeIngFilterOverlay()" aria-label="Close filters"><span class="fl-cross" aria-hidden="true"></span></button>
      </div>
      <div class="ing-filter-overlay-body">${_ingFilterRowHtml()}</div>
    </div>`));
  flFilterMount(back);
  back.addEventListener('mousedown', e => { if (e.target === back) closeIngFilterOverlay(); });
  document.addEventListener('keydown', _ingFilterOverlayEsc);
  _updateIngFilterBadge();
  _persistIngFilters();
}

function closeIngFilterOverlay() {
  const ov = document.getElementById('ing-filter-overlay');
  if (ov) flFilterUnmount(ov);
  document.removeEventListener('keydown', _ingFilterOverlayEsc);
  _ingFilterRowVisible = false;
  _updateIngFilterBadge();
  _persistIngFilters();
}

function _ingFilterOverlayEsc(e) {
  if (typeof flFilterEscOk === 'function' ? flFilterEscOk(e) : e.key === 'Escape') closeIngFilterOverlay();
}

// Smart Search help: a custom tooltip that appears after a 0.5s hover (the
// native title delay isn't tunable and can't be formatted).
let _ingInfoTipTimer = null, _ingInfoTipEl = null;
const _ING_SEARCH_HELP = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.747c64986f", { defaultValue: "<strong>Search &amp; filter</strong><div style=\"margin-top:4px\">Filter by name / CAS / supplier / hazard / lot number, or write a query.</div><div style=\"margin-top:8px\"><b>Try:</b></div><div>• stock &lt; 100 AND supplier contains BASF</div><div>• chemical contains oxide OR cas == 13463-67-7</div><div>• density &gt; 1 AND class == small-molecule</div><div style=\"margin-top:8px;opacity:.8\">Fields: name, chemical, cas, supplier, grade, function, cost, purity, density, mw, tg, hlb, stock, reorder, class, sequence, taxon. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>" }) : (`<strong>Search &amp; filter</strong><div style="margin-top:4px">Filter by name / CAS / supplier / hazard / lot number, or write a query.</div><div style="margin-top:8px"><b>Try:</b></div><div>• stock &lt; 100 AND supplier contains BASF</div><div>• chemical contains oxide OR cas == 13463-67-7</div><div>• density &gt; 1 AND class == small-molecule</div><div style="margin-top:8px;opacity:.8">Fields: name, chemical, cas, supplier, grade, function, cost, purity, density, mw, tg, hlb, stock, reorder, class, sequence, taxon. Operators: &gt; &lt; &gt;= &lt;= == != AND OR NOT contains</div>`));
function _ingSearchInfoShow(btn) {
  _ingSearchInfoHide();
  const tip = document.createElement('div');
  tip.className = 'ing-info-tip';
  // Every search-help tooltip ends with a pointer to the AI Assistant — the
  // box itself is a deterministic query/filter; plain-English search lives there.
  tip.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.9610eccb09", { defaultValue: "{{p0}}<div style=\"margin-top:9px;padding-top:8px;border-top:1px solid var(--border);opacity:.9\">✦ Want plain-English search? Open the <strong>AI Assistant</strong> (the ✦ button in the sidebar) — it understands natural questions and is the more powerful tool.</div>", p0: btn.dataset.help || _ING_SEARCH_HELP }) : ((btn.dataset.help || _ING_SEARCH_HELP) +
    `<div style="margin-top:9px;padding-top:8px;border-top:1px solid var(--border);opacity:.9">✦ Want plain-English search? Open the <strong>AI Assistant</strong> (the ✦ button in the sidebar) — it understands natural questions and is the more powerful tool.</div>`));
  document.body.appendChild(tip);
  const r = btn.getBoundingClientRect();
  tip.style.top = (r.bottom + 6) + 'px';
  tip.style.left = Math.max(8, Math.min(r.left - 8, window.innerWidth - tip.offsetWidth - 8)) + 'px';
  _ingInfoTipEl = tip;
}
function _ingSearchInfoEnter(btn) {
  clearTimeout(_ingInfoTipTimer);
  _ingInfoTipTimer = setTimeout(() => _ingSearchInfoShow(btn), 500);
}
function _ingSearchInfoHide() {
  clearTimeout(_ingInfoTipTimer);
  if (_ingInfoTipEl) { _ingInfoTipEl.remove(); _ingInfoTipEl = null; }
}
function _ingSearchInfoToggle(btn) {   // tap/click on touch — no hover
  if (_ingInfoTipEl) _ingSearchInfoHide(); else _ingSearchInfoShow(btn);
}

function toggleIngFilter(field, value) {
  const set = _ingFilters[field];
  if (!set) return;
  if (set.has(value)) set.delete(value);
  else set.add(value);
  // Re-render row to update chip highlight states
  const wrap = document.getElementById('ing-filter-row');
  if (wrap) wrap.outerHTML = _ingFilterRowHtml();
  filterIngredients();
}

function setIngUsedFilter(val) {
  _ingFilters.used = val;
  const wrap = document.getElementById('ing-filter-row');
  if (wrap) wrap.outerHTML = _ingFilterRowHtml();
  filterIngredients();
}

// Tri-state setter used by Has sequence / Has taxon. Same control-flow
// shape as setIngUsedFilter but parameterized on the filter key so
// future tri-states (e.g. Has SMILES) reuse it.
function setIngTriFilter(field, val) {
  if (!(field in _ingFilters)) return;
  _ingFilters[field] = val;
  const wrap = document.getElementById('ing-filter-row');
  if (wrap) wrap.outerHTML = _ingFilterRowHtml();
  filterIngredients();
}

function toggleIngPictogramFilter(key) {
  if (_ingFilters.pictograms.has(key)) _ingFilters.pictograms.delete(key);
  else _ingFilters.pictograms.add(key);
  const wrap = document.getElementById('ing-filter-row');
  if (wrap) wrap.outerHTML = _ingFilterRowHtml();
  filterIngredients();
}

function clearIngFilters() {
  _ingFilters.grade.clear();
  _ingFilters.state.clear();
  _ingFilters.function.clear();
  _ingFilters.supplier.clear();
  _ingFilters.pictograms.clear();
  _ingFilters.class.clear();
  _ingFilters.frAllergen.clear();
  _ingFilters.used = 'all';
  _ingFilters.hasSequence = 'all';
  _ingFilters.hasTaxon = 'all';
  const wrap = document.getElementById('ing-filter-row');
  if (wrap) wrap.outerHTML = _ingFilterRowHtml();
  filterIngredients();
}


async function _processPriceCSV(file) {
  if (!file) return;
  let text;
  try { text = await file.text(); }
  catch (e) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.4e4a9b8dee", { defaultValue: "Could not read file: {{p0}}", p0: e?.message || e }) : ('Could not read file: ' + (e?.message || e)))); return; }

  const rows = text.split(/\r?\n/).filter(l => l.trim()).map(_parseCsvLine);
  if (rows.length < 2) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.0c32358f31", { defaultValue: "CSV is empty or has no data rows." }) : ('CSV is empty or has no data rows.'))); return; }

  const headers = rows[0].map(h => h.trim().toLowerCase());
  const idx = (...names) => {
    for (const n of names) {
      const i = headers.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };
  const iUid   = idx('uid', 'ingredient_id', 'ingredient id', 'id');
  const iName  = idx('name', 'ingredient', 'ingredient_name');
  const iCas   = idx('cas', 'cas_number', 'cas number');
  const iVal   = idx('cost_value', 'cost', 'price', 'price_value');
  const iCcy   = idx('currency', 'ccy');
  const iUnit  = idx('unit', 'cost_unit', 'per');

  if (iVal < 0) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.db581f4039", { defaultValue: "CSV is missing a cost column. Expected one of: cost_value, cost, price." }) : ('CSV is missing a cost column. Expected one of: cost_value, cost, price.')));
    return;
  }

  let updated = 0, notFound = 0, skipped = 0;
  const notFoundRows = [];
  const _priceChangedIngs = [];   // collect for a single post-loop sync
  for (let r = 1; r < rows.length; r++) {
    const c = rows[r];
    const uid  = iUid  >= 0 ? c[iUid]?.trim()  : '';
    const name = iName >= 0 ? c[iName]?.trim() : '';
    const cas  = iCas  >= 0 ? c[iCas]?.trim()  : '';
    const value = parseFloat(c[iVal]);
    const currency = (iCcy  >= 0 && c[iCcy]?.trim())  || 'USD';
    const unit     = (iUnit >= 0 && c[iUnit]?.trim()) || 'kg';
    if (!isFinite(value)) { skipped++; continue; }

    let ing = null;
    if (uid)        ing = db.ingredients.find(x => x.uid === uid);
    if (!ing && cas)  ing = db.ingredients.find(x => x.cas === cas);
    if (!ing && name) ing = db.ingredients.find(x => (x.name || '').toLowerCase() === name.toLowerCase());
    if (!ing) { notFound++; notFoundRows.push(name || cas || uid); continue; }

    const prev = ing.cost;
    const newCost = { value, currency, unit, source: 'csv', updatedAt: new Date().toISOString() };
    const prevHistory = prev?.history || [];
    const changed = !prev || prev.value !== newCost.value || prev.currency !== newCost.currency || prev.unit !== newCost.unit;
    if (prev && changed) {
      const { history: _h, ...prevSnapshot } = prev;
      newCost.history = [prevSnapshot, ...prevHistory].slice(0, 50);
    } else {
      newCost.history = prevHistory;
    }
    ing.cost = newCost;
    if (typeof now === 'function') ing.updatedAt = now();
    _priceChangedIngs.push(ing);
    updated++;
  }
  saveDB();
  // Sync each updated ingredient to the workspace (one saveDB above, N hooks).
  if (typeof _proHook === 'function') _priceChangedIngs.forEach(ing => _proHook('ingredient', 'update', ing));
  renderIngredients();
  toast(
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.505234accf", { defaultValue: "Price import complete: {{p0}}{{p1}}{{p2}}", p0: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.f3f8151ef7", { defaultValue: "• Updated: {{p0}}", p0: updated }) : (`  • Updated: ${updated}\n`)), p1: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.150627e833", { defaultValue: "• Not found: {{p0}}{{p1}}", p0: notFound, p1: notFound ? ' (' + notFoundRows.slice(0,5).join(', ') + (notFound>5?'…':'') + ')' : '' }) : (`  • Not found: ${notFound}${notFound ? ' (' + notFoundRows.slice(0,5).join(', ') + (notFound>5?'…':'') + ')' : ''}\n`)), p2: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.8e1713ea99", { defaultValue: "• Skipped (invalid value): {{p0}}", p0: skipped }) : (`  • Skipped (invalid value): ${skipped}`)) }) : (`Price import complete:\n` +
    `  • Updated: ${updated}\n` +
    `  • Not found: ${notFound}${notFound ? ' (' + notFoundRows.slice(0,5).join(', ') + (notFound>5?'…':'') + ')' : ''}\n` +
    `  • Skipped (invalid value): ${skipped}`))
  );
}

function _parseCsvLine(line) {
  // Minimal CSV parser — handles quoted fields with embedded commas.
  const out = [];
  let cur = '', inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i+1] === '"') { cur += '"'; i++; }
      else if (ch === '"') { inQ = false; }
      else { cur += ch; }
    } else {
      if (ch === ',')      { out.push(cur); cur = ''; }
      else if (ch === '"') { inQ = true; }
      else                 { cur += ch; }
    }
  }
  out.push(cur);
  return out;
}

// Bulk delete — strong warnings:
//   1. List the first 5 names so the user can verify the selection
//   2. Check which formulations USE each ingredient; warn that
//      deleted ingredients render as "[deleted]" in those
//      compositions (restoring from Trash fixes it)
//   3. Require type-to-confirm ("DELETE N") for batches of 10+
//   4. Always remind that deleted items move to Trash (restorable)
function bulkDeleteIngredients(_confirmed) {
  const ids = getBulkSelected(_ingBulkRegion());
  if (!ids.length) return;
  const items = ids.map(id => db.ingredients.find(x => x.id === id)).filter(Boolean);
  if (!items.length) return;
  const n = items.length;
  const sample = items.slice(0, 5).map(x => `• ${esc(x.name || x.uid || '—')}`).join('\n');
  const more = items.length > 5 ? `\n• …and ${items.length - 5} more` : '';
  // Which formulations reference each ingredient?
  const idSet = new Set(ids);
  const refsByTarget = {};
  (db.formulations || []).forEach(f => {
    (f.composition || []).forEach(c => {
      if (c.ingredientId && idSet.has(c.ingredientId)) {
        (refsByTarget[c.ingredientId] ||= new Set()).add(f.name || f.uid || '—');
      }
    });
  });
  const refTargets = Object.keys(refsByTarget);
  const allRefForms = new Set();
  Object.values(refsByTarget).forEach(s => s.forEach(n => allRefForms.add(n)));
  let refWarning = '';
  if (refTargets.length > 0) {
    const sampleRefs = refTargets.slice(0, 3).map(iid => {
      const target = items.find(x => x.id === iid);
      const refs = [...refsByTarget[iid]];
      return `• "${esc(target?.name || '—')}" — used in ${refs.length} formula${refs.length===1?'':'s'} (${esc(refs.slice(0,2).join(', '))}${refs.length>2?`, +${refs.length-2}`:''})`;
    }).join('\n');
    refWarning = `\n\n⚠️  ${refTargets.length} of these are USED IN ${allRefForms.size} formula${allRefForms.size===1?'':'s'}.\nThose composition rows will show "[deleted]" until you restore the ingredient.\n\n${sampleRefs}${refTargets.length > 3 ? `\n• …and ${refTargets.length - 3} more` : ''}`;
  }
  const imp = _ingDeleteImpact(items.map(x => x.id));
  const extra = [imp.stockLine, imp.sourceLine].filter(Boolean);
  const stockWarning = extra.length ? `\n\nAlso affected:\n${extra.join('\n')}` : '';
  const msg = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.b88282d8b2", { defaultValue: "{{p0}}{{p1}}{{p2}} First items: {{p3}}{{p4}}", p0: n === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.1ea564f9a5", { defaultValue: "You can recover this in Trash." }) : ('You can recover this in Trash.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.a384d1cdf8", { defaultValue: "You can recover these in Trash." }) : ('You can recover these in Trash.')), p1: refWarning, p2: stockWarning, p3: sample, p4: more }) : (`${(n === 1 ? 'You can recover this in Trash.' : 'You can recover these in Trash.')}${refWarning}${stockWarning}\n\nFirst items:\n${sample}${more}`));
  if (!_confirmed) {
    confirmDataAction({
      title: `Delete ${n} ingredient${n === 1 ? '' : 's'}?`,
      message: msg,
      confirmLabel: n > 1 ? `Delete ${n}` : 'Delete',
      danger: true,
      onConfirm: () => bulkDeleteIngredients(true),
    });
    return;
  }
  ids.forEach(id => deleteIngredient(id));
  flKeepScroll(renderIngredients);
}

let _currentEditIngId = null; // tracks which ingredient is open in the edit modal (for structure caching)

// Ingredient form modal (openIngredientModal + PubChem auto-fill +
// CAS validation + function/storage tag chips + "Used in
// formulations" expand) moved to js/views/ingredients-form.js —
// loaded AFTER this file in index.html.

// ============================================================
// INGREDIENT DETAIL
// ============================================================
// Actual use, from the stock ledger (build 34a): what batches / samples really
// drew in the last 12 months, and when it was last drawn. Nets each consumer's
// draws against their reversals / restores (the same reasons as the runout
// forecast), so a deleted batch doesn't count. Quantities are in the stock
// unit, the ledger's own unit.
function _ingUsageStats(ing, nowMs) {
  const now = nowMs || Date.now(), since = now - 365 * 86400000;
  const usage = (typeof _INV_USAGE_REASONS !== 'undefined') ? _INV_USAGE_REASONS
    : new Set(['batch', 'batch-adjust', 'batch-reverse', 'batch-restore', 'batch-add', 'batch-add-reverse', 'batch-add-restore', 'sample', 'sample-reverse', 'sample-restore', 'consume', 'restricted-use']);
  const byKey = new Map();   // consumer -> { net, last (ms of latest draw), inWindow net }
  (db.stockMovements || []).forEach(m => {
    if (!m || m.ingredientId !== ing.id || !usage.has(m.reason)) return;
    const d = Number(m.delta), t = Date.parse(m.at);
    if (!isFinite(d) || d === 0 || !isFinite(t)) return;
    const key = m.batchId ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.b019466b95", { defaultValue: "b:{{p0}}", p0: m.batchId }) : ('b:' + m.batchId)) : m.sampleId ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.26cd7ef67c", { defaultValue: "s:{{p0}}", p0: m.sampleId }) : ('s:' + m.sampleId)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.24fdf434f9", { defaultValue: "m:{{p0}}", p0: m.id || t }) : ('m:' + (m.id || t)));
    const c = byKey.get(key) || { net: 0, win: 0, last: -Infinity, batchId: m.batchId || null, sampleId: m.sampleId || null, rollup: !!m.rollup };
    c.net -= d;
    if (t >= since) c.win -= d;
    if (d < 0 && t > c.last) c.last = t;
    byKey.set(key, c);
  });
  let qty = 0, batches = 0, samples = 0, other = 0, restricted = 0, last = null;
  byKey.forEach(c => {
    if (c.net <= 1e-9) return;   // fully reversed: not a use
    if (c.win > 1e-9) {
      qty += c.win;
      if (c.batchId) batches++; else if (c.sampleId) samples++; else if (c.rollup) restricted++; else other++;
    }
    if (!last || c.last > last.ms) last = { ms: c.last, batchId: c.batchId, sampleId: c.sampleId, rollup: c.rollup };
  });
  return { qty: +qty.toFixed(6), batches, samples, other, restricted, last, unit: ing.stockUnit || '' };
}
function _ingUsageStatCardsHtml(ing) {
  const u = _ingUsageStats(ing);
  const parts = [u.batches ? `${u.batches} batch${u.batches === 1 ? '' : 'es'}` : '', u.samples ? `${u.samples} sample${u.samples === 1 ? '' : 's'}` : '', u.restricted ? flLockHtml('A restricted project you aren\u2019t on: only the total shows', true) + 'restricted work' : '', u.other ? `${u.other} other` : ''].filter(Boolean);
  const qtyTxt = u.qty > 0 ? `${+u.qty.toFixed(3)}<span style="font-size:15px;font-weight:600;margin-left:4px">${esc(u.unit)}</span>` : '—';
  let lastSub = '<span style="color:var(--text-muted)">no stock drawn yet</span>', lastVal = '—';
  if (u.last) {
    lastVal = esc(flTodayIso(new Date(u.last.ms)));
    const b = u.last.batchId ? (db.batches || []).find(x => x.id === u.last.batchId) : null;
    const sm = u.last.sampleId ? (db.samples || []).find(x => x.id === u.last.sampleId) : null;
    lastSub = b ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('batch-detail','${b.id}')">${esc(b.uid || b.name || 'batch')}</a>${flRecordLockHtml(_projectOfRecord(b))}`
      : sm ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('sample-detail','${sm.id}')">${esc(sm.uid || sm.name || 'sample')}</a>${flRecordLockHtml(_projectOfRecord(sm))}`
      : `<span style="color:var(--text-muted)">${u.last.rollup ? flLockHtml('A restricted project you aren\u2019t on', true) + 'restricted work' : 'manual use'}</span>`;
  }
  return `<div class="stat-card" id="ing-used-12mo"><div class="label">Used · last 12 months</div><div class="value">${qtyTxt}</div><div class="stat-sub">${parts.length ? parts.join(' · ') : '<span style="color:var(--text-muted)">from the stock ledger</span>'}</div></div>
        <div class="stat-card" id="ing-last-used"><div class="label">Last used</div><div class="value">${lastVal}</div><div class="stat-sub">${lastSub}</div></div>`;
}
// An ingredient's lots, live and in Trash: their hold / release / dispose /
// restore lines belong in the ingredient's History (build 33z).
function _ingLotIdsForHistory(ingId) {
  const ids = (db.lots || []).filter(l => l && l.ingredientId === ingId).map(l => l.id);
  (db.trash || []).forEach(e => { if (e && e.type === 'lot' && e.item && e.item.ingredientId === ingId) ids.push(e.item.id); });
  return ids;
}
// Cost & pricing panel for the ingredient detail view — current price,
// last-updated, recent change, and (if 2+ history entries) a sparkline.
function _ingCostPanelHtml(ing) {
  if ((typeof flCostHidden === 'function' && flCostHidden())) return '';   // 0267: the Cost tab is hidden too
  if (!ing.cost && !ing.cost?.history?.length) {
    return `<div class="card" style="margin-bottom:16px">
      <div class="card-header"><h2>Cost & Pricing</h2></div>
      <div class="card-body" id="cost-card-body-${ing.id}" style="display:flex;align-items:center;gap:14px;color:var(--text-muted);font-size:13px">
        <span>No cost recorded for this ingredient yet.</span>
        <button class="btn btn-secondary btn-sm" onclick="_openIngCostInlineEdit('${ing.id}')">${ICON.edit} Set price</button>
      </div>
    </div>`;
  }
  const cost = ing.cost || {};
  const change = ingredientCostChangePct(ing);
  const history = cost.history || [];
  const hasChart = history.length >= 1;
  const chartId = `chart-ing-cost-${ing.id}`;
  // Under 0.05% reads as "0.0%": grey "no change", not a red rise (build 33y).
  const changeChip = !change ? ''
    : Math.abs(change.pct) < 0.05
      ? `<span class="cost-change-chip flat">No change${change.since ? ' since ' + _ingCostDay(change.since) : ''}</span>`
      : `<span class="cost-change-chip ${change.pct > 0 ? 'up' : 'down'}">${change.pct > 0 ? '<span class="fl-tri fl-tri-up"></span>' : '<span class="fl-tri fl-tri-down"></span>'} ${Math.abs(change.pct).toFixed(1)}% ${change.since ? 'since ' + _ingCostDay(change.since) : 'from the last price'}</span>`;   // no date on the old price: no "since —" (11 Dec)
  return `
    <div class="card" style="margin-bottom:16px">
      <div class="card-header">
        <h2>Cost & Pricing</h2>
        <button class="btn btn-secondary btn-sm" onclick="_openIngCostInlineEdit('${ing.id}')">${ICON.edit} Update price</button>
      </div>
      <div class="card-body" id="cost-card-body-${ing.id}">
        <div style="display:grid;grid-template-columns:${hasChart ? '1fr 2fr' : '1fr'};gap:18px;align-items:center">
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:4px">Current price</div>
            <div style="font-size:24px;font-weight:700;color:var(--text)">${formatCostPerUnit(cost)}</div>
            ${(() => {
              // Show the entered price converted to the global display currency
              // AND/OR the per-user display unit (read-only), with a switcher for
              // each. The entered value above stays the source of truth.
              const disp     = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
              const native   = cost.currency || 'USD';
              const entered  = cost.unit || 'kg';
              const dispUnit = ((typeof getDisplayCostUnit === 'function') ? getDisplayCostUnit() : '') || entered;
              const reRenderJs = `renderIngredientDetail('${ing.id}')`;
              let conv = '';
              if (cost.value != null && (disp !== native || dispUnit !== entered)) {
                let perUnit = parseFloat(cost.value);
                if (dispUnit !== entered && typeof costPerUnitInOwnCurrency === 'function') {
                  perUnit = costPerUnitInOwnCurrency(cost, dispUnit, ing.density, ing.densityUnit, ing.unitMass);
                }
                if (perUnit == null) {
                  conv = `<span style="color:var(--text-muted)">Can't convert / ${esc(entered)} to / ${esc(dispUnit)} without a density.</span>`;
                } else {
                  let cv = perUnit;
                  if (disp !== native && typeof convertCurrencySync === 'function') cv = convertCurrencySync(perUnit, native, disp);
                  if (cv == null) conv = `<span style="color:var(--text-muted)">FX rate for ${esc(disp)} unavailable.</span>`;
                  else conv = `≈ <strong>${formatMoney(cv, disp)}</strong> / ${esc(dispUnit)}${disp !== native ? ` <span style="color:var(--text-muted)">in ${disp}</span>` : ''}`;
                }
              }
              return `<div style="font-size:12.5px;margin-top:6px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span>${conv || `<span style="color:var(--text-muted);font-size:11.5px">As entered &mdash; pick a currency or unit to convert:</span>`}</span>
                <span class="cost-ccy-row">${typeof displayCurrencyControlHtml === 'function'
                  ? displayCurrencyControlHtml(reRenderJs, typeof displayCostUnitControlHtml === 'function' ? displayCostUnitControlHtml(cost, ing.density, ing.densityUnit, reRenderJs) : '')
                  : ''}</span>
              </div>`;
            })()}
            <div style="font-size:11px;color:var(--text-muted);margin-top:4px">
              ${cost.source ? `Source: <strong>${esc(cost.source)}</strong>` : ''}
              ${cost.updatedAt ? ` · Updated ${_ingCostDay(cost.updatedAt)}` : ''}
            </div>
            <div style="margin-top:8px">${changeChip}</div>
          </div>
          ${hasChart ? `<div style="min-width:0">
            <div style="position:relative;height:140px"><canvas id="${chartId}"></canvas></div>
            <div class="cost-chart-foot">
              <span id="cost-range-${ing.id}">${_ingCostRangeHtml(ing)}</span>
              <button type="button" class="btn btn-secondary btn-sm" id="cost-hist-btn-${ing.id}" aria-expanded="${!!_ingCostHistOpen[ing.id]}" onclick="_ingCostToggleHistory('${ing.id}')">Price history (${history.length + 1}) <span class="fl-chev" aria-hidden="true">${_ingCostHistOpen[ing.id] ? '▴' : '▾'}</span></button>
            </div>
          </div>` : ''}
        </div>
        ${hasChart ? `<div id="cost-hist-${ing.id}" class="cost-hist" style="display:${_ingCostHistOpen[ing.id] ? '' : 'none'}">${_ingCostHistoryHtml(ing)}</div>` : ''}
      </div>
    </div>`;
}

// ---- Cost tab: price-over-time chart + history (build 33y) ----
// A stored timestamp as the user's local calendar day; a date-only string as-is.
function _ingCostDay(iso) {
  if (!iso) return '—';
  const s = String(iso);
  if (s.length <= 10) return s.slice(0, 10);
  const d = new Date(s);
  return isNaN(d) ? s.slice(0, 10) : ((typeof flTodayIso === 'function') ? flTodayIso(d) : s.slice(0, 10));
}
const _ingCostRange = {};      // ingredient id -> '1y' | '3y' | 'all' (this session)
const _ingCostHistOpen = {};   // ingredient id -> history table open
// Every recorded price, oldest first, in the card's display currency AND unit
// (the chart used to be per kg whatever the unit picker said). value is null
// when the entered unit can't convert (volume <-> mass without a density).
function _ingCostPoints(ing) {
  const cost = ing.cost || {};
  const dispCcy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const dispUnit = ((typeof getDisplayCostUnit === 'function') ? getDisplayCostUnit() : '') || cost.unit || 'kg';
  const entries = [{ ...cost }, ...(cost.history || [])].reverse();
  const pts = entries.map(e => {
    const ms = e.updatedAt ? Date.parse(e.updatedAt) : NaN;
    const own = (typeof costPerUnitInOwnCurrency === 'function') ? costPerUnitInOwnCurrency(e, dispUnit, ing.density, ing.densityUnit, ing.unitMass) : null;
    const v = (own == null) ? null : ((e.currency || 'USD') === dispCcy ? own : convertCurrencySync(own, e.currency || 'USD', dispCcy));
    return { ms, iso: e.updatedAt || '', value: (v == null || !isFinite(v)) ? null : v, entered: { value: e.value, currency: e.currency || 'USD', unit: e.unit || 'kg' }, source: e.source || '' };
  });
  return { pts, dispCcy, dispUnit };
}
function _ingCostSpanDays(ing) {
  const ms = _ingCostPoints(ing).pts.map(p => p.ms).filter(isFinite);
  return ms.length ? (Date.now() - Math.min(...ms)) / 86400000 : 0;
}
// 1Y / 3Y / All, only when the history is longer than a year (shorter ones
// already fit and a range would only hide points).
function _ingCostRangeHtml(ing) {
  const span = _ingCostSpanDays(ing);
  if (span <= 365) return '';
  const cur = _ingCostRange[ing.id] || 'all';
  const opts = [['1y', '1Y', 'The last 12 months'], ['3y', '3Y', 'The last 3 years'], ['all', 'All', 'Every recorded price']].filter(([v]) => v !== '3y' || span > 3 * 365);
  return `<span class="asm-toggle-group stab-seg" role="group" aria-label="Time range">${opts.map(([v, label, tip]) => {
    const on = v === cur;
    return `<button type="button" class="asm-toggle${on ? ' on' : ''}" aria-pressed="${on}" data-tip="${tip}" onclick="_ingCostSetRange('${ing.id}','${v}')">${label}</button>`;
  }).join('')}</span>`;
}
function _ingCostSetRange(id, v) {
  _ingCostRange[id] = v;
  const ing = (db.ingredients || []).find(i => i.id === id);
  if (!ing) return;
  const host = document.getElementById(`cost-range-${id}`);
  if (host) host.innerHTML = _ingCostRangeHtml(ing);
  _drawIngCostChart(ing);
}
function _ingCostToggleHistory(id) {
  _ingCostHistOpen[id] = !_ingCostHistOpen[id];
  const box = document.getElementById(`cost-hist-${id}`), btn = document.getElementById(`cost-hist-btn-${id}`);
  if (box) box.style.display = _ingCostHistOpen[id] ? '' : 'none';
  if (btn) {
    btn.setAttribute('aria-expanded', String(!!_ingCostHistOpen[id]));
    const ch = btn.querySelector('.fl-chev'); if (ch) ch.textContent = _ingCostHistOpen[id] ? '▴' : '▾';
  }
}
// Every entry, newest first: date, price as entered, in the display currency /
// unit when that differs, source, and the change from the entry before it.
function _ingCostHistoryHtml(ing) {
  const { pts, dispCcy, dispUnit } = _ingCostPoints(ing);
  const money = (v, c) => (typeof formatMoney === 'function') ? formatMoney(v, c) : `${c} ${v}`;
  const rows = pts.map((p, i) => {
    const prev = i > 0 ? pts[i - 1] : null;
    let chg = '<span style="color:var(--text-muted)">—</span>';
    if (prev && prev.value != null && p.value != null && prev.value > 0) {
      const pct = (p.value - prev.value) / prev.value * 100;
      chg = Math.abs(pct) < 0.05 ? '<span style="color:var(--text-muted)">no change</span>'
        : `<span style="color:${pct > 0 ? 'var(--danger)' : 'var(--dk-green-fg, #16a34a)'}">${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(1)}%</span>`;
    }
    const e = p.entered;
    const asEntered = `${money(parseFloat(e.value), e.currency)} / ${esc(e.unit)}`;
    // Every row carries the comparable price, so the column reads top to bottom.
    const disp = p.value == null
      ? `<span style="color:var(--text-muted)">can't convert</span>`
      : `${money(p.value, dispCcy)} / ${esc(dispUnit)}`;
    return `<tr><td>${esc(_ingCostDay(p.iso))}${i === pts.length - 1 ? ' <span class="cost-hist-now">current</span>' : ''}</td><td class="num">${asEntered}</td><td class="num">${disp}</td><td>${esc(p.source) || '<span style="color:var(--text-muted)">—</span>'}</td><td class="num">${chg}</td></tr>`;
  }).reverse().join('');
  return `<table class="cost-hist-table"><thead><tr><th>Date</th><th class="num">As entered</th><th class="num">In ${esc(dispCcy)} / ${esc(dispUnit)}</th><th>Source</th><th class="num">Change</th></tr></thead><tbody>${rows}</tbody></table>`;
}

// Staged inline price editor on the Cost tab. Like Identification/Regulatory it
// arms the navigate-away guard (_ingNavGuard) and the tab-click guard while dirty.
let _ingCostEditing = null, _ingCostDirty = false;
function _ingCostMarkDirty() {
  _ingCostDirty = true;
  const hint = document.querySelector('#tab-ing-cost .ing-edit-dirty-hint');
  if (hint) hint.style.display = '';
}
function _ingCostExitEdit() { _ingCostEditing = null; _ingCostDirty = false; }
function _ingCancelCostInline(ingId) { _ingCostExitEdit(); renderIngredientDetail(ingId); switchIngTab('cost'); }
function _openIngCostInlineEdit(ingId) {
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  if (!ing) return;
  const el = document.getElementById('cost-card-body-' + ingId);
  if (!el) return;
  _ingCostEditing = ingId; _ingCostDirty = false; _ingRegisterNavGuard();
  if (typeof flInlineEditBegin === 'function') flInlineEditBegin('ing-cost', {
    dbKey: 'ingredients', id: ingId, what: "this ingredient's price", part: r => r.cost || null,
    container: () => document.getElementById('cost-card-body-' + ingId),
    isOpen: () => _ingCostEditing === ingId && !!document.getElementById('ic-cost-val'),
    reopen: () => { _ingCancelCostInline(ingId); _openIngCostInlineEdit(ingId); },
    close: () => _ingCancelCostInline(ingId),
  });
  const cost = ing.cost || {};
  const ccyOpts = (typeof COST_CURRENCIES !== 'undefined' ? COST_CURRENCIES : [])
    .map(c => `<option value="${c.code}"${(cost.currency||'USD')===c.code?' selected':''}>${c.code} ${c.symbol}</option>`).join('');
  const _costUnits = typeof getCostUnits === 'function' ? getCostUnits() : (typeof COST_UNITS !== 'undefined' ? COST_UNITS : ['kg','g','L','mL','lb','oz']);
  // A wick is priced by the piece: its stock unit, not kg (round 12).
  const _defUnit = cost.unit || (ing.stockUnit && typeof flIsPieceUnit === 'function' && flIsPieceUnit(ing.stockUnit) ? ing.stockUnit : 'kg');
  const unitOpts = typeof flUnitOptionsHtml === 'function' ? flUnitOptionsHtml(_costUnits, _defUnit)   // grouped, 5 Dec
    : _costUnits.map(u => `<option${_defUnit===u?' selected':''}>${u}</option>`).join('');
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.d443c2a547", { defaultValue: "<div style=\"display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px\"> <div> <div style=\"font-size:11px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:4px\">Price</div> <div style=\"display:flex;gap:6px;align-items:center;flex-wrap:wrap\"> <input id=\"ic-cost-val\" type=\"number\" step=\"0.01\" min=\"0\" value=\"{{p0}}\" placeholder=\"0.00\" style=\"width:100px;font-size:15px;font-weight:600\" autofocus oninput=\"_ingCostMarkDirty()\" /> <select id=\"ic-cost-ccy\" style=\"width:90px\" onchange=\"_ingCostMarkDirty()\">{{p1}}</select> <span style=\"color:var(--text-muted);font-size:12px\">per</span> <select id=\"ic-cost-unit\" class=\"fl-unit-select\" style=\"width:90px\" onchange=\"_ingCostMarkDirty()\">{{p2}}</select> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"_lookupCostPriceInline('{{p3}}')\" title=\"Estimate price for this ingredient\" style=\"white-space:nowrap\"><img class=\"search-icon\" src=\"icns-svg/menu-bar/search.svg?v=a511dc8d72\" alt=\"\" style=\"width:13px;height:13px;vertical-align:-2px\"> Lookup</button> </div> <div id=\"ic-cost-lookup-msg\" style=\"font-size:11px;color:var(--dk-muted, #64748b);margin-top:4px\"></div> </div> <div> <div style=\"font-size:11px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:4px\">Source <span style=\"font-weight:400;text-transform:none\">(optional)</span></div> <input id=\"ic-cost-source\" list=\"ic-cost-source-list\" value=\"{{p4}}\" placeholder=\"Supplier, quote ref…\" style=\"width:100%\" oninput=\"_ingCostMarkDirty()\" />{{p5}} </div> </div> <div style=\"display:flex;gap:8px;align-items:center\"> <button class=\"btn btn-primary btn-sm\" onclick=\"_saveIngCostInline('{{p6}}')\">Save</button> <button class=\"btn btn-secondary btn-sm\" onclick=\"_ingCancelCostInline('{{p7}}')\">Cancel</button> <span class=\"ing-edit-dirty-hint\" style=\"font-size:12px;color:var(--text-muted);display:none;margin-left:4px\">● Unsaved changes</span> </div>", p0: cost.value != null ? cost.value : '', p1: ccyOpts, p2: unitOpts, p3: ingId, p4: esc(cost.source && cost.source !== 'manual' ? cost.source : ''), p5: typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('ic-cost-source-list', '', (db.ingredients || []).map(x => x && x.cost && x.cost.source).filter(v => v !== 'manual')) : '', p6: ingId, p7: ingId }) : (`
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px">
      <div>
        <div style="font-size:11px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:4px">Price</div>
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
          <input id="ic-cost-val" type="number" step="0.01" min="0" value="${cost.value != null ? cost.value : ''}" placeholder="0.00" style="width:100px;font-size:15px;font-weight:600" autofocus oninput="_ingCostMarkDirty()" />
          <select id="ic-cost-ccy" style="width:90px" onchange="_ingCostMarkDirty()">${ccyOpts}</select>
          <span style="color:var(--text-muted);font-size:12px">per</span>
          <select id="ic-cost-unit" class="fl-unit-select" style="width:90px" onchange="_ingCostMarkDirty()">${unitOpts}</select>
          <button type="button" class="btn btn-secondary btn-sm" onclick="_lookupCostPriceInline('${ingId}')" title="Estimate price for this ingredient" style="white-space:nowrap"><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt="" style="width:13px;height:13px;vertical-align:-2px"> Lookup</button>
        </div>
        <div id="ic-cost-lookup-msg" style="font-size:11px;color:var(--dk-muted, #64748b);margin-top:4px"></div>
      </div>
      <div>
        <div style="font-size:11px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;margin-bottom:4px">Source <span style="font-weight:400;text-transform:none">(optional)</span></div>
        <input id="ic-cost-source" list="ic-cost-source-list" value="${esc(cost.source && cost.source !== 'manual' ? cost.source : '')}" placeholder="Supplier, quote ref…" style="width:100%" oninput="_ingCostMarkDirty()" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('ic-cost-source-list', '', (db.ingredients || []).map(x => x && x.cost && x.cost.source).filter(v => v !== 'manual')) : ''}
      </div>
    </div>
    <div style="display:flex;gap:8px;align-items:center">
      <button class="btn btn-primary btn-sm" onclick="_saveIngCostInline('${ingId}')">Save</button>
      <button class="btn btn-secondary btn-sm" onclick="_ingCancelCostInline('${ingId}')">Cancel</button>
      <span class="ing-edit-dirty-hint" style="font-size:12px;color:var(--text-muted);display:none;margin-left:4px">● Unsaved changes</span>
    </div>`));
  el.querySelector('#ic-cost-val')?.focus();
}

function _saveIngCostInline(ingId) {
  if (typeof flInlineEditHeld === 'function' && flInlineEditHeld('ing-cost')) return;
  const valRaw = document.getElementById('ic-cost-val')?.value;
  const val    = parseFloat(valRaw);
  if (valRaw === '' || isNaN(val) || val < 0) { flRefuse('Enter a valid price.', 'ic-cost-val'); return; }
  const ccy    = document.getElementById('ic-cost-ccy')?.value    || 'USD';
  const unit   = document.getElementById('ic-cost-unit')?.value   || 'kg';
  const source = document.getElementById('ic-cost-source')?.value?.trim() || 'manual';
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  if (!ing) return;
  const prev = ing.cost;
  const prevHistory = prev?.history || [];
  const newCost = { value: val, currency: ccy, unit, source, updatedAt: new Date().toISOString() };
  const changed = !prev || prev.value !== val || prev.currency !== ccy || prev.unit !== unit;
  if (prev && changed) {
    const { history: _h, ...snap } = prev;
    newCost.history = [snap, ...prevHistory].slice(0, 50);
  } else {
    newCost.history = prevHistory;
  }
  updateIngredient(ingId, { cost: newCost });
  _ingCostExitEdit();
  renderIngredientDetail(ingId);
  switchIngTab('cost');
}

function _lookupCostPriceInline(ingId) {
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  const msg = document.getElementById('ic-cost-lookup-msg');
  const name = ing ? (ing.chemicalName || ing.name || '') : '';
  const cas  = ing ? (ing.cas || '') : '';
  if (!name && !cas) {
    if (msg) { msg.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.5de155ab2f", { defaultValue: "Ingredient has no name or CAS on record." }) : ('Ingredient has no name or CAS on record.')); msg.style.color = 'var(--danger)'; }
    return;
  }
  const hit = typeof lookupIngredientCost === 'function' ? lookupIngredientCost(name || cas) : null;
  if (hit) {
    const valEl  = document.getElementById('ic-cost-val');
    const ccyEl  = document.getElementById('ic-cost-ccy');
    const unitEl = document.getElementById('ic-cost-unit');
    if (valEl)  valEl.value  = hit.value;
    if (ccyEl)  ccyEl.value  = 'USD';
    if (unitEl) unitEl.value = hit.unit;
    _ingCostMarkDirty();   // lookup fills the staged form → unsaved until Save
    if (msg) {
      msg.style.color = 'var(--success)';
      msg.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.f4d5ec4308", { defaultValue: "Estimate <strong>${{p0}} / {{p1}}</strong> (matched \"{{p2}}\"). Verify against your vendor.", p0: hit.value, p1: esc(hit.unit), p2: esc(hit.matchedKey) }) : (`Estimate <strong>$${hit.value} / ${esc(hit.unit)}</strong> (matched "${esc(hit.matchedKey)}"). Verify against your vendor.`));
    }
    return;
  }
  if (msg) {
    msg.style.color = 'var(--text-muted)';
    const query = encodeURIComponent(`${name || cas} price per kg`);
    msg.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.46789177b2", { defaultValue: "No estimate on file. <a href=\"https://www.google.com/search?q={{p0}}\" target=\"_blank\" rel=\"noopener\" style=\"color:var(--primary)\">Search vendors <span class=\"fl-ar fl-ar-ne\"></span></a> and enter manually.", p0: query }) : (`No estimate on file. <a href="https://www.google.com/search?q=${query}" target="_blank" rel="noopener" style="color:var(--primary)">Search vendors <span class="fl-ar fl-ar-ne"></span></a> and enter manually.`));
  }
}

// Calendar ticks in LOCAL time (a UTC-midnight tick labelled with the local
// date read a day early in the US): hours for a history under two days, then
// days, months, years, ~6 labels.
function _ingCostTicks(minMs, maxMs) {
  const H = 3600000, DAY = 24 * H, TARGET = 6;
  if (!(isFinite(minMs) && isFinite(maxMs) && maxMs > minMs)) return { unit: 'day', values: [] };
  const span = maxMs - minMs;
  if (span < 2 * DAY) {
    const st = [1, 2, 3, 6, 12].find(h => span / (h * H) <= TARGET) || 12;
    const d = new Date(minMs); d.setMinutes(0, 0, 0);
    const values = [];
    for (let v = d.getTime(); v <= maxMs; v += H) { const h = new Date(v).getHours(); if (v >= minMs && h % st === 0) values.push(v); }
    return { unit: 'hour', values };
  }
  for (const st of [1, 2, 7, 14]) {
    if (span / (st * DAY) > TARGET) continue;
    const d = new Date(minMs); d.setHours(0, 0, 0, 0);
    const values = [];
    for (let k = 0; ; k++) {
      const v = new Date(d.getFullYear(), d.getMonth(), d.getDate() + k).getTime();
      if (v > maxMs) break;
      if (v >= minMs && k % st === 0) values.push(v);
    }
    return { unit: 'day', values };
  }
  for (const st of [1, 2, 3, 6, 12, 24, 60]) {
    if (span / (st * 30.4375 * DAY) > TARGET) continue;
    const d0 = new Date(minMs), values = [];
    for (let m = d0.getFullYear() * 12 + d0.getMonth(); ; m++) {
      const v = new Date(Math.floor(m / 12), m % 12, 1).getTime();
      if (v > maxMs) break;
      if (v >= minMs && m % st === 0) values.push(v);
    }
    return { unit: st >= 12 ? 'year' : 'month', values };
  }
  return { unit: 'year', values: [] };
}
function _drawIngCostChart(ing) {
  if (typeof Chart === 'undefined') return;
  if (!ing.cost?.history?.length) return;
  const canvas = document.getElementById(`chart-ing-cost-${ing.id}`);
  if (!canvas) return;
  try { Chart.getChart(canvas)?.destroy(); } catch (_) {}
  const { pts, dispCcy, dispUnit } = _ingCostPoints(ing);
  const real = pts.filter(p => p.value != null && isFinite(p.ms));
  if (!real.length) return;
  const DAY = 86400000, now = Date.now();
  // A real time axis (ms), not one evenly spaced slot per entry; a step line,
  // because a price holds until it changes; and a flat run on to today.
  const range = _ingCostRange[ing.id] || 'all';
  const lo = (range === '1y' && _ingCostSpanDays(ing) > 365) ? now - 365 * DAY
    : (range === '3y' && _ingCostSpanDays(ing) > 3 * 365) ? now - 3 * 365 * DAY : -Infinity;
  const data = real.filter(p => p.ms >= lo).map(p => ({ x: p.ms, y: p.value, p }));
  const before = real.filter(p => p.ms < lo).pop();
  if (before) data.unshift({ x: lo, y: before.value, synthetic: true });   // the price in force when the window opens
  const last = real[real.length - 1];
  if (now > last.ms) data.push({ x: now, y: last.value, synthetic: true, today: true });
  const xs = data.map(d => d.x), minX = Math.min(...xs), maxX = Math.max(...xs);
  const pad = Math.max((maxX - minX) * 0.04, 3600000);
  const money = v => (typeof formatMoney === 'function') ? formatMoney(v, dispCcy) : v;
  const fmtDay = (ms, unit) => {
    const d = new Date(ms);
    if (unit === 'year') return String(d.getFullYear());
    if (unit === 'month') return d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
    // Midnight names the day, so an hour axis still says which date it is on.
    if (unit === 'hour') return d.getHours() === 0 ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : d.toLocaleTimeString(undefined, { hour: 'numeric' });
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  };
  new Chart(canvas, {
    type: 'line',
    data: {
      datasets: [{
        label: `Price (${dispCcy}/${dispUnit})`,
        data,
        parsing: false,
        stepped: true,
        borderColor: '#2563eb',
        backgroundColor: 'rgba(37,99,235,0.1)',
        fill: true,
        pointRadius: data.map(d => d.synthetic ? 0 : 4),
        pointHoverRadius: data.map(d => d.synthetic ? 0 : 6),
        pointBackgroundColor: '#2563eb',
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'nearest', intersect: false, axis: 'x' },
      plugins: {
        legend: { display: false },
        tooltip: {
          filter: item => !item.raw.synthetic,
          callbacks: {
            title: items => { const p = items[0] && items[0].raw && items[0].raw.p; /* every hovered point filtered out (synthetic) → no title */ return p ? new Date(p.ms).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; },
            label: item => `${money(item.raw.y)} / ${dispUnit}`,
            afterLabel: item => {
              const p = item.raw.p; if (!p) return '';
              const e = p.entered, lines = [];
              if (e.currency !== dispCcy || e.unit !== dispUnit) lines.push(`Entered ${(typeof formatMoney === 'function') ? formatMoney(parseFloat(e.value), e.currency) : e.value} / ${e.unit}`);
              if (p.source) lines.push(`Source: ${p.source}`);
              return lines;
            },
          },
        },
      },
      scales: {
        y: { beginAtZero: false, grace: '10%', ticks: { callback: v => money(v) } },
        x: {
          type: 'linear', min: minX - pad, max: maxX + pad,
          afterBuildTicks: sc => {
            const t = _ingCostTicks(sc.min, sc.max);
            sc.$costTickUnit = t.unit; sc.ticks = t.values.map(value => ({ value }));
          },
          ticks: { font: { size: 10 }, maxRotation: 0, autoSkip: true, callback: function (v) { return fmtDay(v, this.$costTickUnit); } },
        },
      },
    },
  });
}

// ============================================================
// CUSTOM FIELDS — user-defined name / info / value / unit rows
// ============================================================

// Curated unit list for custom fields. Combines common scientific units
// with cost units (mass / volume / length / count + user-defined ones).
const CUSTOM_FIELD_SCIENTIFIC_UNITS = [
  '%', 'ppm', 'ppb', 'pH', 'HLB', 'RI',
  'mol/L', 'mmol/L', 'µmol/L',
  'mPa·s', 'cP', 'Pa·s',
  '°C', '°F', 'K',
  'bar', 'kPa', 'psi', 'mmHg',
  'mg/L', 'µg/L', 'mg/kg',
  // Food / nutrition (per 100 g or 100 mL of the ingredient, as on a label)
  'g/100g', 'mg/100g', 'µg/100g', 'kcal/100g', 'kJ/100g', 'g/100mL', 'mg/100mL',
];

function _customFieldUnitList(selected) {
  const seen = new Set();
  const out = [];
  const push = u => { if (u != null && !seen.has(u)) { seen.add(u); out.push(u); } };
  CUSTOM_FIELD_SCIENTIFIC_UNITS.forEach(push);
  if (typeof getCostUnits === 'function') getCostUnits().forEach(push);
  // Make sure the currently selected unit is always present (handles
  // legacy free-text values from before the dropdown existed).
  if (selected) push(selected);
  return out;
}

function _customFieldUnitOptionsHtml(selected) {
  const units = _customFieldUnitList(selected);
  const noneSelected = !selected;
  return `<option value=""${noneSelected ? ' selected' : ''}>— none —</option>`
    + units.map(u => `<option value="${esc(u)}"${u===selected ? ' selected' : ''}>${esc(u)}</option>`).join('');
}

// Field-name suggestions with their usual unit (Jun, 2026-10-06). Custom
// fields are free text per ingredient, so nothing tied "protein" here to
// "protein" there: one ingredient in mg/100g among g/100g ones made Energy
// wrong in silence, and "protien" simply missed. Typing a name now offers the
// names this workspace already uses, each with its most common unit and how
// many ingredients carry it; picking one fills the unit when it's still empty.
// A fresh workspace starts from the fields the theoretical-parameter presets
// read. Learned from the data, so there is no definitions page to keep.
// Every line of the nutrition label is a starter too (dogfood, 12 Dec: a Free user typing "ener" was offered nothing,
// so there was no way to know the label reads "energy").
const CUSTOM_FIELD_STARTERS = [
  ['energy', 'kcal/100g'], ['fat', 'g/100g'], ['sat_fat', 'g/100g'], ['trans_fat', 'g/100g'], ['cholesterol', 'mg/100g'],
  ['sodium', 'mg/100g'], ['carb', 'g/100g'], ['fiber', 'g/100g'], ['sugar', 'g/100g'], ['added_sugar', 'g/100g'],
  ['protein', 'g/100g'], ['vit_d', 'mcg/100g'], ['calcium', 'mg/100g'], ['iron', 'mg/100g'], ['potassium', 'mg/100g'],
  ['solids', '%'],
];
function _customFieldCatalog() {
  const by = new Map();   // lower-case name → { name, count, units: { unit: n }, names: { casing: n } }
  ((typeof db !== 'undefined' && db && db.ingredients) || []).forEach(ing => {
    if (!ing || ing.deletedAt) return;
    const seen = new Set();
    (ing.customFields || []).forEach(f => {
      const nm = String((f && f.name) || '').trim();
      if (!nm) return;
      const k = nm.toLowerCase();
      const e = by.get(k) || { name: nm, count: 0, units: {}, names: {} };
      if (!seen.has(k)) { e.count++; seen.add(k); }
      e.names[nm] = (e.names[nm] || 0) + 1;
      const u = String(f.unit || '').trim();
      if (u) e.units[u] = (e.units[u] || 0) + 1;
      by.set(k, e);
    });
  });
  const top = (o) => Object.keys(o).sort((a, b) => o[b] - o[a])[0] || '';
  const out = [...by.values()].map(e => ({ name: top(e.names), unit: top(e.units), count: e.count }));
  CUSTOM_FIELD_STARTERS.forEach(([name, unit]) => { if (!by.has(name)) out.push({ name, unit, count: 0 }); });
  return out.sort((a, b) => (b.count - a.count) || a.name.localeCompare(b.name));
}
function _customFieldSuggestHtml() {
  return `<datalist id="cf-name-suggest" data-fl-order="source">${_customFieldCatalog().map(e =>
    `<option value="${esc(e.name)}" label="${esc([e.unit, e.count ? `on ${e.count} ingredient${e.count === 1 ? '' : 's'}` : 'suggested'].filter(Boolean).join(' · '))}"></option>`).join('')}</datalist>`;
}
// Name typed or picked → fill the usual unit, only while the unit is empty
// (never overrides a choice). Case-insensitive, like the formula engine.
// A custom field that repeats a built-in field or another custom field (Jun, 15 Dec: "should we prompt when duplicated
// custom fields are added, like Solids?"). In formulas a custom field silently wins over a built-in field of the same
// name, so two values would disagree. Only names added or changed now; ones already saved are left alone. → text or ''.
const _CF_BUILTIN = [
  [/^(solids|nv\s*%?|non-?volatiles?)$/i, 'Solids has its own field under Properties.'],
  [/^density$/i, 'Density has its own field under Properties.'],
  [/^(mw|molecular weight)$/i, 'Molecular weight has its own field under Properties.'],
  [/^purity$/i, 'Purity has its own field under Properties.'],
  [/^(tg|glass transition)$/i, 'Tg has its own field under Properties.'],
  [/^(cas|cas number|cas no\.?)$/i, 'CAS Number has its own field under Identification.'],
];
function _cfClash(row) {
  const inp = row && row.querySelector('.cf-name');
  const name = String((inp && inp.value) || '').trim();
  if (!name || name.toLowerCase() === String(inp.dataset.orig || '').trim().toLowerCase()) return '';
  const b = _CF_BUILTIN.find(([re]) => re.test(name));
  if (b) return b[1];
  const twin = [...document.querySelectorAll('#cf-rows .cf-row .cf-name')].some(o => o !== inp && String(o.value || '').trim().toLowerCase() === name.toLowerCase());
  return twin ? `There is already a custom field named ${name}.` : '';
}
function _cfClashShow(row) {
  if (!row) return '';
  const msg = _cfClash(row);
  let el = row.nextElementSibling && row.nextElementSibling.classList.contains('cf-clash') ? row.nextElementSibling : null;
  if (!msg) { if (el) el.remove(); return ''; }
  if (!el) { el = document.createElement('div'); el.className = 'cf-clash'; el.style.cssText = 'margin:-2px 0 8px;font-size:11.5px;line-height:1.4;color:var(--dk-amber-fg, #92400e)'; row.after(el); }
  el.textContent = msg;
  return msg;
}
function onCustomFieldNameChange(inp) {
  _cfClashShow(inp && inp.closest('.cf-row'));
  const row = inp && inp.closest('.cf-row');
  const sel = row && row.querySelector('.cf-unit');
  if (!sel || sel.value) return;
  const k = String(inp.value || '').trim().toLowerCase();
  const hit = k && _customFieldCatalog().find(e => e.name.toLowerCase() === k);
  if (!hit || !hit.unit) return;
  if (![...sel.options].some(o => o.value === hit.unit)) {
    sel.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.2ac12b8929", { defaultValue: "{{p0}}<option value=\"__define__\">+ Define new unit…</option>", p0: _customFieldUnitOptionsHtml(hit.unit) }) : (_customFieldUnitOptionsHtml(hit.unit) + '<option value="__define__">+ Define new unit…</option>'));
  }
  sel.value = hit.unit;
  sel.dataset.prev = hit.unit;
}

function _customFieldRowHtml(f = {}) {
  return `<div class="cf-row" style="display:grid;grid-template-columns:1.4fr 1.8fr 1fr 0.9fr 30px;gap:6px;align-items:center;margin-bottom:6px">
    <input class="cf-name" value="${esc(f.name || '')}" data-orig="${esc(f.name || '')}" placeholder="Field name *" list="cf-name-suggest" autocomplete="off" onfocus="_cfEnsureSuggest()" onchange="onCustomFieldNameChange(this)" oninput="if (!event.inputType || event.inputType === 'insertReplacementText') onCustomFieldNameChange(this)" />
    <input class="cf-info" value="${esc(f.info || '')}" placeholder="Description (optional)" />
    <input class="cf-value" value="${esc(f.value == null ? '' : String(f.value))}" placeholder="Value" />
    <select class="cf-unit fl-unit-select" onchange="onCustomFieldUnitChange(this)">
      ${_customFieldUnitOptionsHtml(f.unit || '')}
      <option value="__define__">+ Define new unit…</option>
    </select>
    <button type="button" class="btn btn-secondary btn-sm" style="padding:4px 6px" onclick="this.parentElement.remove()" title="Remove"><span class="fl-cross" aria-hidden="true"></span></button>
  </div>`;
}

// Handle the "+ Define new unit…" sentinel option. Mirrors the cost-per-unit
// behaviour: opens openDefineUnitModal and on save splices the new unit into
// the select so the user sees it immediately.
function onCustomFieldUnitChange(sel) {
  if (sel.value !== '__define__') return;
  const prev = sel.dataset.prev || '';
  openDefineUnitModal('', name => {
    if (!name) { sel.value = prev; return; }
    sel.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.2ac12b8929", { defaultValue: "{{p0}}<option value=\"__define__\">+ Define new unit…</option>", p0: _customFieldUnitOptionsHtml(name) }) : (_customFieldUnitOptionsHtml(name) + '<option value="__define__">+ Define new unit…</option>'));
    sel.value = name;
    sel.dataset.prev = name;
  });
  // Restore display while the sub-modal is open
  sel.value = prev;
}

function _renderCustomFieldRows(fields) {
  if (!fields || !fields.length) return '';
  return fields.map(_customFieldRowHtml).join('');
}

// The name list lives beside the rows in the ingredient modal; the detail page's inline editor moves the rows out and
// left it behind, so its name box offered nothing (dogfood, 12 Dec). Put one in the page whenever a row needs it.
function _cfEnsureSuggest() {
  if (typeof document === 'undefined') return;
  const had = document.getElementById('cf-name-suggest');
  if (had && !had.hasAttribute('data-cf-page')) return;   // the modal's own list
  if (had) had.remove();   // the page's copy, made again so it counts what was saved since
  document.body.insertAdjacentHTML('beforeend', _customFieldSuggestHtml().replace('<datalist ', '<datalist data-cf-page '));
}
function addCustomFieldRow() {
  const wrap = document.getElementById('cf-rows');
  if (!wrap) return;
  _cfEnsureSuggest();
  wrap.insertAdjacentHTML('beforeend', _customFieldRowHtml());
  // focus the new name input
  const rows = wrap.querySelectorAll('.cf-row');
  rows[rows.length - 1]?.querySelector('.cf-name')?.focus();
}

// Read all rows from the modal, dropping any with a blank name
function _readCustomFieldRows() {
  const out = [];
  document.querySelectorAll('#cf-rows .cf-row').forEach(row => {
    const name = row.querySelector('.cf-name')?.value.trim() || '';
    if (!name) return;
    out.push({
      name,
      info:  row.querySelector('.cf-info')?.value.trim()  || '',
      value: row.querySelector('.cf-value')?.value.trim() || '',
      unit:  row.querySelector('.cf-unit')?.value.trim()  || '',
    });
  });
  return out;
}

// Detail-view rendering of saved custom fields. Nutrition values (a unit per 100 g or 100 mL, as USDA fills them) get a
// card of their own with the USDA source line; the rest stay under Custom Fields (Jun, 17 Nov: "the USDA line isn't a
// custom field"). Both close the Identification tab's single column (the two-column try was reverted, 17 Nov).
const _ING_NUTR_UNIT = /\/\s*100\s*(g|ml)$/i;
function _ingFieldGridHtml(fields) {
  return `<div class="detail-grid">
        ${fields.map(f => `
          <div class="detail-field" ${f.info ? `title="${esc(f.info)}"` : ''}>
            <div class="label">${esc(f.name)}${f.info ? ' <span style="text-transform:none;color:var(--text-muted);font-weight:400">ⓘ</span>' : ''}</div>
            <div class="value">${(f.value != null && String(f.value) !== '') ? esc(String(f.value)) : '<span style="color:var(--text-muted)">—</span>'}${f.unit ? ` <span translate="no" style="font-size:0.85em;color:var(--text-muted)">${esc(f.unit)}</span>` : ''}</div>
            ${f.info ? `<div style="font-size:11px;color:var(--text-muted);margin-top:2px;font-style:italic">${esc(f.info)}</div>` : ''}
          </div>
        `).join('')}
      </div>`;
}
function _ingCustomFieldsHtml(ing) {
  const solCf = typeof flIngSolids === 'function' ? flIngSolids(ing).cf : null;   // shown under Properties
  const all = (ing.customFields || []).filter(f => f !== solCf);
  const nutr = all.filter(f => _ING_NUTR_UNIT.test(String(f.unit || '').trim())), rest = all.filter(f => !nutr.includes(f));
  const src = ing.fdc && ing.fdc.id && typeof _usdaSourceHtml === 'function' ? _usdaSourceHtml(ing.fdc, false) : '';
  const nutrCard = (nutr.length || src) ? `<div class="card ing-nutr-card"><div class="card-body">
      <h3 class="ing-section-h">Nutrition <span class="ing-section-sub">per 100 g or 100 mL</span></h3>
      ${src ? `<div class="usda-srcline" style="margin-bottom:10px">${src}</div>` : ''}
      ${nutr.length ? _ingFieldGridHtml(nutr) : ''}
    </div></div>` : '';
  const restCard = rest.length ? `<div class="card"><div class="card-body">
      <h3 class="ing-section-h">Custom Fields</h3>
      ${_ingFieldGridHtml(rest)}
    </div></div>` : '';
  return nutrCard + restCard;
}

// ============================================================
// SAFETY SECTION — GHS pictograms, H/P codes, SDS attachments
// ============================================================
// Section heading with an optional "Clear all". Shown only from
// _GHS_CLEAR_MIN entries up: below that the per-row ✕ is already the right
// tool, while a PubChem lookup or SDS extract on a mixture can drop 15 H-codes
// and 20 P-codes, and pruning those one ✕ at a time is the annoyance.
const _GHS_CLEAR_MIN = 3;
function _ghsSectionHeadHtml(label, ingId, kind, count, editing) {
  const clear = (editing && count >= _GHS_CLEAR_MIN)
    ? `<button class="ghs-clear-all" onclick="clearSafetyGroup('${ingId}','${kind}')" title="Remove all ${count} from this ingredient">Clear all (${count})</button>`
    : '';
  return `<div style="display:flex;align-items:baseline;gap:8px">
    <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600">${esc(label)}</div>
    ${clear}
  </div>`;
}

function _ingSafetySectionHtml(ing, editing = true) {
  const s = ing.safety || {};
  const sds = (typeof ingDocuments === 'function') ? ingDocuments(ing, 'SDS') : (ing.sds || []);
  const canLookup = !!(ing.cas || ing.name);

  // Pictograms — each gets a ✕ to prune a wrong one (parity with H/P codes),
  // plus a "+ Add pictogram" button below (parity with "+ Add H/P-code").
  const pictoHtml = (s.pictograms && s.pictograms.length)
    ? `<div style="display:flex;flex-wrap:wrap;gap:14px;margin-top:10px">
        ${s.pictograms.map(k => _editablePictogramHtml(ing.id, k, editing)).join('')}
      </div>`
    : `<div style="font-size:13px;color:var(--text-muted);font-style:italic;margin-top:6px">No GHS pictograms on file.</div>`;

  // H / P statements — code chip + inline description (PubChem-fetched
  // override OR fallback dictionary). Each row has a hover-visible ✕
  // button so users can prune incorrect codes; the kind/color/ingId are
  // captured in the onclick for the remove handler.
  const codeList = (codes, descMap, color, kind) => {
    const list = (codes && codes.length)
      ? codes.map(c => {
          const desc = (typeof ghsDescribe === 'function') ? ghsDescribe(c, descMap) : (descMap?.[c] || null);
          const descHtml = desc
            ? `<div class="ghs-code-desc">${esc(desc)}</div>`
            : `<div class="ghs-code-desc unknown">(no description on file — add manually if you have one)</div>`;
          return `<div class="ghs-code-row">
            <span class="ghs-code-pill" style="border-color:${color};color:${color}">${esc(c)}</span>
            ${descHtml}
            ${editing ? `<button class="ghs-code-del" onclick="removeSafetyCodeAndRefresh('${ing.id}','${kind}','${escJsAttr(c)}')" title="Remove this code from this ingredient"><span class="fl-cross" aria-hidden="true"></span></button>` : ''}
          </div>`;
        }).join('')
      : `<div style="font-size:12px;color:var(--text-muted);font-style:italic;margin-top:6px">None on file.</div>`;
    const addBtn = editing ? `<button class="btn btn-secondary btn-sm btn-mini" style="margin-top:8px;font-size:11px;padding:3px 10px" onclick="promptAddSafetyCode('${ing.id}','${kind}')" title="Add a ${kind === 'hazard' ? 'hazard (H-code)' : 'precautionary (P-code)'} statement manually">+ Add ${kind === 'hazard' ? 'H' : 'P'}-code</button>` : '';
    return list + addBtn;
  };

  // SDS files
  const canDocExpiry = (typeof hasFeature === 'function') ? hasFeature('docs.expiry') : false;
  const sdsHtml = sds.length
    ? `<div style="display:flex;flex-direction:column;gap:6px;margin-top:8px">
        ${sds.map((f, idx) => `<div style="display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:8px;padding:6px 10px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px;font-size:12px">
          ${flFileIconHtml(f.filename, f.mime || f.type)}
          <span style="min-width:0"><span role="button" tabindex="0" onclick="downloadIngredientDoc('${ing.id}','${f.id}',true)" style="display:block;color:var(--primary);cursor:pointer;text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(f.filename)}</span>${typeof flFileAddedHtml === 'function' ? flFileAddedHtml(f.addedBy, f.uploadedAt, f.addedByName) : ''}</span>
          <span style="display:flex;align-items:center;gap:6px">
            ${typeof _docExpiryBadgeHtml === 'function' ? _docExpiryBadgeHtml(f, canDocExpiry) : ''}
            <span style="color:var(--text-muted)">${(f.size / 1024).toFixed(0)} KB</span>
            ${editing && typeof _docDatesBtnHtml === 'function' ? _docDatesBtnHtml(f, canDocExpiry) : ''}
            ${editing ? `<button class="btn btn-secondary btn-sm btn-mini" style="padding:2px 6px;font-size:11px" onclick="removeSdsAndRefresh('${ing.id}', ${idx})"><span class="fl-cross" aria-hidden="true"></span></button>` : ''}
          </span>
          ${editing && typeof _docDatesEditorHtml === 'function' ? _docDatesEditorHtml(ing, f, canDocExpiry) : ''}
        </div>`).join('')}
      </div>`
    : `<div style="font-size:12px;color:var(--text-muted);font-style:italic;margin-top:6px">No SDS files attached.</div>`;
  const sdsFull = (sds.length >= SDS_MAX_FILES);

  return `
    <section>
      <h3 class="ing-section-h">Safety</h3>

      ${editing ? `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <button class="btn btn-secondary btn-sm" onclick="lookupSafetyFromPubchem('${ing.id}')" ${canLookup ? '' : 'disabled'} title="${canLookup ? 'Fetch GHS classification from PubChem using CAS or name' : 'Enter a CAS or name first'}">
          <img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> Lookup safety (PubChem)
        </button>
        ${typeof _sdsExtractBtnHtml === 'function' ? _sdsExtractBtnHtml(ing, sds) : ''}
        ${s.updatedAt ? `<span style="font-size:11px;color:var(--text-muted)">Updated ${_ingCostDay(s.updatedAt)}${s.source ? ' · ' + esc(s.source) : ''}</span>` : ''}
        <span id="safety-lookup-msg" style="font-size:11px;color:var(--text-muted);margin-left:6px"></span>
      </div>` : (s.updatedAt ? `<div style="font-size:11px;color:var(--text-muted);margin-bottom:10px">Updated ${_ingCostDay(s.updatedAt)}${s.source ? ' · ' + esc(s.source) : ''}</div>` : '')}

      <div style="margin-bottom:14px">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
          <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600">Safety Data Sheets (max ${SDS_MAX_FILES})</div>
          ${editing ? `<button class="btn btn-secondary btn-sm" style="margin-left:auto" onclick="${sdsFull ? '' : `uploadSdsClick('${ing.id}')`}" ${sdsFull ? 'disabled title="Limit reached"' : `title="Upload a PDF SDS (max ${(SDS_MAX_BYTES / 1048576).toFixed(0)} MB)"`}>${ICON.upload} Upload</button>
          <a class="btn btn-secondary btn-sm" href="${sdsSearchUrl(ing.name, ing.cas)}" target="_blank" rel="noopener" title="Search vendors for SDS"><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> Find online</a>` : ''}
        </div>
        ${sdsHtml}
      </div>

      <div style="margin-bottom:14px">
        ${_ghsSectionHeadHtml('Pictograms', ing.id, 'pictograms', ((s.pictograms) || []).length, editing)}
        ${pictoHtml}
        ${editing ? `<button class="btn btn-secondary btn-sm btn-mini" style="margin-top:8px;font-size:11px;padding:3px 10px" onclick="promptAddPictogram('${ing.id}')" title="Add a GHS pictogram manually">+ Add pictogram</button>` : ''}
      </div>

      <div style="margin-bottom:14px">
        ${_ghsSectionHeadHtml('Hazard Statements (H-codes)', ing.id, 'hazard', ((s.hazardStatements) || []).length, editing)}
        ${codeList(s.hazardStatements, s.hazardDescriptions, 'var(--danger)', 'hazard')}
      </div>

      <div style="margin-bottom:14px">
        ${_ghsSectionHeadHtml('Precautionary Statements (P-codes)', ing.id, 'precautionary', ((s.precautionaryStatements) || []).length, editing)}
        ${codeList(s.precautionaryStatements, s.precautionaryDescriptions, 'var(--primary)', 'precautionary')}
      </div>

    </section>`;
}

// Compact safety pane for inside the Add/Edit modal. Disabled for new
// ingredients (no id yet) — user must save first to attach data.
function _ingModalSafetyHtml(ing) {
  if (!ing || !ing.id) {
    return `<div style="font-size:12.5px;color:var(--text-muted);padding:10px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
      Save the ingredient first to look up GHS classification or attach SDS files.
    </div>`;
  }
  const s = ing.safety || {};
  const sds = (typeof ingDocuments === 'function') ? ingDocuments(ing, 'SDS') : (ing.sds || []);
  const sdsFull = sds.length >= SDS_MAX_FILES;
  const canLookup = !!(ing.cas || ing.name);
  const pictoHtml = (s.pictograms && s.pictograms.length)
    ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">
        ${s.pictograms.map(k => (typeof ghsPictogramHtml === 'function' ? ghsPictogramHtml(k, { size: 32, withLabel: false }) : '')).join('')}
      </div>`
    : `<div style="font-size:12px;color:var(--text-muted);font-style:italic;margin-top:4px">No pictograms.</div>`;
  const codeRow = (codes, color) => codes && codes.length
    ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px">
        ${codes.map(c => `<span class="ghs-code-pill" style="border-color:${color};color:${color}">${esc(c)}</span>`).join('')}
      </div>`
    : `<div style="font-size:12px;color:var(--text-muted);font-style:italic;margin-top:4px">None.</div>`;
  const sdsHtml = sds.length
    ? `<div style="display:flex;flex-direction:column;gap:4px;margin-top:6px">
        ${sds.map((f, idx) => `<div style="display:flex;align-items:center;gap:8px;padding:4px 8px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px;font-size:12px">
          ${flFileIconHtml(f.filename, f.mime || f.type)}
          <span style="flex:1;min-width:0"><span role="button" tabindex="0" onclick="downloadIngredientDoc('${ing.id}','${f.id}',true)" style="color:var(--primary);cursor:pointer;text-decoration:none">${esc(f.filename)}</span>${typeof flFileAddedHtml === 'function' ? flFileAddedHtml(f.addedBy, f.uploadedAt, f.addedByName) : ''}</span>
          <span style="color:var(--text-muted)">${(f.size / 1024).toFixed(0)} KB</span>
          <button type="button" class="btn btn-secondary btn-sm btn-mini" style="padding:2px 6px;font-size:11px" onclick="removeSdsFromModal('${ing.id}', ${idx})"><span class="fl-cross" aria-hidden="true"></span></button>
        </div>`).join('')}
      </div>`
    : `<div style="font-size:12px;color:var(--text-muted);font-style:italic;margin-top:4px">No SDS files attached.</div>`;
  return `
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">
      <button type="button" class="btn btn-secondary btn-sm" onclick="lookupSafetyFromModal('${ing.id}')" ${canLookup ? '' : 'disabled'}><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> Lookup (PubChem)</button>
      ${typeof _sdsExtractBtnHtml === 'function' ? _sdsExtractBtnHtml(ing, sds) : ''}
      ${s.updatedAt ? `<span style="font-size:11px;color:var(--text-muted)">Updated ${_ingCostDay(s.updatedAt)}${s.source ? ' · ' + esc(s.source) : ''}</span>` : ''}
      <span id="modal-safety-msg" style="font-size:11px;color:var(--text-muted);margin-left:6px"></span>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px">
      <div>
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600">Pictograms</div>
        ${pictoHtml}
      </div>
      <div>
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600">H-codes</div>
        ${codeRow(s.hazardStatements, 'var(--danger)')}
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-top:8px">P-codes</div>
        ${codeRow(s.precautionaryStatements, 'var(--primary)')}
      </div>
    </div>
    <div>
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px">
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600">Safety Data Sheets (max ${SDS_MAX_FILES})</div>
        <span style="margin-left:auto">${flQuietLinksHtml([{ text: 'Upload', onclick: `uploadSdsFromModal('${ing.id}')`, disabled: sdsFull, title: sdsFull ? 'Limit reached' : `Upload a PDF SDS (max ${(SDS_MAX_BYTES / 1048576).toFixed(0)} MB)` }, { text: 'Find online', href: sdsSearchUrl(ing.name, ing.cas), title: 'Search vendors for SDS' }])}</span>
      </div>
      ${sdsHtml}
    </div>`;
}

function _refreshModalSafetyPane(ingredientId) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  const pane = document.getElementById('modal-safety-pane');
  if (ing && pane) pane.innerHTML = _ingModalSafetyHtml(ing);
}

// Persist a direct-mutation ingredient edit AND enqueue a cloud sync.
// Used by sub-object editors (safety lookup, SMILES fetch, price CSV) that
// mutate the ingredient in place and would otherwise only saveDB() locally,
// so the change never reached other workspace members. Stamps updatedAt
// (LWW) and fires the Pro sync hook. (Note: structureImg is intentionally
// kept device-local — it's stripped from the synced row in entities.js.)
function _ingSyncSave(ing) { _persistAndSync('ingredient', ing); }   // see _persistAndSync (db.js)

async function lookupSafetyFromModal(ingredientId) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing) return;
  const msg = document.getElementById('modal-safety-msg');
  if (msg) { msg.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.22eb49d829", { defaultValue: "Looking up…" }) : ('Looking up…')); msg.style.color = 'var(--text-muted)'; }
  // Use the CAS / name currently in the form (may be unsaved edits)
  const cas  = (document.getElementById('f-cas')?.value || ing.cas || '').trim();
  const name = (document.getElementById('f-chemname')?.value || document.getElementById('f-name')?.value || ing.chemicalName || ing.name || '').trim();
  // Polymorph hint: the DISPLAY name / grade carry "rutile" / "(R-706)" even when
  // the lookup itself resolves by CAS or cleaned chemical name.
  const polyHint = [document.getElementById('f-name')?.value, ing.name, ing.grade, name].filter(Boolean).join(' ');
  const res = await lookupGhsFromPubchem(cas || name, polyHint);
  if (!res || res.error) {
    if (msg) { msg.textContent = res?.error || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.40570140be", { defaultValue: "Lookup failed." }) : ('Lookup failed.')); msg.style.color = 'var(--danger)'; }
    return;
  }
  if (res.notClassified) {
    if (msg) { msg.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.c45b0d1f40", { defaultValue: "Not classified — {{p0}}. No hazard codes added.", p0: res.consensusNote }) : (`Not classified — ${res.consensusNote}. No hazard codes added.`)); msg.style.color = 'var(--text)'; }
    return;
  }
  const stats = _mergeSafetyIntoIngredient(ing, res);
  _ingSyncSave(ing);
  if (msg) {
    msg.textContent = _safetyMergeMessage(stats);
    msg.style.color = 'var(--text)';
  }
  _refreshModalSafetyPane(ingredientId);
}

function uploadSdsFromModal(ingredientId) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/pdf';
  input.onchange = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const res = await attachSdsFile(ingredientId, file);
    if (res?.error) { toast(res.error); return; }
    _refreshModalSafetyPane(ingredientId);
  };
  input.click();
}

function removeSdsFromModal(ingredientId, idx) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  const f = (typeof ingDocuments === 'function' ? ingDocuments(ing, 'SDS') : (ing?.sds || []))[idx];
  const label = f?.filename || `SDS file ${idx + 1}`;
  confirmDataAction({ title: `Delete "${esc(label)}"?`, message: _sdsRemoveMessage(label), confirmLabel: 'Delete', danger: true, onConfirm: () => { removeSdsFile(ingredientId, idx, true); _refreshModalSafetyPane(ingredientId); } });
}

// PubChem GHS lookup → MERGE into ing.safety (detail page version).
// Was previously wholesale-overwrite which silently wiped manually-
// added codes / pictograms. Now merges via _mergeSafetyIntoIngredient
// so user additions survive re-lookup.
async function lookupSafetyFromPubchem(ingredientId) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing) return;
  const msg = document.getElementById('safety-lookup-msg');
  if (msg) { msg.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.22eb49d829", { defaultValue: "Looking up…" }) : ('Looking up…')); msg.style.color = 'var(--text-muted)'; }
  const polyHint = [ing.name, ing.chemicalName, ing.grade].filter(Boolean).join(' ');
  const res = await lookupGhsFromPubchem(ing.cas || _chemNameFor(ing), polyHint);
  if (!res || res.error) {
    if (msg) { msg.textContent = res?.error || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.40570140be", { defaultValue: "Lookup failed." }) : ('Lookup failed.')); msg.style.color = 'var(--danger)'; }
    return;
  }
  if (res.notClassified) {
    if (msg) { msg.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.f32b1d66e6", { defaultValue: "Not classified — {{p0}}.", p0: res.consensusNote }) : (`Not classified — ${res.consensusNote}.`)); msg.style.color = 'var(--text)'; }
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.ff94ec414a", { defaultValue: "PubChem: not classified — {{p0}}.", p0: res.consensusNote }) : (`PubChem: not classified — ${res.consensusNote}.`)));
    return;
  }
  const stats = _mergeSafetyIntoIngredient(ing, res);
  _ingSyncSave(ing);
  if (typeof toast === 'function') toast(_safetyMergeMessage(stats));
  renderIngredientDetail(ingredientId);
}

// Merge a PubChem GHS lookup result into ing.safety without dropping
// any manual additions. The strategy:
//   * Codes (pictograms, H-statements, P-statements) → SET UNION.
//     If the user added H225 manually and PubChem returns H319, the
//     merged list has both. Sorted on the way out for stable display.
//   * Descriptions → PubChem wins per code (treat freshly-fetched as
//     authoritative since the bundled dictionary can patch via
//     ghsDescribe sanitization anyway). Existing descriptions for
//     codes PubChem didn't return are preserved verbatim — useful
//     when the user added a custom code with a hand-typed description.
//   * source → 'pubchem+manual' when prior manual signal was present
//     (so the user can tell "this came from a re-lookup that respected
//     my edits" vs a fresh fetch).
// Returns counts so the caller can surface a clear merge summary
// instead of a generic "lookup done" toast.
function _mergeSafetyIntoIngredient(ing, res) {
  const prev = ing.safety || {};
  const hadManual = !!(prev.source && /manual/i.test(prev.source));
  const union = (a, b) => [...new Set([...(a || []), ...(b || [])])].sort();
  const mergedHaz = union(prev.hazardStatements, res.hazardStatements);
  const mergedPre = union(prev.precautionaryStatements, res.precautionaryStatements);
  const mergedPic = union(prev.pictograms, res.pictograms);
  // Description merge — PubChem wins where it has data; old descriptions
  // survive for codes PubChem didn't return.
  const mergeDesc = (oldMap, newMap) => {
    const out = { ...(oldMap || {}) };
    if (newMap) for (const k of Object.keys(newMap)) out[k] = newMap[k];
    return out;
  };
  const newHazPicked = mergedHaz.length - (prev.hazardStatements || []).length;
  const newPrePicked = mergedPre.length - (prev.precautionaryStatements || []).length;
  const newPicPicked = mergedPic.length - (prev.pictograms || []).length;
  const keptManual = (prev.hazardStatements || []).length + (prev.precautionaryStatements || []).length + (prev.pictograms || []).length;
  // Signal word: keep the stronger of what was on file and what came back
  // (the merge used to drop it, so a re-lookup wiped a hand-set "Danger").
  const sigRank = w => w === 'Danger' ? 2 : w === 'Warning' ? 1 : 0;
  const prevSig = typeof ghsSignalWordOf === 'function' ? ghsSignalWordOf(prev) : (prev.signalWord || '');
  const signalWord = sigRank(res.signalWord) > sigRank(prevSig) ? res.signalWord : prevSig;
  ing.safety = {
    ...(signalWord ? { signalWord } : {}),
    pictograms:                mergedPic,
    hazardStatements:          mergedHaz,
    hazardDescriptions:        mergeDesc(prev.hazardDescriptions, res.hazardDescriptions),
    precautionaryStatements:   mergedPre,
    precautionaryDescriptions: mergeDesc(prev.precautionaryDescriptions, res.precautionaryDescriptions),
    source: hadManual ? `${res.source || 'pubchem'}+manual` : (res.source || 'pubchem'),
    updatedAt: res.updatedAt || new Date().toISOString(),
  };
  return { newHaz: newHazPicked, newPre: newPrePicked, newPic: newPicPicked, hadManual, keptManual };
}

function _safetyMergeMessage(stats) {
  if (!stats) return '';
  const added = (stats.newHaz || 0) + (stats.newPre || 0) + (stats.newPic || 0);
  if (added === 0 && stats.hadManual) {
    return 'PubChem returned no new codes — your manual entries are unchanged.';
  }
  if (added === 0) {
    return 'PubChem returned no new codes (lookup matched what was already on file).';
  }
  const bits = [];
  if (stats.newHaz) bits.push(`${stats.newHaz} H-code${stats.newHaz === 1 ? '' : 's'}`);
  if (stats.newPre) bits.push(`${stats.newPre} P-code${stats.newPre === 1 ? '' : 's'}`);
  if (stats.newPic) bits.push(`${stats.newPic} pictogram${stats.newPic === 1 ? '' : 's'}`);
  const suffix = stats.hadManual ? ' (kept your manual entries)' : '';
  return `Added ${bits.join(', ')} from PubChem${suffix}.`;
}

// SDS upload — opens file picker, attaches via attachSdsFile
function uploadSdsClick(ingredientId) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/pdf';
  input.onchange = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const res = await attachSdsFile(ingredientId, file);
    if (res?.error) { toast(res.error); return; }
    renderIngredientDetail(ingredientId);
  };
  input.click();
}

function removeSdsAndRefresh(ingredientId, idx) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  const f = (typeof ingDocuments === 'function' ? ingDocuments(ing, 'SDS') : (ing?.sds || []))[idx];
  const label = f?.filename || `SDS file ${idx + 1}`;
  confirmDataAction({ title: `Delete "${esc(label)}"?`, message: _sdsRemoveMessage(label), confirmLabel: 'Delete', danger: true, onConfirm: () => { removeSdsFile(ingredientId, idx, true); renderIngredientDetail(ingredientId); } });
}

// Smart picker for adding safety codes — searchable list of every
// bundled GHS code (~60 H + ~80 P) with descriptions, multi-select
// checkboxes, plus a "Custom…" field for codes not in the dictionary
// (legitimate use case: regional regulators sometimes add codes the
// global GHS list doesn't cover, plus user might want to add a code
// the bundled dictionary doesn't know about yet).
//
// Replaces the bare promptModal flow that just asked for a comma-
// separated string — that worked but forced users to remember code
// numbers. The picker shows codes alongside their meaning so users
// can search by "flammable" instead of having to know H225.
function promptAddSafetyCode(ingredientId, kind) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing) return;
  const prefix = kind === 'hazard' ? 'H' : 'P';
  const dict = kind === 'hazard'
    ? (typeof GHS_HAZARD_DESCRIPTIONS !== 'undefined' ? GHS_HAZARD_DESCRIPTIONS : {})
    : (typeof GHS_PRECAUTIONARY_DESCRIPTIONS !== 'undefined' ? GHS_PRECAUTIONARY_DESCRIPTIONS : {});
  const already = new Set((ing.safety?.[kind === 'hazard' ? 'hazardStatements' : 'precautionaryStatements']) || []);
  const allCodes = Object.keys(dict).sort();

  // Build the list HTML once; filtering happens client-side via JS
  // toggling display. data-search-text holds the lowercase haystack.
  // Uses the .safety-pick-row CSS grid class for predictable 3-column
  // alignment (checkbox / chip / description) — the previous inline-
  // flex layout collapsed columns inconsistently inside the modal.
  const chipColor = kind === 'hazard' ? 'var(--danger)' : 'var(--primary)';
  const listHtml = allCodes.map(code => {
    const desc = dict[code];
    const isAttached = already.has(code);
    const haystack = (code + ' ' + desc).toLowerCase();
    return `<label class="safety-pick-row${isAttached ? ' disabled' : ''}" data-search-text="${esc(haystack)}">
      <input type="checkbox" name="pick-code" value="${esc(code)}" ${isAttached ? 'disabled checked' : ''}>
      <span class="ghs-code-pill" style="border-color:${chipColor};color:${chipColor}">${esc(code)}</span>
      <span class="safety-pick-desc">${esc(desc)}${isAttached ? ` <span style="font-size:11px;color:var(--text-muted);font-style:italic">(already added)</span>` : ''}</span>
    </label>`;
  }).join('');

  // Distinct example codes so the placeholder shows TWO different
  // codes (the previous version showed e.g. "H225, H225" for hazard).
  const exampleA = kind === 'hazard' ? 'H225' : 'P210';
  const exampleB = kind === 'hazard' ? 'H319' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.17bb0defe8", { defaultValue: "P305+P351+P338" }) : ('P305+P351+P338'));

  showModal(
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.8a8875fd02", { defaultValue: "Add {{p0}} Statements", p0: kind === 'hazard' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.7e60e44d82", { defaultValue: "Hazard (H)" }) : ('Hazard (H)')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.242b6ec995", { defaultValue: "Precautionary (P)" }) : ('Precautionary (P)')) }) : (`Add ${kind === 'hazard' ? 'Hazard (H)' : 'Precautionary (P)'} Statements`)),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.cbaa3dc679", { defaultValue: "<div style=\"margin-bottom:10px;font-size:13px;color:var(--text);line-height:1.5\"> Search by code (e.g. <code>{{p0}}</code>) or by description (e.g. <code>{{p1}}</code>). Tick every code you want; click Apply to add them all. </div> <input id=\"safety-pick-search\" type=\"text\" placeholder=\"Filter by code or description…\" autocomplete=\"off\" style=\"width:100%;padding:8px 12px;border:1px solid var(--border);border-radius:10px;font-size:13px;margin-bottom:8px\" oninput=\"_safetyPickFilter(this.value)\"> <div id=\"safety-pick-list\" style=\"max-height:340px;overflow-y:auto;border:1px solid var(--border);border-radius:6px\"> {{p2}} <div id=\"safety-pick-empty\" style=\"display:none;padding:20px;text-align:center;color:var(--text-muted);font-size:12.5px;font-style:italic\">No codes match — try a different search term or use the Custom field below.</div> </div> <div style=\"margin-top:14px\"> <div style=\"font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:4px\">Custom code(s). Not in the dictionary</div> <input id=\"safety-pick-custom\" type=\"text\" placeholder=\"{{p3}}, {{p4}}\" autocomplete=\"off\" style=\"width:100%;padding:7px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px\" title=\"Comma- or space-separated. Format: {{p5}}### or {{p6}}### combinations with +.\"> <div style=\"font-size:11px;color:var(--text-muted);margin-top:4px\">Use this for codes the bundled dictionary doesn't cover — they'll save but render without a description until you provide one manually.</div> </div>", p0: exampleA, p1: kind === 'hazard' ? 'flammable' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.19dca95fb2", { defaultValue: "wash hands" }) : ('wash hands')), p2: listHtml, p3: exampleA, p4: exampleB, p5: prefix, p6: prefix }) : (`
      <div style="margin-bottom:10px;font-size:13px;color:var(--text);line-height:1.5">
        Search by code (e.g. <code>${exampleA}</code>) or by description (e.g. <code>${kind === 'hazard' ? 'flammable' : 'wash hands'}</code>). Tick every code you want; click Apply to add them all.
      </div>
      <input id="safety-pick-search" type="text" placeholder="Filter by code or description…" autocomplete="off"
             style="width:100%;padding:8px 12px;border:1px solid var(--border);border-radius:10px;font-size:13px;margin-bottom:8px"
             oninput="_safetyPickFilter(this.value)">
      <div id="safety-pick-list" style="max-height:340px;overflow-y:auto;border:1px solid var(--border);border-radius:6px">
        ${listHtml}
        <div id="safety-pick-empty" style="display:none;padding:20px;text-align:center;color:var(--text-muted);font-size:12.5px;font-style:italic">No codes match — try a different search term or use the Custom field below.</div>
      </div>
      <div style="margin-top:14px">
        <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:4px">Custom code(s). Not in the dictionary</div>
        <input id="safety-pick-custom" type="text" placeholder="${exampleA}, ${exampleB}" autocomplete="off"
               style="width:100%;padding:7px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px"
               title="Comma- or space-separated. Format: ${prefix}### or ${prefix}### combinations with +.">
        <div style="font-size:11px;color:var(--text-muted);margin-top:4px">Use this for codes the bundled dictionary doesn't cover — they'll save but render without a description until you provide one manually.</div>
      </div>
    `)),
    () => _commitSafetyPickerSelections(ingredientId, kind),
    /* wide */ true,
    /* onCancel */ null,
    /* submitLabel */ (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.e8328d5a33", { defaultValue: "Apply" }) : ('Apply'))
  );
}

// Live filter for the safety picker list — toggles row display based
// on whether the search string appears in the row's data-search-text.
// Shows the empty-state placeholder when nothing matches.
function _safetyPickFilter(query) {
  const q = (query || '').trim().toLowerCase();
  const list = document.getElementById('safety-pick-list');
  if (!list) return;
  let visible = 0;
  list.querySelectorAll('.safety-pick-row').forEach(row => {
    const text = row.dataset.searchText || '';
    const match = !q || text.includes(q);
    row.style.display = match ? '' : 'none';
    if (match) visible++;
  });
  const empty = document.getElementById('safety-pick-empty');
  if (empty) empty.style.display = visible === 0 ? '' : 'none';
}

// Pull selected codes from the picker + the custom text input, then
// hand off to _commitSafetyCodes which does the validation + persist.
function _commitSafetyPickerSelections(ingredientId, kind) {
  const checked = [...document.querySelectorAll('#safety-pick-list input[name="pick-code"]:checked:not(:disabled)')]
    .map(cb => cb.value);
  const custom = (document.getElementById('safety-pick-custom')?.value || '').trim();
  const all = [...checked, ...(custom ? custom.split(/[,\s]+/) : [])]
    .map(s => s.trim().toUpperCase())
    .filter(Boolean);
  if (!all.length) {
    flRefuse('Nothing selected.');
    return;
  }
  _commitSafetyCodes(ingredientId, kind, all.join(','));
}

function _commitSafetyCodes(ingredientId, kind, rawInput) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing || !rawInput) return;
  const prefix = kind === 'hazard' ? 'H' : 'P';
  const fieldCodes = kind === 'hazard' ? 'hazardStatements' : 'precautionaryStatements';
  const fieldDesc  = kind === 'hazard' ? 'hazardDescriptions' : 'precautionaryDescriptions';
  // Parse: split on comma/whitespace, uppercase, keep only well-formed
  // codes (letter + 3 digits, optionally with combinator + or letter
  // suffix for P-codes like P305+P351+P338).
  const re = new RegExp(`^${prefix}\\d{3}(?:[+/]\\s*${prefix}\\d{3})*[A-Za-z]?$`);
  const candidates = rawInput.split(/[,\s]+/).map(s => s.trim().toUpperCase()).filter(Boolean);
  const valid = candidates.filter(c => re.test(c));
  if (!valid.length) {
    flRefuse(`No valid ${prefix}-codes found in "${rawInput}". Expected format like ${prefix}225.`);
    return;
  }
  ing.safety = ing.safety || {};
  ing.safety[fieldCodes] = ing.safety[fieldCodes] || [];
  ing.safety[fieldDesc]  = ing.safety[fieldDesc]  || {};
  let added = 0;
  for (const c of valid) {
    if (!ing.safety[fieldCodes].includes(c)) {
      ing.safety[fieldCodes].push(c);
      // Populate description from fallback dictionary if available.
      // Manual entries get auto-described from the bundled GHS list.
      if (typeof ghsDescribe === 'function' && !ing.safety[fieldDesc][c]) {
        const desc = ghsDescribe(c);
        if (desc) ing.safety[fieldDesc][c] = desc;
      }
      added++;
    }
  }
  ing.safety[fieldCodes].sort();
  ing.safety.source = ing.safety.source ? `${ing.safety.source}+manual` : 'manual';
  ing.safety.updatedAt = new Date().toISOString();
  if (typeof updateIngredient === 'function') {
    updateIngredient(ing.id, { safety: ing.safety });
  } else if (typeof saveDB === 'function') {
    saveDB();
  }
  if (typeof toast === 'function') {
    toast(added > 0 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.020184f9e4", { defaultValue: "Added {{p0}} {{p1}}-code{{p2}}.", p0: added, p1: prefix, p2: added === 1 ? '' : 's' }) : (`Added ${added} ${prefix}-code${added === 1 ? '' : 's'}.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.243c4ffeae", { defaultValue: "No new codes (all already present)." }) : ('No new codes (all already present).')));
  }
  renderIngredientDetail(ingredientId);
}

// A pictogram with a corner ✕ remove (detail Safety tab only — the edit modal
// keeps a read-only summary, same as it does for H/P codes).
function _editablePictogramHtml(ingId, k, editing = true) {
  const pic = (typeof ghsPictogramHtml === 'function') ? ghsPictogramHtml(k, { size: 44, withLabel: true }) : esc(k);
  // The ✕ is hidden until the pictogram is hovered (CSS .ghs-pic-wrap) — clean
  // page, no accidental clicks while hidden. Omitted entirely in read mode.
  return `<span class="ghs-pic-wrap">${pic}` +
    (editing ? `<button class="ghs-pic-del" onclick="removeSafetyPictogramAndRefresh('${ingId}','${escJsAttr(k)}')" title="Remove this pictogram"><span class="fl-cross" aria-hidden="true"></span></button>` : '') +
    `</span>`;
}

function removeSafetyPictogramAndRefresh(ingredientId, key) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing || !ing.safety || !Array.isArray(ing.safety.pictograms)) return;
  ing.safety.pictograms = ing.safety.pictograms.filter(k => k !== key);
  ing.safety.updatedAt = new Date().toISOString();
  if (typeof updateIngredient === 'function') updateIngredient(ing.id, { safety: ing.safety });
  else if (typeof saveDB === 'function') saveDB();
  renderIngredientDetail(ingredientId);
}

// Manual pictogram picker — the 9 GHS pictograms; already-present ones are
// disabled/checked. Mirrors promptAddSafetyCode for H/P codes.
function promptAddPictogram(ingredientId) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing) return;
  const present = new Set((ing.safety && ing.safety.pictograms) || []);
  const keys = (typeof GHS_PICTOGRAMS !== 'undefined') ? Object.keys(GHS_PICTOGRAMS) : [];
  const rows = keys.map(k => {
    const info = GHS_PICTOGRAMS[k];
    const on = present.has(k);
    const svg = (typeof ghsPictogramSvg === 'function') ? ghsPictogramSvg(k, 28) : '';
    return `<label class="safety-pick-row${on ? ' disabled' : ''}">
      <input type="checkbox" name="pick-picto" value="${esc(k)}" ${on ? 'disabled checked' : ''}>
      <span style="display:inline-flex;align-items:center;justify-content:center;width:36px">${svg}</span>
      <span class="safety-pick-desc">${esc(info.label)} <span style="color:var(--text-muted)">(${esc(info.h)})</span>${on ? ` <span style="font-size:11px;color:var(--text-muted);font-style:italic">(already added)</span>` : ''}</span>
    </label>`;
  }).join('');
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.eb3726641b", { defaultValue: "Add GHS Pictograms" }) : ('Add GHS Pictograms')),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.e86592ce20", { defaultValue: "<div style=\"margin-bottom:10px;font-size:13px;color:var(--text);line-height:1.5\">Tick the pictograms to add, then Apply.</div> <div style=\"border:1px solid var(--border);border-radius:6px\">{{p0}}</div>", p0: rows }) : (`<div style="margin-bottom:10px;font-size:13px;color:var(--text);line-height:1.5">Tick the pictograms to add, then Apply.</div>
     <div style="border:1px solid var(--border);border-radius:6px">${rows}</div>`)),
    () => {
      const picked = [...document.querySelectorAll('input[name="pick-picto"]:checked:not(:disabled)')].map(c => c.value);
      if (!picked.length) return;
      ing.safety = ing.safety || {};
      const set = new Set(ing.safety.pictograms || []);
      picked.forEach(k => set.add(k));
      ing.safety.pictograms = [...set];
      ing.safety.updatedAt = new Date().toISOString();
      if (typeof updateIngredient === 'function') updateIngredient(ing.id, { safety: ing.safety });
      else if (typeof saveDB === 'function') saveDB();
      renderIngredientDetail(ingredientId);
    },
    /* standard 640: one list of nine (Jun, 30 Nov: Add dialogs review) */ false, /* onCancel */ null, /* submitLabel */ (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.e8328d5a33", { defaultValue: "Apply" }) : ('Apply')));
}

function removeSafetyCodeAndRefresh(ingredientId, kind, code) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing || !ing.safety) return;
  const fieldCodes = kind === 'hazard' ? 'hazardStatements' : 'precautionaryStatements';
  const fieldDesc  = kind === 'hazard' ? 'hazardDescriptions' : 'precautionaryDescriptions';
  if (!Array.isArray(ing.safety[fieldCodes])) return;
  ing.safety[fieldCodes] = ing.safety[fieldCodes].filter(c => c !== code);
  if (ing.safety[fieldDesc]) delete ing.safety[fieldDesc][code];
  ing.safety.updatedAt = new Date().toISOString();
  if (typeof updateIngredient === 'function') {
    updateIngredient(ing.id, { safety: ing.safety });
  } else if (typeof saveDB === 'function') {
    saveDB();
  }
  renderIngredientDetail(ingredientId);
}

// Clear one whole GHS group (pictograms / H-codes / P-codes). Confirmed, and the
// message names the count + ingredient so it can't be taken for a single-row
// remove. Descriptions go with their codes: a stale description map would
// re-label a code added back later.
const _GHS_GROUPS = {
  pictograms:    { field: 'pictograms',              desc: null,                        noun: 'pictogram' },
  hazard:        { field: 'hazardStatements',        desc: 'hazardDescriptions',        noun: 'H-code' },
  precautionary: { field: 'precautionaryStatements', desc: 'precautionaryDescriptions', noun: 'P-code' },
};
function clearSafetyGroup(ingredientId, kind, _confirmed) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  const spec = _GHS_GROUPS[kind];
  if (!ing || !spec || !ing.safety) return;
  const n = (ing.safety[spec.field] || []).length;
  if (!n) return;
  if (!_confirmed) {
    const label = `${n} ${spec.noun}${n === 1 ? '' : 's'}`;
    const run = () => clearSafetyGroup(ingredientId, kind, true);
    if (typeof confirmDataAction === 'function') {
      confirmDataAction({
        title: `Clear ${spec.noun}s`,
        message: `Remove all ${label} from "${esc(ing.name || ing.uid)}"?\n\nThe ✕ on a row removes just that one. Lookup safety (PubChem) re-fetches the whole set.`,
        confirmLabel: 'Clear all',
        danger: true,
        onConfirm: run,
      });
    } else run();
    return;
  }
  ing.safety[spec.field] = [];
  if (spec.desc) ing.safety[spec.desc] = {};
  ing.safety.updatedAt = new Date().toISOString();
  if (typeof updateIngredient === 'function') updateIngredient(ing.id, { safety: ing.safety });
  else if (typeof saveDB === 'function') saveDB();
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.e5fea2c0eb", { defaultValue: "Cleared {{p0}} {{p1}}{{p2}}.", p0: n, p1: spec.noun, p2: n === 1 ? '' : 's' }) : (`Cleared ${n} ${spec.noun}${n === 1 ? '' : 's'}.`)));
  renderIngredientDetail(ingredientId);
}

let _activeIngTab = 'identification';
// One-shot: force the ingredient detail to open on a specific tab, honored AFTER
// the "different ingredient → Identification" reset (e.g. a scanned lot opens the
// Inventory tab). Cleared on use.
// Landing-tab argument for an ingredient, the twin of fdParams for a formula:
// a surface that opens an ingredient FOR A REASON says which tab answers it.
// (settled 2026-09-15, "landing should depend where the action is from"). Use
// this rather than an inline {id,tab} literal so the call sites read alike and
// an audit can find them.
function idParams(id, tab) { return `{id:'${id}',tab:'${tab}'}`; }
let _ingPendingOpenTab = null;
// Stamp the open tab onto the history entry whenever the user leaves an
// ingredient detail, so Back returns to THAT tab (not whatever tab is active now).
window._viewReturnCapturers = window._viewReturnCapturers || {};
window._viewReturnCapturers['ingredient-detail'] = () => (_lastIngDetailId ? { id: _lastIngDetailId, tab: _activeIngTab || 'identification' } : null);
// Tab jump that pushes a back-stack entry (e.g. the Identification card's
// "manage sources" link → Inventory tab): Back lands on the tab you came from.
function _ingOpenTabViaNav(id, tab) {
  if (typeof navigate === 'function') navigate('ingredient-detail', { id, tab });
  else switchIngTab(tab);
}
let _lastIngDetailId = null;

// Per-tab read-only-until-editing state. A tab renders read-only until its Edit
// button flips its flag here; the flag persists across the re-renders that the
// in-place mutation handlers trigger, so the tab stays in edit mode. Cleared on
// Done (and reset when a different ingredient opens).
let _ingTabEditing = {};
function ingTabSetEdit(tab, on) {
  // Regulatory form fields are STAGED (unlike Documents/attachments, which autosave
  // on every action), so LEAVING edit mode must persist them — otherwise a seeded
  // or typed status is silently dropped (the "I clicked Done, not Save" trap).
  // saveIngRegulatory reads the still-mounted form, writes ing.regulatory, and
  // re-renders in read mode, so "Done" now commits just like the explicit Save.
  if (!on && tab === 'regulatory' && typeof saveIngRegulatory === 'function' && _lastIngDetailId) {
    if (typeof flInlineEditHeld === 'function' && flInlineEditHeld('ing-reg')) return;
    _ingTabEditing.regulatory = false; _ingRegDirty = false;
    saveIngRegulatory(_lastIngDetailId);
    return;
  }
  _ingTabEditing[tab] = !!on;
  // Regulatory is a STAGED form (like Identification): opening it arms the
  // dirty tracker + the navigate-away guard; its Save/Cancel live at the bottom.
  if (tab === 'regulatory') { _ingRegDirty = false; if (on) _ingRegisterNavGuard(); }
  if (tab === 'regulatory' && on && _lastIngDetailId && typeof flInlineEditBegin === 'function') {
    const id = _lastIngDetailId;
    flInlineEditBegin('ing-reg', {
      dbKey: 'ingredients', id, what: "this ingredient's regulatory status", part: r => r.regulatory || null,
      container: () => document.getElementById('tab-ing-regulatory'),
      isOpen: () => !!_ingTabEditing.regulatory && _lastIngDetailId === id,
      reopen: () => { ingCancelRegulatory(id); ingTabSetEdit('regulatory', true); },
      close: () => ingCancelRegulatory(id),
    });
  }
  _activeIngTab = tab;
  if (_lastIngDetailId) renderIngredientDetail(_lastIngDetailId);
}
// Regulatory tab: bottom-bar Save / Cancel (mirrors the Identification editor).
// Save = the existing Done path (persists the staged form, exits edit mode).
function ingCancelRegulatory(id) {
  _ingTabEditing.regulatory = false; _ingRegDirty = false;
  renderIngredientDetail(id || _lastIngDetailId);
}
function ingSaveRegulatory(id) { ingTabSetEdit('regulatory', false); }
let _ingRegDirty = false;
function _ingRegMarkDirty() {
  _ingRegDirty = true;
  const hint = document.querySelector('#tab-ing-regulatory .ing-edit-dirty-hint');
  if (hint) hint.style.display = '';
}
// Nothing on the Inventory tab is staged: Receive lot, Adjust stock, Hold,
// Adjust and Delete each commit on their own confirm and post a ledger entry.
// The exit control is therefore NOT a save, and reading it as one is what
// caused a real data loss on 2026-09-20 — a lot received at a typo quantity,
// deleted, and then abandoned without clicking the button in the belief that
// would roll the session back. Both halves of that belief were wrong, so say it
// on the tab while the destructive controls are showing, and label the exit
// "Close" rather than "Done" (see _ingActiveTabEditControlHtml).
function _ingInventoryLiveNoteHtml() {
  return `<div class="card" style="margin-bottom:16px;padding:9px 14px;display:flex;align-items:center;gap:8px;background:var(--dk-blue-bg, #eff6ff);border-color:var(--dk-blue-line, #bfdbfe)">
    <span style="font-size:12.5px;color:var(--dk-blue-fg, #1e40af);line-height:1.5">Receiving, adjusting, holding and deleting here take effect <strong>as you go</strong> and are logged in Stock movements. Closing this tab neither saves nor undoes anything.</span>
  </div>`;
}

// Same note for Documents (build 34b): uploads, removals and date changes save
// the moment they happen, so Close neither saves nor undoes.
function _ingDocumentsLiveNoteHtml() {
  return `<div class="card" style="margin-bottom:16px;padding:9px 14px;display:flex;align-items:center;gap:8px;background:var(--dk-blue-bg, #eff6ff);border-color:var(--dk-blue-line, #bfdbfe)">
    <span style="font-size:12.5px;color:var(--dk-blue-fg, #1e40af);line-height:1.5">Uploading, removing and editing document details here take effect <strong>as you go</strong>. Removed files go to Trash. Closing this tab neither saves nor undoes anything.</span>
  </div>`;
}

// Context-aware Edit/Done control for the CURRENTLY ACTIVE tab, rendered once at
// the right of the tab strip (#ing-tab-edit-ctrl) instead of a per-tab bar
// inside each tab's content. Keeps the edit affordance in one predictable spot,
// clearly scoped to the active tab, and out of the content's dead space. Both
// edit toggles full-re-render and switchIngTab refreshes this control, so it
// always reflects the live state.
//   - identification: opens the inline form (which carries its own Cancel/Save),
//     so the control hides while that form is mounted.
//   - safety/inventory/documents/regulatory: in-place Edit ⇄ ✓ Done.
//   - cost/usage: read-only → no control. regulatory is feature-gated.
function _ingActiveTabEditControlHtml(ing) {
  const tab = _activeIngTab || 'identification';
  if (tab === 'cost' || tab === 'usage') return '';
  if (tab === 'regulatory' && !(typeof hasFeature === 'function' && hasFeature('regulatory.status'))) return '';
  if (tab === 'inventory' && typeof _inventoryFeatureOn === 'function' && !_inventoryFeatureOn()) return '';   // no edit affordance on the teaser-locked tab
  // Name the tab in the button. This control lives on its own row, above and
  // apart from the tab strip, so a bare "Edit" reads as an ambiguous page-level
  // action; "Edit Safety" makes it obvious it edits only the ACTIVE tab — and
  // the label visibly changes as you move between tabs, reinforcing that it's
  // scoped. "✓ Done" stays generic (you're already in that tab's edit mode).
  const TAB_LABEL = { identification: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.74c1191580", { defaultValue: "Identification" }) : ('Identification')), safety: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.dab461b714", { defaultValue: "Safety" }) : ('Safety')), inventory: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.638072c1db", { defaultValue: "Inventory" }) : ('Inventory')), documents: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.80d57bac00", { defaultValue: "Documents" }) : ('Documents')), regulatory: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.2f0d2c723d", { defaultValue: "Regulatory" }) : ('Regulatory')) };
  const what = TAB_LABEL[tab] || '';
  const editLabel = what ? `Edit ${what}` : 'Edit';
  if (tab === 'identification') {
    if (_ingEditId === ing.id) return '';
    return `<button class="btn btn-primary" onclick="ingEditIdentification('${ing.id}')" title="Edit the ${what} fields">${ICON.edit} ${editLabel}</button>`;
  }
  // Regulatory's staged form carries its own Cancel/Save bar → hide the control while editing.
  if (tab === 'regulatory' && _ingTabEditing.regulatory) return '';
  // Inventory's actions are already committed (see _ingInventoryLiveNoteHtml), so
  // its exit closes rather than saves; "Done" on a tab that never staged anything
  // reads as a commit and invites the "then I just won't click it" mistake.
  // Safety and Documents are action tabs too (every upload / remove / code
  // change commits on its own), so they close rather than finish (build 34b).
  // Edit is the page's blue main action (Jun, 19 Oct; an ingredient has no other); Close only hides the controls, so plain.
  const live = tab === 'inventory' || tab === 'documents' || tab === 'safety';
  const exitLabel = live ? '✓ Close' : '✓ Done';
  const exitTip = live
    ? 'Hide the editing controls. Everything you did here is already saved.'
    : `Finish editing ${what}`;
  // Inventory's toggle is its own handler, gated on moving stock (inventory sim, 18 Nov): under ingTabSetEdit it asked
  // for library.edit, so a Technician could receive a lot but never reach Hold, Dispose or a lot's Adjust.
  const fn = tab === 'inventory' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.6dae86798d", { defaultValue: "ingInvSetEdit(" }) : ('ingInvSetEdit(')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.51b1a41949", { defaultValue: "ingTabSetEdit('{{p0}}',", p0: tab }) : (`ingTabSetEdit('${tab}', `));
  return _ingTabEditing[tab]
    ? `<button class="btn btn-secondary" onclick="${fn}false)" title="${esc(exitTip)}">${exitLabel}</button>`
    : `<button class="btn btn-primary" onclick="${fn}true)" title="Edit the ${what} fields">${ICON.edit} ${editLabel}</button>`;
}
function ingInvSetEdit(on) { ingTabSetEdit('inventory', on); }

// A jar left in the default class (dogfooding 7 Dec: "Amber glass jar 8 oz", counted per piece and not mixed in, showed
// CAS, SMILES and Tg as a small molecule; it predates the Packaging class). With no class set, counted in pieces and
// left out of the recipe's total, the class box asks; one click sets it for whoever may edit the library.
function _ingLooksLikePackaging(ing, cls) {
  return !!ing && !cls && !!ing.notMixedIn && typeof flIsPieceUnit === 'function' && flIsPieceUnit(ing.stockUnit || '');
}
function _ingMayEditLibrary() {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return false;
  const g = window.FL_ROLE_GATE, caps = window.flMyCaps;
  return !(g && Array.isArray(caps) && g.missing(caps, ['library.edit']));
}
// The class an unclassed ingredient most likely is, from its function and name, for display only (DF-1215b M3: a latex
// binder read "Small molecule (default)"). '' when nothing is plain.
function _ingClassGuess(ing) {
  if (!ing || ing.ingredientClass) return '';
  const fn = String(ing.function || '').toLowerCase(), nm = String(ing.name || '').toLowerCase();
  if (/\b(binder|resin|film former|polymer|latex)\b/.test(fn) || /\b(latex|acrylic|polymer|copolymer|emulsion polymer|polyurethane dispersion)\b/.test(nm)) return 'polymer';
  if (/\b(pigment|filler|extender|opacifier)\b/.test(fn) || /\b(titanium dioxide|calcium carbonate|talc|kaolin|barium sulfate|iron oxide|silica)\b/.test(nm)) return 'pigment';
  return '';
}
function _ingPackagingHintHtml(ing, cls) {
  if (!_ingLooksLikePackaging(ing, cls)) return '';
  return `<div class="fl-pack-hint" style="margin-top:10px;font-size:12.5px;color:var(--text-muted);line-height:1.5">Counted per ${esc(ing.stockUnit)} and not mixed in: is it packaging?${_ingMayEditLibrary()
    ? ` <button type="button" class="btn btn-secondary btn-sm" onclick="_ingSetPackagingClass('${escJsAttr(ing.id)}')">Set class to Packaging</button>` : ''}</div>`;
}
function _ingSetPackagingClass(id) {
  const ing = (db.ingredients || []).find(x => x.id === id);
  if (!ing || !_ingLooksLikePackaging(ing, ing.ingredientClass || '') || !_ingMayEditLibrary()) return;
  if (!updateIngredient(id, { ingredientClass: 'packaging' })) return;
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.de592901e6", { defaultValue: "✓ {{p0}} is now Packaging. Add its kind, material and size with Edit.", p0: ing.name || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.30a39d640c", { defaultValue: "This ingredient" }) : ('This ingredient')) }) : (`✓ ${ing.name || 'This ingredient'} is now Packaging. Add its kind, material and size with Edit.`)));
  renderIngredientDetail(id);
}

// ── Inline edit-in-place (Identification tab) ──────────────────────────────
// When _ingEditId === the open ingredient, renderIngredientDetail mounts the
// full ingredient form (reused from openIngredientModal) into
// #tab-ing-identification instead of the read-only view, and the top action bar
// shows Save / Cancel. _ingFormSave (ingredients-form.js) calls _ingExitEditMode()
// + re-renders on a successful save, so Save just triggers it; validation
// failures keep the form mounted.
let _ingEditId = null, _ingInlineSaveFn = null;
// Dirty-tracking for the inline Identification editor, so leaving via a tab click
// can warn instead of silently dropping (or appearing to keep) unsaved edits.
let _ingEditDirty = false;
// When the user picks "Save changes" in the unsaved-edit guard, remember which tab
// to land on after the save's re-render (honored in _ingExitEditMode).
let _ingPendingTabAfterSave = null;
function _ingMarkDirty() {
  _ingEditDirty = true;
  const hint = document.querySelector('#tab-ing-identification .ing-edit-dirty-hint');
  if (hint) hint.style.display = '';
}
// Ingredients whose structure we've already attempted to auto-fetch this session
// — so re-renders (open, save, Wikipedia fetch, structure cache) never re-hit
// PubChem. Explicit "Fetch structure" clicks bypass this.
const _ingStructFetchTried = new Set();
// Ingredients where the user EXPLICITLY clicked "Fetch structure" in the Preview
// box and wants the structure as the shown preview. Tier-1 class glyphs (pigment
// swatch, extract photo, sequence cover) beat structureImg in ingredientCoverHtml,
// so just clearing the override wouldn't reveal the structure for those classes —
// the glyph would keep winning. When this flag is set, the structure is promoted
// to coverThumb (the tier-0 override) once it lands, so it wins for every class.
const _ingStructAsPreview = new Set();
// Switching between read and edit rebuilds #content outright, so the boxes
// below the one that changed height jump to their new positions in a single
// frame. FLIP smooths that: measure each card's top BEFORE the rebuild, match
// them up by their section heading afterwards, and animate the ones that moved
// from their old offset back to zero. Cards that did not move are untouched, so
// nothing animates for the sake of it.
function _ingRenderTweened(id) {
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const key = (card) => {
    const h = card.querySelector('.ing-section-h');
    return h ? h.textContent.trim() : '';
  };
  const cards = () => [...document.querySelectorAll('#tab-ing-identification .card')];

  const before = new Map();
  let mountClone = null, ghostRect = null;
  if (!reduced) {
    cards().forEach((c) => { const k = key(c); if (k) before.set(k, c.getBoundingClientRect().top); });
    // Snapshot the read view while it still exists. Only needed going INTO
    // edit — leaving it has no deferred relocation to wait for.
    // _ingEditId is already set by the caller, so it tells us which direction
    // this render is going. Only the edit direction defers layout.
    const live = document.getElementById('tab-ing-identification');
    if (live && _ingEditId) {
      ghostRect = live.getBoundingClientRect();
      mountClone = live.cloneNode(true);
      // Keep an id that still starts with "tab-ing-identification" so the
      // snapshot matches the same CSS the real pane does. Dropping the id
      // entirely made the ghost's headings fall out of
      // [id^="tab-ing-"] .ing-section-h and revert to the old uppercase style,
      // which is 2.5px taller per card — the box visibly bloomed for the length
      // of the hold. The suffix keeps it distinct from the id the code looks up.
      mountClone.id = 'tab-ing-identification-ghost';
      mountClone.classList.add('fl-tween-ghost');
      // Strip every id from the copy. Leaving them would duplicate ids that the
      // editor's own setTimeout relocation looks up by getElementById while the
      // snapshot is still on screen, and it would find the dead copy.
      mountClone.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    }
  }

  renderIngredientDetail(id);
  if (reduced || !before.size) return;

  const mount = document.getElementById('tab-ing-identification');
  if (!mount) return;

  // Entering edit relocates fields into the scaffold on a timer, so the layout
  // is NOT final when render returns — measured, the cards are still in the
  // wrong place two animation frames later and only settle around 30ms. FLIPping
  // against those interim positions animates to the wrong place and then jumps
  // when the real layout lands, which reads as a snap.
  //
  // So hold the new content unpainted until it is genuinely settled, then FLIP
  // from the old positions. Hiding for one settle is imperceptible; animating to
  // the wrong target is not.
  const flip = () => {
    mount.style.visibility = '';
    const moved = [];
    cards().forEach((c) => {
      const was = before.get(key(c));
      if (was === undefined) return;
      // Whole pixels only. A fractional translate puts the card on a
      // composited layer at a sub-pixel offset, so its text, border and shadow
      // are resampled for the length of the animation — the box looks like it
      // swells a pixel or two and then snaps crisp at the end.
      const delta = Math.round(was - c.getBoundingClientRect().top);
      // Only smooth a shift big enough to be worth smoothing. The Class &
      // details box keeps the same top in both modes (measured: 150px either
      // way) and only changes height, so any movement it reports is settling
      // noise of a pixel or two — animating that is a visible twitch for no
      // reason, and it draws the eye to a box that did not actually move.
      if (Math.abs(delta) < 3) return;
      c.style.transform = `translateY(${delta}px)`;
      moved.push(c);
    });
    if (!moved.length) return;
    // Promote deliberately and drop it again afterwards: an element left on its
    // own layer keeps rendering through the compositor, which is what makes the
    // softening persist rather than clear when the animation ends.
    moved.forEach((c) => { c.style.willChange = 'transform'; });
    requestAnimationFrame(() => {
      moved.forEach((c) => {
        c.style.transition = 'transform .24s cubic-bezier(.22,.61,.36,1)';
        c.style.transform = '';
        const done = () => {
          c.style.transition = '';
          c.style.willChange = '';
          c.removeEventListener('transitionend', done);
        };
        c.addEventListener('transitionend', done);
      });
    });
  };

  // Leaving edit rebuilds a plain read view with no deferred relocation, so it
  // is final immediately — only the edit direction needs to wait.
  const needsSettle = mount.classList.contains('ing-ident-editor');
  if (!needsSettle) { flip(); return; }

  // Hold the READ view on screen while the editor settles, rather than showing
  // an empty pane. A snapshot of the old markup is pinned over the same spot and
  // the real content sits hidden underneath until its layout is final; then the
  // snapshot goes and the FLIP runs. Nothing blank is ever painted — the user
  // sees the read view right up to the moment it can animate.
  const ghost = ghostRect ? mountClone : null;
  if (ghost) {
    Object.assign(ghost.style, {
      position: 'fixed',
      left: ghostRect.left + 'px',
      top: ghostRect.top + 'px',
      width: ghostRect.width + 'px',
      margin: '0',
      pointerEvents: 'none',
      zIndex: '5',
    });
    document.body.appendChild(ghost);
  }
  mount.style.visibility = 'hidden';

  let ran = false;
  const go = () => {
    if (ran) return;
    ran = true;
    clearTimeout(fallback);
    if (ghost) ghost.remove();
    flip();
  };
  mount.addEventListener('fl:ident-editor-ready', () => requestAnimationFrame(go), { once: true });
  // Never leave the pane invisible, or a snapshot stranded, if that never fires.
  const fallback = setTimeout(go, 250);
}

function ingEditIdentification(id) {
  _ingEditId = id; _ingInlineSaveFn = null; _ingEditDirty = false; _ingPendingTabAfterSave = null; _ingRegisterNavGuard();
  // A teammate saving this ingredient while it's open here says so (edit-watch.js, 11u).
  if (typeof flInlineEditBegin === 'function') flInlineEditBegin('ing-ident', {
    dbKey: 'ingredients', id, what: 'this ingredient',
    container: () => document.querySelector('.ing-ident-editor'),
    isOpen: () => _ingEditId === id,
    reopen: () => { ingCancelIdentification(id); ingEditIdentification(id); },
    close: () => ingCancelIdentification(id),
  });
  _ingRenderTweened(id);
}
function ingCancelIdentification(id) { _ingEditId = null; _ingInlineSaveFn = null; _ingEditDirty = false; _ingPendingTabAfterSave = null; _ingRenderTweened(id); }
function ingSaveIdentification() {
  if (typeof flInlineEditHeld === 'function' && flInlineEditHeld('ing-ident')) return;   // a teammate's change waits for Take theirs / Keep mine
  if (typeof _ingInlineSaveFn === 'function') _ingInlineSaveFn();
}
function _ingExitEditMode() {
  _ingEditId = null; _ingInlineSaveFn = null; _ingEditDirty = false;
  // Honor a tab chosen in the unsaved-edit guard: the save re-render that follows
  // restores _activeIngTab, so set it here before that render runs.
  if (_ingPendingTabAfterSave) { _activeIngTab = _ingPendingTabAfterSave; _ingPendingTabAfterSave = null; }
}

// Tab-strip click handler. If an Identification edit is open with unsaved changes,
// don't silently leave it dangling — warn (Save / Discard / Keep editing). A clean
// (non-dirty) editor just exits and switches.
function ingTabClick(tab) {
  if (_ingEditId && tab !== 'identification') {
    if (_ingEditDirty) { _ingUnsavedTabGuard(tab); return; }
    _ingExitEditMode();
    _activeIngTab = tab;
    renderIngredientDetail(_lastIngDetailId);
    return;
  }
  // Regulatory's staged form: a dirty editor gets the same 3-way guard on a tab
  // click (a clean one just stays mounted — switchIngTab doesn't re-render).
  if (_ingCostEditing && _ingCostDirty && tab !== 'cost') {
    const cid = _ingCostEditing;
    _ingUnsavedGuardModal({
      what: 'price',
      onDiscard: () => { _ingCostExitEdit(); _activeIngTab = tab; renderIngredientDetail(_lastIngDetailId); },
      onSave:    () => { _saveIngCostInline(cid); if (!_ingCostEditing) switchIngTab(tab); },
    });
    return;
  }
  if (_ingTabEditing.regulatory && _ingRegDirty && tab !== 'regulatory') {
    _ingUnsavedGuardModal({
      what: 'regulatory status',
      onDiscard: () => { _ingTabEditing.regulatory = false; _ingRegDirty = false; _activeIngTab = tab; renderIngredientDetail(_lastIngDetailId); },
      onSave:    () => { _activeIngTab = tab; ingSaveRegulatory(_lastIngDetailId); },
    });
    return;
  }
  switchIngTab(tab);
}

// 3-way guard for an unsaved Identification edit when the user clicks another tab.
function _ingUnsavedTabGuard(targetTab) {
  _ingUnsavedGuardModal({
    what: 'identification',
    onDiscard: () => {
      _ingExitEditMode();
      _activeIngTab = targetTab;
      renderIngredientDetail(_lastIngDetailId);
    },
    onSave: () => {
      // Save validates + persists + exits edit + re-renders. _ingExitEditMode picks
      // up the pending tab so the re-render lands the user on where they clicked.
      // If validation fails the form stays mounted and the tab switch is abandoned.
      _ingPendingTabAfterSave = targetTab;
      ingSaveIdentification();
    },
  });
}
// Shared 3-way modal (Keep editing / Discard / Save) for the staged editors
// (Identification, Regulatory) — used by both the tab-click and navigate-away guards.
function _ingUnsavedGuardModal({ what, onDiscard, onSave }) {
  document.getElementById('ing-unsaved-guard')?.remove();
  const el = document.createElement('div');
  el.className = 'modal-backdrop';
  el.id = 'ing-unsaved-guard';
  const close = () => el.remove();
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.657d6d376c", { defaultValue: "<div class=\"modal\" onclick=\"event.stopPropagation()\" style=\"max-width:420px\"> <div class=\"modal-header\"><h3>Unsaved changes</h3></div> <div class=\"modal-body\"> <div style=\"font-size:13px;line-height:1.6;color:var(--text)\">You have unsaved changes to this ingredient's {{p0}}. What would you like to do?</div> </div> <div class=\"modal-footer\" style=\"gap:8px\"> <button class=\"btn btn-secondary\" data-act=\"stay\">Keep editing</button> <button class=\"btn btn-secondary\" data-act=\"discard\">Discard changes</button> <button class=\"btn btn-primary\" data-act=\"save\">Save changes</button> </div> </div>", p0: esc(what || 'details') }) : (`
    <div class="modal" onclick="event.stopPropagation()" style="max-width:420px">
      <div class="modal-header"><h3>Unsaved changes</h3></div>
      <div class="modal-body">
        <div style="font-size:13px;line-height:1.6;color:var(--text)">You have unsaved changes to this ingredient's ${esc(what || 'details')}. What would you like to do?</div>
      </div>
      <div class="modal-footer" style="gap:8px">
        <button class="btn btn-secondary" data-act="stay">Keep editing</button>
        <button class="btn btn-secondary" data-act="discard">Discard changes</button>
        <button class="btn btn-primary" data-act="save">Save changes</button>
      </div>
    </div>`));
  let _down = null;
  el.addEventListener('mousedown', e => { _down = e.target; });
  el.addEventListener('click', e => { if (e.target === el && _down === el) close(); });
  el.querySelector('[data-act="stay"]').onclick = close;
  el.querySelector('[data-act="discard"]').onclick = () => { close(); onDiscard(); };
  el.querySelector('[data-act="save"]').onclick = () => { close(); onSave(); };
  document.body.appendChild(el);
}

// ── Navigate-away guard + leave hook ───────────────────────────────────────
// router.navigate()/goBack() consult window._inlineEditGuard before leaving for a
// NEW destination. Armed when a staged editor (Identification / Regulatory)
// opens; self-disarms when nothing is pending. Returns true if it intercepted
// (dirty → 3-way prompt, `proceed` re-runs the navigation after Save/Discard).
function _ingRegisterNavGuard() { window._inlineEditGuard = _ingNavGuard; }
function _ingNavGuard(proceed) {
  const disarm = () => { if (window._inlineEditGuard === _ingNavGuard) window._inlineEditGuard = null; };
  if (typeof currentView !== 'undefined' && currentView !== 'ingredient-detail') { disarm(); return false; }
  if (_ingEditId) {
    if (!_ingEditDirty) { _ingExitEditMode(); disarm(); return false; }
    _ingUnsavedGuardModal({
      what: 'identification',
      onDiscard: () => { _ingExitEditMode(); disarm(); proceed(); },
      // The form save is synchronous; a validation failure leaves _ingEditId set
      // (form stays mounted) and the navigation is abandoned.
      onSave:    () => { ingSaveIdentification(); if (!_ingEditId) { disarm(); proceed(); } },
    });
    return true;
  }
  if (_ingCostEditing && _ingCostDirty) {
    const cid = _ingCostEditing;
    _ingUnsavedGuardModal({
      what: 'price',
      onDiscard: () => { _ingCostExitEdit(); disarm(); proceed(); },
      // Validation failure (toast) leaves the editor mounted; navigation is abandoned.
      onSave:    () => { _saveIngCostInline(cid); if (!_ingCostEditing) { disarm(); proceed(); } },
    });
    return true;
  }
  if (_ingCostEditing) _ingCostExitEdit();   // clean price editor: abandon silently
  if (_ingTabEditing.regulatory && _ingRegDirty) {
    const id = _lastIngDetailId;
    _ingUnsavedGuardModal({
      what: 'regulatory status',
      onDiscard: () => { _ingTabEditing.regulatory = false; _ingRegDirty = false; disarm(); proceed(); },
      onSave:    () => { ingSaveRegulatory(id); disarm(); proceed(); },
    });
    return true;
  }
  disarm();
  return false;
}
// Leaving the ingredient detail for anything but the SAME ingredient clears the
// per-tab Edit flags, so coming back (sidebar, Back button, a later drill-down)
// always starts read-only. In-place jumps to another tab of this ingredient
// (the Identification "manage sources" link) keep them.
window._viewLeaveHooks = window._viewLeaveHooks || {};
window._viewLeaveHooks['ingredient-detail'] = (toView, toParams) => {
  const toId = (toParams && typeof toParams === 'object') ? toParams.id : toParams;
  if (toView === 'ingredient-detail' && toId === _lastIngDetailId) return;
  _ingTabEditing = {};
  _ingRegDirty = false;
  _ingCostExitEdit();
};

// ── Additive property groups (inline editor) ───────────────────────────────
// The class-specific panels (already separate detail fields + saved + read
// additively) are regrouped into a "Properties" area between Identification and
// Physical Properties. An "Add property" dropdown reveals a group's box; each
// box can be removed. No single Ingredient Class gate — multiple groups can be
// active at once. Each group bundles its panel (by id) + any companion rows.
const _ING_PROP_GROUPS = [
  { key: 'extract',    label: 'Botanical / Extract', panelId: 'f-extract-panel', rows: [],              fields: ['extractDetails'],              has: (i) => !!i.extractDetails },
  { key: 'sequence',   label: 'Peptide / Oligo',     panelId: 'f-seqd-panel',    rows: ['f-seq-row'],   fields: ['sequenceDetails', 'sequence'], has: (i) => !!(i.sequenceDetails || i.sequence) },
  { key: 'polymer',    label: 'Polymer',             panelId: 'f-polymer-panel', rows: [],              fields: ['polymerDetails'],              has: (i) => !!i.polymerDetails },
  { key: 'surfactant', label: 'Surfactant',          panelId: 'f-surf-panel',    rows: [],              fields: ['surfactantDetails'],           has: (i) => !!i.surfactantDetails },
  { key: 'pigment',    label: 'Pigment',             panelId: 'f-pig-panel',     rows: [],              fields: ['pigmentDetails'],              has: (i) => !!i.pigmentDetails },
  { key: 'fragrance',  label: 'Fragrance',           panelId: 'f-frag-panel',    rows: [],              fields: ['fragranceDetails'],            has: (i) => !!i.fragranceDetails },
  { key: 'mixture',    label: 'Mixture',             panelId: 'f-mix-panel',     rows: [],              fields: ['mixtureComponents'],           has: (i) => !!i.mixtureComponents },
  { key: 'packaging',  label: 'Packaging',           panelId: 'f-pack-panel',    rows: [],              fields: ['packagingDetails'],            has: (i) => !!i.packagingDetails },
];


// Class-driven layout for the inline editor: the picker chooses ONE class; its
// detail panel (+ companion rows, e.g. the peptide sequence) moves into the top
// "Class & details" box, all other class panels hide, and the Identification
// fields that aren't relevant to the class (SMILES/InChIKey vs Taxon) are dimmed
// — greyed but still editable. Replaces the additive ＋ Add property model.
// True only while the user is switching class. The first apply on mount must
// not animate — the panel did not appear, it was always there, and animating it
// would look like the form assembling itself as you watch.
let _ingClassSwitchAnimates = false;

// Animate the class-detail SLOT between its old and new height.
//
// Animating the panels themselves does not work: the form's own class gating
// hides the fields inside a panel during the same pass, so by the time a
// transition could start the panel has already collapsed to its title — 161px
// to 26px between frames. The slot is ours alone, nothing else mutates it, and
// it is the thing whose height the user actually perceives changing.
//
// Switching to a class with no panel therefore folds the box down into the
// dropdown that remains, rather than having it blink out of existence.
function _ingAnimateDetailSlot(slot, from) {
  if (!slot) return;
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const to = slot.getBoundingClientRect().height;
  if (reduced || Math.abs(to - from) < 2) return;

  slot.style.overflow = 'hidden';
  slot.style.height = from + 'px';
  const finish = () => {
    slot.style.transition = '';
    slot.style.height = '';
    slot.style.overflow = '';
    delete slot.dataset.flAnimating;
  };
  slot.dataset.flAnimating = '1';
  // Force a reflow so the start height is COMMITTED before the end height is
  // set. Without this the browser coalesces both writes into one style pass,
  // finds no previous value to interpolate from, and jumps straight to the end
  // — which is exactly what it did: the flag was set and the start height
  // written, yet every sampled frame already read the final height.
  void slot.offsetHeight;
  slot.style.transition = 'height .22s cubic-bezier(.22,.61,.36,1)';
  slot.style.height = to + 'px';
  const done = (e) => {
    if (e.target !== slot || e.propertyName !== 'height') return;
    slot.removeEventListener('transitionend', done);
    finish();
  };
  slot.addEventListener('transitionend', done);
  // A transition that never reports back must not leave the slot clamped.
  setTimeout(() => { if (slot.dataset.flAnimating) { slot.removeEventListener('transitionend', done); finish(); } }, 500);
}

function _ingEditorApplyClass(cls, scaffold, ingId) {
  cls = cls || '';
  if (!scaffold) return;
  // Height of the detail area BEFORE anything is swapped, so the change can be
  // animated from where it actually was.
  const _slotForAnim = _ingClassSwitchAnimates
    ? scaffold.querySelector('[data-eslot="classdetail"]') : null;
  const _slotHeightBefore = _slotForAnim ? _slotForAnim.getBoundingClientRect().height : 0;
  const relevant = (typeof _ING_CLASS_RELEVANT_ROWS !== 'undefined')
    ? (_ING_CLASS_RELEVANT_ROWS[cls] || _ING_CLASS_RELEVANT_ROWS[''])
    : null;
  const has = (k) => relevant ? relevant.has(k) : true;
  const detailSlot = scaffold.querySelector('[data-eslot="classdetail"]');
  // Show only the chosen class's panel + companion rows in the detail slot;
  // hide every other class panel/row (they stay in the hidden holder).
  (typeof _ING_PROP_GROUPS !== 'undefined' ? _ING_PROP_GROUPS : []).forEach(g => {
    const show = (g.key === cls);
    (g.rows || []).forEach(rid => {
      const r = document.getElementById(rid);
      if (!r) return;
      if (show && detailSlot) { r.style.display = ''; detailSlot.appendChild(r); }
      else if (!show) { r.style.display = 'none'; }
    });
    const panel = document.getElementById(g.panelId);
    if (panel) {
      if (show && detailSlot) { panel.style.display = ''; detailSlot.appendChild(panel); }
      else if (!show) { panel.style.display = 'none'; }
    }
  });
  // Orphan details — sub-objects saved under a DIFFERENT class than the one now
  // picked. We never auto-delete (a misclick shouldn't lose data); instead we
  // surface each with a one-click Clear so the user decides. Computed from the
  // saved record vs the picked class.
  const ing = db.ingredients.find(x => x.id === ingId);
  const orphans = (ing && typeof _ING_PROP_GROUPS !== 'undefined')
    ? _ING_PROP_GROUPS.filter(g => g.key !== cls && g.has(ing)) : [];
  if (detailSlot) detailSlot.querySelectorAll('.ing-orphan-note').forEach(n => n.remove());
  const hasPanel = detailSlot && [...detailSlot.children].some(c => !c.classList.contains('ing-orphan-note') && !/italic/.test(c.getAttribute('style') || ''));
  if (detailSlot && !hasPanel && !orphans.length) {
    if (!detailSlot.querySelector(':scope > div[style*="italic"]'))
      detailSlot.insertAdjacentHTML('beforeend', '<div style="font-size:12.5px;color:var(--text-muted);font-style:italic">No extra details for this class — the Identification fields below cover it.</div>');
  } else if (detailSlot) {
    const ph = detailSlot.querySelector(':scope > div[style*="italic"]');
    if (ph) ph.remove();
  }
  if (detailSlot) orphans.forEach(g => {
    detailSlot.insertAdjacentHTML('beforeend',
      `<div class="ing-orphan-note" data-key="${g.key}" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 12px;background:var(--surface-amber,#fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:8px;font-size:12.5px;color:var(--dk-amber-fg, #92400e)">
         <span><span class="fl-warn" aria-hidden="true"></span> Also has saved <strong>${esc(g.label)}</strong> details from another class — not used by ${esc(cls || 'this class')}.</span>
         <button type="button" class="btn btn-secondary btn-sm" style="margin-left:auto" onclick="ingClearClassDetail('${g.key}')">Clear</button>
       </div>`);
  });
  // Hand the class dropdown to the active panel's own title.
  //
  // The class was being stated three times over: in the picker's label, in the
  // dropdown, and again in the panel heading right beneath it ("Surfactant
  // Details"). Making the heading BE the dropdown collapses all three into one
  // control, and it keeps edit sitting where the read view does — the read
  // view's panel heading occupies exactly this spot.
  const clsSelect = document.getElementById('f-ingclass');
  if (clsSelect) {
    // Tag the picker's REAL form-group once. closest('.form-group') cannot be
    // trusted on later passes: the detail panels are themselves .form-group
    // span-2, so once the select has moved into a panel, closest() returns the
    // PANEL — and acting on that relocates or hides the whole panel.
    // A class DETAIL panel is itself a .form-group, and it can never be the
    // picker's own group. Reject one outright rather than trusting the tag: the
    // form holder survives between edit sessions, so on a later mount the select
    // may already be sitting inside a panel's title, and closest('.form-group')
    // then resolves to that panel. Tagging it makes every later pass hide the
    // panel it was trying to show.
    const isPanel = (el) => !!(el && el.hasAttribute('data-class-row'));
    let clsGroup = document.querySelector('[data-ing-class-group]');
    if (isPanel(clsGroup)) { clsGroup.removeAttribute('data-ing-class-group'); clsGroup = null; }
    if (!clsGroup) {
      const found = clsSelect.closest('.form-group:not([data-class-row])');
      if (found) { clsGroup = found; clsGroup.setAttribute('data-ing-class-group', '1'); }
    }

    const grp = cls ? _ING_PROP_GROUPS.find(g => g.key === cls) : null;
    const panel = grp ? document.getElementById(grp.panelId) : null;
    const pickerSlot = scaffold.querySelector('[data-eslot="classpicker"]');

    if (panel && panel.style.display !== 'none') {
      // Insert OUR title rather than overwriting the panel's own. Overwriting
      // empties a heading we do not own, and the panel keeps that empty
      // heading if it is ever shown by some other path.
      const orig = [...panel.children].find(c => !c.classList.contains('ing-class-title'));
      let title = panel.querySelector(':scope > .ing-class-title');
      if (!title) {
        title = document.createElement('div');
        title.className = 'ing-class-title';
        if (orig) title.setAttribute('style', orig.getAttribute('style') || '');
        panel.insertBefore(title, panel.firstChild);
      }
      if (orig) orig.style.display = 'none';
      // An opened dropdown lives in its own-menu wrapper (.fl-dd): move the wrapper, or the bare select is left
      // without its button and stretches across the row (16l).
      const clsNode = (clsSelect.parentNode && clsSelect.parentNode.classList.contains('fl-dd')) ? clsSelect.parentNode : clsSelect;
      if (clsNode.parentNode === title) title.removeChild(clsNode);
      title.textContent = '';
      title.appendChild(clsNode);
      try { const t = clsNode !== clsSelect && clsNode.querySelector('.fl-dd-trigger'); if (t && t._flDdResync) t._flDdResync(); } catch (_) {}
      title.appendChild(document.createTextNode(' details'));
      if (clsGroup) clsGroup.style.display = 'none';
    } else if (pickerSlot) {
      // No panel for this class — the dropdown returns to a row of its own so
      // it can never vanish. If the real group cannot be resolved, put the bare
      // select in the slot rather than nothing at all.
      if (clsGroup) {
        clsGroup.style.display = '';
        const clsNode = (clsSelect.parentNode && clsSelect.parentNode.classList.contains('fl-dd')) ? clsSelect.parentNode : clsSelect;
        if (!clsGroup.contains(clsSelect)) clsGroup.appendChild(clsNode);
        pickerSlot.appendChild(clsGroup);
      } else {
        pickerSlot.appendChild((clsSelect.parentNode && clsSelect.parentNode.classList.contains('fl-dd')) ? clsSelect.parentNode : clsSelect);
      }
    }
  }

  if (_slotForAnim) _ingAnimateDetailSlot(_slotForAnim, _slotHeightBefore);

  // Dim non-relevant Identification fields (still editable).
  const dim = (slot, on) => { const el = scaffold.querySelector('[data-eslot="' + slot + '"]'); if (el) el.classList.toggle('ing-dim', !!on); };
  dim('smiles', !has('smiles'));
  dim('taxon', !has('taxon'));
  // Packaging (6 Dec): the chemistry fields grey out (still editable), like SMILES for a botanical.
  const pack = cls === 'packaging';
  ['chemname', 'cas', 'purity', 'mw', 'density', 'reactive'].forEach(sl => dim(sl, pack));
  const inchi = scaffold.querySelector('.ing-inchi-cell');
  if (inchi) inchi.classList.toggle('ing-dim', !has('smiles'));
}

function _ingRefreshAddPropOptions() {
  const sel = document.getElementById('ing-add-prop');
  if (!sel) return;
  const opts = [(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.15c8837b58", { defaultValue: "<option value=\"\">＋ Add property…</option>" }) : ('<option value="">＋ Add property…</option>'))];
  _ING_PROP_GROUPS.forEach(g => {
    const box = document.getElementById('ing-propbox-' + g.key);
    const active = box && box.style.display !== 'none';
    if (!active) opts.push('<option value="' + g.key + '">' + esc(g.label) + '</option>');
  });
  sel.innerHTML = opts.join('');
}

function ingAddProperty(key) {
  if (!key) return;
  const box = document.getElementById('ing-propbox-' + key);
  if (!box) return;
  box.style.display = '';
  _ingRefreshAddPropOptions();
  const inp = box.querySelector('input:not([type=hidden]), select, textarea');
  if (inp) inp.focus();
}

// Clear an orphaned class detail (a sub-object saved under a non-current class).
// Deletes the field(s) off the record + persists, and empties the matching panel
// inputs so a later save can't rewrite them — then drops the note, no re-render
// (keeps the picker's current selection intact).
function ingClearClassDetail(key) {
  const g = (typeof _ING_PROP_GROUPS !== 'undefined') ? _ING_PROP_GROUPS.find(x => x.key === key) : null;
  if (!g || !_ingEditId) return;
  const ing = db.ingredients.find(x => x.id === _ingEditId);
  if (!ing) return;
  let changed = false;
  g.fields.forEach(f => { if (f in ing) { delete ing[f]; changed = true; } });
  if (changed && typeof updateIngredient === 'function') updateIngredient(ing.id, {});
  [g.panelId, ...(g.rows || [])].forEach(pid => {
    const el = document.getElementById(pid);
    if (!el) return;
    el.querySelectorAll('input, textarea').forEach(i => { i.value = ''; });
    el.querySelectorAll('select').forEach(s => { s.selectedIndex = 0; });
  });
  document.querySelectorAll('.ing-orphan-note[data-key="' + key + '"]').forEach(n => n.remove());
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.6db8415d30", { defaultValue: "Cleared {{p0}} details.", p0: g.label || key }) : ('Cleared ' + (g.label || key) + ' details.')));
}

function ingRemoveProperty(key) {
  const box = document.getElementById('ing-propbox-' + key);
  const g = _ING_PROP_GROUPS.find(x => x.key === key);
  if (box) {
    box.style.display = 'none';
    // Clear the inputs so a later form save (which omits empty details) doesn't
    // re-read stale values.
    box.querySelectorAll('input, textarea').forEach(el => { el.value = ''; });
    box.querySelectorAll('select').forEach(el => { el.selectedIndex = 0; });
  }
  // The save MERGES a partial patch, so simply emptying inputs won't drop the
  // detail (the old value survives the merge). Delete the field(s) off the record
  // and persist now — like removing a Safety code, this takes effect immediately.
  if (g && _ingEditId) {
    const ing = db.ingredients.find(x => x.id === _ingEditId);
    if (ing) {
      let changed = false;
      g.fields.forEach(f => { if (f in ing) { delete ing[f]; changed = true; } });
      if (changed && typeof updateIngredient === 'function') updateIngredient(ing.id, {});  // persist deletion + sync
    }
  }
  _ingRefreshAddPropOptions();
}

function switchIngTab(tab) {
  // Each tab now owns its own content block (#tab-ing-<name>); no shared aux
  // block anymore. Order MUST match the tab strip in renderIngredientDetail so
  // the index-based active toggle highlights the right one. Legacy/stale values
  // (e.g. the old 'overview') fall back to Identification.
  const tabs = ['identification','safety','regulatory','documents','inventory','cost','usage'];
  if (!tabs.includes(tab) || (tab === 'cost' && typeof flCostHidden === 'function' && flCostHidden())) tab = 'identification';   // 0267
  _activeIngTab = tab;
  document.querySelectorAll('#ing-tabs .tab').forEach((el, i) => {
    el.classList.toggle('active', tabs[i] === tab);
  });
  if (typeof flRecordTabOpened === 'function') flRecordTabOpened('tab-ing-' + tab);
  if (typeof flRecordPageRedrawn === 'function') setTimeout(flRecordPageRedrawn, 0);   // so a teammate's change compares against this tab
  tabs.forEach(t => {
    const el = document.getElementById('tab-ing-' + t);
    if (el) el.style.display = t === tab ? '' : 'none';
  });
  // Refresh the tab-strip Edit/Done control for the newly-active tab (switching
  // tabs doesn't re-render, so update it in place).
  const _ec = document.getElementById('ing-tab-edit-ctrl');
  if (_ec && _lastIngDetailId) {
    const _ing = db.ingredients.find(x => x.id === _lastIngDetailId);
    if (_ing) _ec.innerHTML = _ingActiveTabEditControlHtml(_ing);
  }
  // Keep the active tab in view when the strip is horizontally scrolled.
  const activeEl = document.querySelector('#ing-tabs .tab.active');
  if (activeEl && activeEl.scrollIntoView) activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// Square "Preview" box mirroring the ingredient card cover (ingredientCoverHtml:
// user image → class glyph → PubChem structure → fallback). In read mode it's
// image-only; in EDIT mode (withButtons) it carries the image-source actions —
// each overwrites the shown icon (last one wins): Fetch structure (PubChem),
// Fetch image (Wikipedia, food/flower), Upload your own. A "Use default preview"
// button appears when an override is in place (a manual cover, or a stale cached
// structure left over from a cleared CAS/SMILES) — it clears the override so the
// auto preview shows again. That's class-agnostic: dropping the
// override lets ingredientCoverHtml re-derive the right default for the class
// (structure for chemicals, HLB diagram for fragrance/surfactant, glyph for
// polymer, …). "Fetch structure" is NOT a universal reset — it only restores the
// default for structure-bearing chemicals, not the HLB/glyph classes.
// The hidden #struct-det-img keeps the PubChem fetch/cache pipeline working in
// both modes (the render-time auto-fetch needs it too).
function _ingPreviewBoxHtml(ing, withButtons) {
  // "Use default preview" shows when something is overriding the class default:
  //  - a manual cover (coverThumb / coverAttId), OR
  //  - a STALE cached structure: a structureImg drawn from a CAS/SMILES the user
  //    has since cleared. With no smiles left to justify it, that PNG still wins
  //    at tier 2 of ingredientCoverHtml and the preview looks "stuck" on the
  //    wrong molecule with no way back to the [ ]ₙ / class-glyph default. The
  //    button gives that escape hatch; ingPreviewReset clears the cache too.
  const staleStruct = !!(ing && ing.structureImg && !ing.smiles);
  const hasOverride = !!(ing && (ing.coverThumb || ing.coverAttId || staleStruct));
  const resetBtn = (withButtons && hasOverride) ? `
        <button class="btn btn-secondary btn-sm" onclick="ingPreviewReset('${ing.id}')" title="Remove the custom image and restore this ingredient's automatic preview (its structure, HLB diagram, or class glyph)"><span class="fl-ar fl-undo" aria-hidden="true"></span> Use default preview</button>` : '';
  // One "Fetch…" menu instead of a stack of four buttons. The five ways to fill
  // the preview are not five peers: three of them draw the SAME structure and
  // differ only in WHO draws it, so they belong grouped under one heading with
  // the other two — a photo and a file — kept below a rule.
  const actions = withButtons ? `
      <div class="ing-preview-actions" style="display:flex;flex-direction:column;gap:5px;margin-top:8px">
        <span class="bulk-export-wrap" style="display:block">
          <button class="btn btn-secondary btn-sm" id="struct-det-fetch-btn" style="width:100%" onclick="_toggleIngPreviewMenu(event, '${ing.id}')" aria-haspopup="menu" title="Fill the preview — draw the structure, fetch a photo, or upload your own image.">Fetch…</button>
        </span>
        ${resetBtn}
      </div>
      <input type="file" id="ing-preview-file" accept="image/*" style="display:none" onchange="ingPreviewUploadFile('${ing.id}', this)" />` : '';
  return `
    <div style="width:160px;flex-shrink:0">
      <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px">Preview</div>
      <div style="width:160px;height:160px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:8px;overflow:hidden;display:flex;align-items:center;justify-content:center">
        ${ingredientCoverHtml(ing, 160, { fill: true, static: true })}
      </div>
      <!-- Hidden: the PubChem fetch/cache pipeline targets this by id. -->
      <img id="struct-det-img" crossorigin="anonymous" alt="" style="display:none" />
      <div id="struct-det-msg" style="display:none"></div>
      ${actions}
    </div>`;
}

// Copy a value held in the button's data-copy (build 34h). The inline
// writeText('…') form ran the value through a JS string literal, so a SMILES
// backslash (F/C=C\F, ring stereo) was swallowed on copy; and the reset wrote
// "⧉ Copy" as text, dropping the copy icon.
function _ingCopyData(btn) {
  if (!btn || !navigator.clipboard) return;
  const html = btn.innerHTML;
  navigator.clipboard.writeText(btn.dataset.copy || '').then(() => {
    btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.c587b6a242", { defaultValue: "✓ Copied" }) : ('✓ Copied'));
    setTimeout(() => { btn.innerHTML = html; }, 1500);
  }).catch(() => {});
}
// Read-style InChIKey cell, shared by the read view and the edit mirror so the
// slot looks identical in both. Editing the key is not a free-text field — it's
// computed/fetched, so even in edit we show the read display + the action button.
function _ingInchiKeyCellHtml(ing) {
  // Secondary escape hatch: record an authoritative key by hand when there's no
  // structure to compute from and PubChem can't resolve it (polymers, mixtures,
  // trade-name blends). Kept visually subordinate to Compute/Fetch.
  const manualLink = `<a href="#" onclick="event.preventDefault();_ingInchiKeyEditManual('${ing.id}')" style="color:var(--primary);font-size:11.5px;text-decoration:none;flex-shrink:0" title="Type an InChIKey from a CoA / database when it can't be computed">✎ Enter manually</a>`;
  let inner;
  if (ing.inchiKey) {
    const manualTag = ing.inchiKeySource === 'manual'
      ? `<span style="font-size:10px;color:var(--dk-amber-fg, #b45309);background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fde68a);border-radius:4px;padding:0 6px;flex-shrink:0" title="Entered by hand, not computed from the structure">manual</span>`
      : '';
    inner = `<div class="value" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <code style="font-size:12px;font-family:monospace;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:4px 8px;flex:1;min-width:160px;line-height:1.6;word-break:break-all">${esc(ing.inchiKey)}</code>
          ${manualTag}
          <button class="btn btn-secondary btn-sm" style="flex-shrink:0" data-copy="${esc(ing.inchiKey)}" onclick="_ingCopyData(this)" title="Copy InChIKey to clipboard">${ICON.dup} Copy</button>
          ${manualLink}
        </div>`;
  } else if (ing.smiles || ing.cas || ing.chemicalName || ing.name) {
    inner = `<div class="value" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span style="color:var(--text-muted);font-style:italic;font-size:12.5px">Not yet computed</span>
          <button class="btn btn-secondary btn-sm" style="flex-shrink:0" onclick="_computeInChIKeyForIngredient('${ing.id}', this)" title="${ing.smiles ? 'Compute the canonical InChIKey from SMILES via RDKit-JS (falls back to PubChem).' : 'Fetch the InChIKey from PubChem using the chemical name / CAS.'}">${ing.smiles ? '⌬ Compute' : '⤓ Fetch'}</button>
          ${manualLink}
        </div>`;
  } else {
    inner = `<div class="value" style="display:flex;align-items:center;gap:8px"><span style="color:var(--text-muted)">—</span>${manualLink}</div>`;
  }
  return `<div class="detail-field" id="ing-inchikey-cell"><div class="label">InChIKey <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px">(identity hash)</span></div>${inner}</div>`;
}

// Swap the InChIKey cell into a manual-entry input (no full re-render).
function _ingInchiKeyEditManual(ingId) {
  const cell = document.getElementById('ing-inchikey-cell');
  const ing = db.ingredients.find(x => x.id === ingId);
  if (!cell || !ing) return;
  cell.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.59bc469e4c", { defaultValue: "<div class=\"label\">InChIKey <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px\">(enter manually)</span></div> <div class=\"value\" style=\"display:flex;align-items:center;gap:6px;flex-wrap:wrap\"> <input id=\"ing-inchikey-input\" value=\"{{p0}}\" placeholder=\"AAAAAAAAAAAAAA-BBBBBBBBBB-C\" maxlength=\"27\" oninput=\"this.value=this.value.toUpperCase()\" onkeydown=\"if(event.key==='Enter')_ingInchiKeySaveManual('{{p1}}')\" style=\"flex:1;min-width:220px;font-family:monospace\" /> <button class=\"btn btn-primary btn-sm\" style=\"flex-shrink:0\" onclick=\"_ingInchiKeySaveManual('{{p2}}')\">Save</button> <button class=\"btn btn-secondary btn-sm\" style=\"flex-shrink:0\" onclick=\"renderIngredientDetail('{{p3}}')\">Cancel</button> </div> <div id=\"ing-inchikey-err\" style=\"font-size:11px;color:var(--dk-red-fg, #dc2626);margin-top:4px;display:none\"></div> <div style=\"font-size:11px;color:var(--text-muted);margin-top:3px\">27 chars: 14-10-1 uppercase letters. Leave blank + Save to clear.</div>", p0: esc(ing.inchiKey || ''), p1: ingId, p2: ingId, p3: ingId }) : (`<div class="label">InChIKey <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px">(enter manually)</span></div>
    <div class="value" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
      <input id="ing-inchikey-input" value="${esc(ing.inchiKey || '')}" placeholder="AAAAAAAAAAAAAA-BBBBBBBBBB-C" maxlength="27" oninput="this.value=this.value.toUpperCase()" onkeydown="if(event.key==='Enter')_ingInchiKeySaveManual('${ingId}')" style="flex:1;min-width:220px;font-family:monospace" />
      <button class="btn btn-primary btn-sm" style="flex-shrink:0" onclick="_ingInchiKeySaveManual('${ingId}')">Save</button>
      <button class="btn btn-secondary btn-sm" style="flex-shrink:0" onclick="renderIngredientDetail('${ingId}')">Cancel</button>
    </div>
    <div id="ing-inchikey-err" style="font-size:11px;color:var(--dk-red-fg, #dc2626);margin-top:4px;display:none"></div>
    <div style="font-size:11px;color:var(--text-muted);margin-top:3px">27 chars: 14-10-1 uppercase letters. Leave blank + Save to clear.</div>`));
  const inp = document.getElementById('ing-inchikey-input');
  if (inp) inp.focus();
}

// Validate + commit a hand-entered InChIKey. Flags it as 'manual', and if a
// SMILES is present, warns when the typed key disagrees with the computed one.
function _ingInchiKeySaveManual(ingId) {
  const inp = document.getElementById('ing-inchikey-input');
  const err = document.getElementById('ing-inchikey-err');
  const ing = db.ingredients.find(x => x.id === ingId);
  if (!inp || !ing) return;
  const val = (inp.value || '').trim().toUpperCase();
  if (val === '') {   // blank → clear the key
    updateIngredient(ingId, { inchiKey: undefined, inchiKeySource: undefined });
    renderIngredientDetail(ingId);
    return;
  }
  if (!/^[A-Z]{14}-[A-Z]{10}-[A-Z]$/.test(val)) {
    if (err) { err.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.bc8e358d8c", { defaultValue: "Not a valid InChIKey — expected 14-10-1 uppercase letters, e.g. LFQSCWFLJHTTHZ-UHFFFAOYSA-N." }) : ('Not a valid InChIKey — expected 14-10-1 uppercase letters, e.g. LFQSCWFLJHTTHZ-UHFFFAOYSA-N.')); err.style.display = ''; }
    return;
  }
  const commit = (mismatch) => {
    updateIngredient(ingId, { inchiKey: val, inchiKeySource: 'manual' });
    if (mismatch && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.f98db80528", { defaultValue: "Saved — note: this differs from the InChIKey computed from the SMILES." }) : ('Saved — note: this differs from the InChIKey computed from the SMILES.')));
    renderIngredientDetail(ingId);
  };
  if (ing.smiles && typeof computeInChIKey === 'function') {
    computeInChIKey(ing.smiles).then(k => commit(!!k && k !== val)).catch(() => commit(false));
  } else {
    commit(false);
  }
}

// 1:1 editable mirror of the Identification read view. The full ingredient form
// is mounted into a HIDDEN holder so every input keeps its id + wiring (the
// reused save, the PubChem lookups, the chip-picker, and the class panels all
// query by id). We then build the read-shaped scaffold and RELOCATE each field's
// .form-group into the matching slot. Sections we don't relocate (Safety / Cost /
// Documents) stay in the holder, so the partial merge-save leaves them untouched.
function _ingMountIdentEditor(mount, id, ing) {
  mount.classList.add('ing-inline-edit', 'ing-ident-editor');
  mount.innerHTML = '';
  const holder = document.createElement('div');
  holder.id = 'ing-edit-holder';
  holder.style.display = 'none';
  mount.appendChild(holder);
  openIngredientModal(id, { inlineMount: holder, onSaveReady: (fn) => { _ingInlineSaveFn = fn; } });
  // Track edits so a tab click can warn before leaving (vs. silently dropping).
  // Programmatic relocation/setup fires input/change too, so arm the flag only
  // after this render settles — the user's own typing then marks it dirty.
  _ingEditDirty = false;
  setTimeout(() => {
    mount.addEventListener('input', _ingMarkDirty);
    mount.addEventListener('change', _ingMarkDirty);
  }, 80);
  const scaffold = document.createElement('div');
  scaffold.id = 'ing-ident-scaffold';
  scaffold.innerHTML = _ingIdentEditScaffoldHtml(ing, id);
  mount.appendChild(scaffold);
  // Relocate AFTER the form's own post-open wiring (its setTimeout-0 runs
  // _onIngClassChange / section states). We force-show each relocated row so the
  // mirror layout is stable regardless of class-driven field gating.
  setTimeout(() => {
    const move = (sel, slot) => {
      const el = holder.querySelector(sel);
      const grp = el ? (el.closest('.form-group') || el) : null;
      const tgt = scaffold.querySelector('[data-eslot="' + slot + '"]');
      if (grp && tgt) { grp.style.display = ''; tgt.appendChild(grp); }
    };
    move('#f-name', 'name');
    move('#f-chemname', 'chemname');
    move('#f-inci', 'inci');   // 17 Dec: the new INCI Name, else it stayed in the hidden holder
    move('#f-cas', 'cas');
    move('#f-catalog', 'catalog');
    move('#f-taxon-row', 'taxon');
    move('#f-smiles-row', 'smiles');
    move('#f-aliases', 'aliases');
    move('#f-grade', 'grade');
    move('#f-purity', 'purity');
    move('#f-state', 'state');
    move('#f-mw', 'mw');
    move('#f-density', 'density');
    move('#f-solids', 'solids');   // 15 Dec (Jun): Solids and Tg were left in the hidden holder, so this editor had neither
    move('#f-tg', 'tg');
    move('#f-unitmass', 'unitmass');
    if (typeof _ingStockUnitSync === 'function') _ingStockUnitSync();   // a moved row is force-shown; this hides Weight per piece again when nothing is counted
    move('#f-stockunit', 'stockunit');   // 27q: else it stays in the hidden holder (Jun: "where is piece unit on inline edit form")
    move('#f-supplier', 'supplier');
    move('#f-function', 'function');
    const fnLbl = scaffold.querySelector('[data-eslot="function"] .form-group > label');   // the card's title already says it
    if (fnLbl) fnLbl.style.display = 'none';
    move('#f-storage', 'storage');
    move('#f-notes', 'notes');
    // Allergens & Dietary — relocate the chip editor (keyed #f-allergen-chips /
    // #f-dietary-chips, read on save by readIngAllergensFromModal) out of the
    // hidden holder into the scaffold box; otherwise these flags are editable
    // only in the popup, never from the inline detail editor.
    const alSlot = scaffold.querySelector('[data-eslot="allergens"]');
    const alGrid = holder.querySelector('[data-ing-section="allergens"] .form-grid');
    if (alSlot && alGrid) alSlot.appendChild(alGrid);
    // Custom Fields — relocate the live #cf-rows container + its "+ Add field"
    // button (both keyed by id, so addCustomFieldRow / _readCustomFieldRows keep
    // working) out of the hidden holder into the scaffold box. Without this the
    // section stays in #ing-edit-holder (display:none), leaving custom fields
    // uneditable in the inline detail editor.
    // Reactive groups (js/reactive.js): the whole editor (#fl-rx-form, read on save by flRxFormCollect) moves into
    // the Class & details box, where the read view shows the chips. Left in the holder it was hidden: groups could
    // be edited only in the popup (Jun, 28 Oct).
    const rxSlot = scaffold.querySelector('[data-eslot="reactive"]');
    const rxForm = holder.querySelector('#fl-rx-form');
    if (rxSlot && rxForm) { rxSlot.appendChild(rxForm); if (typeof flRxFormWire === 'function') flRxFormWire(); }
        const cfSlot = scaffold.querySelector('[data-eslot="customfields"]');
    const cfRows = holder.querySelector('#cf-rows');
    if (cfSlot && cfRows) {
      cfSlot.appendChild(cfRows);
      const cfAddBtn = holder.querySelector('[onclick="addCustomFieldRow()"]');
      // Look up in USDA and its source line come along (61h: left in the hidden holder, the inline editor had no
      // button at all; Jun, 15 Nov). One row: + Add field, Look up in USDA; the source line under it.
      const cfBar = document.createElement('div');
      cfBar.className = 'usda-form-row';
      if (cfAddBtn) cfBar.appendChild(cfAddBtn);
      const usdaBtn = holder.querySelector('.usda-btn');
      if (usdaBtn) cfBar.appendChild(usdaBtn);
      const usdaSrc = holder.querySelector('#usda-srcline');
      if (usdaSrc) cfBar.appendChild(usdaSrc);
      cfSlot.appendChild(cfBar);
    }
    // Class picker on top — the class drives the detail panel + which fields are
    // greyed. Relocate the form's class <select> into the top box and wire it.
    const picker = scaffold.querySelector('[data-eslot="classpicker"]');
    const clsSel = holder.querySelector('#f-ingclass');
    const clsGrp = clsSel ? clsSel.closest('.form-group') : null;
    if (picker && clsGrp) { clsGrp.style.display = ''; picker.appendChild(clsGrp); }
    if (clsSel) clsSel.onchange = () => {
      _ingClassSwitchAnimates = true;
      try { _ingEditorApplyClass(clsSel.value, scaffold, id); }
      finally { _ingClassSwitchAnimates = false; }
      if (clsSel.value === 'packaging' && typeof _ingPackagingMarkNotMixed === 'function') _ingPackagingMarkNotMixed();
      _ingEditorAllergenBox(scaffold, clsSel.value, ing);
    };
    _ingEditorApplyClass(clsSel ? clsSel.value : (ing.ingredientClass || ''), scaffold, id);
    _ingEditorAllergenBox(scaffold, clsSel ? clsSel.value : (ing.ingredientClass || ''), ing);
    // Quiet the modal's helper-text blurbs so the slots read like the view.
    // Only the plain muted descriptions (no id → not a suggestions dropdown /
    // warning / status chip, no form control inside) get hidden.
    scaffold.querySelectorAll('.form-group').forEach(g => {
      g.querySelectorAll(':scope > div').forEach(d => {
        if (d.id) return;
        if (!/text-muted/.test(d.getAttribute('style') || '')) return;
        if (d.querySelector('input, select, textarea, button, .chip-toggle')) return;
        if (d.textContent.trim()) d.style.display = 'none';
      });
    });
    // The layout is only final once every relocation above has run. Anything
    // animating the switch has to wait for this, not for a frame or two —
    // measured, the card positions are still wrong two rAFs in and only
    // settle around 30ms, which is exactly when this callback lands.
    mount.dispatchEvent(new CustomEvent('fl:ident-editor-ready', { bubbles: true }));
  }, 30);
}

// The inline editor's Allergens & Dietary card follows the popup form (M3): out of sight for a polymer or pigment
// (by class, or the likely one when unclassed) unless a flag is already set.
function _ingEditorAllergenBox(scaffold, cls, ing) {
  const box = scaffold && scaffold.querySelector('[data-eslot="allergens"]');
  const card = box && box.closest('.ing-ebox');
  if (!card) return;
  const eff = cls || _ingClassGuess(ing);
  const set = !!box.querySelector('.ing-filter-chip.on, input[type=checkbox]:checked');   // the chips are <button class="ing-filter-chip on">
  card.style.display = (eff === 'polymer' || eff === 'pigment') && !set ? 'none' : '';
}

function _ingIdentEditScaffoldHtml(ing, id) {
  return `
    <div style="display:flex;flex-direction:column;gap:16px">

      <!-- CLASS & DETAILS BOX (top) — the class drives which fields below are
           relevant; its detail panel slides in beneath the picker. -->
      <div class="card ing-ebox"><div class="card-body">
        <!-- The description sits ON the heading row, to the right of the title,
             rather than on a line of its own. It is a caption for the section,
             so it belongs beside the section's name — and keeping it out of the
             flow means it adds no height that read mode would have to match. -->
        <h3 class="ing-section-h ing-section-h-row">Class &amp; details
          <span class="ing-class-note">Fields that are not relevant to the class are dimmed below, but stay editable</span>
        </h3>
        <!-- Fallback home for the picker. When a class is chosen its panel
             adopts the dropdown into its own title, so this slot is empty; it
             only holds the picker when no class is set and there is no panel. -->
        <div data-eslot="classpicker" style="margin-bottom:4px"></div>
        <div data-eslot="classdetail" style="display:flex;flex-direction:column;gap:12px"></div>
        <!-- Reactive groups: under the class, where the read view shows their chips (any class). -->
        <div class="fl-rx-detail" data-eslot="reactive"><div class="label">Reactive groups</div></div>
      </div></div>

      <!-- IDENTIFICATION BOX -->
      <div class="card ing-ebox"><div class="card-body">
        <h3 class="ing-section-h">Identification</h3>
        <div style="display:flex;gap:24px;align-items:flex-start">
          <div class="ing-ident-grid" style="flex:1;min-width:0">
            <div data-eslot="name" class="ing-span2"></div>
            <div class="detail-field"><div class="label">ID</div><div class="value">${uidBadge(ing.uid)}</div></div>
            <div data-eslot="chemname" class="ing-span2"></div>
            <div data-eslot="inci" class="ing-span2"></div>
            <div data-eslot="cas"></div>
            <div data-eslot="supplier"></div>
            <div data-eslot="catalog"></div>
            <div class="ing-inchi-cell">${_ingInchiKeyCellHtml(ing)}</div>
            <div data-eslot="taxon" style="grid-column:1 / -1"></div>
            <div data-eslot="smiles" style="grid-column:1 / -1"></div>
            <div data-eslot="aliases" style="grid-column:1 / -1"></div>
          </div>
          <div class="ing-edit-preview" style="flex-shrink:0">${_ingPreviewBoxHtml(ing, true)}</div>
        </div>
      </div></div>

      <!-- FUNCTION / ROLE BOX — promoted to mirror the read view -->
      <div class="card ing-ebox"><div class="card-body">
        <h3 class="ing-section-h">Function / Role</h3>
        <div data-eslot="function"></div>
      </div></div>

      <!-- PROPERTIES BOX -->
      <div class="card ing-ebox"><div class="card-body">
        <h3 class="ing-section-h">Properties</h3>
        <div class="ing-props-grid">
          <div data-eslot="grade"></div>
          <div data-eslot="purity"></div>
          <div data-eslot="state"></div>
          <div data-eslot="mw"></div>
          <div data-eslot="density"></div>
          <div data-eslot="solids"></div>
          <div data-eslot="tg"></div>
          <div data-eslot="stockunit"></div>
          <div data-eslot="unitmass"></div>
        </div>
      </div></div>

      <!-- STORAGE & NOTES BOX -->
      <div class="card ing-ebox"><div class="card-body">
        <h3 class="ing-section-h">Storage &amp; Notes</h3>
        <div style="display:flex;flex-direction:column;gap:14px">
          <div data-eslot="storage"></div>
          <div data-eslot="notes"></div>
        </div>
      </div></div>

      <!-- ALLERGENS & DIETARY BOX — like Custom Fields, the form mounts the chip
           editor in the hidden holder; the relocation below moves it here so the
           allergen / dietary flags are editable inline, not only in the popup.
           Mirrors where the read view shows this card (in the Identification tab). -->
      <div class="card ing-ebox"><div class="card-body">
        <h3 class="ing-section-h">Allergens &amp; Dietary</h3>
        <div data-eslot="allergens"></div>
      </div></div>

      <!-- CUSTOM FIELDS BOX — the form mounts these in the hidden holder; the
           relocation below moves the editable rows + "Add field" button here so
           custom fields (which feed theoretical-param formulas) are addable /
           editable from the inline detail editor, not just the popup. -->
      <div class="card ing-ebox"><div class="card-body">
        <h3 class="ing-section-h">Custom Fields</h3>
        <div style="font-size:11px;color:var(--text-muted);margin:2px 0 10px">Metadata (e.g. pH, viscosity, refractive index). Referenceable in formulas (<code>ing['NV&nbsp;%']</code> or <code>ing.solids</code>), name required.</div>
        <div data-eslot="customfields"></div>
      </div></div>

    </div>
    <div class="ing-edit-bar" style="position:sticky;bottom:0;z-index:5;display:flex;justify-content:flex-end;align-items:center;gap:8px;margin:16px calc(-1 * var(--fl-pad, 24px)) 0;padding:11px var(--fl-pad, 24px);background:var(--bg,#fff);border-top:1px solid var(--border);box-shadow:0 -4px 14px rgba(15,23,42,0.08)">
      <span class="ing-edit-dirty-hint" style="margin-right:auto;font-size:12px;color:var(--text-muted);display:none">● Unsaved changes</span>
      <button class="btn btn-secondary btn-sm" onclick="ingCancelIdentification('${id}')">Cancel</button>
      <button class="btn btn-primary btn-sm" onclick="ingSaveIdentification()">Save</button>
    </div>`;
}

// Route params are normally the bare id string. An OBJECT `{id, tab}` also
// works: Back/Forward entries carry the tab that was open (see the return
// capturer below), and in-page tab jumps that should be Back-able go through
// _ingOpenTabViaNav. The object form is normalised back to the id string in
// _currentParams so a later plain navigate('ingredient-detail', id) is still
// recognised as the same destination (no phantom back-stack entry).
function renderIngredientDetail(params) {
  const id = (params && typeof params === 'object') ? params.id : params;
  const wantTab = (params && typeof params === 'object' && params.tab) ? params.tab : null;
  if (wantTab && typeof _currentParams !== 'undefined' && _currentParams === params) _currentParams = id;
  const ing = db.ingredients.find(x => x.id === id);
  if (!ing) { navigate('ingredients'); return; }
  if (id !== _lastIngDetailId) { _activeIngTab = 'identification'; _lastIngDetailId = id; _ingTabEditing = {}; }
  if (_ingPendingOpenTab) { _activeIngTab = _ingPendingOpenTab; _ingPendingOpenTab = null; }
  if (wantTab) _activeIngTab = wantTab;

  const usedIn = db.formulations.filter(f => (f.composition||[]).some(c => c.ingredientId === id));

  {
    const _star = (typeof favStarHtml === 'function') ? favStarHtml('ingredient', ing.id) + ' ' : '';
    document.getElementById('page-title').innerHTML = _star + esc(ing.name || '');
  }
  // Edit is now per-tab (the Identification tab carries its own Edit button);
  // the top bar holds only the record-wide actions.
  document.getElementById('topbar-actions').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.45e15df904", { defaultValue: "<button class=\"btn btn-secondary\" onclick=\"openIngredientPrintConfig('{{p0}}')\" title=\"Print / Save as PDF. A raw-material spec sheet: identity, properties, safety summary, cost, and where used\"><img class=\"print-icon\" src=\"icns-svg/actions/printer.svg?v=c22bc95dcb\" alt=\"\"> Print</button> <button class=\"btn btn-secondary\" onclick=\"openLabelPrintModal('ingredient',['{{p1}}'])\" title=\"Print a barcode / QR label for this ingredient\">{{p2}} Label</button> <!-- Sharing lives in ⋯ (every detail page): Copy link · Share as file · Copy to another workspace. --> {{p3}} <button class=\"btn btn-danger\" data-of=\"always\" onclick=\"deleteIngredientAndBack('{{p4}}','{{p5}}')\">✕ Delete</button>", p0: ing.id, p1: ing.id, p2: ICON.barcode, p3: typeof flShareTrioHtml === 'function' ? flShareTrioHtml('ingredient', ing.id, 'ingredient') : '', p4: ing.id, p5: escJsAttr(ing.name) }) : (`
    <button class="btn btn-secondary" onclick="openIngredientPrintConfig('${ing.id}')" title="Print / Save as PDF. A raw-material spec sheet: identity, properties, safety summary, cost, and where used"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> Print</button>
    <button class="btn btn-secondary" onclick="openLabelPrintModal('ingredient',['${ing.id}'])" title="Print a barcode / QR label for this ingredient">${ICON.barcode} Label</button>
    <!-- Sharing lives in ⋯ (every detail page): Copy link · Share as file · Copy to another workspace. -->
    ${typeof flShareTrioHtml === 'function' ? flShareTrioHtml('ingredient', ing.id, 'ingredient') : ''}
    <button class="btn btn-danger" data-of="always" onclick="deleteIngredientAndBack('${ing.id}','${escJsAttr(ing.name)}')">✕ Delete</button>
  `));

  // Sortable "Used In" table (view key 'ingUsedIn'; re-renders the detail via
  // _SORT_RENDER_MAP on header click). The accessor closes over `id` so the
  // Amount column can read THIS ingredient's amount out of each formula's
  // composition; missing amounts sort to the bottom (−Infinity, not NaN).
  const _usedInAccessor = (f, col) => {
    const comp = (f.composition || []).find(c => c.ingredientId === id);
    switch (col) {
      case 'uid':     return f.uid || '';
      case 'name':    return f.name || '';
      case 'status':  return f.status || '';
      case 'project': { const p = db.projects.find(p => p.id === f.projectId); return p ? (p.name || '') : ''; }
      case 'amount':  return (comp && comp.amount != null && comp.amount !== '' && isFinite(parseFloat(comp.amount))) ? parseFloat(comp.amount) : -Infinity;
      case 'role':    return comp && comp.role ? comp.role : '';
      case 'batches': return db.batches.filter(b => b.formulationId === f.id).length;
      case 'share':   { const v = _ingCostShare(f, id); return v == null ? -Infinity : v; }
      default:        return '';
    }
  };
  const _usedInSorted = (typeof sortData === 'function') ? sortData(usedIn, 'ingUsedIn', _usedInAccessor) : usedIn;
  const formulaRows = _usedInSorted.length ? _usedInSorted.map(f => {
    const comp = (f.composition||[]).find(c => c.ingredientId === id);
    const proj  = db.projects.find(p => p.id === f.projectId);
    const batches = db.batches.filter(b => b.formulationId === f.id).length;
    return `<tr data-row-id="${f.id}">
      <td>${uidBadge(f.uid)}</td>
      <td><a style="color:var(--primary);cursor:pointer;font-weight:500" onclick="navigate('formulation-detail','${f.id}')">${esc(f.name)}</a>${f.version?`<span style="color:var(--text-muted);margin-left:4px;font-size:12px">v${esc(f.version)}</span>`:''}
      </td>
      <td>${statusBadge(f.status)}</td>
      <td>${proj?`<span style="color:var(--dk-violet-fg, #7e22ce);font-size:11px"><span data-export-skip aria-hidden="true">▣</span> ${esc(proj.name)}${flProjLockHtml(proj)}</span>`:(f.projectId && flTrashEntryFor('project', f.projectId) ? `<span style="color:var(--text-muted);font-size:11px">${esc(flMissingRefText('project', f.projectId))}</span>` : '—')}</td>
      <td style="font-weight:600;color:var(--text)">${comp?esc(String(comp.amount))+' '+esc(comp.unit||'wt%'):'—'}</td>
      <td translate="no">${(() => { const v = _ingCostShare(f, id); return v == null ? '<span style="color:var(--text-muted)">—</span>' : (v < 0.1 ? '&lt;0.1' : v.toFixed(v < 10 ? 1 : 0)) + '%'; })()}</td>
      <td>${esc(comp?.role||'—')}</td>
      <td>${batches||'—'}</td>
    </tr>`;
  }).join('') : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.5dd9910e76", { defaultValue: "<tr><td colspan=\"8\" style=\"padding:24px;text-align:center;color:var(--dk-faint, #94a3b8);font-style:italic\">Not used in any formula yet.</td></tr>" }) : (`<tr><td colspan="8" style="padding:24px;text-align:center;color:var(--dk-faint, #94a3b8);font-style:italic">Not used in any formula yet.</td></tr>`));

  // Preview box — image only in read mode; the image-source buttons appear in
  // edit mode (injected into the editor). See _ingPreviewBoxHtml.
  const structInline = _ingPreviewBoxHtml(ing, false);

  // Class drives which fields are relevant (mirrors the editor). The class +
  // its detail box render at the TOP; SMILES/InChIKey vs Taxon dim when the
  // class doesn't use them.
  const _ingCls = ing.ingredientClass || '';
  const _clsRel = (typeof _ING_CLASS_RELEVANT_ROWS !== 'undefined')
    ? (_ING_CLASS_RELEVANT_ROWS[_ingCls] || _ING_CLASS_RELEVANT_ROWS[''])
    : null;
  const _clsHas = (k) => _clsRel ? _clsRel.has(k) : true;
  const _smilesDim = _clsHas('smiles') ? '' : ' ing-dim';
  const _taxonDim  = _clsHas('taxon')  ? '' : ' ing-dim';
  // Packaging (6 Dec): an empty chemistry field (CAS, MW, density, purity, Tg) is left off a jar's page.
  const _pkHide = (v) => (_ingCls === 'packaging' && (v == null || v === '' || v === 0)) ? ' hidden' : '';
  const _CLASS_LABELS = { '': 'Small molecule (default)', 'small-molecule': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.64852a3b8f", { defaultValue: "Small molecule" }) : ('Small molecule')), surfactant: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.55386badd3", { defaultValue: "Surfactant" }) : ('Surfactant')), polymer: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.6b335673ea", { defaultValue: "Polymer" }) : ('Polymer')), extract: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.33e1209531", { defaultValue: "Botanical / Extract" }) : ('Botanical / Extract')), fragrance: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.141bc6d22f", { defaultValue: "Fragrance" }) : ('Fragrance')), pigment: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.332f7b0ec9", { defaultValue: "Pigment" }) : ('Pigment')), sequence: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.c5f463485d", { defaultValue: "Peptide / Oligo" }) : ('Peptide / Oligo')), mixture: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.9269e374ab", { defaultValue: "Mixture" }) : ('Mixture')), packaging: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.object.97e204b625", { defaultValue: "Packaging" }) : ('Packaging')) };
  // Detail boxes are scoped to the CURRENT class (the class is the source of
  // truth for what shows). A set class renders only its own box; an unset
  // (legacy) class falls back to showing whatever detail data is present.
  const _clsBoxFor = {
    extract:    ing.extractDetails ? _ingExtractDetailHtml(ing.extractDetails) : '',
    sequence:   [
      ing.sequence ? `<div class="detail-field" style="background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:8px;padding:12px 14px;margin-bottom:10px"><div class="label">${esc(ing.sequence.type === 'oligo' ? 'Oligo sequence' : 'Peptide sequence')}</div><div class="value" style="margin-top:6px"><code style="font-family:ui-monospace,monospace;font-size:13px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:4px 8px;display:inline-block;word-break:break-all">${esc(ing.sequence.raw)}</code></div></div>` : '',
      (ing.sequenceDetails || ing.sequence) ? _ingSequenceDetailHtml(ing.sequenceDetails, ing.sequence) : '',
    ].filter(Boolean).join(''),
    polymer:    ing.polymerDetails    ? _ingPolymerDetailHtml(ing.polymerDetails, ing.smiles) : '',
    surfactant: ing.surfactantDetails ? _ingSurfactantDetailHtml(ing.surfactantDetails) : '',
    pigment:    ing.pigmentDetails    ? _ingPigmentDetailHtml(ing.pigmentDetails)       : '',
    fragrance:  ing.fragranceDetails  ? _ingFragranceDetailHtml(ing.fragranceDetails, ing)   : '',
    mixture:    ing.mixtureComponents ? _ingMixtureDetailHtml(ing.mixtureComponents)    : '',
    packaging:  ing.packagingDetails  ? _ingPackagingDetailHtml(ing.packagingDetails)   : '',
  };
  const _classDetailBoxes = _ingCls
    ? (_clsBoxFor[_ingCls] || '')
    : Object.values(_clsBoxFor).filter(Boolean).join('');
  const _classBoxHtml = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.06fff81f7b", { defaultValue: "<div class=\"card\"><div class=\"card-body\"> <h3 class=\"ing-section-h\">Class &amp; details</h3> {{p0}} {{p1}} {{p2}} {{p3}} </div></div>", p0: _classDetailBoxes ? '' : `
        <!-- The chip only appears when there is NO detail panel. When there is
             one, its heading already names the class ("Botanical details"), and
             in edit mode that heading IS the class picker — so showing a chip
             too would state the class twice in read mode and make the row
             appear and vanish between modes. -->
        <div style="margin-bottom:0">
          <span style="display:inline-block;padding:3px 11px;border-radius:9999px;background:var(--dk-indigo-bg, #eef2ff);color:var(--dk-indigo-fg, #4338ca);font-size:12px;font-weight:600;border:1px solid var(--dk-indigo-line, #c7d2fe)">${esc(!_ingCls && ing.fdc ? 'Food (USDA)' : !_ingCls && _ingClassGuess(ing) ? 'Not set, looks like ' + (_CLASS_LABELS[_ingClassGuess(ing)] || '').toLowerCase() : _CLASS_LABELS[_ingCls] || _ingCls)}</span>
        </div>`, p1: _classDetailBoxes || '', p2: _ingPackagingHintHtml(ing, _ingCls), p3: (() => { const rx = typeof flRxChipsHtml === 'function' ? flRxChipsHtml(ing) : ''; return rx ? `<div class="fl-rx-detail"><div class="label">Reactive groups</div><div class="fl-rx-chips">${rx}</div></div>` : ''; })() }) : (`
      <div class="card"><div class="card-body">
        <h3 class="ing-section-h">Class &amp; details</h3>
        ${_classDetailBoxes ? '' : `
        <!-- The chip only appears when there is NO detail panel. When there is
             one, its heading already names the class ("Botanical details"), and
             in edit mode that heading IS the class picker — so showing a chip
             too would state the class twice in read mode and make the row
             appear and vanish between modes. -->
        <div style="margin-bottom:0">
          <span style="display:inline-block;padding:3px 11px;border-radius:9999px;background:var(--dk-indigo-bg, #eef2ff);color:var(--dk-indigo-fg, #4338ca);font-size:12px;font-weight:600;border:1px solid var(--dk-indigo-line, #c7d2fe)">${esc(!_ingCls && ing.fdc ? 'Food (USDA)' : !_ingCls && _ingClassGuess(ing) ? 'Not set, looks like ' + (_CLASS_LABELS[_ingClassGuess(ing)] || '').toLowerCase() : _CLASS_LABELS[_ingCls] || _ingCls)}</span>
        </div>`}
        ${_classDetailBoxes || ''}
        ${_ingPackagingHintHtml(ing, _ingCls)}
        ${(() => { const rx = typeof flRxChipsHtml === 'function' ? flRxChipsHtml(ing) : ''; return rx ? `<div class="fl-rx-detail"><div class="label">Reactive groups</div><div class="fl-rx-chips">${rx}</div></div>` : ''; })()}
      </div></div>`));

  document.getElementById('content').innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.7dc951d57e", { defaultValue: "<div id=\"ing-detail-head\"> <div style=\"display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap\"> <div class=\"breadcrumb\"> <a onclick=\"navigate('ingredients')\">Ingredients</a> <span class=\"sep\">›</span> <span>{{p0}}</span> </div> <!-- The slot keeps its height whether or not it holds a button. In edit mode the Edit control is gone, and without a reserved height the row collapses by ~2px — which walks the tab strip and every card below it up the page, so the whole view appears to nudge on entering edit. --> <div id=\"ing-tab-edit-ctrl\">{{p1}}</div> </div> {{p2}} <!-- Tab order (also the tabs array in switchIngTab — keep in sync): what it is → compliance cluster (Safety · Regulatory · Documents) → supply cluster (Inventory · Cost) → where it's used. --> <div class=\"tabs\" id=\"ing-tabs\"> <div class=\"tab active\" onclick=\"ingTabClick('identification')\">Identification</div> <div class=\"tab\" onclick=\"ingTabClick('safety')\">Safety{{p3}}</div> <div class=\"tab\" onclick=\"ingTabClick('regulatory')\">Regulatory{{p4}}</div> <div class=\"tab\" onclick=\"ingTabClick('documents')\">Documents{{p5}}</div> <div class=\"tab\" onclick=\"ingTabClick('inventory')\">Inventory</div> <div class=\"tab fl-cost\" onclick=\"ingTabClick('cost')\">Cost</div> <div class=\"tab\" onclick=\"ingTabClick('usage')\">Usage &amp; History</div> </div> </div> <!-- Identification Tab (was Overview) --> <div id=\"tab-ing-identification\"> <div style=\"display:flex;flex-direction:column;gap:16px;margin-bottom:16px\"> <!-- CLASS & DETAILS BOX (top) --> {{p6}} <!-- IDENTIFICATION BOX --> <div class=\"card\"><div class=\"card-body\"> <h3 class=\"ing-section-h\">Identification</h3> <div style=\"display:flex;gap:24px;align-items:flex-start\"> <div class=\"detail-grid ing-ident-grid\" style=\"flex:1\"> <div class=\"detail-field ing-name-field ing-span2\"><div class=\"label\">Name</div><div class=\"value\" style=\"font-size:17px;font-weight:700\">{{p7}}</div></div> <div class=\"detail-field\"><div class=\"label\">ID</div><div class=\"value\">{{p8}}</div></div> <div class=\"detail-field ing-span2\"> <div class=\"label\">Chemical Name</div> <div class=\"value\" style=\"font-size:14.5px;font-weight:600\"> {{p9}} {{p10}} </div> </div> {{p11}} <div class=\"detail-field\"{{p12}}><div class=\"label\">CAS Number</div><div class=\"value\" style=\"font-family:monospace\">{{p13}}</div></div> <div class=\"detail-field\"><div class=\"label\">Supplier</div><div class=\"value\">{{p14}}</div></div> <div class=\"detail-field\"><div class=\"label\">Catalog #</div><div class=\"value\" style=\"font-family:monospace\">{{p15}}</div></div> {{p16}} {{p17}} <div class=\"detail-field{{p18}}\" style=\"grid-column:1 / -1\"> <div class=\"label\">SMILES</div> <div class=\"value\"> {{p19}} </div> </div> {{p20}} </div> {{p21}} </div> </div></div> <!-- FUNCTION / ROLE BOX — promoted: primary practical descriptor + the default grouping key --> <div class=\"card\"><div class=\"card-body\"> <h3 class=\"ing-section-h\">Function / Role</h3> <div class=\"detail-field\"><div class=\"value\"> {{p22}} </div></div> </div></div> <!-- PROPERTIES BOX --> <div class=\"card\"><div class=\"card-body\"> <h3 class=\"ing-section-h\">Properties</h3> <div class=\"detail-grid ing-props-grid\"> <div class=\"detail-field\"><div class=\"label\">Grade</div><div class=\"value\">{{p23}}</div></div> <div class=\"detail-field\"{{p24}}><div class=\"label\">Purity (% active)</div><div class=\"value\">{{p25}}</div></div> <div class=\"detail-field\"><div class=\"label\">Physical State</div><div class=\"value\">{{p26}}</div></div> <div class=\"detail-field\"{{p27}}><div class=\"label\">MW (g/mol)</div><div class=\"value\">{{p28}}</div></div> <div class=\"detail-field\"{{p29}}><div class=\"label\">Density</div><div class=\"value\">{{p30}}</div></div> {{p31}} {{p32}} {{p33}} {{p34}} <div class=\"detail-field\"{{p35}}><div class=\"label\">Tg (glass transition)</div><div class=\"value\">{{p36}}</div></div> </div> <!-- RDKit-computed descriptors (formula / logP / TPSA / H-bonding / …), filled async below. Hidden until there's a parseable SMILES; MW is skipped here since the entered MW row above already shows it. --> {{p37}} </div></div> <!-- STORAGE & NOTES BOX --> <div class=\"card\"><div class=\"card-body\"> <h3 class=\"ing-section-h\">Storage &amp; Notes</h3> <div class=\"detail-grid\" style=\"grid-template-columns:repeat(1,1fr);gap:14px 20px\"> <div class=\"detail-field\"><div class=\"label\">Storage Condition</div><div class=\"value\">{{p38}}</div></div> <div class=\"detail-field\"><div class=\"label\">Notes</div><div class=\"value\" style=\"white-space:pre-wrap;font-size:13px;min-height:48px\">{{p39}}</div></div> </div> </div></div> <!-- ALLERGENS & DIETARY --> {{p40}} {{p41}} </div> </div> <!-- /tab-ing-identification --> <!-- Safety Tab --> <div id=\"tab-ing-safety\" style=\"display:none\"> <div class=\"card\"><div class=\"card-body\">{{p42}}</div></div> </div> <!-- Inventory Tab — current stock state + lots + the movement ledger. --> <div id=\"tab-ing-inventory\" style=\"display:none\"> {{p43}} <!-- Card order (2026-09-08): Lots (transactions, primary \"Receive lot\") → Stock (rollup + reorder, secondary \"Adjust stock\") → Approved sources (config) → Movements (ledger). Lot-first nudges users toward lot tracking; the Lots header already carries the on-hand summary. --> </div> <!-- Documents Tab — PDS/CoA docs, plus general attachments + the notebook. --> <div id=\"tab-ing-documents\" style=\"display:none\"> {{p44}} <div class=\"card\"><div class=\"card-body\"> <h3 class=\"ing-section-h\" style=\"margin-bottom:10px\">Documents</h3> <div id=\"detail-documents-pane\">{{p45}}</div> </div></div> {{p46}} {{p47}} {{p48}} </div> <!-- Regulatory Tab --> <div id=\"tab-ing-regulatory\" style=\"display:none\"> {{p49}} </div> <!-- Cost Tab --> <div id=\"tab-ing-cost\" style=\"display:none\"> {{p50}} </div> <!-- Usage & History Tab — where-used stats, the Used-In table, and the audit log. --> <div id=\"tab-ing-usage\" style=\"display:none\"> <div class=\"stat-grid\" style=\"margin-bottom:16px\"> <div class=\"stat-card blue\"><div class=\"label\">Formulas</div><div class=\"value\">{{p51}}</div></div> <div class=\"stat-card\"><div class=\"label\">Batches of those formulas</div><div class=\"value\">{{p52}}</div></div> {{p53}} </div> <div class=\"card\" style=\"margin-bottom:16px\"> <div class=\"card-header\"> <h2>Used In ({{p54}} formula{{p55}})</h2> <div style=\"display:flex;gap:8px;flex-wrap:wrap\"> {{p56}} {{p57}} </div> </div> <div class=\"table-wrap\"> <table id=\"ing-usedin-table\"> <thead><tr> {{p58}} </tr></thead> <tbody>{{p59}}</tbody> </table> </div> </div> <div id=\"ing-history\" style=\"margin-top:16px\">{{p60}}</div> </div>", p0: esc(ing.name), p1: _ingActiveTabEditControlHtml(ing), p2: typeof flTalkBarHtml === 'function' ? flTalkBarHtml('ingredient', ing) : '', p3: typeof _tabExpiryBadge === 'function' ? _tabExpiryBadge(typeof ingDocuments === 'function' ? ingDocuments(ing, 'SDS') : []) : '', p4: typeof _regTabBadge === 'function' ? _regTabBadge(ing) : '', p5: typeof _tabExpiryBadge === 'function' ? _tabExpiryBadge((ing.documents || []).filter(d => d.docType !== 'SDS')) : '', p6: _classBoxHtml, p7: esc(ing.name), p8: uidBadge(ing.uid), p9: esc(ing.chemicalName || ing.name || '—'), p10: ing.chemicalName && ing.chemicalName !== ing.name ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.685570c26a", { defaultValue: "<span style=\"font-size:11px;color:var(--text-muted);font-style:italic;margin-left:8px;font-weight:400\">(same as Name)</span>" }) : ('<span style="font-size:11px;color:var(--text-muted);font-style:italic;margin-left:8px;font-weight:400">(same as Name)</span>')), p11: ing.inci ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.c713ab33ef", { defaultValue: "<div class=\"detail-field ing-span2\"><div class=\"label\">INCI Name</div><div class=\"value\" translate=\"no\">{{p0}}</div></div>", p0: esc(ing.inci) }) : (`<div class="detail-field ing-span2"><div class="label">INCI Name</div><div class="value" translate="no">${esc(ing.inci)}</div></div>`)) : '', p12: _pkHide(ing.cas), p13: orDash(ing.cas), p14: (typeof ingSupplierSummaryHtml === 'function' && ingSupplierSummaryHtml(ing)) || orDash(ing.supplier), p15: orDash(ing.catalog), p16: ing.inchiKey
              ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.5d87eadb0d", { defaultValue: "<div class=\"detail-field{{p0}}\"> <div class=\"label\">InChIKey <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px\">(identity hash)</span></div> <div class=\"value\" style=\"display:flex;align-items:center;gap:8px\"> <code style=\"font-size:12px;font-family:monospace;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:4px 8px;flex:1;line-height:1.6;word-break:break-all\">{{p1}}</code> <button class=\"btn btn-secondary btn-sm\" style=\"flex-shrink:0\" data-copy=\"{{p2}}\" onclick=\"_ingCopyData(this)\" title=\"Copy InChIKey to clipboard\">{{p3}} Copy</button> </div> </div>", p0: _smilesDim, p1: esc(ing.inchiKey), p2: esc(ing.inchiKey), p3: ICON.dup }) : (`<div class="detail-field${_smilesDim}">
                  <div class="label">InChIKey <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px">(identity hash)</span></div>
                  <div class="value" style="display:flex;align-items:center;gap:8px">
                    <code style="font-size:12px;font-family:monospace;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:4px 8px;flex:1;line-height:1.6;word-break:break-all">${esc(ing.inchiKey)}</code>
                    <button class="btn btn-secondary btn-sm" style="flex-shrink:0" data-copy="${esc(ing.inchiKey)}" onclick="_ingCopyData(this)" title="Copy InChIKey to clipboard">${ICON.dup} Copy</button>
                  </div>
                </div>`))
              : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.8feac495ce", { defaultValue: "<div class=\"detail-field{{p0}}\"><div class=\"label\">InChIKey</div><div class=\"value\"><span style=\"color:var(--text-muted);font-style:italic;font-size:12.5px\">Not yet computed</span></div></div>", p0: _smilesDim }) : (`<div class="detail-field${_smilesDim}"><div class="label">InChIKey</div><div class="value"><span style="color:var(--text-muted);font-style:italic;font-size:12.5px">Not yet computed</span></div></div>`)), p17: ing.taxon ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.9545e426eb", { defaultValue: "<div class=\"detail-field{{p0}}\" style=\"grid-column:1 / -1\"> <div class=\"label\">NCBI Taxon</div> <div class=\"value\" style=\"display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap\"> {{p1}} <div style=\"display:flex;flex-direction:column;gap:4px;flex:1;min-width:120px\"> {{p2}} {{p3}} </div> </div> </div>", p0: _taxonDim, p1: ing.taxon.imageUrl ? `<img src="${esc(ing.taxon.imageUrl)}" alt="Botanical photo" style="width:80px;height:80px;object-fit:cover;border-radius:6px;border:1px solid var(--dk-green-line, #bbf7d0)" onerror="this.style.display='none'" />` : '', p2: ing.taxon.scientificName ? `<em style="font-style:italic">${esc(ing.taxon.scientificName)}</em>` : '', p3: ing.taxon.ncbiId ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.103e9abd4f", { defaultValue: "<a href=\"https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id={{p0}}\" target=\"_blank\" rel=\"noopener\" style=\"color:var(--primary);font-size:11.5px;font-family:monospace\">NCBI #{{p1}} <span class=\"fl-ar fl-ar-ne\"></span></a>", p0: ing.taxon.ncbiId, p1: ing.taxon.ncbiId }) : (`<a href="https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=${ing.taxon.ncbiId}" target="_blank" rel="noopener" style="color:var(--primary);font-size:11.5px;font-family:monospace">NCBI #${ing.taxon.ncbiId} <span class="fl-ar fl-ar-ne"></span></a>`)) : '' }) : (`
            <div class="detail-field${_taxonDim}" style="grid-column:1 / -1">
              <div class="label">NCBI Taxon</div>
              <div class="value" style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap">
                ${ing.taxon.imageUrl ? `<img src="${esc(ing.taxon.imageUrl)}" alt="Botanical photo" style="width:80px;height:80px;object-fit:cover;border-radius:6px;border:1px solid var(--dk-green-line, #bbf7d0)" onerror="this.style.display='none'" />` : ''}
                <div style="display:flex;flex-direction:column;gap:4px;flex:1;min-width:120px">
                  ${ing.taxon.scientificName ? `<em style="font-style:italic">${esc(ing.taxon.scientificName)}</em>` : ''}
                  ${ing.taxon.ncbiId ? `<a href="https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=${ing.taxon.ncbiId}" target="_blank" rel="noopener" style="color:var(--primary);font-size:11.5px;font-family:monospace">NCBI #${ing.taxon.ncbiId} <span class="fl-ar fl-ar-ne"></span></a>` : ''}
                </div>
              </div>
            </div>`)) : '', p18: _smilesDim, p19: ing.smiles
                  ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.9757f7b0c4", { defaultValue: "<div class=\"ing-smiles-row\"> <code>{{p0}}</code> <button class=\"btn btn-secondary btn-sm\" data-copy=\"{{p1}}\" onclick=\"_ingCopyData(this)\" title=\"Copy SMILES to clipboard\">{{p2}} Copy</button> </div>", p0: esc(ing.smiles), p1: esc(ing.smiles), p2: ICON.dup }) : (`<div class="ing-smiles-row">
                       <code>${esc(ing.smiles)}</code>
                       <button class="btn btn-secondary btn-sm" data-copy="${esc(ing.smiles)}" onclick="_ingCopyData(this)" title="Copy SMILES to clipboard">${ICON.dup} Copy</button>
                     </div>`))
                  : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.4d9d5fa93e", { defaultValue: "<span style=\"color:var(--text-muted);font-style:italic\">Not set</span>" }) : (`<span style="color:var(--text-muted);font-style:italic">Not set</span>`)), p20: Array.isArray(ing.aliases) && ing.aliases.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.9fd498136f", { defaultValue: "<div class=\"detail-field\" style=\"grid-column:1 / -1\"> <div class=\"label\">Aliases</div> <div class=\"value\" style=\"display:flex;flex-wrap:wrap;gap:4px\"> {{p0}} </div> </div>", p0: ing.aliases.map(a => `<span style="display:inline-block;padding:2px 8px;border-radius:9999px;background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569);font-size:11.5px;border:1px solid var(--dk-line, #cbd5e1)">${esc(a)}</span>`).join('') }) : (`
            <div class="detail-field" style="grid-column:1 / -1">
              <div class="label">Aliases</div>
              <div class="value" style="display:flex;flex-wrap:wrap;gap:4px">
                ${ing.aliases.map(a => `<span style="display:inline-block;padding:2px 8px;border-radius:9999px;background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569);font-size:11.5px;border:1px solid var(--dk-line, #cbd5e1)">${esc(a)}</span>`).join('')}
              </div>
            </div>`)) : '', p21: structInline, p22: ing.function
            ? `<div style="display:flex;flex-wrap:wrap;gap:4px">${ing.function.split('|').map(s => s.trim()).filter(Boolean).map(fn => `<span class="badge badge-purple fl-val">${esc(fn)}</span>`).join('')}</div>`
            : '—', p23: ing.grade?`<span class="badge badge-blue fl-val">${esc(ing.grade)}</span>`:'—', p24: _pkHide(ing.purity), p25: (ing.purity!=null&&isFinite(parseFloat(ing.purity)))?`<strong>${esc(String(+parseFloat(ing.purity)))}</strong>%`:'—', p26: ing.state?`<span class="badge badge-blue">${esc(ing.state)}</span>`:'—', p27: _pkHide(ing.mw), p28: ing.mw?(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.915d38f6f4", { defaultValue: "<strong>{{p0}}</strong> g/mol", p0: esc(String(ing.mw)) }) : (`<strong>${esc(String(ing.mw))}</strong> g/mol`)):'—', p29: _pkHide(ing.density), p30: ing.density?`<strong>${esc(String(ing.density))}</strong> ${esc(ing.densityUnit||'g/mL')}`:'—', p31: (() => { const sv = typeof flIngSolids === 'function' ? flIngSolids(ing).value : null; return sv != null ? `<div class="detail-field"><div class="label">Solids</div><div class="value"><strong>${esc(String(sv))}</strong> %</div></div>` : ''; })(), p32: ing.stockUnit ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.d6004bbc93", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Stock unit</div><div class=\"value\" translate=\"no\">{{p0}}</div></div>", p0: esc(ing.stockUnit) }) : (`<div class="detail-field"><div class="label">Stock unit</div><div class="value" translate="no">${esc(ing.stockUnit)}</div></div>`)) : '', p33: ing.unitMass && flPieceMassKg(ing.unitMass) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.6828d4df47", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Weight per {{p0}}</div><div class=\"value\"><strong>{{p1}}</strong> {{p2}}</div></div>", p0: esc(typeof flPieceNoun === 'function' ? flPieceNoun(ing.stockUnit) : 'piece'), p1: esc(String(ing.unitMass.value)), p2: esc(ing.unitMass.unit) }) : (`<div class="detail-field"><div class="label">Weight per ${esc(typeof flPieceNoun === 'function' ? flPieceNoun(ing.stockUnit) : 'piece')}</div><div class="value"><strong>${esc(String(ing.unitMass.value))}</strong> ${esc(ing.unitMass.unit)}</div></div>`)) : '', p34: ing.notMixedIn ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.0138f4844c", { defaultValue: "<div class=\"detail-field\"><div class=\"label\">Not mixed in</div><div class=\"value\">Yes: left out of a recipe's total, counted per piece</div></div>" }) : (`<div class="detail-field"><div class="label">Not mixed in</div><div class="value">Yes: left out of a recipe's total, counted per piece</div></div>`)) : '', p35: _pkHide(typeof _ingTg==='function'?_ingTg(ing):ing.tg), p36: (typeof _ingTg==='function'&&_ingTg(ing)!=null)?`<strong>${_ingTg(ing)}</strong> °C`:'—', p37: ing.smiles ? `<div id="ing-cprops-${ing.id}" style="display:none;margin-top:12px;border-top:1px solid var(--border);padding-top:12px"></div>` : '', p38: orDash(ing.storage), p39: orDash(ing.notes), p40: (ing.allergens?.length || ing.dietaryFlags?.length) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.ccb668d4a9", { defaultValue: "<div class=\"card\"><div class=\"card-body\"> <h3 class=\"ing-section-h\">Allergens &amp; Dietary</h3> <div class=\"detail-grid\" style=\"grid-template-columns:1fr 1fr;gap:14px\"> <div> <div style=\"font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px\">Allergens</div> {{p0}} </div> <div> <div style=\"font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px\">Dietary</div> {{p1}} </div> </div> </div></div>", p0: ing.allergens?.length
              ? `<div style="display:flex;flex-wrap:wrap;gap:5px">${ing.allergens.map(a => {
                  const cat = (typeof PROP_ALLERGEN_CATALOG !== 'undefined' ? PROP_ALLERGEN_CATALOG : []).find(c => c.value === a);
                  return `<span style="padding:2px 8px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);color:var(--dk-red-fg, #b91c1c);border-radius:9999px;font-size:11.5px;font-weight:500"><span class="fl-warn" aria-hidden="true"></span> ${esc(cat?.label || a)}</span>`;
                }).join('')}</div>`
              : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.a6d3ee052a", { defaultValue: "<div style=\"color:var(--text-muted);font-style:italic;font-size:13px\">None declared.</div>" }) : ('<div style="color:var(--text-muted);font-style:italic;font-size:13px">None declared.</div>')), p1: ing.dietaryFlags?.length
              ? `<div style="display:flex;flex-wrap:wrap;gap:5px">${ing.dietaryFlags.map(d => {
                  const cat = (typeof PROP_DIETARY_CATALOG !== 'undefined' ? PROP_DIETARY_CATALOG : []).find(c => c.value === d);
                  return `<span style="padding:2px 8px;background:var(--dk-green-bg2, #dcfce7);border:1px solid var(--dk-green-line, #bbf7d0);color:var(--dk-green-fg, #15803d);border-radius:9999px;font-size:11.5px;font-weight:500">✓ ${esc(cat?.label || d)}</span>`;
                }).join('')}</div>`
              : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.a6d3ee052a", { defaultValue: "<div style=\"color:var(--text-muted);font-style:italic;font-size:13px\">None declared.</div>" }) : ('<div style="color:var(--text-muted);font-style:italic;font-size:13px">None declared.</div>')) }) : (`<div class="card"><div class="card-body">
        <h3 class="ing-section-h">Allergens &amp; Dietary</h3>
        <div class="detail-grid" style="grid-template-columns:1fr 1fr;gap:14px">
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px">Allergens</div>
            ${ing.allergens?.length
              ? `<div style="display:flex;flex-wrap:wrap;gap:5px">${ing.allergens.map(a => {
                  const cat = (typeof PROP_ALLERGEN_CATALOG !== 'undefined' ? PROP_ALLERGEN_CATALOG : []).find(c => c.value === a);
                  return `<span style="padding:2px 8px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);color:var(--dk-red-fg, #b91c1c);border-radius:9999px;font-size:11.5px;font-weight:500"><span class="fl-warn" aria-hidden="true"></span> ${esc(cat?.label || a)}</span>`;
                }).join('')}</div>`
              : '<div style="color:var(--text-muted);font-style:italic;font-size:13px">None declared.</div>'}
          </div>
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px">Dietary</div>
            ${ing.dietaryFlags?.length
              ? `<div style="display:flex;flex-wrap:wrap;gap:5px">${ing.dietaryFlags.map(d => {
                  const cat = (typeof PROP_DIETARY_CATALOG !== 'undefined' ? PROP_DIETARY_CATALOG : []).find(c => c.value === d);
                  return `<span style="padding:2px 8px;background:var(--dk-green-bg2, #dcfce7);border:1px solid var(--dk-green-line, #bbf7d0);color:var(--dk-green-fg, #15803d);border-radius:9999px;font-size:11.5px;font-weight:500">✓ ${esc(cat?.label || d)}</span>`;
                }).join('')}</div>`
              : '<div style="color:var(--text-muted);font-style:italic;font-size:13px">None declared.</div>'}
          </div>
        </div>
      </div></div>`)) : '', p41: _ingCustomFieldsHtml(ing), p42: _ingSafetySectionHtml(ing, !!_ingTabEditing.safety), p43: (typeof _inventoryFeatureOn === 'function' && !_inventoryFeatureOn())
        ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.42f08e9f49", { defaultValue: "<div class=\"card\" style=\"margin-bottom:16px\"><div class=\"card-body\"> <h3 class=\"ing-section-h\">Sourcing</h3> <div class=\"detail-grid\" style=\"grid-template-columns:1fr 1fr;gap:12px 20px\"> <div class=\"detail-field\"><div class=\"label\">Supplier</div><div class=\"value\">{{p0}}</div></div> <div class=\"detail-field\"><div class=\"label\">Catalog #</div><div class=\"value\" style=\"font-family:monospace\">{{p1}}</div></div> </div> </div></div>", p0: orDash(ing.supplier), p1: orDash(ing.catalog) }) : (`<div class="card" style="margin-bottom:16px"><div class="card-body">
            <h3 class="ing-section-h">Sourcing</h3>
            <div class="detail-grid" style="grid-template-columns:1fr 1fr;gap:12px 20px">
              <div class="detail-field"><div class="label">Supplier</div><div class="value">${orDash(ing.supplier)}</div></div>
              <div class="detail-field"><div class="label">Catalog #</div><div class="value" style="font-family:monospace">${orDash(ing.catalog)}</div></div>
            </div>
          </div></div>`)) + (typeof _inventoryProLockHtml === 'function' ? _inventoryProLockHtml() : '')
        : `${_ingTabEditing.inventory ? _ingInventoryLiveNoteHtml() : ''}
           ${typeof inventoryLotsCardHtml === 'function' ? inventoryLotsCardHtml(ing, !!_ingTabEditing.inventory) : ''}
           ${typeof inventoryStockCardHtml === 'function' ? inventoryStockCardHtml(ing, !!_ingTabEditing.inventory) : ''}
           ${typeof inventorySourcesCardHtml === 'function' ? inventorySourcesCardHtml(ing, !!_ingTabEditing.inventory) : ''}
           ${typeof inventoryMovementsCardHtml === 'function' ? inventoryMovementsCardHtml(ing) : ''}`, p44: _ingTabEditing.documents ? _ingDocumentsLiveNoteHtml() : '', p45: typeof _ingModalDocumentsHtml === 'function' ? _ingModalDocumentsHtml(ing, !!_ingTabEditing.documents) : '', p46: typeof attachSectionHtml === 'function' ? attachSectionHtml('ingredient', ing.id, { readonly: !_ingTabEditing.documents }) : '', p47: '', p48: typeof renderNotebookHtml === 'function' ? renderNotebookHtml('ingredient', ing.id) : '', p49: typeof _ingRegulatoryHtml === 'function' ? _ingRegulatoryHtml(ing, !!_ingTabEditing.regulatory) : '', p50: _ingCostPanelHtml(ing), p51: usedIn.length, p52: usedIn.reduce((n,f)=>n+db.batches.filter(b=>b.formulationId===f.id).length,0), p53: _ingUsageStatCardsHtml(ing), p54: usedIn.length, p55: usedIn.length!==1?'s':'', p56: usedIn.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.b36cb910a2", { defaultValue: "<button class=\"btn btn-secondary btn-sm\" onclick=\"openIngReplaceInFormulasModal('{{p0}}')\">Replace in formulas…</button>", p0: ing.id }) : (`<button class="btn btn-secondary btn-sm" onclick="openIngReplaceInFormulasModal('${ing.id}')">Replace in formulas…</button>`)) : '', p57: typeof openInListBtnHtml === 'function' ? openInListBtnHtml('formulas', usedIn) : '', p58: typeof thSort === 'function'
                ? thSort('ingUsedIn','uid','ID') + thSort('ingUsedIn','name','Formula') + thSort('ingUsedIn','status','Status') + thSort('ingUsedIn','project','Project') + thSort('ingUsedIn','amount','Amount') + thSort('ingUsedIn','share','Share of cost') + thSort('ingUsedIn','role','Role') + thSort('ingUsedIn','batches','Batches')
                : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.0225a23d1c", { defaultValue: "<th>ID</th><th>Formula</th><th>Status</th><th>Project</th><th>Amount</th><th>Share of cost</th><th>Role</th><th>Batches</th>" }) : ('<th>ID</th><th>Formula</th><th>Status</th><th>Project</th><th>Amount</th><th>Share of cost</th><th>Role</th><th>Batches</th>')), p59: formulaRows, p60: typeof renderEntityHistoryHtml === 'function' ? renderEntityHistoryHtml('ingredient', ing.id, { hostId: 'ing-history', label: ing.name || ing.uid, related: [{ entityType: 'lot', ids: _ingLotIdsForHistory(ing.id) }] }) : '' }) : (`
    <div id="ing-detail-head">
    <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
      <div class="breadcrumb">
        <a onclick="navigate('ingredients')">Ingredients</a>
        <span class="sep">›</span>
        <span>${esc(ing.name)}</span>
      </div>
      <!-- The slot keeps its height whether or not it holds a button. In edit
           mode the Edit control is gone, and without a reserved height the row
           collapses by ~2px — which walks the tab strip and every card below it
           up the page, so the whole view appears to nudge on entering edit. -->
      <div id="ing-tab-edit-ctrl">${_ingActiveTabEditControlHtml(ing)}</div>
    </div>

    ${typeof flTalkBarHtml === 'function' ? flTalkBarHtml('ingredient', ing) : ''}
    <!-- Tab order (also the tabs array in switchIngTab — keep in sync): what it
         is → compliance cluster (Safety · Regulatory · Documents) → supply cluster
         (Inventory · Cost) → where it's used. -->
    <div class="tabs" id="ing-tabs">
      <div class="tab active" onclick="ingTabClick('identification')">Identification</div>
      <div class="tab" onclick="ingTabClick('safety')">Safety${typeof _tabExpiryBadge === 'function' ? _tabExpiryBadge(typeof ingDocuments === 'function' ? ingDocuments(ing, 'SDS') : []) : ''}</div>
      <div class="tab" onclick="ingTabClick('regulatory')">Regulatory${typeof _regTabBadge === 'function' ? _regTabBadge(ing) : ''}</div>
      <div class="tab" onclick="ingTabClick('documents')">Documents${typeof _tabExpiryBadge === 'function' ? _tabExpiryBadge((ing.documents || []).filter(d => d.docType !== 'SDS')) : ''}</div>
      <div class="tab" onclick="ingTabClick('inventory')">Inventory</div>
      <div class="tab fl-cost" onclick="ingTabClick('cost')">Cost</div>
      <div class="tab" onclick="ingTabClick('usage')">Usage &amp; History</div>
    </div>
    </div>

    <!-- Identification Tab (was Overview) -->
    <div id="tab-ing-identification">
    <div style="display:flex;flex-direction:column;gap:16px;margin-bottom:16px">

      <!-- CLASS & DETAILS BOX (top) -->
      ${_classBoxHtml}

      <!-- IDENTIFICATION BOX -->
      <div class="card"><div class="card-body">
        <h3 class="ing-section-h">Identification</h3>
        <div style="display:flex;gap:24px;align-items:flex-start">
          <div class="detail-grid ing-ident-grid" style="flex:1">
            <div class="detail-field ing-name-field ing-span2"><div class="label">Name</div><div class="value" style="font-size:17px;font-weight:700">${esc(ing.name)}</div></div>
            <div class="detail-field"><div class="label">ID</div><div class="value">${uidBadge(ing.uid)}</div></div>

            <div class="detail-field ing-span2">
              <div class="label">Chemical Name</div>
              <div class="value" style="font-size:14.5px;font-weight:600">
                ${esc(ing.chemicalName || ing.name || '—')}
                ${ing.chemicalName && ing.chemicalName !== ing.name ? '' : '<span style="font-size:11px;color:var(--text-muted);font-style:italic;margin-left:8px;font-weight:400">(same as Name)</span>'}
              </div>
            </div>
            ${ing.inci ? `<div class="detail-field ing-span2"><div class="label">INCI Name</div><div class="value" translate="no">${esc(ing.inci)}</div></div>` : ''}
            <div class="detail-field"${_pkHide(ing.cas)}><div class="label">CAS Number</div><div class="value" style="font-family:monospace">${orDash(ing.cas)}</div></div>

            <div class="detail-field"><div class="label">Supplier</div><div class="value">${(typeof ingSupplierSummaryHtml === 'function' && ingSupplierSummaryHtml(ing)) || orDash(ing.supplier)}</div></div>
            <div class="detail-field"><div class="label">Catalog #</div><div class="value" style="font-family:monospace">${orDash(ing.catalog)}</div></div>
            ${ing.inchiKey
              ? `<div class="detail-field${_smilesDim}">
                  <div class="label">InChIKey <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px">(identity hash)</span></div>
                  <div class="value" style="display:flex;align-items:center;gap:8px">
                    <code style="font-size:12px;font-family:monospace;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:4px 8px;flex:1;line-height:1.6;word-break:break-all">${esc(ing.inchiKey)}</code>
                    <button class="btn btn-secondary btn-sm" style="flex-shrink:0" data-copy="${esc(ing.inchiKey)}" onclick="_ingCopyData(this)" title="Copy InChIKey to clipboard">${ICON.dup} Copy</button>
                  </div>
                </div>`
              : `<div class="detail-field${_smilesDim}"><div class="label">InChIKey</div><div class="value"><span style="color:var(--text-muted);font-style:italic;font-size:12.5px">Not yet computed</span></div></div>`
            }

            ${ing.taxon ? `
            <div class="detail-field${_taxonDim}" style="grid-column:1 / -1">
              <div class="label">NCBI Taxon</div>
              <div class="value" style="display:flex;gap:8px;align-items:flex-start;flex-wrap:wrap">
                ${ing.taxon.imageUrl ? `<img src="${esc(ing.taxon.imageUrl)}" alt="Botanical photo" style="width:80px;height:80px;object-fit:cover;border-radius:6px;border:1px solid var(--dk-green-line, #bbf7d0)" onerror="this.style.display='none'" />` : ''}
                <div style="display:flex;flex-direction:column;gap:4px;flex:1;min-width:120px">
                  ${ing.taxon.scientificName ? `<em style="font-style:italic">${esc(ing.taxon.scientificName)}</em>` : ''}
                  ${ing.taxon.ncbiId ? `<a href="https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=${ing.taxon.ncbiId}" target="_blank" rel="noopener" style="color:var(--primary);font-size:11.5px;font-family:monospace">NCBI #${ing.taxon.ncbiId} <span class="fl-ar fl-ar-ne"></span></a>` : ''}
                </div>
              </div>
            </div>` : ''}

            <div class="detail-field${_smilesDim}" style="grid-column:1 / -1">
              <div class="label">SMILES</div>
              <div class="value">
                ${ing.smiles
                  ? `<div class="ing-smiles-row">
                       <code>${esc(ing.smiles)}</code>
                       <button class="btn btn-secondary btn-sm" data-copy="${esc(ing.smiles)}" onclick="_ingCopyData(this)" title="Copy SMILES to clipboard">${ICON.dup} Copy</button>
                     </div>`
                  : `<span style="color:var(--text-muted);font-style:italic">Not set</span>`
                }
              </div>
            </div>

            ${Array.isArray(ing.aliases) && ing.aliases.length ? `
            <div class="detail-field" style="grid-column:1 / -1">
              <div class="label">Aliases</div>
              <div class="value" style="display:flex;flex-wrap:wrap;gap:4px">
                ${ing.aliases.map(a => `<span style="display:inline-block;padding:2px 8px;border-radius:9999px;background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569);font-size:11.5px;border:1px solid var(--dk-line, #cbd5e1)">${esc(a)}</span>`).join('')}
              </div>
            </div>` : ''}
          </div>
          ${structInline}
        </div>
      </div></div>

      <!-- FUNCTION / ROLE BOX — promoted: primary practical descriptor + the default grouping key -->
      <div class="card"><div class="card-body">
        <h3 class="ing-section-h">Function / Role</h3>
        <div class="detail-field"><div class="value">
          ${ing.function
            ? `<div style="display:flex;flex-wrap:wrap;gap:4px">${ing.function.split('|').map(s => s.trim()).filter(Boolean).map(fn => `<span class="badge badge-purple fl-val">${esc(fn)}</span>`).join('')}</div>`
            : '—'}
        </div></div>
      </div></div>

      <!-- PROPERTIES BOX -->
      <div class="card"><div class="card-body">
        <h3 class="ing-section-h">Properties</h3>
        <div class="detail-grid ing-props-grid">
          <div class="detail-field"><div class="label">Grade</div><div class="value">${ing.grade?`<span class="badge badge-blue fl-val">${esc(ing.grade)}</span>`:'—'}</div></div>
          <div class="detail-field"${_pkHide(ing.purity)}><div class="label">Purity (% active)</div><div class="value">${(ing.purity!=null&&isFinite(parseFloat(ing.purity)))?`<strong>${esc(String(+parseFloat(ing.purity)))}</strong>%`:'—'}</div></div>
          <div class="detail-field"><div class="label">Physical State</div><div class="value">${ing.state?`<span class="badge badge-blue">${esc(ing.state)}</span>`:'—'}</div></div>
          <div class="detail-field"${_pkHide(ing.mw)}><div class="label">MW (g/mol)</div><div class="value">${ing.mw?`<strong>${esc(String(ing.mw))}</strong> g/mol`:'—'}</div></div>
          <div class="detail-field"${_pkHide(ing.density)}><div class="label">Density</div><div class="value">${ing.density?`<strong>${esc(String(ing.density))}</strong> ${esc(ing.densityUnit||'g/mL')}`:'—'}</div></div>
          ${(() => { const sv = typeof flIngSolids === 'function' ? flIngSolids(ing).value : null; return sv != null ? `<div class="detail-field"><div class="label">Solids</div><div class="value"><strong>${esc(String(sv))}</strong> %</div></div>` : ''; })()}
          ${ing.stockUnit ? `<div class="detail-field"><div class="label">Stock unit</div><div class="value" translate="no">${esc(ing.stockUnit)}</div></div>` : ''}
          ${ing.unitMass && flPieceMassKg(ing.unitMass) ? `<div class="detail-field"><div class="label">Weight per ${esc(typeof flPieceNoun === 'function' ? flPieceNoun(ing.stockUnit) : 'piece')}</div><div class="value"><strong>${esc(String(ing.unitMass.value))}</strong> ${esc(ing.unitMass.unit)}</div></div>` : ''}
          ${ing.notMixedIn ? `<div class="detail-field"><div class="label">Not mixed in</div><div class="value">Yes: left out of a recipe's total, counted per piece</div></div>` : ''}
          <div class="detail-field"${_pkHide(typeof _ingTg==='function'?_ingTg(ing):ing.tg)}><div class="label">Tg (glass transition)</div><div class="value">${(typeof _ingTg==='function'&&_ingTg(ing)!=null)?`<strong>${_ingTg(ing)}</strong> °C`:'—'}</div></div>
        </div>
        <!-- RDKit-computed descriptors (formula / logP / TPSA / H-bonding / …),
             filled async below. Hidden until there's a parseable SMILES; MW is
             skipped here since the entered MW row above already shows it. -->
        ${ing.smiles ? `<div id="ing-cprops-${ing.id}" style="display:none;margin-top:12px;border-top:1px solid var(--border);padding-top:12px"></div>` : ''}
      </div></div>

      <!-- STORAGE & NOTES BOX -->
      <div class="card"><div class="card-body">
        <h3 class="ing-section-h">Storage &amp; Notes</h3>
        <div class="detail-grid" style="grid-template-columns:repeat(1,1fr);gap:14px 20px">
          <div class="detail-field"><div class="label">Storage Condition</div><div class="value">${orDash(ing.storage)}</div></div>
          <div class="detail-field"><div class="label">Notes</div><div class="value" style="white-space:pre-wrap;font-size:13px;min-height:48px">${orDash(ing.notes)}</div></div>
        </div>
      </div></div>

      <!-- ALLERGENS & DIETARY -->
      ${(ing.allergens?.length || ing.dietaryFlags?.length) ? `<div class="card"><div class="card-body">
        <h3 class="ing-section-h">Allergens &amp; Dietary</h3>
        <div class="detail-grid" style="grid-template-columns:1fr 1fr;gap:14px">
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px">Allergens</div>
            ${ing.allergens?.length
              ? `<div style="display:flex;flex-wrap:wrap;gap:5px">${ing.allergens.map(a => {
                  const cat = (typeof PROP_ALLERGEN_CATALOG !== 'undefined' ? PROP_ALLERGEN_CATALOG : []).find(c => c.value === a);
                  return `<span style="padding:2px 8px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);color:var(--dk-red-fg, #b91c1c);border-radius:9999px;font-size:11.5px;font-weight:500"><span class="fl-warn" aria-hidden="true"></span> ${esc(cat?.label || a)}</span>`;
                }).join('')}</div>`
              : '<div style="color:var(--text-muted);font-style:italic;font-size:13px">None declared.</div>'}
          </div>
          <div>
            <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.05em;font-weight:600;margin-bottom:6px">Dietary</div>
            ${ing.dietaryFlags?.length
              ? `<div style="display:flex;flex-wrap:wrap;gap:5px">${ing.dietaryFlags.map(d => {
                  const cat = (typeof PROP_DIETARY_CATALOG !== 'undefined' ? PROP_DIETARY_CATALOG : []).find(c => c.value === d);
                  return `<span style="padding:2px 8px;background:var(--dk-green-bg2, #dcfce7);border:1px solid var(--dk-green-line, #bbf7d0);color:var(--dk-green-fg, #15803d);border-radius:9999px;font-size:11.5px;font-weight:500">✓ ${esc(cat?.label || d)}</span>`;
                }).join('')}</div>`
              : '<div style="color:var(--text-muted);font-style:italic;font-size:13px">None declared.</div>'}
          </div>
        </div>
      </div></div>` : ''}

      ${_ingCustomFieldsHtml(ing)}
    </div>
    </div> <!-- /tab-ing-identification -->

    <!-- Safety Tab -->
    <div id="tab-ing-safety" style="display:none">
      <div class="card"><div class="card-body">${_ingSafetySectionHtml(ing, !!_ingTabEditing.safety)}</div></div>
    </div>

    <!-- Inventory Tab — current stock state + lots + the movement ledger. -->
    <div id="tab-ing-inventory" style="display:none">
      ${(typeof _inventoryFeatureOn === 'function' && !_inventoryFeatureOn())
        ? `<div class="card" style="margin-bottom:16px"><div class="card-body">
            <h3 class="ing-section-h">Sourcing</h3>
            <div class="detail-grid" style="grid-template-columns:1fr 1fr;gap:12px 20px">
              <div class="detail-field"><div class="label">Supplier</div><div class="value">${orDash(ing.supplier)}</div></div>
              <div class="detail-field"><div class="label">Catalog #</div><div class="value" style="font-family:monospace">${orDash(ing.catalog)}</div></div>
            </div>
          </div></div>` + (typeof _inventoryProLockHtml === 'function' ? _inventoryProLockHtml() : '')
        : `${_ingTabEditing.inventory ? _ingInventoryLiveNoteHtml() : ''}
           ${typeof inventoryLotsCardHtml === 'function' ? inventoryLotsCardHtml(ing, !!_ingTabEditing.inventory) : ''}
           ${typeof inventoryStockCardHtml === 'function' ? inventoryStockCardHtml(ing, !!_ingTabEditing.inventory) : ''}
           ${typeof inventorySourcesCardHtml === 'function' ? inventorySourcesCardHtml(ing, !!_ingTabEditing.inventory) : ''}
           ${typeof inventoryMovementsCardHtml === 'function' ? inventoryMovementsCardHtml(ing) : ''}`}
        <!-- Card order (2026-09-08): Lots (transactions, primary "Receive lot") →
             Stock (rollup + reorder, secondary "Adjust stock") → Approved sources
             (config) → Movements (ledger). Lot-first nudges users toward lot
             tracking; the Lots header already carries the on-hand summary. -->
    </div>

    <!-- Documents Tab — PDS/CoA docs, plus general attachments + the notebook. -->
    <div id="tab-ing-documents" style="display:none">
      ${_ingTabEditing.documents ? _ingDocumentsLiveNoteHtml() : ''}
      <div class="card"><div class="card-body">
        <h3 class="ing-section-h" style="margin-bottom:10px">Documents</h3>
        <div id="detail-documents-pane">${typeof _ingModalDocumentsHtml === 'function' ? _ingModalDocumentsHtml(ing, !!_ingTabEditing.documents) : ''}</div>
      </div></div>
      ${typeof attachSectionHtml === 'function' ? attachSectionHtml('ingredient', ing.id, { readonly: !_ingTabEditing.documents }) : ''}
      ${/* Adding a note never edits the ingredient (the notebook is append-only), so
          the composer shows without Edit, like every other page (build 34c). */ ''}
      ${typeof renderNotebookHtml === 'function' ? renderNotebookHtml('ingredient', ing.id) : ''}
    </div>

    <!-- Regulatory Tab -->
    <div id="tab-ing-regulatory" style="display:none">
      ${typeof _ingRegulatoryHtml === 'function' ? _ingRegulatoryHtml(ing, !!_ingTabEditing.regulatory) : ''}
    </div>

    <!-- Cost Tab -->
    <div id="tab-ing-cost" style="display:none">
      ${_ingCostPanelHtml(ing)}
    </div>

    <!-- Usage & History Tab — where-used stats, the Used-In table, and the audit log. -->
    <div id="tab-ing-usage" style="display:none">
      <div class="stat-grid" style="margin-bottom:16px">
        <div class="stat-card blue"><div class="label">Formulas</div><div class="value">${usedIn.length}</div></div>
        <div class="stat-card"><div class="label">Batches of those formulas</div><div class="value">${usedIn.reduce((n,f)=>n+db.batches.filter(b=>b.formulationId===f.id).length,0)}</div></div>
        ${_ingUsageStatCardsHtml(ing)}
      </div>
      <div class="card" style="margin-bottom:16px">
        <div class="card-header">
          <h2>Used In (${usedIn.length} formula${usedIn.length!==1?'s':''})</h2>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${usedIn.length ? `<button class="btn btn-secondary btn-sm" onclick="openIngReplaceInFormulasModal('${ing.id}')">Replace in formulas…</button>` : ''}
            ${typeof openInListBtnHtml === 'function' ? openInListBtnHtml('formulas', usedIn) : ''}
          </div>
        </div>
        <div class="table-wrap">
          <table id="ing-usedin-table">
            <thead><tr>
              ${typeof thSort === 'function'
                ? thSort('ingUsedIn','uid','ID') + thSort('ingUsedIn','name','Formula') + thSort('ingUsedIn','status','Status') + thSort('ingUsedIn','project','Project') + thSort('ingUsedIn','amount','Amount') + thSort('ingUsedIn','share','Share of cost') + thSort('ingUsedIn','role','Role') + thSort('ingUsedIn','batches','Batches')
                : '<th>ID</th><th>Formula</th><th>Status</th><th>Project</th><th>Amount</th><th>Share of cost</th><th>Role</th><th>Batches</th>'}
            </tr></thead>
            <tbody>${formulaRows}</tbody>
          </table>
        </div>
      </div>
      <div id="ing-history" style="margin-top:16px">${typeof renderEntityHistoryHtml === 'function' ? renderEntityHistoryHtml('ingredient', ing.id, { hostId: 'ing-history', label: ing.name || ing.uid, related: [{ entityType: 'lot', ids: _ingLotIdsForHistory(ing.id) }] }) : ''}</div>
    </div>
  `));

  // Restore active tab (persists across re-renders triggered by Safety / SDS / Cost actions)
  if (_activeIngTab && _activeIngTab !== 'identification') switchIngTab(_activeIngTab);

  // Returning from a lot's "Used in" link → amber-flash the lot row we left from.
  if (typeof _ingConsumeReturnFlash === 'function') _ingConsumeReturnFlash(id);

  // Edit-in-place: build a 1:1 editable MIRROR of the Identification read view.
  if (_ingEditId === id) {
    switchIngTab('identification');
    const mount = document.getElementById('tab-ing-identification');
    if (mount && typeof openIngredientModal === 'function') _ingMountIdentEditor(mount, id, ing);
  }

  // Draw cost trend chart if there's history
  requestAnimationFrame(() => {
    _drawIngCostChart(ing);
    // Populate attachments list (async — IDB-backed).
    if (typeof attachRenderInto === 'function') {
      attachRenderInto(`attach-list-${ing.id}`, 'ingredient', ing.id);
    }
    // Draw polymer repeat-unit structures from SMILES (local RDKit, async).
    _renderPolymerRepeatUnits();
    // Computed descriptors from the SMILES (formula / logP / TPSA / …), skipping
    // MW which the entered Properties grid above already shows.
    // Not for a pigment or filler (DF-1215b M3: TiO2 listed logP, TPSA and H-bond counts, which mean nothing for it).
    if (ing.smiles && typeof _renderStructProps === 'function' && (ing.ingredientClass || _ingClassGuess(ing)) !== 'pigment') {
      _renderStructProps(ing.smiles, `ing-cprops-${ing.id}`, { skipMw: true });
    }
  });

  // Auto-fetch the structure ONCE per ingredient per session, and only when it
  // already has a SMILES + no cached image. This stops re-renders (open, save,
  // Wikipedia fetch, post-cache re-render) from re-hitting PubChem. Resolving a
  // structure from name/CAS is NOT automatic — it's explicit via the "Fetch
  // structure" button — so we never query PubChem for non-chemical ingredients.
  // NOT while the inline editor is open on this ingredient. `ing.smiles` is the
  // SAVED value, which is stale by definition mid-edit, so the auto-fetch would
  // resolve the pre-edit structure. Worse, its onload calls _ingRefreshPreviewBox,
  // which replaces #struct-det-img — so it lands on top of an explicit "Fetch
  // structure" already in flight, orphans that request, and re-renders the detail
  // from the saved record, discarding the SMILES the user just typed.
  // Deliberately not marked as tried: once the edit is saved this should fetch
  // again, for the NEW smiles.
  const _editingThis = (typeof _ingEditId !== 'undefined' && _ingEditId === ing.id);
  if (!_editingThis && ing.smiles && !ing.structureImg && !_ingStructFetchTried.has(ing.id)) {
    _ingStructFetchTried.add(ing.id);
    setTimeout(() => refreshIngStructure(ing.id, ing.smiles), 100);
  }
}

// What deleting these ingredients takes with it, for the delete confirmations:
// the formulas whose rows keep its name marked "(in Trash)" with a Restore link and leave it out of cost,
// properties and stock deductions (docs/DELETE_RULES.md rule 4), the stock that moves to
// Trash with them (and comes back on Restore), and the approved sources stored
// on the ingredient record. Returns display lines (HTML-escaped) plus counts.
function _ingDeleteImpact(ids) {
  const idSet = new Set(ids);
  const one = ids.length === 1;
  const forms = [];
  (db.formulations || []).forEach(f => {
    if (f && (f.composition || []).some(c => c && idSet.has(c.ingredientId))) forms.push(f.name || f.uid || '—');
  });
  const lots = (db.lots || []).filter(l => l && idSet.has(l.ingredientId));
  const invRows = (typeof _invIngredientRows === 'function')
    ? _invIngredientRows().filter(r => idSet.has(r.id) && r.onHand != null && r.onHand > 0) : [];
  const valued = invRows.filter(r => r.value != null && isFinite(r.value));
  const value = valued.reduce((s, r) => s + r.value, 0);
  const money = (valued.length && typeof formatMoney === 'function') ? formatMoney(value, valued[0].valueCcy) : '';
  const sources = ids.reduce((n, id) => n + (((db.ingredients || []).find(i => i.id === id) || {}).sources || []).length, 0);
  const it = one ? 'it' : 'them';
  const formLine = forms.length
    ? `• Used in ${forms.length} formula${forms.length === 1 ? '' : 's'}: ${forms.slice(0, 3).map(esc).join(', ')}${forms.length > 3 ? `, +${forms.length - 3} more` : ''}. Those rows show ${it} "(in Trash)" with a Restore link, and leave ${it} out of cost, properties and stock deductions until you restore ${it}.`
    : '';
  let stockLine = '';
  if (lots.length || invRows.length) {
    const qty = (one && invRows.length) ? `${+Number(invRows[0].onHand).toFixed(3)} ${esc(invRows[0].stockUnit || '')}`.trim() + ' on hand' : '';
    const held = (!one && invRows.length) ? `${invRows.length} with stock on hand` : '';
    const bits = [lots.length ? `${lots.length} inventory lot${lots.length === 1 ? '' : 's'}` : '', qty || held, money ? `worth ${esc(money)}` : ''].filter(Boolean).join(', ');
    stockLine = `• ${bits}. ${lots.length ? `The lots go to Trash with ${it} and come back when you restore ${it}` : `This stock stops counting in Inventory until you restore ${it}`}.`;
  }
  const sourceLine = sources ? `• ${sources} approved source${sources === 1 ? '' : 's'} stored on ${one ? 'this ingredient' : 'these ingredients'}.` : '';
  return { formLine, stockLine, sourceLine, forms: forms.length, lots: lots.length, stocked: invRows.length };
}

function deleteIngredientAndBack(id, name, _confirmed) {
  if (!_confirmed) {
    const imp = _ingDeleteImpact([id]);
    const lines = [imp.formLine, imp.stockLine, imp.sourceLine].filter(Boolean);
    confirmDataAction({ title: `Delete "${esc(name)}"?`,
      message: `You can recover this in Trash.${lines.length ? `\n\nThis also affects:\n${lines.join('\n')}` : ''}`,
      confirmLabel: 'Delete', danger: true, onConfirm: () => deleteIngredientAndBack(id, name, true) });
    return;
  }
  deleteIngredient(id);
  navigate('ingredients');
}

// ---- Molecular Structure helpers ----

function _showStructPreview() {
  const el = document.getElementById('struct-preview');
  if (el) el.style.display = '';
}

function _setStructMsg(text, isError) {
  const msg = document.getElementById('struct-msg');
  const img = document.getElementById('struct-img');
  const lnk = document.getElementById('struct-link');
  if (msg) { msg.textContent = text; msg.style.color = isError ? 'var(--dk-red-fg, #ef4444)' : 'var(--dk-faint, #94a3b8)'; msg.style.display = ''; }
  if (img) img.style.display = 'none';
  if (lnk) lnk.style.display = 'none';
}

// #struct-img starts life as an <img>, but a local SVG render REPLACES it with
// a <div> holding inline SVG markup. Anything that later wants to load a raster
// into it must put a real <img> back first: setting .src on a div silently does
// nothing — no load, no error, no picture — which is exactly how "Render, then
// PubChem" ended up showing the status line and nothing else.
function _structImgEl() {
  const el = document.getElementById('struct-img');
  if (!el || el.tagName === 'IMG') return el;
  const img = document.createElement('img');
  img.id = 'struct-img';
  img.alt = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.attr.alt.e5d707abc0", { defaultValue: "Molecular structure" }) : ('Molecular structure'));
  img.style.cssText = 'display:none';
  el.replaceWith(img);
  return img;
}

function _loadStructImg(url, pubchemCid, ingId) {
  const img = _structImgEl();
  const msg = document.getElementById('struct-msg');
  const lnk = document.getElementById('struct-link');
  if (!img) return;
  img.crossOrigin = 'anonymous'; // required for canvas.toDataURL caching
  img.onload = () => {
    img.style.display = '';
    if (msg) msg.style.display = 'none';
    if (lnk && pubchemCid) {
      lnk.href = `https://pubchem.ncbi.nlm.nih.gov/compound/${pubchemCid}`;
      lnk.style.display = '';
    }
    if (ingId) {
      _cacheStructureImg(img, ingId);
      // Repaint the surfaces that read structureImg. The SVG path does this via
      // _persistStructureSvg; without it here a PubChem render updated the
      // record but left the Preview box showing the previous picture until a
      // reload — the change was saved, just invisible.
      if (typeof _ingRefreshPreviewBox === 'function') _ingRefreshPreviewBox(ingId);
    }
  };
  img.onerror = () => {
    img.style.display = 'none';
    if (msg) { msg.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.7cb376c131", { defaultValue: "Structure image could not be loaded. Check your SMILES or try PubChem lookup." }) : ('Structure image could not be loaded. Check your SMILES or try PubChem lookup.')); msg.style.color = 'var(--dk-red-fg, #ef4444)'; msg.style.display = ''; }
  };
  img.src = url;
}

// Crops the surrounding background from a structure image so the molecule
// fills more of the card thumb, AND rewrites every "background" pixel to
// the card-grey colour exactly. Background is detected by sampling the
// top-left corner pixel of the source image — PubChem renders on
// rgb(233, 235, 239) not pure white, so a fixed white-threshold misses
// the band and previous multiply-blend approaches produced a darker
// rectangle visible on the card. Returns null if the canvas is tainted
// or the image is uniform.
function _autoCropWhitespace(imgEl, padPx = 4) {
  const w0 = imgEl.naturalWidth || imgEl.width;
  const h0 = imgEl.naturalHeight || imgEl.height;
  if (!w0 || !h0) return null;
  const src = document.createElement('canvas');
  src.width = w0; src.height = h0;
  const ctx = src.getContext('2d');
  try { ctx.drawImage(imgEl, 0, 0); } catch { return null; }
  let imageData;
  try { imageData = ctx.getImageData(0, 0, w0, h0); } catch { return null; }
  const data = imageData.data;
  // Sample top-left corner as the background reference.
  const refR = data[0], refG = data[1], refB = data[2];
  const tol = 18;   // forgive anti-aliasing wobble around the reference
  const isBg = (i) =>
    Math.abs(data[i]     - refR) <= tol &&
    Math.abs(data[i + 1] - refG) <= tol &&
    Math.abs(data[i + 2] - refB) <= tol;

  // Pass 1 — bounding box of NON-background pixels
  let minX = w0, minY = h0, maxX = -1, maxY = -1;
  for (let y = 0; y < h0; y++) {
    for (let x = 0; x < w0; x++) {
      const i = (y * w0 + x) * 4;
      if (data[i + 3] > 10 && !isBg(i)) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  minX = Math.max(0, minX - padPx);
  minY = Math.max(0, minY - padPx);
  maxX = Math.min(w0 - 1, maxX + padPx);
  maxY = Math.min(h0 - 1, maxY + padPx);
  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;

  // Pass 2 — copy the cropped region into a fresh ImageData, replacing
  // every background-coloured pixel with the EXACT card grey
  // (#f8fafc = 248, 250, 252) so the saved image blends invisibly
  // anywhere the card uses that background tone.
  const target = [248, 250, 252];
  const outData = new ImageData(cropW, cropH);
  for (let y = 0; y < cropH; y++) {
    for (let x = 0; x < cropW; x++) {
      const si = ((y + minY) * w0 + (x + minX)) * 4;
      const di = (y * cropW + x) * 4;
      if (isBg(si)) {
        outData.data[di]     = target[0];
        outData.data[di + 1] = target[1];
        outData.data[di + 2] = target[2];
        outData.data[di + 3] = 255;
      } else {
        outData.data[di]     = data[si];
        outData.data[di + 1] = data[si + 1];
        outData.data[di + 2] = data[si + 2];
        outData.data[di + 3] = data[si + 3];
      }
    }
  }
  const out = document.createElement('canvas');
  out.width = cropW; out.height = cropH;
  out.getContext('2d').putImageData(outData, 0, 0);
  return out;
}

// Downscale (after auto-crop) to ≤160 px and save as base64 PNG in db
// (≈ 5–12 KB per ingredient). Cropping the whitespace first means the
// stored 160 px box is mostly molecule, not blank canvas.
function _cacheStructureImg(imgEl, ingId, src) {
  // sync-exempt: structureImg is a device-local PNG cache (regenerable from SMILES; stripped from synced rows in entities.toRow).
  try {
    const cropped = _autoCropWhitespace(imgEl);
    const sourceW = cropped ? cropped.width  : imgEl.naturalWidth;
    const sourceH = cropped ? cropped.height : imgEl.naturalHeight;
    const MAX = 160;
    const scale = Math.min(MAX / sourceW, MAX / sourceH, 1);
    const w = Math.round(sourceW * scale);
    const h = Math.round(sourceH * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(cropped || imgEl, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/png');
    const ing = db.ingredients.find(x => x.id === ingId);
    // Stamp the source unconditionally — see _persistStructureSvg: a stamp that
    // only moves with the bytes goes stale and stalls the Fetch structure cycle.
    if (ing) ing.structureImgSrc = src || 'pubchem';
    if (ing && ing.structureImg !== dataUrl) {
      ing.structureImg = dataUrl;                                  // in-memory — renderers read this
      if (typeof structImgPut === 'function') structImgPut(ingId, dataUrl);   // durable IndexedDB cache (NOT localStorage)
      // Pro: sync the PNG to cloud Storage so it follows the user across devices.
      try { (typeof window !== 'undefined' ? window.__pro : null)?.onStructureImg?.(ingId, dataUrl); } catch (_) {}
    }
  } catch(e) { /* cross-origin or canvas security error — skip silently */ }
}

// Called from the ↗ button in the Structure table column. Resolves via
// SMILES if present, otherwise via CAS — and persists the resolved SMILES
// back to the ingredient so future renders show the structure immediately.
async function fetchIngStructureFromTable(ingId, btn) {
  const ing = db.ingredients.find(x => x.id === ingId);
  if (!ing) return;
  const orig = btn.innerHTML;
  btn.disabled = true; btn.innerHTML = '⏳︎';
  try {
    let smiles = ing.smiles;
    let cid = null;
    if (!smiles) {
      const query = ing.cas || ing.name;
      if (!query) throw new Error('No query');
      const result = await _pubchemFetchStructure(query);
      if (!result) throw new Error('Not found');
      smiles = result.smiles;
      cid = result.cid;
      if (smiles && !ing.smiles) { ing.smiles = smiles; _ingSyncSave(ing); }
    }
    const imgUrl = cid
      ? `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/PNG?record_type=2d&image_size=300x300`
      : `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/smiles/${encodeURIComponent(smiles)}/PNG?record_type=2d&image_size=300x300`;
    const imgEl = new Image();
    imgEl.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => { imgEl.onload = resolve; imgEl.onerror = reject; imgEl.src = imgUrl; });
    _cacheStructureImg(imgEl, ingId);
    // Swap the ⏳ button for the freshly cached structure — in BOTH layouts.
    // Previously this only handled the TABLE cell (btn.closest('td')), so in
    // CARD / group view (the button lives in .ing-card-thumb, not a <td>) the card
    // stayed stuck on the clock until the next full re-render. Re-render the cover
    // into whichever container holds the button.
    if (ing.structureImg) {
      const cell  = btn.closest('td');
      const thumb = btn.closest('.ing-card-thumb');
      if (cell)        cell.innerHTML  = ingredientCoverHtml(ing, 44);
      else if (thumb)  thumb.innerHTML = ingredientCoverHtml(ing, 120, { fill: true });
      else             btn.outerHTML   = ingredientCoverHtml(ing, 44);
    }
  } catch(e) {
    btn.disabled = false; btn.innerHTML = orig;
    btn.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.attr.title.f31feeb99b", { defaultValue: "Could not fetch — check connection, CAS, or SMILES" }) : ('Could not fetch — check connection, CAS, or SMILES'));
  }
}

// BUG-006: a structure is saved as its SMILES (or drawing), which syncs; the picture is a device-local cache
// (structureImg, stripped from synced rows). On a device that never drew it, the card showed the "↗ fetch" button
// although the record knows its molecule. Cards and rows now draw it on this device, from the drawing (OpenChemLib)
// or the SMILES (RDKit), never the network: a CAS or a name alone still waits for the explicit Fetch. Once per
// ingredient per session, queued so a page of cards draws in one pass and repaints once.
const _ingStructLocalTried = new Set();
let _ingStructLocalQ = null;
function _ingDrawStructureLocally(ingId) {
  if (!ingId || _ingStructLocalTried.has(ingId)) return;
  _ingStructLocalTried.add(ingId);
  if (!_ingStructLocalQ) { _ingStructLocalQ = []; setTimeout(_ingDrawStructureQueue, 50); }
  _ingStructLocalQ.push(ingId);
}
async function _ingDrawStructureQueue() {
  const ids = _ingStructLocalQ || [];
  _ingStructLocalQ = null;
  let drawn = 0;
  for (const id of ids) {
    const ing = (db.ingredients || []).find(x => x && x.id === id);
    if (!ing || ing.structureImg) continue;
    const ctx = { mol: ing.structureMol || '', smiles: (ing.smiles || '').trim() };   // molfile untrimmed, see structSourcesFor
    const r = (typeof _structFromOcl === 'function' ? await _structFromOcl(ctx) : null)
      || (typeof _structFromRdkit === 'function' ? await _structFromRdkit(ctx) : null);
    if (!r || !r.svg || ing.structureImg) continue;
    const dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(r.svg);
    ing.structureImg = dataUrl;
    ing.structureImgSrc = r.src;
    if (typeof structImgPut === 'function') structImgPut(id, dataUrl);   // the device-local cache; nothing to sync
    drawn++;
  }
  if (drawn && typeof _structRepaint === 'function') _structRepaint();
}

// Persist a locally-rendered (OCL / RDKit) SVG as the ingredient's structure image.
//
// Mirrors _cacheStructureImg's bookkeeping but keeps the drawing as VECTOR.
// That path rasterises to a 160px PNG, so a PubChem 300px render arrives
// already soft and is then downscaled again — which is why a fetched structure
// looked worse than the one Render had just drawn locally. An SVG data URL
// works anywhere an <img src> does, stays sharp at any size, and is usually
// smaller than the PNG it replaces.
function _persistStructureSvg(ingId, svg, src) {
  // sync-exempt, exactly as _cacheStructureImg: structureImg is a device-local
  // cache, regenerable from SMILES, and stripped from synced rows.
  const dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  const ing = db.ingredients.find(x => x.id === ingId);
  if (!ing) return false;
  // Stamp the source even when the bytes are unchanged. Two sources can render
  // the same molecule to the same picture, and if the stamp only moved when the
  // image did, it would go stale — and "Fetch structure", which advances from
  // the stamped source, would stick on one renderer.
  ing.structureImgSrc = src || 'rdkit';
  if (ing.structureImg !== dataUrl) {
    ing.structureImg = dataUrl;
    if (typeof structImgPut === 'function') structImgPut(ingId, dataUrl);
    try { (typeof window !== 'undefined' ? window.__pro : null)?.onStructureImg?.(ingId, dataUrl); } catch (_) {}
  }
  if (_ingStructAsPreview.has(ingId)) {
    _ingStructAsPreview.delete(ingId);
    ing.coverThumb = dataUrl; delete ing.coverAttId; ing.coverKind = 'structure';
    if (typeof _coverSyncParent === 'function') _coverSyncParent('ingredient', ing);
  }
  if (typeof saveDB === 'function') saveDB();
  _ingRefreshPreviewBox(ingId);
  return true;
}

// The picture follows its PROVENANCE, and the ladder that decides it lives in
// js/structure.js so the cover, the Preview box and the in-form Render preview
// all resolve identically. This function only persists what the resolver hands
// back and stamps the source onto the record.
//
// opts.prefer  — start the ladder at this source (used by the Fetch structure
//                button to cycle), falling through the rest on failure.
// opts.announce — toast which source drew it, for the same reason.
function refreshIngStructure(ingId, smiles, opts) {
  const ing = db.ingredients.find(x => x.id === ingId);
  // Read the LIVE molfile while the editor is open. ing.structureMol is the
  // saved value, so a molecule drawn but not yet saved would not be recognised
  // as drawn, and the picture would be re-derived from SMILES — rearranging the
  // layout the user just placed. While editing, the live field is authoritative
  // EVEN WHEN EMPTY: hand-editing the SMILES clears it (flBindSketchInvalidation)
  // and that cleared state means "this is no longer a drawing"; falling back to
  // the saved molfile would resurrect a drawing the user just invalidated.
  const editing = (typeof _ingEditId !== 'undefined' && _ingEditId === ingId);
  const ctx = _ingStructCtx(ingId, smiles);
  (async () => {
    const r = await structResolve(ctx, { prefer: opts && opts.prefer });
    if (!r) {
      if (opts && opts.announce) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.e418785e5a", { defaultValue: "Couldn’t draw this structure from a drawing, SMILES, CAS or name." }) : ('Couldn’t draw this structure from a drawing, SMILES, CAS or name.')));
      return;
    }
    const ing2 = db.ingredients.find(x => x.id === ingId) || ing;
    // PubChem may have resolved a SMILES from a CAS or a name — keep it, so the
    // next render is local and the record gains the identity it was missing.
    // Never overwrite one the user typed. Mid-edit the live field is what a Save
    // will read, so fill THAT (only when empty) rather than the record, which the
    // form would overwrite from #f-smiles on save anyway.
    if (r.smiles) {
      if (editing) {
        const sf = document.getElementById('f-smiles');
        if (sf && !sf.value.trim()) sf.value = r.smiles;
      } else if (ing2 && !ing2.smiles) {
        ing2.smiles = r.smiles;
        if (typeof _ingSyncSave === 'function') _ingSyncSave(ing2);
      }
    }
    if (r.svg) {
      _persistStructureSvg(ingId, r.svg, r.src);
      if (opts && opts.announce) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.f03572a475", { defaultValue: "Structure from {{p0}}.", p0: STRUCT_LABELS[r.src] }) : ('Structure from ' + STRUCT_LABELS[r.src] + '.')));
      return;
    }
    // A PubChem URL built from the SMILES can still 404 (a SMILES PubChem does
    // not hold, or a malformed one). Hand the identity along so the load can
    // fall back to resolving the CAS / name instead of just reporting failure.
    // Arm the retry only when the URL was built from a SMILES WE ALREADY HAD.
    // r.smiles is set on that path too — but also when PubChem resolved the CAS
    // or name itself, and there is nothing left to fall back to there. The
    // input ctx is what tells the two apart.
    _refreshIngStructureFromUrl(ingId, r.url, !!(opts && opts.announce), ctx.smiles ? ctx : null);
  })();
}

// The identity a structure is resolved from. In edit mode the LIVE fields win —
// the saved record still holds the pre-edit identity, so it would keep drawing
// "Tirzepatide" after the user renamed the row to "water".
function _ingStructCtx(ingId, smilesOverride) {
  const ing = db.ingredients.find(x => x.id === ingId);
  const editing = (typeof _ingEditId !== 'undefined' && _ingEditId === ingId);
  const liveMol = editing ? (document.getElementById('f-structure-mol')?.value || '') : '';
  return {
    // NOT trimmed. A molfile's first line is its title and is routinely blank;
    // trimming shifts every line up one, so the counts record lands where the
    // parser expects the comment and fromMolfile returns ZERO atoms.
    mol: editing ? liveMol : ((ing && ing.structureMol) || ''),
    smiles: smilesOverride || (editing ? (document.getElementById('f-smiles')?.value || '').trim() : '') || (ing && ing.smiles)
      // A peptide with no SMILES still draws: derive it from the sequence.
      || ((ing && ing.sequence && ing.sequence.raw && ing.sequence.type !== 'oligo' && typeof peptideToSmiles === 'function') ? (peptideToSmiles(ing.sequence.raw) || '') : ''),
    cas: (editing ? (document.getElementById('f-cas')?.value || '').trim() : '') || (ing && ing.cas) || '',
    name: (editing && typeof _currentIngChemName === 'function' ? _currentIngChemName() : '') || (ing && ing.name) || ''
  };
}

function _refreshIngStructureFromUrl(ingId, url, announce, retryCtx) {
  const img = document.getElementById('struct-det-img');
  if (!img || !url) return;
  img.style.display = 'none';   // hidden helper; the Preview box shows the cover
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    _cacheStructureImg(img, ingId, 'pubchem');   // canvas → data URL (may fail on PubChem CORS)
    const ing2 = db.ingredients.find(x => x.id === ingId);
    // If the canvas cache was blocked (CORS), still show the structure by using
    // the live PubChem URL as the cover image (display works cross-origin even
    // when canvas read doesn't). Either way structureImg is now set.
    if (ing2 && !ing2.structureImg) { ing2.structureImg = img.src; ing2.structureImgSrc = 'pubchem'; }
    // Explicit "Fetch structure" → make the structure the user override (coverThumb)
    // so it wins over tier-1 class glyphs (pigment swatch / extract photo / sequence)
    // that otherwise beat structureImg. "Use default preview" clears it back to the
    // class default. (Auto-fetch / table-fetch paths don't set the flag → unchanged.)
    if (ing2 && ing2.structureImg && _ingStructAsPreview.has(ingId)) {
      _ingStructAsPreview.delete(ingId);
      ing2.coverThumb = ing2.structureImg; delete ing2.coverAttId; ing2.coverKind = 'structure';
      if (typeof saveDB === 'function') saveDB();
      if (typeof _coverSyncParent === 'function') _coverSyncParent('ingredient', ing2);
    }
    // The visible cover is ingredientCoverHtml (separate from this hidden helper
    // img), so refresh the Preview box so it picks up structureImg. The bootstrap
    // won't re-fetch (id is in _ingStructFetchTried) → no loop. Uses the shared
    // helper so an open inline editor keeps its unsaved name/class/SMILES.
    _ingRefreshPreviewBox(ingId);
    if (announce) toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.9bec8d8820", { defaultValue: "Structure from PubChem." }) : ('Structure from PubChem.')));
  };
  img.onerror = () => {
    // Last resort: the SMILES gave PubChem nothing, so ask it again by CAS and
    // then by name. retryCtx is null on that second attempt, so this can only
    // happen once — no loop.
    const alt = retryCtx && (String(retryCtx.cas || '').trim() || String(retryCtx.name || '').trim());
    if (alt) {
      (async () => {
        const r2 = await structResolve({ cas: retryCtx.cas, name: retryCtx.name }, { prefer: 'pubchem' });
        if (r2 && r2.url) { _refreshIngStructureFromUrl(ingId, r2.url, announce, null); return; }
        _ingStructAsPreview.delete(ingId);
        toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.e5bef61272", { defaultValue: "Couldn’t load the structure image from PubChem." }) : ('Couldn’t load the structure image from PubChem.')));
      })();
      return;
    }
    _ingStructAsPreview.delete(ingId);
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.e5bef61272", { defaultValue: "Couldn’t load the structure image from PubChem." }) : ('Couldn’t load the structure image from PubChem.')));
  };
  img.src = url;
}

// ── Preview-box actions (Identification tab) ───────────────────────────────
// The Preview box mirrors the card cover (ingredientCoverHtml). These three
// sources each set the shown icon and the LAST one wins (coverThumb beats the
// auto glyph/structure); Reset clears a user override back to the auto image.

// Refresh the Preview after a preview-box action (structure / Wikipedia / NCBI
// / upload / reset) WITHOUT destroying unsaved inline-editor state. In read mode
// we re-render the whole detail. In edit mode a full renderIngredientDetail
// would rebuild the name / class / SMILES inputs from the SAVED record and
// silently discard the user's unsaved edits (the "sticky" bug: fetch a structure
// while editing and the name/class snap back to the pre-edit values). The
// Preview box is already mounted inside the open editor as .ing-edit-preview, so
// there we refresh only that box — its #struct-det-img pipeline included.
function _ingRefreshPreviewBox(ingId) {
  if (typeof _ingEditId !== 'undefined' && _ingEditId === ingId) {
    const box = document.querySelector('.ing-edit-preview');
    const ing = db.ingredients.find(x => x.id === ingId);
    if (box && ing) { box.innerHTML = _ingPreviewBoxHtml(ing, true); return; }
  }
  if (typeof renderIngredientDetail === 'function' && (typeof currentView === 'undefined' || currentView === 'ingredient-detail')) {
    renderIngredientDetail(ingId);
  }
}

// Fetch structure — draw the 2-D structure and make it the shown icon.
//
// The button is a CYCLE, not a single source. It resolves through the same
// ladder as everything else (drawing → RDKit → PubChem), but when the picture
// already on screen came from the source the ladder would pick again, it
// advances to the NEXT source this ingredient can offer and wraps around. So
// on a PubChem render it gives you the drawing or the RDKit one; on an RDKit
// render, PubChem; and it says which one drew it. It also stays useful with no
// SMILES at all — PubChem resolves a CAS or a name and the SMILES it finds is
// kept on the record.
function ingPreviewFetchStructure(ingId, src) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const ing = db.ingredients.find(x => x.id === ingId);
  if (!ing) return;
  // Drop any existing cover so the structure can replace it. NOTE: for tier-1
  // classes (pigment swatch / extract photo / sequence) clearing the cover only
  // reveals the GLYPH, not the structure — the glyph beats structureImg in
  // ingredientCoverHtml. So we also flag this id: once the structure lands,
  // refreshIngStructure promotes it to coverThumb (tier-0) so it wins everywhere.
  if (ing.coverThumb || ing.coverAttId) {
    delete ing.coverThumb; delete ing.coverAttId;
    if (typeof saveDB === 'function') saveDB();
    if (typeof _coverSyncParent === 'function') _coverSyncParent('ingredient', ing);
  }
  _ingStructAsPreview.add(ingId);
  // Explicit fetch — never relies on the render bootstrap (which auto-fetches at
  // most once per session). Mark tried so the bootstrap doesn't double-fire.
  _ingStructFetchTried.add(ingId);

  const ctx = _ingStructCtx(ingId);
  const avail = structSourcesFor(ctx);
  if (!avail.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.5caa292afc", { defaultValue: "Add a SMILES, CAS, or name first to fetch a structure." }) : ('Add a SMILES, CAS, or name first to fetch a structure.'))); return; }
  // The Fetch… menu names its source outright. Without one — any older caller —
  // advance to the next available source instead of re-running the one already
  // on screen, and with only one source just re-render that.
  const prefer = src || (avail.length > 1 ? structNextSource(avail, ing.structureImgSrc) : avail[0]);

  // Only rebuild the box if the image pipeline is not already mounted. This used
  // to run unconditionally, which cost a visible rebuild on every fetch AND
  // opened a race: rebuilding replaces the box's innerHTML, destroying the very
  // #struct-det-img a load is attached to — so a rebuild landing mid-load orphans
  // the request and onload never fires. That is the fetch that "fails and never
  // delivers", leaving the previous cover in place as though it had fallen back.
  if (!document.getElementById('struct-det-img')) _ingRefreshPreviewBox(ingId);
  setTimeout(() => refreshIngStructure(ingId, ctx.smiles, { prefer, announce: true }), 60);
}

// Bounded fetch — aborts after `ms` so a blocked/slow request can't leave a
// "Searching…" toast (or a spinning button) hanging forever.
function _ingFetchT(url, opts, ms = 8000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  return fetch(url, { ...(opts || {}), signal: c.signal }).finally(() => clearTimeout(t));
}

// Fetch a botanical / food image from Wikipedia and use it as the cover.
async function ingPreviewFetchWiki(ingId) {
  const ing = db.ingredients.find(x => x.id === ingId);
  if (!ing) return;
  // Search by the ingredient NAME — the common-name article (Flour, Rose, Vanilla)
  // carries a real photo. A botanical's scientific name is even better, so it
  // wins when set. We deliberately DON'T search the chemical name: that lands on
  // the compound article whose lead image is a molecular-structure diagram, not
  // a picture.
  const term = (ing.taxon?.scientificName || ing.name || '').trim();
  if (!term) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.1dc57b43e1", { defaultValue: "Add a name first to search Wikipedia." }) : ('Add a name first to search Wikipedia.'))); return; }
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.97d2c59a2b", { defaultValue: "Searching Wikipedia for an image…" }) : ('Searching Wikipedia for an image…')));
  try {
    // Search the top few matches and pull each page's lead image; origin=* gives
    // CORS. We then prefer a PHOTO over a diagram (see below).
    const api = 'https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*'
      + '&generator=search&gsrsearch=' + encodeURIComponent(term) + '&gsrlimit=6'
      + '&prop=pageimages&piprop=thumbnail&pithumbsize=400';
    const resp = await _ingFetchT(api);
    if (!resp.ok) throw new Error('Wikipedia search failed (' + resp.status + ')');
    const json = await resp.json();
    const pages = (json && json.query && json.query.pages) ? Object.values(json.query.pages) : [];
    pages.sort((a, b) => (a.index || 0) - (b.index || 0));   // keep search relevance order
    // A photo, not a diagram: structure diagrams / logos render from .svg sources
    // (the thumb URL keeps the .svg in its path, e.g.
    // ".../Caffeine_structure.svg/500px-….png"); real photos are .jpg/.jpeg/.png
    // with no .svg in the path.
    const isPhoto = (u) => u && !/\.svg(?:\/|\.|$|\?)/i.test(u);
    // Photos ONLY — no SVG fallback. The Wikipedia button is for real pictures
    // (food / flower / etc.); molecular structures come from the PubChem "Fetch
    // structure" button. If nothing photographic turns up, say so rather than
    // dropping a structure diagram in as the cover.
    const pick = pages.find(p => p.thumbnail && isPhoto(p.thumbnail.source));
    const thumb = pick && pick.thumbnail && pick.thumbnail.source;
    if (!thumb) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.63ba6d667d", { defaultValue: "No Wikipedia photo found for “{{p0}}” — try Fetch structure, or upload an image.", p0: term }) : ('No Wikipedia photo found for “' + term + '” — try Fetch structure, or upload an image.'))); return; }
    ing.coverThumb = thumb; delete ing.coverAttId; ing.coverKind = 'photo';   // store the URL as the cover
    if (typeof saveDB === 'function') saveDB();
    if (typeof _coverSyncParent === 'function') _coverSyncParent('ingredient', ing);
    _ingRefreshPreviewBox(ingId);
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.1ee4207b76", { defaultValue: "Preview set from Wikipedia ({{p0}}).", p0: pick.title || term }) : ('Preview set from Wikipedia (' + (pick.title || term) + ').')));
  } catch (e) {
    toast((e && e.name === 'AbortError') ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.5677af9a24", { defaultValue: "Wikipedia request timed out — try again." }) : ('Wikipedia request timed out — try again.')) : ((e && e.message) || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.4c3cd522ca", { defaultValue: "Could not fetch a Wikipedia image." }) : ('Could not fetch a Wikipedia image.'))));
  }
}

// Resolve the NCBI Taxon → organism photo, used as the cover. Distinct from
// the Wikipedia button (which keys off the ingredient's display name): this
// keys off the NCBI Taxon. If only an ncbiId is on record, resolve it to a
// scientific name via NCBI E-utilities first, then pull that organism's photo
// from Wikipedia's REST summary (NCBI Taxonomy itself carries no photos). The
// resolved scientific name + image URL are persisted back onto the taxon.
async function ingPreviewFetchNcbi(ingId) {
  const ing = db.ingredients.find(x => x.id === ingId);
  if (!ing) return;
  const tax = ing.taxon || {};
  if (!tax.scientificName && !tax.ncbiId) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.1d4cc8817f", { defaultValue: "Add an NCBI Taxon (ID or scientific name) on this ingredient first." }) : ('Add an NCBI Taxon (ID or scientific name) on this ingredient first.')));
    return;
  }
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.a4b22979e1", { defaultValue: "Resolving the NCBI Taxon…" }) : ('Resolving the NCBI Taxon…')));
  try {
    let sciName = (tax.scientificName || '').trim();
    // id → scientific name via NCBI E-utilities (esummary supports CORS + JSON).
    if (!sciName && tax.ncbiId) {
      const esum = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=taxonomy&id=${encodeURIComponent(tax.ncbiId)}&retmode=json`;
      const r = await _ingFetchT(esum);
      if (!r.ok) throw new Error('NCBI lookup failed (' + r.status + ').');
      const j = await r.json();
      sciName = j?.result?.[String(tax.ncbiId)]?.scientificname || '';
      if (!sciName) throw new Error('NCBI returned no name for taxon #' + tax.ncbiId + '.');
    }
    // Organism photo from Wikipedia's REST summary for the scientific name.
    const wurl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(sciName.replace(/ /g, '_'))}`;
    const wr = await _ingFetchT(wurl, { headers: { Accept: 'application/json' } });
    if (!wr.ok) throw new Error('No Wikipedia page for “' + sciName + '”.');
    const wj = await wr.json();
    const thumb = wj?.thumbnail?.source || wj?.originalimage?.source;
    if (!thumb) throw new Error('No photo found for “' + sciName + '”.');
    // Persist the resolved name + image on the taxon, and set the cover.
    ing.taxon = { ...tax, scientificName: sciName, imageUrl: thumb };
    ing.coverThumb = thumb; delete ing.coverAttId; ing.coverKind = 'photo';
    if (typeof saveDB === 'function') saveDB();
    if (typeof _coverSyncParent === 'function') _coverSyncParent('ingredient', ing);
    _ingRefreshPreviewBox(ingId);
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.41db0c4306", { defaultValue: "Preview set from NCBI Taxon ({{p0}}).", p0: sciName }) : ('Preview set from NCBI Taxon (' + sciName + ').')));
  } catch (e) {
    toast((e && e.name === 'AbortError') ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.72b500bf8a", { defaultValue: "NCBI / Wikipedia request timed out — try again." }) : ('NCBI / Wikipedia request timed out — try again.')) : ((e && e.message) || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.a97295d764", { defaultValue: "Could not fetch from NCBI." }) : ('Could not fetch from NCBI.'))));
  }
}

// Upload an image file → downscaled cover thumbnail stored on the record.
function ingPreviewUploadFile(ingId, inputEl) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) { if (inputEl) inputEl.value = ''; return; }
  const file = inputEl && inputEl.files && inputEl.files[0];
  if (inputEl) inputEl.value = '';   // let the user re-pick the same file later
  if (!file) return;
  if (!/^image\//.test(file.type || '')) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.746ffade7a", { defaultValue: "Pick an image file." }) : ('Pick an image file.'))); return; }
  if (typeof _popoverMakeThumbDataUrl !== 'function') { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.93a0fe1214", { defaultValue: "Image helper unavailable — reload and try again." }) : ('Image helper unavailable — reload and try again.'))); return; }
  _popoverMakeThumbDataUrl(file, 180, 180, (dataUrl) => {
    if (!dataUrl) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.736cac5019", { defaultValue: "Could not read that image." }) : ('Could not read that image.'))); return; }
    const ing = db.ingredients.find(x => x.id === ingId);
    if (!ing) return;
    ing.coverThumb = dataUrl; delete ing.coverAttId; ing.coverKind = 'photo';
    if (typeof saveDB === 'function') saveDB();
    if (typeof _coverSyncParent === 'function') _coverSyncParent('ingredient', ing);
    _ingRefreshPreviewBox(ingId);
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.2f7ba0120d", { defaultValue: "Preview updated." }) : ('Preview updated.')));
  });
}

// Clear a user cover override → back to the auto structure / class glyph.
// Sequence ingredients: pick the residue strip or the structure drawing as the
// preview / cover. Persisted on the record (synced) via updateIngredient.
// Choosing the drawing on a peptide that has none yet renders it (RDKit).
function ingPreviewMode(ingId, mode) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const ing = db.ingredients.find(x => x.id === ingId);
  if (!ing) return;
  const next = mode === 'sequence' ? 'sequence' : null;
  const patch = { previewMode: next };
  // The structure fetch promotes the drawing to coverThumb; drop that promoted
  // copy when the user asks for the strip (a photo they uploaded is kept — the
  // strip wins over it anyway while previewMode is 'sequence').
  if (next && ing.coverThumb && (ing.coverKind === 'structure' || ing.coverThumb === ing.structureImg)) { patch.coverThumb = null; patch.coverAttId = null; patch.coverKind = null; }
  if (typeof updateIngredient === 'function') updateIngredient(ingId, patch);
  else { Object.assign(ing, patch); if (typeof saveDB === 'function') saveDB(); }
  if (patch.coverThumb === null) { delete ing.coverThumb; delete ing.coverAttId; if (typeof _coverSyncParent === 'function') _coverSyncParent('ingredient', ing); }
  if (!next && typeof ingPreviewFetchStructure === 'function' && (!ing.structureImg || !ing.coverThumb)) { ingPreviewFetchStructure(ingId, 'rdkit'); return; }
  _ingRefreshPreviewBox(ingId);
  if (typeof toast === 'function') toast(next ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.7fd7a51275", { defaultValue: "Preview shows the residue strip." }) : ('Preview shows the residue strip.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.5b0a6c3d4e", { defaultValue: "Preview shows the structure drawing." }) : ('Preview shows the structure drawing.')));
}

function ingPreviewReset(ingId) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const ing = db.ingredients.find(x => x.id === ingId);
  if (!ing) return;
  delete ing.coverThumb; delete ing.coverAttId; delete ing.coverKind;
  // Also drop the cached structure PNG so the preview can fall ALL the way back
  // to the class default (e.g. a polymer's [ ]ₙ badge). Otherwise a structureImg
  // drawn from a CAS/SMILES the user has since cleared keeps winning at tier 2
  // and the preview stays "stuck" on the wrong molecule. structureImg is a
  // device-local cache (stripped from synced rows), so no sync hook is needed
  // for it. Clearing the fetch flags lets the structure re-derive from SMILES if
  // one is still present (the correct default for a structure-bearing chemical).
  delete ing.structureImg;
  if (typeof _ingStructAsPreview !== 'undefined') _ingStructAsPreview.delete(ingId);
  if (typeof _ingStructFetchTried !== 'undefined') _ingStructFetchTried.delete(ingId);
  if (typeof saveDB === 'function') saveDB();
  if (typeof _coverSyncParent === 'function') _coverSyncParent('ingredient', ing);
  _ingRefreshPreviewBox(ingId);
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.ad5856e7f5", { defaultValue: "Reset to the automatic preview." }) : ('Reset to the automatic preview.')));
}

// Live polymer preview: redraw the Identification Preview box from the CURRENT
// editor form values (backbone + repeat-unit SMILES) the moment the Backbone
// dropdown changes — so picking "Polystyrene" immediately shows [PS]ₙ without a
// save. Preview-only: the saved record is never mutated here (the real write
// happens on Save). A manual cover (coverThumb) or cached structure still wins,
// matching ingredientCoverHtml, so this is a no-op visual when an override is set.
function _ingLivePolyPreview() {
  const ing = (typeof _ingEditId !== 'undefined' && _ingEditId)
    ? db.ingredients.find(x => x.id === _ingEditId) : null;
  const box = document.querySelector('.ing-edit-preview');
  if (!ing || !box) return;
  const backbone = (typeof getSelectOrOther === 'function')
    ? getSelectOrOther('f-pd-backbone')
    : (document.getElementById('f-pd-backbone')?.value || '');
  const repeatSmiles = (document.getElementById('f-pd-smiles')?.value || '').trim();
  // Shallow clone so the saved record is untouched while previewing.
  const temp = Object.assign({}, ing, {
    polymerDetails: Object.assign({}, ing.polymerDetails, { backbone, repeatSmiles })
  });
  box.innerHTML = _ingPreviewBoxHtml(temp, true);
}

// Auto-fill the Repeat-unit SMILES field from the chosen Backbone's canonical
// preset, KEEPING THE TWO IN SYNC without trapping the user on a stale unit:
//   • field empty            → fill with the preset (if the backbone has one)
//   • field holds a known    → it was auto-filled before (never hand-edited), so
//     preset                    overwrite it with the new backbone's preset, or
//                               clear it if the new backbone has no preset
//     (variable backbones: polyester/urethane/amide/carbonate/cellulose)
//   • field holds anything   → a hand-typed override; LEAVE IT UNTOUCHED
//     else
// This makes "pick Polystyrene → *CC(c1ccccc1)* appears" work as expected while
// still letting a later backbone change re-derive (the bug we avoided by not
// persisting presets silently). It's an editor-field convenience; the value is
// only persisted as repeatSmiles when the ingredient is saved.
function _ingBackbonePrefillRepeatSmiles() {
  const inp = document.getElementById('f-pd-smiles');
  if (!inp || typeof _POLYMER_BACKBONE_SMILES === 'undefined') return;
  const backbone = (typeof getSelectOrOther === 'function')
    ? getSelectOrOther('f-pd-backbone')
    : (document.getElementById('f-pd-backbone')?.value || '');
  const preset = _POLYMER_BACKBONE_SMILES[backbone] || '';
  const cur = (inp.value || '').trim();
  const presets = Object.values(_POLYMER_BACKBONE_SMILES);
  const isAutoFilled = !cur || presets.includes(cur);   // empty or an untouched preset
  if (!isAutoFilled) return;                             // respect a hand-typed override
  if (cur === preset) return;                            // already correct
  inp.value = preset;                                    // fill, swap, or clear ('' for variable backbones)
}

// Backbone <select> changed: sync the Repeat-unit SMILES field from its preset,
// then refresh both the inline repeat-unit preview and the big cover preview.
function _ingBackboneChanged() {
  _ingBackbonePrefillRepeatSmiles();
  if (typeof _renderPolyFieldPreview === 'function') _renderPolyFieldPreview();
  _ingLivePolyPreview();
}

// ============================================================
// COST LOOKUP — best-effort price estimate from the built-in
// commodity table in cost.js. Fills the cost-value, currency,
// and unit fields; falls back to opening a vendor search in a
// new tab for ingredients not in the table.
// ============================================================
function lookupCostPrice() {
  const name = _currentIngChemName();
  const cas  = (document.getElementById('f-cas')?.value  || '').trim();
  const msg  = document.getElementById('cost-lookup-msg');
  if (!name && !cas) {
    if (msg) { msg.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.d6b4d2390d", { defaultValue: "Enter the ingredient name (or CAS) first." }) : ('Enter the ingredient name (or CAS) first.')); msg.style.color = 'var(--danger)'; }
    return;
  }
  const hit = typeof lookupIngredientCost === 'function' ? lookupIngredientCost(name || cas) : null;
  if (hit) {
    const valEl = document.getElementById('f-cost-value');
    const ccyEl = document.getElementById('f-cost-currency');
    const unitEl = document.getElementById('f-cost-unit');
    if (valEl)  valEl.value  = hit.value;
    if (ccyEl)  ccyEl.value  = 'USD';
    if (unitEl) unitEl.value = hit.unit;
    if (msg) {
      msg.style.color = 'var(--success)';
      msg.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.f4d5ec4308", { defaultValue: "Estimate <strong>${{p0}} / {{p1}}</strong> (matched \"{{p2}}\"). Verify against your vendor.", p0: hit.value, p1: esc(hit.unit), p2: esc(hit.matchedKey) }) : (`Estimate <strong>$${hit.value} / ${esc(hit.unit)}</strong> (matched "${esc(hit.matchedKey)}"). Verify against your vendor.`));
    }
    return;
  }
  // No internal match — offer to open a vendor search in a new tab
  if (msg) {
    msg.style.color = 'var(--text-muted)';
    const query = encodeURIComponent(`${name || cas} price per kg`);
    const url = `https://www.google.com/search?q=${query}`;
    msg.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.1925ee4cd3", { defaultValue: "No estimate on file. <a href=\"{{p0}}\" target=\"_blank\" rel=\"noopener\" style=\"color:var(--primary)\">Search vendors <span class=\"fl-ar fl-ar-ne\"></span></a> and enter manually.", p0: url }) : (`No estimate on file. <a href="${url}" target="_blank" rel="noopener" style="color:var(--primary)">Search vendors <span class="fl-ar fl-ar-ne"></span></a> and enter manually.`));
  }
}

async function lookupStructureFromPubchem() {
  const btn = document.getElementById('struct-lookup-btn');
  const id = _pubchemIdentifier();
  if (!id) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.c56a1e93fd", { defaultValue: "Enter a CAS number or Ingredient Name first." }) : ('Enter a CAS number or Ingredient Name first.'))); return; }
  btn.textContent = '⏳︎'; btn.disabled = true;
  _showStructPreview();
  _setStructMsg((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.call.6010cd22e5", { defaultValue: "Fetching from PubChem…" }) : ('Fetching from PubChem…')));
  if (typeof _pubchemBusy !== 'undefined') _pubchemBusy = false;   // a new lookup gets its full retries

  try {
    const result = await _pubchemFetchStructure(id);
    if (!result) throw new Error('Not found');
    const { smiles, cid, mf } = result;

    // Populate the SMILES field first so the user always sees the result,
    // even if the structure image fetch later fails.
    if (smiles) {
      const smilesInput = document.getElementById('f-smiles');
      if (smilesInput) smilesInput.value = smiles;
    }

    if (cid) {
      _loadStructImg(
        `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/PNG?record_type=2d&image_size=300x300`,
        cid, _currentEditIngId
      );
      const msg = document.getElementById('struct-msg');
      if (msg) msg.textContent = mf ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.2ccf633e8d", { defaultValue: "Formula: {{p0}}", p0: mf }) : (`Formula: ${mf}`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.72e7b31dfc", { defaultValue: "Structure loaded from PubChem" }) : ('Structure loaded from PubChem'));
    } else if (smiles) {
      _loadStructImg(
        `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/smiles/${encodeURIComponent(smiles)}/PNG?record_type=2d&image_size=300x300`,
        null, _currentEditIngId
      );
    } else {
      throw new Error('Not found');
    }
  } catch(e) {
    const nf = 'Structure not found on PubChem. Try entering a SMILES string manually.';
    _setStructMsg(typeof _pubchemNotFoundMsg === 'function' ? _pubchemNotFoundMsg(nf) : nf, true);
  } finally {
    btn.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.33656437a5", { defaultValue: "<img class=\"search-icon\" src=\"icns-svg/menu-bar/search.svg?v=a511dc8d72\" alt=\"\"> PubChem" }) : ('<img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> PubChem')); btn.disabled = false;
  }
}

// Library-wide InChIKey backfill — triggered from the Ingredients
// toolbar button. Iterates every ingredient with a SMILES but no key,
// lazy-loads RDKit once, computes keys sequentially with a progress
// toast, and re-renders the list when done. Sequential (not parallel)
// because RDKit-JS isn't reentrant across mol creation.
async function batchComputeInChIKeys(_confirmed) {
  const todo = (db.ingredients || []).filter(i =>
    i && !i._trashed && i.smiles && !i.inchiKey
  );
  if (!todo.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.9532131bd2", { defaultValue: "All SMILES-bearing ingredients already have InChIKeys." }) : ('All SMILES-bearing ingredients already have InChIKeys.'))); return; }
  if (typeof computeInChIKey !== 'function') { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.8dfb5f38fb", { defaultValue: "RDKit harness not loaded." }) : ('RDKit harness not loaded.'))); return; }
  if (!_confirmed) {
    confirmDataAction({
      title: 'Compute InChIKeys',
      message: `Compute InChIKeys for ${todo.length} ingredient${todo.length === 1 ? '' : 's'} with SMILES?\n\nFirst-use only: this lazy-loads ~5 MB of RDKit-JS from a CDN. Once cached, subsequent runs are instant. The computation runs locally — no SMILES leaves your browser.`,
      confirmLabel: 'Compute',
      onConfirm: () => batchComputeInChIKeys(true)
    });
    return;
  }
  let done = 0, ok = 0, failed = 0;
  // Pre-warm the toast so the user sees activity immediately even if the
  // WASM load takes a beat on the first iteration.
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.7a620529e9", { defaultValue: "Computing InChIKeys… (0 / {{p0}})", p0: todo.length }) : (`Computing InChIKeys… (0 / ${todo.length})`)));
  for (const ing of todo) {
    try {
      const key = await computeInChIKey(ing.smiles);
      if (key) {
        updateIngredient(ing.id, { ...ing, inchiKey: key });
        ok++;
      } else {
        failed++;
      }
    } catch {
      failed++;
    }
    done++;
    // Throttle toast updates — every 10th item, or the final one.
    if (done % 10 === 0 || done === todo.length) {
      toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.bf405c93ca", { defaultValue: "Computing InChIKeys… ({{p0}} / {{p1}})", p0: done, p1: todo.length }) : (`Computing InChIKeys… (${done} / ${todo.length})`)));
    }
  }
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.156eaa8979", { defaultValue: "Done — {{p0}} computed, {{p1}} skipped (invalid SMILES).", p0: ok, p1: failed }) : (`Done — ${ok} computed, ${failed} skipped (invalid SMILES).`)));
  // Re-render so the toolbar button count updates and any class-row
  // dependencies refresh.
  if (typeof renderIngredients === 'function') renderIngredients();
}

// Substructure search modal — opens a SMARTS-query dialog. SMARTS is
// the standard pattern language for matching molecular substructures
// (a superset of SMILES with wildcards like `[#7]` for "any nitrogen",
// `[CX4]` for "sp3 carbon", etc.).
//
// Lazy-loads RDKit on first run via the underlying matchesSmarts()
// helper. Iterates every ingredient with a SMILES, parses each, tests
// the SMARTS query, and reports matching ingredients with click-through
// to detail.
function openSubstructureSearch() {
  // Curated example patterns — common moieties chemists actually search
  // for. Clicking a chip drops the pattern into the input.
  const examples = [
    { label: 'Benzene ring',         smarts: 'c1ccccc1' },
    { label: 'Phenol',               smarts: 'c1ccc(O)cc1' },
    { label: 'Carboxylic acid',      smarts: 'C(=O)O' },
    { label: 'Primary amine',        smarts: '[NX3;H2]' },
    { label: 'Ester',                smarts: 'C(=O)O[#6]' },
    { label: 'Ether',                smarts: '[#6][O;X2][#6]' },
    { label: 'Alcohol (any OH)',     smarts: '[OX2H1]' },
    { label: 'Halogen',              smarts: '[F,Cl,Br,I]' },
    { label: 'Nitrogen heterocycle', smarts: '[nR]' },
  ];
  const exampleChips = examples.map(e =>
    `<span onclick="document.getElementById('substruct-smarts').value='${escJsAttr(e.smarts)}'" style="cursor:pointer;font-size:11px;padding:3px 9px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:12px;color:var(--dk-text-3, #475569)" onmouseover="this.style.background='var(--dk-raised-2, #e2e8f0)'" onmouseout="this.style.background='var(--dk-raised, #f1f5f9)'" title="${esc(e.smarts)}">${esc(e.label)}</span>`
  ).join('');
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.c9c81a7b60", { defaultValue: "Substructure search" }) : ('Substructure search')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.392e8cd45f", { defaultValue: "<div style=\"display:flex;flex-direction:column;gap:14px\"> <div> <label style=\"font-size:12px;font-weight:600;color:var(--text);margin-bottom:4px;display:block\">Query pattern <span style=\"font-weight:400;color:var(--text-muted)\">(SMARTS, or draw a fragment)</span></label> <div style=\"display:flex;gap:6px;align-items:stretch\"> <input id=\"substruct-smarts\" placeholder=\"c1ccccc1\" style=\"flex:1;min-width:0;padding:9px 11px;font-family:ui-monospace,monospace;font-size:13px;border:1px solid var(--border);border-radius:10px\" autofocus /> {{p0}} </div> <div style=\"font-size:11.5px;color:var(--text-muted);margin-top:4px\"> Type a <strong>SMARTS</strong> pattern (atoms, bonds, aromaticity), click an example, or <strong>✎ Draw</strong> a fragment. Finds every ingredient whose structure contains it. </div> </div> <div> <label style=\"font-size:11.5px;color:var(--text-muted);margin-bottom:6px;display:block\">Common patterns</label> <div style=\"display:flex;flex-wrap:wrap;gap:5px\">{{p1}}</div> </div> <div id=\"substruct-results\" style=\"display:none;border-top:1px solid var(--border);padding-top:12px\"></div> </div>", p0: typeof flSketchIntoField === 'function' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.8cfe170bdc", { defaultValue: "<button type=\"button\" class=\"btn btn-secondary\" style=\"white-space:nowrap\" onclick=\"flSketchIntoField('substruct-smarts', _runSubstructureSearch, null, 'Search')\" title=\"Draw a fragment — its structure becomes the query and the search runs. Loose substructure matching (a drawn O matches any oxygen, etc.).\">✎ Draw</button>" }) : (`<button type="button" class="btn btn-secondary" style="white-space:nowrap" onclick="flSketchIntoField('substruct-smarts', _runSubstructureSearch, null, 'Search')" title="Draw a fragment — its structure becomes the query and the search runs. Loose substructure matching (a drawn O matches any oxygen, etc.).">✎ Draw</button>`)) : '', p1: exampleChips }) : (`
    <div style="display:flex;flex-direction:column;gap:14px">
      <div>
        <label style="font-size:12px;font-weight:600;color:var(--text);margin-bottom:4px;display:block">Query pattern <span style="font-weight:400;color:var(--text-muted)">(SMARTS, or draw a fragment)</span></label>
        <div style="display:flex;gap:6px;align-items:stretch">
          <input id="substruct-smarts" placeholder="c1ccccc1" style="flex:1;min-width:0;padding:9px 11px;font-family:ui-monospace,monospace;font-size:13px;border:1px solid var(--border);border-radius:10px" autofocus />
          ${typeof flSketchIntoField === 'function' ? `<button type="button" class="btn btn-secondary" style="white-space:nowrap" onclick="flSketchIntoField('substruct-smarts', _runSubstructureSearch, null, 'Search')" title="Draw a fragment — its structure becomes the query and the search runs. Loose substructure matching (a drawn O matches any oxygen, etc.).">✎ Draw</button>` : ''}
        </div>
        <div style="font-size:11.5px;color:var(--text-muted);margin-top:4px">
          Type a <strong>SMARTS</strong> pattern (atoms, bonds, aromaticity), click an example, or <strong>✎ Draw</strong> a fragment. Finds every ingredient whose structure contains it.
        </div>
      </div>
      <div>
        <label style="font-size:11.5px;color:var(--text-muted);margin-bottom:6px;display:block">Common patterns</label>
        <div style="display:flex;flex-wrap:wrap;gap:5px">${exampleChips}</div>
      </div>
      <div id="substruct-results" style="display:none;border-top:1px solid var(--border);padding-top:12px"></div>
    </div>
  `)), `<button class="btn btn-primary" onclick="_runSubstructureSearch()"><span class="fl-search" aria-hidden="true"></span> Search</button>`);
  // Focus the input
  setTimeout(() => document.getElementById('substruct-smarts')?.focus(), 50);
}

async function _runSubstructureSearch() {
  const smarts = (document.getElementById('substruct-smarts')?.value || '').trim();
  if (!smarts) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.fb8bd8d5e2", { defaultValue: "Enter a SMARTS pattern." }) : ('Enter a SMARTS pattern.'))); return; }
  if (typeof matchesSmarts !== 'function') { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.8dfb5f38fb", { defaultValue: "RDKit harness not loaded." }) : ('RDKit harness not loaded.'))); return; }
  const out = document.getElementById('substruct-results');
  if (!out) return;
  out.style.display = '';
  out.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.a524abecc3", { defaultValue: "<div style=\"color:var(--text-muted);font-size:13px;padding:8px 0\">Scanning…</div>" }) : (`<div style="color:var(--text-muted);font-size:13px;padding:8px 0">Scanning…</div>`));

  const candidates = (db.ingredients || []).filter(i => i && !i._trashed && i.smiles);
  const matches = [];
  let scanned = 0, invalid = 0;
  for (const ing of candidates) {
    const ok = await matchesSmarts(ing.smiles, smarts);
    if (ok === true) matches.push(ing);
    else if (ok === null) invalid++;
    scanned++;
    // Cheap progress nudge every 25 — saves a full re-render.
    if (scanned % 25 === 0) {
      out.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.25df434a08", { defaultValue: "<div style=\"color:var(--text-muted);font-size:13px;padding:8px 0\">Scanning… ({{p0}} / {{p1}})</div>", p0: scanned, p1: candidates.length }) : (`<div style="color:var(--text-muted);font-size:13px;padding:8px 0">Scanning… (${scanned} / ${candidates.length})</div>`));
    }
  }

  if (!matches.length) {
    out.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.4cdbca43e1", { defaultValue: "<div style=\"font-size:13px;color:var(--text-muted);padding:8px 0\">No matches in {{p0}} ingredient{{p1}} with SMILES.{{p2}}</div>", p0: candidates.length, p1: candidates.length === 1 ? '' : 's', p2: invalid ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.2a40f182b0", { defaultValue: "({{p0}} SMILES failed to parse.)", p0: invalid }) : (` (${invalid} SMILES failed to parse.)`)) : '' }) : (`<div style="font-size:13px;color:var(--text-muted);padding:8px 0">No matches in ${candidates.length} ingredient${candidates.length === 1 ? '' : 's'} with SMILES.${invalid ? ` (${invalid} SMILES failed to parse.)` : ''}</div>`));
    return;
  }
  // Render matches as click-through chips. Order by name for stability.
  matches.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  const chips = matches.map(i =>
    `<a href="#" onclick="event.preventDefault();closeModal();navigate('ingredient-detail','${i.id}')" style="display:inline-block;padding:5px 11px;background:var(--dk-indigo-bg, #eef2ff);color:var(--dk-indigo-fg, #4338ca);border:1px solid var(--dk-indigo-line, #c7d2fe);border-radius:9999px;font-size:12.5px;font-weight:500;text-decoration:none;margin:0 4px 5px 0">${esc(i.name)}${i.smiles ? ` <span style="opacity:0.6;font-family:ui-monospace,monospace;font-size:10.5px">${esc(i.smiles.slice(0, 30))}${i.smiles.length > 30 ? '…' : ''}</span>` : ''}</a>`
  ).join('');
  out.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.625e01a219", { defaultValue: "<div style=\"font-size:12.5px;color:var(--text);margin-bottom:8px\"> <strong>{{p0}}</strong> match{{p1}} in {{p2}} ingredient{{p3}} with SMILES{{p4}} </div> <div style=\"max-height:280px;overflow-y:auto\">{{p5}}</div>", p0: matches.length, p1: matches.length === 1 ? '' : 'es', p2: candidates.length, p3: candidates.length === 1 ? '' : 's', p4: invalid ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.36e9ab99f7", { defaultValue: "<span style=\"color:var(--text-muted)\">· {{p0}} SMILES failed to parse</span>", p0: invalid }) : (` <span style="color:var(--text-muted)">· ${invalid} SMILES failed to parse</span>`)) : '', p5: chips }) : (`
    <div style="font-size:12.5px;color:var(--text);margin-bottom:8px">
      <strong>${matches.length}</strong> match${matches.length === 1 ? '' : 'es'} in ${candidates.length} ingredient${candidates.length === 1 ? '' : 's'} with SMILES${invalid ? ` <span style="color:var(--text-muted)">· ${invalid} SMILES failed to parse</span>` : ''}
    </div>
    <div style="max-height:280px;overflow-y:auto">${chips}</div>
  `));
}

// One-click InChIKey backfill for an existing ingredient — triggered
// from the detail-view "⌬ Compute" button when the ingredient has a
// SMILES but no key yet. Lazy-loads RDKit on first click (~5 MB CDN
// fetch); persists the key and re-renders the detail page.
async function _computeInChIKeyForIngredient(ingId, btn) {
  const ing = db.ingredients.find(i => i.id === ingId);
  if (!ing) return;
  const orig = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.d69eab1995", { defaultValue: "⋯ loading" }) : ('⋯ loading')); }
  const fail = (msg) => { toast(msg); if (btn) { btn.disabled = false; btn.textContent = orig; } };

  // 1) Local RDKit from SMILES — fast, offline once cached, canonical.
  if (ing.smiles && typeof computeInChIKey === 'function') {
    try {
      const key = await computeInChIKey(ing.smiles);
      if (key) { updateIngredient(ingId, { ...ing, inchiKey: key, inchiKeySource: 'computed' }); renderIngredientDetail(ingId); return; }
    } catch (e) { /* fall through to PubChem */ }
  }

  // 2) PubChem fallback — handles the no-SMILES case (e.g. Water by name/CAS)
  //    and rescues a blocked/failed RDKit load. Pulls the InChIKey directly,
  //    and backfills the SMILES too when we didn't have one.
  const term = (ing.cas || ing.chemicalName || ing.name || '').trim();
  if (!term) { fail((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.call.8cade2c79a", { defaultValue: "Add a SMILES, CAS, or chemical name first to get an InChIKey." }) : ('Add a SMILES, CAS, or chemical name first to get an InChIKey.'))); return; }
  try {
    const url = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(term)}/property/InChIKey/JSON`;
    const res = await (typeof _pubchemFetch === 'function' ? _pubchemFetch(url) : fetch(url));   // busy-aware, past a cached 503
    if (!res.ok) throw new Error('PubChem had no match for “' + term + '”.');
    const data = await res.json();
    const key = data?.PropertyTable?.Properties?.[0]?.InChIKey;
    if (!key) throw new Error('No InChIKey on PubChem for “' + term + '”.');
    const patch = { ...ing, inchiKey: key, inchiKeySource: 'computed' };
    // Best-effort SMILES backfill so the structure preview can render too.
    if (!ing.smiles && typeof _pubchemFetchStructure === 'function') {
      try { const s = await _pubchemFetchStructure(term); if (s?.smiles) patch.smiles = s.smiles; } catch (e) {}
    }
    updateIngredient(ingId, patch);
    renderIngredientDetail(ingId);
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.c6e2e649dc", { defaultValue: "InChIKey fetched from PubChem." }) : ('InChIKey fetched from PubChem.')));
  } catch (e) {
    fail((e && e.message) || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.call.6ae44535c7", { defaultValue: "Could not fetch an InChIKey." }) : ('Could not fetch an InChIKey.')));
  }
}

// Molecular-property panel (#struct-props): compute descriptors from a SMILES
// via local RDKit and paint a chip row (MW, formula, logP, TPSA, HBD/HBA, …).
// Hidden when RDKit is unavailable or the SMILES won't parse. The box may be
// torn down (modal closed / re-render) while awaiting, so we re-fetch it after.
async function _renderStructProps(smiles, boxId, opts) {
  boxId = boxId || 'struct-props';
  opts = opts || {};
  const box = document.getElementById(boxId);
  if (!box) return;
  if (!smiles || typeof computeDescriptors !== 'function') { _hideStructProps(boxId); return; }
  // The form's box: not for a pigment or filler (QA 15 Dec: the edit view still listed TiO2's logP and TPSA).
  if (boxId === 'struct-props') {
    const cls = (document.getElementById('f-ingclass') || {}).value || _ingClassGuess({ function: (document.getElementById('f-function') || {}).value || '', name: (document.getElementById('f-name') || {}).value || '' });
    if (cls === 'pigment') { _hideStructProps(boxId); return; }
  }
  const d = await computeDescriptors(smiles);
  const live = document.getElementById(boxId);
  if (!live) return;
  if (!d) { live.style.display = 'none'; live.innerHTML = ''; return; }
  const chip = (label, val, title) => (val === null || val === undefined || val === '')
    ? '' : `<span title="${esc(title || '')}" style="display:inline-flex;gap:4px;align-items:baseline;padding:3px 8px;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:999px;font-size:11.5px"><span style="color:var(--text-muted)">${esc(label)}</span><strong style="font-weight:600">${esc(String(val))}</strong></span>`;
  const chips = [
    // skipMw: the detail view's Properties card already shows the (entered) MW,
    // so we omit the computed one there to avoid a confusing duplicate.
    opts.skipMw ? '' : chip('MW', d.mw != null ? d.mw + ' g/mol' : null, 'Average molecular weight'),
    chip('Formula', d.formula, 'Molecular formula (Hill notation)'),
    chip('logP', d.logP, 'Crippen calculated logP — lipophilicity'),
    chip('TPSA', d.tpsa != null ? d.tpsa + ' Å²' : null, 'Topological polar surface area'),
    chip('HBD', d.hbd, 'Hydrogen-bond donors'),
    chip('HBA', d.hba, 'Hydrogen-bond acceptors'),
    chip('Rot. bonds', d.rotatable, 'Rotatable bonds'),
    chip('Rings', d.rings, 'Ring count'),
  ].filter(Boolean).join('');
  if (!chips) { live.style.display = 'none'; live.innerHTML = ''; return; }
  live.innerHTML =
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.69e5ae27b2", { defaultValue: "<div style=\"font-size:10.5px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600;margin-bottom:5px\">Computed from structure <span style=\"font-weight:400;text-transform:none;letter-spacing:0\">· via RDKit</span></div> <div style=\"display:flex;flex-wrap:wrap;gap:6px\">{{p0}}</div>", p0: chips }) : (`<div style="font-size:10.5px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600;margin-bottom:5px">Computed from structure <span style="font-weight:400;text-transform:none;letter-spacing:0">· via RDKit</span></div>
     <div style="display:flex;flex-wrap:wrap;gap:6px">${chips}</div>`));
  live.style.display = '';
}
function _hideStructProps(boxId) {
  const box = document.getElementById(boxId || 'struct-props');
  if (box) { box.style.display = 'none'; box.innerHTML = ''; }
}

// The preview's Fetch… menu (the one dropdown engine, flDropdownToggle). Built on
// open so "from Your drawing" appears only while there is a drawing to render,
// exactly as the Render… menu does.
function _toggleIngPreviewMenu(evt, ingId) {
  const ing = db.ingredients.find(x => x.id === ingId);
  const editing = (typeof _ingEditId !== 'undefined' && _ingEditId === ingId);
  const liveMol = editing ? (document.getElementById('f-structure-mol')?.value || '') : '';
  const hasMol = !!((editing ? liveMol : (ing && ing.structureMol) || '')).trim();
  // Sequence ingredients can show EITHER the drawn molecule or the residue
  // strip (the letters). The choice lives on the record (previewMode), so it
  // follows the ingredient across devices like the cover photo does.
  const isSeq = !!(ing && ing.ingredientClass === 'sequence' && ing.sequence && ing.sequence.raw);
  const struct = (src, label) => ({ group: 'Structure', label, onclick: `ingPreviewFetchStructure('${ingId}','${src}')` });
  const rows = [
    ...(isSeq ? [
      { group: 'Show as', label: 'Structure drawing', on: ing.previewMode !== 'sequence', onclick: `ingPreviewMode('${ingId}','structure')` },
      { group: 'Show as', label: 'Residue strip (letters)', on: ing.previewMode === 'sequence', onclick: `ingPreviewMode('${ingId}','sequence')` },
    ] : []),
    struct('pubchem', 'from PubChem'),
    struct('rdkit', 'from RDKit'),
    ...(hasMol ? [struct('ocl', 'from Your drawing')] : []),
    { group: 'Image', label: 'image from Wikipedia', onclick: `ingPreviewFetchWiki('${ingId}')` },
    { group: 'Image', label: 'organism from NCBI', onclick: `ingPreviewFetchNcbi('${ingId}')` },
    { group: 'Image', label: 'upload file…', onclick: `document.getElementById('ing-preview-file').click()` },
  ];
  flDropdownToggle(evt, { style: { kind: 'action' }, rows, align: 'right' });
}

// The Render… menu. Built on open, not once, because whether "Your drawing" is
// offered depends on the live molfile field — draw something and the entry
// appears; hand-edit the SMILES (which drops the drawing) and it goes away.
function _toggleStructRenderMenu(evt) {
  const hasMol = !!(document.getElementById('f-structure-mol')?.value || '').trim();
  // Each line names the INPUT the renderer reads, because that is what decides
  // whether two of them can disagree. RDKit and PubChem both start from this
  // field — the difference is only where the drawing is made — while the
  // drawing starts from the molfile and owes nothing to the text.
  const raw = (document.getElementById('f-smiles')?.value || '').trim();
  const kind = raw.startsWith('InChI=') ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.477e62af53", { defaultValue: "InChI" }) : ('InChI')) : 'SMILES';
  const from = raw ? `From ${kind} ${raw.length > 26 ? raw.slice(0, 25) + '…' : raw}, ` : '';
  const empty = raw ? '' : 'Needs a SMILES or InChI above — ';
  const rows = [
    ...(hasMol ? [{ label: 'Your drawing', sub: 'From your saved sketch — keeps the layout you arranged', onclick: "renderStructureAs('ocl')" }] : []),
    { label: 'RDKit', sub: `${empty}${from}drawn on this device`, onclick: "renderStructureAs('rdkit')" },
    { label: 'PubChem', sub: `${empty}${from}drawn by PubChem’s servers`, onclick: "renderStructureAs('pubchem')" },
  ];
  flDropdownToggle(evt, { style: { kind: 'action', rows: 'detailed' }, rows, align: 'right', width: 300 });
}

// Render with a specific source picked from the menu.
function renderStructureAs(src) { renderStructureFromSmiles({ prefer: src }); }

// The Render button in the edit form. Same resolver as the cover
// (js/structure.js), so the preview and the saved picture can never disagree —
// they are two mounts of one resolution, not two ladders kept in step by hand.
// opts.prefer starts the ladder at one source. Note this is ALSO used as the
// sketcher's `after` callback, which calls it with a SMILES string — hence the
// typeof guard rather than a plain property read.
function renderStructureFromSmiles(opts) {
  const prefer = (opts && typeof opts === 'object') ? opts.prefer : null;
  const smiles = (document.getElementById('f-smiles')?.value || '').trim();
  if (!smiles) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.c22c5521f3", { defaultValue: "Enter a SMILES or InChI string first." }) : ('Enter a SMILES or InChI string first.'))); return; }
  _showStructPreview();
  _setStructMsg((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.call.0d4298da89", { defaultValue: "Rendering…" }) : ('Rendering…')));
  _hideStructProps();   // clear any stale panel until this render resolves

  // #f-structure-mol holds the sketcher's molfile, complete with the layout the
  // user arranged; the field is cleared whenever the SMILES is hand-edited, so
  // it is only set while it genuinely describes what is in the box.
  const ctx = {
    mol: document.getElementById('f-structure-mol')?.value || '',
    smiles,
    cas: (document.getElementById('f-cas')?.value || '').trim(),
    name: (typeof _currentIngChemName === 'function' ? _currentIngChemName() : '')
  };
  (async () => {
    const r = await structResolve(ctx, { prefer });
    if (!r) { _setStructMsg((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.call.8e55e5df99", { defaultValue: "Could not render structure. Check your SMILES / InChI." }) : ('Could not render structure. Check your SMILES / InChI.')), true); return; }
    if (r.svg) {
      _mountStructSvg(r.svg);
      // What the box shows IS what the ingredient keeps. Without this, picking
      // "Your drawing" or "RDKit" changed only the pixels on screen and the
      // record kept whatever it had — then the next re-derive quietly reverted
      // the picture to the ladder's default. (The PubChem branch already
      // persisted, via _cacheStructureImg inside _loadStructImg.)
      if (_currentEditIngId) _persistStructureSvg(_currentEditIngId, r.svg, r.src);
    } else {
      _setStructMsg((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.call.7c277710f5", { defaultValue: "Rendering via PubChem…" }) : ('Rendering via PubChem…')));
      _loadStructImg(r.url, r.cid || null, _currentEditIngId);
    }
    await _structBackfillFromRender(r, smiles);
  })();
}

// Replace #struct-img with the inline SVG markup, wrapped so the existing
// sizing / display rules still apply.
function _mountStructSvg(svg) {
  const img = document.getElementById('struct-img');
  const msg = document.getElementById('struct-msg');
  if (img) img.outerHTML = `<div id="struct-img" class="struct-svg">${svg}</div>`;
  if (msg) msg.style.display = 'none';
}

// Compute the InChIKey and the descriptor panel off the back of a render —
// saves a later round-trip, and pops the dedup banner when another ingredient
// hashes to the same molecule. InChI input is converted to SMILES first.
async function _structBackfillFromRender(r, typed) {
  let smiles = r.smiles || (typed && !typed.startsWith('InChI=') ? typed : '');
  const inchi = r.inchi || (typed && typed.startsWith('InChI=') ? typed : '');
  if (!smiles && inchi && typeof inchiToSmiles === 'function') {
    try { smiles = await inchiToSmiles(inchi); } catch (_) { /* leave unresolved */ }
  }
  if (!smiles) return;
  if (typeof computeInChIKey === 'function') {
    try {
      const key = await computeInChIKey(smiles);
      const hidden = document.getElementById('f-inchikey');
      if (hidden && key) hidden.value = key;
      if (key && typeof _flagDuplicateInChIKey === 'function') _flagDuplicateInChIKey(key);
    } catch (_) { /* the picture is the deliverable; the key is a bonus */ }
  }
  _renderStructProps(smiles);
}

// ── Replace in formulas (dogfood 11 Dec) ─────────────────────────────────
// Swapping one preservative for another meant editing 14 formulas one by one. The Usage & History tab's
// "Replace in formulas…" swaps this ingredient for another in the formulas picked: each row keeps its amount,
// unit, role and notes; only ingredientId changes. Each save goes through updateFormulation, so versions, the
// audit trail and cloud sync (_proHook) work as for any edit. Formulas that are approved, released or waiting
// for review are listed but not changed (changing those needs a reason, one formula at a time), and so is a
// formula that already has the replacement.

// Why a formula is not changed by a bulk replace, or '' when it can be.
function _ingReplaceLockReason(f) {
  if (!f) return 'not found';
  const rv = (f.review && f.review.state) || '';
  if (rv === 'approved' || f.status === 'Approved') return 'approved';
  if (typeof flFormulaReleasedSync === 'function' && flFormulaReleasedSync(f.id)) return 'released';
  if (rv === 'sent' || f.status === 'Under Review') return 'in review';
  return '';
}

// The plan: which formulas containing oldId change, and which are skipped and why. Pure (reads only its
// arguments and _ingReplaceLockReason), so the modal and the save use the same rule.
//   will: [{ id, uid, name, status, rows: [index…], amount, unit }]
//   skip: [{ id, uid, name, status, amount, unit, reason }]
function _ingReplacePlan(oldId, newId, formulations) {
  const will = [], skip = [];
  (formulations || []).forEach(f => {
    const comp = (f && Array.isArray(f.composition)) ? f.composition : [];
    const rows = [];
    comp.forEach((c, i) => { if (c && c.ingredientId === oldId) rows.push(i); });
    if (!rows.length) return;
    const first = comp[rows[0]];
    const base = { id: f.id, uid: f.uid || '', name: f.name || '', status: f.status || '', amount: first.amount, unit: first.unit || '' };
    const lock = _ingReplaceLockReason(f);
    if (lock) { skip.push({ ...base, reason: lock }); return; }
    if (newId && newId !== oldId && comp.some(c => c && c.ingredientId === newId)) { skip.push({ ...base, reason: 'already has it' }); return; }
    will.push({ ...base, rows });
  });
  return { will, skip };
}

// "Replaced in 12 formulas; 2 skipped (approved)" / "…; 3 skipped (2 approved, 1 already has it)".
function _ingReplaceSummary(done, skipped) {
  let s = done ? `Replaced in ${done} formula${done === 1 ? '' : 's'}` : 'Nothing replaced';
  if (skipped && skipped.length) {
    const by = {};
    skipped.forEach(x => { by[x.reason] = (by[x.reason] || 0) + 1; });
    const keys = Object.keys(by);
    const why = keys.length === 1 ? keys[0] : keys.map(k => `${by[k]} ${k}`).join(', ');
    s += `; ${skipped.length} skipped (${why})`;
  }
  return s;
}

let _ingReplaceState = null;   // { oldId, newId, off: Set of formula ids the user unticked, amts: { formula id: new amount } }

// A formula's rows with the swap done, at the amount typed for it (DF-1222: a preservative goes in at its own level, and
// changing it afterwards made two versions of one swap). In a % formula the balance (q.s., else water) takes the
// difference. { composition, bal: { name, from, to } | null, total }.
function _ingReplaceComp(f, st) {
  const typed = st.amts ? parseFloat(st.amts[f.id]) : NaN;
  const comp = (f.composition || []).map(c => (c && c.ingredientId === st.oldId) ? { ...c, ingredientId: st.newId || c.ingredientId } : c);
  const out = { composition: comp, bal: null, total: null };
  const at = comp.findIndex((c, i) => c && (f.composition[i] || {}).ingredientId === st.oldId);
  if (at < 0 || !(typed > 0) || typed === parseFloat(comp[at].amount)) return out;
  const pct = c => c && /%/.test(String(c.unit || '')), was = parseFloat(comp[at].amount) || 0;
  comp[at] = { ...comp[at], amount: typed };
  const rows = () => comp.filter(c => c && (c.ingredientId || c.formulationId));
  if (!rows().every(pct)) return out;
  const water = c => { const g = c.ingredientId && (db.ingredients || []).find(x => x.id === c.ingredientId); return !!g && (String(g.cas || '').trim() === '7732-18-5' || /^(deionized |distilled |purified |di )?(water|aqua)\b/i.test(g.name || '')); };
  let b = comp.findIndex((c, i) => i !== at && c && c.role === 'Balance (q.s.)');
  if (b < 0) b = comp.findIndex((c, i) => i !== at && c && water(c));
  const from = b >= 0 ? parseFloat(comp[b].amount) : NaN, to = +(from + was - typed).toFixed(4);
  if (Number.isFinite(from) && to >= 0) {
    comp[b] = { ...comp[b], amount: to };
    const r = comp[b].ingredientId ? (db.ingredients || []).find(x => x.id === comp[b].ingredientId) : (db.formulations || []).find(x => x.id === comp[b].formulationId);
    out.bal = { name: (r && r.name) || 'Balance', from, to };
  }
  out.total = +rows().reduce((n, c) => n + (parseFloat(c.amount) || 0), 0).toFixed(4);
  return out;
}
// Ingredients that do the same job first: "Preservative" also finds "Preservative booster".
function _ingReplaceSameFn(ing, x) {
  const parts = i => String((i && i.function) || '').toLowerCase().split(/[|\/,;]/).map(t => t.replace(/\(.*?\)/g, '').trim()).filter(t => t.length > 2);
  const a = parts(ing), b = parts(x);
  return a.some(p => b.some(q => p === q || q.includes(p) || p.includes(q)));
}

// This ingredient's share of a formula's cost, in % (null = under 90% priced, or cost is hidden).
// Dogfood 11 Dec: a supplier raised a price and the Used In table showed amounts only, not which formulas it hurts.
function _ingCostShare(f, ingId) {
  if (typeof computeFormulationCost !== 'function') return null;
  let r; try { r = computeFormulationCost(f, null, 'kg'); } catch (_) { return null; }
  // A share of the priced cost; a formula priced under 90% would overstate it, so it shows none.
  if (!r || r.hidden || !(r.perKg > 0) || (r.missing && r.missing.length && !(r.coveragePct >= 90))) return null;
  const c = (r.breakdown || []).filter(b => b && b.row && b.row.ingredientId === ingId).reduce((n, b) => n + (Number(b.contribution) || 0), 0);
  return 100 * c / r.perKg;
}

function openIngReplaceInFormulasModal(oldId) {
  const ing = db.ingredients.find(x => x.id === oldId);
  if (!ing) return;
  if (Array.isArray(window.flMyCaps) && !window.flMyCaps.includes('formula.edit')) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.message.toast.c44ab91b4a", { defaultValue: "Your role can’t edit formulas." }) : ('Your role can’t edit formulas.'))); return; }
  _ingReplaceState = { oldId, newId: '', off: new Set(), amts: {} };
  const others = db.ingredients.filter(x => x && x.id !== oldId)
    .slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const opt = list => list.map(x => `<option value="${esc(x.id)}">${esc(x.name || x.uid || '')}${x.uid ? ' · ' + esc(x.uid) : ''}</option>`).join('');
  const same = others.filter(x => _ingReplaceSameFn(ing, x)), rest = others.filter(x => !same.includes(x));
  const fn = String(ing.function || '').split(/[|\/,;]/)[0].replace(/\(.*?\)/g, '').trim();
  const opts = same.length ? `<optgroup label="Same function">${opt(same)}</optgroup><optgroup label="Other ingredients">${opt(rest)}</optgroup>` : opt(rest);
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.c9763b36cf", { defaultValue: "Replace {{p0}} in formulas", p0: esc(ing.name || ing.uid || '') }) : (`Replace ${esc(ing.name || ing.uid || '')} in formulas`)), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.ecb83a8660", { defaultValue: "<div class=\"form-group\"> <label for=\"ing-rep-search\">Replace with</label> <input id=\"ing-rep-search\" type=\"search\" placeholder=\"Search ingredients\" autocomplete=\"off\" oninput=\"_ingReplaceFilter(this.value)\" /> <select id=\"ing-rep-new\" size=\"6\" style=\"width:100%;margin-top:6px\" onchange=\"_ingReplacePick(this.value)\">{{p0}}</select> {{p1}} </div> <div style=\"font-size:12.5px;color:var(--text-muted);margin:4px 0 8px\">Each formula gets one new version. If you change an amount, the balance or water takes the difference.</div> <div id=\"ing-rep-list\"></div>", p0: opts, p1: fn && !same.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.bc7dbfd9ad", { defaultValue: "<div style=\"font-size:12.5px;color:var(--text-muted);margin-top:4px\">Nothing else in your library is a {{p0}}. <a href=\"#\" onclick=\"event.preventDefault();_ingReplaceExamples('{{p1}}')\">See examples</a></div>", p0: esc(fn.toLowerCase()), p1: escJsAttr(fn) }) : (`<div style="font-size:12.5px;color:var(--text-muted);margin-top:4px">Nothing else in your library is a ${esc(fn.toLowerCase())}. <a href="#" onclick="event.preventDefault();_ingReplaceExamples('${escJsAttr(fn)}')">See examples</a></div>`)) : '' }) : (`
    <div class="form-group">
      <label for="ing-rep-search">Replace with</label>
      <input id="ing-rep-search" type="search" placeholder="Search ingredients" autocomplete="off" oninput="_ingReplaceFilter(this.value)" />
      <select id="ing-rep-new" size="6" style="width:100%;margin-top:6px" onchange="_ingReplacePick(this.value)">${opts}</select>
      ${fn && !same.length ? `<div style="font-size:12.5px;color:var(--text-muted);margin-top:4px">Nothing else in your library is a ${esc(fn.toLowerCase())}. <a href="#" onclick="event.preventDefault();_ingReplaceExamples('${escJsAttr(fn)}')">See examples</a></div>` : ''}
    </div>
    <div style="font-size:12.5px;color:var(--text-muted);margin:4px 0 8px">Each formula gets one new version. If you change an amount, the balance or water takes the difference.</div>
    <div id="ing-rep-list"></div>
  `)), _ingReplaceRun, 'mid', () => { _ingReplaceState = null; }, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.520a07646b", { defaultValue: "Replace" }) : ('Replace')));
  _ingReplaceRenderList();
  setTimeout(() => { const el = document.getElementById('ing-rep-search'); if (el) el.focus(); }, 30);
}

function _ingReplaceFilter(q) {
  const sel = document.getElementById('ing-rep-new');
  if (!sel) return;
  const t = String(q || '').toLowerCase().trim();
  Array.from(sel.options).forEach(o => { o.hidden = !!t && !o.textContent.toLowerCase().includes(t); });
  sel.querySelectorAll('optgroup').forEach(g => { g.hidden = Array.from(g.children).every(o => o.hidden); });
}
async function _ingReplaceExamples(fn) {
  if (typeof openIngredientExamplesPicker !== 'function') return;
  await openIngredientExamplesPicker();
  const el = document.getElementById('ing-ex-search');
  if (el) { el.value = fn; _ingExSetQuery(fn); }
}
// The typed amount: the cost, the balance and the total follow, without redrawing the box being typed in.
function _ingReplaceAmt(fid, v) {
  const st = _ingReplaceState;
  if (!st) return;
  st.amts[fid] = v;
  const c = document.getElementById('ing-rep-cost-' + fid), n = document.getElementById('ing-rep-note-' + fid);
  if (c) c.innerHTML = _ingReplaceCostHtml(fid, st);
  if (n) n.textContent = _ingReplaceNote(fid, st);
}
function _ingReplaceNote(fid, st) {
  const f = db.formulations.find(x => x.id === fid);
  if (!f || !st.newId) return '';
  const r = _ingReplaceComp(f, st);
  if (r.bal) return `${r.bal.name} ${r.bal.from} → ${r.bal.to}`;
  return r.total != null && Math.abs(r.total - 100) > 0.005 ? `Total ${r.total}%` : '';
}

function _ingReplacePick(newId) {
  if (!_ingReplaceState) return;
  _ingReplaceState.newId = newId || '';
  _ingReplaceRenderList();
}

function _ingReplaceToggle(fid, on) {
  if (!_ingReplaceState) return;
  if (on) _ingReplaceState.off.delete(fid); else _ingReplaceState.off.add(fid);
  _ingReplaceUpdateButton();
  const st = _ingReplaceState, all = document.querySelector('#ing-rep-list input[onchange^="_ingReplaceAll"]');
  if (all) all.checked = _ingReplacePlan(st.oldId, st.newId, db.formulations).will.every(p => !st.off.has(p.id));
}

function _ingReplaceRenderList() {
  const host = document.getElementById('ing-rep-list');
  const st = _ingReplaceState;
  if (!host || !st) return;
  const plan = _ingReplacePlan(st.oldId, st.newId, db.formulations);
  const row = (p, ok) => `<label style="display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;padding:5px 0;border-bottom:1px solid var(--border)${ok ? '' : ';opacity:.6'}">
      <input type="checkbox" style="width:auto;flex:0 0 auto;margin:0" ${ok && !st.off.has(p.id) ? 'checked' : ''} ${ok ? `onchange="_ingReplaceToggle('${escJsAttr(p.id)}', this.checked)"` : 'disabled'} />
      <span class="fl-val" translate="no" style="flex:0 0 auto;min-width:80px">${esc(p.uid)}</span>
      <span style="flex:1 1 150px;min-width:0">${esc(p.name)}</span>
      ${ok && st.newId && p.rows.length === 1 && p.amount != null && p.amount !== ''
        ? `<span id="ing-rep-note-${esc(p.id)}" translate="no" style="flex:0 1 auto;font-size:12px;color:var(--text-muted)">${esc(_ingReplaceNote(p.id, st))}</span>
      <span translate="no" style="flex:0 0 auto;white-space:nowrap"><input type="number" min="0" step="any" aria-label="New amount in ${esc(p.uid)}" value="${esc(String(st.amts[p.id] != null ? st.amts[p.id] : p.amount))}" oninput="_ingReplaceAmt('${escJsAttr(p.id)}', this.value)" style="width:76px;padding:3px 6px;text-align:right" /> ${esc(p.unit)}</span>`
        : `<span translate="no" style="flex:0 0 auto;white-space:nowrap">${p.amount != null && p.amount !== '' ? esc(String(p.amount)) + ' ' + esc(p.unit) : '—'}</span>`}
      ${ok ? `<span id="ing-rep-cost-${esc(p.id)}" style="flex:0 0 auto">${_ingReplaceCostHtml(p.id, st)}</span>` : ''}
      <span>${typeof statusBadge === 'function' ? statusBadge(p.status) : esc(p.status)}</span>
      ${ok ? '' : `<span style="font-size:12px;color:var(--text-muted)">Skipped: ${esc(p.reason)}</span>`}
    </label>`;
  const all = plan.will.map(p => ({ p, ok: true })).concat(plan.skip.map(p => ({ p, ok: false })))
    .sort((a, b) => String(a.p.uid).localeCompare(String(b.p.uid), undefined, { numeric: true }));
  // All / None (dogfood 11 Dec: every formula starts ticked, so swapping in 3 of 62 meant 59 unticks).
  const allOn = plan.will.length && plan.will.every(p => !st.off.has(p.id));
  const head = plan.will.length > 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.99f595ebdb", { defaultValue: "<label style=\"display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid var(--border);font-size:12.5px;color:var(--text-muted)\"> <input type=\"checkbox\" style=\"width:auto;flex:0 0 auto;margin:0\" {{p0}} onchange=\"_ingReplaceAll(this.checked)\" /> All <span style=\"flex:1\"></span>{{p1}}</label>", p0: allOn ? 'checked' : '', p1: st.newId ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.cbe4205c7f", { defaultValue: "Cost / kg now → after" }) : ('Cost / kg now → after')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.ui.var.19bfda61d6", { defaultValue: "Cost / kg" }) : ('Cost / kg')) }) : (`<label style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid var(--border);font-size:12.5px;color:var(--text-muted)">
      <input type="checkbox" style="width:auto;flex:0 0 auto;margin:0" ${allOn ? 'checked' : ''} onchange="_ingReplaceAll(this.checked)" /> All
      <span style="flex:1"></span>${st.newId ? 'Cost / kg now → after' : 'Cost / kg'}</label>`)) : '';
  host.innerHTML = all.length ? head + all.map(x => row(x.p, x.ok)).join('') : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.html.template.db98176988", { defaultValue: "<div style=\"color:var(--text-muted)\">No formulas use this ingredient.</div>" }) : ('<div style="color:var(--text-muted)">No formulas use this ingredient.</div>'));
  _ingReplaceUpdateButton(plan);
}

function _ingReplaceAll(on) {
  const st = _ingReplaceState;
  if (!st) return;
  st.off = on ? new Set() : new Set(_ingReplacePlan(st.oldId, st.newId, db.formulations).will.map(p => p.id));
  _ingReplaceRenderList();
}

// A formula's $/kg as it is and, once a replacement is picked, with it swapped in: the question a price rise asks.
function _ingReplaceCostHtml(fid, st) {
  if (typeof computeFormulationCost !== 'function' || typeof formatMoney !== 'function') return '';
  const f = db.formulations.find(x => x.id === fid);
  if (!f) return '';
  let now = null, after = null, ccy = 'USD', unpriced = false;
  try { const r = computeFormulationCost(f, null, 'kg'); now = r.nonePriced ? null : r.perKg; unpriced = !!r.nonePriced; ccy = r.currency || ccy; } catch (_) {}
  if (st.newId) try {
    const r = computeFormulationCost({ ...f, composition: _ingReplaceComp(f, st).composition }, null, 'kg');
    after = r.nonePriced ? null : r.perKg;
  } catch (_) {}
  if (unpriced && after == null) return '<span style="white-space:nowrap;font-size:12px;color:var(--text-muted)">no prices yet</span>';
  const m = v => (v == null || !isFinite(v)) ? '—' : formatMoney(v, ccy);
  if (!st.newId) return `<span translate="no" style="flex:0 0 auto;white-space:nowrap;font-size:12px;color:var(--text-muted)">${m(now)}</span>`;
  const d = (now != null && after != null && isFinite(now) && isFinite(after)) ? after - now : null;
  const col = d == null || Math.abs(d) < 0.005 ? 'var(--text-muted)' : d < 0 ? 'var(--dk-green-fg, #16a34a)' : 'var(--dk-red-fg, #dc2626)';
  return `<span translate="no" style="flex:0 0 auto;white-space:nowrap;font-size:12px"><span style="color:var(--text-muted)">${m(now)} →</span> <strong style="color:${col}">${m(after)}</strong></span>`;
}

function _ingReplaceUpdateButton(plan) {
  const st = _ingReplaceState;
  const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
  if (!st || !btn) return;
  plan = plan || _ingReplacePlan(st.oldId, st.newId, db.formulations);
  const n = plan.will.filter(p => !st.off.has(p.id)).length;
  btn.textContent = n ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.text.assigned.e06ec8b9ad", { defaultValue: "Replace in {{p0}} formula{{p1}}", p0: n, p1: n === 1 ? '' : 's' }) : (`Replace in ${n} formula${n === 1 ? '' : 's'}`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients.dialog.modal.520a07646b", { defaultValue: "Replace" }) : ('Replace'));
}

function _ingReplaceRun() {
  const st = _ingReplaceState;
  if (!st) return;
  if (!st.newId) { flRefuse('Pick the ingredient to replace it with.', 'ing-rep-search'); return false; }
  const oldIng = db.ingredients.find(x => x.id === st.oldId), newIng = db.ingredients.find(x => x.id === st.newId);
  if (!oldIng || !newIng) { flRefuse('That ingredient is no longer here.'); return false; }
  // The formulas as they are NOW (a pull may have landed while the dialog was open).
  const plan = _ingReplacePlan(st.oldId, st.newId, db.formulations);
  const picked = plan.will.filter(p => !st.off.has(p.id));
  if (!picked.length) { flRefuse('Tick at least one formula.'); return false; }
  const bad = picked.find(p => st.amts && st.amts[p.id] != null && !(parseFloat(st.amts[p.id]) > 0));
  if (bad) { flRefuse(`Enter an amount above 0 for ${bad.uid || bad.name}.`); return false; }
  const note = `Replaced ${oldIng.name || oldIng.uid} with ${newIng.name || newIng.uid}`;
  let done = 0;
  picked.forEach(p => {
    const f = db.formulations.find(x => x.id === p.id);
    if (!f) return;
    const comp = _ingReplaceComp(f, st).composition;
    try { if (updateFormulation(f.id, { composition: comp, versionNote: note })) done++; }
    catch (e) { console.warn('[replace in formulas]', e); }
  });
  _ingReplaceState = null;
  toast(_ingReplaceSummary(done, plan.skip), done ? 'success' : undefined);
  setTimeout(() => { renderIngredientDetail(st.oldId); if (typeof switchIngTab === 'function') switchIngTab('usage'); }, 0);
}
