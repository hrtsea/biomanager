var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// INGREDIENT FORM MODAL (extracted from ingredients.js)
// ------------------------------------------------------------
// The big openIngredientModal() flow + every helper it needs:
//   - PubChem auto-fill (name lookup, CAS validation, identifier
//     resolution, hazard/property extraction)
//   - Function / storage tag chips
//   - "Used in formulations" expand
//
// Triggered from "+ Add Ingredient" + every ✎ Edit button in the
// list, card, and detail views. Loaded AFTER ingredients.js in
// index.html so the script load order doesn't matter for function
// hoisting (all globals share the window namespace).
// ============================================================

// Set true by a "Save anyway?" confirm so the next save pass skips the soft
// duplicate-name gate. Reset on modal open + after a successful save.
let _igForceSave = false;

// ============================================================
// Collapsible form sections — keeps Add Ingredient feeling like a quick
// entry for typical chemicals (Name + CAS + SMILES + MW + density) while
// the long tail (Sourcing, Safety, Allergens, Cost, Custom Fields) stays
// one click away.
// ------------------------------------------------------------
// Defaults: Identification + Physical Properties expanded; everything
// else collapsed. User choices persist in localStorage so a chemist who
// always tracks allergens gets that section pre-open on subsequent
// visits.
// ============================================================
// v2 (build 31w): the everyday sections (Sourcing, Function & Storage, Cost)
// now open by default and sit right after Physical Properties; a fresh key so
// those defaults reach users whose v1 prefs had them collapsed.
const _ING_FORM_SECTIONS_LS = 'formlab_ing_form_sections_v2';
const _ING_FORM_SECTION_DEFAULTS = {
  'identification':       'expanded',
  'physical-properties':  'expanded',
  // Reactive groups (js/reactive.js): closed until used; an ingredient that has some opens on them.
  'reactive':             'collapsed',
  'sourcing':             'expanded',
  'function-storage':     'expanded',
  'structure':            'expanded',
  'safety':               'collapsed',
  'documents':            'collapsed',
  'allergens':            'collapsed',
  'cost':                 'expanded',
  // Expanded by default: custom fields feed theoretical-param formulas
  // (ing['NV %'], ing.solids, …), so the + Add field button must be visible
  // on first open. A user who collapses it keeps it collapsed (pref persists).
  'custom-fields':        'expanded',
};

// Class-aware default expansion — for classes where one of the long-tail
// generic sections is highly relevant, expand it by default so the user
// sees the field on first open. User toggles always win once saved in
// localStorage; these only apply when nothing has been saved for that
// key yet.
//
//   pigment    → Safety expanded   (many pigments have hazard codes —
//                                   carbon black, chromium oxide green)
//   extract    → Sourcing expanded (origin / supplier matter more for
//                                   botanicals / fermentation strains)
//   sequence   → Cost expanded     (peptides + oligos are expensive;
//                                   cost-per-mg tracking is the norm)
//   fragrance  → Allergens expanded (IFRA + 26 cosmetic allergens)
//   polymer    → Function & Storage (sensitivity to heat/moisture)
const _ING_CLASS_DEFAULT_OVERRIDES = {
  'pigment':   { 'safety':           'expanded' },
  'extract':   { 'sourcing':         'expanded' },
  'sequence':  { 'cost':             'expanded' },
  'fragrance': { 'allergens':        'expanded' },
  'polymer':   { 'function-storage': 'expanded' },
  'packaging': { 'sourcing': 'expanded', 'cost': 'expanded' },
};

function _ingSectionState(key, ingClass) {
  try {
    const saved = JSON.parse(localStorage.getItem(_ING_FORM_SECTIONS_LS) || '{}');
    if (typeof saved[key] === 'string') return saved[key];  // user choice wins
  } catch {}
  // Class-aware override applies only when nothing saved for this key.
  const classOverride = ingClass && _ING_CLASS_DEFAULT_OVERRIDES[ingClass]?.[key];
  return classOverride || _ING_FORM_SECTION_DEFAULTS[key] || 'expanded';
}

// CSS injected once per page load. Cheaper than a stylesheet edit and
// keeps the collapsible behavior self-contained — if this file is ever
// pulled, the rules go with it.
function _ensureIngFormSectionCss() {
  if (document.getElementById('ing-form-section-css')) return;
  const css = document.createElement('style');
  css.id = 'ing-form-section-css';
  css.textContent = `
    .form-section.ing-collapsible > .ing-section-h {
      cursor: pointer;
      user-select: none;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .form-section.ing-collapsible > .ing-section-h .sec-caret {
      font-size: 11px;
      color: var(--text-muted);
      transition: transform 0.15s ease;
      display: inline-block;
      width: 12px;
      text-align: center;
    }
    .form-section.ing-collapsible.collapsed > .ing-section-h .sec-caret {
      transform: rotate(-90deg);
    }
    .form-section.ing-collapsible.collapsed > *:not(.ing-section-h) {
      display: none;
    }
  `;
  document.head.appendChild(css);
}

function toggleIngFormSection(key, headerEl) {
  const sec = headerEl.closest('.form-section');
  if (!sec) return;
  const collapsed = sec.classList.toggle('collapsed');
  try {
    const saved = JSON.parse(localStorage.getItem(_ING_FORM_SECTIONS_LS) || '{}');
    saved[key] = collapsed ? 'collapsed' : 'expanded';
    localStorage.setItem(_ING_FORM_SECTIONS_LS, JSON.stringify(saved));
  } catch {}
}

// Apply the saved/default collapse state to every section in the form
// after the modal has rendered. Called from openIngredientModal's post-
// mount setTimeout so the DOM is settled. The current ingredientClass
// is threaded through so the class-aware overrides apply at first open
// (e.g. Safety pre-expanded for pigments).
function _applyIngFormSectionStates(ingClass) {
  document.querySelectorAll('.form-section.ing-collapsible').forEach(sec => {
    const key = sec.getAttribute('data-ing-section');
    if (!key) return;
    if (_ingSectionState(key, ingClass) === 'collapsed') sec.classList.add('collapsed');
    else sec.classList.remove('collapsed');
  });
}

// Mass-toggle helpers — wired to the "Expand all · Collapse all" row at
// the top of the form. Collapse-all leaves Identification expanded so
// the required Name field stays visible and the form can't be saved in
// a half-hidden state.
function expandAllIngFormSections() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(_ING_FORM_SECTIONS_LS) || '{}'); } catch {}
  document.querySelectorAll('.form-section.ing-collapsible').forEach(sec => {
    sec.classList.remove('collapsed');
    const key = sec.getAttribute('data-ing-section');
    if (key) saved[key] = 'expanded';
  });
  try { localStorage.setItem(_ING_FORM_SECTIONS_LS, JSON.stringify(saved)); } catch {}
}

function collapseAllIngFormSections() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(_ING_FORM_SECTIONS_LS) || '{}'); } catch {}
  document.querySelectorAll('.form-section.ing-collapsible').forEach(sec => {
    const key = sec.getAttribute('data-ing-section');
    // Identification stays expanded — has the required Name field;
    // collapsing it would let the user submit a half-hidden form.
    if (key === 'identification') {
      sec.classList.remove('collapsed');
      if (key) saved[key] = 'expanded';
      return;
    }
    sec.classList.add('collapsed');
    if (key) saved[key] = 'collapsed';
  });
  try { localStorage.setItem(_ING_FORM_SECTIONS_LS, JSON.stringify(saved)); } catch {}
}

// Tiny helper for the section header markup — keeps the 8 call sites
// consistent and the caret + onclick wired identically everywhere.
function _ingSectionHeader(title, key, actionHtml) {
  // actionHtml: a control at the header's right end, reachable while the section is collapsed (Look up in USDA, 61h).
  return `<h3 class="ing-section-h${actionHtml ? ' has-action' : ''}" onclick="toggleIngFormSection('${key}', this)"><span class="sec-caret" aria-hidden="true"><span class="fl-tri fl-tri-down"></span></span>${title}${actionHtml ? `<span class="ing-section-action" onclick="event.stopPropagation()">${actionHtml}</span>` : ''}</h3>`;
}

// Scan the library for ingredients that share an InChIKey with the one
// just computed. Surfaces the result as an inline yellow banner under
// the SMILES row — non-blocking, just a "hey this might be a dup".
//
// Two granularities:
//   - Full 27-char match    → identical molecule (different supplier?)
//   - 14-char prefix match  → same connectivity (different stereo / salt)
//
// Called from renderStructureFromSmiles() after the key is stamped into
// the hidden input. _currentEditIngId is excluded from the scan so editing
// an ingredient that already has the key doesn't flag itself.
function _flagDuplicateInChIKey(key) {
  const banner = document.getElementById('f-inchikey-dup');
  if (!banner || !key) return;
  const norm = String(key).toUpperCase();
  const prefix = norm.slice(0, 14);
  const matches = (db.ingredients || []).filter(i =>
    i && !i._trashed
      && i.id !== _currentEditIngId
      && i.inchiKey
      && String(i.inchiKey).toUpperCase().startsWith(prefix)
  );
  if (!matches.length) { banner.style.display = 'none'; banner.innerHTML = ''; return; }
  const exact = matches.filter(i => String(i.inchiKey).toUpperCase() === norm);
  const link = (i) => `<a href="#" onclick="event.preventDefault();navigate('ingredient-detail','${i.id}')" style="color:var(--dk-amber-fg, #92400e);font-weight:600;text-decoration:underline">${esc(i.name)}</a>`;
  const list = matches.slice(0, 3).map(link).join(', ') + (matches.length > 3 ? ` <span style="color:var(--dk-amber-fg, #92400e)">${flMsg('ui.ingf.dup_more', { p0: matches.length - 3 }, "+ {{p0}} more")}</span>` : '');
  const headline = exact.length
    ? flMsg('ui.ingf.dup_exact', null, "⚠ Identical molecule already in the library — possible duplicate of")
    : flMsg('ui.ingf.dup_hash', null, "⚠ Same connectivity hash (different stereo or salt form) — see");
  banner.style.display = '';
  banner.innerHTML = `${headline} ${list}`;
}

// ============================================================
// Tier I + II: class-aware form rules
// ------------------------------------------------------------
// Which class-specific rows are relevant to each class. Empty string
// (auto-detect) and 'mixture' both show everything that might apply,
// since we can't infer. Each value is a set of `data-class-row`
// attributes that should remain visible.
// ============================================================
const _ING_CLASS_RELEVANT_ROWS = {
  // Auto-detect (no class yet): just the structure. Panels that already hold
  // data are added per ingredient in _onIngClassChange (_ingClassRowsWithData).
  '':              new Set(['smiles']),
  'small-molecule': new Set(['smiles']),
  'surfactant':    new Set(['smiles', 'surfactant']),
  'polymer':       new Set(['smiles', 'polymer']),
  'pigment':       new Set(['smiles', 'pigment']),
  'fragrance':     new Set(['smiles', 'fragrance']),
  'extract':       new Set(['taxon', 'extract']),
  'sequence':      new Set(['sequence', 'seqDetails', 'taxon']),
  'mixture':       new Set(['smiles', 'mixture']),
  // Packaging (6 Dec): no structure; its own panel only.
  'packaging':     new Set(['packaging']),
};

// Per-class accent palette for the form's soft-themed property
// panels. Lives in js/ingredient-classes.js (loaded before this
// file) so the detail view (ingredients.js) reads from the same
// source — no risk of the two surfaces drifting out of sync if a
// future edit only touches one.
const _ING_PANEL_THEME = _ING_CLASS_THEME;

// Per-class copy for the Molecular Structure section. When SMILES isn't
// the canonical representation for a class, we still keep the row (it's
// optional) but soften the language so users don't think they're failing
// a required step.
const _ING_SMILES_COPY = {
  '':              { label: flMsg('ui.ingf.smiles_mol', null, "Molecular Structure"),          hint: '',                                                  help: '' },
  'small-molecule': { label: flMsg('ui.ingf.smiles_mol', null, "Molecular Structure"),         hint: flMsg('ui.ingf.smiles_hint_smiles', null, "— SMILES, InChI, or fetch from PubChem"),            help: '' },
  'surfactant':    { label: flMsg('ui.ingf.smiles_mol', null, "Molecular Structure"),          hint: flMsg('ui.ingf.smiles_hint_headline', null, "— SMILES of the headline molecule, if defined"),     help: flMsg('ui.ingf.smiles_help_surfactant', null, "Many surfactants are mixtures; the HLB / charge / CMC panel above carries the practical properties.") },
  'polymer':       { label: flMsg('ui.ingf.smiles_monomer', null, "Monomer Structure"),            hint: flMsg('ui.ingf.smiles_hint_repeat', null, "— SMILES of the repeating unit, if useful"),         help: flMsg('ui.ingf.smiles_help_polymer', null, "Full polymer structure isn't captured by SMILES; the Mn / Mw / backbone panel above is what most users actually rely on.") },
  'pigment':       { label: flMsg('ui.ingf.smiles_mol', null, "Molecular Structure"),          hint: flMsg('ui.ingf.smiles_hint_pigment', null, "— SMILES, or leave blank for inorganic pigments"),   help: flMsg('ui.ingf.smiles_help_pigment', null, "For inorganic pigments (TiO₂, Iron Oxides) the Color Index / hex / particle-size panel above is more useful than SMILES.") },
  'fragrance':     { label: flMsg('ui.ingf.smiles_mol', null, "Molecular Structure"),          hint: flMsg('ui.ingf.smiles_hint_headline', null, "— SMILES of the headline molecule, if defined"),     help: flMsg('ui.ingf.smiles_help_fragrance', null, "Most fragrances are blends; the olfactive-family / note / IFRA panel above is the canonical description.") },
  'extract':       { label: flMsg('ui.ingf.smiles_optional', null, "Structure (optional)"),         hint: flMsg('ui.ingf.smiles_hint_extract', null, "— extracts are mixtures, SMILES rarely applies"),    help: flMsg('ui.ingf.smiles_help_extract', null, "Leave blank — record the plant part, extraction method, and active marker above instead.") },
  'sequence':      { label: flMsg('ui.ingf.smiles_optional', null, "Structure (optional)"),         hint: flMsg('ui.ingf.smiles_hint_sequence', null, "— the sequence above is the canonical structure"),   help: flMsg('ui.ingf.smiles_help_sequence', null, "SMILES for peptides is huge and not human-readable; the sequence field above defines the molecule.") },
  'packaging':     { label: flMsg('ui.ingf.smiles_optional', null, "Structure (optional)"),         hint: flMsg('ui.ingf.smiles_hint_packaging', null, "— packaging has no molecular structure"),            help: '' },
  'mixture':       { label: flMsg('ui.ingf.smiles_headline_optional', null, "Headline Structure (optional)"),hint: flMsg('ui.ingf.smiles_hint_component', null, "— SMILES of one representative component"),           help: flMsg('ui.ingf.smiles_help_mixture', null, "Mixtures don't have a single structure; record components in the Composition panel above.") },
};

// Keyword heuristics for class auto-detection from a PubChem Title.
// Order = priority — first match wins. The patterns are conservative;
// when nothing matches we leave the user at the default (small-molecule)
// rather than guessing.
//
// Notes on ordering:
//   - Pigment goes first because Color Index designations are
//     unambiguous and beat any chemistry pattern below.
//   - Surfactant beats polymer because PEG-N + fatty-acid names
//     ("PEG-100 stearate") are surfactants even though they contain
//     polymer markers.
//   - Polymer's "polyethylene glycol N" pattern catches the bare
//     polymer ("Polyethylene glycol 400") without stealing surfactants.
const _CLASS_DETECT_RULES = [
  { cls: 'pigment',    test: /\bc\.?\s*i\.?\s*(?:pigment|acid|direct|basic|reactive|disperse|solvent|vat|sulfur)\b|color index|fd&c|d&c|\bpigment (?:red|blue|yellow|green|white|black|orange|violet|brown)\b|titanium dioxide|iron oxide(?: yellow| red| black| brown)?|carbon black|ultramarine|mica\b|prussian blue|chromium oxide green/i },
  { cls: 'sequence',   test: /\b(?:peptide|oligonucleotide|oligo[\s-]?dna|sirna|mirna|shrna|antisense|aptamer)\b/i },
  { cls: 'surfactant', test: /\b(?:polysorbate|tween[\s-]?\d+|sorbitan (?:mono|tri)|brij[\s-]?\d+|triton\s*x[\s-]?\d+|sodium (?:lauryl|laureth|cetearyl|cocoyl|myreth|coco) sulfate|sodium dodecyl sulfate|cocamidopropyl|cocamide|alkyl(?:benzene)? sulfonate|olefin sulfonate|cetrimonium|behentrimonium|stearalkonium|decyl glucoside|lauryl glucoside|coco[\s-]?glucoside|sodium (?:stearate|oleate|cocoate)|sulfosuccinate|peg[\s-]?\d+\s+(?:laurate|stearate|oleate|palmitate|isostearate|behenate|caprate|caprylate|cocoate|dilaurate|distearate|dioleate|hydrogenated))\b/i },
  { cls: 'polymer',    test: /\b(?:polymer|copolymer|polyvinyl(?:pyrrolidone)?|polyacryl(?:ate|amide|ic)|polyethyleneimine|polypropylene glycol|polyethylene glycol\s*\d+|polyethylene oxide|cellulose(?:\s|$)|carbomer|hydroxypropyl(?:methyl)? cellulose|hydroxyethyl cellulose|carboxymethyl cellulose|xanthan gum|guar gum|chitosan|alginate|carrageenan|hyaluronic acid|hyaluronan|dextran|silicone(?:\s|$)|dimethicone|cyclomethicone|polyurethane|polyamide|polyester|peg-\d+(?!\s+\w)|poly\([a-z])/i },
  { cls: 'extract',    test: /\b(?:extract|hydrolate|hydrosol|essential oil|distillate|essence|tincture|botanical)\b/i },
  { cls: 'fragrance',  test: /\b(?:fragrance|perfume|parfum|odorant)\b/i },
];

// PVP K-value → average Mw table (Fikentscher K-values are the standard
// industrial spec for poly(vinylpyrrolidone) grades). Values from BASF
// Kollidon technical literature, rounded to 2 sig figs.
const _PVP_KVALUE_MW = {
  12: 4000, 15: 8000, 17: 9000, 25: 25000, 30: 50000, 60: 400000, 90: 1300000,
};

// Common commercial surfactants → HLB (Griffin scale, hydrophile-
// lipophile balance, 0–20). Values from ICI / Croda / Sigma technical
// data sheets and the standard surfactant references. Match is
// performed against a normalized form of the ingredient name (lower-
// cased, common punctuation stripped). Keep keys lowercase + minimal.
const _SURFACTANT_HLB = {
  // Polysorbate / Tween (sorbitan + PEG fatty-acid esters)
  'polysorbate 20':            16.7, 'tween 20':  16.7,
  'polysorbate 21':            13.3, 'tween 21':  13.3,
  'polysorbate 40':            15.6, 'tween 40':  15.6,
  'polysorbate 60':            14.9, 'tween 60':  14.9,
  'polysorbate 61':            9.6,  'tween 61':  9.6,
  'polysorbate 65':            10.5, 'tween 65':  10.5,
  'polysorbate 80':            15.0, 'tween 80':  15.0,
  'polysorbate 81':            10.0, 'tween 81':  10.0,
  'polysorbate 85':            11.0, 'tween 85':  11.0,
  // Span / sorbitan esters (no PEG)
  'sorbitan monolaurate':      8.6,  'span 20':   8.6,
  'sorbitan monopalmitate':    6.7,  'span 40':   6.7,
  'sorbitan monostearate':     4.7,  'span 60':   4.7,
  'sorbitan tristearate':      2.1,  'span 65':   2.1,
  'sorbitan monooleate':       4.3,  'span 80':   4.3,
  'sorbitan trioleate':        1.8,  'span 85':   1.8,
  // Brij (PEG ether)
  'brij 30':  9.7, 'brij 35': 16.9, 'brij 52':  5.3,  'brij 56': 12.9,
  'brij 58': 15.7, 'brij 72':  4.9, 'brij 76': 12.4,  'brij 78': 15.3,
  'brij 92':  4.9, 'brij 96': 12.4, 'brij 97': 12.4,  'brij 98': 15.3,
  // Triton (alkyl-aryl-PEG)
  'triton x-100': 13.5, 'triton x-114': 12.4, 'triton x-405': 17.9,
  'triton n-101': 13.4, 'triton x-45':   9.8,
  // Anionic — sulfates / sulfosuccinates
  'sodium lauryl sulfate':     40,
  'sls':                       40,
  'sodium dodecyl sulfate':    40,
  'sds':                       40,
  'sodium laureth sulfate':    20,  'sles':       20,
  'sodium dioctyl sulfosuccinate': 32, 'aerosol ot': 32,
  // Nonionic — alkyl glucosides
  'decyl glucoside':           11.6,
  'lauryl glucoside':          12.6,
  'coco glucoside':            12.0,
  // Amphoteric — betaines
  'cocamidopropyl betaine':    12.0,
  'cocamide dea':              13.6,
  'cocamide mea':              13.0,
  // Cationic
  'cetrimonium chloride':      15.8, 'ctac':       15.8,
  'cetrimonium bromide':       15.8, 'ctab':       15.8,
  'behentrimonium chloride':   15.5,
  'stearalkonium chloride':    15.0,
  // PEG fatty-acid esters (surfactant grade; distinct from PEG polymer)
  'peg-100 stearate':          18.8,
  'peg-40 stearate':           16.9,
  'peg-40 hydrogenated castor oil': 14.5,
  'peg-60 hydrogenated castor oil': 14.0,
  // Lecithin / phospholipids
  'lecithin':                  8.0,
  'soy lecithin':              8.0,
  'phosphatidylcholine':       8.0,
};

// Best-effort match: try the lowercased name, then strip punctuation
// (commas, dots, parens) and try again. Returns the HLB or null.
function _detectSurfactantHlbFromName(name) {
  if (!name || typeof name !== 'string') return null;
  const tries = new Set();
  const lc = name.toLowerCase().trim();
  tries.add(lc);
  // Strip trailing parenthesized supplier qualifiers — "Tween 20 (Sigma)"
  tries.add(lc.replace(/\s*\([^)]*\)\s*$/, '').trim());
  // Strip punctuation entirely
  tries.add(lc.replace(/[,.()]/g, ' ').replace(/\s+/g, ' ').trim());
  // Replace hyphens with spaces — INCI names on supplier sheets and CSV
  // imports very commonly write "Polysorbate-80" / "Tween-20" instead
  // of with a space. Table keys use the spaced form, so a hyphen-to-
  // space pass catches the direct lookup. (Doesn't break "triton x-100"
  // because its table key already includes the hyphen — the original
  // `lc` try still hits it.)
  tries.add(lc.replace(/[-–—]/g, ' ').replace(/\s+/g, ' ').trim());
  for (const k of tries) {
    if (_SURFACTANT_HLB[k] != null) return _SURFACTANT_HLB[k];
  }
  // Substring match (less precise): scan for any known surfactant
  // name appearing as a whole word in the ingredient name. Useful for
  // "Tween 20 USP-Sigma" style local labels. Spaces + hyphens in the
  // table key become `[\s\-]+` so the regex matches "Polysorbate-80"
  // and "Sigma Tween-20 USP" alongside the spaced canonical forms.
  //
  // 3-4 char abbreviations (SDS / SLS / SLES / CTAB / CTAC) get a
  // stricter rule: they only match when written ALL-CAPS as a standalone
  // word. The case-sensitive constraint stops "sds" inside "subsidies"
  // and other accidental mixed-case substrings from false-positiving.
  for (const k of Object.keys(_SURFACTANT_HLB)) {
    if (k.length >= 6) {
      const rxPattern = k
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/[\s-]+/g, '[\\s\\-]+');
      const rx = new RegExp(`\\b${rxPattern}\\b`, 'i');
      if (rx.test(name)) return _SURFACTANT_HLB[k];
    } else if (/^[a-z]+$/.test(k)) {
      const rx = new RegExp(`\\b${k.toUpperCase()}\\b`);  // case-SENSITIVE
      if (rx.test(name)) return _SURFACTANT_HLB[k];
    }
  }
  return null;
}

// Fire surfactant-HLB auto-extract from the live form. Same shape as
// the polymer Mn extractor: fills only if blank, surfaces a chip with
// Undo + dismiss.
function _autoExtractSurfactantHlbNow() {
  const hlbEl = document.getElementById('f-surfd-hlb');
  if (!hlbEl || hlbEl.value) return;
  const nameEl = document.getElementById('f-name');
  const chemEl = document.getElementById('f-chemname');
  const name = (chemEl?.value || nameEl?.value || '').trim();
  if (!name) return;
  const hlb = _detectSurfactantHlbFromName(name);
  if (hlb == null) return;
  hlbEl.value = hlb;
  const old = document.getElementById('surfd-hlb-hint'); if (old) old.remove();
  const hint = document.createElement('div');
  hint.id = 'surfd-hlb-hint';
  hint.style.cssText = 'font-size:11px;color:var(--dk-green-fg, #16a34a);margin-top:3px;display:flex;align-items:center;gap:6px';
  hint.innerHTML = `<span>${flMsg('ui.ingf.hlb_from_table', { p0: hlb }, "✓ HLB {{p0}} from lookup table")}</span><a href="#" onclick="event.preventDefault();document.getElementById('f-surfd-hlb').value='';this.parentElement.remove()" style="color:var(--primary);text-decoration:none">${flMsg('ui.test.undo', null, "Undo")}</a><span onclick="this.parentElement.remove()" style="cursor:pointer;color:var(--dk-text-3, #475569);font-weight:700" title="${flMsg('ui.test.dismiss', null, "Dismiss")}">×</span>`;
  hlbEl.parentElement.appendChild(hint);
}

// Try to extract a polymer's Mn (or Mw — these are close for narrow-PDI
// commercial grades) from the ingredient name. Returns null when the
// name doesn't match a known pattern — we never guess.
//
// Patterns handled:
//   "Polyethylene glycol 400", "PEG 400", "PEG-400"   → 400
//   "Polypropylene glycol 1000", "PPG 1000"           → 1000
//   "Polyethylene oxide 8000"                         → 8000
//   "PVP K-30", "PVP K30", "Povidone K-30"            → 50000 (lookup)
//   "Polyethylene glycol 4000"                        → 4000
//
// Skipped on purpose (ambiguous): bare "PEG-8" / "PEG-100" without a
// "stearate"/"laurate" qualifier — in cosmetics these are EO-unit counts,
// in pharma the same string is a literal MW. Without disambiguation, we
// don't fill.
function _detectPolymerMnFromName(name) {
  if (!name || typeof name !== 'string') return null;
  // A "PEG-N stearate / laurate / etc." name is a surfactant, not a
  // pure polymer — refuse to extract Mn so the class auto-detect
  // (or a manual fix) can route it correctly. Belt-and-braces: even
  // though _onIngClassChange gates us on cls === 'polymer', a user
  // could mis-class a PEG ester as polymer and we shouldn't reward it
  // with a wrong Mn.
  //
  // The fatty-acid suffix half drops the leading `\b` because INCI
  // names routinely fuse them onto degree-of-esterification prefixes
  // (Monolaurate, Distearate, Trioleate, Tetrastearate, Pentaerythrityl
  // Tetrastearate — no word boundary before "stearate" / "laurate" /
  // "oleate" in any of those). Word boundary at the END still matters
  // so we don't catch "stearic" or accidental substrings.
  if (/\b(?:hydrogenated|sulfate|sulfonate|phosphate)\b/i.test(name) ||
      /(?:stearate|laurate|oleate|palmitate|isostearate|behenate|caprate|caprylate|cocoate)\b/i.test(name)) {
    return null;
  }
  // 1. PEG / PPG / PEO / PolyN glycol with explicit MW in name
  // Match the polymer prefix + optional separator + number. Capture
  // every digit (not a {3,7} window) so an 8-or-more-digit typo like
  // "PEG-50000000" reads as 50_000_000 and trips the upper bound check
  // → null, instead of silently truncating to 5_000_000.
  const mwMatch = name.match(/\b(?:polyethylene\s+glycol|polypropylene\s+glycol|polyethylene\s+oxide|polypropylene\s+oxide|peg|ppg|peo|ppo)\b[\s\-#=:]*\(?(\d+)\)?/i);
  if (mwMatch) {
    const v = parseInt(mwMatch[1], 10);
    if (v >= 100 && v <= 5_000_000) return v;
  }
  // 2. PVP / Povidone with K-value
  const kvMatch = name.match(/\b(?:pvp|povidone|kollidon)\b[\s\-#]*k[\s\-#]*(\d{1,2})\b/i);
  if (kvMatch) {
    const k = parseInt(kvMatch[1], 10);
    if (_PVP_KVALUE_MW[k]) return _PVP_KVALUE_MW[k];
  }
  return null;
}

// Fire polymer-Mn auto-extract from the live form. Only fills f-pd-mn
// when it's currently blank; surfaces a small "auto-extracted" chip
// under the Mn field with a × dismiss.
function _autoExtractPolymerMnNow() {
  const mnEl = document.getElementById('f-pd-mn');
  if (!mnEl || mnEl.value) return;  // panel not mounted or already filled
  const nameEl = document.getElementById('f-name');
  const chemEl = document.getElementById('f-chemname');
  const name = (chemEl?.value || nameEl?.value || '').trim();
  if (!name) return;
  const mn = _detectPolymerMnFromName(name);
  if (mn == null) return;
  mnEl.value = mn;
  // Tiny inline status hint — re-uses an ad-hoc div appended after the
  // Mn input. Idempotent: removes any previous one before adding.
  const old = document.getElementById('pd-mn-hint'); if (old) old.remove();
  const hint = document.createElement('div');
  hint.id = 'pd-mn-hint';
  hint.style.cssText = 'font-size:11px;color:var(--dk-green-fg, #16a34a);margin-top:3px;display:flex;align-items:center;gap:6px';
  hint.innerHTML = `<span>${flMsg('ui.ingf.mn_from_name', { p0: mn.toLocaleString() }, "✓ {{p0}} g/mol from name")}</span><a href="#" onclick="event.preventDefault();document.getElementById('f-pd-mn').value='';this.parentElement.remove()" style="color:var(--primary);text-decoration:none">${flMsg('ui.test.undo', null, "Undo")}</a><span onclick="this.parentElement.remove()" style="cursor:pointer;color:var(--dk-text-3, #475569);font-weight:700" title="${flMsg('ui.test.dismiss', null, "Dismiss")}">×</span>`;
  mnEl.parentElement.appendChild(hint);
}

// Live inline preview for the Repeat-unit SMILES field — renders the typed
// SMILES as [ structure ]ₙ right under the field via local RDKit, so the user
// sees it WITHOUT saving (the read-view preview only updates on save). Empty
// field → clears the preview (so removing the SMILES visibly takes effect).
async function _renderPolyFieldPreview() {
  const inp = document.getElementById('f-pd-smiles');
  const box = document.getElementById('f-pd-smiles-preview');
  if (!box) return;
  const smi = (inp?.value || '').trim();
  if (!smi) { box.innerHTML = ''; return; }
  if (typeof renderSmilesToSvg !== 'function') { box.innerHTML = flMsg('ui.ingf.rdkit_missing', null, "RDKit not loaded — the structure will draw after you save."); return; }
  box.innerHTML = flMsg('ui.ingf.rendering', null, "Rendering…");
  try {
    const svg = await renderSmilesToSvg(smi, { width: 130, height: 50 });
    if (!svg) { box.innerHTML = flMsg('ui.ingf.smiles_parse_tip', null, "Couldn’t parse that SMILES — check the syntax (use * for chain ends)."); return; }
    box.innerHTML = `<span style="display:inline-flex;align-items:center;gap:2px;font-family:ui-monospace,monospace;color:var(--dk-orange-fg, #c2410c);background:var(--dk-orange-bg, #fff7ed);border:1px solid var(--dk-orange-line, #fed7aa);border-radius:6px;padding:3px 9px"><span style="font-size:20px;font-weight:300;line-height:1">[</span><span class="fpd-prev-svg" style="display:inline-flex;align-items:center"></span><span style="font-size:20px;font-weight:300;line-height:1">]</span><sub style="font-style:italic;font-size:10px;margin-left:-1px">n</sub></span>`;
    const slot = box.querySelector('.fpd-prev-svg');
    if (slot) { slot.innerHTML = svg; const s = slot.querySelector('svg'); if (s) { s.style.maxHeight = '46px'; s.style.width = 'auto'; s.style.height = 'auto'; } }
  } catch (_) { box.innerHTML = flMsg('ui.ingf.smiles_parse', null, "Couldn’t parse that SMILES."); }
}

// "from monomer" helper — convert a vinyl monomer SMILES into its *…* repeat
// unit (opens the C=C double bond). Covers the common vinyl cases; complex /
// condensation monomers can't be auto-derived (returns '' → toast). The result
// is validated implicitly by _renderPolyFieldPreview, which shows a parse error
// if it's off.
function _monomerToRepeat(smi) {
  smi = (smi || '').trim();
  if (!smi) return '';
  if (smi.includes('*')) return smi;          // already a repeat unit
  const m = smi.match(/^C=C(.*)$/i);          // leading vinyl double bond
  if (!m) return '';
  const rest = m[1];
  if (rest === '') return '*CC*';             // ethylene
  if (rest.startsWith('(')) {                 // 1,1-disubstituted: (A)B… → *CC(A)(B…)*
    let depth = 0, i = 0;
    for (; i < rest.length; i++) { if (rest[i] === '(') depth++; else if (rest[i] === ')') { depth--; if (depth === 0) { i++; break; } } }
    return `*CC${rest.slice(0, i)}(${rest.slice(i)})*`;
  }
  return `*CC(${rest})*`;                      // mono-substituted: X → *CC(X)*
}

function _polyFromMonomer() {
  const inp = document.getElementById('f-pd-smiles');
  if (!inp) return;
  const raw = (inp.value || '').trim();
  if (!raw) { if (typeof toast === 'function') toast(flMsg('ui.ingf.monomer_first', null, "Type a vinyl monomer SMILES first (e.g. C=Cc1ccccc1 for styrene), then click “from monomer”.")); return; }
  const repeat = _monomerToRepeat(raw);
  if (!repeat) { if (typeof toast === 'function') toast(flMsg('ui.ingf.monomer_simple', null, "Only simple vinyl monomers (C=C…) auto-convert. Enter the *…* repeat unit manually for this one.")); return; }
  inp.value = repeat;
  _renderPolyFieldPreview();
}

function _detectClassFromText(title) {
  if (!title || typeof title !== 'string') return null;
  for (const rule of _CLASS_DETECT_RULES) {
    if (rule.test.test(title)) return rule.cls;
  }
  return null;
}

// Apply or hint a detected class against the live form. Two cases:
//   1. Current class is at default ('' or 'small-molecule') and the
//      detection differs → auto-apply, show a green ✓ chip with Undo.
//   2. Current class is something else → never overwrite; show a quiet
//      "PubChem suggests: X" hint with one-click Apply.
// In both cases the chip has × to dismiss.
function _suggestIngClass(detected, sourceLabel) {
  const sel = document.getElementById('f-ingclass');
  const hint = document.getElementById('ingclass-hint');
  if (!sel || !hint || !detected) return;
  const current = (sel.value || '').trim();
  // "Default" = the user hasn't committed to a class. A deliberate pick — INCLUDING
  // an explicit "small-molecule" — sets data-user-set (also present when editing a
  // saved ingredient that already has a class), and must NOT be auto-overwritten;
  // it only gets the non-destructive "suggests: X / Apply" hint below.
  const userSet = sel.dataset.userSet === '1';
  const isDefault = !userSet && (!current || current === 'small-molecule');
  if (detected === current) return;                // already matches <span class="fl-ar fl-ar-e"></span> no noise

  if (isDefault && detected !== 'small-molecule') {
    sel.value = detected;
    if (typeof _onIngClassChange === 'function') _onIngClassChange(detected);
    hint.innerHTML = `
      <span style="color:var(--dk-green-fg, #16a34a)">${flMsg('ui.ingf.class_set', { p0: esc(detected), p1: esc(sourceLabel || 'PubChem') }, "✓ Class set to <strong>{{p0}}</strong> from {{p1}}")}</span>
      <a href="#" onclick="event.preventDefault();_revertIngClassDetection()" style="color:var(--primary);margin-left:8px;text-decoration:none">${flMsg('ui.test.undo', null, "Undo")}</a>
      <span onclick="this.parentElement.style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);margin-left:8px;font-weight:700;user-select:none" title="${flMsg('ui.test.dismiss', null, "Dismiss")}">×</span>
    `;
    hint.style.display = '';
  } else if (current && current !== detected) {
    hint.innerHTML = `
      <span style="color:var(--dk-text-3, #475569)">${flMsg('ui.ingf.class_suggests', { p0: esc(sourceLabel || 'PubChem'), p1: esc(detected) }, "{{p0}} suggests: <strong>{{p1}}</strong>")}</span>
      <a href="#" onclick="event.preventDefault();_applyIngClassNow('${escJsAttr(detected)}')" style="color:var(--primary);margin-left:8px;text-decoration:none">${flMsg('ui.ingf.class_apply', null, "Apply")}</a>
      <span onclick="this.parentElement.style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);margin-left:8px;font-weight:700;user-select:none" title="${flMsg('ui.test.dismiss', null, "Dismiss")}">×</span>
    `;
    hint.style.display = '';
  }
}

// Called when a PubChem lookup SUCCEEDS but no specialized class matched
// (e.g. "Water", "Glycerin" — plain small molecules). Without this the
// class silently stays at the default and the user sees nothing happen,
// which reads as "auto-detect is broken." So we confirm "Small molecule"
// with feedback. Only acts when the class is still at its default — never
// downgrades a class the user (or a prior detection) already set, since
// plenty of polymers/surfactants have names that don't match the keyword
// rules.
function _confirmSmallMoleculeClass(sourceLabel) {
  const sel = document.getElementById('f-ingclass');
  const hint = document.getElementById('ingclass-hint');
  if (!sel || !hint) return;
  const current = (sel.value || '').trim();
  if (current && current !== 'small-molecule') return;   // respect an explicit class
  if (sel.value !== 'small-molecule') {
    sel.value = 'small-molecule';
    if (typeof _onIngClassChange === 'function') _onIngClassChange('small-molecule');
  }
  hint.innerHTML = `
    <span style="color:var(--dk-green-fg, #16a34a)">${flMsg('ui.ingf.class_small_set', { p0: esc(sourceLabel || 'PubChem') }, "✓ No specialized class matched — set to <strong>Small molecule</strong> from {{p0}}")}</span>
    <a href="#" onclick="event.preventDefault();_revertIngClassDetection()" style="color:var(--primary);margin-left:8px;text-decoration:none">${flMsg('ui.test.undo', null, "Undo")}</a>
    <span onclick="this.parentElement.style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);margin-left:8px;font-weight:700;user-select:none" title="${flMsg('ui.test.dismiss', null, "Dismiss")}">×</span>
  `;
  hint.style.display = '';
}

// Local, no-network class detection from the typed name. Runs the same
// keyword rules as the PubChem path against whatever the user has typed —
// so a clear name ("Cetrimonium Chloride", "Xanthan Gum", "Polyquaternium-7")
// classifies instantly, and it ALSO covers the case where PubChem returns
// nothing (trade-name mixtures, custom names). Debounced off onIngNameInput.
//
// Conservative on purpose:
//   - only acts while the class is still at default — never nags or
//     overrides a class the user (or a prior detection) already set;
//   - silent on no-match — unlike a deliberate PubChem lookup, a typed name
//     may simply be incomplete, so we do NOT confirm "small molecule" here;
//   - needs >= 3 chars before it tries.
let _ingNameClassTimer = null;
function _scheduleTypedNameClassDetect() {
  if (_ingNameClassTimer) clearTimeout(_ingNameClassTimer);
  _ingNameClassTimer = setTimeout(_detectClassFromTypedName, 400);
}
function _detectClassFromTypedName() {
  const sel = document.getElementById('f-ingclass');
  if (!sel) return;
  const current = (sel.value || '').trim();
  // Respect an explicit class — a non-default class, OR any class the user
  // deliberately set (data-user-set), which includes a hand-picked "small-molecule"
  // that must not be silently overwritten just because the typed name matches a rule.
  if (sel.dataset.userSet === '1' || (current && current !== 'small-molecule')) return;
  const nameEl = document.getElementById('f-name');
  const chemEl = document.getElementById('f-chemname');
  const name = (chemEl?.value || nameEl?.value || '').trim();
  if (name.length < 3) return;
  const detected = _detectClassFromText(name);
  if (detected) _suggestIngClass(detected, 'name');        // auto-applies (default) with Undo
}

// Called on every keystroke in the sequence input. Computes length /
// MW / pI / net-charge-at-pH-7.4 from the raw 1-letter sequence using
// the helpers in js/peptide-compute.js — deterministic, no network.
// Hides the chip when the sequence has no AA residues (empty input,
// or an oligo whose nucleotides we don't tabulate). Also auto-fills
// the MW field if it's blank, so saving doesn't require a manual
// MW lookup. Pre-existing MW values are never clobbered.
function _updateSequenceProps() {
  const inp = document.getElementById('f-seqraw');
  const chip = document.getElementById('seq-props');
  if (!chip) return;
  const raw = (inp?.value || '').trim();
  let seqType = document.getElementById('f-seqtype')?.value || '';
  if (!raw) { chip.style.display = 'none'; return; }
  // A typed sequence with the type still on "None" used to be DROPPED on save
  // (no tiles, no props, no preview — "I can't get the preview to show GPO").
  // Infer it: nucleotide-only letters read as an oligo, anything else as a
  // peptide; the user can still switch the select.
  if (!seqType) {
    seqType = typeof flSeqGuessType === 'function' ? flSeqGuessType(raw) : 'peptide';
    const sel = document.getElementById('f-seqtype'); if (sel) sel.value = seqType;
  }
  // Peptides: write the SMILES from the sequence so the structure draws
  // (RDKit, on-device). Only into an EMPTY SMILES field, or one this code
  // filled earlier (data-derived) — a hand-typed or PubChem SMILES is never
  // overwritten. Cleared again when the sequence is emptied.
  const smEl = document.getElementById('f-smiles');
  if (smEl && seqType === 'peptide' && typeof peptideToSmiles === 'function' && (!smEl.value || smEl.dataset.derived === '1')) {
    const sm = peptideToSmiles(raw);
    if (sm) { smEl.value = sm; smEl.dataset.derived = '1'; }
  }

  // Oligo branch: average MW from the nucleotide sequence (DNA/RNA). No
  // pI/charge (not meaningful the same way as peptides). MW is null when
  // the sequence has modifications we don't mass — show why instead.
  if (seqType === 'oligo' && typeof computeOligoMW === 'function') {
    const o = computeOligoMW(raw);
    if (!o.length) { chip.style.display = 'none'; return; }
    const ntStr = `<span style="font-weight:600">${flMsg('ui.ingf.nt_count', {"p0": o.length}, "{{p0}} nt")}</span>`;
    if (o.mw != null) {
      chip.innerHTML = `${ntStr}<span style="opacity:0.5;margin:0 6px">·</span>${o.type}<span style="opacity:0.5;margin:0 6px">·</span>${flMsg('ui.ingf.oligo_mw', {"p0": o.mw.toFixed(2)}, "MW <strong>{{p0}}</strong>")}`;
      const mwEl = document.getElementById('f-mw');
      if (mwEl && !mwEl.value) mwEl.value = o.mw.toFixed(2);  // auto-fill only when blank
    } else {
      const why = o.reason === 'mod'       ? flMsg('ui.ingf.mw_manual_detail', { p0: esc(o.detail) }, "enter MW manually — {{p0}} not massed")
                : o.reason === 'ambiguous'  ? flMsg('ui.ingf.mw_add_tu', null, "add a T (DNA) or U (RNA) to compute MW")
                : o.reason === 'mixedTU'    ? flMsg('ui.ingf.mw_mixed_tu', null, "mixed T and U — enter MW manually")
                : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-form.ui.var.96dbda3471", { defaultValue: "enter MW manually" }) : ('enter MW manually'));
      chip.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-form.html.template.083cb169e2", { defaultValue: "{{p0}}<span style=\"opacity:0.5;margin:0 6px\">·</span><span style=\"color:var(--text-muted)\">MW ({{p1}})</span>", p0: ntStr, p1: why }) : (`${ntStr}<span style="opacity:0.5;margin:0 6px">·</span><span style="color:var(--text-muted)">MW (${why})</span>`));
    }
    chip.style.display = '';
    return;
  }

  // Peptide branch (default): length / MW / pI / net charge.
  if (typeof computePeptideProps !== 'function') { chip.style.display = 'none'; return; }
  const props = computePeptideProps(raw);
  if (!props) { chip.style.display = 'none'; return; }
  const mwStr  = props.mw  != null ? props.mw.toFixed(2)  : '—';
  const piStr  = props.pi  != null ? props.pi.toFixed(2)  : '—';
  const qStr   = props.charge != null ? (props.charge >= 0 ? '+' : '') + props.charge.toFixed(2) : '—';
  chip.innerHTML = `
    <span style="font-weight:600">${props.length === 1 ? flMsg('ui.ingf.residue_one', { p0: props.length }, "{{p0}} residue") : flMsg('ui.ingf.residue_many', { p0: props.length }, "{{p0}} residues")}</span>
    <span style="opacity:0.5;margin:0 6px">·</span>${flMsg('ui.ingf.oligo_mw', {"p0": mwStr}, "MW <strong>{{p0}}</strong>")}
    <span style="opacity:0.5;margin:0 6px">·</span>${flMsg('ui.ingf.pep_pi', {"p0": piStr}, "pI <strong>{{p0}}</strong>")}
    <span style="opacity:0.5;margin:0 6px">·</span>${flMsg('ui.ingf.pep_q', {"p0": qStr}, "net q@pH 7.4 <strong>{{p0}}</strong>")}
  `;
  chip.style.display = '';
  // Auto-fill MW only if it's blank — never overwrite a manually-entered
  // mass (some peptide ingredients are sold as TFA / acetate salts whose
  // shipped MW differs from the computed free-base value).
  const mwEl = document.getElementById('f-mw');
  if (mwEl && !mwEl.value && props.mw != null) {
    mwEl.value = props.mw.toFixed(2);
  }
}

function _revertIngClassDetection() {
  const sel = document.getElementById('f-ingclass');
  if (sel) { sel.value = ''; if (typeof _onIngClassChange === 'function') _onIngClassChange(''); }
  const hint = document.getElementById('ingclass-hint');
  if (hint) hint.style.display = 'none';
}

function _applyIngClassNow(cls) {
  const sel = document.getElementById('f-ingclass');
  if (sel) { sel.value = cls; if (typeof _onIngClassChange === 'function') _onIngClassChange(cls); }
  const hint = document.getElementById('ingclass-hint');
  if (hint) hint.style.display = 'none';
}

// Extract-class property panel — the Tier II.extract bundle. Hidden by
// default (display:none); revealed by _onIngClassChange when class is
// 'extract' or empty. All fields optional; stored as ing.extractDetails
// only when at least one is filled.
// Per-source-type label + select-option overrides. The schema field
// names stay generic (plantPart / extractionMethod / extractRatio) for
// back-compat with already-saved data — only what the USER sees swaps
// when sourceType changes. Defaults below match the original botanical-
// only panel so existing extracts render identically.
const _ING_EXTRACT_SOURCE_TYPES = ['plant', 'animal', 'fungal', 'microbial', 'marine', 'other'];

const _ING_EXTRACT_LABELS = {
  plant:     { title: flMsg('ui.ingf.extract_botanical', null, "Botanical Details"),  partLabel: flMsg('ui.ingf.extract_part_plant', null, "Plant Part"),          ratioHint: flMsg('ui.ingf.extract_ratio_plant', null, "plant : extract"),   methodLabel: flMsg('ui.ingf.extract_method_extraction', null, "Extraction Method"),  partPlaceholder: flMsg('ui.ingf.extract_ph_plant', null, "e.g. Centella aerial parts") },
  animal:    { title: flMsg('ui.ingf.extract_animal', null, "Animal-source Details"), partLabel: flMsg('ui.ingf.extract_part_animal', null, "Body Part / Form"), ratioHint: flMsg('ui.ingf.extract_ratio_extract', null, "source : extract"),  methodLabel: flMsg('ui.ingf.extract_method_prep', null, "Preparation Method"), partPlaceholder: flMsg('ui.ingf.extract_ph_animal', null, "e.g. larvae, hemolymph") },
  fungal:    { title: flMsg('ui.ingf.extract_fungal', null, "Fungal-source Details"), partLabel: flMsg('ui.ingf.extract_part_fungal', null, "Fruiting body / Form"), ratioHint: flMsg('ui.ingf.extract_ratio_extract', null, "source : extract"), methodLabel: flMsg('ui.ingf.extract_method_prep', null, "Preparation Method"), partPlaceholder: flMsg('ui.ingf.extract_ph_fungal', null, "e.g. fruiting body, mycelium") },
  microbial: { title: flMsg('ui.ingf.extract_microbial', null, "Microbial Details"),  partLabel: flMsg('ui.ingf.extract_part_microbial', null, "Fraction"),             ratioHint: flMsg('ui.ingf.extract_ratio_conc', null, "source : concentrate"), methodLabel: flMsg('ui.ingf.extract_method_prep', null, "Preparation Method"), partPlaceholder: flMsg('ui.ingf.extract_ph_microbial', null, "e.g. cell pellet, supernatant") },
  marine:    { title: flMsg('ui.ingf.extract_marine', null, "Marine-source Details"), partLabel: flMsg('ui.ingf.extract_part_marine', null, "Tissue / Form"),    ratioHint: flMsg('ui.ingf.extract_ratio_extract', null, "source : extract"),  methodLabel: flMsg('ui.ingf.extract_method_prep', null, "Preparation Method"), partPlaceholder: flMsg('ui.ingf.extract_ph_marine', null, "e.g. muscle, roe") },
  other:     { title: flMsg('ui.ingf.extract_biological', null, "Biological Details"), partLabel: flMsg('ui.ingf.extract_part_other', null, "Source Material"),      ratioHint: flMsg('ui.ingf.extract_ratio_extract', null, "source : extract"),  methodLabel: flMsg('ui.ingf.extract_method_prep', null, "Preparation Method"), partPlaceholder: flMsg('ui.ingf.extract_ph_other', null, "e.g. whole, homogenate") },
};

// Per-source-type "part" options. Stored in the same plantPart field so
// existing data round-trips unchanged.
const _ING_EXTRACT_PART_OPTIONS = {
  plant:     ['','Leaf','Root','Seed','Flower','Stem','Bark','Fruit','Whole plant','Aerial parts','Other'],
  animal:    ['','Whole organism','Larvae','Pupae','Eggs','Hemolymph','Muscle','Liver','Skin','Bone','Shell','Defatted meal','Other'],
  fungal:    ['','Fruiting body','Mycelium','Spores','Whole culture','Sclerotia','Other'],
  microbial: ['','Cell pellet','Supernatant','Whole culture','Filtrate','Lyophilized biomass','Spent media','Other'],
  marine:    ['','Whole','Muscle','Liver','Roe','Skin','Bone','Shell','Algal biomass','Other'],
  other:     ['','Whole','Homogenate','Powder','Concentrate','Other'],
};

// Per-source-type preparation methods. Overlap is significant; we just
// add a few class-specific options where they make a difference.
const _ING_EXTRACT_METHOD_OPTIONS = {
  plant:     ['','Water','Ethanol','Hydroglycolic','Glycerin','Supercritical CO₂','Oil (macerated)','Hexane','Steam distillation','Cold-press','Other'],
  animal:    ['','Water','Ethanol','Lyophilization','Defatting (hexane)','Acid hydrolysis','Enzymatic hydrolysis','Mechanical grinding','Solvent extraction','Other'],
  fungal:    ['','Water','Ethanol','Hot-water extraction','Lyophilization','Acid hydrolysis','Enzymatic hydrolysis','Other'],
  microbial: ['','Centrifugation','Sonication','Lyophilization','Ultrafiltration','Spray drying','Solvent extraction','Other'],
  marine:    ['','Water','Ethanol','Cold-press','Defatting','Enzymatic hydrolysis','Supercritical CO₂','Other'],
  other:     ['','Water','Ethanol','Mechanical','Solvent extraction','Lyophilization','Other'],
};

function _ingExtractPanelHtml(ing) {
  const ed = ing?.extractDetails || {};
  return _ingExtractPanelBody(ed.sourceType || 'plant', ed);
}

// Split out so the live re-render after a sourceType change can rebuild
// the panel body from a transient values object scraped from the DOM —
// no full form re-mount.
function _ingExtractPanelBody(sourceType, ed) {
  const theme = _ING_PANEL_THEME.extract;
  const labels = _ING_EXTRACT_LABELS[sourceType] || _ING_EXTRACT_LABELS.plant;
  // Strip literal 'Other' — otherSelectHtml() adds it and handles custom values natively
  const partOpts   = (_ING_EXTRACT_PART_OPTIONS[sourceType]   || _ING_EXTRACT_PART_OPTIONS.plant).filter(o => o !== 'Other');
  const methodOpts = (_ING_EXTRACT_METHOD_OPTIONS[sourceType] || _ING_EXTRACT_METHOD_OPTIONS.plant).filter(o => o !== 'Other');

  return `<div class="form-group span-2" id="f-extract-panel" data-class-row="extract" style="background:${theme.bg};border:1px solid ${theme.border};border-radius:8px;padding:12px;margin-top:4px">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:10px">
      <div style="font-size:12px;font-weight:600;color:${theme.accent};text-transform:uppercase;letter-spacing:0.04em">${esc(labels.title)}</div>
      <div style="display:flex;align-items:center;gap:6px">
        <span style="font-size:11px;color:var(--text-muted)">${flMsg('ui.ingf.source_type', null, "Source type")}</span>
        <select id="f-ed-sourcetype" onchange="_onExtractSourceChange(this.value)" style="width:auto;min-width:120px">
          ${_ING_EXTRACT_SOURCE_TYPES.map(v => `<option value="${v}" ${sourceType === v ? 'selected' : ''}>${v.charAt(0).toUpperCase() + v.slice(1)}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="form-grid" style="grid-template-columns:1fr 1fr;gap:10px">
      <div class="form-group">
        <label style="font-size:11px">${esc(labels.partLabel)}</label>
        ${otherSelectHtml('f-ed-part', partOpts, ed.plantPart || '')}
      </div>
      <div class="form-group">
        <label style="font-size:11px">${esc(labels.methodLabel)}</label>
        ${otherSelectHtml('f-ed-method', methodOpts, ed.extractionMethod || '')}
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.extract_ratio', null, "Extract Ratio")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">— ${esc(labels.ratioHint)}</span></label>
        <input id="f-ed-ratio" value="${esc(ed.extractRatio || '')}" placeholder="${flMsg('ui.ingf.extract_ph_ratio', null, "e.g. 4:1, 10:1")}" />
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.active_marker', null, "Active Marker")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.standardization', null, "(standardization)")}</span></label>
        <input id="f-ed-marker" value="${esc(ed.activeMarker || '')}" placeholder="${esc(sourceType === 'plant' ? flMsg('ui.ingf.extract_ph_marker_plant', null, "e.g. ≥ 0.5% Asiaticoside") : sourceType === 'animal' ? flMsg('ui.ingf.extract_ph_marker_animal', null, "e.g. Crude protein ≥ 60%") : flMsg('ui.ingf.extract_ph_marker_other', null, "e.g. active compound %"))}" />
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.origin', null, "Origin")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.country_region_strain', null, "(country / region / strain)")}</span></label>
        <input id="f-ed-origin" list="f-ed-origin-list" value="${esc(ed.origin || '')}" placeholder="${esc(sourceType === 'microbial' ? flMsg('ui.ingf.extract_ph_origin_micro', null, "e.g. Bacillus subtilis ATCC 6633") : flMsg('ui.ingf.extract_ph_origin', null, "e.g. Madagascar, Provence"))}" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('f-ed-origin-list', '', (db.ingredients || []).map(x => x && x.extractDetails && x.extractDetails.origin)) : ''}
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.certifications', null, "Certifications")}</label>
        ${_ingChipRow('f-ed-certs', ['Organic','Fair Trade','Kosher','Halal','COSMOS','EcoCert','USDA','Vegan','EFSA Novel Food','GMP'], ed.certifications, 'extract')}
      </div>
    </div>
  </div>`;
}

// Re-render the extract panel body when sourceType changes, preserving
// every current input value so the user doesn't lose work. Scrapes the
// DOM for current values, then swaps the inner panel HTML in place.
function _onExtractSourceChange(newType) {
  const panel = document.getElementById('f-extract-panel');
  if (!panel) return;
  const v = (id) => (document.getElementById(id)?.value || '');
  const certs = (v('f-ed-certs') || '').split('|').map(s => s.trim()).filter(Boolean);
  const current = {
    sourceType:       newType,
    plantPart:        getSelectOrOther('f-ed-part'),
    extractionMethod: getSelectOrOther('f-ed-method'),
    extractRatio:     v('f-ed-ratio'),
    activeMarker:     v('f-ed-marker'),
    origin:           v('f-ed-origin'),
    certifications:   certs,
  };
  panel.outerHTML = _ingExtractPanelBody(newType, current);
}

// =========================== Tier II panels ===========================
// Each follows the extract pattern: pastel-themed card, 2-col grid of
// optional inputs, sub-object stored only when at least one is filled.
// Hidden-input chip rows reuse _ingChipRow for multi-select fields.

function _ingSequencePanelHtml(ing) {
  const sd = ing?.sequenceDetails || {};
  const theme = _ING_PANEL_THEME.sequence;
  return `<div class="form-group span-2" id="f-seqd-panel" data-class-row="seqDetails" style="background:${theme.bg};border:1px solid ${theme.border};border-radius:8px;padding:12px;margin-top:4px">
    <div style="font-size:12px;font-weight:600;color:${theme.accent};margin-bottom:8px;text-transform:uppercase;letter-spacing:0.04em">${flMsg('ui.ingf.peptide_oligo_details', null, "Peptide / Oligo Details")}</div>
    <div class="form-grid" style="grid-template-columns:1fr 1fr;gap:10px">
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.hplc_purity', null, "HPLC purity (%)")}</label>
        <input id="f-sd-purity" type="number" step="0.1" min="0" max="100" value="${esc(sd.purity != null ? String(sd.purity) : '')}" placeholder="${flMsg('ui.ingf.hplc_ph', null, "e.g. 95.0")}" data-tip="${flMsg('ui.ingf.purity_tip', null, "Chromatographic purity. The weigh-out uses Purity (% active) under Physical Properties")}" />
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.salt_form', null, "Salt Form")}</label>
        ${otherSelectHtml('f-sd-salt', ['','TFA','Acetate','HCl','Free base','Sodium','Ammonium'], sd.saltForm || '')}
      </div>
      <div class="form-group">
        <label style="font-size:11px">pI <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.isoelectric', null, "(isoelectric point)")}</span></label>
        <input id="f-sd-pi" type="number" step="0.1" min="0" max="14" value="${esc(sd.pI != null ? String(sd.pI) : '')}" placeholder=${flMsg('ui.ingf.sd_pi_ph', null, "e.g. 7.4")} />
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.lot_assay', null, "Lot Assay (%)")}</label>
        <input id="f-sd-assay" type="number" step="0.1" min="0" max="100" value="${esc(sd.lotAssay != null ? String(sd.lotAssay) : '')}" placeholder=${flMsg('ui.ingf.sd_assay_ph', null, "e.g. 98.2")} />
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.endotoxin', null, "Endotoxin")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.endotoxin_sub', null, "(EU/mg)")}</span></label>
        <input id="f-sd-endotoxin" value="${esc(sd.endotoxin || '')}" placeholder=${flMsg('ui.ingf.sd_endotoxin_ph', null, "e.g. < 0.25 EU/mg")} />
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.modifications', null, "Modifications")}</label>
        ${_ingChipRow('f-sd-mods', ['N-terminal acetylation','C-terminal amidation','PEGylation','Biotinylation','Fluorescent label','Phosphorylation','Glycosylation','Disulfide bridge'], sd.modifications, 'sequence')}
      </div>
    </div>
  </div>`;
}

function _ingPolymerPanelHtml(ing) {
  const pd = ing?.polymerDetails || {};
  const theme = _ING_PANEL_THEME.polymer;
  return `<div class="form-group span-2" id="f-polymer-panel" data-class-row="polymer" style="background:${theme.bg};border:1px solid ${theme.border};border-radius:8px;padding:12px;margin-top:4px">
    <div style="font-size:12px;font-weight:600;color:${theme.accent};margin-bottom:8px;text-transform:uppercase;letter-spacing:0.04em">${flMsg('ui.ingf.polymer_details', null, "Polymer Details")}</div>
    <div class="form-grid" style="grid-template-columns:1fr 1fr;gap:10px">
      <div class="form-group">
        <label style="font-size:11px">Mn <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.mn_sub', null, "(number-average MW)")}</span></label>
        <input id="f-pd-mn" type="number" step="1" min="0" value="${esc(pd.mn != null ? String(pd.mn) : '')}" placeholder="g/mol" />
      </div>
      <div class="form-group">
        <label style="font-size:11px">Mw <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.mw_sub', null, "(weight-average MW)")}</span></label>
        <input id="f-pd-mw" type="number" step="1" min="0" value="${esc(pd.mw != null ? String(pd.mw) : '')}" placeholder="g/mol" />
      </div>
      <div class="form-group">
        <label style="font-size:11px">PDI <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.pdi_sub', null, "(Mw/Mn; blank = auto)")}</span></label>
        <input id="f-pd-pdi" type="number" step="0.01" min="1" value="${esc(pd.pdi != null ? String(pd.pdi) : '')}" placeholder="${flMsg('ui.ingf.pdi_ph', null, "auto from Mn + Mw")}" />
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.backbone', null, "Backbone")}</label>
        ${otherSelectHtml('f-pd-backbone', ['','Polyethylene','Polypropylene','Polystyrene','Polyacrylate','Polymethacrylate','Polyurethane','Polyester','Polyamide','Polycarbonate','Silicone','Cellulose','Natural rubber'], pd.backbone || '', '_ingBackboneChanged()')}
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.endgroup', null, "End-group")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.functional_terminus', null, "(functional terminus)")}</span></label>
        <input id="f-pd-endgroup" value="${esc(pd.endGroup || '')}" placeholder="${flMsg('ui.ingf.endgroup_ph', null, "e.g. -OH, -COOH, vinyl")}" />
      </div>
      <div class="form-group span-2">
        <label style="font-size:11px">${flMsg('ui.ingf.monomer_ratio', null, "Monomer Ratio")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.for_copolymers', null, "(for copolymers)")}</span></label>
        <input id="f-pd-ratio" value="${esc(pd.monomerRatio || '')}" placeholder="${flMsg('ui.ingf.monomer_ratio_ph', null, "e.g. 60:40 styrene:butadiene")}" />
      </div>
      <div class="form-group span-2">
        <label style="font-size:11px">${flMsg('ui.ingf.repeat_smiles', null, "Repeat-unit SMILES")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.repeat_smiles_note', null, "— draws the [ ]ₙ structure; use * for the chain attachment points")}</span></label>
        <div style="display:flex;gap:6px;align-items:stretch">
          <input id="f-pd-smiles" value="${esc(pd.repeatSmiles || '')}" placeholder="${flMsg('ui.ingf.repeat_smiles_ph', null, "e.g. *CC(c1ccccc1)*  (polystyrene)")}" style="flex:1" />
          <input type="hidden" id="f-pd-structure-mol" value="${esc(pd.repeatMol || '')}" />
          ${typeof flSketchIntoField === 'function' ? `<button type="button" class="btn btn-secondary btn-sm" style="white-space:nowrap" onclick="flSketchIntoField('f-pd-smiles', _renderPolyFieldPreview, 'f-pd-structure-mol')" title="${flMsg('ui.ingf.draw_repeat_title', null, "Draw the repeat unit, marking the two chain ends as attachment points. Your layout is kept for next time.")}">${flMsg('ui.ingf.draw', null, "✎ Draw")}</button>` : ''}
          <button type="button" class="btn btn-secondary btn-sm" style="white-space:nowrap" onclick="_renderPolyFieldPreview()" title="${flMsg('ui.ingf.preview_repeat_title', null, "Preview the repeat unit from this SMILES, no save needed")}"><span class="fl-tri fl-tri-right"></span> ${flMsg('ui.ingf.render', null, "Render")}</button>
          <button type="button" class="btn btn-secondary btn-sm" style="white-space:nowrap" onclick="_polyFromMonomer()" title="${flMsg('ui.ingf.from_monomer_title', null, "Convert a vinyl monomer SMILES (e.g. C=Cc1ccccc1 = styrene) into a *…* repeat unit")}">${flMsg('ui.ingf.from_monomer', null, "⊕ from monomer")}</button>
        </div>
        <div id="f-pd-smiles-preview" style="margin-top:6px"></div>
      </div>
    </div>
  </div>`;
}

// Packaging (6 Dec): jars, bottles, caps, labels, wicks. Counted parts: the
// math follows the stock unit and "Not mixed in", never this class.
const _ING_PACK_KINDS = ['Container', 'Closure', 'Label', 'Wick', 'Carton / box', 'Dispenser', 'Other'];
const _ING_PACK_MATERIALS = ['Glass', 'PET', 'HDPE', 'LDPE', 'PP', 'Aluminum', 'Tin', 'Steel', 'Paper / board', 'Cotton', 'Wood', 'Other'];
function _ingPackagingPanelHtml(ing) {
  const pk = ing?.packagingDetails || {};
  const theme = _ING_PANEL_THEME.packaging;
  const sel = (id, list, cur) => `<select id="${id}"><option value="">${flMsg('ui.ingf.select', null, "— Select —")}</option>${[...list, ...(cur && !list.includes(cur) ? [cur] : [])].map(o => `<option value="${esc(o)}"${cur === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  const capU = (pk.capacity && pk.capacity.unit) || 'mL';
  return `<div class="form-group span-2" id="f-pack-panel" data-class-row="packaging" style="background:${theme.bg};border:1px solid ${theme.border};border-radius:8px;padding:12px;margin-top:4px">
    <div style="font-size:12px;font-weight:600;color:${theme.accent};margin-bottom:8px;text-transform:uppercase;letter-spacing:0.04em">${flMsg('ui.ingf.packaging_details', null, "Packaging Details")}</div>
    <div class="form-grid" style="grid-template-columns:1fr 1fr;gap:10px">
      <div class="form-group"><label style="font-size:11px">${flMsg('ui.col.kind', null, "Kind")}</label>${sel('f-pk-kind', _ING_PACK_KINDS, pk.kind || '')}</div>
      <div class="form-group"><label style="font-size:11px">${flMsg('ui.dash.col.material', null, "Material")}</label>${sel('f-pk-material', _ING_PACK_MATERIALS, pk.material || '')}</div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.capacity', null, "Capacity")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.what_it_holds', null, "(what it holds)")}</span></label>
        <div style="display:flex;gap:6px">
          <input id="f-pk-cap" type="number" step="any" min="0" value="${esc(pk.capacity && pk.capacity.value != null ? String(pk.capacity.value) : '')}" placeholder="${flMsg('ui.ingf.capacity_ph', null, "e.g. 16")}" style="flex:1;min-width:0" />
          <select id="f-pk-cap-unit" style="width:84px;flex:none">${['mL', 'L', 'fl oz', 'oz', 'g', 'kg', 'lb'].map(u => `<option value="${u}"${capU === u ? ' selected' : ''}>${u}</option>`).join('')}</select>
        </div>
      </div>
      <div class="form-group"><label style="font-size:11px">${flMsg('ui.ap.color', null, "Color")}</label><input id="f-pk-color" value="${esc(pk.color || '')}" placeholder="${flMsg('ui.ingf.color_ph', null, "e.g. Amber")}" /></div>
      <div class="form-group span-2"><label style="font-size:11px">${flMsg('ui.ingf.size_neck', null, "Size / neck finish")}</label><input id="f-pk-size" value="${esc(pk.size || '')}" placeholder="${flMsg('ui.ingf.size_ph', null, "e.g. 70-400, 3 x 4 in")}" /></div>
    </div>
  </div>`;
}

function _ingSurfactantPanelHtml(ing) {
  const sd = ing?.surfactantDetails || {};
  const theme = _ING_PANEL_THEME.surfactant;
  return `<div class="form-group span-2" id="f-surf-panel" data-class-row="surfactant" style="background:${theme.bg};border:1px solid ${theme.border};border-radius:8px;padding:12px;margin-top:4px">
    <div style="font-size:12px;font-weight:600;color:${theme.accent};margin-bottom:8px;text-transform:uppercase;letter-spacing:0.04em">${flMsg('ui.ingf.surfactant_details', null, "Surfactant Details")}</div>
    <div class="form-grid" style="grid-template-columns:1fr 1fr;gap:10px">
      <div class="form-group">
        <label style="font-size:11px">HLB <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.hlb_sub', null, "( 0 (lipophilic) – 20 (hydrophilic) )")}</span></label>
        <input id="f-surfd-hlb" type="number" step="0.1" min="0" max="20" value="${esc(sd.hlb != null ? String(sd.hlb) : '')}" placeholder=${flMsg('ui.ingf.hlb_ph', null, "e.g. 12.5")} />
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.charge', null, "Charge")}</label>
        <select id="f-surfd-charge">
          ${['','Anionic','Cationic','Nonionic','Amphoteric','Zwitterionic'].map(v => `<option value="${v}" ${sd.charge === v ? 'selected' : ''}>${v || flMsg('ui.ingf.select', null, "— Select —")}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.cmc', null, "CMC")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.cmc_sub', null, "(critical micelle conc.)")}</span></label>
        <input id="f-surfd-cmc" value="${esc(sd.cmc || '')}" placeholder="${flMsg('ui.ingf.cmc_ph', null, "e.g. 1.2 mM, 0.5 g/L")}" />
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.cloud_point', null, "Cloud Point")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.cloud_sub', null, "(°C, nonionics only)")}</span></label>
        <input id="f-surfd-cloud" type="number" step="0.1" value="${esc(sd.cloudPoint != null ? String(sd.cloudPoint) : '')}" placeholder="°C" />
      </div>
    </div>
  </div>`;
}

// CIE Lab → sRGB hex (D65/2° illuminant).
// Values outside the sRGB gamut are clamped — the hex is an approximation
// for display; the L*a*b* values are the canonical record.
function _labToHex(L, a, b) {
  const fy = (L + 16) / 116, fx = a / 500 + fy, fz = fy - b / 200;
  const inv = t => t > 0.206897 ? t * t * t : (t - 0.137931) / 7.787037;
  const X = 0.95047 * inv(fx), Y = inv(fy), Z = 1.08883 * inv(fz);
  const rl =  3.2406*X - 1.5372*Y - 0.4986*Z;
  const gl = -0.9689*X + 1.8758*Y + 0.0415*Z;
  const bl =  0.0557*X - 0.2040*Y + 1.0570*Z;
  const g = c => c <= 0.0031308 ? 12.92*c : 1.055*Math.pow(Math.max(c, 0), 1/2.4) - 0.055;
  const h = c => Math.round(Math.min(1, Math.max(0, g(c))) * 255).toString(16).padStart(2, '0');
  return '#' + h(rl) + h(gl) + h(bl);
}

// Live-update the hex fields from the three L*a*b* inputs (called oninput).
function _pigLabToHex() {
  const L = parseFloat(document.getElementById('f-pigd-lab-l')?.value);
  const a = parseFloat(document.getElementById('f-pigd-lab-a')?.value);
  const b = parseFloat(document.getElementById('f-pigd-lab-b')?.value);
  if (isNaN(L) || isNaN(a) || isNaN(b)) return;
  const hex = _labToHex(L, a, b);
  const hexIn  = document.getElementById('f-pigd-hex');
  const hexPkr = document.getElementById('f-pigd-hex-picker');
  if (hexIn)  hexIn.value  = hex;
  if (hexPkr) hexPkr.value = hex;
}

function _ingPigmentPanelHtml(ing) {
  const pd = ing?.pigmentDetails || {};
  const theme = _ING_PANEL_THEME.pigment;
  return `<div class="form-group span-2" id="f-pig-panel" data-class-row="pigment" style="background:${theme.bg};border:1px solid ${theme.border};border-radius:8px;padding:12px;margin-top:4px">
    <div style="font-size:12px;font-weight:600;color:${theme.accent};margin-bottom:8px;text-transform:uppercase;letter-spacing:0.04em">${flMsg('ui.ingf.pigment_details', null, "Pigment Details")}</div>
    <div class="form-grid" style="grid-template-columns:1fr 1fr;gap:10px">
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.color_index', null, "Color Index")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.color_index_sub', null, "(e.g. PR 254)")}</span></label>
        <input id="f-pigd-ci" value="${esc(pd.colorIndex || '')}" placeholder="${flMsg('ui.ingf.color_index_ph', null, "e.g. PR 254, PB 28, PW 6")}" />
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.hex_color', null, "Hex Color")}</label>
        <div style="display:flex;gap:6px;align-items:center">
          <input id="f-pigd-hex-picker" type="color" value="${esc(pd.hex || '#94a3b8')}" style="width:44px;height:38px;padding:2px;border:1px solid var(--border);border-radius:10px;cursor:pointer;background:var(--dk-surface, #fff)" oninput="document.getElementById('f-pigd-hex').value=this.value" />
          <input id="f-pigd-hex" value="${esc(pd.hex || '')}" placeholder="#FF6B35" style="flex:1;font-family:ui-monospace,monospace;font-size:13px" oninput="document.getElementById('f-pigd-hex-picker').value=(/^#[0-9a-f]{6}$/i.test(this.value)?this.value:'#94a3b8')" />
        </div>
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.particle_size', null, "Particle Size")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.d50_sub', null, "(D50, μm)")}</span></label>
        <input id="f-pigd-d50" type="number" step="0.01" min="0" value="${esc(pd.particleSize != null ? String(pd.particleSize) : '')}" placeholder=${flMsg('ui.ingf.d50_ph', null, "e.g. 0.3")} />
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.oil_absorption', null, "Oil Absorption")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.oilabs_sub', null, "(g/100g)")}</span></label>
        <input id="f-pigd-oilabs" type="number" step="0.1" min="0" value="${esc(pd.oilAbsorption != null ? String(pd.oilAbsorption) : '')}" placeholder=${flMsg('ui.ingf.oilabs_ph', null, "e.g. 15")} />
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.lightfastness', null, "Lightfastness")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.blue_wool', null, "( Blue Wool 1–8 (8 = best) )")}</span></label>
        <select id="f-pigd-lf">
          ${['','1','2','3','4','5','6','7','8'].map(v => `<option value="${v}" ${String(pd.lightfastness || '') === v ? 'selected' : ''}>${v || flMsg('ui.ingf.select', null, "— Select —")}</option>`).join('')}
        </select>
      </div>
      <div class="form-group span-2">
        <label style="font-size:11px">${flMsg('ui.ingf.cie_lab', null, "CIE L*a*b*")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:10px">${flMsg('ui.ingf.d65_auto', null, "(D65/2° illuminant · auto-updates Hex)")} <span class="fl-ar fl-ar-n"></span></span></label>
        <div style="display:flex;gap:8px">
          <div style="flex:1">
            <div style="font-size:10px;color:var(--text-muted);margin-bottom:3px">${flMsg('ui.ingf.lab_l', null, "L* (0 – 100)")}</div>
            <input id="f-pigd-lab-l" type="number" step="0.1" min="0" max="100" value="${esc(pd.labL != null ? String(pd.labL) : '')}" placeholder=${flMsg('ui.ingf.lab_l_ph', null, "e.g. 50.0")} oninput="_pigLabToHex()" />
          </div>
          <div style="flex:1">
            <div style="font-size:10px;color:var(--text-muted);margin-bottom:3px">${flMsg('ui.ingf.lab_a', null, "a* (−128 – +127)")}</div>
            <input id="f-pigd-lab-a" type="number" step="0.1" min="-128" max="127" value="${esc(pd.labA != null ? String(pd.labA) : '')}" placeholder="${flMsg('ui.ingf.lab_ab_ph', null, "e.g. 0.0")}" oninput="_pigLabToHex()" />
          </div>
          <div style="flex:1">
            <div style="font-size:10px;color:var(--text-muted);margin-bottom:3px">${flMsg('ui.ingf.lab_b', null, "b* (−128 – +127)")}</div>
            <input id="f-pigd-lab-b" type="number" step="0.1" min="-128" max="127" value="${esc(pd.labB != null ? String(pd.labB) : '')}" placeholder="${flMsg('ui.ingf.lab_ab_ph', null, "e.g. 0.0")}" oninput="_pigLabToHex()" />
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

// ── Mixture composition panel ────────────────────────────────────────────────
// Documentation-only; does not feed into formula math (Free tier).
// Components are stored as mixtureComponents: [{name, pct?, cas?}].

function _ingMixRowHtml(name, pct, cas) {
  return `<div class="mix-component-row" style="display:flex;gap:6px;align-items:center;margin-bottom:5px">
    <input class="mix-name" placeholder="${flMsg('ui.ingf.component_name_ph', null, "Component name")}" style="flex:2" value="${esc(name||'')}" oninput="_updateMixTotal()" />
    <input class="mix-pct" type="number" step="0.01" min="0" max="100" placeholder="%" style="width:76px;text-align:right" value="${pct != null ? pct : ''}" oninput="_updateMixTotal()" />
    <span style="font-size:12px;color:var(--text-muted);flex-shrink:0">%</span>
    <input class="mix-cas" placeholder="${flMsg('ui.ingf.cas_opt_ph', null, "CAS (opt.)")}" style="flex:1;font-family:ui-monospace,monospace;font-size:13px" value="${esc(cas||'')}" />
    <button type="button" onclick="_removeMixRow(this)" style="background:none;border:none;cursor:pointer;color:var(--danger);font-size:15px;padding:2px 4px;flex-shrink:0" data-tip="${flMsg('ui.inst.remove', null, "Remove")}" aria-label="${flMsg('ui.inst.remove', null, "Remove")}"><span class="fl-cross" aria-hidden="true"></span></button>
  </div>`;
}

function _addMixRow() {
  const list = document.getElementById('f-mix-rows');
  if (!list) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = _ingMixRowHtml('', null, '');
  list.appendChild(tmp.firstElementChild);
  _updateMixTotal();
  list.lastElementChild?.querySelector('.mix-name')?.focus();
}

function _removeMixRow(btn) {
  btn.closest('.mix-component-row')?.remove();
  _updateMixTotal();
}

function _updateMixTotal() {
  const rows = document.querySelectorAll('#f-mix-rows .mix-component-row');
  let total = 0, counted = 0;
  rows.forEach(r => {
    const val = parseFloat(r.querySelector('.mix-pct')?.value);
    if (!isNaN(val)) { total += val; counted++; }
  });
  const el = document.getElementById('f-mix-total');
  if (!el) return;
  if (counted === 0) { el.innerHTML = ''; return; }
  const rounded = Math.round(total * 100) / 100;
  const ok = Math.abs(rounded - 100) < 0.01;
  el.innerHTML = ok
    ? `<span style="color:var(--dk-green-fg, #15803d);font-weight:500">✓ 100%</span>`
    : `<span style="color:var(--dk-amber-fg, #d97706)">${flMsg('ui.ingf.mix_total', { p0: rounded }, "Total: {{p0}}%")} <span style="font-weight:400;font-size:11px">${flMsg('ui.ingf.mix_expected', null, "(expected 100%)")}</span></span>`;
}

function _ingMixturePanelHtml(ing) {
  const mc = ing?.mixtureComponents || [];
  const theme = _ING_PANEL_THEME.mixture;
  const rows = mc.length
    ? mc.map(c => _ingMixRowHtml(c.name, c.pct ?? null, c.cas)).join('')
    : _ingMixRowHtml('', null, '');  // start with one empty row
  return `<div class="form-group span-2" id="f-mix-panel" data-class-row="mixture" style="background:${theme.bg};border:1px solid ${theme.border};border-radius:8px;padding:12px;margin-top:4px">
    <div style="font-size:12px;font-weight:600;color:${theme.accent};margin-bottom:6px;text-transform:uppercase;letter-spacing:0.04em">
      ${flMsg('ui.rpt.sec_composition', null, "Composition")}
      <span style="font-weight:400;text-transform:none;font-size:10.5px;color:var(--text-muted);letter-spacing:0;margin-left:6px">${flMsg('ui.ingf.doc_only_note', null, "— documentation only, does not affect formula math")}</span>
    </div>
    <div style="display:flex;gap:6px;margin-bottom:4px">
      <div style="flex:2;font-size:10px;color:var(--text-muted);font-weight:600;text-transform:uppercase;letter-spacing:0.04em">${flMsg('ui.ingf.component_col', null, "Component")}</div>
      <div style="width:68px;font-size:10px;color:var(--text-muted);font-weight:600;text-transform:uppercase;letter-spacing:0.04em;text-align:right">%</div>
      <div style="width:10px"></div>
      <div style="flex:1;font-size:10px;color:var(--text-muted);font-weight:600;text-transform:uppercase;letter-spacing:0.04em">CAS</div>
      <div style="width:26px"></div>
    </div>
    <div id="f-mix-rows">${rows}</div>
    <div style="display:flex;align-items:center;justify-content:space-between;margin-top:8px">
      <button type="button" class="btn btn-secondary btn-sm" onclick="_addMixRow()">${flMsg('ui.ingf.add_component', null, "+ Add component")}</button>
      <div id="f-mix-total" style="font-size:12px"></div>
    </div>
  </div>`;
}

function _ingFragrancePanelHtml(ing) {
  const fd = ing?.fragranceDetails || {};
  const theme = _ING_PANEL_THEME.fragrance;
  return `<div class="form-group span-2" id="f-frag-panel" data-class-row="fragrance" style="background:${theme.bg};border:1px solid ${theme.border};border-radius:8px;padding:12px;margin-top:4px">
    <div style="font-size:12px;font-weight:600;color:${theme.accent};margin-bottom:8px;text-transform:uppercase;letter-spacing:0.04em">${flMsg('ui.ingf.fragrance_details', null, "Fragrance Details")}</div>
    <div class="form-grid" style="grid-template-columns:1fr 1fr;gap:10px">
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.olfactive_family', null, "Olfactive Family")}</label>
        <select id="f-fragd-family">
          ${['','Citrus','Floral','Green','Woody','Oriental','Fougère','Chypre','Aquatic','Gourmand','Aromatic','Spicy'].map(v => `<option value="${v}" ${fd.olfactiveFamily === v ? 'selected' : ''}>${v || flMsg('ui.ingf.select', null, "— Select —")}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label style="font-size:11px">${flMsg('ui.ingf.note_position', null, "Note Position")}</label>
        <select id="f-fragd-note">
          ${['','Top','Heart','Base'].map(v => `<option value="${v}" ${fd.note === v ? 'selected' : ''}>${v || flMsg('ui.ingf.select', null, "— Select —")}</option>`).join('')}
        </select>
      </div>
      ${typeof flFrIngFormHtml === 'function' ? flFrIngFormHtml(ing) : ''}
    </div>
  </div>`;
}

// Toggle a chip in a multi-select chip row — chips own their visual
// state, with the underlying selection mirrored to a hidden pipe-
// delimited input that the save handler parses. Generic helper used
// by extract certifications + sequence modifications; takes the hidden
// input's id and the theme key so the on-state colors match the panel.
function _toggleIngChip(hiddenId, label, el, themeKey) {
  const hidden = document.getElementById(hiddenId);
  if (!hidden) return;
  const current = (hidden.value || '').split('|').filter(Boolean);
  const idx = current.indexOf(label);
  if (idx >= 0) current.splice(idx, 1); else current.push(label);
  hidden.value = current.join('|');
  const on = idx < 0;
  const theme = _ING_PANEL_THEME[themeKey] || _ING_PANEL_THEME.extract;
  el.classList.toggle('on', on);
  el.style.background = on ? theme.chipOn       : 'var(--dk-raised, #f1f5f9)';
  el.style.color      = on ? '#fff'             : 'var(--dk-text-3, #475569)';
  el.style.borderColor = on ? theme.chipOnBorder : 'var(--dk-line-soft, #e2e8f0)';
}

// Shared chip-row markup used by certifications + modifications. Chips
// are clickable spans; their on/off state lives in a hidden pipe-
// delimited input keyed by hiddenId so the save handler can parse it
// without scraping the DOM.
function _ingChipRow(hiddenId, options, selected, themeKey, opts) {
  const sel = Array.isArray(selected) ? selected : [];
  const theme = _ING_PANEL_THEME[themeKey] || _ING_PANEL_THEME.extract;
  // opts.limit (build 31w): show the first N (plus every selected chip) and a
  // "+N more" that expands the rest in place. The Function / Role catalog is
  // ~70 chips, a 250px wall that pushed the rest of the form down.
  const limit = (opts && opts.limit) || Infinity;
  let hiddenN = 0;
  const chips = options.map((label, i) => {
    const on = sel.includes(label);
    if (i < limit || on) return _ingChipHtml(hiddenId, label, on, theme, themeKey);
    hiddenN++;
    return _ingChipHtml(hiddenId, label, on, theme, themeKey, true);
  }).join('') + (hiddenN ? _ingChipMoreHtml(hiddenN) : '');
  // opts.custom = placeholder text → an "add your own" input after the chips.
  // Enter or the + button adds the value as a lit chip (no duplicate if a
  // chip with that label, any case, already exists — it just lights it).
  // One pill (build 32a): the text entry and its + read as a single chip-sized
  // control; a separate 24px circle with a text "+" sat off-centre beside it.
  // The input's parent stays the wrapper (_ingAddCustomChip inserts before it).
  const custom = (opts && opts.custom) ? `
    <span class="ing-chip-add">
      <input id="${hiddenId}-custom" placeholder="${esc(opts.custom)}"
             onkeydown="if(event.key==='Enter'){event.preventDefault();_ingAddCustomChip('${hiddenId}','${themeKey}')}" />
      <button type="button" onclick="_ingAddCustomChip('${hiddenId}','${themeKey}')" data-tip="${flMsg('ui.ingf.add_chip_aria', null, "Add as a new chip")}" aria-label="${flMsg('ui.ingf.add_chip_aria', null, "Add as a new chip")}"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2v8M2 6h8"/></svg></button>
    </span>` : '';
  return `<div id="${hiddenId}-chips" style="display:flex;flex-wrap:wrap;gap:4px;padding:4px 0;align-items:center">${chips}${custom}</div>
    <input type="hidden" id="${hiddenId}" value="${esc(sel.join('|'))}" />`;
}
function _ingChipMoreHtml(n) {
  return `<a href="#" onclick="event.preventDefault();_ingChipShowAll(this)" style="font-size:11px;color:var(--primary);text-decoration:none;padding:2px 4px;white-space:nowrap">${flMsg('ui.ingf.chip_more', { p0: n }, "+{{p0}} more")}</a>`;
}
function _ingChipShowAll(a) {
  const row = a.parentElement;
  row.querySelectorAll('[data-chip-more="1"]').forEach(c => { c.style.display = ''; });
  a.remove();
}
function _ingChipHtml(hiddenId, label, on, theme, themeKey, more) {
  const safe = escJsAttr(label);
  return `<span class="chip-toggle${on ? ' on' : ''}" data-chip="${esc(label)}"${more ? ' data-chip-more="1"' : ''} onclick="_toggleIngChip('${hiddenId}','${safe}',this,'${themeKey}')" style="${more ? 'display:none;' : ''}cursor:pointer;font-size:11px;padding:2px 9px;border-radius:12px;background:${on ? theme.chipOn : 'var(--dk-raised, #f1f5f9)'};color:${on ? '#fff' : 'var(--dk-text-3, #475569)'};border:1px solid ${on ? theme.chipOnBorder : '#e2e8f0'};user-select:none">${esc(label)}</span>`;
}
function _ingAddCustomChip(hiddenId, themeKey) {
  const inp = document.getElementById(hiddenId + '-custom');
  const row = document.getElementById(hiddenId + '-chips');
  if (!inp || !row) return;
  const label = (inp.value || '').trim().replace(/\|/g, '/');
  if (!label) return;
  const existing = [...row.querySelectorAll('.chip-toggle')].find(c => (c.dataset.chip || '').toLowerCase() === label.toLowerCase());
  if (existing) {
    if (!existing.classList.contains('on')) existing.click();
  } else {
    const theme = _ING_PANEL_THEME[themeKey] || _ING_PANEL_THEME.extract;
    inp.parentElement.insertAdjacentHTML('beforebegin', _ingChipHtml(hiddenId, label, false, theme, themeKey));
    inp.parentElement.previousElementSibling.click();
  }
  inp.value = '';
  inp.focus();
}

// Text left in an "Add your own…" box counts at Save (24 Dec: a function typed without pressing + was dropped).
function _ingCommitCustomChips() {
  document.querySelectorAll('.ing-chip-add input').forEach(i => { if (i.value.trim()) i.parentElement.querySelector('button').click(); });
}

// Live reveal/hide of class-specific form sections when the user
// changes Ingredient Class. Driven by data-class-row attributes on
// each conditional <div> — keeps the visibility rules close to the
// markup and easy to extend (e.g. adding a polymer panel later just
// means adding 'polymer' to _ING_CLASS_RELEVANT_ROWS).
// Tier III.botanical-photo — fetch a thumbnail from Wikipedia's REST
// Summary API using the typed scientific name. Wikipedia's content
// covers ~95% of named species and ships clean, cropped images. The
// URL gets persisted in taxon.imageUrl so a re-render doesn't re-fetch.
//
// Why fetch from the page instead of pre-fetching at type-time: keeps
// the form responsive (the API has rate limits) and gives the user
// explicit consent — clicking the button makes the network request.
// Parse useful extract-class fields from a Wikipedia summary payload.
// Used by _fetchBotanicalPhoto as a free side-effect of the photo
// fetch — same network call gives us description + extract text.
//
// Currently looks for:
//   - Region of origin (f-ed-origin): "native to X" / "endemic to X"
//     / "found in X" patterns in the first paragraph.
//
// Returns an array of labels of fields that were filled, for the
// caller to surface in the status message. Never overwrites a field
// the user has already set.
//
// See also _autoFillExtractAllergensDietary() — called alongside this
// to fill allergen chips and dietary flags from KB + source type.
function _autoFillFromWikipediaExtract(json) {
  const filled = [];
  // Defensive: caller may pass `null` / `undefined` / non-object
  const j = (json && typeof json === 'object') ? json : {};
  const text = (j.extract || '') + ' ' + (j.description || '');
  if (!text.trim()) return filled;
  // Origin parsing — look for "native to <Region>", "endemic to
  // <Region>", "indigenous to <Region>", "originating in <Region>".
  // Capture group is the region phrase up to the first sentence
  // boundary or major clause break; capped to ~80 chars.
  //
  // "Found in" is intentionally excluded — Wikipedia uses the phrase
  // in too many non-botanical idioms ("indigenous communities are
  // found in California", "is found in many products", "found in
  // research literature from the 1980s") and the false-fill cost is
  // worse than missing some honest-positives. Real species articles
  // almost always also say "native to" or "endemic to" somewhere in
  // the lead paragraph, so coverage loss is small.
  const originRx = /\b(?:native|endemic|indigenous|originat\w+)(?:ing)? (?:to|in|from) (?:the )?([^.;,(]{3,80})/i;
  const m = text.match(originRx);
  if (m) {
    // Clean up trailing words like "and surrounding regions" — strip
    // anything after " and " if the result is still under 60 chars.
    let region = m[1].trim();
    region = region.replace(/\s+(?:where|which|that|but)\b.*$/i, '').trim();
    if (region.length > 60) region = region.replace(/\s+and\s+.*$/i, '').trim();
    const originEl = document.getElementById('f-ed-origin');
    if (originEl && !originEl.value && region) {
      originEl.value = region;
      filled.push(flMsg('ui.ingf.origin_filled', { p0: region }, "origin → \"{{p0}}\""));
    }
  }
  return filled;
}

// Known-allergenic botanical taxa and common name patterns.
// Each entry: taxa[] matched against scientific name (substring, case-insensitive),
//             names[] matched as whole-word against ingredient name (case-insensitive).
const _EXTRACT_ALLERGEN_KB = [
  // Gluten-containing grains
  { taxa: ['triticum', 'spelta'],                              names: ['wheat', 'spelt', 'kamut', 'einkorn', 'emmer'],             allergens: ['wheat', 'gluten'] },
  { taxa: ['secale'],                                          names: ['rye'],                                                      allergens: ['gluten'] },
  { taxa: ['hordeum'],                                         names: ['barley', 'malt'],                                           allergens: ['gluten'] },
  { taxa: ['avena'],                                           names: ['oat', 'oats'],                                              allergens: ['gluten'] },
  // Soy
  { taxa: ['glycine max', 'glycine soja'],                     names: ['soy', 'soybean', 'soya'],                                  allergens: ['soy'] },
  // Peanut
  { taxa: ['arachis'],                                         names: ['peanut', 'groundnut'],                                     allergens: ['peanuts'] },
  // Sesame
  { taxa: ['sesamum'],                                         names: ['sesame', 'til'],                                           allergens: ['sesame'] },
  // Mustard
  { taxa: ['sinapis', 'brassica nigra', 'brassica juncea'],    names: ['mustard'],                                                 allergens: ['mustard'] },
  // Celery
  { taxa: ['apium'],                                           names: ['celery', 'celeriac'],                                      allergens: ['celery'] },
  // Lupin
  { taxa: ['lupinus'],                                         names: ['lupin', 'lupine'],                                         allergens: ['lupin'] },
  // Tree nuts
  { taxa: ['prunus dulcis', 'prunus amygdalus', 'amygdalus'],  names: ['almond'],                                                  allergens: ['tree-nuts'] },
  { taxa: ['juglans'],                                         names: ['walnut'],                                                  allergens: ['tree-nuts'] },
  { taxa: ['corylus'],                                         names: ['hazelnut', 'hazel', 'filbert'],                            allergens: ['tree-nuts'] },
  { taxa: ['anacardium'],                                      names: ['cashew'],                                                  allergens: ['tree-nuts'] },
  { taxa: ['pistacia'],                                        names: ['pistachio'],                                               allergens: ['tree-nuts'] },
  { taxa: ['macadamia'],                                       names: ['macadamia'],                                               allergens: ['tree-nuts'] },
  { taxa: ['bertholletia'],                                    names: ['brazil nut', 'brazilnut'],                                 allergens: ['tree-nuts'] },
  { taxa: ['castanea'],                                        names: ['chestnut'],                                                allergens: ['tree-nuts'] },
  { taxa: ['carya illinoin'],                                  names: ['pecan'],                                                   allergens: ['tree-nuts'] },
  { taxa: ['cocos nucifera'],                                  names: ['coconut'],                                                 allergens: ['tree-nuts'] },
  // Milk / dairy (typically animal-derived extracts)
  { taxa: [],  names: ['milk', 'whey', 'casein', 'lactose'],                                                                      allergens: ['milk'] },
  // Eggs
  { taxa: [],  names: ['egg white', 'egg yolk', 'egg albumin', 'ovalbumin'],                                                      allergens: ['eggs'] },
  // Fish
  { taxa: ['gadus', 'salmo', 'thunnus', 'sardina', 'engraulis', 'anchoa'],
             names: ['fish', 'salmon', 'cod', 'tuna', 'sardine', 'anchovy'],                                                      allergens: ['fish'] },
  // Shellfish (crustaceans)
  { taxa: ['penaeus', 'litopenaeus', 'pandalus', 'homarus', 'cancer pagurus'],
             names: ['shrimp', 'prawn', 'lobster', 'crab', 'shellfish', 'crustacean'],                                            allergens: ['shellfish'] },
  // Molluscs
  { taxa: ['mytilus', 'ostrea', 'crassostrea', 'pecten'],
             names: ['oyster', 'mussel', 'clam', 'scallop', 'abalone', 'squid', 'octopus'],                                      allergens: ['molluscs'] },
  // Sulfites (not a plant, but common in certain extracts such as wine grape or dried fruit)
  { taxa: [],  names: ['wine grape', 'dried fruit', 'sulphite', 'sulfite'],                                                       allergens: ['sulfites'] },
];

// Source types that are inherently vegan/vegetarian.
const _EXTRACT_VEGAN_SOURCES = new Set(['plant', 'fungal', 'microbial']);
// Allergen values that signal the ingredient is animal-derived even when
// sourceType is 'plant' (cross-contamination flags should not override vegan).
const _EXTRACT_ANIMAL_ALLERGENS = new Set(['milk', 'eggs', 'fish', 'shellfish', 'molluscs']);

// Auto-fill allergen chips and dietary flags in the ingredient modal based on:
//   1. Taxon scientific name matched against _EXTRACT_ALLERGEN_KB
//   2. Ingredient name matched against _EXTRACT_ALLERGEN_KB
//   3. sourceType (plant/fungal/microbial → vegan + vegetarian)
//
// Only activates chips that are currently OFF — never removes user selections.
// Returns array of label strings for display in a status message.
function _autoFillExtractAllergensDietary() {
  const sciName    = (document.getElementById('f-taxonname')?.value  || '').trim().toLowerCase();
  const ingName    = (document.getElementById('f-name')?.value       || '').trim().toLowerCase();
  const sourceType = (document.getElementById('f-ed-sourcetype')?.value || 'plant').toLowerCase();

  const toActivateAllergens = new Set();

  for (const entry of _EXTRACT_ALLERGEN_KB) {
    const taxaMatch = entry.taxa.some(t => sciName && sciName.includes(t));
    const nameMatch = entry.names.some(n => {
      // Whole-word match — avoids "peanut" matching "Japanese" etc.
      const rx = new RegExp('\\b' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
      return rx.test(ingName);
    });
    if (taxaMatch || nameMatch) entry.allergens.forEach(a => toActivateAllergens.add(a));
  }

  const toActivateDietary = new Set();
  if (_EXTRACT_VEGAN_SOURCES.has(sourceType)) {
    // Only suggest vegan/vegetarian when no animal-derived allergens were detected.
    const hasAnimal = [...toActivateAllergens].some(a => _EXTRACT_ANIMAL_ALLERGENS.has(a));
    if (!hasAnimal) {
      toActivateDietary.add('vegan');
      toActivateDietary.add('vegetarian');
    }
  }

  if (!toActivateAllergens.size && !toActivateDietary.size) return [];

  const filled = [];

  toActivateAllergens.forEach(value => {
    const btn = document.querySelector(`#f-allergen-chips [data-allergen="${value}"]`);
    if (btn && !btn.classList.contains('on')) {
      btn.classList.add('on');
      const label = (typeof PROP_ALLERGEN_CATALOG !== 'undefined' ? PROP_ALLERGEN_CATALOG : []).find(c => c.value === value)?.label || value;
      filled.push(label);
    }
  });

  toActivateDietary.forEach(value => {
    const btn = document.querySelector(`#f-dietary-chips [data-dietary="${value}"]`);
    if (btn && !btn.classList.contains('on')) {
      btn.classList.add('on');
      const label = (typeof PROP_DIETARY_CATALOG !== 'undefined' ? PROP_DIETARY_CATALOG : []).find(c => c.value === value)?.label || value;
      filled.push(label);
    }
  });

  // Expand the allergens section so the user sees what was filled.
  if (filled.length) {
    const sec = document.querySelector('.form-section.ing-collapsible[data-ing-section="allergens"]');
    if (sec) sec.classList.remove('collapsed');
  }

  return filled;
}

// Blur handler for f-taxonname — fires only when class is 'extract' so
// typing a taxon name (without clicking Photo) still triggers the autofill.
function _tryAutoFillExtractAllergensOnBlur() {
  const cls = (document.getElementById('f-ingclass')?.value || '').trim();
  if (cls !== 'extract') return;
  const filled = _autoFillExtractAllergensDietary();
  if (filled.length) toast(flMsg('ui.ingf.autofilled', { p0: filled.join(', ') }, "Auto-filled: {{p0}}"), 'success');
}

async function _fetchBotanicalPhoto() {
  const nameInput = document.getElementById('f-taxonname');
  const btn       = document.getElementById('taxon-photo-btn');
  const preview   = document.getElementById('taxon-photo-preview');
  const imgEl     = document.getElementById('taxon-photo-img');
  const msgEl     = document.getElementById('taxon-photo-msg');
  const hiddenUrl = document.getElementById('f-taxon-imageurl');
  if (!nameInput || !btn || !preview || !imgEl || !msgEl || !hiddenUrl) return;
  const idInput = document.getElementById('f-taxonid');
  let sciName = (nameInput.value || '').trim();
  const taxonId = (idInput?.value || '').trim();
  const orig = btn.innerHTML;
  btn.innerHTML = '⋯';
  btn.disabled = true;
  // Don't let a blocked/slow request hang the button forever — bound every
  // fetch with an AbortController timeout so it always resolves or errors.
  const fetchT = (url, opts, ms = 8000) => {
    const c = new AbortController();
    const timer = setTimeout(() => c.abort(), ms);
    return fetch(url, { ...(opts || {}), signal: c.signal }).finally(() => clearTimeout(timer));
  };
  try {
    // No scientific name yet? Resolve it from the Taxon ID via NCBI E-utilities
    // first, so the Photo button works straight off a bare Taxon ID.
    if (!sciName && taxonId) {
      msgEl.style.color = 'var(--dk-muted, #64748b)';
      preview.style.display = ''; imgEl.style.display = 'none';
      msgEl.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-form.text.assigned.63ab570172", { defaultValue: "Resolving name from NCBI Taxon ID…" }) : ('Resolving name from NCBI Taxon ID…'));
      const r = await fetchT(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=taxonomy&id=${encodeURIComponent(taxonId)}&retmode=json`);
      if (!r.ok) throw new Error(flMsg('ui.ingf.ncbi_status', { p0: r.status }, "NCBI returned {{p0}}"));
      const j = await r.json();
      sciName = j?.result?.[String(taxonId)]?.scientificname || '';
      if (!sciName) throw new Error(flMsg('ui.ingf.ncbi_no_organism', { p0: taxonId }, "no organism for NCBI Taxon #{{p0}}"));
      nameInput.value = sciName;   // fill it in so the user sees what resolved
    }
    if (!sciName) {
      preview.style.display = '';
      imgEl.style.display = 'none';
      msgEl.style.color = 'var(--dk-red-fg, #dc2626)';
      msgEl.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-form.text.assigned.fac8aada5a", { defaultValue: "Enter a scientific name or a Taxon ID first." }) : ('Enter a scientific name or a Taxon ID first.'));
      return;
    }
    // REST Summary endpoint — returns JSON with thumbnail.source. Encode
    // because species names can contain spaces.
    const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(sciName.replace(/ /g, '_'))}`;
    const resp = await fetchT(url, { headers: { Accept: 'application/json' } });
    if (!resp.ok) throw new Error(flMsg('ui.ingf.wiki_status', { p0: resp.status }, "Wikipedia returned {{p0}}"));
    const json = await resp.json();
    const thumb = json?.thumbnail?.source || json?.originalimage?.source;
    if (!thumb) throw new Error(flMsg('ui.ingf.wiki_no_image', null, "No image on the Wikipedia page for this species."));
    hiddenUrl.value = thumb;
    imgEl.src = thumb;
    imgEl.style.display = '';
    preview.style.display = '';
    msgEl.style.color = 'var(--dk-green-fg, #15803d)';
    // The same Wikipedia summary call also returns `extract` (first
    // paragraph) and `description` (short one-line). Mine them for any
    // extract-class fields we can fill automatically — currently the
    // origin/region. Also fire the allergen/dietary KB autofill here
    // so the Photo button handles all auto-population in one shot.
    // Pure lookups; conservative — never overwrite user data.
    const filledExtras   = _autoFillFromWikipediaExtract(json);
    const filledAllergen = _autoFillExtractAllergensDietary();
    const allFilled = [...filledExtras, ...filledAllergen];
    const filledStr = allFilled.length ? flMsg('ui.ingf.wiki_filled', { p0: allFilled.join(', ') }, " · Filled: {{p0}}") : '';
    msgEl.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-form.text.assigned.ceba0287e0", { defaultValue: "From Wikipedia · {{p0}}{{p1}}", p0: json.title || sciName, p1: filledStr }) : (`From Wikipedia · ${json.title || sciName}${filledStr}`));
  } catch (e) {
    preview.style.display = '';
    imgEl.style.display = 'none';
    msgEl.style.color = 'var(--dk-red-fg, #dc2626)';
    const why = (e && e.name === 'AbortError') ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-form.ui.var.c319b21fc6", { defaultValue: "request timed out" }) : ('request timed out')) : (e.message || e);
    msgEl.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-form.text.assigned.b0ed9f585e", { defaultValue: "Couldn't fetch a photo — {{p0}}.", p0: why }) : (`Couldn't fetch a photo — ${why}.`));
  } finally {
    btn.innerHTML = orig;
    btn.disabled = false;
  }
}

// Class rows whose data the ingredient being edited already has — shown even
// under Auto-detect so a legacy class-less record never hides its own data.
let _ingClassRowsWithData = new Set();
let _ingClassSwitchedByUser = false;   // true only inside the class picker's onchange
function _ingClassRowsFromRecord(ing) {
  const out = new Set();
  if (!ing) return out;
  if (ing.taxon) out.add('taxon');
  if (ing.sequence && ing.sequence.raw) out.add('sequence');
  if (ing.sequenceDetails) out.add('seqDetails');
  if (ing.extractDetails) out.add('extract');
  if (ing.polymerDetails) out.add('polymer');
  if (ing.surfactantDetails) out.add('surfactant');
  if (ing.pigmentDetails) out.add('pigment');
  if (ing.fragranceDetails) out.add('fragrance');
  if ((ing.mixtureComponents || []).length) out.add('mixture');
  if (ing.packagingDetails) out.add('packaging');
  return out;
}
// Picking Packaging ticks "Not mixed in" (a part per unit), unless the stock unit is already a mass or volume.
function _ingPackagingMarkNotMixed() {
  const nm = document.getElementById('f-notmixed');
  const su = document.getElementById('f-stockunit');
  const counted = !su || !String(su.value || '').trim() || (typeof _ingIsCountUnit === 'function' && _ingIsCountUnit(su.value));
  if (nm && !nm.checked && counted) { nm.checked = true; if (typeof _ingStockUnitSync === 'function') _ingStockUnitSync(); }
}
function _onIngClassChange(cls) {
  const base = _ING_CLASS_RELEVANT_ROWS[cls || ''] || _ING_CLASS_RELEVANT_ROWS[''];
  const relevant = cls ? base : new Set([...base, ..._ingClassRowsWithData]);
  document.querySelectorAll('[data-class-row]').forEach(el => {
    const key = el.getAttribute('data-class-row');
    el.style.display = relevant.has(key) ? '' : 'none';
  });
  // A section with nothing to show hides whole; Auto-detect says how to get them.
  const clsSec = document.getElementById('f-class-section');
  if (clsSec) {
    const any = [...clsSec.querySelectorAll('[data-class-row]')].some(el => el.style.display !== 'none');
    clsSec.style.display = any ? '' : 'none';
    const t = document.getElementById('f-class-section-title');
    if (t) t.textContent = cls ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-form.text.assigned.f8f2994310", { defaultValue: "{{p0}} details", p0: cls.charAt(0).toUpperCase() + cls.slice(1).replace('-', ' ') }) : (`${cls.charAt(0).toUpperCase() + cls.slice(1).replace('-', ' ')} details`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-form.text.assigned.5cc82a6c17", { defaultValue: "Class details" }) : ('Class details'));
  }
  const stSec = document.getElementById('f-structure-section');
  const smRow = document.getElementById('f-smiles-row');
  if (stSec && smRow) stSec.style.display = smRow.style.display === 'none' ? 'none' : '';
  // Sequences draw their structure from the sequence, so their (still empty)
  // preview box must stay reachable; see the :has() rule in styles.css.
  if (smRow) smRow.dataset.seq = (cls === 'sequence' || (document.getElementById('f-seqraw')?.value || '').trim()) ? '1' : '';
  // Packaging (6 Dec): chemistry fields (CAS, MW, density, purity, Tg, reactive groups,
  // allergens) mean nothing for a jar or a wick, so they hide. A value already saved
  // stays shown, so nothing on the record goes out of sight.
  const _pack = cls === 'packaging';
  // Allergens & Dietary also hide for a polymer or pigment (DF-1215b M3: a latex binder's form asked for food allergens),
  // by its class or, unclassed, the likely one; saved allergens keep it shown.
  const _eff = cls || (typeof _ingClassGuess === 'function' ? _ingClassGuess({ function: (document.getElementById('f-function') || {}).value || '', name: (document.getElementById('f-name') || {}).value || '' }) : '');
  const _noFood = _eff === 'polymer' || _eff === 'pigment';
  document.querySelectorAll('[data-chem-field]').forEach(el => {
    const allerg = el.dataset.ingSection === 'allergens';
    if (allerg && _noFood) { el.style.display = el.querySelector('.ing-filter-chip.on, input[type=checkbox]:checked') ? '' : 'none'; return; }
    const keep = !_pack || [...el.querySelectorAll('input:not([type=hidden]), select')].some(i =>
      (i.type === 'checkbox' || i.type === 'radio') ? i.checked
        : (String(i.value || '').trim() && i.tagName !== 'SELECT' && i.id !== 'f-density-unit' && i.id !== 'f-chemname'));
    el.style.display = keep ? '' : 'none';
  });
  // Picking Packaging marks it "Not mixed in" (a part per unit) unless the stock unit is a mass or volume.
  if (_pack && _ingClassSwitchedByUser) _ingPackagingMarkNotMixed();
  const pickHint = document.getElementById('ingclass-pick-hint');
  if (pickHint) pickHint.style.display = cls ? 'none' : '';
  // When the polymer panel appears, attempt to parse Mn from the name
  // (PEG-400, PVP K-30, etc.) — only fills the Mn field if blank, so
  // edit-mode users keep their saved values.
  if (cls === 'polymer' && typeof _autoExtractPolymerMnNow === 'function') {
    setTimeout(_autoExtractPolymerMnNow, 0);
    setTimeout(_renderPolyFieldPreview, 0);   // show the inline [ ]ₙ preview if a repeat-unit SMILES is already set
  }
  // Same for surfactant: HLB lookup table covers ~50 commercial
  // surfactants (Tween/Span/Brij/Triton/SLS/SLES/cocamidopropyl/etc.)
  if (cls === 'surfactant' && typeof _autoExtractSurfactantHlbNow === 'function') {
    setTimeout(_autoExtractSurfactantHlbNow, 0);
  }
  // For extract: run allergen/dietary autofill based on ingredient name
  // so users who pick the class after typing the name still get suggestions.
  if (cls === 'extract') {
    setTimeout(() => {
      const filled = _autoFillExtractAllergensDietary();
      if (filled.length) toast(flMsg('ui.ingf.autofilled', { p0: filled.join(', ') }, "Auto-filled: {{p0}}"), 'success');
    }, 0);
  }
  // Adapt the SMILES section's label + hint + help text.
  const copy = _ING_SMILES_COPY[cls || ''] || _ING_SMILES_COPY[''];
  const lbl  = document.getElementById('f-smiles-label');
  const hint = document.getElementById('f-smiles-hint');
  const help = document.getElementById('f-smiles-help');
  if (lbl)  lbl.firstChild.textContent = copy.label + ' ';
  if (hint) hint.textContent = copy.hint;
  if (help) {
    if (copy.help) { help.textContent = copy.help; help.style.display = ''; }
    else { help.textContent = ''; help.style.display = 'none'; }
  }
}

// opts.inlineMount: render the form into this element (edit-in-place on the
// ingredient detail's Identification tab) instead of the classic popup. When
// set, opts.onSaveReady(saveFn) receives the save trigger so the caller can wire
// its own Save button. With no opts it behaves exactly as before (modal).
// Grade choices = the standard grades + every grade already used in the
// library (A–Z after the presets), so a lab's own grade ("Coatings",
// "Cosmetic") is a pick, not an amber "Custom value" warning on every edit
// (build 34i). Case-insensitive: a library "technical" doesn't duplicate.
const _ING_GRADE_PRESETS = ['ACS Reagent', 'HPLC', 'USP', 'NF', 'FCC', 'Technical', 'Laboratory', 'Pharmaceutical', 'Food'];
function _ingGradeOptions() {
  const seen = new Set(_ING_GRADE_PRESETS.map(g => g.toLowerCase()));
  const extra = [];
  ((typeof db !== 'undefined' && db.ingredients) || []).forEach(i => {
    const g = String((i && i.grade) || '').trim();
    if (g && !seen.has(g.toLowerCase())) { seen.add(g.toLowerCase()); extra.push(g); }
  });
  extra.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return ['', ..._ING_GRADE_PRESETS, ...extra];
}
function openIngredientModal(id, opts) {
  opts = opts || {};
  _igForceSave = false;
  _ensureIngFormSectionCss();
  _currentEditIngId = id || null;
  // Reset bulk-autofill state on every open so a stale fetch from a
  // previous (closed) modal doesn't bleed into this create flow.
  // Also release the re-entrancy lock — if the previous modal was
  // closed mid-fetch, the lock would otherwise stay true forever
  // (the in-flight fetch's finally runs against a destroyed DOM).
  _pendingFormSafety = null;
  _autofillSnapshot = null;
  _autofillInFlight = false;
  if (typeof ingUsdaFormReset === 'function') ingUsdaFormReset();   // a USDA pick from the last form isn't carried over
  if (typeof ingExNameReset === 'function') ingExNameReset();   // no example carried over from the last form
  const ing = id ? db.ingredients.find(x => x.id === id) : null;
  // Supplier is read-only once the ingredient has approved sources (Inventory tab):
  // it mirrors the primary source, and two edit surfaces for one fact is how the
  // legacy string drifted from the sources list.
  const _ingSupplierLocked = !!(ing && typeof ingSources === 'function' && ingSources(ing).length);
  const _ingFormBody = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-form.ui.var.c68be18d14", { defaultValue: "<!-- Mass-toggle row — lets users skip clicking 6 headers when they want to fill in everything (e.g. importing a fully-spec'd SDS), or shrink the form back to essentials after expanding. --> <div class=\"ing-form-toggles\" style=\"display:flex;justify-content:flex-end;gap:14px;font-size:11.5px;color:var(--text-muted);margin-bottom:6px\"> <a href=\"#\" onclick=\"event.preventDefault();expandAllIngFormSections()\" style=\"color:var(--primary);text-decoration:none\">{{p0}}</a> <span style=\"color:var(--border)\">·</span> <a href=\"#\" onclick=\"event.preventDefault();collapseAllIngFormSections()\" style=\"color:var(--primary);text-decoration:none\">{{p1}}</a> </div> <section class=\"form-section ing-collapsible\" data-ing-section=\"identification\"> {{p2}} <div class=\"form-grid\"> {{p3}} <div class=\"form-group span-2\"> <label>{{p4}}</label> <input id=\"f-name\" value=\"{{p5}}\" data-prev=\"{{p6}}\" placeholder=\"{{p7}}\" required oninput=\"onIngNameInput(this)\" autocomplete=\"off\" onblur=\"setTimeout(() => { const b = document.getElementById('f-name-ex'); if (b) b.remove(); }, 150)\" /> <div style=\"font-size:11px;color:var(--text-muted);margin-top:2px\">{{p8}} <a href=\"#\" onclick=\"ingUsdaOpen();return false\" style=\"color:var(--primary);font-weight:600;white-space:nowrap\" data-tip=\"{{p9}}\">{{p10}}</a></div> </div> <div class=\"form-group span-2\" data-chem-field> <label>{{p11}}</label> <input id=\"f-chemname\" value=\"{{p12}}\" placeholder=\"{{p13}}\" oninput=\"this.dataset.touched='1'\" /> <div style=\"font-size:11px;color:var(--text-muted);margin-top:2px\" data-tip=\"{{p14}}\">{{p15}}</div> </div> <div class=\"form-group span-2\"> <label>{{p16}}</label> <input id=\"f-inci\" value=\"{{p17}}\" placeholder=\"{{p18}}\" translate=\"no\" /> </div> <!-- CAS + Catalog placed BEFORE Ingredient Class because for the 80%+ chemist case \"type name <span class=\"fl-ar fl-ar-e\"></span> enter CAS <span class=\"fl-ar fl-ar-e\"></span> click Look up\" is the fast path that auto-fills MW / density / GHS / SMILES / GHS pictograms. Class still sits inside Identification below, where users adding a non-default class (peptide / extract / polymer / …) find it naturally next. --> <div class=\"form-group\" data-chem-field> <label>{{p19}}</label> <div style=\"position:relative\"> <div style=\"display:flex;gap:6px\"> <input id=\"f-cas\" value=\"{{p20}}\" placeholder=\"{{p21}}\" style=\"flex:1\" onfocus=\"document.getElementById('cas-suggestions').style.display='none'\" oninput=\"validateCasFormat(this.value)\" /> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"searchCasFromPubchem()\" style=\"white-space:nowrap\"><img class=\"search-icon\" src=\"icns-svg/menu-bar/search.svg?v=a511dc8d72\" alt=\"\"> {{p22}}</button> </div> <div id=\"cas-suggestions\" style=\"display:none;position:absolute;top:100%;left:0;right:0;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:6px;box-shadow:var(--shadow-md);z-index:9999;max-height:180px;overflow-y:auto;margin-top:2px\"></div> </div> <!-- Bulk-autofill status chip — populated by _bulkAutofillFromCas when the user picks a CAS suggestion. Shows what got filled (MW / MF / SMILES / structure / GHS) and an Undo-all link. Hidden by default. --> <div id=\"autofill-chip\" style=\"display:none;font-size:12px;margin-top:6px;padding:6px 10px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:6px\"></div> <div id=\"cas-warning\" style=\"font-size:11px;color:var(--dk-amber-fg, #d97706);margin-top:3px;display:{{p23}}\"><span class=\"fl-warn\" aria-hidden=\"true\"></span> <span id=\"cas-warning-text\">{{p24}}</span></div> </div> <div class=\"form-group\"> <label>{{p25}}</label> <div style=\"position:relative\"> <div style=\"display:flex;gap:6px\"> <input id=\"f-catalog\" value=\"{{p26}}\" placeholder=\"{{p27}}\" style=\"flex:1\" onfocus=\"document.getElementById('catalog-suggestions').style.display='none'\" /> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"lookupCatalogNumber()\" title=\"{{p28}}\" style=\"white-space:nowrap\"><img class=\"search-icon\" src=\"icns-svg/menu-bar/search.svg?v=a511dc8d72\" alt=\"\"></button> </div> <div id=\"catalog-suggestions\" style=\"display:none;position:absolute;top:100%;left:0;right:0;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:6px;box-shadow:var(--shadow-md);z-index:9999;max-height:200px;overflow-y:auto;margin-top:2px\"></div> </div> </div> <div class=\"form-group span-2\"> <label>{{p29}}</label> <select id=\"f-ingclass\"{{p30}} onchange=\"this.dataset.userSet='1';_ingClassSwitchedByUser=true;_onIngClassChange(this.value);_ingClassSwitchedByUser=false;document.getElementById('ingclass-hint').style.display='none'\"> <option value=\"\">{{p31}}</option> {{p32}} </select> <div id=\"ingclass-hint\" style=\"display:none;font-size:12px;margin-top:6px;padding:6px 10px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:6px\"></div> <div id=\"ingclass-pick-hint\" style=\"display:none;font-size:11.5px;color:var(--dk-muted, #64748b);margin-top:4px\">{{p33}}</div> </div> <div class=\"form-group span-2\"> <label>{{p34}}</label> <input id=\"f-aliases\" value=\"{{p35}}\" placeholder=\"{{p36}}\" /> <div style=\"font-size:11px;color:var(--text-muted);margin-top:2px\" data-tip=\"{{p37}}\">{{p38}}</div> </div> </div> </section> <!-- Right after Identification, beside the class picker that opens it (Jun, 17 Dec). Class-specific fields (build 31w): only the chosen / detected class's panel shows (plus any panel that already holds data). With \"Auto-detect\" none do; they used to ALL show, ~2,000px of polymer / pigment / peptide / botanical fields for water. Hidden inputs still save, so nothing is lost by hiding. --> <section class=\"form-section\" data-ing-section=\"class-details\" id=\"f-class-section\"> <h3 class=\"ing-section-h\" style=\"cursor:default\"><span id=\"f-class-section-title\">{{p39}}</span></h3> <div class=\"form-grid\"> <div class=\"form-group span-2\" id=\"f-taxon-row\" data-class-row=\"taxon\"> <label>{{p40}} <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px\">{{p41}}</span></label> <div style=\"display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap\"> <div style=\"display:flex;flex-direction:column;gap:2px\"> <span style=\"font-size:10px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em;font-weight:600\">{{p42}}</span> <input id=\"f-taxonid\" type=\"number\" min=\"1\" value=\"{{p43}}\" placeholder=\"{{p44}}\" style=\"width:120px\" /> </div> <div style=\"display:flex;flex-direction:column;gap:2px;flex:1;min-width:180px\"> <span style=\"font-size:10px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em;font-weight:600\">{{p45}}</span> <input id=\"f-taxonname\" value=\"{{p46}}\" placeholder=\"{{p47}}\" onblur=\"_tryAutoFillExtractAllergensOnBlur()\" /> </div> <button type=\"button\" id=\"taxon-photo-btn\" class=\"btn btn-secondary btn-sm\" onclick=\"_fetchBotanicalPhoto()\" title=\"{{p48}}\" style=\"white-space:nowrap;height:38px\">{{p49}}</button> <input type=\"hidden\" id=\"f-taxon-imageurl\" value=\"{{p50}}\" /> </div> <div id=\"taxon-photo-preview\" style=\"display:{{p51}};margin-top:8px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:8px;padding:10px;text-align:center;position:relative\"> <img id=\"taxon-photo-img\" src=\"{{p52}}\" alt=\"{{p53}}\" style=\"max-width:100%;max-height:160px;border-radius:4px;display:{{p54}}\" onerror=\"this.style.display='none'\" /> <div id=\"taxon-photo-msg\" style=\"font-size:11px;color:var(--dk-green-fg, #15803d);margin-top:4px\"></div> </div> <div style=\"font-size:11px;color:var(--text-muted);margin-top:2px\">{{p55}} <a href=\"https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi\" target=\"_blank\" rel=\"noopener\" style=\"color:var(--primary)\">{{p56}} <span class=\"fl-ar fl-ar-ne\"></span></a>{{p57}}</div> </div> <div class=\"form-group span-2\" id=\"f-seq-row\" data-class-row=\"sequence\"> <label>{{p58}} <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px\">{{p59}}</span></label> <div style=\"display:flex;gap:6px;align-items:flex-start\"> <select id=\"f-seqtype\" style=\"flex:0 0 110px\" onchange=\"_updateSequenceProps()\"> <option value=\"\">{{p60}}</option> <option value=\"peptide\" {{p61}}>{{p62}}</option> <option value=\"oligo\" {{p63}}>{{p64}}</option> </select> <input id=\"f-seqraw\" value=\"{{p65}}\" placeholder=\"{{p66}}\" style=\"flex:1;font-family:ui-monospace,monospace;font-size:13px\" oninput=\"_updateSequenceProps()\" /> </div> <!-- Computed-properties chip — populated by _updateSequenceProps on every keystroke. Length / MW / pI / net charge at pH 7.4 derived deterministically from the 1-letter sequence; no network calls. Hidden until the user types a recognizable peptide. --> <div id=\"seq-props\" style=\"display:none;font-size:12px;margin-top:6px;padding:6px 10px;background:var(--dk-violet-bg, #faf5ff);border:1px solid var(--dk-violet-line, #e9d5ff);border-radius:6px;color:#6b21a8\"></div> <div style=\"font-size:11px;color:var(--text-muted);margin-top:2px\"> {{p67}} </div> </div> {{p68}} {{p69}} {{p70}} {{p71}} {{p72}} {{p73}} {{p74}} {{p75}} </div> </section> <!-- Reactive groups (js/reactive.js), right after the class details: the inline editor and the ingredient page keep them in the Class & details box (Jun, 28 Oct: \"make sure modal editor and inline editor are aligned\"). --> {{p76}} <section class=\"form-section ing-collapsible\" data-ing-section=\"physical-properties\"> {{p77}} <!-- Ordered physical-first: the three PubChem-fillable physical properties (State, MW, Density) come first, then the quality/spec pair (Grade, Purity) which flows into the Sourcing section below. Density spans the full row so its value + unit + lookup controls don't cram. --> <div class=\"form-grid\"> <div class=\"form-group\"> <label>{{p78}}</label> <div style=\"position:relative\"> <div style=\"display:flex;gap:6px;align-items:stretch\"> <div style=\"flex:1\">{{p79}}</div> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"lookupPhysicalState()\" title=\"{{p80}}\" style=\"white-space:nowrap\"><img class=\"search-icon\" src=\"icns-svg/menu-bar/search.svg?v=a511dc8d72\" alt=\"\"></button> </div> <div id=\"state-suggestions\" style=\"display:none;position:absolute;top:100%;left:0;right:0;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:6px;box-shadow:var(--shadow-md);z-index:9999;max-height:220px;overflow-y:auto;margin-top:2px\"></div> </div> </div> <div class=\"form-group\" data-chem-field> <label>{{p81}}</label> <div style=\"display:flex;gap:6px\"> <input id=\"f-mw\" type=\"number\" step=\"0.01\" value=\"{{p82}}\" placeholder={{p83}} style=\"flex:1\" oninput=\"if(typeof flRxFormWire==='function')flRxFormWire()\" /> <button type=\"button\" class=\"btn btn-secondary btn-sm\" id=\"mw-lookup-btn\" onclick=\"lookupMolecularWeight()\" title=\"{{p84}}\" style=\"white-space:nowrap\"><img class=\"search-icon\" src=\"icns-svg/menu-bar/search.svg?v=a511dc8d72\" alt=\"\"></button> </div> <div id=\"mw-msg\" style=\"font-size:11px;color:var(--dk-muted, #64748b);margin-top:3px;display:none\"></div> </div> <div class=\"form-group\" data-chem-field> <label data-tip=\"{{p85}}\">Tg <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px\">(°C)</span></label> <input id=\"f-tg\" type=\"number\" step=\"0.1\" data-unit=\"°C\" value=\"{{p86}}\" placeholder=\"°C\" /> </div> <div class=\"form-group\" data-chem-field> <label>{{p87}}</label> <div style=\"position:relative\"> <div style=\"display:flex;gap:6px\"> <input id=\"f-density\" type=\"number\" step=\"0.001\" value=\"{{p88}}\" placeholder={{p89}} style=\"flex:1;min-width:0\" onfocus=\"document.getElementById('density-suggestions').style.display='none'\" /> <input id=\"f-density-unit\" list=\"density-unit-list\" value=\"{{p90}}\" style=\"width:84px;flex:none\" placeholder=\"{{p91}}\" autocomplete=\"off\" /> <datalist id=\"density-unit-list\" data-fl-order=\"source\"> {{p92}} </datalist> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"lookupDensity()\" title=\"{{p93}}\" style=\"white-space:nowrap\"><img class=\"search-icon\" src=\"icns-svg/menu-bar/search.svg?v=a511dc8d72\" alt=\"\"></button> </div> <div id=\"density-suggestions\" style=\"display:none;position:absolute;top:100%;left:0;right:0;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:6px;box-shadow:var(--shadow-md);z-index:9999;max-height:200px;overflow-y:auto;margin-top:2px\"></div> </div> </div> <div class=\"form-group\" data-chem-field> <label for=\"f-solids\" data-tip=\"{{p94}}\">{{p95}} <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px\">(%)</span></label> <input id=\"f-solids\" type=\"number\" step=\"0.1\" min=\"0\" max=\"100\" data-unit=\"%\" value=\"{{p96}}\" placeholder=\"{{p97}}\" /> </div> <div class=\"form-group\"> <label for=\"f-stockunit\" data-tip=\"{{p98}}\">{{p99}}</label> {{p100}} </div> <div class=\"form-group\"> <label>{{p101}} <span id=\"f-unitmass-noun\" translate=\"no\">{{p102}}</span></label> <div style=\"display:flex;gap:6px\"> <input id=\"f-unitmass\" type=\"number\" step=\"any\" min=\"0\" value=\"{{p103}}\" placeholder={{p104}} oninput=\"_ingStockUnitSync()\" style=\"flex:1;min-width:0\" title=\"{{p105}}\" /> <select id=\"f-unitmass-unit\" style=\"width:84px;flex:none;padding-top:2px;padding-bottom:2px\">{{p106}}</select> </div> <div id=\"f-unitmass-need\" style=\"display:{{p107}};font-size:11.5px;color:var(--warning-text,#b45309);margin-top:3px\">{{p108}}</div> <label style=\"display:block;margin-top:6px;font-weight:400;text-transform:none;letter-spacing:0;font-size:12px;line-height:1.4;cursor:pointer\"><input id=\"f-notmixed\" type=\"checkbox\"{{p109}} onchange=\"_ingStockUnitSync()\" style=\"width:auto;margin:0 5px 0 0;vertical-align:-2px\" /><span data-tip=\"{{p110}}\">{{p111}}</span></label> </div> <div class=\"form-group\"> <label>{{p112}}</label> {{p113}} </div> <div class=\"form-group\" data-chem-field> <label>{{p114}} <span style=\"font-weight:400;color:var(--text-muted)\">{{p115}}</span></label> <input id=\"f-purity\" type=\"number\" step=\"any\" min=\"0\" max=\"100\" value=\"{{p116}}\" placeholder=\"{{p117}}\" title=\"{{p118}}\" /> </div> </div> </section> <section class=\"form-section ing-collapsible\" data-ing-section=\"sourcing\"> {{p119}} <div class=\"form-grid\"> <div class=\"form-group span-2\"> <label>{{p120}}</label> <div style=\"position:relative\"> <div style=\"display:flex;gap:6px\"> <input id=\"f-supplier\" class=\"{{p121}}\" value=\"{{p122}}\" placeholder=\"{{p123}}\" style=\"flex:1{{p124}}\" autocomplete=\"off\" role=\"combobox\" aria-autocomplete=\"list\" aria-controls=\"supplier-suggestions\" aria-expanded=\"false\" onfocus=\"_ingSupplierType(true)\" oninput=\"_ingSupplierType()\" onkeydown=\"_ingSupKey(event)\"{{p125}} /> {{p126}} </div> {{p127}} <div id=\"supplier-suggestions\" style=\"display:none;position:absolute;top:100%;left:0;right:0;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:6px;box-shadow:var(--shadow-md);z-index:9999;max-height:300px;overflow-y:auto;margin-top:2px\"></div> </div> </div> </div> </section> <section class=\"form-section ing-collapsible\" data-ing-section=\"function-storage\"> {{p128}} <div class=\"form-grid\"> <div class=\"form-group span-2\"> <label>{{p129}}</label> {{p130}} </div> <div class=\"form-group span-2\"> <label>{{p131}}</label> <input id=\"f-storage\" list=\"f-storage-list\" value=\"{{p132}}\" placeholder=\"{{p133}}\" />{{p134}} <div style=\"margin-top:6px;display:flex;flex-wrap:wrap;gap:5px\"> {{p135}}{{p136}} </div> </div> <div class=\"form-group span-2\"> <label>{{p137}}</label> <textarea id=\"f-notes\">{{p138}}</textarea> </div> </div> </section> <section class=\"form-section ing-collapsible\" data-ing-section=\"cost\"> {{p139}} <div class=\"form-grid\"> <div class=\"form-group span-2\"> <label>{{p140}}</label> <div style=\"display:flex;gap:6px;align-items:center;flex-wrap:wrap\"> <input id=\"f-cost-value\" type=\"number\" step=\"0.01\" min=\"0\" value=\"{{p141}}\" oninput=\"_ingStockUnitSync()\" placeholder=\"{{p142}}\" style=\"width:120px\" /> <select id=\"f-cost-currency\" style=\"width:104px\"> {{p143}} </select> <span style=\"color:var(--dk-faint, #94a3b8)\">{{p144}}</span> <!-- Unit + define-unit as ONE field (build 32b): [ kg | + ], the drawn plus in a divided cap, instead of a detached box with a \"＋\" glyph. --> <span class=\"fl-input-add\"> <input id=\"f-cost-unit\" class=\"fl-unit-combo\" data-unit-list=\"fl-units-cost\" value=\"{{p145}}\" oninput=\"_ingStockUnitSync()\" onchange=\"_ingStockUnitSync()\" autocomplete=\"off\" spellcheck=\"false\" placeholder=\"{{p146}}\" /> <button type=\"button\" data-tip=\"{{p147}}\" aria-label=\"{{p148}}\" onclick=\"openDefineUnitModal('', name => { if (name) { const r = document.getElementById('f-cost-unit'); if (r) r.value = name; } })\"><svg viewBox=\"0 0 12 12\" aria-hidden=\"true\"><path d=\"M6 2v8M2 6h8\"/></svg></button> </span> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"lookupCostPrice()\" data-tip=\"{{p149}}\" style=\"white-space:nowrap;height:38px\"><img class=\"search-icon\" src=\"icns-svg/menu-bar/search.svg?v=a511dc8d72\" alt=\"\"> {{p150}}</button> {{p151}} </div> <div id=\"cost-lookup-msg\" style=\"font-size:11px;color:var(--dk-muted, #64748b);margin-top:4px\"></div> <div style=\"font-size:11px;color:var(--dk-muted, #64748b);margin-top:4px\">{{p152}}</div> </div> </div> </section> <section class=\"form-section ing-collapsible\" data-ing-section=\"structure\" id=\"f-structure-section\"> {{p153}} <div class=\"form-grid\"> <div class=\"form-group span-2\" id=\"f-smiles-row\" data-class-row=\"smiles\"> <label id=\"f-smiles-label\">{{p154}} <span id=\"f-smiles-hint\" style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px\"></span></label> <div style=\"display:flex;gap:6px;align-items:stretch\"> <input id=\"f-smiles\" value=\"{{p155}}\"{{p156}} placeholder=\"{{p157}}\" style=\"flex:1;font-family:ui-monospace,monospace;font-size:13px\" oninput=\"this.dataset.derived=''\" /> <!-- The drawn structure's molfile: SMILES carries connectivity but no COORDINATES, so without this every reopen re-lays-out the molecule and the chemist's arrangement is thrown away. Hidden input so the existing save handler picks it up like f-inchikey does. --> <input type=\"hidden\" id=\"f-structure-mol\" value=\"{{p158}}\" /> {{p159}} <button type=\"button\" id=\"struct-lookup-btn\" class=\"btn btn-secondary btn-sm\" onclick=\"lookupStructureFromPubchem()\" style=\"white-space:nowrap\" title=\"{{p160}}\"><img class=\"search-icon\" src=\"icns-svg/menu-bar/search.svg?v=a511dc8d72\" alt=\"\"> {{p161}}</button> </div> <!-- InChIKey: a canonical 27-char identity hash derived from the SMILES. Computed by RDKit-JS on Render; stashed in this hidden input so the save handler picks it up. Existing value pre-loaded if the ingredient already has one. --> <input type=\"hidden\" id=\"f-inchikey\" value=\"{{p162}}\" /> <!-- Dedup-on-Render banner. Hidden by default; _flagDuplicateInChIKey() pops it in after Render computes a key matching another ingredient's. Non-blocking warning — user can still save. --> <div id=\"f-inchikey-dup\" style=\"display:none;margin-top:6px;padding:7px 10px;background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #92400e)\"></div> <!-- The picture and the control that produces it live together. The row above is about IDENTITY (what the molecule is: SMILES, a drawing, a PubChem lookup); Render… only decides who DRAWS it, so sitting among the identity buttons read as a fourth way to change the structure. The box is always present now — it is where Render… lives, so it cannot start hidden. --> <!-- Fixed height on purpose: the box is a VIEWPORT, not a wrapper. A 300px RDKit SVG, a PubChem PNG and the empty state are all different sizes, and letting the box track them made the whole form jump on every render. The stage centres whatever it holds and scales it down to fit. --> <div id=\"struct-preview\" class=\"struct-preview\"> <div class=\"struct-preview-tools\"> <span class=\"bulk-export-wrap\"> <button type=\"button\" id=\"struct-render-btn\" class=\"btn btn-secondary btn-sm\" onclick=\"_toggleStructRenderMenu(event)\" aria-haspopup=\"menu\" style=\"white-space:nowrap\" title=\"{{p163}}\">{{p164}}</button> </span> </div> <div class=\"struct-preview-stage\"> <img id=\"struct-img\" alt=\"{{p165}}\" style=\"display:none\" /> <div id=\"struct-msg\" style=\"font-size:12px;color:var(--dk-faint, #94a3b8)\">{{p166}}</div> </div> <a id=\"struct-link\" href=\"#\" target=\"_blank\" rel=\"noopener\" style=\"display:none;font-size:11px;color:var(--primary)\">{{p167}} <span class=\"fl-ar fl-ar-ne\"></span></a> </div> <div id=\"struct-props\" style=\"display:none;margin-top:8px\"></div> <div id=\"f-smiles-help\" style=\"font-size:11px;color:var(--text-muted);margin-top:4px;display:none\"></div> </div> </div> </section> <section class=\"form-section ing-collapsible\" data-ing-section=\"safety\"> {{p168}} <div id=\"modal-safety-pane\">{{p169}}</div> </section> <section class=\"form-section ing-collapsible\" data-ing-section=\"documents\"> {{p170}} <div id=\"modal-documents-pane\">{{p171}}</div> </section> <section class=\"form-section ing-collapsible\" data-ing-section=\"allergens\" data-chem-field> {{p172}} {{p173}} </section> <section class=\"form-section ing-collapsible\" data-ing-section=\"custom-fields\"> {{p174}} <div style=\"font-size:11px;color:var(--text-muted);margin-bottom:8px\">{{p175}}</div> {{p176}} <div id=\"cf-rows\">{{p177}}</div> <div class=\"usda-form-row\"> <button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"addCustomFieldRow()\">{{p178}}</button> {{p179}} </div> </section>", p0: flMsg('ui.ingf.expand_all', null, "Expand all"), p1: flMsg('ui.ingf.collapse_all', null, "Collapse all"), p2: _ingSectionHeader(flMsg('ui.ingf.identification', null, "Identification"), 'identification'), p3: uidFieldHtml('ING', db.ingredients, ing?.uid, { compact: true }), p4: flMsg('ui.ingf.ingredient_name', null, "Ingredient Name *"), p5: esc(ing?.name || ''), p6: esc(ing?.name || ''), p7: flMsg('ui.ingf.name_ph', null, "e.g. Sodium Chloride USP-Sigma"), p8: flMsg('ui.ingf.own_label', null, "Your own label: trade name or in-house name."), p9: flMsg('ui.ingf.usda_tip', null, "Fill nutrition per 100 g from USDA FoodData Central"), p10: flMsg('ui.ingf.usda_link', null, "A food? Look up in USDA"), p11: flMsg('ui.ingf.chemical_name', null, "Chemical Name"), p12: esc(ing?.chemicalName || ing?.name || ''), p13: flMsg('ui.ingf.chemname_ph', null, "e.g. Sodium Chloride"), p14: flMsg('ui.ingf.chemname_tip', null, "CAS, MW, density and GHS lookups use this name. It follows the Ingredient Name until you edit it."), p15: flMsg('ui.ingf.chemname_note', null, "Used for CAS, MW and safety lookups."), p16: flMsg('ui.ingf.inci_name', null, "INCI Name"), p17: esc(ing?.inci || (ing && typeof flInciName === 'function' ? flInciName(ing) : '') || ''), p18: flMsg('ui.ingf.inci_ph', null, "e.g. Zinc Oxide"), p19: flMsg('ui.ingf.cas_number', null, "CAS Number"), p20: esc(ing?.cas || ''), p21: flMsg('ui.ingf.cas_ph', null, "e.g. 7647-14-5"), p22: flMsg('ui.ingf.lookup', null, "Look up"), p23: _casWarnText(ing?.cas) ? 'block' : 'none', p24: esc(_casWarnText(ing?.cas)), p25: flMsg('ui.ingf.catalog_no', null, "Catalog #"), p26: esc(ing?.catalog || ''), p27: flMsg('ui.ingf.catalog_ph', null, "e.g. S9625"), p28: flMsg('ui.ingf.catalog_title', null, "Search PubChem for catalog numbers from known suppliers"), p29: flMsg('ui.ingf.ingredient_class', null, "Ingredient Class"), p30: ing?.ingredientClass ? ' data-user-set="1"' : '', p31: flMsg('ui.ingf.class_autodetect', null, "— Auto-detect from PubChem name —"), p32: ['small-molecule','surfactant','polymer','extract','fragrance','pigment','sequence','mixture','packaging'].map(c => `<option value="${c}" ${ing?.ingredientClass === c ? 'selected' : ''}>${c.charAt(0).toUpperCase() + c.slice(1).replace('-', ' ')}</option>`).join(''), p33: flMsg('ui.ingf.class_pick_hint', null, "Pick a class (or look up the CAS) to add its specific fields: surfactant HLB, polymer Mn / Mw, botanical source, peptide sequence…"), p34: flMsg('ui.ingf.aliases', null, "Aliases"), p35: esc((ing?.aliases || []).join(', ')), p36: flMsg('ui.ingf.aliases_ph', null, "e.g. ARC-451, House Pigment Red, NaCl-A"), p37: flMsg('ui.ingf.aliases_tip', null, "Pickers and search match these too, so ARC-451 finds this ingredient whatever its name."), p38: flMsg('ui.ingf.aliases_note', null, "In-house codes, part numbers, nicknames: search finds it by any of them."), p39: flMsg('ui.ingf.class_details', null, "Class details"), p40: flMsg('ui.ingf.ncbi_taxon', null, "NCBI Taxon"), p41: flMsg('ui.ingf.scientific_organism', null, "(scientific organism of origin)"), p42: flMsg('ui.ingf.taxon_id', null, "Taxon ID"), p43: esc(String(ing?.taxon?.ncbiId || '')), p44: flMsg('ui.ingf.taxon_id_ph', null, "e.g. 1747"), p45: flMsg('ui.ingf.scientific_name', null, "Scientific name"), p46: esc(ing?.taxon?.scientificName || ''), p47: flMsg('ui.ingf.sci_name_ph', null, "e.g. Centella asiatica"), p48: flMsg('ui.ingf.photo_title', null, "Fetch a photo from Wikipedia. Uses the scientific name, or resolves it from the Taxon ID via NCBI if the name is blank."), p49: flMsg('ui.ap.photo', null, "Photo"), p50: esc(ing?.taxon?.imageUrl || ''), p51: ing?.taxon?.imageUrl ? '' : 'none', p52: esc(ing?.taxon?.imageUrl || ''), p53: flMsg('ui.ingf.botanical_photo_alt', null, "Botanical photo"), p54: ing?.taxon?.imageUrl ? '' : 'none', p55: flMsg('ui.ingf.taxon_note_1', null, "Optional."), p56: flMsg('ui.ingf.taxon_note_2', null, "Look up at NCBI Taxonomy"), p57: flMsg('ui.ingf.taxon_note_3', null, ". Picker search matches the scientific name. Photo fetched from Wikipedia."), p58: flMsg('ui.ingf.seq_label', null, "Peptide / Oligonucleotide Sequence"), p59: flMsg('ui.ingf.seq_sub', null, "(the structure-defining sequence)"), p60: flMsg('ui.ingf.seq_none', null, "— None —"), p61: ing?.sequence?.type === 'peptide' ? 'selected' : '', p62: flMsg('ui.ingf.seq_peptide', null, "Peptide"), p63: ing?.sequence?.type === 'oligo' ? 'selected' : '', p64: flMsg('ui.ingf.seq_oligo', null, "Oligo"), p65: esc(ing?.sequence?.raw || ''), p66: flMsg('ui.ingf.seq_ph', null, "Peptide: Pal-KTTKS · Oligo: mA*mC*+A/5Phos/"), p67: flMsg('ui.ingf.seq_note', null, "Use 1-letter amino acid codes for peptides (e.g., <code style=\"font-family:ui-monospace,monospace\">Pal-KTTKS</code>). Search matches raw sequences."), p68: _ingExtractPanelHtml(ing), p69: _ingSequencePanelHtml(ing), p70: _ingPolymerPanelHtml(ing), p71: _ingSurfactantPanelHtml(ing), p72: _ingPigmentPanelHtml(ing), p73: _ingFragrancePanelHtml(ing), p74: _ingMixturePanelHtml(ing), p75: _ingPackagingPanelHtml(ing), p76: typeof flRxFormSectionHtml === 'function' ? `<section class="form-section ing-collapsible" data-ing-section="reactive" data-chem-field>
      ${_ingSectionHeader(flMsg('ui.ingf.reactive_groups', null, "Reactive groups"), 'reactive')}
      ${flRxFormSectionHtml(ing)}
    </section>` : '', p77: _ingSectionHeader(flMsg('ui.ingf.physical_properties', null, "Physical Properties"), 'physical-properties'), p78: flMsg('ui.ingf.physical_state', null, "Physical State"), p79: otherSelectHtml('f-state', ['','Solid','Liquid','Gas','Powder','Paste','Gel','Suspension'], ing?.state||''), p80: flMsg('ui.ingf.state_lookup_title', null, "Suggest from PubChem using CAS or name"), p81: flMsg('ui.ingf.molecular_weight', null, "Molecular Weight (g/mol)"), p82: ing?.mw || '', p83: flMsg('ui.ingf.mw_ph', null, "e.g. 58.44"), p84: flMsg('ui.ingf.mw_lookup_title', null, "Auto-fill from PubChem using CAS or name"), p85: flMsg('ui.ingf.tg_tip', null, "Glass transition temperature"), p86: (ing?.tg ?? ing?.polymerDetails?.tg) ?? '', p87: flMsg('ui.col.density', null, "Density"), p88: ing?.density || '', p89: flMsg('ui.ingf.density_ph', null, "e.g. 1.26"), p90: esc(ing?.densityUnit||'g/mL'), p91: flMsg('ui.tpl.unit_placeholder', null, "unit"), p92: ['g/mL','g/cm³','g/L','g/dL','mg/mL','mg/L','µg/mL','µg/L',
                   'kg/m³','kg/L','kg/dm³','kg/cm³',
                   'lb/ft³','lb/in³','lb/gal','lb/gal (UK)',
                   'oz/fl oz','oz/in³','t/m³','lbs/ft³'].map(u => `<option value="${u}">`).join(''), p93: flMsg('ui.ingf.density_lookup_title', null, "Search PubChem experimental density values"), p94: flMsg('ui.ingf.solids_tip', null, "Non-volatile content"), p95: flMsg('ui.ingf.solids', null, "Solids"), p96: esc(String(flIngSolids(ing).value ?? '')), p97: flMsg('ui.ingf.solids_ph', null, "e.g. 50 for a latex"), p98: flMsg('ui.ingf.stock_unit_tip', null, "What inventory counts it in: kg, L, lb, jar…"), p99: flMsg('ui.ingf.stock_unit', null, "Stock unit"), p100: _ingStockUnitLocked(ing)
            ? `<input id="f-stockunit" value="${esc(ing.stockUnit || '')}" disabled translate="no" /><div style="font-size:11.5px;color:var(--text-muted);margin-top:3px">${flMsg('ui.ingf.stock_unit_fixed', { p0: esc(ing.stockUnit || flMsg('ui.ingf.this_unit', null, "this unit")) }, "Fixed at {{p0}} while this ingredient has stock, lots or movements.")}</div>`
            : `<input id="f-stockunit" class="fl-unit-combo" data-unit-list="fl-units-qty" value="${esc(ing?.stockUnit || (_ingStockUnitSuggest(ing).fill ? _ingStockUnitSuggest(ing).unit : ''))}" placeholder="${esc(_ingStockUnitSuggest(ing).unit)}"${ing?.stockUnit ? '' : ' data-auto="1"'} oninput="this.removeAttribute('data-auto');_ingStockUnitSync()" autocomplete="off" translate="no" /><div id="f-stockunit-why" style="font-size:11.5px;color:var(--text-muted);margin-top:3px">${ing?.stockUnit ? '' : esc(_ingStockUnitSuggest(ing).why)}</div>`, p101: flMsg('ui.ingf.weight_per', null, "Weight per"), p102: esc(typeof flPieceNoun === 'function' ? flPieceNoun(ing?.stockUnit) : flMsg('ui.ingf.piece', null, "piece")), p103: esc(ing?.unitMass?.value != null ? String(ing.unitMass.value) : ''), p104: flMsg('ui.ingf.unit_mass_ph', null, "e.g. 0.5"), p105: flMsg('ui.ingf.unit_mass_title', null, "What one piece weighs. Lets a recipe count this ingredient in pieces (1 wick) and still cost, percent, weigh out and deduct stock."), p106: ['mg','g','kg','oz','lb'].map(u => `<option value="${u}"${(ing?.unitMass?.unit || 'g') === u ? ' selected' : ''}>${u}</option>`).join(''), p107: _ingNeedsPieceWeight(ing?.stockUnit || '', ing?.unitMass?.value) ? 'block' : 'none', p108: flMsg('ui.ingf.unit_mass_need', null, "Counted in pieces: add what one weighs, so recipes can cost and weigh it."), p109: ing?.notMixedIn ? ' checked' : '', p110: flMsg('ui.ingf.not_mixed_tip', null, "A part per unit, like a wick or a jar: left out of a recipe's total, counted per piece"), p111: flMsg('ui.ingf.not_mixed', null, "Not mixed in"), p112: flMsg('ui.col.grade', null, "Grade"), p113: otherSelectHtml('f-grade', _ingGradeOptions(), ing?.grade||''), p114: flMsg('ui.col.purity', null, "Purity"), p115: flMsg('ui.ingf.purity_sub', null, "(% active)"), p116: esc(ing?.purity != null ? String(ing.purity) : ''), p117: flMsg('ui.ingf.purity_ph', null, "e.g. 85 (technical active)"), p118: flMsg('ui.ingf.purity_title', null, "Nominal % active. Used to gross up weigh-out amounts for technical (impure) actives. A received lot's own purity overrides this."), p119: _ingSectionHeader(flMsg('ui.ingf.sourcing', null, "Sourcing"), 'sourcing'), p120: flMsg('ui.col.supplier', null, "Supplier"), p121: _ingSupplierLocked ? '' : 'fl-typeahead', p122: esc((_ingSupplierLocked ? ((typeof primarySource === 'function' && primarySource(ing)) || {}).supplier : ing?.supplier) || ''), p123: flMsg('ui.ingf.supplier_ph', null, "e.g. Sigma-Aldrich"), p124: _ingSupplierLocked ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-form.ui.var.05cad39862", { defaultValue: ";background:var(--dk-raised, #f1f5f9);color:var(--text-muted);cursor:not-allowed" }) : (';background:var(--dk-raised, #f1f5f9);color:var(--text-muted);cursor:not-allowed')) : '', p125: _ingSupplierLocked ? ' disabled title="' + flMsg('ui.ingf.supplier_locked_title', null, "Set by the primary approved source") + '"' : '', p126: _ingSupplierLocked ? '' : `<button type="button" class="btn btn-secondary btn-sm" onclick="searchSupplierFromPubchem()" title="${flMsg('ui.ingf.supplier_lookup_title', null, "Your suppliers, plus vendors that list this ingredient on PubChem")}" style="white-space:nowrap"><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> ${flMsg('ui.ingf.lookup', null, "Look up")}</button>`, p127: _ingSupplierLocked ? `<div style="font-size:11px;color:var(--text-muted);margin-top:4px">${flMsg('ui.ingf.supplier_locked_note', null, "Mirrors the primary approved source. Change it under Inventory › Approved sources.")}</div>` : '', p128: _ingSectionHeader(flMsg('ui.ingf.function_storage', null, "Function &amp; Storage"), 'function-storage'), p129: flMsg('ui.ingf.function_role', null, "Function / Role"), p130: (() => {
            // Presets ∪ the library's own vocabulary, most-used first (see
            // ingFunctionChipOptions in js/properties.js). A value stored on
            // this ingredient that is not a preset still gets a chip, so it
            // is visible and removable here — and there is a custom entry.
            const { options, selected } = ingFunctionChipOptions(db?.ingredients, ing?.function);
            return _ingChipRow('f-function', options, selected, 'function', { custom: flMsg('ui.ingf.add_your_own', null, "Add your own…"), limit: 8 });
          })(), p131: flMsg('ui.ingf.storage_condition', null, "Storage Condition"), p132: esc(ing?.storage || ''), p133: flMsg('ui.ingf.storage_ph', null, "RT, refrigerate, freeze…"), p134: typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('f-storage-list', 'ingredients.storage') : '', p135: ['Room Temp (RT)','Store below 25°C','Refrigerate (2–8°C)','Freeze (−20°C)','Deep Freeze (−80°C)','Do Not Freeze',
               'Refrigerate After Opening','Protect from Light','Keep Dry','Hygroscopic','Desiccate','Keep Container Tightly Closed','Inert Atmosphere (N₂)',
               'Flammable Storage','Corrosive Storage','Oxidizer Storage','Away from Incompatibles','Ventilated Area','Cool & Dry','Controlled Substance (Locked)']
              .map((c, i) => `<span${i >= 8 ? ' data-chip-more="1"' : ''} onclick="appendIngStorage('${escJsAttr(c)}')" style="${i >= 8 ? 'display:none;' : ''}cursor:pointer;font-size:11px;padding:2px 8px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:12px;color:var(--dk-text-3, #475569);user-select:none" onmouseover="this.style.background='var(--dk-raised-2, #e2e8f0)'" onmouseout="this.style.background='var(--dk-raised, #f1f5f9)'">${c}</span>`).join(''), p136: _ingChipMoreHtml(12), p137: flMsg('ui.ingf.notes_hazards', null, "Notes / Hazards"), p138: esc(ing?.notes || ''), p139: _ingSectionHeader(flMsg('ui.ingf.cost_pricing', null, "Cost &amp; Pricing"), 'cost'), p140: flMsg('ui.ingf.cost_per_unit', null, "Cost per Unit"), p141: ing?.cost?.value ?? '', p142: flMsg('ui.ingf.cost_ph', null, "e.g. 12.50"), p143: COST_CURRENCIES.map(c => `<option value="${c.code}"${(ing?.cost?.currency||'USD')===c.code?' selected':''}>${c.code} ${c.symbol}</option>`).join(''), p144: flMsg('ui.ingf.per', null, "per"), p145: esc(ing?.cost?.unit || (ing?.stockUnit && flIsPieceUnit(ing.stockUnit) ? ing.stockUnit : 'kg')), p146: flMsg('ui.tpl.unit_placeholder', null, "unit"), p147: flMsg('ui.ingf.cost_unit_title', null, "Define a new unit"), p148: flMsg('ui.ingf.cost_unit_title', null, "Define a new unit"), p149: flMsg('ui.ingf.cost_lookup_tip', null, "Estimate price for this ingredient (USD)"), p150: flMsg('ui.ingf.cost_lookup', null, "Lookup"), p151: ing?.cost?.updatedAt
              ? `<span style="font-size:11px;color:var(--dk-muted, #64748b)">${flMsg('ui.ingf.last_updated', { p0: shortDate(ing.cost.updatedAt) }, "Last updated {{p0}}")}${ing.cost.source ? ' · ' + esc(ing.cost.source) : ''}</span>`
              : '', p152: flMsg('ui.ingf.cost_note', null, "Used to compute formula cost. Volume-based prices need density to roll up into wt% recipes."), p153: _ingSectionHeader(flMsg('ui.col.structure', null, "Structure"), 'structure'), p154: flMsg('ui.ingf.smiles_mol', null, "Molecular Structure"), p155: esc(ing?.smiles || ''), p156: (ing?.smiles && ing?.sequence?.raw && typeof peptideToSmiles === 'function' && peptideToSmiles(ing.sequence.raw) === ing.smiles) ? ' data-derived="1"' : '', p157: flMsg('ui.ingf.smiles_ph', null, "SMILES (e.g. CCO), InChI, or from PubChem"), p158: esc(ing?.structureMol || ''), p159: typeof flSketchIntoField === 'function' ? `<button type="button" class="btn btn-secondary btn-sm" onclick="flSketchIntoField('f-smiles', renderStructureFromSmiles, 'f-structure-mol')" style="white-space:nowrap" title="${flMsg('ui.ingf.draw_title', null, "Draw the structure in a sketcher. Your layout is kept, so reopening shows the drawing exactly as you left it.")}">${flMsg('ui.ingf.draw', null, "✎ Draw")}</button>` : '', p160: flMsg('ui.ingf.pubchem_btn_title', null, "Fetch SMILES and structure from PubChem using CAS or ingredient name"), p161: flMsg('ui.ingf.pubchem_btn', null, "PubChem"), p162: esc(ing?.inchiKey || ''), p163: flMsg('ui.ingf.render_title', null, "Draw the structure entered above — pick which renderer draws it."), p164: flMsg('ui.ingf.render_more', null, "Render…"), p165: flMsg('ui.ingf.mol_structure_alt', null, "Molecular structure"), p166: (ing?.ingredientClass === 'sequence' || (ing?.sequence && ing.sequence.raw)) ? flMsg('ui.ingf.nothing_rendered_seq', null, "Nothing rendered yet — Render… draws the structure from the sequence") : flMsg('ui.ingf.nothing_rendered', null, "Nothing rendered yet"), p167: flMsg('ui.ingf.open_pubchem', null, "Open in PubChem"), p168: _ingSectionHeader(flMsg('ui.docs.tab_safety', null, "Safety"), 'safety'), p169: _ingModalSafetyHtml(ing), p170: _ingSectionHeader(flMsg('ui.ingf.documents_pds_coa', null, "Documents (PDS / CoA)"), 'documents'), p171: typeof _ingModalDocumentsHtml === 'function' ? _ingModalDocumentsHtml(ing) : '', p172: _ingSectionHeader(flMsg('ui.ingf.allergens_dietary', null, "Allergens &amp; Dietary"), 'allergens'), p173: typeof renderIngAllergensSectionHtml === 'function' ? renderIngAllergensSectionHtml(ing) : '', p174: _ingSectionHeader(flMsg('ui.proj.custom_fields', null, "Custom Fields"), 'custom-fields', typeof ingUsdaHeadHtml === 'function' ? ingUsdaHeadHtml() : ''), p175: flMsg('ui.ingf.custom_fields_hint', null, "Add any extra metadata (e.g. pH, viscosity, refractive index). Field name is required; information, value, and unit are optional. Names already used in this workspace are suggested with their usual unit."), p176: typeof _customFieldSuggestHtml === 'function' ? _customFieldSuggestHtml() : '', p177: (_ingSolidsCfOrig = flIngSolids(ing).cf, _renderCustomFieldRows((ing?.customFields || []).filter(c => c !== _ingSolidsCfOrig))), p178: flMsg('ui.ingf.add_field', null, "+ Add field"), p179: typeof ingUsdaSourceLineHtml === 'function' ? ingUsdaSourceLineHtml(ing) : '' }) : (`
    <!-- Mass-toggle row — lets users skip clicking 6 headers when they
         want to fill in everything (e.g. importing a fully-spec'd SDS),
         or shrink the form back to essentials after expanding. -->
    <div class="ing-form-toggles" style="display:flex;justify-content:flex-end;gap:14px;font-size:11.5px;color:var(--text-muted);margin-bottom:6px">
      <a href="#" onclick="event.preventDefault();expandAllIngFormSections()" style="color:var(--primary);text-decoration:none">${flMsg('ui.ingf.expand_all', null, "Expand all")}</a>
      <span style="color:var(--border)">·</span>
      <a href="#" onclick="event.preventDefault();collapseAllIngFormSections()" style="color:var(--primary);text-decoration:none">${flMsg('ui.ingf.collapse_all', null, "Collapse all")}</a>
    </div>
    <section class="form-section ing-collapsible" data-ing-section="identification">
      ${_ingSectionHeader(flMsg('ui.ingf.identification', null, "Identification"), 'identification')}
      <div class="form-grid">
        ${uidFieldHtml('ING', db.ingredients, ing?.uid, { compact: true })}
        <div class="form-group span-2">
          <label>${flMsg('ui.ingf.ingredient_name', null, "Ingredient Name *")}</label>
          <input id="f-name" value="${esc(ing?.name || '')}" data-prev="${esc(ing?.name || '')}" placeholder="${flMsg('ui.ingf.name_ph', null, "e.g. Sodium Chloride USP-Sigma")}" required oninput="onIngNameInput(this)" autocomplete="off"
            onblur="setTimeout(() => { const b = document.getElementById('f-name-ex'); if (b) b.remove(); }, 150)" />
          <div style="font-size:11px;color:var(--text-muted);margin-top:2px">${flMsg('ui.ingf.own_label', null, "Your own label: trade name or in-house name.")} <a href="#" onclick="ingUsdaOpen();return false" style="color:var(--primary);font-weight:600;white-space:nowrap" data-tip="${flMsg('ui.ingf.usda_tip', null, "Fill nutrition per 100 g from USDA FoodData Central")}">${flMsg('ui.ingf.usda_link', null, "A food? Look up in USDA")}</a></div>
        </div>
        <div class="form-group span-2" data-chem-field>
          <label>${flMsg('ui.ingf.chemical_name', null, "Chemical Name")}</label>
          <input id="f-chemname" value="${esc(ing?.chemicalName || ing?.name || '')}" placeholder="${flMsg('ui.ingf.chemname_ph', null, "e.g. Sodium Chloride")}" oninput="this.dataset.touched='1'" />
          <div style="font-size:11px;color:var(--text-muted);margin-top:2px" data-tip="${flMsg('ui.ingf.chemname_tip', null, "CAS, MW, density and GHS lookups use this name. It follows the Ingredient Name until you edit it.")}">${flMsg('ui.ingf.chemname_note', null, "Used for CAS, MW and safety lookups.")}</div>
        </div>
        <div class="form-group span-2">
          <label>${flMsg('ui.ingf.inci_name', null, "INCI Name")}</label>
          <input id="f-inci" value="${esc(ing?.inci || (ing && typeof flInciName === 'function' ? flInciName(ing) : '') || '')}" placeholder="${flMsg('ui.ingf.inci_ph', null, "e.g. Zinc Oxide")}" translate="no" />
        </div>
        <!-- CAS + Catalog placed BEFORE Ingredient Class because for the
             80%+ chemist case "type name <span class="fl-ar fl-ar-e"></span> enter CAS <span class="fl-ar fl-ar-e"></span> click Look up"
             is the fast path that auto-fills MW / density / GHS / SMILES
             / GHS pictograms. Class still sits inside Identification
             below, where users adding a non-default class (peptide /
             extract / polymer / …) find it naturally next. -->
        <div class="form-group" data-chem-field>
          <label>${flMsg('ui.ingf.cas_number', null, "CAS Number")}</label>
          <div style="position:relative">
            <div style="display:flex;gap:6px">
              <input id="f-cas" value="${esc(ing?.cas || '')}" placeholder="${flMsg('ui.ingf.cas_ph', null, "e.g. 7647-14-5")}" style="flex:1" onfocus="document.getElementById('cas-suggestions').style.display='none'" oninput="validateCasFormat(this.value)" />
              <button type="button" class="btn btn-secondary btn-sm" onclick="searchCasFromPubchem()" style="white-space:nowrap"><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> ${flMsg('ui.ingf.lookup', null, "Look up")}</button>
            </div>
            <div id="cas-suggestions" style="display:none;position:absolute;top:100%;left:0;right:0;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:6px;box-shadow:var(--shadow-md);z-index:9999;max-height:180px;overflow-y:auto;margin-top:2px"></div>
          </div>
          <!-- Bulk-autofill status chip — populated by _bulkAutofillFromCas
               when the user picks a CAS suggestion. Shows what got filled
               (MW / MF / SMILES / structure / GHS) and an Undo-all link.
               Hidden by default. -->
          <div id="autofill-chip" style="display:none;font-size:12px;margin-top:6px;padding:6px 10px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:6px"></div>
          <div id="cas-warning" style="font-size:11px;color:var(--dk-amber-fg, #d97706);margin-top:3px;display:${_casWarnText(ing?.cas) ? 'block' : 'none'}"><span class="fl-warn" aria-hidden="true"></span> <span id="cas-warning-text">${esc(_casWarnText(ing?.cas))}</span></div>
        </div>
        <div class="form-group">
          <label>${flMsg('ui.ingf.catalog_no', null, "Catalog #")}</label>
          <div style="position:relative">
            <div style="display:flex;gap:6px">
              <input id="f-catalog" value="${esc(ing?.catalog || '')}" placeholder="${flMsg('ui.ingf.catalog_ph', null, "e.g. S9625")}" style="flex:1" onfocus="document.getElementById('catalog-suggestions').style.display='none'" />
              <button type="button" class="btn btn-secondary btn-sm" onclick="lookupCatalogNumber()" title="${flMsg('ui.ingf.catalog_title', null, "Search PubChem for catalog numbers from known suppliers")}" style="white-space:nowrap"><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""></button>
            </div>
            <div id="catalog-suggestions" style="display:none;position:absolute;top:100%;left:0;right:0;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:6px;box-shadow:var(--shadow-md);z-index:9999;max-height:200px;overflow-y:auto;margin-top:2px"></div>
          </div>
        </div>
        <div class="form-group span-2">
          <label>${flMsg('ui.ingf.ingredient_class', null, "Ingredient Class")}</label>
          <select id="f-ingclass"${ing?.ingredientClass ? ' data-user-set="1"' : ''} onchange="this.dataset.userSet='1';_ingClassSwitchedByUser=true;_onIngClassChange(this.value);_ingClassSwitchedByUser=false;document.getElementById('ingclass-hint').style.display='none'">
            <option value="">${flMsg('ui.ingf.class_autodetect', null, "— Auto-detect from PubChem name —")}</option>
            ${['small-molecule','surfactant','polymer','extract','fragrance','pigment','sequence','mixture','packaging'].map(c => `<option value="${c}" ${ing?.ingredientClass === c ? 'selected' : ''}>${c.charAt(0).toUpperCase() + c.slice(1).replace('-', ' ')}</option>`).join('')}
          </select>
          <div id="ingclass-hint" style="display:none;font-size:12px;margin-top:6px;padding:6px 10px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:6px"></div>
          <div id="ingclass-pick-hint" style="display:none;font-size:11.5px;color:var(--dk-muted, #64748b);margin-top:4px">${flMsg('ui.ingf.class_pick_hint', null, "Pick a class (or look up the CAS) to add its specific fields: surfactant HLB, polymer Mn / Mw, botanical source, peptide sequence…")}</div>
        </div>
        <div class="form-group span-2">
          <label>${flMsg('ui.ingf.aliases', null, "Aliases")}</label>
          <input id="f-aliases" value="${esc((ing?.aliases || []).join(', '))}" placeholder="${flMsg('ui.ingf.aliases_ph', null, "e.g. ARC-451, House Pigment Red, NaCl-A")}" />
          <div style="font-size:11px;color:var(--text-muted);margin-top:2px" data-tip="${flMsg('ui.ingf.aliases_tip', null, "Pickers and search match these too, so ARC-451 finds this ingredient whatever its name.")}">${flMsg('ui.ingf.aliases_note', null, "In-house codes, part numbers, nicknames: search finds it by any of them.")}</div>
        </div>
      </div>
    </section>

    <!-- Right after Identification, beside the class picker that opens it (Jun, 17 Dec). Class-specific fields (build 31w): only the chosen / detected class's
         panel shows (plus any panel that already holds data). With
         "Auto-detect" none do; they used to ALL show, ~2,000px of polymer /
         pigment / peptide / botanical fields for water. Hidden inputs still
         save, so nothing is lost by hiding. -->


    <section class="form-section" data-ing-section="class-details" id="f-class-section">
      <h3 class="ing-section-h" style="cursor:default"><span id="f-class-section-title">${flMsg('ui.ingf.class_details', null, "Class details")}</span></h3>
      <div class="form-grid">
        <div class="form-group span-2" id="f-taxon-row" data-class-row="taxon">
          <label>${flMsg('ui.ingf.ncbi_taxon', null, "NCBI Taxon")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px">${flMsg('ui.ingf.scientific_organism', null, "(scientific organism of origin)")}</span></label>
          <div style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap">
            <div style="display:flex;flex-direction:column;gap:2px">
              <span style="font-size:10px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em;font-weight:600">${flMsg('ui.ingf.taxon_id', null, "Taxon ID")}</span>
              <input id="f-taxonid" type="number" min="1" value="${esc(String(ing?.taxon?.ncbiId || ''))}" placeholder="${flMsg('ui.ingf.taxon_id_ph', null, "e.g. 1747")}" style="width:120px" />
            </div>
            <div style="display:flex;flex-direction:column;gap:2px;flex:1;min-width:180px">
              <span style="font-size:10px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em;font-weight:600">${flMsg('ui.ingf.scientific_name', null, "Scientific name")}</span>
              <input id="f-taxonname" value="${esc(ing?.taxon?.scientificName || '')}" placeholder="${flMsg('ui.ingf.sci_name_ph', null, "e.g. Centella asiatica")}" onblur="_tryAutoFillExtractAllergensOnBlur()" />
            </div>
            <button type="button" id="taxon-photo-btn" class="btn btn-secondary btn-sm" onclick="_fetchBotanicalPhoto()" title="${flMsg('ui.ingf.photo_title', null, "Fetch a photo from Wikipedia. Uses the scientific name, or resolves it from the Taxon ID via NCBI if the name is blank.")}" style="white-space:nowrap;height:38px">${flMsg('ui.ap.photo', null, "Photo")}</button>
            <input type="hidden" id="f-taxon-imageurl" value="${esc(ing?.taxon?.imageUrl || '')}" />
          </div>
          <div id="taxon-photo-preview" style="display:${ing?.taxon?.imageUrl ? '' : 'none'};margin-top:8px;background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:8px;padding:10px;text-align:center;position:relative">
            <img id="taxon-photo-img" src="${esc(ing?.taxon?.imageUrl || '')}" alt="${flMsg('ui.ingf.botanical_photo_alt', null, "Botanical photo")}" style="max-width:100%;max-height:160px;border-radius:4px;display:${ing?.taxon?.imageUrl ? '' : 'none'}" onerror="this.style.display='none'" />
            <div id="taxon-photo-msg" style="font-size:11px;color:var(--dk-green-fg, #15803d);margin-top:4px"></div>
          </div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:2px">${flMsg('ui.ingf.taxon_note_1', null, "Optional.")} <a href="https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi" target="_blank" rel="noopener" style="color:var(--primary)">${flMsg('ui.ingf.taxon_note_2', null, "Look up at NCBI Taxonomy")} <span class="fl-ar fl-ar-ne"></span></a>${flMsg('ui.ingf.taxon_note_3', null, ". Picker search matches the scientific name. Photo fetched from Wikipedia.")}</div>
        </div>
        <div class="form-group span-2" id="f-seq-row" data-class-row="sequence">
          <label>${flMsg('ui.ingf.seq_label', null, "Peptide / Oligonucleotide Sequence")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px">${flMsg('ui.ingf.seq_sub', null, "(the structure-defining sequence)")}</span></label>
          <div style="display:flex;gap:6px;align-items:flex-start">
            <select id="f-seqtype" style="flex:0 0 110px" onchange="_updateSequenceProps()">
              <option value="">${flMsg('ui.ingf.seq_none', null, "— None —")}</option>
              <option value="peptide" ${ing?.sequence?.type === 'peptide' ? 'selected' : ''}>${flMsg('ui.ingf.seq_peptide', null, "Peptide")}</option>
              <option value="oligo" ${ing?.sequence?.type === 'oligo' ? 'selected' : ''}>${flMsg('ui.ingf.seq_oligo', null, "Oligo")}</option>
            </select>
            <input id="f-seqraw" value="${esc(ing?.sequence?.raw || '')}" placeholder="${flMsg('ui.ingf.seq_ph', null, "Peptide: Pal-KTTKS · Oligo: mA*mC*+A/5Phos/")}" style="flex:1;font-family:ui-monospace,monospace;font-size:13px" oninput="_updateSequenceProps()" />
          </div>
          <!-- Computed-properties chip — populated by _updateSequenceProps
               on every keystroke. Length / MW / pI / net charge at pH 7.4
               derived deterministically from the 1-letter sequence; no
               network calls. Hidden until the user types a recognizable
               peptide. -->
          <div id="seq-props" style="display:none;font-size:12px;margin-top:6px;padding:6px 10px;background:var(--dk-violet-bg, #faf5ff);border:1px solid var(--dk-violet-line, #e9d5ff);border-radius:6px;color:#6b21a8"></div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:2px">
            ${flMsg('ui.ingf.seq_note', null, "Use 1-letter amino acid codes for peptides (e.g., <code style=\"font-family:ui-monospace,monospace\">Pal-KTTKS</code>). Search matches raw sequences.")}
          </div>
        </div>
        ${_ingExtractPanelHtml(ing)}
        ${_ingSequencePanelHtml(ing)}
        ${_ingPolymerPanelHtml(ing)}
        ${_ingSurfactantPanelHtml(ing)}
        ${_ingPigmentPanelHtml(ing)}
        ${_ingFragrancePanelHtml(ing)}
        ${_ingMixturePanelHtml(ing)}
        ${_ingPackagingPanelHtml(ing)}
      </div>
    </section>

    <!-- Reactive groups (js/reactive.js), right after the class details: the inline editor and the ingredient page
         keep them in the Class & details box (Jun, 28 Oct: "make sure modal editor and inline editor are aligned"). -->
    ${typeof flRxFormSectionHtml === 'function' ? `<section class="form-section ing-collapsible" data-ing-section="reactive" data-chem-field>
      ${_ingSectionHeader(flMsg('ui.ingf.reactive_groups', null, "Reactive groups"), 'reactive')}
      ${flRxFormSectionHtml(ing)}
    </section>` : ''}

    <section class="form-section ing-collapsible" data-ing-section="physical-properties">
      ${_ingSectionHeader(flMsg('ui.ingf.physical_properties', null, "Physical Properties"), 'physical-properties')}
      <!-- Ordered physical-first: the three PubChem-fillable physical properties
           (State, MW, Density) come first, then the quality/spec pair (Grade,
           Purity) which flows into the Sourcing section below. Density spans the
           full row so its value + unit + lookup controls don't cram. -->
      <div class="form-grid">
        <div class="form-group">
          <label>${flMsg('ui.ingf.physical_state', null, "Physical State")}</label>
          <div style="position:relative">
            <div style="display:flex;gap:6px;align-items:stretch">
              <div style="flex:1">${otherSelectHtml('f-state', ['','Solid','Liquid','Gas','Powder','Paste','Gel','Suspension'], ing?.state||'')}</div>
              <button type="button" class="btn btn-secondary btn-sm" onclick="lookupPhysicalState()" title="${flMsg('ui.ingf.state_lookup_title', null, "Suggest from PubChem using CAS or name")}" style="white-space:nowrap"><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""></button>
            </div>
            <div id="state-suggestions" style="display:none;position:absolute;top:100%;left:0;right:0;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:6px;box-shadow:var(--shadow-md);z-index:9999;max-height:220px;overflow-y:auto;margin-top:2px"></div>
          </div>
        </div>
        <div class="form-group" data-chem-field>
          <label>${flMsg('ui.ingf.molecular_weight', null, "Molecular Weight (g/mol)")}</label>
          <div style="display:flex;gap:6px">
            <input id="f-mw" type="number" step="0.01" value="${ing?.mw || ''}" placeholder=${flMsg('ui.ingf.mw_ph', null, "e.g. 58.44")} style="flex:1" oninput="if(typeof flRxFormWire==='function')flRxFormWire()" />
            <button type="button" class="btn btn-secondary btn-sm" id="mw-lookup-btn" onclick="lookupMolecularWeight()" title="${flMsg('ui.ingf.mw_lookup_title', null, "Auto-fill from PubChem using CAS or name")}" style="white-space:nowrap"><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""></button>
          </div>
          <div id="mw-msg" style="font-size:11px;color:var(--dk-muted, #64748b);margin-top:3px;display:none"></div>
        </div>
        <div class="form-group" data-chem-field>
          <label data-tip="${flMsg('ui.ingf.tg_tip', null, "Glass transition temperature")}">Tg <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px">(°C)</span></label>
          <input id="f-tg" type="number" step="0.1" data-unit="°C" value="${(ing?.tg ?? ing?.polymerDetails?.tg) ?? ''}" placeholder="°C" />
        </div>
        <div class="form-group" data-chem-field>
          <label>${flMsg('ui.col.density', null, "Density")}</label>
          <div style="position:relative">
            <div style="display:flex;gap:6px">
              <input id="f-density" type="number" step="0.001" value="${ing?.density || ''}" placeholder=${flMsg('ui.ingf.density_ph', null, "e.g. 1.26")} style="flex:1;min-width:0" onfocus="document.getElementById('density-suggestions').style.display='none'" />
              <input id="f-density-unit" list="density-unit-list" value="${esc(ing?.densityUnit||'g/mL')}"
                     style="width:84px;flex:none"
                     placeholder="${flMsg('ui.tpl.unit_placeholder', null, "unit")}" autocomplete="off" />
              <datalist id="density-unit-list" data-fl-order="source">
                ${['g/mL','g/cm³','g/L','g/dL','mg/mL','mg/L','µg/mL','µg/L',
                   'kg/m³','kg/L','kg/dm³','kg/cm³',
                   'lb/ft³','lb/in³','lb/gal','lb/gal (UK)',
                   'oz/fl oz','oz/in³','t/m³','lbs/ft³'].map(u => `<option value="${u}">`).join('')}
              </datalist>
              <button type="button" class="btn btn-secondary btn-sm" onclick="lookupDensity()" title="${flMsg('ui.ingf.density_lookup_title', null, "Search PubChem experimental density values")}" style="white-space:nowrap"><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""></button>
            </div>
            <div id="density-suggestions" style="display:none;position:absolute;top:100%;left:0;right:0;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:6px;box-shadow:var(--shadow-md);z-index:9999;max-height:200px;overflow-y:auto;margin-top:2px"></div>
          </div>
        </div>
        <div class="form-group" data-chem-field>
          <label for="f-solids" data-tip="${flMsg('ui.ingf.solids_tip', null, "Non-volatile content")}">${flMsg('ui.ingf.solids', null, "Solids")} <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px">(%)</span></label>
          <input id="f-solids" type="number" step="0.1" min="0" max="100" data-unit="%" value="${esc(String(flIngSolids(ing).value ?? ''))}" placeholder="${flMsg('ui.ingf.solids_ph', null, "e.g. 50 for a latex")}" />
        </div>
        <div class="form-group">
          <label for="f-stockunit" data-tip="${flMsg('ui.ingf.stock_unit_tip', null, "What inventory counts it in: kg, L, lb, jar…")}">${flMsg('ui.ingf.stock_unit', null, "Stock unit")}</label>
          ${_ingStockUnitLocked(ing)
            ? `<input id="f-stockunit" value="${esc(ing.stockUnit || '')}" disabled translate="no" /><div style="font-size:11.5px;color:var(--text-muted);margin-top:3px">${flMsg('ui.ingf.stock_unit_fixed', { p0: esc(ing.stockUnit || flMsg('ui.ingf.this_unit', null, "this unit")) }, "Fixed at {{p0}} while this ingredient has stock, lots or movements.")}</div>`
            : `<input id="f-stockunit" class="fl-unit-combo" data-unit-list="fl-units-qty" value="${esc(ing?.stockUnit || (_ingStockUnitSuggest(ing).fill ? _ingStockUnitSuggest(ing).unit : ''))}" placeholder="${esc(_ingStockUnitSuggest(ing).unit)}"${ing?.stockUnit ? '' : ' data-auto="1"'} oninput="this.removeAttribute('data-auto');_ingStockUnitSync()" autocomplete="off" translate="no" /><div id="f-stockunit-why" style="font-size:11.5px;color:var(--text-muted);margin-top:3px">${ing?.stockUnit ? '' : esc(_ingStockUnitSuggest(ing).why)}</div>`}
        </div>
        <div class="form-group">
          <label>${flMsg('ui.ingf.weight_per', null, "Weight per")} <span id="f-unitmass-noun" translate="no">${esc(typeof flPieceNoun === 'function' ? flPieceNoun(ing?.stockUnit) : flMsg('ui.ingf.piece', null, "piece"))}</span></label>
          <div style="display:flex;gap:6px">
            <input id="f-unitmass" type="number" step="any" min="0" value="${esc(ing?.unitMass?.value != null ? String(ing.unitMass.value) : '')}" placeholder=${flMsg('ui.ingf.unit_mass_ph', null, "e.g. 0.5")} oninput="_ingStockUnitSync()" style="flex:1;min-width:0" title="${flMsg('ui.ingf.unit_mass_title', null, "What one piece weighs. Lets a recipe count this ingredient in pieces (1 wick) and still cost, percent, weigh out and deduct stock.")}" />
            <select id="f-unitmass-unit" style="width:84px;flex:none;padding-top:2px;padding-bottom:2px">${['mg','g','kg','oz','lb'].map(u => `<option value="${u}"${(ing?.unitMass?.unit || 'g') === u ? ' selected' : ''}>${u}</option>`).join('')}</select>
          </div>
          <div id="f-unitmass-need" style="display:${_ingNeedsPieceWeight(ing?.stockUnit || '', ing?.unitMass?.value) ? 'block' : 'none'};font-size:11.5px;color:var(--warning-text,#b45309);margin-top:3px">${flMsg('ui.ingf.unit_mass_need', null, "Counted in pieces: add what one weighs, so recipes can cost and weigh it.")}</div>
          <label style="display:block;margin-top:6px;font-weight:400;text-transform:none;letter-spacing:0;font-size:12px;line-height:1.4;cursor:pointer"><input id="f-notmixed" type="checkbox"${ing?.notMixedIn ? ' checked' : ''} onchange="_ingStockUnitSync()" style="width:auto;margin:0 5px 0 0;vertical-align:-2px" /><span data-tip="${flMsg('ui.ingf.not_mixed_tip', null, "A part per unit, like a wick or a jar: left out of a recipe's total, counted per piece")}">${flMsg('ui.ingf.not_mixed', null, "Not mixed in")}</span></label>
        </div>
        <div class="form-group">
          <label>${flMsg('ui.col.grade', null, "Grade")}</label>
          ${otherSelectHtml('f-grade', _ingGradeOptions(), ing?.grade||'')}
        </div>
        <div class="form-group" data-chem-field>
          <label>${flMsg('ui.col.purity', null, "Purity")} <span style="font-weight:400;color:var(--text-muted)">${flMsg('ui.ingf.purity_sub', null, "(% active)")}</span></label>
          <input id="f-purity" type="number" step="any" min="0" max="100" value="${esc(ing?.purity != null ? String(ing.purity) : '')}" placeholder="${flMsg('ui.ingf.purity_ph', null, "e.g. 85 (technical active)")}" title="${flMsg('ui.ingf.purity_title', null, "Nominal % active. Used to gross up weigh-out amounts for technical (impure) actives. A received lot's own purity overrides this.")}" />
        </div>
      </div>
    </section>

    <section class="form-section ing-collapsible" data-ing-section="sourcing">
      ${_ingSectionHeader(flMsg('ui.ingf.sourcing', null, "Sourcing"), 'sourcing')}
      <div class="form-grid">
        <div class="form-group span-2">
          <label>${flMsg('ui.col.supplier', null, "Supplier")}</label>
          <div style="position:relative">
            <div style="display:flex;gap:6px">
              <input id="f-supplier" class="${_ingSupplierLocked ? '' : 'fl-typeahead'}" value="${esc((_ingSupplierLocked ? ((typeof primarySource === 'function' && primarySource(ing)) || {}).supplier : ing?.supplier) || '')}" placeholder="${flMsg('ui.ingf.supplier_ph', null, "e.g. Sigma-Aldrich")}" style="flex:1${_ingSupplierLocked ? ';background:var(--dk-raised, #f1f5f9);color:var(--text-muted);cursor:not-allowed' : ''}" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="supplier-suggestions" aria-expanded="false" onfocus="_ingSupplierType(true)" oninput="_ingSupplierType()" onkeydown="_ingSupKey(event)"${_ingSupplierLocked ? ' disabled title="' + flMsg('ui.ingf.supplier_locked_title', null, "Set by the primary approved source") + '"' : ''} />
              ${_ingSupplierLocked ? '' : `<button type="button" class="btn btn-secondary btn-sm" onclick="searchSupplierFromPubchem()" title="${flMsg('ui.ingf.supplier_lookup_title', null, "Your suppliers, plus vendors that list this ingredient on PubChem")}" style="white-space:nowrap"><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> ${flMsg('ui.ingf.lookup', null, "Look up")}</button>`}
            </div>
            ${_ingSupplierLocked ? `<div style="font-size:11px;color:var(--text-muted);margin-top:4px">${flMsg('ui.ingf.supplier_locked_note', null, "Mirrors the primary approved source. Change it under Inventory › Approved sources.")}</div>` : ''}
            <div id="supplier-suggestions" style="display:none;position:absolute;top:100%;left:0;right:0;background:var(--dk-surface, #fff);border:1px solid var(--border);border-radius:6px;box-shadow:var(--shadow-md);z-index:9999;max-height:300px;overflow-y:auto;margin-top:2px"></div>
          </div>
        </div>
      </div>
    </section>

    <section class="form-section ing-collapsible" data-ing-section="function-storage">
      ${_ingSectionHeader(flMsg('ui.ingf.function_storage', null, "Function &amp; Storage"), 'function-storage')}
      <div class="form-grid">
        <div class="form-group span-2">
          <label>${flMsg('ui.ingf.function_role', null, "Function / Role")}</label>
          ${(() => {
            // Presets ∪ the library's own vocabulary, most-used first (see
            // ingFunctionChipOptions in js/properties.js). A value stored on
            // this ingredient that is not a preset still gets a chip, so it
            // is visible and removable here — and there is a custom entry.
            const { options, selected } = ingFunctionChipOptions(db?.ingredients, ing?.function);
            return _ingChipRow('f-function', options, selected, 'function', { custom: flMsg('ui.ingf.add_your_own', null, "Add your own…"), limit: 8 });
          })()}
        </div>
        <div class="form-group span-2">
          <label>${flMsg('ui.ingf.storage_condition', null, "Storage Condition")}</label>
          <input id="f-storage" list="f-storage-list" value="${esc(ing?.storage || '')}" placeholder="${flMsg('ui.ingf.storage_ph', null, "RT, refrigerate, freeze…")}" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('f-storage-list', 'ingredients.storage') : ''}
          <div style="margin-top:6px;display:flex;flex-wrap:wrap;gap:5px">
            ${['Room Temp (RT)','Store below 25°C','Refrigerate (2–8°C)','Freeze (−20°C)','Deep Freeze (−80°C)','Do Not Freeze',
               'Refrigerate After Opening','Protect from Light','Keep Dry','Hygroscopic','Desiccate','Keep Container Tightly Closed','Inert Atmosphere (N₂)',
               'Flammable Storage','Corrosive Storage','Oxidizer Storage','Away from Incompatibles','Ventilated Area','Cool & Dry','Controlled Substance (Locked)']
              .map((c, i) => `<span${i >= 8 ? ' data-chip-more="1"' : ''} onclick="appendIngStorage('${escJsAttr(c)}')" style="${i >= 8 ? 'display:none;' : ''}cursor:pointer;font-size:11px;padding:2px 8px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--dk-line-soft, #e2e8f0);border-radius:12px;color:var(--dk-text-3, #475569);user-select:none" onmouseover="this.style.background='var(--dk-raised-2, #e2e8f0)'" onmouseout="this.style.background='var(--dk-raised, #f1f5f9)'">${c}</span>`).join('')}${_ingChipMoreHtml(12)}
          </div>
        </div>
        <div class="form-group span-2">
          <label>${flMsg('ui.ingf.notes_hazards', null, "Notes / Hazards")}</label>
          <textarea id="f-notes">${esc(ing?.notes || '')}</textarea>
        </div>
      </div>
    </section>

    <section class="form-section ing-collapsible" data-ing-section="cost">
      ${_ingSectionHeader(flMsg('ui.ingf.cost_pricing', null, "Cost &amp; Pricing"), 'cost')}
      <div class="form-grid">
        <div class="form-group span-2">
          <label>${flMsg('ui.ingf.cost_per_unit', null, "Cost per Unit")}</label>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <input id="f-cost-value" type="number" step="0.01" min="0" value="${ing?.cost?.value ?? ''}" oninput="_ingStockUnitSync()" placeholder="${flMsg('ui.ingf.cost_ph', null, "e.g. 12.50")}" style="width:120px" />
            <select id="f-cost-currency" style="width:104px">
              ${COST_CURRENCIES.map(c => `<option value="${c.code}"${(ing?.cost?.currency||'USD')===c.code?' selected':''}>${c.code} ${c.symbol}</option>`).join('')}
            </select>
            <span style="color:var(--dk-faint, #94a3b8)">${flMsg('ui.ingf.per', null, "per")}</span>
            <!-- Unit + define-unit as ONE field (build 32b): [ kg | + ], the drawn
                 plus in a divided cap, instead of a detached box with a "＋" glyph. -->
            <span class="fl-input-add">
              <input id="f-cost-unit" class="fl-unit-combo" data-unit-list="fl-units-cost" value="${esc(ing?.cost?.unit || (ing?.stockUnit && flIsPieceUnit(ing.stockUnit) ? ing.stockUnit : 'kg'))}" oninput="_ingStockUnitSync()" onchange="_ingStockUnitSync()" autocomplete="off" spellcheck="false"
                     placeholder="${flMsg('ui.tpl.unit_placeholder', null, "unit")}" />
              <button type="button" data-tip="${flMsg('ui.ingf.cost_unit_title', null, "Define a new unit")}" aria-label="${flMsg('ui.ingf.cost_unit_title', null, "Define a new unit")}"
                      onclick="openDefineUnitModal('', name => { if (name) { const r = document.getElementById('f-cost-unit'); if (r) r.value = name; } })"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 2v8M2 6h8"/></svg></button>
            </span>
            <button type="button" class="btn btn-secondary btn-sm" onclick="lookupCostPrice()" data-tip="${flMsg('ui.ingf.cost_lookup_tip', null, "Estimate price for this ingredient (USD)")}" style="white-space:nowrap;height:38px"><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> ${flMsg('ui.ingf.cost_lookup', null, "Lookup")}</button>
            ${ing?.cost?.updatedAt
              ? `<span style="font-size:11px;color:var(--dk-muted, #64748b)">${flMsg('ui.ingf.last_updated', { p0: shortDate(ing.cost.updatedAt) }, "Last updated {{p0}}")}${ing.cost.source ? ' · ' + esc(ing.cost.source) : ''}</span>`
              : ''}
          </div>
          <div id="cost-lookup-msg" style="font-size:11px;color:var(--dk-muted, #64748b);margin-top:4px"></div>
          <div style="font-size:11px;color:var(--dk-muted, #64748b);margin-top:4px">${flMsg('ui.ingf.cost_note', null, "Used to compute formula cost. Volume-based prices need density to roll up into wt% recipes.")}</div>
        </div>
      </div>
    </section>


    <section class="form-section ing-collapsible" data-ing-section="structure" id="f-structure-section">
      ${_ingSectionHeader(flMsg('ui.col.structure', null, "Structure"), 'structure')}
      <div class="form-grid">
        <div class="form-group span-2" id="f-smiles-row" data-class-row="smiles">
          <label id="f-smiles-label">${flMsg('ui.ingf.smiles_mol', null, "Molecular Structure")} <span id="f-smiles-hint" style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0;font-size:11px"></span></label>
          <div style="display:flex;gap:6px;align-items:stretch">
            <input id="f-smiles" value="${esc(ing?.smiles || '')}"${(ing?.smiles && ing?.sequence?.raw && typeof peptideToSmiles === 'function' && peptideToSmiles(ing.sequence.raw) === ing.smiles) ? ' data-derived="1"' : ''} placeholder="${flMsg('ui.ingf.smiles_ph', null, "SMILES (e.g. CCO), InChI, or from PubChem")}" style="flex:1;font-family:ui-monospace,monospace;font-size:13px" oninput="this.dataset.derived=''" />
            <!-- The drawn structure's molfile: SMILES carries connectivity but no
                 COORDINATES, so without this every reopen re-lays-out the molecule
                 and the chemist's arrangement is thrown away. Hidden input so the
                 existing save handler picks it up like f-inchikey does. -->
            <input type="hidden" id="f-structure-mol" value="${esc(ing?.structureMol || '')}" />
            ${typeof flSketchIntoField === 'function' ? `<button type="button" class="btn btn-secondary btn-sm" onclick="flSketchIntoField('f-smiles', renderStructureFromSmiles, 'f-structure-mol')" style="white-space:nowrap" title="${flMsg('ui.ingf.draw_title', null, "Draw the structure in a sketcher. Your layout is kept, so reopening shows the drawing exactly as you left it.")}">${flMsg('ui.ingf.draw', null, "✎ Draw")}</button>` : ''}
            <button type="button" id="struct-lookup-btn" class="btn btn-secondary btn-sm" onclick="lookupStructureFromPubchem()" style="white-space:nowrap" title="${flMsg('ui.ingf.pubchem_btn_title', null, "Fetch SMILES and structure from PubChem using CAS or ingredient name")}"><img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt=""> ${flMsg('ui.ingf.pubchem_btn', null, "PubChem")}</button>
          </div>
          <!-- InChIKey: a canonical 27-char identity hash derived from the
               SMILES. Computed by RDKit-JS on Render; stashed in this
               hidden input so the save handler picks it up. Existing
               value pre-loaded if the ingredient already has one. -->
          <input type="hidden" id="f-inchikey" value="${esc(ing?.inchiKey || '')}" />
          <!-- Dedup-on-Render banner. Hidden by default; _flagDuplicateInChIKey()
               pops it in after Render computes a key matching another
               ingredient's. Non-blocking warning — user can still save. -->
          <div id="f-inchikey-dup" style="display:none;margin-top:6px;padding:7px 10px;background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #92400e)"></div>
          <!-- The picture and the control that produces it live together. The
               row above is about IDENTITY (what the molecule is: SMILES, a
               drawing, a PubChem lookup); Render… only decides who DRAWS it, so
               sitting among the identity buttons read as a fourth way to change
               the structure. The box is always present now — it is where Render…
               lives, so it cannot start hidden. -->
          <!-- Fixed height on purpose: the box is a VIEWPORT, not a wrapper. A
               300px RDKit SVG, a PubChem PNG and the empty state are all
               different sizes, and letting the box track them made the whole
               form jump on every render. The stage centres whatever it holds
               and scales it down to fit. -->
          <div id="struct-preview" class="struct-preview">
            <div class="struct-preview-tools">
              <span class="bulk-export-wrap">
                <button type="button" id="struct-render-btn" class="btn btn-secondary btn-sm" onclick="_toggleStructRenderMenu(event)" aria-haspopup="menu" style="white-space:nowrap" title="${flMsg('ui.ingf.render_title', null, "Draw the structure entered above — pick which renderer draws it.")}">${flMsg('ui.ingf.render_more', null, "Render…")}</button>
              </span>
            </div>
            <div class="struct-preview-stage">
              <img id="struct-img" alt="${flMsg('ui.ingf.mol_structure_alt', null, "Molecular structure")}" style="display:none" />
              <div id="struct-msg" style="font-size:12px;color:var(--dk-faint, #94a3b8)">${(ing?.ingredientClass === 'sequence' || (ing?.sequence && ing.sequence.raw)) ? flMsg('ui.ingf.nothing_rendered_seq', null, "Nothing rendered yet — Render… draws the structure from the sequence") : flMsg('ui.ingf.nothing_rendered', null, "Nothing rendered yet")}</div>
            </div>
            <a id="struct-link" href="#" target="_blank" rel="noopener" style="display:none;font-size:11px;color:var(--primary)">${flMsg('ui.ingf.open_pubchem', null, "Open in PubChem")} <span class="fl-ar fl-ar-ne"></span></a>
          </div>
          <div id="struct-props" style="display:none;margin-top:8px"></div>
          <div id="f-smiles-help" style="font-size:11px;color:var(--text-muted);margin-top:4px;display:none"></div>
        </div>
      </div>
    </section>

    <section class="form-section ing-collapsible" data-ing-section="safety">
      ${_ingSectionHeader(flMsg('ui.docs.tab_safety', null, "Safety"), 'safety')}
      <div id="modal-safety-pane">${_ingModalSafetyHtml(ing)}</div>
    </section>

    <section class="form-section ing-collapsible" data-ing-section="documents">
      ${_ingSectionHeader(flMsg('ui.ingf.documents_pds_coa', null, "Documents (PDS / CoA)"), 'documents')}
      <div id="modal-documents-pane">${typeof _ingModalDocumentsHtml === 'function' ? _ingModalDocumentsHtml(ing) : ''}</div>
    </section>

    <section class="form-section ing-collapsible" data-ing-section="allergens" data-chem-field>
      ${_ingSectionHeader(flMsg('ui.ingf.allergens_dietary', null, "Allergens &amp; Dietary"), 'allergens')}
      ${typeof renderIngAllergensSectionHtml === 'function' ? renderIngAllergensSectionHtml(ing) : ''}
    </section>

    <section class="form-section ing-collapsible" data-ing-section="custom-fields">
      ${_ingSectionHeader(flMsg('ui.proj.custom_fields', null, "Custom Fields"), 'custom-fields', typeof ingUsdaHeadHtml === 'function' ? ingUsdaHeadHtml() : '')}
      <div style="font-size:11px;color:var(--text-muted);margin-bottom:8px">${flMsg('ui.ingf.custom_fields_hint', null, "Add any extra metadata (e.g. pH, viscosity, refractive index). Field name is required; information, value, and unit are optional. Names already used in this workspace are suggested with their usual unit.")}</div>
      ${typeof _customFieldSuggestHtml === 'function' ? _customFieldSuggestHtml() : ''}
      <div id="cf-rows">${(_ingSolidsCfOrig = flIngSolids(ing).cf, _renderCustomFieldRows((ing?.customFields || []).filter(c => c !== _ingSolidsCfOrig)))}</div>
      <div class="usda-form-row">
        <button type="button" class="btn btn-secondary btn-sm" onclick="addCustomFieldRow()">${flMsg('ui.ingf.add_field', null, "+ Add field")}</button>
        ${typeof ingUsdaSourceLineHtml === 'function' ? ingUsdaSourceLineHtml(ing) : ''}
      </div>
    </section>
















  `));
  const _ingFormSave = () => {
    const name = document.getElementById('f-name').value.trim();
    if (!name) { flRefuse(flMsg('ui.ingf.name_required', null, "Ingredient name is required."), 'f-name'); return false; }
    _ingCommitCustomChips();
    const uid = v('modal-uid').trim();
    const uidErr = validateUid(uid, ing?.id);
    if (uidErr) { flRefuse(uidErr, 'modal-uid'); return false; }
    // Soft duplicate-name guard. CAS + grade + supplier is the real natural
    // key, so we warn but don't enforce — same chemical at different grades
    // or suppliers is a legitimate separate record.
    const dup = db.ingredients.find(x =>
      x.id !== ing?.id &&
      (x.name || '').trim().toLowerCase() === name.toLowerCase()
    );
    if (dup && !_igForceSave) {
      const details = [dup.uid, dup.grade && flMsg('ui.ingf.dup_grade', { p0: dup.grade }, "{{p0}} grade"), dup.supplier && flMsg('ui.ingf.dup_from', { p0: dup.supplier }, "from {{p0}}")].filter(Boolean).join(', ');
      confirmDataAction({ title: flMsg('ui.ingf.dup_title', null, "Save anyway?"), message: flMsg('ui.ingf.dup_msg', { p0: esc(dup.name), p1: esc(details) }, "An ingredient named \"{{p0}}\" already exists ({{p1}}). Save as a separate record anyway?"), confirmLabel: flMsg('ui.test.save_anyway', null, "Save anyway"), danger: true, onConfirm: () => { _igForceSave = true; if (opts.inlineMount) { _ingFormSave(); } else { submitModal(); } } });
      return false;
    }
    const costVal = v('f-cost-value');
    let cost = null;
    if (costVal !== '') {
      cost = {
        value: parseFloat(costVal),
        currency: v('f-cost-currency') || 'USD',
        unit: v('f-cost-unit') || 'kg',
        source: 'manual',
        updatedAt: new Date().toISOString(),
      };
      // Carry forward existing history, plus push the previous cost
      // as a new history entry if anything changed.
      const prev = ing?.cost;
      const prevHistory = prev?.history || [];
      const changed = !prev || prev.value !== cost.value || prev.currency !== cost.currency || prev.unit !== cost.unit;
      if (prev && changed) {
        const { history: _h, ...prevSnapshot } = prev;
        cost.history = [prevSnapshot, ...prevHistory].slice(0, 50);  // keep last 50 changes
      } else {
        cost.history = prevHistory;
        // An unchanged price keeps where and when it came from (DF-1215b M7: saving Identification re-stamped a supplier
        // price "manual, today").
        if (prev) { const { history: _h2, ...keep } = prev; Object.assign(cost, keep, { history: prevHistory }); }
      }
    }
    // Out-of-range numbers (Jun, 15 Dec: "200% solids is accepted… so is -200%"). The inputs' min/max never stopped a save.
    { const pct = (id, label) => { const x = nv(id); return x != null && (x < 0 || x > 100) ? flMsg('ui.ingf.pct_range', { p0: label }, "{{p0}} is a percentage: 0 to 100.") : ''; };
      const pos = (id, label) => { const x = nv(id); return x != null && !(x > 0) ? flMsg('ui.ingf.pos_required', { p0: label }, "{{p0}} must be more than 0.") : ''; };
      for (const [id, msg] of [['f-solids', pct('f-solids', flMsg('ui.ingf.solids', null, "Solids"))], ['f-purity', pct('f-purity', flMsg('ui.col.purity', null, "Purity"))], ['f-density', pos('f-density', flMsg('ui.col.density', null, "Density"))], ['f-mw', pos('f-mw', flMsg('ui.ingf.molecular_weight_short', null, "Molecular weight"))]]) {
        if (msg) { flRefuse(msg, id); return false; }
      } }
    // A custom field that repeats a built-in or another custom field. A new "solids" row moves into the Solids field
    // when that is empty; anything else asks for one value.
    { const solEl = document.getElementById('f-solids');
      for (const row of document.querySelectorAll('#cf-rows .cf-row')) {
        const msg = typeof _cfClash === 'function' ? _cfClash(row) : '';
        if (!msg) continue;
        const nm = row.querySelector('.cf-name'), val = (row.querySelector('.cf-value') || {}).value;
        if (solEl && _ING_SOLIDS_RE.test(String(nm.value || '').trim()) && String(solEl.value || '').trim() === '' && String(val || '').trim() !== '') {
          solEl.value = String(val).trim(); row.remove(); continue;
        }
        if (typeof _cfClashShow === 'function') _cfClashShow(row);
        flRefuse(msg + flMsg('ui.ingf.remove_cf', null, "Remove the custom field or rename it."), null); nm.focus(); return false;
      }
      if (solEl) { const x = nv('f-solids'); if (x != null && (x < 0 || x > 100)) { flRefuse(flMsg('ui.ingf.solids_range', null, "Solids is a percentage: 0 to 100."), 'f-solids'); return false; } } }
    const customFields = _readCustomFieldRows();
    // Solids lives in the custom fields (Jun, 15 Dec: one value, which formulas, AI, MCP and CSV already read); the
    // Properties input edits that row, kept under its own name ("NV %" stays "NV %"). Cleared input = no row.
    { const sv = nv('f-solids'); const i = customFields.findIndex(c => c && _ING_SOLIDS_RE.test(String(c.name || '').trim()));
      if (i >= 0) customFields.splice(i, 1);
      if (sv != null) customFields.push({ ...(_ingSolidsCfOrig || { name: 'solids', info: '', unit: '%' }), value: String(sv) }); }
    const chemicalName = (v('f-chemname') || '').trim() || name;
    const allergenInfo = (typeof readIngAllergensFromModal === 'function') ? readIngAllergensFromModal() : null;
    // Aliases — comma-separated text. Trim each, drop empties, dedup
    // (case-insensitive) so user can type loosely. Stored as a plain
    // array; matcher (_ingSearchableHaystack) lowercases at search time.
    const aliasRaw = (v('f-aliases') || '');
    const aliasSet = new Map();  // key=lowercase, val=original-cased for display
    aliasRaw.split(/[,;\n]+/).forEach(s => {
      const trimmed = s.trim();
      if (!trimmed) return;
      const key = trimmed.toLowerCase();
      if (!aliasSet.has(key)) aliasSet.set(key, trimmed);
    });
    const aliases = [...aliasSet.values()];
    // Ingredient class — schema-reserved Tier 1 #3. Drives fallback render
    // when SMILES is absent. Empty = let the matcher infer from function.
    const ingredientClass = (v('f-ingclass') || '').trim() || undefined;

    // NCBI Taxon — Tier 1 #4. Both fields optional; only store the object
    // when at least one is filled. Picker search matches scientificName.
    const taxonIdRaw = (v('f-taxonid') || '').trim();
    const taxonName = (v('f-taxonname') || '').trim();
    const taxonImg = (v('f-taxon-imageurl') || '').trim();
    let taxon;
    if (taxonIdRaw || taxonName) {
      const ncbiId = parseInt(taxonIdRaw, 10);
      taxon = {
        ...(isFinite(ncbiId) && ncbiId > 0 ? { ncbiId } : {}),
        ...(taxonName ? { scientificName: taxonName } : {}),
        ...(taxonImg ? { imageUrl: taxonImg } : {}),
      };
    }

    // Peptide / oligo sequence — Tier 1 #2. Type + raw; modifications array
    // is auto-extracted from prefixes/suffixes the picker matcher already
    // recognizes (Pal-, Ac-, -NH2, /5Phos/, mA, *, +A, etc.) — kept as a
    // free-text raw field so users aren't fighting a controlled vocab.
    let seqType = (v('f-seqtype') || '').trim();
    const seqRaw = (v('f-seqraw') || '').trim();
    if (seqRaw && !seqType) { const letters = seqRaw.replace(/[^A-Za-z]/g, ''); seqType = (letters && /^[ACGTUacgtu]+$/.test(letters)) ? 'oligo' : 'peptide'; }
    const sequence = (seqType && seqRaw)
      ? { type: seqType, raw: seqRaw }
      : undefined;

    // Tier II.extract — Botanical details. Each field optional; pack into
    // a sub-object only when at least one is filled.
    const edPart   = getSelectOrOther('f-ed-part').trim();
    const edMethod = getSelectOrOther('f-ed-method').trim();
    const edRatio  = (v('f-ed-ratio')  || '').trim();
    const edMarker = (v('f-ed-marker') || '').trim();
    const edOrigin = (v('f-ed-origin') || '').trim();
    const edCerts  = (v('f-ed-certs')  || '').split('|').map(s => s.trim()).filter(Boolean);
    // sourceType is meta — only persist when the user has changed it
    // off the default 'plant' or filled at least one other field.
    const edSource = (v('f-ed-sourcetype') || '').trim() || 'plant';
    let extractDetails;
    if (edPart || edMethod || edRatio || edMarker || edOrigin || edCerts.length || edSource !== 'plant') {
      extractDetails = {
        // Always persist sourceType when we're persisting the object, so
        // the detail view + future re-edits know how to label it.
        sourceType: edSource,
        ...(edPart   ? { plantPart: edPart }              : {}),
        ...(edMethod ? { extractionMethod: edMethod }     : {}),
        ...(edRatio  ? { extractRatio: edRatio }          : {}),
        ...(edMarker ? { activeMarker: edMarker }         : {}),
        ...(edOrigin ? { origin: edOrigin }               : {}),
        ...(edCerts.length ? { certifications: edCerts }  : {}),
      };
    }

    // Tier II.sequence — Peptide / Oligo Details
    const sdPurity   = nv('f-sd-purity');
    const sdSalt     = getSelectOrOther('f-sd-salt').trim();
    const sdPI       = nv('f-sd-pi');
    const sdAssay    = nv('f-sd-assay');
    const sdEndo     = (v('f-sd-endotoxin') || '').trim();
    const sdMods     = (v('f-sd-mods')      || '').split('|').map(s => s.trim()).filter(Boolean);
    let sequenceDetails;
    if (sdPurity != null || sdSalt || sdPI != null || sdAssay != null || sdEndo || sdMods.length) {
      sequenceDetails = {
        ...(sdPurity != null ? { purity: sdPurity }    : {}),
        ...(sdSalt           ? { saltForm: sdSalt }    : {}),
        ...(sdPI != null     ? { pI: sdPI }            : {}),
        ...(sdAssay != null  ? { lotAssay: sdAssay }   : {}),
        ...(sdEndo           ? { endotoxin: sdEndo }   : {}),
        ...(sdMods.length    ? { modifications: sdMods } : {}),
      };
    }

    // Tier II.polymer — Mn / Mw / PDI / backbone / end-group / monomer ratio.
    // (Tg moved OUT to the general Physical Properties field `f-tg` → ing.tg,
    // since Tg is a thermal property of any material, not polymer-only.)
    const pdMn       = nv('f-pd-mn');
    const pdMw       = nv('f-pd-mw');
    let pdPdi        = nv('f-pd-pdi');
    // Auto-derive PDI when Mn + Mw are set but the user left PDI blank.
    if (pdPdi == null && pdMn && pdMw && pdMn > 0) pdPdi = Math.round((pdMw / pdMn) * 100) / 100;
    const pdBackbone = getSelectOrOther('f-pd-backbone').trim();
    const pdEnd      = (v('f-pd-endgroup') || '').trim();
    const pdRatio    = (v('f-pd-ratio')    || '').trim();
    const pdSmiles   = (v('f-pd-smiles')   || '').trim();
    let polymerDetails;
    if (pdMn != null || pdMw != null || pdPdi != null || pdBackbone || pdEnd || pdRatio || pdSmiles) {
      polymerDetails = {
        ...(pdMn != null      ? { mn: pdMn }              : {}),
        ...(pdMw != null      ? { mw: pdMw }              : {}),
        ...(pdPdi != null     ? { pdi: pdPdi }            : {}),
        ...(pdBackbone        ? { backbone: pdBackbone }  : {}),
        ...(pdEnd             ? { endGroup: pdEnd }       : {}),
        ...(pdRatio           ? { monomerRatio: pdRatio } : {}),
        ...(pdSmiles          ? { repeatSmiles: pdSmiles }: {}),
        // Drawn layout for the repeat unit, same reasoning as structureMol.
        ...(pdSmiles          ? { repeatMol: v('f-pd-structure-mol') } : {}),
      };
    }

    // Packaging (6 Dec) — kind / material / capacity / color / size
    const pkKind = (v('f-pk-kind') || '').trim(), pkMat = (v('f-pk-material') || '').trim();
    const pkCap = nv('f-pk-cap'), pkCapU = (v('f-pk-cap-unit') || '').trim();
    const pkColor = (v('f-pk-color') || '').trim(), pkSize = (v('f-pk-size') || '').trim();
    let packagingDetails;
    if (pkKind || pkMat || pkCap != null || pkColor || pkSize) {
      packagingDetails = {
        ...(pkKind ? { kind: pkKind } : {}),
        ...(pkMat ? { material: pkMat } : {}),
        ...(pkCap != null ? { capacity: { value: pkCap, unit: pkCapU || 'mL' } } : {}),
        ...(pkColor ? { color: pkColor } : {}),
        ...(pkSize ? { size: pkSize } : {}),
      };
    }

    // Tier II.surfactant — HLB / charge / CMC / cloud point
    const sfHLB    = nv('f-surfd-hlb');
    const sfCharge = (v('f-surfd-charge') || '').trim();
    const sfCMC    = (v('f-surfd-cmc')    || '').trim();
    const sfCloud  = nv('f-surfd-cloud');
    let surfactantDetails;
    if (sfHLB != null || sfCharge || sfCMC || sfCloud != null) {
      surfactantDetails = {
        ...(sfHLB != null   ? { hlb: sfHLB }            : {}),
        ...(sfCharge        ? { charge: sfCharge }      : {}),
        ...(sfCMC           ? { cmc: sfCMC }            : {}),
        ...(sfCloud != null ? { cloudPoint: sfCloud }   : {}),
      };
    }

    // Tier II.pigment — Color Index / hex / L*a*b* / particle size / oil absorption / lightfastness
    const pigCI    = (v('f-pigd-ci')      || '').trim();
    const pigHex   = (v('f-pigd-hex')     || '').trim();
    const pigLabL  = nv('f-pigd-lab-l');
    const pigLabA  = nv('f-pigd-lab-a');
    const pigLabB  = nv('f-pigd-lab-b');
    const pigD50   = nv('f-pigd-d50');
    const pigOilAb = nv('f-pigd-oilabs');
    const pigLF    = (v('f-pigd-lf')      || '').trim();
    let pigmentDetails;
    if (pigCI || pigHex || pigLabL != null || pigLabA != null || pigLabB != null || pigD50 != null || pigOilAb != null || pigLF) {
      pigmentDetails = {
        ...(pigCI            ? { colorIndex: pigCI }                        : {}),
        ...(pigHex           ? { hex: pigHex }                              : {}),
        ...(pigLabL != null  ? { labL: pigLabL }                            : {}),
        ...(pigLabA != null  ? { labA: pigLabA }                            : {}),
        ...(pigLabB != null  ? { labB: pigLabB }                            : {}),
        ...(pigD50 != null   ? { particleSize: pigD50 }                     : {}),
        ...(pigOilAb != null ? { oilAbsorption: pigOilAb }                  : {}),
        ...(pigLF            ? { lightfastness: parseInt(pigLF, 10) || pigLF } : {}),
      };
    }

    // Tier II.fragrance — olfactive family / note / IFRA
    const frFamily = (v('f-fragd-family') || '').trim();
    const frNote   = (v('f-fragd-note')   || '').trim();
    // IFRA limits and allergen content (js/fragrance.js). A bad row keeps the form open.
    const _frPrevIng = ing || null;
    const _frOn = (_ING_CLASS_RELEVANT_ROWS[(v('f-ingclass') || '').trim()] || _ING_CLASS_RELEVANT_ROWS['']).has('fragrance');
    const frMore = (_frOn && typeof flFrIngFormCollect === 'function') ? flFrIngFormCollect(_frPrevIng) : null;
    if (frMore && frMore.error) { toast(frMore.error); return false; }
    const frKeep = frMore ? frMore.details : (_frPrevIng && _frPrevIng.fragranceDetails && _frPrevIng.fragranceDetails.ifraCategory ? { ifraCategory: _frPrevIng.fragranceDetails.ifraCategory } : {});
    let fragranceDetails;
    if (frFamily || frNote || Object.keys(frKeep).length) {
      fragranceDetails = {
        ...(frFamily ? { olfactiveFamily: frFamily }   : {}),
        ...(frNote   ? { note: frNote }                 : {}),
        ...frKeep,
      };
    }

    // Tier II.mixture — documentation-only component list
    const mixtureComponents = [...document.querySelectorAll('#f-mix-rows .mix-component-row')]
      .map(r => {
        const name = r.querySelector('.mix-name')?.value?.trim();
        const pct  = parseFloat(r.querySelector('.mix-pct')?.value);
        const cas  = r.querySelector('.mix-cas')?.value?.trim();
        return name ? { name, ...(isNaN(pct) ? {} : { pct }), ...(cas ? { cas } : {}) } : null;
      }).filter(Boolean);

    // InChIKey — RDKit-JS stamps this into the hidden field when the
    // user clicks Render with a non-InChI SMILES. We persist whatever's
    // there at save time, so editing an ingredient without re-rendering
    // doesn't clobber an existing key.
    const inchiKey = (v('f-inchikey') || '').trim() || undefined;

    // Class-specific data belongs only to an ingredient whose CLASS shows that
    // row. When the user switches class, the now-hidden rows keep their old
    // values in the (hidden) DOM — so without this gate, e.g. a small-molecule
    // silently re-persists (and can never clear) a botanical taxon + photo it no
    // longer has any UI to edit. Drop each block whose row isn't relevant to the
    // selected class, and ALWAYS send the key below (even when undefined) so
    // updateIngredient's shallow merge actually removes the stale object instead
    // of keeping it — the same reason polymerDetails was already always-sent.
    const _selClass = (v('f-ingclass') || '').trim();
    const _rows = _ING_CLASS_RELEVANT_ROWS[_selClass] || _ING_CLASS_RELEVANT_ROWS[''];
    const _gated = (row, val) => (_rows.has(row) ? val : undefined);

    const data = {
      uid, name, chemicalName, cas: v('f-cas'), inci: (v('f-inci') || '').trim(), grade: getSelectOrOther('f-grade'), supplier: v('f-supplier'),
      // Phase 2a: mirror the name to a supplier entity (find-or-create by normalised name).
      supplierId: (v('f-supplier') && typeof supplierEntityFor === 'function') ? ((supplierEntityFor(v('f-supplier'), 'supplier', 'ingredient form') || {}).id || null) : null,
      catalog: v('f-catalog'), mw: nv('f-mw'), density: nv('f-density'), solids: undefined,   // 42g kept it here; it moved to the custom fields (Jun, 15 Dec), so a save clears this copy
      densityUnit: v('f-density-unit') || 'g/mL',
      purity: nv('f-purity'),
      // Weight per piece (2 Dec): lets a recipe count this ingredient in pieces. Null clears it.
      // Stock unit (27q, Jun 4 Dec): set on the form while nothing is in stock; after that the ledger's numbers are in it.
      ...(_ingStockUnitLocked(ing) ? {} : { stockUnit: v('f-stockunit').trim().slice(0, 24) }),
      unitMass: (nv('f-unitmass') > 0) ? { value: nv('f-unitmass'), unit: v('f-unitmass-unit') || 'g' } : null,
      // Not mixed in (3 Dec): a wick or a jar, counted per unit beside a % recipe, outside its 100% (flCountedAside).
      notMixedIn: !!(document.getElementById('f-notmixed') || {}).checked,
      tg: nv('f-tg'),   // glass transition °C — general thermal property (any class)
      state: getSelectOrOther('f-state'), storage: v('f-storage'), function: v('f-function'), notes: v('f-notes'),
      smiles: v('f-smiles') || ((sequence && sequence.type === 'peptide' && typeof peptideToSmiles === 'function') ? (peptideToSmiles(sequence.raw) || '') : ''), aliases,
      // Empty string clears a stale drawing (see flBindSketchInvalidation).
      structureMol: v('f-structure-mol'),
      ...(inchiKey ? { inchiKey } : {}),
      cost,
      customFields,
      // Class fields below are ALWAYS sent (even when undefined) + gated on the
      // selected class's relevant rows, so switching class / clearing a field
      // actually removes the old object via updateIngredient's shallow merge.
      ingredientClass:   ingredientClass,
      taxon:             _gated('taxon', taxon),
      sequence:          _gated('sequence', sequence),
      extractDetails:    _gated('extract', extractDetails),
      sequenceDetails:   _gated('seqDetails', sequenceDetails),
      polymerDetails:    _gated('polymer', polymerDetails),
      surfactantDetails: _gated('surfactant', surfactantDetails),
      pigmentDetails:    _gated('pigment', pigmentDetails),
      fragranceDetails:  _gated('fragrance', fragranceDetails),
      packagingDetails:  _gated('packaging', packagingDetails),
      // Always sent, like the class fields: clearing the rows, or leaving the Fragrance class, removes them.
      ...(typeof flFrIngFormCollect === 'function' ? { fragranceAllergens: frMore ? frMore.fragranceAllergens : undefined, allergenDeclDocId: frMore ? frMore.allergenDeclDocId : undefined } : {}),
      mixtureComponents: (_rows.has('mixture') && mixtureComponents.length) ? mixtureComponents : undefined,
      // Any class (an amine hardener is a small molecule, a polyol a polymer). Always sent, so clearing removes it.
      ...(typeof flRxFormCollect === 'function' ? { reactiveGroups: (() => { const g = flRxFormCollect(); return g.length ? g : undefined; })() } : {}),
      ...(allergenInfo ? { allergens: allergenInfo.allergens, dietaryFlags: allergenInfo.dietaryFlags } : {}),
      // Bulk autofill may have stashed GHS safety data — apply it
      // on save (only for new ingredients; edit-mode autofill is
      // disabled so this is always null in edit mode).
      ...(_pendingFormSafety ? { safety: _pendingFormSafety } : {}),
      // Look up in USDA: the food the nutrition came from (id, type, name, date, its factors).
      ...((() => { const p = typeof ingUsdaTakePending === 'function' ? ingUsdaTakePending() : null; return p ? { fdc: p } : {}; })()),
    };
    _pendingFormSafety = null;
    _autofillSnapshot = null;
    let savedIng = ing;
    // Filled from an example: remember which, so the example library marks it In library after a rename too.
    if (!ing && typeof ingExPrefillKey === 'function' && ingExPrefillKey()) data.exampleKey = ingExPrefillKey();
    if (ing) updateIngredient(ing.id, data); else flCreatedToast(savedIng = createIngredient(data));
    _igForceSave = false;
    if (typeof _ingExitEditMode === 'function') _ingExitEditMode();   // leave inline edit (no-op for modal)
    // New ingredient → open its detail: fixes the sidebar highlight if it was
    // created from another section, and lands you on what you just made. Edits stay put.
    if (!ing && savedIng && savedIng.id) { navigate('ingredient-detail', savedIng.id); return; }
    if (currentView === 'ingredient-detail') renderIngredientDetail(ing?.id || db.ingredients[db.ingredients.length - 1]?.id);
    else renderIngredients();
  };
  // Mount the form: inline in the detail's Identification tab (edit-in-place)
  // or the classic modal. The post-open wiring below runs for both — it's all
  // DOM/id-based, so it doesn't care which container holds the form.
  if (opts.inlineMount) {
    opts.inlineMount.innerHTML = _ingFormBody;
    // The Identification tab owns identity / physical / sourcing / function /
    // allergens / custom-fields + the class panels. Safety, Documents and Cost
    // have their OWN tabs that already edit in place, so hide those sections in
    // the inline editor — each tab's edit stays scoped to itself (not one big
    // squished form). The save leaves those hidden fields untouched (their inputs
    // keep their original values and updateIngredient merges a partial patch).
    ['safety', 'documents', 'cost'].forEach((s) => {
      const sec = opts.inlineMount.querySelector(`[data-ing-section="${s}"]`);
      if (sec) sec.style.display = 'none';
    });
    if (typeof opts.onSaveReady === 'function') opts.onSaveReady(_ingFormSave);
  } else {
    // Wide (Jun, 28 Oct): the form's two-column rows, chip pickers and reactive groups had 640px.
    showModal(ing ? flMsg('ui.ingf.modal_edit', null, "Edit Ingredient") : flMsg('ui.ingf.modal_add', null, "Add Ingredient"), _ingFormBody, _ingFormSave, true);
  }
  // Apply class-driven conditional-row visibility + restore per-section
  // collapse state immediately on open. Section state is keyed off the
  // saved class for a new ingredient (or '' for a brand new one);
  // _onIngClassChange is wired to the dropdown's onchange.
  _ingClassRowsWithData = _ingClassRowsFromRecord(ing);
  setTimeout(() => {
    if (typeof _onIngClassChange === 'function') _onIngClassChange(ing?.ingredientClass || '');
    _ingStockUnitSync();   // Weight per piece shows only for something counted, from the first frame (QA 15 Dec)
    // New ingredient: the cursor starts in Name (the ID is auto-suggested).
    if (!ing && !opts.inlineMount) { const n = document.getElementById('f-name'); if (n) n.focus(); }
    if (typeof _applyIngFormSectionStates === 'function') _applyIngFormSectionStates(ing?.ingredientClass || '');
    // Reactive groups: open when the ingredient has some (not saved as a preference), and show each conversion.
    if (ing && (ing.reactiveGroups || []).length) document.querySelector('.form-section[data-ing-section="reactive"]')?.classList.remove('collapsed');
    if (typeof flRxFormWire === 'function') flRxFormWire();
    // If the ingredient was loaded with an existing InChIKey, run the
    // dedup check immediately so the user sees the warning without
    // needing to click Render. New ingredients (no key yet) stay clean.
    if (ing?.inchiKey && typeof _flagDuplicateInChIKey === 'function') {
      _flagDuplicateInChIKey(ing.inchiKey);
    }
    // Render the peptide-props chip on open for existing sequences too,
    // not just on input. (Edit mode users want to see the computed
    // length / MW / pI / charge for what they saved last time.)
    if (typeof _updateSequenceProps === 'function') _updateSequenceProps();
    // Hand-editing the SMILES must drop the stored drawing — otherwise the
    // molfile outlives the structure it depicts and the next Draw opens the
    // OLD molecule while the field shows a new one.
    if (typeof flBindSketchInvalidation === 'function') {
      flBindSketchInvalidation('f-smiles', 'f-structure-mol');
      flBindSketchInvalidation('f-pd-smiles', 'f-pd-structure-mol');
    }
  }, 0);
  // Auto-render saved structure — use cache if available, otherwise fetch
  if (ing?.smiles) setTimeout(() => {
    _showStructPreview();
    if (ing.structureImg) {
      // Route through _structImgEl: a previous SVG render leaves a <div> here,
      // and setting .src on a div paints nothing.
      const imgEl = (typeof _structImgEl === 'function') ? _structImgEl() : document.getElementById('struct-img');
      const msgEl = document.getElementById('struct-msg');
      if (imgEl) { imgEl.src = ing.structureImg; imgEl.style.display = ''; }
      if (msgEl) msgEl.style.display = 'none';
    } else {
      _setStructMsg(flMsg('ui.ingf.loading_structure', null, "Loading structure…"));
      _loadStructImg(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/smiles/${encodeURIComponent(ing.smiles)}/PNG?record_type=2d&image_size=300x300`, null, _currentEditIngId);
    }
    // Computed-property panel (MW / formula / logP / TPSA …) from the stored
    // SMILES — independent of how the image above is sourced (cache / PubChem).
    if (typeof _renderStructProps === 'function') _renderStructProps(ing.smiles);
  }, 150);
}

const _CAS_RX = /^\d{2,7}-\d{2}-\d{1}$/;

// Name candidates to try, in order: the entered name, then conservative
// normalizations that strip GRADE / PURITY / PERCENT qualifiers (which don't
// change the substance). Deliberately does NOT touch chemically-meaningful words
// (anhydrous / hydrate / salt / anhydride / specific isomers) — those change the
// CAS, so stripping them would surface the wrong number.
function _casNameVariants(name) {
  const out = [];
  const push = (s) => { s = (s || '').trim().replace(/\s+/g, ' '); if (s && out.indexOf(s) < 0) out.push(s); };
  push(name);
  push(name
    .replace(/\s*\((?:tech(?:nical)?|reagent|acs|usp|ep|bp|fcc|food|cosmetic|industrial|pure|extra\s*pure|hplc|lc-?ms)\s*(?:grade)?\)\s*$/i, '')
    .replace(/\s*\(\s*\d{1,3}(?:\.\d+)?\s*%\s*(?:min|max)?\s*\)\s*$/i, '')
    .replace(/\s*,?\s*\d{1,3}(?:\.\d+)?\s*%\s*$/i, ''));
  // Last resort: strip a trailing manufacturer trade / grade CODE in parens —
  // "Titanium Dioxide (R-706)" → "Titanium Dioxide", also "(902)", "(TS-6200)".
  // The lookahead requires a digit and the body is letters/digits/hyphens only,
  // so it targets grade codes and deliberately leaves meaningful parentheticals
  // alone — "(VI)" oxidation state (no digit) and "(rutile)" polymorph (no digit)
  // both survive. Appended LAST so specific names still win first; it only fires
  // when the raw and grade-word variants above resolved nothing.
  push(name.replace(/\s*\((?=[^()]*\d)[A-Za-z0-9][A-Za-z0-9\- ]{0,14}\)\s*$/, ''));
  return out;
}

// Was the last PubChem call a NETWORK failure (couldn't reach it) rather than a
// clean "no record"? Lets the CAS search tell the user "PubChem is blocked/down"
// — which explains why the CACTUS-sourced CAS loads no details and why auto-fill
// won't work — instead of silently showing blanks. Reset at the start of a search.
let _pubchemUnreachable = false;

// PubChem PUG REST asks callers to stay under ~5 requests/second (and ~400/min);
// bursts trip its throttle and come back as 503s. The worst offender here is the
// up-to-8-parallel CAS-row enrichment, but rapid lookup clicks add up too. So
// every PubChem call funnels through a tiny rate-limiter: at most
// _PUBCHEM_MAX_CONCURRENT in flight, and ≥_PUBCHEM_MIN_GAP_MS between request
// starts (~4/sec, safely under the limit). Requests queue rather than fail.
const _PUBCHEM_MAX_CONCURRENT = 2;
const _PUBCHEM_MIN_GAP_MS = 260;
let _pubchemActive = 0;
let _pubchemNextSlot = 0;          // earliest timestamp the next request may start
const _pubchemWaiters = [];
function _pubchemPump() {
  while (_pubchemWaiters.length && _pubchemActive < _PUBCHEM_MAX_CONCURRENT) {
    const now = Date.now();
    const start = Math.max(now, _pubchemNextSlot);
    _pubchemNextSlot = start + _PUBCHEM_MIN_GAP_MS;
    _pubchemActive++;
    const release = _pubchemWaiters.shift();
    setTimeout(release, start - now);   // fire this request's turn at its reserved slot
  }
}
function _pubchemAcquire() {
  return new Promise(res => { _pubchemWaiters.push(res); _pubchemPump(); });
}

// Shared PubChem fetch: rate-limited (above) + a timeout (PubChem has none of its
// own, so a black-holing proxy/firewall could otherwise hang for a long time).
// On a network failure or timeout it trips _pubchemUnreachable and re-throws; a
// real HTTP response (even 404/5xx) is returned for the caller to inspect.
// PubChem answers 503 PUGREST.ServerBusy (or 429) when it throttles — that
// is "try again", NOT "no such compound". _pubchemFetch retries a busy answer
// twice with a growing pause; if it is STILL busy it sets _pubchemBusy and
// hands the response back, so callers say "PubChem busy" instead of the old
// "no PubChem compound — common for polymers" (build 31w: every row, water's
// own 7732-18-5 included, was labelled that while PubChem throttled).
let _pubchemBusy = false;
let _pubchemBusyAt = 0;   // when PubChem last stayed busy through the retries (0 = answered since)
function _pubchemIsBusyRes(res) { return !!res && (res.status === 503 || res.status === 429); }
// For the lookups' "nothing found" lines: while PubChem was busy moments ago,
// say THAT instead of claiming the data doesn't exist.
function _pubchemNotFoundMsg(msg) {
  return (_pubchemBusyAt && Date.now() - _pubchemBusyAt < 20000)
    ? flMsg('ui.ingf.pubchem_busy_retry', null, "PubChem is busy right now (too many requests) — try again in a minute.") : msg;
}
async function _pubchemFetch(url, opts = {}, timeoutMs = 8000) {
  for (let attempt = 0; ; attempt++) {
    let res = await _pubchemFetchOnce(url, opts, timeoutMs);
    // PubChem sends its 503 "ServerBusy" as cacheable (Cache-Control: private
    // + Expires about an hour out), so the browser kept serving that one busy
    // answer for every later lookup of the same URL — PubChem itself was fine
    // (Jun, 2026-09-29: water's structure "not found" for an hour). A busy
    // answer is always re-asked straight away past the cache ('reload' also
    // replaces the stored copy), and every retry skips the cache too.
    if (_pubchemIsBusyRes(res) && opts.cache !== 'reload') {
      opts = { ...opts, cache: 'reload' };
      res = await _pubchemFetchOnce(url, opts, timeoutMs);
    }
    if (!_pubchemIsBusyRes(res)) { _pubchemBusyAt = 0; return res; }
    // Once one request has exhausted its retries (_pubchemBusy, reset per lookup),
    // later ones in the same lookup fail fast instead of each waiting ~4 s.
    if (attempt >= (_pubchemBusy ? 0 : 2)) { _pubchemBusy = true; _pubchemBusyAt = Date.now(); return res; }
    await new Promise(r => setTimeout(r, 1200 * (attempt + 1) + Math.random() * 400));
  }
}
function _pubchemBusyHintHtml() {
  return `<div style="padding:8px 14px;background:var(--dk-amber-bg, #fffbeb);border-bottom:1px solid var(--dk-amber-line, #fde68a);font-size:11.5px;color:var(--dk-amber-fg, #92400e);line-height:1.5">
    <strong>${flMsg('ui.ingf.busy_headline', null, "⚠ PubChem is busy right now")}</strong> ${flMsg('ui.ingf.busy_rest', null, "(too many requests), so these numbers couldn’t be checked and their details won’t load. Try again in a minute.")}
  </div>`;
}
async function _pubchemFetchOnce(url, opts = {}, timeoutMs = 8000) {
  await _pubchemAcquire();
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } catch (e) {
    _pubchemUnreachable = true;   // DNS/connection refused/blocked/timeout
    throw e;
  } finally {
    clearTimeout(t);
    _pubchemActive--;
    _pubchemPump();
  }
}

// One-line explainer shown atop the CAS suggestions when PubChem couldn't be
// reached at all (the usual culprit behind "CACTUS finds a CAS but nothing
// auto-loads" — PubChem backs every detail + auto-fill, CACTUS only the CAS).
function _pubchemUnreachableHintHtml() {
  return `<div style="padding:8px 14px;background:var(--dk-amber-bg, #fffbeb);border-bottom:1px solid var(--dk-amber-line, #fde68a);font-size:11.5px;color:var(--dk-amber-fg, #92400e);line-height:1.5">
    <strong>${flMsg('ui.ingf.unreachable_headline', null, "⚠ Couldn’t reach PubChem.")}</strong> ${flMsg('ui.ingf.unreachable_rest', null, "Details and every auto-fill (MW, structure, state…) need it, so those will stay blank. Usually an ad-/privacy-blocker extension or a network/DNS filter blocking <code>pubchem.ncbi.nlm.nih.gov</code> — try an Incognito window or a different network.")}
  </div>`;
}

// PubChem name→CAS (primary). Returns the CAS synonyms for a name, or [].
async function _pubchemCasForName(name) {
  try {
    const res = await _pubchemFetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(name)}/synonyms/JSON`);
    if (!res.ok) return [];
    const data = await res.json();
    const syn = data?.InformationList?.Information?.[0]?.Synonym || [];
    return [...new Set(syn.filter(s => _CAS_RX.test(s)))];
  } catch (_) { return []; }   // _pubchemUnreachable already set by _pubchemFetch on a network error
}

// NIH CACTUS resolver (best-effort fallback). Purpose-built name→CAS, but it's
// intermittently down — so a short timeout + swallow-everything means an outage
// never blocks or slows the lookup. Anything it returns is still verified against
// PubChem by _enrichCasSuggestions before the user trusts it.
async function _cactusCasForName(name) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(`https://cactus.nci.nih.gov/chemical/structure/${encodeURIComponent(name)}/cas`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return [];
    const text = await res.text();
    return [...new Set(text.split('\n').map(s => s.trim()).filter(s => _CAS_RX.test(s)))];
  } catch (_) { return []; }
}

// Shown when NO source returns a CAS. CAS is a "big key" — guide the user to a
// reliable manual path rather than leaving them stuck: type it in, search the
// authoritative registries, or read it off the product SDS (where trade-name /
// blend ingredients — which aren't in chemical registries — actually carry it).
function _casNotFoundHtml(name) {
  const q = encodeURIComponent(name);
  return `<div style="padding:10px 14px">
    <div style="font-size:13px;color:var(--dk-muted, #64748b);margin-bottom:8px">${flMsg('ui.ingf.cas_not_found', { p0: esc(name) }, "No CAS number found for \"{{p0}}\".")}</div>
    <div style="font-size:12px;color:var(--dk-faint, #94a3b8);line-height:1.7">
      ${flMsg('ui.ingf.cas_not_found_bullet1', null, "• Type the CAS straight into the field above, or<br>")}
      ${flMsg('ui.ingf.cas_not_found_bullet2', null, "• Look it up:")}
      <a href="https://commonchemistry.cas.org/results?q=${q}" target="_blank" rel="noopener" style="color:var(--dk-blue-fg, #2563eb)">CAS Common Chemistry</a> ·
      <a href="https://www.google.com/search?q=${q}%20CAS%20number" target="_blank" rel="noopener" style="color:var(--dk-blue-fg, #2563eb)">Google</a><br>
      ${flMsg('ui.ingf.cas_not_found_bullet3', null, "• Trade names &amp; blends often aren't in chemical registries — the CAS is usually in <strong>section 1 or 3 of the product SDS</strong>.")}
    </div>
    <div style="text-align:right;margin-top:6px"><span onclick="document.getElementById('cas-suggestions').style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);font-size:12px;user-select:none">${flMsg('ui.test.dismiss', null, "Dismiss")}</span></div>
  </div>`;
}

async function searchCasFromPubchem() {
  const btn = document.querySelector('[onclick="searchCasFromPubchem()"]');
  const box = document.getElementById('cas-suggestions');
  if (!box) return;
  if (box.style.display !== 'none') { box.style.display = 'none'; return; }
  // A CAS already typed in the field is what to look up: check it against
  // PubChem and offer it as the one row (picking it runs the same autofill).
  // Only an empty or malformed field falls back to searching by name.
  const typedCas = (document.getElementById('f-cas')?.value || '').trim();
  const byCas = _CAS_RX.test(typedCas);
  const name = byCas ? typedCas : _currentIngChemName();
  if (!name) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-form.message.toast.c79a90c6b7", { defaultValue: "Enter an Ingredient Name first." }) : ('Enter an Ingredient Name first.'))); return; }
  const _done = (typeof btnBusy === 'function') ? btnBusy(btn, flMsg('ui.ingf.searching', null, "Searching…")) : function(){};
  box.innerHTML = '';
  _pubchemUnreachable = false;   // reset; _pubchemFetch trips it on a network failure
  _pubchemBusy = false;
  try {
    const variants = _casNameVariants(name);
    // 1) PubChem (primary) — try the entered name, then normalized variants.
    let casList = byCas ? [typedCas] : [], source = 'PubChem';
    if (!byCas) for (const v of variants) { casList = await _pubchemCasForName(v); if (casList.length) break; }
    // 2) Fallback to NIH CACTUS only if PubChem came up empty.
    if (!casList.length && !byCas) {
      for (const v of variants) { const c = await _cactusCasForName(v); if (c.length) { casList = c; source = 'NIH CACTUS'; break; } }
    }
    casList = casList.slice(0, 8);
    // If PubChem couldn't be reached at all, lead with the explainer — it's the
    // reason the rows below (CACTUS-sourced) show no details and auto-fill is dead.
    const unreachHint = _pubchemUnreachable ? _pubchemUnreachableHintHtml() : (_pubchemBusy ? _pubchemBusyHintHtml() : '');
    if (!casList.length) {
      box.innerHTML = unreachHint + _casNotFoundHtml(name);
    } else {
      // Render bare rows fast, then enrich each via PubChem (Title / MF / MW).
      // For CACTUS-sourced rows that enrichment also VERIFIES the number — if
      // PubChem doesn't recognize it, the detail line stays blank.
      const rows = casList.map((cas, i) => ({ cas, rowId: `cas-row-${i}`, source }));
      const srcBadge = source === 'PubChem' ? '' :
        `<span style="padding:1px 6px;background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fde68a);border-radius:4px;font-size:10px;color:var(--dk-amber-fg, #92400e);font-weight:500;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif" title="${flMsg('ui.ingf.cas_badge_title', null, "Found via the NIH CACTUS resolver, not PubChem; confirm the details below before saving")}">${flMsg('ui.ingf.via_source', { p0: esc(source) }, "via {{p0}}")}</span>`;
      box.innerHTML = unreachHint + rows.map(({cas, rowId}) => `
        <div id="${rowId}" onclick="_pickCasSuggestion('${rowId}', '${escJsAttr(cas)}')"
             style="padding:8px 14px;cursor:pointer;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)"
             onmouseover="this.style.background='var(--dk-raised, #f1f5f9)'" onmouseout="this.style.background=''">
          <div style="font-family:monospace;font-weight:600;font-size:13px;display:flex;align-items:center;gap:8px">
            <span>${cas}</span>
            <span class="cas-form-badge" style="display:none;padding:1px 7px;background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:4px;font-size:10.5px;color:var(--dk-blue-fg, #1d4ed8);font-weight:500;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;letter-spacing:.01em" title="${flMsg('ui.ingf.cas_form_badge_title', null, "Distinguishes this entry from other CAS numbers under the same chemical name")}"></span>
            ${srcBadge}
          </div>
          <div class="cas-detail" style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:2px">${flMsg('ui.ingf.loading_details', null, "Loading details…")}</div>
        </div>
      `).join('');
      _enrichCasSuggestions(rows);
    }
  } catch(e) {
    box.innerHTML = _suggMsg('cas-suggestions', flMsg('ui.ingf.lookup_service_error', null, "Could not reach the lookup service — check your connection."), true);
  } finally {
    _done();
    box.style.display = 'block';
    setTimeout(() => document.addEventListener('click', function closeCas(e) {
      if (!box.contains(e.target)) { box.style.display = 'none'; document.removeEventListener('click', closeCas); }
    }), 50);
  }
}

// Picker for a CAS-suggestion row. Mirrors what the old inline onclick
// did (set CAS, hide dropdown, clear format warning) and additionally
// kicks off a bulk PubChem autofill — MW, MF, SMILES, structure render,
// class detection, and GHS safety stashed for save. Only fires in
// create mode + skips any field the user has already filled.
function _pickCasSuggestion(rowId, cas) {
  const casInp = document.getElementById('f-cas');
  if (casInp) casInp.value = cas;
  const box = document.getElementById('cas-suggestions');
  if (box) box.style.display = 'none';
  const warn = document.getElementById('cas-warning');
  if (warn) warn.style.display = 'none';
  // Fire bulk autofill — uses the row's cached Title for class detection
  // without re-fetching. Only auto-runs in create mode.
  if (!_currentEditIngId) {
    _bulkAutofillFromCas(cas, rowId);
  }
}

// Module-level stash for safety data fetched during bulk autofill.
// The save handler reads + clears this to attach to the new ingredient.
// Reset on every modal open so stale fetches from a closed modal don't
// leak into the next create flow.
let _pendingFormSafety = null;
let _autofillSnapshot = null;  // captured field values for Undo all
// Re-entrancy guard for _bulkAutofillFromCas. The function reads/writes
// module-level state (_autofillSnapshot, _pendingFormSafety, the
// #autofill-chip DOM element). Two parallel runs would race:
// last writer wins on the snapshot, "Undo all" reverts to the wrong
// baseline, and GHS data from compound A might get stashed under
// compound B's CAS. Found in QA Cat 3 race-condition probe 2026-06-02.
let _autofillInFlight = false;

// Bulk PubChem autofill — fires after user picks a CAS from the
// suggestion dropdown. Runs ONE batch property fetch for MW/MF/SMILES/
// Title (one call), then the GHS PUG-View call (two calls — CID resolve
// + GHS section). Skips any field that already has a value, so manual
// pre-fills are never clobbered. Shows a single progress chip with a
// list of what got filled, and an "Undo all" affordance that reverts
// just this autofill batch.
async function _bulkAutofillFromCas(cas, rowIdForCachedTitle) {
  if (!cas) return;
  const chip = document.getElementById('autofill-chip');
  if (!chip) return;

  // Re-entrancy guard — if a previous autofill is still in flight, show
  // a brief "wait" message and bail. Users who change their mind and
  // pick a different CAS can wait the few seconds for the current run
  // to finish; without this, two parallel runs race on _autofillSnapshot
  // + _pendingFormSafety and the second clobbers the first's data.
  // Found in QA Cat 3 race-condition probe 2026-06-02.
  if (_autofillInFlight) {
    chip.innerHTML = `<span style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.ingf.autofill_busy', null, "⏳ Autofill already running — wait a moment then try again.")}</span>`;
    chip.style.display = '';
    return;
  }
  _autofillInFlight = true;

  // Snapshot every field we might write to, so Undo all is bounded
  // (only touches what this autofill changed — not pre-existing values).
  _autofillSnapshot = {
    mw: document.getElementById('f-mw')?.value || '',
    smiles: document.getElementById('f-smiles')?.value || '',
    inchikey: document.getElementById('f-inchikey')?.value || '',
    density: document.getElementById('f-density')?.value || '',
    densityUnit: document.getElementById('f-density-unit')?.value || '',
    safety: _pendingFormSafety,
  };

  chip.innerHTML = `<span style="color:var(--dk-text-3, #475569)">${flMsg('ui.ingf.filling_pubchem', null, "⏳ Filling from PubChem…")}</span>`;
  chip.style.display = '';

  const filled = [];
  const skipped = [];
  let titleForClassDetect = '';

  // Reuse the Title cached on the suggestion row if enrichment finished
  const row = rowIdForCachedTitle ? document.getElementById(rowIdForCachedTitle) : null;
  if (row?.dataset?.title) titleForClassDetect = row.dataset.title;

  let noCompound = false;   // CAS not found as a PubChem compound (typical for polymers)
  try {
    // 1. Batch property fetch — MW, MF, SMILES, Title in one call
    const propUrl = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(cas)}/property/Title,MolecularFormula,MolecularWeight,SMILES,IsomericSMILES/JSON`;
    _pubchemUnreachable = false;
    _pubchemBusy = false;
    const propRes = await _pubchemFetch(propUrl);
    if (_pubchemIsBusyRes(propRes)) {
      chip.innerHTML = `<span style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.ingf.autofill_busy_warn', null, "⚠ PubChem is busy right now (too many requests) — auto-fill couldn’t run. Pick the CAS again in a minute.")}</span>
        <span onclick="this.parentElement.style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);margin-left:8px;font-weight:700;user-select:none" title="${flMsg('ui.test.dismiss', null, "Dismiss")}">×</span>`;
      return;   // finally{} releases the re-entrancy lock
    }
    if (!propRes.ok) {
      noCompound = true;   // 404 — PubChem's compound API has no record for this CAS
    } else {
      const data = await propRes.json();
      const p = data?.PropertyTable?.Properties?.[0];
      if (!p) noCompound = true;
      if (p) {
        if (p.Title && !titleForClassDetect) titleForClassDetect = p.Title;
        const mwEl = document.getElementById('f-mw');
        if (mwEl && !mwEl.value && p.MolecularWeight) {
          mwEl.value = parseFloat(p.MolecularWeight).toFixed(2);
          filled.push(flMsg('ui.ingf.fill_mw_formula', {"p0": p.MolecularFormula ? ` (${p.MolecularFormula})` : ''}, "MW{{p0}}"));
        } else if (mwEl?.value) {
          skipped.push(flMsg('ui.ingf.fill_mw', null, "MW"));
        }
        const smilesEl = document.getElementById('f-smiles');
        const smilesValue = p.SMILES || p.IsomericSMILES;
        if (smilesEl && !smilesEl.value && smilesValue) {
          smilesEl.value = smilesValue;
          filled.push('SMILES');
          // Trigger the SMILES → 2D structure render (uses local RDKit
          // when available, falls back to PubChem PNG). Fires the
          // existing render flow so we get InChIKey computation and
          // dedup banner for free.
          if (typeof renderStructureFromSmiles === 'function') {
            try { renderStructureFromSmiles(); filled.push(flMsg('ui.ingf.fill_structure', null, "structure")); } catch {}
          }
        } else if (smilesEl?.value) {
          skipped.push('SMILES');
        }
      }
    }

    // 2. Class auto-detect from Title (free side-effect)
    if (titleForClassDetect) {
      const detected = _detectClassFromText(titleForClassDetect);
      if (detected) _suggestIngClass(detected, 'PubChem');
      else _confirmSmallMoleculeClass('PubChem');
    }

    // 3. GHS lookup — separate two-call sequence; stash for save
    if (typeof lookupGhsFromPubchem === 'function') {
      chip.innerHTML = `<span style="color:var(--dk-text-3, #475569)">${flMsg('ui.ingf.fetching_ghs', null, "⏳ Fetching GHS safety…")}</span>`;
      const ghs = await lookupGhsFromPubchem(cas);
      if (ghs?.ok) {
        _pendingFormSafety = {
          pictograms:                ghs.pictograms,
          hazardStatements:          ghs.hazardStatements,
          hazardDescriptions:        ghs.hazardDescriptions,
          precautionaryStatements:   ghs.precautionaryStatements,
          precautionaryDescriptions: ghs.precautionaryDescriptions,
          source: ghs.source,
          updatedAt: ghs.updatedAt,
        };
        const bits = [];
        if (ghs.pictograms.length) bits.push(ghs.pictograms.length > 1 ? flMsg('ui.ingf.pictogram_many', {"p0": ghs.pictograms.length}, "{{p0}} pictograms") : flMsg('ui.ingf.pictogram_one', {"p0": ghs.pictograms.length}, "{{p0}} pictogram"));
        if (ghs.hazardStatements.length) bits.push(ghs.hazardStatements.length > 1 ? flMsg('ui.ingf.hcode_many', {"p0": ghs.hazardStatements.length}, "{{p0}} H-codes") : flMsg('ui.ingf.hcode_one', {"p0": ghs.hazardStatements.length}, "{{p0}} H-code"));
        if (bits.length) filled.push(flMsg('ui.ingf.ghs_bits', {"p0": bits.join(', ')}, "GHS ({{p0}})"));
      }
    }

    // 4. Density — never auto-commit a guess. PubChem returns several
    //    disagreeing, temperature-/form-/polymorph-dependent values, so
    //    auto-fill ONLY a single clean value (and flag it "verify"); when
    //    there are several, prompt the user to pick. Respects a manual pre-fill.
    let densityChoices = 0;
    const _densEl = document.getElementById('f-density');
    if (_densEl && !_densEl.value && typeof _pubchemDensityOptions === 'function') {
      chip.innerHTML = `<span style="color:var(--dk-text-3, #475569)">${flMsg('ui.ingf.checking_density', null, "⏳ Checking density…")}</span>`;
      const dens = await _pubchemDensityOptions(cas);
      if (dens.length === 1) {
        _densEl.value = dens[0].value;
        const _du = document.getElementById('f-density-unit'); if (_du) _du.value = dens[0].unit;
        filled.push(flMsg('ui.ingf.fill_density_verify', null, "density (verify)"));
      } else if (dens.length > 1) {
        densityChoices = dens.length;
      }
    }
    const densityPromptHtml = densityChoices > 1
      ? `<span style="color:var(--dk-text-3, #475569);font-size:11.5px">💧 ${densityChoices} ${flMsg('ui.ingf.density_pick', { p0: densityChoices }, "💧 {{p0}} density values on PubChem — ")}<a href="#" onclick="event.preventDefault();document.getElementById('f-density').scrollIntoView({block:'center'});lookupDensity()" style="color:var(--primary);text-decoration:none">${flMsg('ui.ingf.pick_one', null, "pick one")}</a></span>`
      : '';

    // Render the result chip
    if (filled.length === 0 && !densityChoices) {
      chip.innerHTML = noCompound
        ? `
        <span style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.ingf.no_compound_cas', { p0: esc(cas) }, "PubChem has no compound for CAS {{p0}} — common for polymers. Enter MW manually, or capture it structurally via Backbone / Repeat-unit SMILES in Polymer Details.")}</span>
        <span onclick="this.parentElement.style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);margin-left:8px;font-weight:700;user-select:none" title="Dismiss">×</span>
      `
        : `
        <span style="color:var(--dk-muted, #64748b)">${flMsg('ui.ingf.nothing_new', null, "PubChem returned nothing new")}${skipped.length ? flMsg('ui.ingf.skipped_already', { p0: skipped.join(', ') }, "(skipped: {{p0}} — already filled)") : ''}.</span>
        <span onclick="this.parentElement.style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);margin-left:8px;font-weight:700;user-select:none" title="Dismiss">×</span>
      `;
    } else if (filled.length === 0) {
      // Nothing auto-filled, but density needs a manual pick.
      chip.innerHTML = `${densityPromptHtml}
        <span onclick="this.parentElement.style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);margin-left:10px;font-weight:700;user-select:none" title="Dismiss">×</span>`;
    } else {
      chip.innerHTML = `
        <span style="color:var(--dk-green-fg, #16a34a)">${flMsg('ui.ingf.filled_from_pubchem', null, "✓ Filled from PubChem: ")}<strong>${esc(filled.join(' · '))}</strong></span>
        ${skipped.length ? `<span style="color:var(--dk-faint, #94a3b8);margin-left:8px;font-size:11px">${flMsg('ui.ingf.already_set', { p0: esc(skipped.join(', ')) }, "({{p0}} already set)")}</span>` : ''}
        ${densityChoices > 1 ? `<span style="margin:0 6px;opacity:.4">·</span>${densityPromptHtml}` : ''}
        <a href="#" onclick="event.preventDefault();_undoBulkAutofill()" style="color:var(--primary);margin-left:10px;text-decoration:none">${flMsg('ui.ingf.undo_all', null, "Undo all")}</a>
        <span onclick="this.parentElement.style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);margin-left:8px;font-weight:700;user-select:none" title="Dismiss">×</span>
      `;
    }
  } catch (e) {
    chip.innerHTML = _pubchemUnreachable
      ? `<span style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.ingf.autofill_unreachable', null, "⚠ Couldn’t reach PubChem — auto-fill needs it. Usually an ad-/privacy-blocker extension or a network/DNS filter blocking <code>pubchem.ncbi.nlm.nih.gov</code>; try Incognito or another network.")}</span>
         <span onclick="this.parentElement.style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);margin-left:8px;font-weight:700;user-select:none" title="Dismiss">×</span>`
      : `<span style="color:var(--dk-red-fg, #ef4444)">${flMsg('ui.ingf.autofill_failed', { p0: esc(e?.message || flMsg('ui.ingf.unknown', null, "unknown")) }, "PubChem autofill failed: {{p0}}.")}.</span>
         <span onclick="this.parentElement.style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);margin-left:8px;font-weight:700;user-select:none" title="Dismiss">×</span>`;
  } finally {
    // Always release the re-entrancy lock — even on exception — so a
    // crashed fetch doesn't permanently disable autofill for the rest
    // of the modal session.
    _autofillInFlight = false;
  }
}

// Revert just the fields this autofill touched. Reads from the snapshot
// captured at the start of the run — pre-existing user values are
// preserved untouched.
function _undoBulkAutofill() {
  if (!_autofillSnapshot) return;
  const mwEl = document.getElementById('f-mw');
  const smilesEl = document.getElementById('f-smiles');
  const keyEl = document.getElementById('f-inchikey');
  if (mwEl) mwEl.value = _autofillSnapshot.mw;
  if (smilesEl) smilesEl.value = _autofillSnapshot.smiles;
  if (keyEl) keyEl.value = _autofillSnapshot.inchikey;
  const densEl = document.getElementById('f-density');
  const densUnitEl = document.getElementById('f-density-unit');
  if (densEl) densEl.value = _autofillSnapshot.density || '';
  if (densUnitEl && _autofillSnapshot.densityUnit) densUnitEl.value = _autofillSnapshot.densityUnit;
  _pendingFormSafety = _autofillSnapshot.safety;
  // Hide the structure preview if we cleared SMILES
  if (!_autofillSnapshot.smiles) {
    const preview = document.getElementById('struct-preview');
    if (preview) preview.style.display = 'none';
  }
  // Also clear the class hint (if class was set by detection here)
  _revertIngClassDetection();
  const chip = document.getElementById('autofill-chip');
  if (chip) chip.style.display = 'none';
  _autofillSnapshot = null;
}

// Extract a short "form" descriptor from a PubChem Title so multi-CAS
// suggestions for the same compound get visual badges that highlight WHY
// the entries differ ("anhydrous" vs "monohydrate" vs "HCl salt"). The
// heuristics match the canonical-ish patterns PubChem uses in compound
// titles; missing matches return null and the suggestion row stays badge-
// less. Order matters: hydrate forms are checked before "hydrate" alone,
// salt counter-ion names are checked after the more specific "X salt"
// phrasing. Returns lowercase shorthand strings ready for chip rendering.
function _extractFormHint(title) {
  if (!title) return null;
  const t = String(title);
  const lower = t.toLowerCase();
  // Hydration state — order matters (specific hydrates before bare "hydrate")
  const hydrateRx = /\b(hemi|sesqui|mono|di|tri|tetra|penta|hexa|hepta|octa|nona|deca)hydrate\b/;
  const hMatch = lower.match(hydrateRx);
  if (hMatch) return hMatch[0];
  if (/\bhydrate\b/.test(lower)) return 'hydrate';
  if (/\banhydrous\b/.test(lower)) return 'anhydrous';
  // Salts — explicit "X salt" forms first, then bare counter-ion suffixes
  if (/\bhydrochloride\b/.test(lower) || /\bhcl\s*salt\b/.test(lower)) return 'HCl salt';
  if (/\bsodium salt\b/.test(lower))     return 'Na salt';
  if (/\bpotassium salt\b/.test(lower))  return 'K salt';
  if (/\bcalcium salt\b/.test(lower))    return 'Ca salt';
  if (/\bmagnesium salt\b/.test(lower))  return 'Mg salt';
  if (/\bammonium salt\b/.test(lower))   return 'NH4 salt';
  if (/\blithium salt\b/.test(lower))    return 'Li salt';
  // Counter-ion suffixes (last word). Conservative — only when the title
  // ends with the counter-ion, to avoid false positives for compounds
  // that legitimately CONTAIN one of these words inside their name.
  const tail = (lower.match(/\b(sulfate|sulphate|phosphate|nitrate|acetate|citrate|tartrate|malate|fumarate|succinate|gluconate|lactate|maleate|mesylate|tosylate|besylate|stearate|oleate|palmitate|benzoate|bromide|iodide|chloride|fluoride|carbonate|bicarbonate)\b\s*$/) || [])[1];
  if (tail) return tail === 'sulphate' ? 'sulfate' : tail;
  // Free base / acid notations
  if (/\bfree\s*base\b/.test(lower))     return 'free base';
  if (/\bfree\s*acid\b/.test(lower))     return 'free acid';
  // Stereochemistry — only the obvious prefix/parenthetical patterns.
  // Sketchy heuristic; we accept some false negatives.
  const stereoParen = t.match(/^\s*\(\s*([+\-±RS]+(?:\s*,\s*[+\-±RS]+)*)\s*\)/);
  if (stereoParen) return `(${stereoParen[1].replace(/\s+/g, '')})`;
  if (/^l-/i.test(t))  return 'L-';
  if (/^d-/i.test(t))  return 'D-';
  if (/^dl-/i.test(t)) return 'DL-';
  if (/\bracemic\b/.test(lower)) return 'racemic';
  return null;
}

// Set of hint strings that imply hydration. Used by the post-enrichment
// pass to retroactively label unlabeled rows as "anhydrous" when at
// least one sibling is a hydrate (PubChem doesn't label the default
// form, so a half-labeled dropdown is more confusing than no badges).
const _HYDRATE_HINTS = new Set([
  'hydrate', 'hemihydrate', 'sesquihydrate', 'monohydrate', 'dihydrate',
  'trihydrate', 'tetrahydrate', 'pentahydrate', 'hexahydrate',
  'heptahydrate', 'octahydrate', 'nonahydrate', 'decahydrate',
]);
// Hints that indicate this row is a salt form — so bare-titled siblings
// are implicitly the free base / free acid. Counter-ion suffixes go
// here too: a "sulfate" sibling implies the bare row is its free acid.
const _SALT_HINTS = new Set([
  'HCl salt', 'Na salt', 'K salt', 'Ca salt', 'Mg salt', 'NH4 salt', 'Li salt',
  'sulfate', 'phosphate', 'nitrate', 'acetate', 'citrate', 'tartrate',
  'malate', 'fumarate', 'succinate', 'gluconate', 'lactate', 'maleate',
  'mesylate', 'tosylate', 'besylate', 'stearate', 'oleate', 'palmitate',
  'benzoate', 'bromide', 'iodide', 'chloride', 'fluoride',
  'carbonate', 'bicarbonate',
]);

// For each candidate CAS, fetch PubChem Title + MolecularFormula +
// MolecularWeight and overwrite the row's .cas-detail line. Different
// CAS numbers under one chemical name almost always reflect a real
// chemical difference — hydrate, salt form, stereo — and the Title
// field is what surfaces it ("Sodium chloride" vs "Sodium chloride
// dihydrate"). _extractFormHint pulls the differentiator into a visible
// badge next to the CAS so the user doesn't have to parse the title
// themselves to choose.
//
// After all rows enrich, a second pass cross-references siblings:
// PubChem rarely labels the DEFAULT form (e.g. "Caffeine" not "Caffeine
// anhydrous"), so when one row carries a hydrate badge the unlabeled
// siblings get an implicit "anhydrous" badge. Same idea for salts → the
// bare-named row gets "free base" when a sibling is the salt. Without
// this the dropdown reads as half-annotated and users wonder why one
// row got a badge and the other didn't.
//
// Runs all lookups in parallel; on failure the detail line clears
// silently so the dropdown still works.
async function _enrichCasSuggestions(rows) {
  await Promise.allSettled(rows.map(async ({cas, rowId}) => {
    const row = document.getElementById(rowId);
    if (!row) return;
    const detail = row.querySelector('.cas-detail');
    if (!detail) return;
    try {
      const url = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(cas)}/property/Title,MolecularFormula,MolecularWeight/JSON`;
      const noCompoundHint = '<span style="color:var(--dk-amber-fg, #b45309)">' + flMsg('ui.ingf.no_pubchem_compound', null, "no PubChem compound — common for polymers") + '</span>';
      const res = await _pubchemFetch(url);
      if (_pubchemIsBusyRes(res)) { detail.innerHTML = '<span style="color:var(--dk-faint, #94a3b8)">' + flMsg('ui.ingf.pubchem_busy_short', null, "PubChem busy — couldn’t check this number") + '</span>'; return; }
      if (!res.ok) { detail.innerHTML = noCompoundHint; return; }
      const data = await res.json();
      const p = data?.PropertyTable?.Properties?.[0];
      if (!p) { detail.innerHTML = noCompoundHint; return; }
      const bits = [
        p.Title,
        p.MolecularFormula,
        p.MolecularWeight ? flMsg('ui.ingf.badge_mw', {"p0": parseFloat(p.MolecularWeight).toFixed(2)}, "MW {{p0}}") : ''
      ].filter(Boolean);
      // Cache the Title + MW on the row so _pickCasSuggestion can run
      // class auto-detection AND the cross-reference pass below can
      // compare MWs across siblings without re-fetching.
      if (p.Title) row.dataset.title = p.Title;
      if (p.MolecularWeight) row.dataset.mw = String(parseFloat(p.MolecularWeight));
      if (p.MolecularFormula) row.dataset.mf = p.MolecularFormula;
      detail.textContent = bits.join('  ·  ');
      // Form-hint badge in the CAS line — only shown when extraction
      // returns something. Inserted into a pre-existing placeholder
      // span so we don't need to rewrite the row's HTML.
      const formSlot = row.querySelector('.cas-form-badge');
      const formHint = _extractFormHint(p.Title);
      if (formSlot && formHint) {
        formSlot.textContent = formHint;
        formSlot.style.display = '';
        row.dataset.formHint = formHint;
      }
    } catch (e) {
      detail.textContent = '';
    }
  }));
  // Cross-reference pass — label unlabeled rows as "anhydrous" or
  // "free base" when sibling rows carry hydrate / salt badges. The
  // implicit label uses a lighter style (gray instead of blue) to
  // signal it's inferred rather than read from the PubChem title.
  _crossReferenceFormHints(rows);
}

function _crossReferenceFormHints(rows) {
  const labeled = rows
    .map(({rowId}) => document.getElementById(rowId))
    .filter(Boolean);
  if (labeled.length < 2) return;  // single suggestion <span class="fl-ar fl-ar-e"></span> no comparison possible

  const hints = labeled.map(r => r.dataset.formHint || null);
  const hasHydrateSibling = hints.some(h => h && _HYDRATE_HINTS.has(h));
  const hasSaltSibling    = hints.some(h => h && _SALT_HINTS.has(h));

  // Layer 1: hydrate / salt → infer "anhydrous" / "free base" on
  // unlabeled siblings. Direct semantic inference from sibling form.
  if (hasHydrateSibling || hasSaltSibling) {
    labeled.forEach((row, idx) => {
      if (hints[idx]) return;
      const slot = row.querySelector('.cas-form-badge');
      if (!slot) return;
      let inferred = null;
      if (hasHydrateSibling) inferred = 'anhydrous';
      else if (hasSaltSibling) inferred = 'free base';
      if (!inferred) return;
      _applyInferredBadge(slot, inferred, flMsg('ui.ingf.inferred_default', null, "Inferred — a sibling row is a hydrate/salt, so this is the default form."));
      hints[idx] = inferred;  // mark labeled so the MW pass below skips it
    });
  }

  // Layer 2: when sibling MWs differ meaningfully but no semantic hint
  // was extractable from any title (PubChem sometimes titles all forms
  // identically), badge each unlabeled row with its MW so the user has
  // SOMETHING to differentiate. Threshold of 1% catches isotope-level
  // differences without flagging rounding-noise duplicates.
  const stillUnlabeled = labeled.map((r, i) => hints[i] ? null : r).filter(Boolean);
  let mwDeltaApplied = false;
  if (stillUnlabeled.length >= 2) {
    const mws = stillUnlabeled.map(r => parseFloat(r.dataset.mw)).filter(Number.isFinite);
    if (mws.length >= 2) {
      const minMW = Math.min(...mws);
      const maxMW = Math.max(...mws);
      const spread = minMW > 0 ? (maxMW - minMW) / minMW : 0;
      if (spread >= 0.01) {  // >= 1% MW difference between any pair
        stillUnlabeled.forEach(row => {
          const mw = parseFloat(row.dataset.mw);
          if (!Number.isFinite(mw)) return;
          const slot = row.querySelector('.cas-form-badge');
          if (!slot) return;
          _applyInferredBadge(
            slot,
            flMsg('ui.ingf.badge_mw', {"p0": mw.toFixed(1)}, "MW {{p0}}"),
            flMsg('ui.ingf.inferred_mw', null, "Inferred from MW — siblings differ by molecular weight even though their PubChem titles look the same, so these are chemically distinct forms.")
          );
        });
        mwDeltaApplied = true;
      }
    }
  }

  // Layer 3: when 2+ unlabeled rows STILL share the same MF+MW
  // signature, they're chemically identical — alternate CAS
  // registrations of the same molecule, not different forms. Group
  // them, keep the first as the canonical pick, and badge the rest
  // "alt CAS" so the user knows clicking any of them gives the same
  // data. Without this the user sees three "Aspirin · C9H8O4 ·
  // MW 180.16" rows and reasonably wonders which is real.
  if (!mwDeltaApplied) {
    const sigGroups = new Map();
    stillUnlabeled.forEach(row => {
      const sig = `${row.dataset.mf || ''}::${row.dataset.mw || ''}::${(row.dataset.title || '').toLowerCase().trim()}`;
      if (!sig.trim() || sig === '::::') return;
      if (!sigGroups.has(sig)) sigGroups.set(sig, []);
      sigGroups.get(sig).push(row);
    });
    for (const group of sigGroups.values()) {
      if (group.length < 2) continue;
      // First row is the canonical — leave it badge-less. Subsequent
      // duplicates get an "alt CAS" tag.
      for (let i = 1; i < group.length; i++) {
        const row = group[i];
        const slot = row.querySelector('.cas-form-badge');
        if (!slot) continue;
        const canonical = group[0].querySelector('span:first-child')?.textContent || '';
        _applyInferredBadge(
          slot,
          flMsg('ui.ingf.alt_cas', null, "alt CAS"),
          canonical
            ? flMsg('ui.ingf.same_compound', { p0: canonical }, "Same compound as {{p0}} — alternate CAS registration (historical or regional). Picking either gives the same molecule, formula, and MW.")
            : flMsg('ui.ingf.same_compound_first', null, "Same compound as the first row — alternate CAS registration. Picking any of these gives the same molecule.")
        );
      }
    }
  }
}

// Shared styling for inferred badges (cross-referenced from siblings
// or from MW deltas). Gray + dotted-underlined to distinguish from
// the blue "PubChem said this directly" badges.
function _applyInferredBadge(slot, text, tooltip) {
  slot.textContent = text;
  slot.style.background = 'var(--dk-subtle, #f8fafc)';
  slot.style.borderColor = 'var(--dk-line-soft, #e2e8f0)';
  slot.style.color = 'var(--dk-muted, #64748b)';
  slot.style.borderStyle = 'dashed';
  slot.title = tooltip || '';
  slot.style.display = '';
}

function _pubchemIdentifier() {
  const cas = (document.getElementById('f-cas')?.value || '').trim();
  // Prefer chemical name (the canonical identifier) over the local display
  // name; fall back to display name if chemical name is empty.
  return cas || _currentIngChemName();
}

// Reads the modal's chemical name input, falling back to the ingredient
// name if blank. Used by every PubChem lookup so they query the canonical
// name rather than a local label like "Sodium Chloride (USP-Sigma)".
function _currentIngChemName() {
  const chem = (document.getElementById('f-chemname')?.value || '').trim();
  if (chem) return chem;
  return (document.getElementById('f-name')?.value || '').trim();
}

// Same fallback at the record level (for detail-view lookups that read
// directly from the ingredient object).
function _chemNameFor(ing) {
  return (ing?.chemicalName || ing?.name || '').trim();
}

// Name auto-sync: when the user types in Ingredient Name, also update
// Chemical Name *unless* they've already edited it manually (tracked via
// the `data-touched` attribute on the chemname input). Once touched, the
// chemical name stops following the display name.
function onIngNameInput(inp) {
  const prev = inp.dataset.prev || '';
  const next = inp.value;
  const chem = document.getElementById('f-chemname');
  if (chem && !chem.dataset.touched && (chem.value === prev || !chem.value)) {
    chem.value = next;
  }
  inp.dataset.prev = next;
  _scheduleTypedNameClassDetect();
  // A new ingredient: the matching example ingredients under the name (js/views/ingredients-examples.js, 33k).
  if (typeof ingExNameSuggest === 'function') ingExNameSuggest(inp);
}

// PubChem deprecated IsomericSMILES in 2024 — the new name is SMILES (which
// preserves stereochemistry). Try the new name first, fall back to legacy.
// Returns { smiles, cid, mf } or null if both attempts fail.
async function _pubchemFetchStructure(query) {
  async function tryProp(propName) {
    const url = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(query)}/property/${propName},MolecularFormula/JSON`;
    const res = await _pubchemFetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    return data?.PropertyTable?.Properties?.[0] || null;
  }
  let prop = await tryProp('SMILES');
  let smiles = prop?.SMILES;
  if (!smiles) {
    const legacy = await tryProp('IsomericSMILES');
    if (legacy?.IsomericSMILES) { prop = legacy; smiles = legacy.IsomericSMILES; }
  }
  if (!prop) return null;
  return { smiles, cid: prop.CID, mf: prop.MolecularFormula || '' };
}

function _suggMsg(boxId, text, isError) {
  return `<div style="padding:10px 14px;display:flex;justify-content:space-between;align-items:center;gap:8px">
    <span style="font-size:13px;color:${isError ? 'var(--dk-red-fg, #ef4444)' : 'var(--dk-muted, #64748b)'}">${text}</span>
    <span onclick="document.getElementById('${boxId}').style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);font-size:16px;font-weight:700;padding:0 2px;line-height:1;flex-shrink:0;user-select:none" title="${flMsg('ui.test.dismiss', null, "Dismiss")}">×</span>
  </div>`;
}

function _pubchemExtractValues(sections, targetHeading) {
  for (const s of sections || []) {
    if (s.TOCHeading === targetHeading) {
      return (s.Information || []).flatMap(info =>
        (info.Value?.StringWithMarkup || []).map(x => x.String).filter(Boolean)
      );
    }
    const found = _pubchemExtractValues(s.Section || [], targetHeading);
    if (found.length) return found;
  }
  return [];
}

async function lookupCatalogNumber() {
  const btn = document.querySelector('[onclick="lookupCatalogNumber()"]');
  const box = document.getElementById('catalog-suggestions');
  if (box.style.display !== 'none') { box.style.display = 'none'; return; }
  const id = _pubchemIdentifier();
  if (!id) { toast(flMsg('ui.ingf.enter_cas_or_name', null, "Enter a CAS number or Ingredient Name first.")); return; }
  btn.textContent = '⏳︎'; btn.disabled = true;
  box.innerHTML = '';
  try {
    const url = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/substance/name/${encodeURIComponent(id)}/JSON?limit=60`;
    const res = await _pubchemFetch(url);
    if (!res.ok) throw new Error(flMsg('ui.ingf.not_found_err', null, "Not found"));
    const data = await res.json();
    const substances = data?.PC_Substances || [];
    // Build deduplicated list of {supplier, catalog, description}. The
    // description line comes from the substance's synonyms or comment
    // fields — that's where suppliers stash purity / grade / package
    // info ("≥99%, anhydrous", "BioUltra, for molecular biology",
    // etc.) and is exactly what distinguishes two SKUs from the same
    // vendor. PubChem returns plenty of noise we have to filter:
    //   - KEGG comments contain raw <a href=…> markup
    //   - TCI comments often start with "Select a region…"
    //   - Some substances echo the catalog or chemical name as the
    //     synonym — adds no information, just visual clutter
    //   - Numeric-only suppliers are PubChem source IDs, not vendor
    //     names; we drop those entries entirely so the user only sees
    //     real suppliers
    const casRx = /^\d{2,7}-\d{2}-\d{1}$/;
    // We compare each candidate description against BOTH the search
    // term (which is CAS when the user already typed one) AND the
    // chemical name — without the latter, every "Sodium chloride"
    // synonym would leak through when the user searched by CAS.
    const echoTerms = [
      (id || '').toLowerCase(),
      (_currentIngChemName() || '').toLowerCase()
    ].filter(Boolean);
    const cleanDesc = (raw, catalog) => {
      if (typeof raw !== 'string') return '';
      let s = raw.trim();
      if (!s || s.length >= 100) return '';
      if (/<[a-z][\s\S]*?>/i.test(s)) return '';        // raw HTML markup
      if (/&lt;|href\s*=/i.test(s)) return '';          // pre-escaped HTML (PubChem TCI quirk)
      if (/https?:\/\//i.test(s)) return '';            // bare URLs (NCGC etc.)
      if (/click (here|on)/i.test(s)) return '';        // CTD-style "Click on these links" boilerplate
      if (/^select a region/i.test(s)) return '';       // TCI stub
      if (/^same as[\s:]/i.test(s)) return '';          // KEGG cross-ref
      const lc = s.toLowerCase();
      if (echoTerms.includes(lc)) return '';            // echoes the chemical name or CAS
      if (catalog && lc === catalog.toLowerCase()) return '';  // echoes the SKU
      return s;
    };
    const seen = new Set();
    const entries = substances.map(s => {
      const synonyms = s?.synonyms || [];
      const comments = s?.comment || [];
      const supplier = s?.source?.db?.name || '';
      const catalog = s?.source?.db?.source_id?.str || '';
      const fromComment = comments.map(c => cleanDesc(c, catalog)).find(Boolean);
      // Apply the same cleaner to synonyms — they leak HTML and name
      // echoes too — and additionally reject registry numbers.
      const fromSyn = synonyms
        .filter(syn => typeof syn === 'string')
        .filter(syn => !casRx.test(syn) && !/^MFCD\d+$/i.test(syn) && !/^EC[\s-]?\d/.test(syn))
        .map(syn => cleanDesc(syn, catalog))
        .find(Boolean);
      return { supplier, catalog, description: fromComment || fromSyn || '' };
    }).filter(e => e.catalog && e.catalog.length < 30 && !/^\d{5,}$/.test(e.catalog))
      .filter(e => e.supplier && !/^\d+$/.test(e.supplier))  // drop PubChem source-ID-only suppliers
      .filter(e => { const k = e.supplier + ':' + e.catalog; if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, 12);

    if (!entries.length) throw new Error(flMsg('ui.ingf.no_catalogs', null, "No catalogs"));
    box.innerHTML = entries.map(e => `
      <div onclick="(function(){
        document.getElementById('f-catalog').value='${escJsAttr(e.catalog)}';
        ${!document.getElementById('f-supplier')?.value ? `document.getElementById('f-supplier').value='${escJsAttr(e.supplier)}';` : ''}
        document.getElementById('catalog-suggestions').style.display='none';
      })()"
           style="padding:8px 14px;cursor:pointer;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)"
           onmouseover="this.style.background='var(--dk-raised, #f1f5f9)'" onmouseout="this.style.background=''">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
          <span style="font-family:monospace;font-weight:600;font-size:13px">${esc(e.catalog)}</span>
          <span style="font-size:11px;color:var(--dk-muted, #64748b)" translate="no">${esc(e.supplier)}</span>
        </div>
        ${e.description ? `<div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(e.description)}">${esc(e.description)}</div>` : ''}
      </div>`).join('');
  } catch(e) {
    box.innerHTML = _suggMsg('catalog-suggestions', _pubchemNotFoundMsg(flMsg('ui.ingf.no_catalog_pubchem', null, "No catalog numbers found on PubChem.")));
  } finally {
    btn.innerHTML = '<img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt="">'; btn.disabled = false;
    box.style.display = 'block';
    setTimeout(() => document.addEventListener('click', function closeCat(e) {
      if (!box.contains(e.target)) { box.style.display = 'none'; document.removeEventListener('click', closeCat); }
    }), 50);
  }
}

async function lookupMolecularWeight() {
  const id = _pubchemIdentifier();
  if (!id) { toast(flMsg('ui.ingf.enter_cas_or_name', null, "Enter a CAS number or Ingredient Name first.")); return; }
  const btn = document.getElementById('mw-lookup-btn');
  const msg = document.getElementById('mw-msg');
  btn.textContent = '⏳︎'; btn.disabled = true;
  if (msg) { msg.style.display = 'none'; msg.textContent = ''; }
  try {
    const url = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(id)}/property/Title,MolecularWeight,MolecularFormula/JSON`;
    const res = await _pubchemFetch(url);
    if (!res.ok) throw new Error(flMsg('ui.ingf.not_found_err', null, "Not found"));
    const data = await res.json();
    const props = data?.PropertyTable?.Properties?.[0];
    if (props?.MolecularWeight) {
      document.getElementById('f-mw').value = parseFloat(props.MolecularWeight).toFixed(2);
      if (msg) { msg.innerHTML = `<span style="color:var(--dk-green-fg, #16a34a)">${flMsg('ui.ingf.from_pubchem', null, "✓ From PubChem")}${props.MolecularFormula ? '  ·  ' + props.MolecularFormula : ''}</span><span onclick="this.parentElement.style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);font-size:16px;font-weight:700;margin-left:8px;user-select:none" title="Dismiss">×</span>`; msg.style.display = 'block'; }
      // Free side-effect of the Title field: feed it into class
      // auto-detection so the user doesn't have to pick Class manually
      // for clear surfactant/polymer/pigment names.
      if (props.Title) {
        const detected = _detectClassFromText(props.Title);
        if (detected) _suggestIngClass(detected, 'PubChem');
        else _confirmSmallMoleculeClass('PubChem');
      }
    } else { throw new Error(flMsg('ui.ingf.no_mw', null, "No MW")); }
  } catch(e) {
    if (msg) { msg.innerHTML = `<span style="color:var(--dk-red-fg, #ef4444)">${esc(_pubchemNotFoundMsg(flMsg('ui.ingf.not_found_pubchem', null, "Not found on PubChem.")))}</span><span onclick="this.parentElement.style.display='none'" style="cursor:pointer;color:var(--dk-text-3, #475569);font-size:16px;font-weight:700;margin-left:8px;user-select:none" title="Dismiss">×</span>`; msg.style.display = 'block'; }
  } finally {
    btn.innerHTML = '<img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt="">'; btn.disabled = false;
  }
}

// Fetch + parse PubChem's experimental density values for a CAS/name into a
// deduped list of {value, unit, label}. Shared by the density "Look up" button
// and the CAS-pick autofill — which PROMPTS rather than auto-committing, because
// PubChem returns several disagreeing, temperature-/form-/polymorph-dependent
// values (e.g. TiO2 brookite 4.17 vs rutile 4.23 vs a 3.9–4.3 range). Returns []
// on any miss so callers can branch on .length (0 = none, 1 = safe, >1 = pick).
const _DENSITY_UNIT_PATTERNS = [
  { rx: /mg\s*\/\s*(mL|ml)/i,              unit: 'mg/mL',  min: 100,  max: 25000 },
  { rx: /g\s*\/\s*(cm[³3]|cc)/i,           unit: 'g/cm³',  min: 0.1,  max: 25    },
  { rx: /g\s*\/\s*(mL|ml)/i,               unit: 'g/mL',   min: 0.1,  max: 25    },
  { rx: /g\s*\/\s*L\b/i,                   unit: 'g/L',    min: 100,  max: 25000 },
  { rx: /g\s*\/\s*dL\b/i,                  unit: 'g/dL',   min: 10,   max: 2500  },
  { rx: /kg\s*\/\s*m[³3]/i,                unit: 'kg/m³',  min: 100,  max: 25000 },
  { rx: /kg\s*\/\s*L\b/i,                  unit: 'kg/L',   min: 0.1,  max: 25    },
  { rx: /t\s*\/\s*m[³3]/i,                 unit: 't/m³',   min: 0.1,  max: 25    },
  { rx: /lb\s*\/\s*(ft[³3]|ft3)\b/i,       unit: 'lb/ft³', min: 6,    max: 1600  },
  { rx: /lb\s*\/\s*gal\b/i,                unit: 'lb/gal', min: 0.8,  max: 210   },
  { rx: /oz\s*\/\s*(in[³3]|in3)\b/i,       unit: 'oz/in³', min: 1,    max: 440   },
];
function _parseDensityString(s) {
  s = s.replace(/water\s*=\s*1/i, '');  // "Relative density (water = 1): 0.79" — strip the reference so we don't grab its "1"
  const numM = s.match(/([\d]+(?:\.\d+)?)/);
  if (!numM) return null;
  const val = parseFloat(numM[1]);
  for (const { rx, unit, min, max } of _DENSITY_UNIT_PATTERNS) {
    if (rx.test(s)) {
      if (val < min || val > max) return null;
      return { value: val.toFixed(4), unit };
    }
  }
  if (val >= 0.1 && val <= 25) return { value: val.toFixed(4), unit: 'g/mL' };  // no unit → assume g/mL range
  return null;
}
async function _pubchemDensityOptions(id) {
  if (!id) return [];
  try {
    const cidRes = await _pubchemFetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(id)}/cids/JSON`);
    if (!cidRes.ok) return [];
    const cid = (await cidRes.json())?.IdentifierList?.CID?.[0];
    if (!cid) return [];
    const dRes = await _pubchemFetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug_view/data/compound/${cid}/JSON?heading=Density`);
    if (!dRes.ok) return [];
    const dData = await dRes.json();
    const rawValues = _pubchemExtractValues(dData?.Record?.Section || [], 'Density');
    const seen = new Set();
    return rawValues.map(s => {
      const parsed = _parseDensityString(s);
      if (!parsed) return null;
      const key = parsed.value + parsed.unit;
      if (seen.has(key)) return null;
      seen.add(key);
      return { label: s.trim(), value: parsed.value, unit: parsed.unit };
    }).filter(Boolean).slice(0, 8);
  } catch (_) { return []; }
}

async function lookupDensity() {
  const btn = document.querySelector('[onclick="lookupDensity()"]');
  const box = document.getElementById('density-suggestions');
  if (box.style.display !== 'none') { box.style.display = 'none'; return; }
  const id = _pubchemIdentifier();
  if (!id) { toast(flMsg('ui.ingf.enter_cas_or_name', null, "Enter a CAS number or Ingredient Name first.")); return; }
  btn.textContent = '⏳︎'; btn.disabled = true;
  box.innerHTML = '';
  try {
    const densities = await _pubchemDensityOptions(id);
    if (!densities.length) throw new Error(flMsg('ui.ingf.no_values', null, "No values"));
    box.innerHTML = densities.map(d => `
      <div onclick="document.getElementById('f-density').value='${escJsAttr(d.value)}';document.getElementById('f-density-unit').value='${escJsAttr(d.unit)}';document.getElementById('density-suggestions').style.display='none'"
           style="padding:8px 14px;cursor:pointer;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)"
           onmouseover="this.style.background='var(--dk-raised, #f1f5f9)'" onmouseout="this.style.background=''">
        <span style="font-family:monospace;font-weight:600;font-size:13px">${d.value}</span>
        <span translate="no" style="font-size:11px;background:var(--dk-raised, #f1f5f9);border:1px solid var(--border);border-radius:6px;padding:1px 5px;margin-left:6px;font-family:monospace">${esc(d.unit)}</span>
        <span style="font-size:11px;color:var(--dk-muted, #64748b);margin-left:8px">${esc(d.label)}</span>
      </div>`).join('');
  } catch(e) {
    box.innerHTML = _suggMsg('density-suggestions', _pubchemNotFoundMsg(flMsg('ui.ingf.no_density_pubchem', null, "No density data found on PubChem.")));
  } finally {
    btn.innerHTML = '<img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt="">'; btn.disabled = false;
    box.style.display = 'block';
    setTimeout(() => document.addEventListener('click', function closeDens(e) {
      if (!box.contains(e.target)) { box.style.display = 'none'; document.removeEventListener('click', closeDens); }
    }), 50);
  }
}

// ---- Supplier field: library-first suggestions ------------------------------
// Typing (or focusing) the Supplier field suggests records from the workspace's
// Suppliers library, most-used first, with kind, usage and source status. Look up
// adds vendors that list the ingredient on PubChem, in their own labelled group,
// tagged "new" because saving the form creates a library record for whatever
// name is in the field (supplierEntityFor, see the save path above).
let _ingSupCache = null, _ingSupCacheAt = 0;
function _ingSupRows(fresh) {
  if (fresh || !_ingSupCache || Date.now() - _ingSupCacheAt > 5000) {
    _ingSupCache = (typeof supplierUsageMap === 'function') ? supplierUsageMap() : [];
    _ingSupCacheAt = Date.now();
  }
  return _ingSupCache;
}
function _ingSupHeader(label) {
  return `<div style="padding:6px 14px 4px;font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--dk-muted, #64748b);background:var(--dk-subtle, #f8fafc);border-bottom:1px solid #eef1f6">${esc(label)}</div>`;
}
function _ingSupNote(text) {
  return `<div style="padding:8px 14px;font-size:12px;color:var(--dk-muted, #64748b);border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">${text}</div>`;
}
const _ING_SUP_NEW_TAG = '<span title="${' + flMsg('ui.ingf.new_supplier_title', null, "Not in your Suppliers library yet: saving adds it") + '}" style="margin-left:6px;font-size:10px;font-weight:600;color:var(--dk-blue-fg, #1d4ed8);background:var(--dk-blue-bg, #eff6ff);border:1px solid var(--dk-blue-line, #bfdbfe);border-radius:9999px;padding:0 6px">' + flMsg('ui.test.word_new', null, "new") + '</span>';
function _ingSupRowHtml(name, meta, tag) {
  return `<div data-name="${esc(name)}" onmousedown="event.preventDefault()" onclick="_ingPickSupplier(this.dataset.name)"
      style="padding:7px 14px;font-size:13px;cursor:pointer;border-bottom:1px solid var(--dk-line-soft, #f1f5f9);display:flex;justify-content:space-between;align-items:baseline;gap:10px"
      onmousemove="_ingSupHover(event, this)">
    <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(name)}${tag || ''}</span>
    <span style="flex:0 0 auto;font-size:11px;color:var(--dk-muted, #64748b)">${meta || ''}</span></div>`;
}
function _ingSupLibRowHtml(r) {
  const bits = [];
  if (r.kind === 'manufacturer') bits.push(flMsg('ui.col.manufacturer', null, "Manufacturer"));
  else if (r.kind === 'both') bits.push(flMsg('ui.sup.kind_both', null, "Supplier + manufacturer"));
  if (r.ingredients) bits.push(r.ingredients === 1 ? flMsg('ui.ingf.sup_ingredients', { p0: r.ingredients }, "{{p0}} ingredient") : flMsg('ui.ingf.sup_ingredients_many', { p0: r.ingredients }, "{{p0}} ingredients"));
  if (r.trial) bits.push(`<span style="color:var(--dk-amber-fg, #b45309)">${flMsg('ui.ingf.sup_trial', { p0: r.trial }, "{{p0}} trial")}</span>`);
  if (r.disqualified) bits.push(`<span style="color:var(--dk-red-fg, #b91c1c)">${flMsg('ui.ingf.sup_disqualified', { p0: r.disqualified }, "{{p0}} disqualified")}</span>`);
  if (r.legacy) bits.push('<span title="${' + flMsg('ui.ingf.legacy_supplier_title', null, "Named on an ingredient but not in the Suppliers library yet") + '}">' + flMsg('ui.ingf.not_in_library', null, "not in library") + '</span>');
  return _ingSupRowHtml(r.name, bits.join(' · '));
}
function _ingSupHide() {
  const box = document.getElementById('supplier-suggestions');
  if (box) box.style.display = 'none';
  const inp = document.getElementById('f-supplier');
  if (inp) { inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); }
}
function _ingSupShow(box, mode) {
  box.dataset.mode = mode;
  box.style.display = 'block';
  box.setAttribute('role', 'listbox');
  box.querySelectorAll('[data-name]').forEach((r, i) => { r.id = 'sup-opt-' + i; r.setAttribute('role', 'option'); r.setAttribute('aria-selected', 'false'); });
  const inp = document.getElementById('f-supplier');
  if (inp) { inp.setAttribute('aria-expanded', 'true'); inp.removeAttribute('aria-activedescendant'); }
  if (box._closer) return;
  box._closer = (e) => {
    const inp = document.getElementById('f-supplier');
    const btn = document.querySelector('[onclick="searchSupplierFromPubchem()"]');
    if (box.contains(e.target) || e.target === inp || (btn && btn.contains(e.target))) return;
    box.style.display = 'none';
    document.removeEventListener('mousedown', box._closer);
    box._closer = null;
  };
  setTimeout(() => { if (box._closer) document.addEventListener('mousedown', box._closer); }, 0);
}
// Keyboard: ↓/↑ move the highlight (↓ reopens a closed list), Enter picks the
// highlighted row, Esc closes, Tab closes and moves on. Hover moves the same
// highlight, so mouse and keys never disagree about which row Enter takes.
// Only a real pointer move counts (31f): a list the arrow keys scroll under a
// still mouse used to snap the highlight back to the row beneath it. Hover
// never scrolls the list; the arrow keys do.
let _ingSupXY = '';
function _ingSupHover(e, row) {
  const xy = e.clientX + ',' + e.clientY;
  if (xy === _ingSupXY) return;
  _ingSupXY = xy;
  if (row.getAttribute('aria-selected') !== 'true') _ingSupSetActive(row, true);
}
function _ingSupSetActive(row, noScroll) {
  const box = document.getElementById('supplier-suggestions');
  if (!box || !row) return;
  box.querySelectorAll('[data-name][aria-selected="true"]').forEach(r => { r.setAttribute('aria-selected', 'false'); r.style.background = ''; });
  row.setAttribute('aria-selected', 'true');
  row.style.background = 'var(--dk-blue-bg, #e8effd)';   // dark in dark mode
  const inp = document.getElementById('f-supplier');
  if (inp && row.id) inp.setAttribute('aria-activedescendant', row.id);
  if (noScroll) return;
  // Keep it in view by scrolling the list itself; scrollIntoView can drag the
  // page or a clipped card along with it.
  const first = box.querySelector('[data-name]');
  if (row === first) { box.scrollTop = 0; return; }
  const top = row.offsetTop, bottom = top + row.offsetHeight;
  if (top < box.scrollTop) box.scrollTop = top;
  else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
}
function _ingSupKey(e) {
  const box = document.getElementById('supplier-suggestions');
  if (!box) return;
  const open = box.style.display !== 'none';
  if (e.key === 'Escape') {
    if (open) { e.preventDefault(); e.stopPropagation(); _ingSupHide(); }
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!open) { if (e.key === 'ArrowDown') _ingSupplierType(); return; }
    const rows = [...box.querySelectorAll('[data-name]')];
    if (!rows.length) return;
    const cur = rows.findIndex(r => r.getAttribute('aria-selected') === 'true');
    const next = e.key === 'ArrowDown' ? (cur < 0 ? 0 : Math.min(rows.length - 1, cur + 1)) : Math.max(0, cur - 1);
    _ingSupSetActive(rows[next]);
    return;
  }
  if (e.key === 'Enter' && open) {
    const act = box.querySelector('[data-name][aria-selected="true"]');
    if (act) { e.preventDefault(); e.stopPropagation(); _ingPickSupplier(act.dataset.name); }
    return;
  }
  if (e.key === 'Tab' && open) _ingSupHide();
}
function _ingPickSupplier(name) {
  const inp = document.getElementById('f-supplier');
  if (inp) { inp.value = name; inp.dispatchEvent(new Event('change', { bubbles: true })); }
  _ingSupHide();
}
function _ingSupplierType(fromFocus) {
  const inp = document.getElementById('f-supplier');
  const box = document.getElementById('supplier-suggestions');
  if (!inp || !box || inp.disabled || typeof supplierSuggestions !== 'function') return;
  // Look up hands focus back to the field so the arrow keys work on its results;
  // that focus must not swap them for the typeahead list.
  if (fromFocus && box.style.display !== 'none' && box.dataset.mode === 'lookup') return;
  const q = inp.value.trim();
  const rows = _ingSupRows();
  const lib = supplierSuggestions(q, rows, 8);
  const exact = !!q && typeof _supNorm === 'function' && rows.some(r => _supNorm(r.name) === _supNorm(q));
  let html = '';
  if (lib.length) html += _ingSupHeader(flMsg('ui.ingf.your_suppliers', null, "Your suppliers")) + lib.map(_ingSupLibRowHtml).join('');
  // Near misses the substring match can't see ("Brentag", "Sigma Aldrich"),
  // listed above the "new" note so a typo doesn't become a second record (33d).
  if (q && !exact && typeof supplierNearMatches === 'function') {
    const shown = new Set(lib.map(r => _supNorm(r.name)));
    const near = supplierNearMatches(q, { limit: 3 }).filter(s => !shown.has(_supNorm(s.name)));
    if (near.length) html = _ingSupHeader(flMsg('ui.ingf.did_you_mean', null, "Did you mean")) + near.map(s => _ingSupLibRowHtml(rows.find(r => r.id === s.id) || { name: s.name, kind: s.kind })).join('') + html;
  }
  if (q && !exact) html += _ingSupNote(`<strong style="color:var(--dk-text, #0f172a)">${esc(q)}</strong>${_ING_SUP_NEW_TAG}${flMsg('ui.ingf.sup_new_note_suf', null, "<br>Saving adds it to your Suppliers library. Look up finds vendors on PubChem.")}`);
  if (!html) { _ingSupHide(); return; }
  box.innerHTML = html;
  _ingSupShow(box, 'type');
}

async function searchSupplierFromPubchem() {
  const btn = document.querySelector('[onclick="searchSupplierFromPubchem()"]');
  const box = document.getElementById('supplier-suggestions');
  if (!box) return;
  if (box.style.display !== 'none' && box.dataset.mode === 'lookup') { _ingSupHide(); return; }
  const rows = _ingSupRows(true);
  // Library group, kept short so the PubChem group stays in view: your suppliers
  // that PubChem lists for this compound first, then your most-used ones.
  const libHtml = (vendorKeys) => {
    const all = (typeof supplierSuggestions === 'function') ? supplierSuggestions('', rows, 0) : [];
    if (!all.length) return '';
    const listed = all.filter(r => vendorKeys.has(_supNorm(r.name)));
    const rest = all.filter(r => !vendorKeys.has(_supNorm(r.name))).slice(0, Math.max(0, 6 - listed.length));
    const onPc = '<span title="${' + flMsg('ui.ingf.on_pubchem_title', null, "PubChem lists this vendor for the compound") + '}" style="margin-left:6px;font-size:10px;font-weight:600;color:var(--dk-green-fg, #166534);background:var(--dk-green-bg, #f0fdf4);border:1px solid var(--dk-green-line, #bbf7d0);border-radius:9999px;padding:0 6px">' + flMsg('ui.ingf.on_pubchem', null, "on PubChem") + '</span>';
    const more = all.length - listed.length - rest.length;
    return _ingSupHeader(flMsg('ui.ingf.your_suppliers', null, "Your suppliers"))
      + listed.map(r => _ingSupLibRowHtml(r).replace(`${esc(r.name)}</span>`, `${esc(r.name)}${onPc}</span>`)).join('')
      + rest.map(_ingSupLibRowHtml).join('')
      + (more > 0 ? _ingSupNote(flMsg('ui.ingf.more_in_library', { p0: more }, "+{{p0}} more in your library: type in the Supplier field to filter.")) : '');
  };
  const id = _pubchemIdentifier();
  if (!id) {
    box.innerHTML = libHtml(new Set()) + _ingSupNote(flMsg('ui.ingf.enter_cas_for_vendors', null, "Enter a CAS number or chemical name to also find vendors on PubChem."));
    _ingSupShow(box, 'lookup');
  document.getElementById('f-supplier')?.focus({ preventScroll: true });
    return;
  }
  const _done = (typeof btnBusy === 'function') ? btnBusy(btn, flMsg('ui.ingf.searching', null, "Searching…")) : function(){};
  _ingSupHide();
  let listedAll = [], note = '';
  try {
    const r1 = await _pubchemFetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(id)}/cids/JSON`);
    const cid = r1.ok ? (await r1.json())?.IdentifierList?.CID?.[0] : null;
    if (!cid) {
      note = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-form.ui.var.3be53199c8", { defaultValue: "PubChem has no compound for <strong>{{p0}}</strong>, so no vendor listing.", p0: esc(id) }) : (`PubChem has no compound for <strong>${esc(id)}</strong>, so no vendor listing.`));
    } else {
      const r2 = await _pubchemFetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug_view/categories/compound/${cid}/JSON`);
      if (!r2.ok) throw new Error('categories ' + r2.status);
      listedAll = pubchemVendorNames(await r2.json(), 0);
    }
  } catch (e) {
    note = flMsg('ui.ingf.pubchem_unreach_vendors', null, "Could not reach PubChem. Your suppliers are listed above.");
  } finally {
    _done();
  }
  const vendorKeys = new Set(listedAll.map(n => _supNorm(n)));
  const known = new Set(rows.map(r => _supNorm(r.name)));
  const vendors = listedAll.filter(n => !known.has(_supNorm(n))).slice(0, 15);
  if (!note && !vendors.length) note = listedAll.length ? flMsg('ui.ingf.all_vendors_in_lib', null, "Every vendor PubChem lists is already in your library.") : _pubchemNotFoundMsg(flMsg('ui.ingf.no_vendors_pubchem', null, "No vendors listed on PubChem."));
  box.innerHTML = libHtml(vendorKeys)
    + (vendors.length
      ? _ingSupHeader(flMsg('ui.ingf.vendors_on_pubchem', null, "Vendors on PubChem")) + vendors.map(n => _ingSupRowHtml(n, '', _ING_SUP_NEW_TAG)).join('')
      : _ingSupNote(note));
  _ingSupShow(box, 'lookup');
  document.getElementById('f-supplier')?.focus({ preventScroll: true });
}

async function lookupPhysicalState() {
  const btn = document.querySelector('[onclick="lookupPhysicalState()"]');
  const box = document.getElementById('state-suggestions');
  if (!box) return;
  if (box.style.display !== 'none') { box.style.display = 'none'; return; }
  const id = _pubchemIdentifier();
  if (!id) { toast(flMsg('ui.ingf.enter_cas_or_name', null, "Enter a CAS number or Ingredient Name first.")); return; }
  btn.textContent = '⏳︎'; btn.disabled = true;
  box.innerHTML = '';

  const _stateMap = [
    { state: 'Gas',         rx: /\bgas(eous)?\b|\bvapou?r\b/i },
    { state: 'Liquid',      rx: /\bliquid\b|\boil\b|\bfluid\b|\bmolten\b/i },
    { state: 'Powder',      rx: /\bpowder\b|\bpowdery\b/i },
    { state: 'Gel',         rx: /\bgel\b|\bgelatinous\b/i },
    { state: 'Paste',       rx: /\bpaste\b/i },
    { state: 'Suspension',  rx: /\bsuspension\b/i },
    { state: 'Solid',       rx: /\bsolid\b|\bcrystal(line)?\b|\bgranule\b|\bpellet\b|\bflake\b|\bchip\b|\bneedle\b/i },
  ];

  function _inferState(desc) {
    for (const { state, rx } of _stateMap) if (rx.test(desc)) return state;
    return null;
  }

  try {
    const cidRes = await _pubchemFetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(id)}/cids/JSON`);
    if (!cidRes.ok) throw new Error(flMsg('ui.ingf.not_found_err', null, "Not found"));
    const cid = (await cidRes.json())?.IdentifierList?.CID?.[0];
    if (!cid) throw new Error('No CID');

    const dRes = await _pubchemFetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug_view/data/compound/${cid}/JSON?heading=Physical+Description`);
    if (!dRes.ok) throw new Error(flMsg('ui.ingf.no_data', null, "No data"));
    const rawValues = _pubchemExtractValues((await dRes.json())?.Record?.Section || [], 'Physical Description');
    if (!rawValues.length) throw new Error(flMsg('ui.ingf.no_data', null, "No data"));

    const seen = new Set();
    const entries = rawValues
      .map(desc => ({ desc: desc.trim(), state: _inferState(desc) }))
      .filter(e => { if (seen.has(e.desc)) return false; seen.add(e.desc); return true; })
      .slice(0, 8);

    const _standardStates = ['','Solid','Liquid','Gas','Powder','Paste','Gel','Suspension'];
    box.innerHTML = entries.map(e => {
      const short = e.desc.length > 90 ? e.desc.slice(0, 90) + '…' : e.desc;
      const clickJs = e.state && _standardStates.includes(e.state)
        ? `document.getElementById('f-state').value='${e.state}';toggleOtherInput('f-state');`
        : `document.getElementById('f-state').value='__other__';toggleOtherInput('f-state');document.getElementById('f-state-other').value='${escJsAttr(e.desc.slice(0,120))}';`;
      return `<div onclick="${clickJs}document.getElementById('state-suggestions').style.display='none'"
           style="padding:8px 14px;cursor:pointer;border-bottom:1px solid var(--dk-line-soft, #f1f5f9)"
           onmouseover="this.style.background='var(--dk-raised, #f1f5f9)'" onmouseout="this.style.background=''">
        <div style="font-size:12px;color:var(--dk-text, #1e293b)">${esc(short)}</div>
        <div style="font-size:11px;margin-top:2px;color:${e.state ? 'var(--dk-green-fg, #16a34a)' : 'var(--dk-faint, #94a3b8)'}"><span class="fl-ar fl-ar-e"></span> ${e.state || flMsg('ui.ingf.custom_value', null, "custom value")}</div>
      </div>`;
    }).join('');

  } catch(e) {
    box.innerHTML = _suggMsg('state-suggestions', _pubchemNotFoundMsg(flMsg('ui.ingf.no_state_pubchem', null, "No physical state data found on PubChem.")));
  } finally {
    btn.innerHTML = '<img class="search-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt="">'; btn.disabled = false;
    box.style.display = 'block';
    setTimeout(() => document.addEventListener('click', function closeState(ev) {
      if (!box.contains(ev.target)) { box.style.display = 'none'; document.removeEventListener('click', closeState); }
    }), 50);
  }
}

// CAS check (49x): the shape (2–7, 2 and 1 digits), then the check digit,
// the last one: Σ(digit × its place from the right, 1-based) mod 10 over
// the others. 7647-14-5: 4·1 + 1·2 + 7·3 + 4·4 + 6·5 + 7·6 = 115 → 5.
function casCheckDigit(cas) {
  const m = /^(\d{2,7})-(\d{2})-(\d)$/.exec(String(cas || '').trim());
  if (!m) return null;
  const body = (m[1] + m[2]).split('').reverse();
  const want = body.reduce((t, d, i) => t + (+d) * (i + 1), 0) % 10;
  return { ok: want === +m[3], want, fixed: `${m[1]}-${m[2]}-${want}` };
}
function _casWarnText(val) {
  const v = String(val || '').trim();
  if (!v) return '';
  const c = casCheckDigit(v);
  if (!c) return flMsg('ui.ingf.cas_format_warn', null, "Non-standard CAS format — verify before saving");
  return c.ok ? '' : flMsg('ui.ingf.cas_check_digit', { p0: c.fixed }, "Check digit doesn't match: {{p0}}?");
}
function validateCasFormat(val) {
  const warn = document.getElementById('cas-warning');
  if (!warn) return;
  const t = _casWarnText(val);
  const txt = document.getElementById('cas-warning-text');
  if (txt) txt.textContent = t;
  warn.style.display = t ? 'block' : 'none';
}


function appendIngStorage(cond) {
  const el = document.getElementById('f-storage');
  if (!el) return;
  const cur = el.value.trim();
  // Clicking a chip twice must not append it twice.
  const have = cur.split(';').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (have.includes(cond.toLowerCase())) { el.focus(); return; }
  el.value = cur ? cur + '; ' + cond : cond;
  el.focus();
}


// The stock unit is fixed while something is counted in it: balances and every movement's delta are numbers in that
// unit (27q). One rule for this form, Adjust stock and Receive lot (js/inventory.js). 5 Dec (Jun: "stock unit like each
// can't be changed"): a balance of 0 with no movement and no lot (live or in Trash) no longer locks it, and Adjust stock /
// Receive lot no longer lock on the unit alone, which nothing ever cleared. The first movement writes the pick (db.js).
function _ingStockUnitLocked(ing) {
  if (!ing) return false;
  const d = (typeof db !== 'undefined' && db) || {};
  const id = ing.id;
  if ((d.stockMovements || []).some(m => m && m.ingredientId === id)) return true;
  if ((d.lots || []).some(l => l && l.ingredientId === id)) return true;
  if ((d.trash || []).some(e => e && e.type === 'lot' && e.item && e.item.ingredientId === id)) return true;
  const oh = parseFloat(ing.stockOnHand);
  return isFinite(oh) && oh !== 0;
}

// A sensible stock unit before anyone types one (27q, Jun 4 Dec: "make sure default stock unit is smart so people don't
// get confused"). Read from the form when it's open, else the record: a weight per piece or "Not mixed in" means it's
// counted (piece, or the price's count unit: box); otherwise the unit it's priced in (kg, L, lb); else kg.
function _ingIsCountUnit(u) {
  u = String(u || '').trim();
  if (!u || /%|ppm/i.test(u)) return false;
  if (typeof isMassUnit === 'function' && isMassUnit(u)) return false;
  if (typeof isVolUnit === 'function' && isVolUnit(u)) return false;
  return /^[a-z][a-z .-]*$/i.test(u);
}
function _ingStockUnitSuggest(ing) {
  const el = id => document.getElementById(id);
  const open = !!el('f-stockunit');
  const pieceW = open ? parseFloat((el('f-unitmass') || {}).value) : parseFloat(ing && ing.unitMass && ing.unitMass.value);
  const notMixed = open ? !!(el('f-notmixed') || {}).checked : !!(ing && ing.notMixedIn);
  const priced = open ? String((el('f-cost-value') || {}).value || '').trim() !== '' : !!(ing && ing.cost && ing.cost.value != null && ing.cost.value !== '');
  const costU = String((open ? (el('f-cost-unit') || {}).value : (ing && ing.cost && ing.cost.unit)) || '').trim();
  // Counted (a wick): filled in, since receipts must then come in pieces.
  if (pieceW > 0 || notMixed || (priced && _ingIsCountUnit(costU))) {
    const u = priced && _ingIsCountUnit(costU) ? costU : 'piece';
    return { unit: u, fill: true, why: flMsg('ui.ingf.suggested_from_weight', { p0: pieceW > 0 ? flMsg('ui.ingf.suggested_weight_per_piece', null, "weight per piece") : notMixed ? flMsg('ui.ingf.suggested_not_mixed', null, "\"Not mixed in\" mark") : flMsg('ui.ingf.suggested_price_per', { p0: u }, "price per {{p0}}") }, "Suggested from its {{p0}}.") };
  }
  // Everything else: left blank, so the first receipt still decides; the placeholder is what Receive lot will offer
  // (its price unit, else g, or mL for a liquid), never a unit saved behind anyone's back.
  const common = (typeof _INVENTORY_COMMON_UNITS !== 'undefined' && Array.isArray(_INVENTORY_COMMON_UNITS)) ? _INVENTORY_COMMON_UNITS : ['g', 'kg', 'mg', 'lb', 'oz', 'mL', 'L'];
  const state = open ? String((el('f-state') || {}).value || '') : String((ing && ing.state) || '');
  return { unit: priced && common.includes(costU) ? costU : (/liquid/i.test(state) ? 'mL' : 'g'), fill: false, why: '' };
}
// An ingredient's solids: its custom field "solids" / "NV %" (any case), else the 42g field ing.solids (records saved
// 15 Dec before it moved). { value, cf } — cf is the custom-field row, or null.
const _ING_SOLIDS_RE = /^(solids|nv\s*%?|non-?volatiles?)$/i;
let _ingSolidsCfOrig = null;   // the row the open form edits through its Solids input
function flIngSolids(ing) {
  const cf = ((ing && ing.customFields) || []).find(c => c && _ING_SOLIDS_RE.test(String(c.name || '').trim())) || null;
  const raw = cf ? cf.value : (ing ? ing.solids : null);
  const n = raw === '' || raw == null ? null : parseFloat(raw);
  return { value: Number.isFinite(n) ? n : null, cf };
}
function _ingNeedsPieceWeight(unit, w) { return _ingIsCountUnit(unit) && !(parseFloat(w) > 0); }
// Keep a suggested stock unit following the fields it comes from, until someone types in it; show the weight-per-piece
// hint while the stock unit is a count with no weight.
function _ingStockUnitSync() {
  const su = document.getElementById('f-stockunit');
  if (!su || su.disabled) return;
  const noun = document.getElementById('f-unitmass-noun');   // "Weight per jar" follows the stock unit (5 Dec)
  if (noun && typeof flPieceNoun === 'function') noun.textContent = flPieceNoun(su.value || su.placeholder);
  const why = document.getElementById('f-stockunit-why');
  if (su.hasAttribute('data-auto')) { const g = _ingStockUnitSuggest(null); su.value = g.fill ? g.unit : ''; su.placeholder = g.unit; if (why) why.textContent = g.why; }
  else if (why) why.textContent = '';
  // Weight per piece and "Not mixed in" only matter for something counted (a jar, a wick); otherwise they wait out of
  // sight (15 Dec, Jun: "make this form look less daunting"). A saved value keeps them shown.
  const umGrp = document.getElementById('f-unitmass')?.closest('.form-group');
  if (umGrp) {
    const counted = typeof _ingIsCountUnit === 'function' && _ingIsCountUnit(su.value || su.placeholder);
    const has = parseFloat((document.getElementById('f-unitmass') || {}).value) > 0 || (document.getElementById('f-notmixed') || {}).checked;
    umGrp.style.display = counted || has ? '' : 'none';
  }
  const need = document.getElementById('f-unitmass-need');
  if (need) need.style.display = _ingNeedsPieceWeight(su.value, (document.getElementById('f-unitmass') || {}).value) ? 'block' : 'none';   // only once someone counts it
}
