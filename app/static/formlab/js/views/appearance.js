var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// Settings › Preferences › Appearance (Dan, 20 Dec 2026)
// ------------------------------------------------------------
// Its own page in Settings (Preferences › Appearance); Light / Dark sits outside it, on the Preferences card.
// In place of the Colors, Wordmark, Theme and Interface cards. It shows a real TTLab screen
// (appearance-screen.js) in a frame that wears the same <html> attributes as the app, so the picture can't drift from
// the app. Click a part, or its dot, to zoom in and change it; every change applies at once.
// Rules: dots and choices never move or pulse; choices open right at the part; a part has one control, a switch or
// (the logo) itself; nothing explains itself in a sentence. Storage and the setters are in data.js.
// ============================================================
const _AP_W = 1280, _AP_H = 708;
let _ap = null;   // the open page: { el, stage, cam, frame, panel, dots, open, T, timer, photo, undo, obs, back }

function _apState() {
  const g = k => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } };
  const grad = typeof getWordmarkGradient === 'function' ? getWordmarkGradient() : '', sb = g('formlab_sidebar_bg');
  return {
    cb: flColorblindSafe(), lab: /lab/.test(grad), pro: /pro/.test(grad),
    dock: g('formlab_sidebar_dock') === 'floating' ? 'floating' : 'docked', glass: g('formlab_sidebar_translucent') === '1',
    edge: g('formlab_sidebar_border') === 'line' ? 'line' : 'shaded', sb: /^#[0-9a-f]{3,8}$/i.test(sb) ? sb.toLowerCase() : '#111827',
    page: flPageLift() ? 'lift' : 'line', bg: flBgChoice(), level: flGlassLevel(), hasPhoto: /^[01]$/.test(g('formlab_app_bg_image')),
    strip: g('formlab_hide_wf') !== '1', ver: g('formlab_hide_version') === '0',
  };
}
const _apName = (list, v) => (list.find(x => x[0].toLowerCase() === v) || ['', 'Custom color'])[1];

// ── The card in Preferences: Light / Dark right there, the rest on its own page ──
function flAppearanceCard() {
  const seg = (fn, cur, opts) => `<div class="asm-toggle-group fl-ap-seg" role="group">${opts.map(([v, l]) => `<button type="button" class="asm-toggle${cur === v ? ' on' : ''}" aria-pressed="${cur === v}" onclick="flThemePick('${fn}','${v}')">${l}</button>`).join('')}</div>`;
  return `
    <div class="card" style="max-width:900px" id="pref-appearance">
      <div class="card-header"><h2 style="font-size:14px">${flMsg('ui.ap.title', null, "Appearance")}</h2></div>
      <div class="card-body fl-ap-row" style="padding:18px">
        ${seg('mode', flColorMode(), [['light', flMsg('ui.ap.mode_light', null, "Light")], ['dark', flMsg('ui.ap.mode_dark', null, "Dark")], ['system', flMsg('ui.ap.mode_system', null, "Match system")]])}
        ${flIsDarkTheme() ? seg('tint', flDarkTint(), [['black', flMsg('ui.ap.tint_black', null, "Black")], ['blue', flMsg('ui.ap.tint_blue', null, "Blue")]]) : ''}${_prefLocalTip()}
        <button type="button" class="btn btn-primary btn-sm" onclick="settingsGo({ tab: 'prefs', sub: 'appearance' })">${flMsg('ui.ap.customize', null, "Customize")}</button>
      </div>
    </div>`;
}
function flThemePick(k, v) {
  if (k === 'mode') setColorMode(v); else setDarkTint(v);
  renderPrefsView();
  const b = document.querySelector(`#pref-appearance [onclick="flThemePick('${k}','${v}')"]`); if (b) b.focus({ preventScroll: true });
}

// ── Building blocks ─────────────────────────────────────────
const _apBtn = (k, v, on, inner, cls, more) => `<button type="button" class="${cls}${on ? ' on' : ''}" data-k="${k}" data-v="${esc(String(v))}" aria-pressed="${!!on}" ${more || ''}>${inner}</button>`;
const _apSeg = (k, cur, opts) => `<div class="asm-toggle-group fl-ap-seg" role="group">${opts.map(([v, l]) => _apBtn(k, v, cur === v, l, 'asm-toggle')).join('')}</div>`;
const _apRow = (label, cur, inner) => `<div><span class="fl-ap-lab">${label}${cur ? ` <b>${esc(cur)}</b>` : ''}</span>${inner}</div>`;
const _apSw = (k, cur, list, paint) => `<div class="fl-ap-sw">${list.map(x => _apBtn(k, x[0], cur === x[0].toLowerCase(), '', 'fl-ap-dotsw', `aria-label="${x[1]}" title="${x[1]}" style="background:${esc(paint(x))}"`)).join('')}</div>`;
// A preset, small: the glass ones have a little picture for this.
const _apTex = (t, dk) => dk ? t[5] || flTextureDark(t) : t[4] || t[2];
// What sits behind the four little sidebar pictures: the background you have, the same on all of them.
function _apGround(s) {
  const dk = flIsDarkTheme();
  if (s.bg.kind === 'photo') return 'center/cover var(--bg-image)';
  if (s.bg.kind === 'tex') { return _apTex(flTextureDef(s.bg.id), dk); }
  if (s.bg.kind === 'color') return dk ? flDarkTone(s.bg.id, 0.1) : s.bg.id;
  return 'var(--dk-line-soft, #e2e8f0)';
}
function _apPic(s, dock, k, v, label) {
  const on = s.dock === dock && String(k === 'glass' ? s.glass : s.edge) === v, glass = k === 'glass' && v === 'true';
  return _apBtn(k, v, on, `<span class="fl-ap-shot"><span class="fl-ap-mini ${dock}${glass ? ' glass' : ''}${v === 'line' ? ' line' : ''}" style="background:${esc(_apGround(s))}"><i${glass ? '' : ` style="background:${s.sb}"`}></i><u></u><u></u></span></span><span class="fl-ap-cap">${label}</span>`, 'fl-ap-pic', `data-dock="${dock}"`);
}
// One slider for every glass pane: with the cards, where it stays put and is off until they are glass, and with the floating Glass sidebar.
const _apGlass = (s, off) => `<label class="fl-ap-glass${off ? ' off' : ''}"${off ? ` title="${flMsg('ui.ap.glass_need', null, "Needs Lifted cards and a background")}"` : ''}><span>${flMsg('ui.ap.clear', null, "Clear")}</span><input type="range" min="0" max="100" step="5" value="${s.level}" aria-label="${flMsg('ui.ap.glass_aria', null, "Glass, clear to solid")}" data-k="level" data-v="" data-glass${off ? ' disabled' : ''}><span>${flMsg('ui.ap.solid', null, "Solid")}</span></label>`;
function _apBgPanel(s) {
  const dk = flIsDarkTheme(), split = hex => dk ? `linear-gradient(135deg, ${hex} 50%, ${flDarkTone(hex, 0.1)} 50%)` : hex;
  const color = s.bg.kind === 'color' ? s.bg.id : s.bg.kind ? '' : '#ffffff', tex = s.bg.kind === 'tex' ? s.bg.id : '', photo = s.bg.kind === 'photo';
  return _apRow(flMsg('ui.ap.color', null, "Color"), color && _apName(BG_PRESETS, color), _apSw('color', color, BG_PRESETS, x => split(x[0])))
    + _apRow(flMsg('ui.ap.preset', null, "Preset"), tex && _apName(BG_TEXTURES, tex), _apSw('tex', tex, BG_TEXTURES.filter(x => x[0] !== 'none'), x => _apTex(x, dk)))
    + _apRow(flMsg('ui.ap.photo', null, "Photo"), '', `<div class="fl-ap-photo">${s.hasPhoto && _ap.photo ? _apBtn('photo', 1, photo, '', 'fl-ap-dotsw', `aria-label="${flMsg('ui.ap.your_photo', null, "Your photo")}" title="${flMsg('ui.ap.your_photo', null, "Your photo")}" style="background:center/cover url('${_ap.photo}')"`) : ''}
      <label class="btn btn-secondary btn-sm" title="${flMsg('ui.ap.photo_types', { mb: '' + FL_BG_LIMIT_MB }, `JPEG, PNG, WebP or AVIF, up to ${FL_BG_LIMIT_MB} MB`)}">${s.hasPhoto ? flMsg('ui.ap.replace', null, "Replace") : flMsg('ui.ap.upload', null, "Upload")}<input type="file" accept="image/jpeg,image/png,image/webp,image/avif" data-photo></label>
      ${s.hasPhoto ? '<button type="button" class="btn btn-secondary btn-sm" data-unphoto>' + flMsg('ui.ap.remove', null, "Remove") + '</button>' : ''}</div>`);
}

// ── The parts ───────────────────────────────────────────────
// at: the dot's fixed spot on the 1280 x 708 screen. area: what it stands for. view: the piece it zooms to ('left' = full
// size from the corner, null = no zoom). hits: for the logo only, the pieces you click.
const _AP_PARTS = [
  { id: 'logo', t: flMsg('ui.ap.part_logo', null, "Logo"), cls: 'low', at: [188, 28], area: '#sidebar .logo', view: [0, 0, 236, 62],
    hits: s => [
      ...(currentTier() === 'pro' ? [['#sidebar .logo-text > span:not([class])', 'lab', s.lab ? flMsg('ui.ap.lab_gradient', null, "Lab: gradient") : flMsg('ui.ap.lab_flat', null, "Lab: flat"), 'top'],
        ['#sidebar .logo-pro', 'pro', s.pro ? flMsg('ui.ap.badge_gradient', null, "Badge: gradient") : flMsg('ui.ap.badge_flat', null, "Badge: flat"), 'right']] : []),
      [s.ver ? '#app-version' : '#app-site', 'ver', s.ver ? flMsg('ui.ap.under_version', null, "Under the logo: version") : flMsg('ui.ap.under_website', null, "Under the logo: website"), 'right']],
    body: () => '<p class="fl-ap-hint">' + flMsg('ui.ap.hint_part', null, "Click an outlined part, or its arrows, to change it.") + '</p>' },
  { id: 'side', t: flMsg('ui.ap.part_sidebar', null, "Sidebar"), at: [183, 322], area: '#sidebar', view: 'left', side: true,
    body: s => _apRow(flMsg('ui.ap.docked', null, "Docked"), '', `<div class="fl-ap-two">${_apPic(s, 'docked', 'edge', 'shaded', flMsg('ui.ap.edge_shaded', null, "Shaded edge"))}${_apPic(s, 'docked', 'edge', 'line', flMsg('ui.ap.edge_line', null, "Line edge"))}</div>`)
      + _apRow(flMsg('ui.ap.floating', null, "Floating"), '', `<div class="fl-ap-two">${_apPic(s, 'floating', 'glass', 'false', flMsg('ui.ap.solid', null, "Solid"))}${_apPic(s, 'floating', 'glass', 'true', flMsg('ui.ap.glass', null, "Glass"))}</div>`)
      + _apRow(flMsg('ui.ap.color', null, "Color"), _apName(SB_PRESETS, s.sb), _apSw('sb', s.sb, SB_PRESETS, x => x[0])) + (s.dock === 'floating' && s.glass ? _apRow(flMsg('ui.ap.glass', null, "Glass"), '', _apGlass(s)) : '') },
  { id: 'strip', t: flMsg('ui.ap.part_strip', null, "Workflow strip"), cls: 'low', at: [524, 33], area: '.topbar-wf', view: [400, 0, 680, 120],
    body: s => `<button type="button" class="fl-ap-switch" role="switch" aria-checked="${s.strip}" aria-label="${flMsg('ui.ap.part_strip', null, "Workflow strip")}" data-k="strip" data-v="${!s.strip}"></button>` },
  { id: 'cards', t: flMsg('ui.ap.part_cards', null, "Cards and buttons"), at: [648, 152], area: '.stat-card', view: [232, 66, 740, 200],
    body: s => _apSeg('page', s.page, [['line', flMsg('ui.ap.card_outlined', null, "Outlined")], ['lift', flMsg('ui.ap.card_lifted', null, "Lifted")]]) + _apGlass(s, s.page !== 'lift' || !s.bg.kind) },
  { id: 'bg', t: flMsg('ui.ap.part_bg', null, "Background"), at: [924, 437], area: '#main', view: null, side: true, body: s => _apBgPanel(s) },
  { id: 'chart', t: flMsg('ui.ap.part_charts', null, "Charts"), cls: 'right', at: [1234, 468], area: '#ap-chart-panel', view: [926, 424, 346, 250],
    body: s => _apSeg('cb', String(s.cb), [['false', flMsg('ui.ap.chart_std', null, "Standard")], ['true', flMsg('ui.ap.chart_cb', null, "Color-blind safe")]]) },
];
const _apPart = id => _AP_PARTS.find(p => p.id === id);
const _apCalm = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) { return false; } };
const _apWide = () => _ap.stage.clientWidth > 700;   // room for the choices over the picture; else they sit under it

// ── Open and close ──────────────────────────────────────────
// Settings draws the page (index.html _renderSettingsAt) and puts it away when you go elsewhere or close Settings.
function renderAppearanceTab(target) {
  const host = document.getElementById(target); if (!host) return;
  flCloseAppearance();
  const el = document.createElement('div');
  el.className = 'fl-ap';
  el.innerHTML = `<div class="fl-ap-wrap"><div class="fl-ap-stage"><div class="fl-ap-cam"><iframe title="${flMsg('ui.ap.preview_title', null, "TTLab preview")}" tabindex="-1" aria-hidden="true"></iframe></div></div></div>
    <div class="fl-ap-foot"><span class="fl-ap-tip">${flMsg('ui.ap.tip', null, "Click any part, or its dot, to change it.")}</span><button type="button" class="fl-ap-link" data-reset>${flMsg('ui.ap.reset', null, "Reset to default")}</button></div>`;
  const q = c => el.querySelector(c);
  _ap = { el, stage: q('.fl-ap-stage'), cam: q('.fl-ap-cam'), frame: q('iframe'), dots: {}, panel: null, open: null, T: { s: 1, x: 0, y: 0 }, timer: 0, photo: '', undo: null };
  for (const p of _AP_PARTS) {
    const d = document.createElement('button');
    d.type = 'button'; d.className = 'fl-ap-dot ' + (p.cls || ''); d.dataset.dot = p.id; d.setAttribute('aria-label', p.t);
    d.innerHTML = `<span>${p.t}</span>`; d.style.left = p.at[0] / _AP_W * 100 + '%'; d.style.top = p.at[1] / _AP_H * 100 + '%';
    _ap.stage.append(d); _ap.dots[p.id] = d;
    for (const n of ['mouseenter', 'focus']) d.addEventListener(n, () => _apArea(p.id));
    for (const n of ['mouseleave', 'blur']) d.addEventListener(n, () => _apArea(null));
  }
  el.addEventListener('click', _apClick);
  el.addEventListener('change', e => {
    if (e.target.matches('[data-photo]')) setWorkspaceBgImage(e.target);
    if (e.target.matches('[data-glass]')) { setGlassLevel(e.target.value); _ap.undo = null; _apAfter(); }
  });
  el.addEventListener('input', e => { if (e.target.matches('[data-glass]')) flApplyGlass(+e.target.value); });   // the picture follows the drag; saved on release
  _ap.stage.addEventListener('mousemove', _apMove);
  _ap.stage.addEventListener('mouseleave', () => { _ap.at = null; _apArea(null); });
  document.addEventListener('keydown', _apKey, true);
  host.innerHTML = settingsCrumbs([{ label: flMsg('ui.ap.preferences', null, 'Preferences'), loc: { tab: 'prefs' } }, { label: flMsg('ui.ap.title', null, 'Appearance') }]);
  host.append(el);
  _ap.frame.addEventListener('load', _apReady);
  const css = [...document.querySelectorAll('link[rel="stylesheet"]')].find(l => /\/css\/styles\.css/.test(l.href));
  _ap.frame.srcdoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${css ? css.href : '/css/styles.css'}">
    <style>html,body{overflow:hidden!important}html.fl-hide-wf .ap-strip .topbar-wf{display:inline-flex;opacity:.25}#app,#app *{user-select:none;cursor:default!important}.ap-donut,.ap-donut svg{width:100%;height:100%}</style></head><body>${FL_APPEARANCE_SCREEN}</body></html>`;
  // The picture wears whatever <html> wears, so every setter, a sync from another device and the system's dark mode all show.
  _ap.obs = new MutationObserver(() => { _apPaint(); });
  _ap.obs.observe(document.documentElement, { attributes: true });
  _ap.size = new ResizeObserver(_apResize); _ap.size.observe(_ap.stage);
  _apResize(); _apLoadPhoto();
}
function flCloseAppearance() {
  if (!_ap) return;
  const a = _ap; _ap = null;
  clearTimeout(a.timer); a.obs.disconnect(); a.size.disconnect(); a.el.remove();
  document.removeEventListener('keydown', _apKey, true);
  if (a.photo) URL.revokeObjectURL(a.photo);
}
// Esc steps out of a part first; the next one is Settings' own.
function _apKey(e) {
  if (!_ap || !_ap.open || e.key !== 'Escape' || e.defaultPrevented || !_ap.stage.getClientRects().length) return;
  if (document.querySelector('#prompt-modal-backdrop, #confirm-action-backdrop')) return;
  e.preventDefault(); e.stopImmediatePropagation(); _apZoom(null);
}
// The stored photo, for its swatch. `flAppearanceRefresh(true)` after an upload or a removal.
function _apLoadPhoto() {
  flBgImageGet().then(b => { if (!_ap) return; if (_ap.photo) URL.revokeObjectURL(_ap.photo); _ap.photo = b ? URL.createObjectURL(b) : ''; if (_ap.open === 'bg') _apBody(); }).catch(() => {});
}
function flAppearanceRefresh(photo) { if (!_ap) return; _apPaint(); if (_ap.open) _apBody(); if (photo) _apLoadPhoto(); }

// ── The picture ─────────────────────────────────────────────
const _apDoc = () => { const d = _ap && _ap.frame.contentDocument; return d && d.getElementById('app') ? d : null; };
function _apReady() {
  const d = _apDoc(); if (!d) return;
  // This workspace's own logo block: its badge (Pro, Team, Free) and version.
  const live = document.querySelector('#sidebar .logo'), pic = d.querySelector('#sidebar .logo');
  if (live && pic) pic.innerHTML = live.innerHTML;
  for (const x of d.querySelectorAll('a, button, input, select, textarea, [tabindex]')) x.tabIndex = -1;
  _apPaint();
}
function _apPaint() {
  const d = _apDoc(); if (!d) return;
  const from = document.documentElement, to = d.documentElement;
  for (const a of [...to.attributes]) if (!from.hasAttribute(a.name)) to.removeAttribute(a.name);
  for (const a of from.attributes) if (to.getAttribute(a.name) !== a.value) to.setAttribute(a.name, a.value);
  d.body.className = [...document.body.classList].filter(c => /^(signed-in|tier-)/.test(c)).join(' ') + (_ap.open === 'strip' ? ' ap-strip' : '');   // its own section shows the strip faded while it is off
  if (typeof flGlassLens === 'function') flGlassLens(d);
  _apCharts(d);
}
function _apCharts(d) {
  const dark = flIsDarkTheme();
  const c = flColorblindSafe() ? _VIZ_PALETTE_COLORBLIND : dark ? _VIZ_PALETTE_DARK : _VIZ_PALETTE_DEFAULT;
  const bars = [[70, 52, 88], [58, 74, 64], [90, 61, 49], [66, 83, 72]], box = d.getElementById('ap-chart');
  if (box) box.innerHTML = `<svg viewBox="0 0 300 150" width="100%" height="100%">${[10, 45, 80, 115].map(y => `<line x1="0" x2="300" y1="${y}" y2="${y}" stroke="var(--border)" stroke-width=".7"/>`).join('')}${bars.map((q, i) => q.map((h, n) => `<rect x="${14 + i * 74 + n * 17}" y="${130 - h * 1.25}" width="15" height="${h * 1.25}" rx="2" fill="${c[n]}"/>`).join('') + `<text x="${39 + i * 74}" y="145" font-size="9" text-anchor="middle" fill="var(--text-muted)">B-0${i + 1}</text>`).join('')}</svg>`;
  for (const el of d.querySelectorAll('.ap-donut')) {
    const [a, b] = el.dataset.d.split(',').map(Number), n = a + b, C = 2 * Math.PI * 38, g = dark ? '#15803d' : '#16a34a', k = dark ? '#494b55' : '#94a3b8';
    const ring = (len, off, col) => `<circle cx="150" cy="56" r="38" fill="none" stroke="${col}" stroke-width="16" stroke-dasharray="${len - 1.5} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 150 56)"/>`;
    el.innerHTML = `<svg viewBox="0 0 300 140">${ring(C * a / n, 0, g)}${ring(C * b / n, C * a / n, k)}<text x="150" y="57" text-anchor="middle" font-size="16" font-weight="700" fill="var(--text)">${n}</text><text x="150" y="69" text-anchor="middle" font-size="8.5" fill="var(--text-muted)">${flMsg('ui.ap.total', null, 'total')}</text>
      <rect x="62" y="124" width="8" height="8" fill="${g}"/><text x="75" y="131.5" font-size="10" fill="var(--text)">${flMsg('ui.ap.approved', { n: '' + a }, `Approved · ${a}`)}</text><rect x="172" y="124" width="8" height="8" fill="${k}"/><text x="185" y="131.5" font-size="10" fill="var(--text)">${flMsg('ui.ap.draft', { n: '' + b }, `Draft · ${b}`)}</text></svg>`;
  }
}

// ── Zoom ────────────────────────────────────────────────────
function _apAim() {
  const W = _ap.stage.clientWidth, H = _ap.stage.clientHeight, base = W / _AP_W, p = _apPart(_ap.open), wide = _apWide();
  let s = base, x = 0, y = 0;
  if (p && p.view === 'left') s = wide ? Math.max(1, base) : Math.max(base * 1.5, .5);
  else if (p && p.view) {
    const [vx, vy, vw, vh] = p.view, h = wide ? H - 78 : H;
    s = Math.min(W / vw, h / vh, 3.4);
    x = Math.min(0, Math.max(W - _AP_W * s, (W - vw * s) / 2 - vx * s)); y = Math.min(0, Math.max(H - _AP_H * s, (h - vh * s) / 2 - vy * s));
  }
  _ap.T = { s, x, y }; _ap.cam.style.transform = `translate(${x}px,${y}px) scale(${s})`;
}
function _apStill(f) { _ap.cam.style.transition = 'none'; f(); _ap.cam.offsetWidth; _ap.cam.style.transition = ''; }
function _apResize() { if (!_ap || !_ap.stage.clientWidth) return; _ap.el.classList.toggle('narrow', !_apWide()); _apStill(() => { _apAim(); if (_ap.open) { _apDock(_apPart(_ap.open)); _apHits(); } }); }
const _apClear = () => _ap.stage.querySelectorAll('.fl-ap-hit, .fl-ap-step').forEach(e => e.remove());
function _apZoom(id) {
  const was = _ap.open, ms = _apCalm() ? 0 : 330;
  _ap.open = id; clearTimeout(_ap.timer); if (_ap.panel) _ap.panel.remove(); _ap.panel = null;
  _apPaint(); _apClear(); _apArea(null); _ap.stage.classList.remove('can');
  Object.values(_ap.dots).forEach(d => { d.hidden = true; });
  _ap.el.querySelector('.fl-ap-tip').style.visibility = id ? 'hidden' : '';
  _apAim();
  if (id) {
    const p = _apPart(id), el = document.createElement('div');
    el.className = 'fl-ap-panel wait ' + (p.side ? 'side' : 'bar'); el.setAttribute('role', 'group'); el.setAttribute('aria-label', p.t);
    _ap.panel = el; _ap.el.querySelector('.fl-ap-wrap').append(el);
    _apBody(true); _apDock(p); el.querySelector('[data-back]').focus({ preventScroll: true });
    _ap.timer = setTimeout(() => { if (!_ap) return; el.classList.remove('wait'); _apHits(); }, ms);
  } else _ap.timer = setTimeout(() => {   // the dots belong to the whole screen, so they wait until it is back
    if (!_ap) return;
    Object.values(_ap.dots).forEach(d => { d.hidden = false; });
    if (was && (!document.activeElement || document.activeElement === document.body)) { _ap.dots[was].focus({ preventScroll: true }); }
  }, was ? ms : 0);
}
function _apBody(fresh) {
  const p = _apPart(_ap.open), a = document.activeElement, s = _apState();
  const keep = !fresh && _ap.panel.contains(a) && a.dataset.k ? [a.dataset.k, a.dataset.v] : null;
  const back = '<button type="button" class="fl-ap-back" data-back>‹ ' + flMsg('ui.common.back', null, 'Back') + '</button>';
  _ap.panel.innerHTML = p.side ? `<header>${back}<h4>${p.t}</h4></header>${p.body(s)}` : `${back}<h4>${p.t}</h4>${p.body(s)}`;
  if (keep) { const b = [..._ap.panel.querySelectorAll('[data-k]')].filter(e => e.dataset.k === keep[0]); (b.find(e => e.dataset.v === keep[1]) || b[0] || _ap.panel.querySelector('[data-back]')).focus({ preventScroll: true }); }
}
// The choices open right at the part: beside the sidebar, on the Background dot, under anything else. Placed once.
const _apPut = r => ({ l: r.left * _ap.T.s + _ap.T.x, t: r.top * _ap.T.s + _ap.T.y, w: r.width * _ap.T.s, h: r.height * _ap.T.s });
// The browser draws a box on whole device pixels; measure it that way too, or the zoom magnifies the gap.
function _apSnap(r) { const n = window.devicePixelRatio || 1, f = v => Math.round(v * n) / n, l = f(r.left), t = f(r.top); return { left: l, top: t, width: f(r.left + r.width) - l, height: f(r.top + r.height) - t }; }
function _apRect(sel) {   // measured with the workflow strip in place, so its spot is known while it is off
  const d = _apDoc(); if (!d) return null;
  const c = d.documentElement.classList, off = c.contains('fl-hide-wf'); c.remove('fl-hide-wf');
  const e = d.querySelector(sel), r = e && e.getBoundingClientRect(); if (off) c.add('fl-hide-wf');
  return r && r.width ? r : null;
}
function _apDock(p) {
  const el = _ap.panel; if (!_apWide()) { el.style.left = el.style.top = ''; return; }
  const W = _ap.stage.clientWidth, H = _ap.stage.clientHeight, w = el.offsetWidth, h = el.offsetHeight, s = _ap.T.s;
  let x = p.at[0] * s - w / 2, y = p.at[1] * s - h / 2;
  if (p.id === 'side') x = 242 * s;
  else if (p.id !== 'bg') { const r = _apRect(p.id === 'cards' ? '.stat-card:nth-of-type(3)' : p.area); if (r) { const q = _apPut(r); x = p.id === 'logo' ? q.l + 12 : q.l + (q.w - w) / 2; y = q.t + q.h + 12; } }
  el.style.left = Math.max(12, Math.min(W - w - 12, x)) + 'px'; el.style.top = Math.max(12, Math.min(H - h - 12, y)) + 'px';
}

// ── Outlines and arrows ─────────────────────────────────────
const _AP_ARROWS = '<svg width="12" height="20" viewBox="0 0 12 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 7l4-4 4 4M2 13l4 4 4-4"/></svg>';
function _apHits() {
  const was = document.activeElement && document.activeElement.dataset.hit; _apClear();
  const p = _apPart(_ap.open), d = _apDoc(); if (!p || !d) return;
  const s = _ap.T.s, pad = Math.min(3, s * .9), box = (cls, tag, l, t, w, h) => { const e = document.createElement(tag); e.className = cls; e.style.cssText = `left:${l}px;top:${t}px;width:${w}px;height:${h}px`; _ap.stage.append(e); return e; };
  if (!p.hits) return;
  const badge = d.querySelector('#sidebar .logo-pro'), br = badge && badge.getBoundingClientRect(), made = [];
  p.hits(_apState()).forEach(([sel, k, label, side], n) => {
    const t = d.querySelector(sel); if (!t) return;
    let r = t.getBoundingClientRect(); if (!r.width) return;
    if (k === 'lab' && br && br.width) r = { left: r.left, width: r.width, top: br.top, height: br.height };   // the text box is taller than the letters; the badge spans them
    const q = _apPut(_apSnap(r)), left = k === 'lab' ? 0 : pad, e = box('fl-ap-hit', 'button', q.l - left, q.t - pad, q.w + left + pad, q.h + 2 * pad);
    e.type = 'button'; e.style.borderRadius = (k === 'pro' ? 99 : 10) + 'px'; e.dataset.k = k; e.dataset.hit = n; e.setAttribute('aria-label', label);
    made.push([e, side, q]); if (was === String(n)) e.focus({ preventScroll: true });
  });
  // An arrows button beside each; one that would touch anything is left out.
  const meets = (a, b) => a.left < b.right + 2 && b.left < a.right + 2 && a.top < b.bottom + 2 && b.top < a.bottom + 2;
  const right = Math.max(...made.map(m => m[2].l + m[2].w)) + pad + 8;
  for (const [hit, side, q] of made) {
    const g = box('fl-ap-step', 'button', side === 'right' ? right : q.l + (q.w - 22) / 2, side === 'right' ? q.t + (q.h - 30) / 2 : q.t - pad - 34, 22, 30);
    g.type = 'button'; g.tabIndex = -1; g.setAttribute('aria-hidden', 'true'); g.dataset.k = hit.dataset.k; g.title = hit.getAttribute('aria-label'); g.innerHTML = _AP_ARROWS;
    const a = g.getBoundingClientRect(), st = _ap.stage.getBoundingClientRect();
    const others = [..._ap.stage.querySelectorAll('.fl-ap-hit, .fl-ap-step')].filter(x => x !== g).concat(_apWide() ? [_ap.panel] : []);
    if (a.left < st.left + 1 || a.right > st.right - 1 || a.top < st.top + 1 || a.bottom > st.bottom - 1 || others.some(x => meets(a, x.getBoundingClientRect()))) g.remove();
  }
}
// On the whole screen, pointing at a part or its dot outlines it and shows its name.
function _apArea(id, one) {
  if (!_ap) return;
  const old = _ap.stage.querySelector('.fl-ap-area'); if (old) old.remove();
  for (const k in _ap.dots) _ap.dots[k].classList.toggle('hot', !_ap.open && k === id);
  const d = _apDoc(); if (!id || _ap.open || !d) return;
  const rs = (one ? [one] : [...d.querySelectorAll(_apPart(id).area)]).map(e => e.getBoundingClientRect()).filter(r => r.width); if (!rs.length) return;
  const l = Math.min(...rs.map(r => r.left)), t = Math.min(...rs.map(r => r.top)), m = { strip: 5, chart: 5, cards: 2 }[id] || 0;
  const q = _apPut({ left: l, top: t, width: Math.max(...rs.map(r => r.right)) - l, height: Math.max(...rs.map(r => r.bottom)) - t });
  const x = Math.max(1, q.l - m), y = Math.max(1, q.t - m), e = document.createElement('div');
  e.className = 'fl-ap-area'; e.style.cssText = `left:${x}px;top:${y}px;width:${Math.min(_ap.stage.clientWidth - 1, q.l + q.w + m) - x}px;height:${Math.min(_ap.stage.clientHeight - 1, q.t + q.h + m) - y}px`;
  _ap.cam.after(e);
}
// The picture takes no clicks of its own, so look up what is under the pointer.
function _apAt(e) {
  const d = _apDoc();
  if (!d || _ap.open || _ap.dots.logo.hidden || e.target.closest('.fl-ap-dot') || !e.target.closest('.fl-ap-stage')) return null;
  const b = _ap.stage.getBoundingClientRect(), t = d.elementFromPoint((e.clientX - b.left - _ap.T.x) / _ap.T.s, (e.clientY - b.top - _ap.T.y) / _ap.T.s);
  if (!t) return null;
  for (const id of ['logo', 'side', 'strip', 'chart']) if (t.closest(_apPart(id).area)) return [id];
  if (t.closest('.stat-card')) return ['cards'];
  const c = t.closest('.card, .tb-frame, #topbar-actions');
  return c ? ['cards', c] : ['bg'];
}
function _apMove(e) {
  if (e.target.closest('.fl-ap-dot')) { _ap.at = null; return; }
  const h = _apAt(e), k = h && (h[1] || h[0]);
  _ap.stage.classList.toggle('can', !!h);
  if (!_ap.open && (k !== _ap.at || (h && !_ap.stage.querySelector('.fl-ap-area')))) { _ap.at = k; _apArea(h && h[0], h && h[1]); }
}

// ── Choosing ────────────────────────────────────────────────
function _apSet(k, v, dock) {
  const s = _apState(), yes = v === 'true';
  if (dock && s.dock !== dock) setSidebarDock(dock);
  if (k === 'edge') setSidebarBorder(v);
  else if (k === 'glass') setSidebarTranslucent(yes);
  else if (k === 'sb') { if (s.dock === 'floating' && s.glass) setSidebarTranslucent(false); setSidebarColor(v); }   // glass has no color, so a color means solid
  else if (k === 'page') setPageEdges(v);
  else if (k === 'color' || k === 'tex' || k === 'photo') setWorkspaceGround(k, v);
  else if (k === 'strip') setShowWorkflowStrip(yes);
  else if (k === 'cb') setColorblindSafe(yes);
  else if (k === 'ver') setShowVersion(!s.ver);
  else if (k === 'lab' || k === 'pro') toggleWordmarkSegment(k);
}
function _apClick(e) {
  const t = e.target;
  if (t.closest('[data-back]')) return _apZoom(null);
  if (t.closest('[data-unphoto]')) return clearWorkspaceBgImage();
  if (t.closest('[data-reset]')) return _apReset();
  const k = t.closest('[data-k]'), dot = t.closest('.fl-ap-dot');
  if (k && k.matches('[data-glass]')) return;
  if (k) { _apSet(k.dataset.k, k.dataset.v, k.dataset.dock); _ap.undo = null; _apAfter(); return; }
  if (dot) return _apZoom(dot.dataset.dot);
  const part = _apAt(e); if (part) _apZoom(part[0]);
}
function _apAfter() {
  if (!_ap) return;
  _apPaint(); if (_ap.open) { _apBody(); if (!_ap.panel.classList.contains('wait')) _apHits(); }
  _ap.el.querySelector('[data-reset]').textContent = _ap.undo ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.appearance.text.assigned.34983885d4", { defaultValue: "Undo reset" }) : ('Undo reset')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.appearance.text.assigned.8a59e83ece", { defaultValue: "Reset to default" }) : ('Reset to default'));
  renderPrefsView();
}
// Reset puts everything on this page back (not Light / Dark, which is outside it), and the same button then undoes it. A photo is put away, not deleted.
const _AP_DEFAULTS = { formlab_sidebar_bg: '#111827', formlab_sidebar_dock: 'docked', formlab_sidebar_translucent: '0', formlab_sidebar_border: 'shaded', formlab_page_edges: 'line',
  formlab_app_bg: '', formlab_app_bg_texture: 'none', formlab_app_bg_show: '1', formlab_glass: '50', formlab_hide_version: '1', formlab_hide_wf: '0', formlab_wordmark_gradient: '' };
function _apReset() {
  const s = _apState(), g = k => { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } }, undo = _ap.undo;
  if (undo) {
    for (const k in undo.keys) flSaveThemePref(k, undo.keys[k]);
    setColorblindSafe(undo.cb); _ap.undo = null;
  } else {
    const keys = { formlab_app_bg_image: g('formlab_app_bg_image') };
    for (const k in _AP_DEFAULTS) keys[k] = g(k);
    _ap.undo = { keys, cb: s.cb };
    for (const k in _AP_DEFAULTS) flSaveThemePref(k, _AP_DEFAULTS[k]);
    if (keys.formlab_app_bg_image === '1') flSaveThemePref('formlab_app_bg_image', '0');
    setColorblindSafe(false);
  }
  flApplyThemeFromStorage(); syncWordmarkGradientToTier(); _applyHideVersionPref(); _wfApplyPref();
  _apAfter();
}
if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(() => flAppearanceRefresh());
if (typeof window !== 'undefined') window.addEventListener('fl-themechange', () => { renderPrefsView(); flAppearanceRefresh(); });
