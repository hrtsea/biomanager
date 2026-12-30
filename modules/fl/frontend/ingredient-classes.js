// Ported from formlab/js/ingredient-classes.js.
// Copyright (c) 2026 FormVix Software Solutions LLC (proprietary).
// Retained verbatim under the source licence per docs/adr/0016.
// ============================================================
// INGREDIENT CLASSES — shared constants
// ------------------------------------------------------------
// Single source of truth for the visual palette used by the 8-class
// ingredient system's class-specific property panels. Both the
// form-side panels (ingredients-form.js) and the detail-view cards
// (ingredients.js) consume this — moving the data here avoids the
// drift bug that would happen if a future edit only updated one side.
//
// NOT the class enum. The canonical 9 values live in _ING_CLASS_VALUES
// (ingredients.js) and the <select> in ingredients-form.js. This map is
// keyed only by the classes that render a themed panel of their own, so
// it has 8 entries, not 9:
//   • 'small-molecule' is absent — its only class row is the shared,
//     unthemed Molecular Structure section (see _ING_CLASS_RELEVANT_ROWS
//     in ingredients-form.js), so there's no card to tint.
//   • '' (auto-detect) is absent for the same reason.
// Add an entry here only alongside a real per-class panel. Note the
// lookups fall back silently — _ING_CLASS_THEME[key] || .extract — so a
// missing key renders extract-green rather than throwing.
//
// Each per-class theme exposes:
//   bg            soft pastel background fill for the card
//   border        slightly stronger pastel for the card outline
//   accent        saturated brand color for the card title + emphasis
//   chipOn        background for an active multi-select chip
//   chipOnBorder  border for an active multi-select chip
//
// Off-state chips don't get a per-class color — they fall back to
// the global slate-100 neutral so the on-state pop is visible.
// ============================================================

// bg / border / accent read var(--dk-<role>, <light colour>) so the class panels follow the
// dark theme (scripts/dark-tokens.py, stage 2); light mode keeps these exact colours. chipOn /
// chipOnBorder are saturated fills under white text and read the same on both themes.
const _ING_CLASS_THEME = {
  extract:    { bg: 'var(--dk-green-bg, #f0fdf4)', border: 'var(--dk-green-line, #bbf7d0)', accent: 'var(--dk-green-fg, #15803d)', chipOn: '#16a34a', chipOnBorder: '#15803d' },
  sequence:   { bg: 'var(--dk-violet-bg, #faf5ff)', border: 'var(--dk-violet-line, #e9d5ff)', accent: 'var(--dk-violet-fg, #7e22ce)', chipOn: '#9333ea', chipOnBorder: '#7e22ce' },
  polymer:    { bg: 'var(--dk-orange-bg, #fff7ed)', border: 'var(--dk-orange-line, #fed7aa)', accent: 'var(--dk-orange-fg, #c2410c)', chipOn: '#ea580c', chipOnBorder: '#c2410c' },
  surfactant: { bg: 'var(--dk-sky-bg, #ecfeff)', border: 'var(--dk-sky-line, #a5f3fc)', accent: 'var(--dk-sky-fg, #0e7490)', chipOn: '#0891b2', chipOnBorder: '#0e7490' },
  pigment:    { bg: 'var(--dk-pink-bg, #fdf2f8)', border: 'var(--dk-pink-line, #fbcfe8)', accent: 'var(--dk-pink-fg, #be185d)', chipOn: '#db2777', chipOnBorder: '#be185d' },
  fragrance:  { bg: 'var(--dk-red-bg, #fef2f2)', border: 'var(--dk-red-line, #fecaca)', accent: 'var(--dk-red-fg, #b91c1c)', chipOn: '#dc2626', chipOnBorder: '#b91c1c' },
  // Packaging (6 Dec): jars, bottles, caps, labels, wicks: counted parts, not chemistry.
  packaging:  { bg: 'var(--dk-amber-bg, #fffbeb)', border: 'var(--dk-amber-line, #fde68a)', accent: 'var(--dk-amber-fg, #b45309)', chipOn: '#d97706', chipOnBorder: '#b45309' },
  mixture:    { bg: 'var(--dk-subtle, #f8fafc)', border: 'var(--dk-line, #cbd5e1)', accent: 'var(--dk-text-3, #475569)', chipOn: '#64748b', chipOnBorder: '#475569' },
};

// BioManager's module scripts read this through globalThis; a top-level `const`
// in a classic browser script does not become a window property.
globalThis._ING_CLASS_THEME = _ING_CLASS_THEME;
