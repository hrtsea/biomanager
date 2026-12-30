// ============================================================
// Glass that bends at its edges (Dan, 20 Dec 2026)
// ------------------------------------------------------------
// Toward the clear end of the Glass slider (--glass-down, js/views/data.js flApplyGlass) each pane gets an SVG filter that
// shifts what is behind it near the rim, as thick glass does. The shift map has to match the pane's size, so there is one
// filter per size in use, shared by panes of that size. Only Chromium runs an SVG filter on a backdrop; other browsers
// keep the thinner blur and the lit rim from the stylesheet. At the stock setting or toward Solid nothing here runs.
// ============================================================
const _LENS_OK = typeof navigator !== 'undefined' && /Chrom(e|ium)\/\d/.test(navigator.userAgent || '');
const _LENS_CARDS = '.tb-frame, #topbar-actions, .card:not(.list-card), .stat-card, #content > .list-card > .card-header, .asm-analyze-header, .asm-designer-inputs, .asm-designer-outputs';
const _LENS_BAND = 22, _LENS_BEND = 60, _LENS_MAX = 2e5;   // px from the rim, strongest shift x 2, largest card in px²: two bigger ones halved the scrolling frame rate (20 Dec)

// Red shifts sideways, green up and down; 128 is no shift. Strongest at the rim, gone _LENS_BAND px in.
function flLensFilter(id, w, h, bend) {
  const stops = (len, rgb) => {
    const band = Math.min(_LENS_BAND, len / 2), at = [];
    for (let i = 0; i <= 8; i++) at.push([i / 8 * band / len, 128 + 127 * Math.pow(1 - i / 8, 2.2)]);
    for (let i = 8; i >= 0; i--) at.push([1 - i / 8 * band / len, 128 - 128 * Math.pow(1 - i / 8, 2.2)]);
    return at.map(([o, v]) => `<stop offset='${o.toFixed(4)}' stop-color='${rgb(Math.round(v))}'/>`).join('');
  };
  const all = f => `<rect width='100%' height='100%' fill='${f}'`;
  const map = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><defs><linearGradient id='r'>${stops(w, v => `rgb(${v},0,0)`)}</linearGradient>`
    + `<linearGradient id='g' x2='0' y2='1'>${stops(h, v => `rgb(0,${v},0)`)}</linearGradient></defs>${all('#000')}/>${all('url(#r)')}/>${all('url(#g)')} style='mix-blend-mode:screen'/></svg>`;
  return `<filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">`
    + `<feImage href="data:image/svg+xml,${encodeURIComponent(map).replace(/'/g, '%27')}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/>`
    + `<feDisplacementMap in="SourceGraphic" in2="m" scale="${bend}" xChannelSelector="R" yChannelSelector="G"/></filter>`;
}

// Bring a document's panes up to date. Safe to call any time; writes only what changed. Returns the panes wearing a lens.
function flGlassLens(doc) {
  const root = doc.documentElement, down = parseFloat(root.style.getPropertyValue('--glass-down')) || 0, want = [], made = new Map();
  if (_LENS_OK && down > 0) {
    if (root.hasAttribute('data-card-glass')) want.push(...doc.querySelectorAll(_LENS_CARDS));
    if (root.hasAttribute('data-sb-translucent')) want.push(...doc.querySelectorAll('#sidebar'));
  }
  const bend = Math.round(_LENS_BEND * down), sized = want.map(el => [el, el.offsetWidth, el.offsetHeight]).filter(([el, w, h]) => w > 0 && h > 0 && (el.id === 'sidebar' || w * h <= _LENS_MAX));
  for (const [, w, h] of sized) { const id = `fl-lens-${w}-${h}-${bend}`; if (!made.has(id)) made.set(id, () => flLensFilter(id, w, h, bend)); }
  let box = doc.getElementById('fl-lens');
  const key = [...made.keys()].join(' ');
  if (key && !box) { box = doc.createElement('div'); box.id = 'fl-lens'; box.setAttribute('aria-hidden', 'true'); box.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden'; doc.body.append(box); }
  if (box && box.dataset.key !== key) { box.dataset.key = key; box.innerHTML = key ? `<svg width="0" height="0">${[...made.values()].map(f => f()).join('')}</svg>` : ''; }
  const on = new Set(sized.map(x => x[0]));
  for (const el of doc.querySelectorAll('[data-lens]')) if (!on.has(el)) { el.removeAttribute('data-lens'); el.style.removeProperty('--glass-lens'); }
  for (const [el, w, h] of sized) {
    const id = `fl-lens-${w}-${h}-${bend}`;
    if (el.dataset.lens !== id) { el.dataset.lens = id; el.style.setProperty('--glass-lens', `url(#${id})`); }
  }
  return [...on];
}

// The app's own window: follow the setting, then, only while there are lenses, new panes and changed sizes.
if (typeof document !== 'undefined' && _LENS_OK && typeof MutationObserver === 'function' && typeof ResizeObserver === 'function') {
  let timer = 0, dom = null, seen = new Set();
  const soon = () => { if (!timer) timer = setTimeout(run, 50); };
  const size = new ResizeObserver(soon);
  const run = () => {
    timer = 0; if (!document.body) return;
    const down = parseFloat(document.documentElement.style.getPropertyValue('--glass-down')) || 0;
    if (!down && !dom) return;
    const now = new Set(flGlassLens(document));
    for (const el of seen) if (!now.has(el)) size.unobserve(el);
    for (const el of now) if (!seen.has(el)) size.observe(el);
    seen = now;
    const live = down > 0 && (document.documentElement.hasAttribute('data-card-glass') || document.documentElement.hasAttribute('data-sb-translucent'));
    if (live && !dom) { dom = new MutationObserver(soon); dom.observe(document.body, { childList: true, subtree: true }); }
    else if (!live && dom) { dom.disconnect(); dom = null; }
  };
  new MutationObserver(soon).observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-card-glass', 'data-sb-translucent'] });
  soon();
}
