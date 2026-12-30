var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// DATA — Import / Export
// ============================================================
// Render target persists across self-refreshes (currency change, import
// snapshot refresh). 'content' = the full-page app shell; any other id =
// embedded (e.g. the Settings modal's 'settings-data-content'). Calling
// with an explicit target switches mode; calling with no arg keeps the
// last target so in-view refreshes land in the right container.
let _dataViewTarget = 'content';
// True when a real CLOUD workspace is open (Pro, signed in, not local-only mode).
function _dataCloudActive() {
  try {
    return !!(window.__pro && window.__pro.getCurrentUser && window.__pro.getCurrentUser());
  } catch (_) { return false; }
}


// Is THIS tab working on a cloud workspace? _dataCloudActive() alone is not
// enough: getCurrentUser() returns a user in Pro Local mode too (the workspace
// still resolves online), and there every data action stays on the device.
function _dataOnCloud() {
  try {
    if (typeof flIsLocalMode === 'function' && flIsLocalMode()) return false;
    const u = (window.__pro && window.__pro.getCurrentUser) ? window.__pro.getCurrentUser() : null;
    return !!(u && u.workspaceId);
  } catch (_) { return false; }
}

// Collapsed "how these tools work" helper at the TOP of the Data view, one quiet
// line until expanded. It explains every section on the page, so it sat badly
// at the bottom of the (closed) Storage & backups fold, and it had drifted: it
// called Wipe "no undo", knew one Import of two, and never named Backups or the
// restore point (Jun, 2026-09-30). Worded per store: Free / Pro Local act on
// this browser, a Pro cloud workspace on everyone in it.
function _dataHelpPanelHtml() {
  const cloud = _dataOnCloud();
  const pro = (typeof _bkIsPro === 'function') && _bkIsPro();
  const here = cloud ? flMsg('ui.dat.here_ws', null, "in this workspace") : flMsg('ui.dat.here_dev', null, "on this device");
  const backupsLine = pro
    ? (cloud ? flMsg('ui.dat.bak_cloud_pro', null, "automatic snapshots on this device and a daily one in the cloud; restore any of them.")
             : flMsg('ui.dat.bak_local_pro', null, "automatic snapshots on this device; restore any of them."))
    : flMsg('ui.dat.bak_free', null, "one on-device snapshot you save with <em>Back up now</em> and can restore later. Pro adds automatic device and cloud backups.");
  const wipeLine = cloud
    ? flMsg('ui.dat.wipe_cloud_line', null, "<em>Erase cloud workspace</em> empties this workspace for everyone in it. The records move to Trash, and <em>Restore previous data</em> undoes it.")
    : flMsg('ui.dat.wipe_local_line', null, "<em>Wipe all data</em> empties this browser, Trash and history included. <em>Restore previous data</em> undoes it.");
  const localNote = _dataCloudActive()
    ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--dk-line-soft, #e2e8f0)">${flMsg('ui.dat.local_note', null, "💡 <strong>Local-only mode</strong> and <strong>cloud sync</strong> keep <strong>separate</strong> data. To move work between them, Export from one and Import into the other.")}</div>`
    : '';
  return `
    <details class="data-help" style="max-width:900px;margin-bottom:18px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:10px">
      <summary style="cursor:pointer;padding:10px 14px;font-size:12.5px;font-weight:600;color:var(--dk-text, #0f172a)>${flMsg('ui.dat.help_title', null, "How these tools work")}</summary>
      <div style="padding:0 14px 14px;font-size:12.5px;color:var(--dk-text-3, #475569);line-height:1.6">
        <ul style="margin:6px 0 0;padding-left:18px">
          <li>${flMsg('ui.dat.help_export', { p0: here }, "<strong>Export</strong>: a JSON copy of everything {{p0}}, with every attached file embedded.")}</li>
          <li>${flMsg('ui.dat.help_import_bundle', null, "<strong>Import bundle (add)</strong>: brings records in from a file and keeps yours. Matching records are reused.")}</li>
          <li>${flMsg('ui.dat.help_demos', null, "<strong>Demo datasets</strong>: <em>Add</em> puts sample data alongside yours and <em>Remove demo data</em> takes it out again. <em>Replace all</em> swaps everything for the demo.")}</li>
          <li>${flMsg('ui.dat.help_backups', { p0: backupsLine }, "<strong>Backups</strong>: {{p0}}")}</li>
          <li>${flMsg('ui.dat.help_restore', null, "<strong>Restore previous data</strong>: before any replace or wipe, TTLab saves a snapshot. The blue <em>Undo</em> card puts it back.")}</li>
          <li>${flMsg('ui.dat.help_danger', { p0: here, p1: cloud ? ', for everyone in it' : '', p2: wipeLine }, "<strong>Danger zone</strong>: <em>Import JSON</em> replaces everything {{p0}} with a backup file{{p1}}. {{p2}}")}</li>
          ${cloud ? flMsg('ui.dat.help_cloud_publish', null, "<li>Imports, restores and demo loads publish to the cloud by themselves; there is no separate publish step.</li>") : ''}
        </ul>
        ${localNote}
      </div>
    </details>`;
}

// True when the active cloud workspace belongs to someone else (you're a member,
// not the owner). Destructive WHOLE-workspace ops (wipe-all, publish-overwrite)
// are blocked then — a member must not be able to nuke or overwrite the owner's
// shared workspace for everyone. (Per-record edits remain allowed — flat access.)
function _isMemberOfOthersWorkspace() {
  try {
    if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.getCurrentUser === 'function') {
      const u = window.__pro.getCurrentUser();
      return !!(u && u.workspaceId && u.role && u.role !== 'owner');
    }
  } catch (_) {}
  return false;
}

// PREFERENCES — app-level settings that aren't data management (lives in its
// own Settings tab so it's not buried among Import/Export/Demo/Danger cards).
  // Built-in textures, layered OVER the ground colour (and under an uploaded
  // photo). Drawn with CSS gradients / an inline SVG rather than asset files so
  // they cost nothing to ship, scale at any zoom, and tint themselves against
  // whatever ground is chosen — the ink is a translucent slate, so a texture
  // reads the same on Paper as on Clay.
// [id, name, image]
// Full-bleed abstract presets, drawn as CSS mesh gradients rather than shipped
// images: no asset weight, no resolution ceiling, and they resize with the
// window instead of being cropped. Each is a few soft radial blobs over a base
// wash — the blobs are placed by percentage, so the composition holds at any
// aspect ratio instead of falling apart on an ultrawide.
// They are OPAQUE, so they replace the ground colour rather than tint it; the
// colour still governs whenever the preset is None.
const BG_TEXTURES = [
  ['none', 'None', 'none'],
  ['rainbow', 'Rainbow',
   'radial-gradient(at 12% 18%, #ffd1dc 0px, transparent 55%),' +
   'radial-gradient(at 82% 12%, #ffe9b8 0px, transparent 52%),' +
   'radial-gradient(at 88% 78%, #bfe3ff 0px, transparent 55%),' +
   'radial-gradient(at 18% 88%, #c9f7d4 0px, transparent 52%),' +
   'radial-gradient(at 50% 50%, #e9d5ff 0px, transparent 60%),' +
   'linear-gradient(#fdfdff, #fdfdff)'],
  ['aurora', 'Aurora',
   'radial-gradient(at 20% 25%, #b9f5e1 0px, transparent 55%),' +
   'radial-gradient(at 75% 15%, #cbb6ff 0px, transparent 50%),' +
   'radial-gradient(at 60% 85%, #a8e6ff 0px, transparent 55%),' +
   'linear-gradient(160deg, #f4fbff, #eef2ff)'],
  ['sunset', 'Sunset',
   'radial-gradient(at 15% 85%, #ffd0a8 0px, transparent 55%),' +
   'radial-gradient(at 85% 20%, #ffc0d3 0px, transparent 55%),' +
   'radial-gradient(at 45% 45%, #ffe8c9 0px, transparent 60%),' +
   'linear-gradient(150deg, #fff6ef, #ffeef4)'],
  ['ocean', 'Ocean',
   'radial-gradient(at 22% 20%, #bfe6ff 0px, transparent 55%),' +
   'radial-gradient(at 80% 65%, #b3f0e4 0px, transparent 55%),' +
   'radial-gradient(at 55% 95%, #cfe0ff 0px, transparent 50%),' +
   'linear-gradient(165deg, #f2fbff, #eef6ff)'],
  ['blossom', 'Blossom',
   'radial-gradient(at 25% 30%, #ffd8e8 0px, transparent 55%),' +
   'radial-gradient(at 78% 25%, #ffe6cc 0px, transparent 52%),' +
   'radial-gradient(at 60% 88%, #e6d9ff 0px, transparent 55%),' +
   'linear-gradient(150deg, #fff7fa, #fdf4ff)'],
  ['moss', 'Moss',
   'radial-gradient(at 18% 22%, #d8f0c8 0px, transparent 55%),' +
   'radial-gradient(at 82% 30%, #cdeede 0px, transparent 52%),' +
   'radial-gradient(at 50% 90%, #eef3cd 0px, transparent 55%),' +
   'linear-gradient(160deg, #f7fcf2, #f1f8f4)'],
  // Rendered glass (Dan, 20 Dec 2026; our own renders, ~/Projects/glass-wallpaper): a picture per color mode, then the
  // small one for its swatch. Only the chosen one, in the mode on screen, is ever loaded. Full paths, so stamp-cache sees them.
  ['ribbed', 'Ribbed', 'url("/icns-svg/backgrounds/ribbed-light.webp?v=6b0cbbb38d")', 'url("/icns-svg/backgrounds/ribbed-dark.webp?v=29e8cb9aea")', 'center/cover url("/icns-svg/backgrounds/ribbed-light-s.webp?v=8f1c4722ad")', 'center/cover url("/icns-svg/backgrounds/ribbed-dark-s.webp?v=70741e7863")'],
  ['amber', 'Amber', 'url("/icns-svg/backgrounds/amber-light.webp?v=345e9f42f9")', 'url("/icns-svg/backgrounds/amber-dark.webp?v=0485fab29d")', 'center/cover url("/icns-svg/backgrounds/amber-light-s.webp?v=a3633ceda9")', 'center/cover url("/icns-svg/backgrounds/amber-dark-s.webp?v=16f219c25b")'],
  ['ribbon', 'Ribbon', 'url("/icns-svg/backgrounds/ribbon-light.webp?v=9b37e7f8c0")', 'url("/icns-svg/backgrounds/ribbon-dark.webp?v=a69aa0736b")', 'center/cover url("/icns-svg/backgrounds/ribbon-light-s.webp?v=8f32af05c0")', 'center/cover url("/icns-svg/backgrounds/ribbon-dark-s.webp?v=fb08d2a58a")'],
  ['flask', 'Flask', 'url("/icns-svg/backgrounds/flask-light.webp?v=6d2c652b7f")', 'url("/icns-svg/backgrounds/flask-dark.webp?v=2c7126e37b")', 'center/cover url("/icns-svg/backgrounds/flask-light-s.webp?v=e9217308a3")', 'center/cover url("/icns-svg/backgrounds/flask-dark-s.webp?v=ffa2b9bbdc")'],
  ['folded', 'Folded', 'url("/icns-svg/backgrounds/folded-light.webp?v=432be81386")', 'url("/icns-svg/backgrounds/folded-dark.webp?v=2b2d761e0a")', 'center/cover url("/icns-svg/backgrounds/folded-light-s.webp?v=019865b888")', 'center/cover url("/icns-svg/backgrounds/folded-dark-s.webp?v=06b7ffa7a3")'],
  ['loops', 'Loops', 'url("/icns-svg/backgrounds/loops-light.webp?v=1bf6a83c74")', 'url("/icns-svg/backgrounds/loops-dark.webp?v=aa63a9f996")', 'center/cover url("/icns-svg/backgrounds/loops-light-s.webp?v=b8bacc2fa3")', 'center/cover url("/icns-svg/backgrounds/loops-dark-s.webp?v=5364af18ed")'],
  ['drops', 'Drops', 'url("/icns-svg/backgrounds/drops-light.webp?v=813e7c694d")', 'url("/icns-svg/backgrounds/drops-dark.webp?v=5f8ef255cb")', 'center/cover url("/icns-svg/backgrounds/drops-light-s.webp?v=52ea2561eb")', 'center/cover url("/icns-svg/backgrounds/drops-dark-s.webp?v=6dda6a0533")'],
  ['coil', 'Coil', 'url("/icns-svg/backgrounds/coil-light.webp?v=e7a6a6f55f")', 'url("/icns-svg/backgrounds/coil-dark.webp?v=a6047b7d75")', 'center/cover url("/icns-svg/backgrounds/coil-light-s.webp?v=c8d91e0fbe")', 'center/cover url("/icns-svg/backgrounds/coil-dark-s.webp?v=edff38b006")'],
];
// What a preset looks like in Dark: its own dark picture, or its gradient in deep tones.
function flTextureDark(t) { return t[3] || flDarkCss(t[2]); }
function flTextureDef(id) {
  for (var i = 0; i < BG_TEXTURES.length; i++) if (BG_TEXTURES[i][0] === id) return BG_TEXTURES[i];
  return BG_TEXTURES[0];
  }
// ============================================================
// LAB DEFAULTS (Settings) — workspace-wide rules, split out of Preferences so
// "does this affect my team?" answers itself: Preferences = just you; Lab
// defaults = everyone in the workspace (synced via the workspace settings blob).
// Viewers (Pro shared workspace) see them read-only.
// ============================================================
// The workspace's "Made with TTLab" mark on saved images and prints (0191, settings.edit; Pro and Team only).
function setExportMark(on) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  if (typeof db === 'undefined' || !db) return;
  db.exportMark = !!on;
  if (typeof saveDB === 'function') saveDB();
  try { if (window.__pro && typeof window.__pro.onSettingsChanged === 'function') window.__pro.onSettingsChanged(); } catch (_) {}
}
// The report letterhead (0205, settings.edit; Pro and Team): the company's logo and name at the top of every report.
// The logo is kept small (fits 360 × 120 px, PNG) so the workspace settings stay light.
function setReportBrand(patch) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  if (typeof db === 'undefined' || !db) return;
  const cur = (db.reportBrand && typeof db.reportBrand === 'object') ? db.reportBrand : {};
  const next = { ...cur, ...(patch || {}) };
  next.name = String(next.name || '').trim().slice(0, 80);
  Object.keys(next).forEach(k => { if (!next[k]) delete next[k]; });
  db.reportBrand = next;
  if (typeof saveDB === 'function') saveDB();
  try { if (window.__pro && typeof window.__pro.onSettingsChanged === 'function') window.__pro.onSettingsChanged(); } catch (_) {}
}
// The letterhead card's small report preview: the company name as it's typed. With no logo, a name takes the
// TTLab mark's place.
function flLdBrandPreview(v) {
  const el = document.querySelector('#report-brand-card .fl-ld-doc-org');
  if (el) el.textContent = String(v || '').slice(0, 80);
  const mark = document.querySelector('#report-brand-card .fl-ld-doc-mark');
  if (mark) mark.hidden = !!String(v || '').trim();
}
function flReportBrandLogo(input) {
  const file = input && input.files && input.files[0];
  if (input) input.value = '';
  if (!file) return;
  if (!/^image\/(png|jpeg|webp|svg\+xml|gif)$/.test(file.type)) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.5d16a65909", { defaultValue: "Pick a PNG, JPG, WebP or SVG image." }) : ('Pick a PNG, JPG, WebP or SVG image.'))); return; }
  const url = URL.createObjectURL(file), img = new Image();
  img.onload = () => {
    try {
      const w0 = img.naturalWidth || 360, h0 = img.naturalHeight || 120;
      const k = Math.min(1, 360 / w0, 120 / h0), w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      setReportBrand({ logo: c.toDataURL('image/png') });
      renderLabDefaultsView();
    } catch (e) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.dec52a0097", { defaultValue: "Couldn’t read that image." }) : ('Couldn\u2019t read that image.'))); }
    URL.revokeObjectURL(url);
  };
  img.onerror = () => { URL.revokeObjectURL(url); if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.dec52a0097", { defaultValue: "Couldn’t read that image." }) : ('Couldn\u2019t read that image.'))); };
  img.src = url;
}
// Local storage (Free, signed out, or a cloud account on its local workspace, as an IT admin's own app is): nobody else
// shares these rules, so the banner says so (Jun, 13 Nov: Ivy's page read "Applies to everyone in this workspace").
function _ldLocal() {
  try {
    if (typeof flIsLocalMode === 'function' && flIsLocalMode()) return true;
    const u = window.__pro && typeof window.__pro.getCurrentUser === 'function' ? window.__pro.getCurrentUser() : null;
    return !(u && u.workspaceId);
  } catch (_) { return true; }
}
function renderLabDefaultsView(target) {
  const el = document.getElementById(target || 'settings-labdefaults-content');
  if (!el) return;
  const ro = !!(document.body && document.body.classList.contains('fv-viewer'));
  // 0190 (Jun, 23 Oct): each card by role on Team. Default shelf life and lot consumption need settings.edit (Owner,
  // Lab manager), custom units library.edit (also Formulators); the server refuses the rest (fl_ws_settings_guard).
  // The Settings page sits in the modal layer, which the role gate's greying skips, so this page says it itself.
  const _gate = (typeof window !== 'undefined' && window.FL_ROLE_GATE && Array.isArray(window.flMyCaps)) ? window.FL_ROLE_GATE : null;
  const _miss = cap => (_gate ? _gate.missing(window.flMyCaps, [cap]) : null);
  const roS = ro || !!_miss('settings.edit'), roL = ro || !!_miss('library.edit');
  const _who = () => { const r = _gate && _gate.roleName(window.flMyCaps); return r ? flMsg('ui.dat.role_named', { p0: esc(r) }, "your role ({{p0}})") : flMsg('ui.dat.role', null, "your role"); };
  const dis = roS ? ' disabled' : '';
  const _cu = (typeof db !== 'undefined' && db && db.customUnits) ? db.customUnits : {};
  const _cuNames = Object.keys(_cu).sort((a, b) => a.localeCompare(b));
  const _dimLabel = { mass: flMsg('ui.dat.dim_mass', null, "mass"), volume: flMsg('ui.dat.dim_volume', null, "volume"), length: flMsg('ui.dat.dim_length', null, "length"), count: flMsg('ui.proj.axis_count', null, "count"), other: flMsg('ui.dat.dim_other', null, "other") };
  // Base unit per dimension — matches the Define-unit modal (kg / L / m).
  const _baseUnit = { mass: 'kg', volume: 'L', length: 'm' };
  const customUnitsCard = `
    <div class="card" style="max-width:900px;margin-top:18px">
      <div class="card-header" style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <h2 style="font-size:14px">${flMsg('ui.dat.custom_units', null, "Custom units")}</h2>
        <button class="btn btn-secondary btn-sm" onclick="openDefineUnitModal('', function(){ renderLabDefaultsView(); })">${flMsg('ui.dat.add_unit', null, "+ Add unit")}</button>
      </div>
      <div class="card-body" style="padding:${_cuNames.length ? '10px 18px 14px' : '18px'}">
        <p style="color:var(--text-muted);font-size:12.5px;margin:0;line-height:1.5">${_cuNames.length ? flMsg('ui.dat.cu_explain', null, "Units you've defined for costs, amounts, and density. Removing one keeps the label on existing records but drops it from pickers and conversions.") : flMsg('ui.dat.cu_empty', null, "No custom units yet. Add one from any unit dropdown (“Define a new unit”) or with “+ Add unit”.")}</p>
        ${_cuNames.map(function (nm) {
          const def = _cu[nm] || {};
          const _bu = _baseUnit[def.dimension] || flMsg('ui.rea.pair.base', null, "base");
          const factor = def.factorToBase != null ? ` · 1 ${esc(nm)} = ${def.factorToBase} ${_bu}` : '';
          return `<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--border);margin-top:8px">
            <span style="font-family:ui-monospace,monospace;font-weight:600;font-size:13px">${esc(nm)}</span>
            <span style="color:var(--text-muted);font-size:12px">${esc(_dimLabel[def.dimension] || def.dimension || '—')}${factor}</span>
            <span style="flex:1"></span>
            <button class="btn btn-danger btn-sm btn-mini" title="${flMsg('ui.dat.cu_rm_tip', null, "Remove this custom unit")}" onclick="_prefsDeleteUnit(decodeURIComponent('${encodeURIComponent(nm)}'))" style="padding:3px 9px">${flMsg('ui.dat.cu_rm_btn', null, "✕ Remove")}</button>
          </div>`;
        }).join('')}
      </div>
    </div>`;
  const stab = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.3cc09cc0ce", { defaultValue: "<div class=\"card\" id=\"default-shelf-life-card\" style=\"max-width:900px;margin-top:18px\"> <div class=\"card-header\"><h2 style=\"font-size:14px\">Default target shelf life</h2></div> <div class=\"card-body\" style=\"padding:18px\"> <p style=\"color:var(--text-muted);font-size:13px;margin-bottom:14px;line-height:1.5\" data-tip=\"Stability & Trends: short when the trend crosses spec before the target, marginal when only its 95% bound does. Blank: judged by time left.\"> For formulas without their own target. Used by Stability &amp; Trends. </p> <label style=\"display:inline-flex;align-items:center;gap:8px;font-size:13px\"> <input type=\"number\" min=\"0\" step=\"any\" value=\"{{p0}}\" placeholder=\"e.g. 24\" onchange=\"setDefaultShelfLife(this.value);if(typeof toast==='function')toast(this.value ? 'Default target shelf life set to ' + this.value + ' months.' : 'Default target shelf life cleared.')\" style=\"width:110px;padding:7px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px\" aria-label=\"Default target shelf life in months\" /> months </label> </div> </div>", p0: (typeof db !== 'undefined' && db && db.defaultShelfLifeMonths) || '' }) : (`
    <div class="card" id="default-shelf-life-card" style="max-width:900px;margin-top:18px">
      <div class="card-header"><h2 style="font-size:14px">Default target shelf life</h2></div>
      <div class="card-body" style="padding:18px">
        <p style="color:var(--text-muted);font-size:13px;margin-bottom:14px;line-height:1.5"
           data-tip="Stability & Trends: short when the trend crosses spec before the target, marginal when only its 95% bound does. Blank: judged by time left.">
          For formulas without their own target. Used by Stability &amp; Trends.
        </p>
        <label style="display:inline-flex;align-items:center;gap:8px;font-size:13px">
          <input type="number" min="0" step="any" value="${(typeof db !== 'undefined' && db && db.defaultShelfLifeMonths) || ''}" placeholder="e.g. 24"
                 onchange="setDefaultShelfLife(this.value);if(typeof toast==='function')toast(this.value ? 'Default target shelf life set to ' + this.value + ' months.' : 'Default target shelf life cleared.')"
                 style="width:110px;padding:7px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px" aria-label="Default target shelf life in months" />
          months
        </label>
      </div>
    </div>`));
  const roCustom = roL ? customUnitsCard.replace(/<button class="btn btn-(secondary|danger) btn-sm"/g, '<button disabled class="btn btn-$1 btn-sm"') : customUnitsCard;
  const strat = (typeof _lotStrategy === 'function') ? _lotStrategy() : ((db && db.lotStrategy) || 'fefo');
  const stratOpt = (v, l, t) => `<button class="asm-toggle${strat === v ? ' on' : ''}" aria-pressed="${strat === v}"${dis} title="${esc(t)}" onclick="setLotStrategy('${v}');renderLabDefaultsView()">${esc(l)}</button>`;
  // Which label a formula assumes (Jun, 17 Dec). A lab is usually in one industry, so this is the workspace default;
  // each formula can still say otherwise, and Auto works it out from the ingredients.
  const lk = (typeof flLabelKindDefault === 'function') ? flLabelKindDefault() : 'auto';
  const lkOpt = (v, l, t) => `<button class="asm-toggle${lk === v ? ' on' : ''}" aria-pressed="${lk === v}"${dis} title="${esc(t)}" onclick="setLabelKindDefault('${v}');renderLabDefaultsView()">${l}</button>`;
  const labelCard = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.bd5237393b", { defaultValue: "<div class=\"card\" id=\"label-kind-card\" style=\"max-width:900px;margin-top:18px\"> <div class=\"card-header\"><h2 style=\"font-size:14px\">Default label</h2></div> <div class=\"card-body\" style=\"padding:18px\"> <p style=\"color:var(--text-muted);font-size:13px;margin:0 0 12px;line-height:1.5\">Which label a formula shows, unless it says otherwise.</p> <div class=\"asm-toggle-group\" style=\"display:inline-flex\"> {{p0}} {{p1}} {{p2}} {{p3}} </div> </div> </div>", p0: lkOpt('auto', flMsg('ui.frg.label_auto'), flMsg('ui.dat.lk_auto_tip', null, "Work it out from the ingredients: nutrition for a food, INCI for a cosmetic")), p1: lkOpt('food', flMsg('ui.frg.label_food'), flMsg('ui.dat.lk_food_tip', null, "Food and supplement labs")), p2: lkOpt('inci', flMsg('ui.dat.lk_inci', null, "INCI"), flMsg('ui.dat.lk_inci_tip', null, "Cosmetic and personal care labs")), p3: lkOpt('none', flMsg('ui.common.none'), flMsg('ui.dat.lk_none_tip', null, "Industrial labs: no consumer label")) }) : (`
    <div class="card" id="label-kind-card" style="max-width:900px;margin-top:18px">
      <div class="card-header"><h2 style="font-size:14px">Default label</h2></div>
      <div class="card-body" style="padding:18px">
        <p style="color:var(--text-muted);font-size:13px;margin:0 0 12px;line-height:1.5">Which label a formula shows, unless it says otherwise.</p>
        <div class="asm-toggle-group" style="display:inline-flex">
          ${lkOpt('auto', flMsg('ui.frg.label_auto'), flMsg('ui.dat.lk_auto_tip', null, "Work it out from the ingredients: nutrition for a food, INCI for a cosmetic"))}
          ${lkOpt('food', flMsg('ui.frg.label_food'), flMsg('ui.dat.lk_food_tip', null, "Food and supplement labs"))}
          ${lkOpt('inci', flMsg('ui.dat.lk_inci', null, "INCI"), flMsg('ui.dat.lk_inci_tip', null, "Cosmetic and personal care labs"))}
          ${lkOpt('none', flMsg('ui.common.none'), flMsg('ui.dat.lk_none_tip', null, "Industrial labs: no consumer label"))}
        </div>
      </div>
    </div>`));
  const lotCard = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.b983fb0803", { defaultValue: "<div class=\"card\" id=\"lot-strategy-card\" style=\"max-width:900px;margin-top:18px\"> <div class=\"card-header\"><h2 style=\"font-size:14px\">Lot consumption</h2></div> <div class=\"card-body\" style=\"padding:18px\"> <p style=\"color:var(--text-muted);font-size:13px;margin:0 0 12px;line-height:1.5\">How batch and sample consumption draws from an ingredient's lots in Inventory.</p> <div class=\"asm-toggle-group\" style=\"display:inline-flex\"> {{p0}} {{p1}} {{p2}} </div> </div> </div>", p0: stratOpt('fefo', flMsg('ui.dat.strat_fefo', null, "FEFO"), flMsg('ui.dat.strat_fefo_tip', null, "First expired, first out: use the lot that expires soonest (least waste)")), p1: stratOpt('fifo', flMsg('ui.dat.strat_fifo', null, "FIFO"), flMsg('ui.dat.strat_fifo_tip', null, "First in, first out: use the oldest received lot")), p2: stratOpt('off', flMsg('ui.rpt.mixture_off'), flMsg('ui.dat.strat_off_tip', null, "No automatic lot draw: consumption is not taken from lots")) }) : (`
    <div class="card" id="lot-strategy-card" style="max-width:900px;margin-top:18px">
      <div class="card-header"><h2 style="font-size:14px">Lot consumption</h2></div>
      <div class="card-body" style="padding:18px">
        <p style="color:var(--text-muted);font-size:13px;margin:0 0 12px;line-height:1.5">How batch and sample consumption draws from an ingredient's lots in Inventory.</p>
        <div class="asm-toggle-group" style="display:inline-flex">
          ${stratOpt('fefo', flMsg('ui.dat.strat_fefo', null, "FEFO"), flMsg('ui.dat.strat_fefo_tip', null, "First expired, first out: use the lot that expires soonest (least waste)"))}
          ${stratOpt('fifo', flMsg('ui.dat.strat_fifo', null, "FIFO"), flMsg('ui.dat.strat_fifo_tip', null, "First in, first out: use the oldest received lot"))}
          ${stratOpt('off', flMsg('ui.rpt.mixture_off'), flMsg('ui.dat.strat_off_tip', null, "No automatic lot draw: consumption is not taken from lots"))}
        </div>
      </div>
    </div>`));
  // "Made with TTLab" on saved images and prints: Pro and Team choose (settings.edit); Free and Local always show it.
  const paid = (typeof hasFeature !== 'function' || hasFeature('export.hideMark')) && !(typeof flIsLocalMode === 'function' && flIsLocalMode());
  const markOn = !(typeof db !== 'undefined' && db && db.exportMark === false);
  const markOpt = (v, l) => `<button class="asm-toggle${markOn === v ? ' on' : ''}" aria-pressed="${markOn === v}"${dis} onclick="setExportMark(${v});renderLabDefaultsView()">${l}</button>`;
  const markCard = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.bf327d3d3a", { defaultValue: "<div class=\"card\" id=\"export-mark-card\" style=\"max-width:900px;margin-top:18px\"> <div class=\"card-header\"><h2 style=\"font-size:14px\">TTLab mark on exports</h2></div> <div class=\"card-body\" style=\"padding:18px\"> <p style=\"color:var(--text-muted);font-size:13px;margin:0 0 12px;line-height:1.5\">A small \"Made with TTLab\" in the corner of saved plot images and prints.</p> <div class=\"fl-ld-plot{{p0}}\" aria-hidden=\"true\"> <div class=\"fl-ld-plot-bars\"><i style=\"height:42%\"></i><i style=\"height:68%\"></i><i style=\"height:55%\"></i><i style=\"height:86%\"></i><i style=\"height:36%\"></i><i style=\"height:62%\"></i></div> <div class=\"fl-ld-plot-mark\"><img src=\"/icns-svg/formlab-logos/favicon-blue.png?v=e7260577ac\" alt=\"\">Made with TTLab</div> </div> {{p1}} </div> </div>", p0: markOn ? '' : ' is-off', p1: paid
          ? `<div class="asm-toggle-group" style="display:inline-flex">${markOpt(true, flMsg('ui.dat.mark_shown', null, "Shown"))}${markOpt(false, flMsg('ui.dat.mark_hidden', null, "Hidden"))}</div>`
          : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.ad1cb48270", { defaultValue: "<button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"proUpsell('export.hideMark')\">Hide it <span class=\"fl-pro\" aria-hidden=\"true\"></span></button>" }) : (`<button type="button" class="btn btn-secondary btn-sm" onclick="proUpsell('export.hideMark')">Hide it <span class="fl-pro" aria-hidden="true"></span></button>`)) }) : (`
    <div class="card" id="export-mark-card" style="max-width:900px;margin-top:18px">
      <div class="card-header"><h2 style="font-size:14px">TTLab mark on exports</h2></div>
      <div class="card-body" style="padding:18px">
        <p style="color:var(--text-muted);font-size:13px;margin:0 0 12px;line-height:1.5">A small "Made with TTLab" in the corner of saved plot images and prints.</p>
        <div class="fl-ld-plot${markOn ? '' : ' is-off'}" aria-hidden="true">
          <div class="fl-ld-plot-bars"><i style="height:42%"></i><i style="height:68%"></i><i style="height:55%"></i><i style="height:86%"></i><i style="height:36%"></i><i style="height:62%"></i></div>
          <div class="fl-ld-plot-mark"><img src="/icns-svg/formlab-logos/favicon-blue.png?v=e7260577ac" alt="">Made with TTLab</div>
        </div>
        ${paid
          ? `<div class="asm-toggle-group" style="display:inline-flex">${markOpt(true, flMsg('ui.dat.mark_shown', null, "Shown"))}${markOpt(false, flMsg('ui.dat.mark_hidden', null, "Hidden"))}</div>`
          : `<button type="button" class="btn btn-secondary btn-sm" onclick="proUpsell('export.hideMark')">Hide it <span class="fl-pro" aria-hidden="true"></span></button>`}
      </div>
    </div>`));
  // The report letterhead: Pro and Team (settings.edit); Free sees what it is and the Pro badge.
  const rb = (typeof db !== 'undefined' && db && db.reportBrand) || {};
  const rbPaid = (typeof hasFeature !== 'function' || hasFeature('export.brandedReport'));
  const rbLogo = rb.logo && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(rb.logo) ? rb.logo : '';
  const brandCard = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.37babd7c7f", { defaultValue: "<div class=\"card\" id=\"report-brand-card\" style=\"max-width:900px;margin-top:18px\"> <div class=\"card-header\"><h2 style=\"font-size:14px\">Report letterhead</h2></div> <div class=\"card-body\" style=\"padding:18px\"> <p style=\"color:var(--text-muted);font-size:13px;margin:0 0 12px;line-height:1.5\">Your logo and company name at the top of reports.</p> {{p0}} </div> </div>", p0: rbPaid ? `<div class="fl-ld-brand">
          <div class="fl-ld-brand-ctl">
            <label class="btn btn-secondary btn-sm${roS ? ' disabled' : ''}">${rb.logo ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.1a3f03e0ba", { defaultValue: "Change logo" }) : ('Change logo')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.8057537f15", { defaultValue: "Upload logo" }) : ('Upload logo'))}<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden${dis} onchange="flReportBrandLogo(this)"></label>
            ${rb.logo ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.2a79a76941", { defaultValue: "<button type=\"button\" class=\"btn btn-ghost btn-sm\"{{p0}} onclick=\"setReportBrand({ logo: '' });renderLabDefaultsView()\">Remove</button>", p0: dis }) : (`<button type="button" class="btn btn-ghost btn-sm"${dis} onclick="setReportBrand({ logo: '' });renderLabDefaultsView()">Remove</button>`)) : ''}
            <input type="text" class="form-control" maxlength="80" placeholder="${flMsg('ui.tt.company_name')}"${dis} value="${esc(rb.name || '')}" oninput="flLdBrandPreview(this.value)" onchange="setReportBrand({ name: this.value })">
          </div>
          <div class="fl-ld-doc" aria-hidden="true">
            <div class="fl-ld-doc-head">${rbLogo ? `<img src="${esc(rbLogo)}" alt="">` : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.7bbe28ec6d", { defaultValue: "<span class=\"fl-ld-doc-mark\"{{p0}}>{{p1}}TTLab</span>", p0: rb.name ? ' hidden' : '', p1: typeof _REPORT_LOGO === 'string' ? _REPORT_LOGO.replace('width="20" height="20"', 'width="11" height="11"') : '' }) : (`<span class="fl-ld-doc-mark"${rb.name ? ' hidden' : ''}>${typeof _REPORT_LOGO === 'string' ? _REPORT_LOGO.replace('width="20" height="20"', 'width="11" height="11"') : ''}TTLab</span>`))}<span class="fl-ld-doc-org${rbLogo ? '' : ' fl-ld-doc-solo'}">${esc(rb.name || '')}</span></div>
            <i class="k"></i><i class="t"></i><i class="m"></i><i class="r"></i><i class="l"></i><i class="l s"></i>
          </div>
        </div>`
          : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.0606dbac95", { defaultValue: "<button type=\"button\" class=\"btn btn-secondary btn-sm\" onclick=\"proUpsell('export.brandedReport')\">Add your logo <span class=\"fl-pro\" aria-hidden=\"true\"></span></button>" }) : (`<button type="button" class="btn btn-secondary btn-sm" onclick="proUpsell('export.brandedReport')">Add your logo <span class="fl-pro" aria-hidden="true"></span></button>`)) }) : (`
    <div class="card" id="report-brand-card" style="max-width:900px;margin-top:18px">
      <div class="card-header"><h2 style="font-size:14px">Report letterhead</h2></div>
      <div class="card-body" style="padding:18px">
        <p style="color:var(--text-muted);font-size:13px;margin:0 0 12px;line-height:1.5">Your logo and company name at the top of reports.</p>
        ${rbPaid ? `<div class="fl-ld-brand">
          <div class="fl-ld-brand-ctl">
            <label class="btn btn-secondary btn-sm${roS ? ' disabled' : ''}">${rb.logo ? 'Change logo' : 'Upload logo'}<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden${dis} onchange="flReportBrandLogo(this)"></label>
            ${rb.logo ? `<button type="button" class="btn btn-ghost btn-sm"${dis} onclick="setReportBrand({ logo: '' });renderLabDefaultsView()">Remove</button>` : ''}
            <input type="text" class="form-control" maxlength="80" placeholder="${flMsg('ui.tt.company_name')}"${dis} value="${esc(rb.name || '')}" oninput="flLdBrandPreview(this.value)" onchange="setReportBrand({ name: this.value })">
          </div>
          <div class="fl-ld-doc" aria-hidden="true">
            <div class="fl-ld-doc-head">${rbLogo ? `<img src="${esc(rbLogo)}" alt="">` : `<span class="fl-ld-doc-mark"${rb.name ? ' hidden' : ''}>${typeof _REPORT_LOGO === 'string' ? _REPORT_LOGO.replace('width="20" height="20"', 'width="11" height="11"') : ''}TTLab</span>`}<span class="fl-ld-doc-org${rbLogo ? '' : ' fl-ld-doc-solo'}">${esc(rb.name || '')}</span></div>
            <i class="k"></i><i class="t"></i><i class="m"></i><i class="r"></i><i class="l"></i><i class="l s"></i>
          </div>
        </div>`
          : `<button type="button" class="btn btn-secondary btn-sm" onclick="proUpsell('export.brandedReport')">Add your logo <span class="fl-pro" aria-hidden="true"></span></button>`}
      </div>
    </div>`));
  el.innerHTML = `
    <div style="max-width:900px;padding:10px 14px;border:1px solid var(--dk-blue-line, #bfdbfe);background:var(--dk-blue-bg, #eff6ff);border-radius:8px;font-size:12.5px;color:var(--dk-blue-fg, #1e3a8a);line-height:1.5">
      ${_ldLocal() ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.5a0c63eb01", { defaultValue: "<strong>On this device only.</strong> These lab rules apply to Local storage in this browser, not to any shared workspace" }) : ('<strong>On this device only.</strong> These lab rules apply to Local storage in this browser, not to any shared workspace'))
        : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.466e51394d", { defaultValue: "<strong>Applies to everyone in this workspace.</strong> These are shared lab rules{{p0}}", p0: ro ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.895fd13f46", { defaultValue: "— as a Viewer you can see them but not change them" }) : (' — as a Viewer you can see them but not change them'))
        : roS ? ` — ${_who()} ${roL ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.8f8d83f92d", { defaultValue: "can see them but not change them: a lab manager or the workspace owner does" }) : ('can see them but not change them: a lab manager or the workspace owner does')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.2da0254d4e", { defaultValue: "can change the custom units; a lab manager or the workspace owner changes the rest" }) : ('can change the custom units; a lab manager or the workspace owner changes the rest'))}` : '' }) : (`<strong>Applies to everyone in this workspace.</strong> These are shared lab rules${ro ? ' — as a Viewer you can see them but not change them'
        : roS ? ` — ${_who()} ${roL ? 'can see them but not change them: a lab manager or the workspace owner does' : 'can change the custom units; a lab manager or the workspace owner changes the rest'}` : ''}`))}.
    </div>
    <div class="fl-ld-row fl-ld-pair">
      ${_ldTile(roS ? stab.replace(/<input /, '<input disabled ') : stab)}
      ${_ldTile(lotCard)}
      ${_ldTile(labelCard)}
      ${_ldTile(brandCard)}
      ${_ldTile(markCard)}
      ${_ldTile(roCustom)}
    </div>`;
}
// Lab defaults layout (Jun, 24 Oct): the one-control cards side by side, the growing Custom units list full width below.
function _ldTile(html) { return html.replace(/style="max-width:900px(;margin-top:18px)?"/, 'style="margin:0"'); }

function renderPrefsView(target) {
  const el = document.getElementById(target || 'settings-prefs-content');
  if (!el) return;
  const curs = (typeof COST_CURRENCIES !== 'undefined' ? COST_CURRENCIES : [{ code: 'USD', symbol: '$', label: flMsg('ui.cost.ccy_usd') }]);
  // Double-click-to-open speed — a global (per-device) interaction preference.
  const _dblMs = (typeof lsDblclickMs === 'function') ? lsDblclickMs() : 400;
  // Preferences are grouped into labeled sections so related controls sit
  // together and the page scans top-to-bottom: the visual settings people
  // tweak most (Appearance) first, behavior next, data formats after, and the
  // static Language tip last. `first` trims the top margin of the leading one.
  // A card whose header folds it (2026-10-09: Theme, Language). Same remembered state and
  // animation as the Data tab's folds (dataFoldToggle, formlab_data_folds); the header shows
  // a one-line summary so a folded card still says what is set.
  const prefFoldCard = (key, title, summary, body, dfltOpen) => {
    const open = _dataFoldOpen(key, !!dfltOpen);
    return `
    <div class="card fl-card-fold" style="max-width:900px;margin-top:18px">
      <button type="button" class="card-header fl-card-fold-head${open ? ' open' : ''}" aria-expanded="${open}" onclick="dataFoldToggle(this, '${key}')">
        <span class="data-fold-chev" aria-hidden="true"></span><h2 style="font-size:14px">${title}</h2>
        <span class="fl-card-fold-sum">${summary}</span>
      </button>
      <div class="data-fold-body${open ? ' open' : ''}"><div class="data-fold-inner">${body}</div></div>
    </div>`;
  };
  const _prefLangApi = (typeof FL_I18N !== 'undefined') ? FL_I18N : (typeof window !== 'undefined' ? window.FL_I18N : null);
  const _prefLangLocales = (_prefLangApi && typeof _prefLangApi.supportedLocales === 'function') ? _prefLangApi.supportedLocales() : ['en', 'zh-CN'];
  const _prefLangName = (code) => (_prefLangApi && typeof _prefLangApi.localeName === 'function') ? _prefLangApi.localeName(code) : (code === 'zh-CN' ? '\u7b80\u4f53\u4e2d\u6587' : 'English');
  const _prefLangCurrent = (_prefLangApi && typeof _prefLangApi.getLocale === 'function') ? _prefLangApi.getLocale() : 'en';
  const _prefLangSelected = (_prefLangApi && typeof _prefLangApi.getPreference === 'function') ? _prefLangApi.getPreference() : 'auto';
  const _prefLangAuto = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("main.core.js.views.data.pref_card.option_auto", { defaultValue: "Automatic (follow browser)" }) : ('Automatic (follow browser)'));
  const _prefLangOptions = [`<option value="auto" translate="no"${_prefLangSelected === 'auto' ? ' selected' : ''}>${esc(_prefLangAuto)}</option>`].concat(_prefLangLocales.map((code) => `<option value="${esc(code)}" translate="no"${code === _prefLangSelected ? ' selected' : ''}>${esc(_prefLangName(code))}</option>`)).join('');
  const _prefLangTitle = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("main.core.js.views.data.pref_card.title", { defaultValue: "Language" }) : ('Language'));
  const _prefLangHint = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("main.core.js.views.data.pref_card.hint", { defaultValue: "When you have not chosen explicitly, TTLab follows your browser language; if the browser language is not supported, it uses the site default. Dates, times and numbers are formatted in the current interface language; IDs, names, units and chemical identifiers are always untranslated." }) : ('When you have not chosen explicitly, TTLab follows your browser language; if the browser language is not supported, it uses the site default. Dates, times and numbers are formatted in the current interface language; IDs, names, units and chemical identifiers are always untranslated.'));
  const _prefLangCurrentText = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("main.core.js.views.data.pref_card.current", { defaultValue: "Currently: {{p0}}", p0: _prefLangName(_prefLangCurrent) }) : (`Currently: ${_prefLangName(_prefLangCurrent)}`));
  const _prefLangShowFloating = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("main.core.js.views.data.pref_card.show_floating", { defaultValue: "Show floating switcher" }) : ('Show floating switcher'));
  const _prefLangBrowserFallback = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("main.core.js.views.data.pref_card.browser_fallback", { defaultValue: "Browser translation fallback" }) : ('Browser translation fallback'));
  const _prefLangNote = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("main.core.js.views.data.pref_card.untranslated_note", { defaultValue: "Some pages are still being translated. If a page is not in your language yet, you can use browser translation as a fallback; the translate guard keeps identifiers unchanged." }) : ('Some pages are still being translated. If a page is not in your language yet, you can use browser translation as a fallback; the translate guard keeps identifiers unchanged.'));
  const _prefFloatingShown = (() => { try { return localStorage.getItem('fl_i18n_toggle_hidden') !== '1'; } catch (_) { return true; } })();
  const _prefBrowserTranslate = (() => { try { return localStorage.getItem('fl_browser_translate') === 'on'; } catch (_) { return false; } })();
  const languageCard = prefFoldCard('pref-language', _prefLangTitle, _prefLangName(_prefLangCurrent), `
      <div class="card-body" style="padding:18px">
        <p style="color:var(--text-muted);font-size:12.5px;margin:0 0 12px;line-height:1.6">
          ${esc(_prefLangHint)}
        </p>
        <select id="pref-language-select" aria-label="${esc(_prefLangTitle)}" onchange="if (window.FL_I18N) { FL_I18N.setLocale(this.value); if (typeof renderPrefsView === 'function') renderPrefsView(); }" style="padding:7px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px;background:var(--dk-surface, #fff);width:auto">
          ${_prefLangOptions}
        </select>
        <p id="pref-language-current" style="color:var(--text-muted);font-size:12px;margin:10px 0 0;line-height:1.5" translate="no">
          ${esc(_prefLangCurrentText)}
        </p>
        <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin-top:12px">
          <input type="checkbox" id="pref-language-floating"${_prefFloatingShown ? ' checked' : ''} onchange="try { if (this.checked) localStorage.removeItem('fl_i18n_toggle_hidden'); else localStorage.setItem('fl_i18n_toggle_hidden', '1'); } catch (_) {} if (window.FL_I18N && typeof window.FL_I18N.setFloatingVisible === 'function') window.FL_I18N.setFloatingVisible(this.checked);">
          ${esc(_prefLangShowFloating)}
        </label>
        <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin-top:8px">
          <input type="checkbox" id="pref-language-browser-translate"${_prefBrowserTranslate ? ' checked' : ''} onchange="try { if (this.checked) localStorage.setItem('fl_browser_translate', 'on'); else localStorage.removeItem('fl_browser_translate'); } catch (_) {} if (window.FL_I18N && typeof window.FL_I18N.applyBrowserTranslate === 'function') window.FL_I18N.applyBrowserTranslate();">
          ${esc(_prefLangBrowserFallback)}
        </label>
        <p style="color:var(--text-muted);font-size:12px;margin:10px 0 0;line-height:1.5">
          ${esc(_prefLangNote)}
        </p>
      </div>`);
  // Appearance is one card that opens its own window (js/views/appearance.js; Dan, 20 Dec), then the small cards two per
  // line (Reviews when on, Double-click speed, Display currency; Jun 26 Oct), then Language.
  el.innerHTML = `
    ${typeof flAppearanceCard === 'function' ? flAppearanceCard() : ''}
    <div class="fl-ld-row fl-ld-pair">
    ${typeof flReviewOn === 'function' && flReviewOn() ? _ldTile(`
    <div class="card" style="max-width:900px;margin-top:18px" id="pref-review-email">
      <div class="card-header"><h2 style="font-size:14px">${flMsg('ui.dat.card_reviews', null, "Reviews")}</h2></div>
      <div class="card-body" style="padding:18px">
        <label class="fl-check-label" style="display:flex;align-items:flex-start;gap:10px;cursor:pointer;text-transform:none;letter-spacing:normal;font-weight:400;color:var(--text)">
          <input type="checkbox" id="pref-review-digest" disabled onchange="flSetReviewDigest(this)" style="cursor:pointer;width:15px;height:15px;margin-top:1px;flex-shrink:0">
          <span>
            <span style="font-weight:600;color:var(--text);font-size:13px">${flMsg('ui.dat.review_digest', null, "Email me a daily review summary")}</span>
            <span id="pref-review-digest-sub" style="display:block;color:var(--text-muted);font-size:12px;margin-top:3px;line-height:1.5">${flMsg('ui.dat.review_digest_sub', null, "At 7:00 your time, only on days when something waits for your review or came back to you.")}</span>
          </span>
        </label>
      </div>
    </div>`) : ''}
    ${_ldTile(`<div class="card" style="max-width:900px">
      <div class="card-header"><h2 style="font-size:14px">${flMsg('ui.dat.dbl_speed', null, "Double-click speed")}${_prefLocalTip()}</h2></div>
      <div class="card-body" style="padding:18px">
        <span style="display:block;color:var(--text-muted);font-size:12px;line-height:1.5">${flMsg('ui.dat.dbl_hint', null, "How fast a double-click opens a table row.")}</span>
        <div style="display:flex;align-items:center;gap:12px;margin-top:12px;max-width:360px">
          <span style="color:var(--text-muted);font-size:11px">${flMsg('ui.dat.dbl_fast', null, "Fast")}</span>
          <input type="range" min="100" max="1000" step="50" value="${_dblMs}" style="flex:1;cursor:pointer"
            oninput="document.getElementById('pref-dbl-label').textContent=(this.value/1000).toFixed(2)+'s'"
            onchange="lsSetDblclickMs(this.value)" title="${flMsg('ui.dat.dbl_tip', null, "Max time between two clicks to count as a double-click")}" />
          <span style="color:var(--text-muted);font-size:11px">${flMsg('ui.dat.dbl_slow', null, "Slow")}</span>
          <span id="pref-dbl-label" style="color:var(--text);font-size:12px;min-width:44px;text-align:right;font-variant-numeric:tabular-nums">${(_dblMs/1000).toFixed(2)}s</span>
        </div>
      </div>
    </div>`)}
    ${_ldTile(`<div class="card" id="display-currency-card" style="max-width:900px">
      <div class="card-header"><h2 style="font-size:14px">${flMsg('ui.dat.display_ccy', null, "Display currency")}</h2></div>
      <div class="card-body" style="padding:18px">
        <p style="color:var(--text-muted);font-size:13px;margin-bottom:14px;line-height:1.5">
          ${flMsg('ui.dat.display_ccy_hint', null, "Base currency for costs, at live rates; a formula's own currency wins.")}
        </p>
        <select onchange="_dataSetDisplayCurrency(this.value)" style="padding:7px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px;background:var(--dk-surface, #fff);width:auto">
          ${curs.map(c => `<option value="${c.code}" ${getDisplayCurrency() === c.code ? 'selected' : ''}>${c.code} ${c.symbol} — ${esc(c.label)}</option>`).join('')}
        </select>
      </div>
    </div>`)}
    </div>
    ${languageCard}
    ${_prefPrivacyCard()}`;
  if (typeof flReviewPrefsLoad === 'function') flReviewPrefsLoad();   // the review email switch's own setting (3A-5)
}

// Prefs → Custom units → ✕ Remove. Confirms (warns if the unit is still in use),
// then deletes + re-renders. deleteCustomUnit syncs the removal to the cloud.
function _prefsDeleteUnit(name) {
  if (!name) return;
  const used = (typeof customUnitUsageCount === 'function') ? customUnitUsageCount(name) : 0;
  const warn = used
    ? `<div style="margin-top:10px;padding:9px 11px;background:var(--dk-amber-bg2, #fef3c7);border:1px solid var(--dk-amber-line, #fcd34d);border-radius:6px;font-size:12.5px;line-height:1.5"><span class="fl-warn" aria-hidden="true"></span> ${used === 1 ? flMsg('ui.dat.cu_used_one', { p0: used }, "Used in <strong>{{p0}}</strong> place.") : flMsg('ui.dat.cu_used_many', { p0: used }, "Used in <strong>{{p0}}</strong> places.")} ${flMsg('ui.dat.cu_used_body', { p0: esc(name) }, "Those records keep the \u201c{{p0}}\u201d label but it won\u2019t appear in pickers or convert until you re-add it.")}</div>`
    : '';
  const syncNote = (typeof window !== 'undefined' && window.__pro) ? flMsg('ui.dat.cu_sync', null, " (syncs to your other devices)") : '';
  if (typeof confirmDataAction === 'function') {
    confirmDataAction({
      title: flMsg('ui.dat.cu_rm_title', { p0: esc(name) }, "Remove custom unit \u201c{{p0}}\u201d?"),
      message: `<p style="margin:0;font-size:13px">${flMsg('ui.dat.cu_rm_msg', { p0: syncNote }, "Removes the unit definition from your workspace{{p0}}.")}</p>${warn}`,
      confirmLabel: flMsg('ui.inst.remove'),
      danger: true,
      onConfirm: () => {
        if (typeof deleteCustomUnit === 'function') deleteCustomUnit(name);
        if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.c234c24e86", { defaultValue: "Removed unit “{{p0}}”", p0: name }) : (`Removed unit \u201c${name}\u201d`)));
        renderLabDefaultsView();
      },
    });
  } else {
    if (typeof deleteCustomUnit === 'function') deleteCustomUnit(name);
    renderLabDefaultsView();
  }
}

// Set the sidebar background colour (Preferences → Appearance). Writes the
// per-device flag the head bootstrap reads on load and applies the CSS var
// live, so the rail recolours immediately without a reload. Presets are all
// dark so the light text + white icons stay legible.
// All presets are DARK (incl. the Crimson/Amber/Gold accents — deep, low-luminance
// tones of each hue) so the rail's light text + white SVG icons stay legible.
// 'TTLab Navy' (#111827) is the default + matches the --sidebar-bg fallback.
const SB_PRESETS = [
  ['#111827','TTLab Navy'],
  ['#04050b','Midnight'],
  ['#1d1e23','Charcoal'],
  ['#781919','Crimson'],
  ['#D3AF37','Gold'],
  ['#226422','Forest'],
  ['#16264d','Navy'],
  ['#2e1f3b','Plum'],
];
// Grounds. These used to be eight near-whites (#ffffff…#f3f2f8) — correct in
// theory (the tiles are white, so a quiet ground keeps attention on content)
// but in practice indistinguishable as swatches: you picked one by tooltip.
// Now a real spread, still all light enough that dark text stays legible on
// the few surfaces that sit directly on the ground.
const BG_PRESETS = [
  ['#ffffff','Paper'],
  ['#f1f5f9','Mist'],
  ['#e7e5e4','Stone'],
  ['#dbeafe','Sky'],
  ['#ccfbf1','Mint'],
  ['#dcfce7','Sage'],
  ['#fef3c7','Butter'],
  ['#ffedd5','Peach'],
  ['#fce7f3','Blush'],
  ['#ede9fe','Lilac'],
  ['#e0e7ff','Periwinkle'],
  ['#f5e6d3','Clay'],
];
// Perceived luminance (0–1) of a #rrggbb. >0.55 ⇒ a light background that needs
// DARK text/icons (e.g. Gold) instead of the default white-on-dark.
function sidebarColorIsLight(hex) {
  var h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
  var r = parseInt(h.slice(0,2),16), g = parseInt(h.slice(2,4),16), b = parseInt(h.slice(4,6),16);
  if (isNaN(r)||isNaN(g)||isNaN(b)) return false;
  return (0.299*r + 0.587*g + 0.114*b) / 255 > 0.55;
}
// A light sidebar colour (Gold) beside the dark page (15 Nov): in Dark the rail turns a deep tone
// of it, 55% darker, with the usual light text. index.html's pre-paint script does the same sum.
function flSidebarDarkTwin(hex) { return flShadeHex(hex, 0.55); }
// Darken a hex by `amt` (0-1) — used to derive the tiled "ground" behind the
// Analyze panes from the chosen background, so the two always harmonise instead
// of needing a second swatch row.
function flShadeHex(hex, amt) {
  var h = String(hex).replace('#','');
  if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
  var r = parseInt(h.slice(0,2),16), g = parseInt(h.slice(2,4),16), b = parseInt(h.slice(4,6),16);
  if (isNaN(r)||isNaN(g)||isNaN(b)) return hex;
  var f = function (v) { return Math.max(0, Math.min(255, Math.round(v * (1 - amt)))); };
  return '#' + [f(r),f(g),f(b)].map(function (v) { return v.toString(16).padStart(2,'0'); }).join('');
}
// Dark mode and the floating background (2026-10-09). The grounds and presets are light by
// design; in Dark each one shows as a deep tone of the same hue (Sky -> deep blue, Sage ->
// deep green), so a choice made in either mode carries over instead of being dropped. A grey
// or near-white (Paper, Mist, Stone, a preset's base) is the app's own dark ground. `l` is the
// lightness: 0.1 for a ground, 0.15 for a preset's glow (it fades out under the cards).
// index.html's pre-paint script carries the same function; test/dark-floating.test.js keeps
// the two in step.
function flDarkTone(hex, l) {
  var h = String(hex).replace('#', '');
  if (h.length === 3) h = h[0]+h[0]+h[1]+h[1]+h[2]+h[2];
  var r = parseInt(h.slice(0,2),16)/255, g = parseInt(h.slice(2,4),16)/255, b = parseInt(h.slice(4,6),16)/255;
  if (isNaN(r)||isNaN(g)||isNaN(b)) return '#0f172a';
  var mx = Math.max(r,g,b), mn = Math.min(r,g,b), c = mx - mn;
  if (c < 0.06) return '#0f172a';
  var hue = mx === r ? ((g - b) / c + 6) % 6 : mx === g ? (b - r) / c + 2 : (r - g) / c + 4;
  var S = Math.min(0.5, 0.25 + c * 2.5), L = l || 0.1;
  var k = function (n) { var t = (n + hue * 2) % 12; return L - S * Math.min(L, 1 - L) * Math.max(-1, Math.min(t - 3, 9 - t, 1)); };
  return '#' + [k(0), k(8), k(4)].map(function (v) { return Math.round(v * 255).toString(16).padStart(2,'0'); }).join('');
}
function flDarkCss(css) { return String(css).replace(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g, function (m) { return flDarkTone(m, 0.15); }); }
// The ground and its dark twin (read by the dark theme's rules, so switching mode needs no JS).
function flSetGround(hex) {
  var root = document.documentElement, dk = flDarkTone(hex, 0.1);
  root.style.setProperty('--bg', hex);
  root.style.setProperty('--ground', flShadeHex(hex, 0.07));
  root.style.setProperty('--bg-dark', dk);
  root.style.setProperty('--ground-dark', flShadeHex(dk, 0.25));
}
// Sidebar appearance is ONE state with a dependency, not three loose switches:
//   Docked   → the rail is a solid edge-to-edge panel in the chosen colour.
//              Material has nothing to act on, so opaque/translucent is disabled.
//   Floating → the rail is a card, and the material choice becomes meaningful:
//              Opaque      = the chosen colour, hiding the workspace background
//              Translucent = neutral glass, showing the workspace background
//                            through it (blurred) and ignoring the colour
// A single applier derives every attribute from the stored prefs, so the setters
// can't drift out of step with each other — the earlier bug where translucency
// applied while docked came from each switch deciding on its own.
function applySidebarAppearance() {
  var root = document.documentElement;
  var dock = 'docked', trans = false, hex = '#111827', border = 'shaded';
  try {
    dock   = localStorage.getItem('formlab_sidebar_dock') || 'docked';
    trans  = localStorage.getItem('formlab_sidebar_translucent') === '1';
    hex    = localStorage.getItem('formlab_sidebar_bg') || '#111827';
    border = localStorage.getItem('formlab_sidebar_border') || 'shaded';
  } catch (_) {}
  var floating = dock === 'floating';
  // Only the non-default is stamped, and only while docked — floating defines
  // its own edge, so a saved 'line' must not leak across when the user switches.
  if (!floating && border === 'line') root.setAttribute('data-sb-border', 'line');
  else root.removeAttribute('data-sb-border');
  // The main window has its own two settings. Neither follows the sidebar: a background shows behind a docked one too.
  var lift = flPageLift(), ground = flHasGround();
  if (lift) root.setAttribute('data-page-lift', ''); else root.removeAttribute('data-page-lift');
  if (ground) root.setAttribute('data-ground', ''); else root.removeAttribute('data-ground');
  if (lift && ground) root.setAttribute('data-card-glass', ''); else root.removeAttribute('data-card-glass');
  var glass = floating && trans;              // translucency only exists afloat
  if (floating) root.setAttribute('data-sb-float', ''); else root.removeAttribute('data-sb-float');
  flApplyWorkspaceBackground(flBgOn());
  if (glass) root.setAttribute('data-sb-translucent', ''); else root.removeAttribute('data-sb-translucent');
  if (glass) {
    // Glass is light whatever colour is saved, so the rail's chrome goes dark — except in the
    // dark colour mode, where the glass is dark and its chrome stays light.
    if (typeof flIsDarkTheme === 'function' && flIsDarkTheme()) root.removeAttribute('data-sb-light');
    else root.setAttribute('data-sb-light', '');
    root.removeAttribute('data-sb-navy');
  } else {
    if (String(hex).toLowerCase() === '#111827') root.setAttribute('data-sb-navy', '');
    else root.removeAttribute('data-sb-navy');
    if (sidebarColorIsLight(hex)) root.setAttribute('data-sb-light', '');
    else root.removeAttribute('data-sb-light');
  }
  // Gold in Dark: the deep twin and light text (glass ignores the colour, so leave it be).
  var saved = null; try { saved = localStorage.getItem('formlab_sidebar_bg'); } catch (_) {}
  if (saved) {
    var dkTwin = !glass && sidebarColorIsLight(saved) && typeof flIsDarkTheme === 'function' && flIsDarkTheme();
    root.style.setProperty('--sidebar-bg', dkTwin ? flSidebarDarkTwin(saved) : saved);
    if (dkTwin) root.removeAttribute('data-sb-light');
  }
}
// ── Cards and background, kept apart from the sidebar (Dan, 20 Dec 2026) ──
// Before this, Glass restyled the whole window and a background showed only while floating. A saved choice from then keeps
// its look: with nothing saved under the new keys these two read the old rule, and the first sidebar change writes down
// what is on screen (flFreezeLook), so from there the sidebar moves alone.
function _flPref(k) { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } }
function flPageLift() {
  var p = _flPref('formlab_page_edges');
  return p ? p === 'lift' : _flPref('formlab_sidebar_dock') === 'floating' && _flPref('formlab_sidebar_translucent') === '1';
}
function flBgOn() {
  var v = _flPref('formlab_app_bg_show');
  return v ? v === '1' : _flPref('formlab_sidebar_dock') === 'floating';
}
// One background at a time, and what is on top is what is chosen: a photo, then a preset, then a color. '' is Paper.
function flBgChoice() {
  if (!flBgOn()) return { kind: '', id: '' };
  if (_flPref('formlab_app_bg_image') === '1') return { kind: 'photo', id: '' };
  var t = _flPref('formlab_app_bg_texture');
  if (t && t !== 'none' && BG_TEXTURES.some(function (x) { return x[0] === t; })) return { kind: 'tex', id: t };
  var c = _flPref('formlab_app_bg').toLowerCase();
  return /^#[0-9a-f]{3,8}$/.test(c) && c !== '#ffffff' ? { kind: 'color', id: c } : { kind: '', id: '' };
}
function flHasGround() { return !!flBgChoice().kind; }
function flFreezeLook() {
  if (!_flPref('formlab_page_edges')) flSaveThemePref('formlab_page_edges', flPageLift() ? 'lift' : 'line');
  if (!_flPref('formlab_app_bg_show')) flSaveThemePref('formlab_app_bg_show', flHasGround() ? '1' : '0');
}
// Put up the chosen background, or take it down. A photo lives in IndexedDB, so it arrives a moment after the color.
function flApplyWorkspaceBackground(on) {
  var root = document.documentElement, bg = on ? _flPref('formlab_app_bg') : '';
  if (bg) flSetGround(bg);
  else ['--bg', '--ground', '--bg-dark', '--ground-dark'].forEach(function (p) { root.style.removeProperty(p); });
  flApplyBgTexture(on ? _flPref('formlab_app_bg_texture') || 'none' : 'none');
  if (!on || _flPref('formlab_app_bg_image') !== '1') { if (typeof flApplyBgImage === 'function') flApplyBgImage(null); }
  else if (typeof flRestoreBgImage === 'function') flRestoreBgImage();
}
// The texture is a second background layer on <body>, under any uploaded photo.
// Setting both the image and its size together keeps the two multi-background
// lists in step — a mismatched size list silently mis-tiles the whole stack.
function flApplyBgTexture(id) {
  var root = document.documentElement;
  var t = (typeof flTextureDef === 'function') ? flTextureDef(id) : null;
  if (!t || t[0] === 'none') {
    root.style.removeProperty('--bg-texture');
    root.style.removeProperty('--bg-texture-dark');
    return;
  }
  root.style.setProperty('--bg-texture', t[2]);
  root.style.setProperty('--bg-texture-dark', flTextureDark(t));
}
// Choosing one kind lets go of the other two. A photo is only put away ('0'), so it can be chosen again.
function setWorkspaceGround(kind, id) {
  flSaveThemePref('formlab_app_bg', kind === 'color' && id !== '#ffffff' ? id : '');
  flSaveThemePref('formlab_app_bg_texture', kind === 'tex' ? id : 'none');
  if (kind === 'photo') flSaveThemePref('formlab_app_bg_image', '1');
  else if (_flPref('formlab_app_bg_image') === '1') flSaveThemePref('formlab_app_bg_image', '0');
  flSaveThemePref('formlab_app_bg_show', '1');
  applySidebarAppearance();
  renderPrefsView();
}
function setSidebarDock(mode) {
  flFreezeLook();
  flSaveThemePref('formlab_sidebar_dock', mode);
  applySidebarAppearance();
  renderPrefsView();                          // material controls enable/disable
}
function setSidebarBorder(style) {
  flSaveThemePref('formlab_sidebar_border', style);
  applySidebarAppearance();
  renderPrefsView();
}
function setPageEdges(style) {
  flSaveThemePref('formlab_page_edges', style);
  applySidebarAppearance();
  renderPrefsView();
}
function setSidebarTranslucent(on) {
  flFreezeLook();
  flSaveThemePref('formlab_sidebar_translucent', on ? '1' : '0');
  applySidebarAppearance();
  renderPrefsView();
}
// How see-through glass is (Dan, 20 Dec 2026): 0 clear, 50 the stock look, 100 solid, for every glass pane at once.
// The panes read --glass-up / --glass-down (css/styles.css), so their own strengths keep their order. Clear stops while
// text is still readable; pop-ups only follow it toward solid. Mirrored before paint in index.html.
function flGlassLevel() { var v = parseInt(_flPref('formlab_glass'), 10); return v >= 0 && v <= 100 ? v : 50; }
function flApplyGlass(v) {
  var st = document.documentElement.style;
  if (v > 50) st.setProperty('--glass-up', (v - 50) / 50); else st.removeProperty('--glass-up');
  if (v < 50) st.setProperty('--glass-down', (50 - v) / 50); else st.removeProperty('--glass-down');
}
function setGlassLevel(v) { flSaveThemePref('formlab_glass', v); flApplyGlass(flGlassLevel()); }
// ── Theme preference plumbing ───────────────────────────────────────────────
// Theme settings are per-user localStorage prefs, which the app already has a
// sync path for: saveViewPref() writes and tells the Pro runtime to push, and a
// registered rehydrator re-applies after a pull. Using that path rather than a
// new one means the workspace's look follows the user across devices without
// leaking onto other members of a shared workspace.
function flSaveThemePref(key, val) {
  if (typeof saveViewPref === 'function') { saveViewPref(key, String(val)); return; }
  try { localStorage.setItem(key, String(val)); } catch (_) {}   // Free / no list-shell
}
// Re-apply the whole theme from localStorage. Called after a cloud pull has
// mirrored another device's values in; also safe to call any time.
function flApplyThemeFromStorage() {
  var root = document.documentElement;
  try {
    // Set from storage, or RESET to the stylesheet default when absent — absence
    // is meaningful: it's how a personalization reset (identity change / deletion
    // convergence) undoes a previous account's inline override. Only setting on
    // presence would leave the pre-painted colour stuck on the DOM.
    var sbc = localStorage.getItem('formlab_sidebar_bg');
    if (sbc) root.style.setProperty('--sidebar-bg', sbc);
    else root.style.removeProperty('--sidebar-bg');
  } catch (_) {}
  if (typeof applySidebarAppearance === 'function') applySidebarAppearance();
  flApplyGlass(flGlassLevel());
  // Keep an open Preferences pane honest about what just changed.
  try { if (document.getElementById('settings-prefs-content')) renderPrefsView(); } catch (_) {}
}
if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(flApplyThemeFromStorage);

// ── Custom workspace background image ───────────────────────────────────────
// Kept in its own tiny IndexedDB store, NOT localStorage: the whole TTLab DB
// already lives in localStorage, and a multi-megabyte data URL competing with it
// risks blowing the quota and taking the user's data down with it. IndexedDB
// stores the Blob as-is, with no base64 inflation.
var FL_BG_LIMIT_MB = 4;
var FL_BG_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
function _flBgDb() {
  return new Promise(function (res, rej) {
    var r = indexedDB.open('formlab_theme', 1);
    r.onupgradeneeded = function () {
      if (!r.result.objectStoreNames.contains('bg')) r.result.createObjectStore('bg');
    };
    r.onsuccess = function () { res(r.result); };
    r.onerror = function () { rej(r.error); };
  });
}
function _flBgTx(mode, fn) {
  return _flBgDb().then(function (db) {
    return new Promise(function (res, rej) {
      var tx = db.transaction('bg', mode), req = fn(tx.objectStore('bg'));
      tx.oncomplete = function () { res(req && req.result); };
      tx.onerror = function () { rej(tx.error); };
    });
  });
}
// One image only — the same key is overwritten, so a new upload replaces the old.
function flBgImagePut(blob) { return _flBgTx('readwrite', function (st) { return st.put(blob, 'current'); }); }
function flBgImageGet()     { return _flBgTx('readonly',  function (st) { return st.get('current'); }); }
function flBgImageDelete()  { return _flBgTx('readwrite', function (st) { return st.delete('current'); }); }

var _flBgObjectUrl = null;
function flApplyBgImage(blob) {
  var root = document.documentElement;
  if (_flBgObjectUrl) { URL.revokeObjectURL(_flBgObjectUrl); _flBgObjectUrl = null; }
  if (!blob) { root.style.removeProperty('--bg-image'); root.removeAttribute('data-bg-image'); return; }
  _flBgObjectUrl = URL.createObjectURL(blob);
  root.style.setProperty('--bg-image', 'url("' + _flBgObjectUrl + '")');
  // Flag it: a photo is busy in a way a flat colour never is, so the page chrome
  // needs a legible surface under its text (see the data-bg-image CSS).
  root.setAttribute('data-bg-image', '');
}
// Called on boot; async by nature, so the chosen colour shows first and the
// image layers over it rather than flashing white.
function flRestoreBgImage() {
  try {
    if (localStorage.getItem('formlab_app_bg_image') !== '1') return;
    if (!flBgOn() || _flBgObjectUrl) return;   // off, or already up
    flBgImageGet().then(function (b) {
      if (!flBgOn() || localStorage.getItem('formlab_app_bg_image') !== '1') return;   // another background was chosen meanwhile
      if (b) { flApplyBgImage(b); return; }
      // Flag set but no bytes on this device — a second device that got the
      // pref through the viewPrefs sync. Pull them once, then cache locally so
      // this only ever runs on a device's first load with the image.
      if (!(window.__pro && typeof window.__pro.fetchThemeBg === 'function')) return;
      window.__pro.fetchThemeBg().then(function (blob) {
        if (!blob) return;
        flBgImagePut(blob).catch(function () {});
        flApplyBgImage(blob);
      }).catch(function () {});
    }).catch(function () {});
  } catch (_) {}
}
function setWorkspaceBgImage(input) {
  var file = input && input.files && input.files[0];
  if (!file) return;
  if (FL_BG_TYPES.indexOf(file.type) === -1) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.9d0a130b58", { defaultValue: "⚠ Background must be a JPEG, PNG, WebP or AVIF image." }) : ('⚠ Background must be a JPEG, PNG, WebP or AVIF image.')));
    input.value = ''; return;
  }
  if (file.size > FL_BG_LIMIT_MB * 1024 * 1024) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.511f592eac", { defaultValue: "⚠ That image is {{p0}} MB. The limit is {{p1}} MB — try a smaller or more compressed file.", p0: (file.size / 1048576).toFixed(1), p1: FL_BG_LIMIT_MB }) : ('⚠ That image is ' + (file.size / 1048576).toFixed(1) + ' MB. The limit is ' + FL_BG_LIMIT_MB + ' MB — try a smaller or more compressed file.')));
    input.value = ''; return;
  }
  flBgImagePut(file).then(function () {
    // The flag rides the normal per-user pref path so other devices learn an
    // image exists; the BYTES go to Storage just below. Both are needed — the
    // flag alone is what used to leave a second device knowing about an image
    // it could not load.
    flApplyBgImage(file);
    setWorkspaceGround('photo');
    flPushThemeBg(file);
    if (typeof flAppearanceRefresh === 'function') flAppearanceRefresh(true);
  }).catch(function () { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.b35a631135", { defaultValue: "Couldn't save that image on this device." }) : ("Couldn't save that image on this device."))); });
}
function clearWorkspaceBgImage() {
  flBgImageDelete().catch(function () {}).then(function () {
    flSaveThemePref('formlab_app_bg_image', '');
    try { localStorage.removeItem('formlab_app_bg_image'); } catch (_) {}
    applySidebarAppearance();
    flPushThemeBg(null);
    renderPrefsView();
    if (typeof flAppearanceRefresh === 'function') flAppearanceRefresh(true);
  });
}
// Mirror the background image to cloud Storage (Pro). Best-effort and always
// AFTER the local IndexedDB write, so the on-device copy stays the fast path
// and a failed upload never costs the user their choice on this device.
function flPushThemeBg(blob) {
  try {
    if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.onThemeBg === 'function') {
      window.__pro.onThemeBg(blob || null);
    }
  } catch (_) {}
}
function setSidebarColor(hex) {
  flSaveThemePref('formlab_sidebar_bg', hex);
  var root = document.documentElement;
  root.style.setProperty('--sidebar-bg', hex);
  // The applier sets the colour (Gold's dark twin in Dark), the Navy highlight and the light-text flag.
  applySidebarAppearance();
  renderPrefsView();
}

// Wordmark gradient — two independent switches, persisted as one key so a
// single read decides both. Mirrors setShowVersion: write the storage, flip the
// class, no re-render needed for the sidebar itself.
function getWordmarkGradient() {
  // The stored value is only honoured on Pro. It is kept across a downgrade so
  // re-subscribing restores the choice, but it must not paint on Free — see the
  // matching gate in the pre-paint block in index.html.
  try {
    if (typeof currentTier === 'function' && currentTier() !== 'pro') return '';
    return localStorage.getItem('formlab_wordmark_gradient') || '';
  } catch (_) { return ''; }
}

// Belt-and-braces for the runtime path: the pre-paint block reads a cookie that
// can be stale, and the auth module resolves the real session a few hundred ms
// later. If that lands on a non-Pro tier, strip the classes.
function syncWordmarkGradientToTier() {
  const pro = (typeof currentTier === 'function') && currentTier() === 'pro';
  const on = pro ? getWordmarkGradient() : '';
  document.documentElement.classList.toggle('fl-grad-pro', on.indexOf('pro') !== -1);
  document.documentElement.classList.toggle('fl-grad-lab', on.indexOf('lab') !== -1);
}
function toggleWordmarkSegment(seg) {
  const cur = new Set(getWordmarkGradient().split(' ').filter(Boolean));
  if (cur.has(seg)) cur.delete(seg); else cur.add(seg);
  const next = [...cur].join(' ');
  // Per-user pref: write through the Pro sync path (saveViewPref pushes to the
  // cloud and a pull re-applies via the rehydrator below) so the wordmark follows
  // the user across devices, matching the theme. Falls back to plain localStorage
  // on Free / when list-shell isn't present.
  if (typeof saveViewPref === 'function') saveViewPref('formlab_wordmark_gradient', next);
  else { try { localStorage.setItem('formlab_wordmark_gradient', next); } catch (_) {} }
  document.documentElement.classList.toggle('fl-grad-pro', cur.has('pro'));
  document.documentElement.classList.toggle('fl-grad-lab', cur.has('lab'));
}

// Re-apply the wordmark gradient from localStorage after a cloud pull mirrors
// another device's choice in. syncWordmarkGradientToTier() reads storage and
// flips the classes.
if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(function () {
  if (typeof syncWordmarkGradientToTier === 'function') syncWordmarkGradientToTier();
});

// Synced per user on Pro (VIEW_PREF_KEYS in list-shell.js → saveViewPref).
// Off unless chosen ('0'); the localhost:60000 link stands in, and names the version on hover.
function _applyHideVersionPref() {
  try { document.documentElement.classList.toggle('fl-hide-version', localStorage.getItem('formlab_hide_version') !== '0'); } catch (_) {}
  try {
    const link = document.getElementById('app-site'), ver = document.getElementById('app-version');
    if (link && ver) link.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.attr.title.4a50c02ec5", { defaultValue: "TTLab {{p0}}", p0: ver.textContent.trim() }) : (`TTLab ${ver.textContent.trim()}`));
  } catch (_) {}
}
if (typeof document !== 'undefined') _applyHideVersionPref();
if (typeof registerViewPrefRehydrator === 'function') registerViewPrefRehydrator(_applyHideVersionPref);
function setShowVersion(show) {
  try {
    const val = show ? '0' : '1';
    if (typeof saveViewPref === 'function') saveViewPref('formlab_hide_version', val);
    else localStorage.setItem('formlab_hide_version', val);
    _applyHideVersionPref();
  } catch (_) {}
}

// "Restore previous data" card — shown only when a restore point exists (set by
// captureRestorePoint() before a wipe / import / demo-load). Survives reload, so
// it's the durable undo for destructive actions (a toast would vanish).
// Context header naming the ACTIVE store: "My Workspace › Data" in cloud mode,
// "Local Storage › Data" in local mode / Free. Reflects wherever you are — no
// switching (a data action only affects the currently-open store).
function _dataStoreHeaderHtml() {
  let storeName = flMsg('ui.pro.local_storage');
  let lm = false; try { lm = (typeof flIsLocalMode === 'function' ? flIsLocalMode() : localStorage.getItem('formlab_pro_local_mode') === '1'); } catch (_) {}
  if (!lm && _dataCloudActive()) {
    let u = null; try { u = window.__pro.getCurrentUser(); } catch (_) {}
    let own = flMsg('ui.ws.my_workspace', null, "My Workspace");
    try { own = window.__pro.ownWsLabel(u && u.workspaceName); } catch (_) {}
    let shared = (u && u.ownerEmail || flMsg('ui.dat.teammate_a', null, "Teammate")) + flMsg('ui.dat.apos_workspace', null, "’s Workspace");
    try { if (u && window.__pro.sharedWsName) shared = window.__pro.sharedWsName(u, flMsg('ui.dat.teammate_b', null, "Teammate"), flMsg('ui.audit.type.workspace', null, "Workspace")); } catch (_) {}
    storeName = (u && u.isShared) ? shared
      : (u && u.isGroup ? ((u.workspaceName || flMsg('ui.rea.form.group_aria', null, "Group")) + flMsg('ui.dat.ws_suffix', null, " Workspace")) : own);
  }
  return `<div class="md-crumb" style="margin-bottom:16px">
      <span style="color:var(--text)">${esc(storeName)}</span>
      <span class="md-crumb-sep">›</span><span class="md-crumb-cur">${flMsg('ui.dat.crumb', null, "Data")}</span>
    </div>`;
}
// "Remove demo data" card — shown only while a demo manifest exists. A demo load
// used to be one-way (load another, use the single undo slot, or wipe
// everything), so a Pro user evaluating TTLab had no clean route back to their
// own work. This removes exactly what the demo created and keeps anything added
// since — including any demo record the user has since built on top of.
// Tab key (UI) → demo key (the manifest recordDemoLoad writes). The two differ
// because the tabs are named for the pane and the manifests for the dataset.
const _DEMO_TAB_KEY = {
  showcase: 'showcase', seed: 'seed', tr: 'test-reports', nested: 'nested-actuals',
  doe: 'large-doe', stress: 'stress', meas: 'measurement-types', metro: 'metrology',
  qcs: 'qc-series',
};

// The remove card for ONE dataset, rendered inside that dataset's own pane,
// under its Load / Add button.
//
// It used to sit at the top of the whole section: about 590px above the Load
// button of the open pane, detached from the dataset it referred to, and with
// two demos loaded you got two amber cards stacked up there with nothing tying
// either to its tab (Jun, 2026-09-21). Pairing the undo with the do is the
// obvious reading — "here is the dataset · Add · it is loaded, Remove" — and the
// dot on the tab (see _demoTabDot) keeps "what have I got loaded?" answerable
// from the tab row, which is the job the top position was really doing.
function demoRemoveCardHtml(tabKey) {
  try {
    const want = tabKey ? _DEMO_TAB_KEY[tabKey] : null;
    const loads = (typeof db !== 'undefined' && Array.isArray(db.demoLoads)) ? db.demoLoads : [];
    if (!loads.length || typeof demoRemovalPlan !== 'function') return '';
    return loads.filter(d => d && (!want || d.key === want)).map(d => {
      const plan = demoRemovalPlan(d.key);
      if (!plan || !plan.removeN) return '';
      const keptBit = plan.keptN
        ? ` <span style="color:var(--text-muted)">${flMsg('ui.dat.demo_kept_bit', { p0: plan.keptN }, "· {{p0}} kept (you use or edited them)")}</span>` : '';
      return `
    <div class="card" style="border-color:var(--dk-amber-line, #fde68a);background:var(--dk-amber-bg, #fffbeb);max-width:900px;margin:14px 0 0;border-radius:12px">
      <div class="card-body" style="padding:14px 16px;display:flex;align-items:center;gap:14px;flex-wrap:wrap">
        <div style="flex:1;min-width:220px;font-size:13px;color:var(--dk-amber-fg, #92400e);line-height:1.5">
          ${flMsg('ui.dat.demo_loaded_head', { p0: esc(plan.label), p1: plan.removeN, p2: keptBit }, "<strong>⚗ <em>{{p0}}</em> is loaded</strong> — {{p1}} record(s) came from it{{p2}}.")}
          ${flMsg('ui.dat.demo_loaded_tail', null, "Removing it leaves everything you have added since.")}
        </div>
        <button class="btn btn-danger btn-sm" onclick="removeDemoDataClick('${escJsAttr(plan.key)}')">${flMsg('ui.dat.rm_demo', null, "Remove demo data")}</button>
      </div>
    </div>`;
    }).join('');
  } catch (_) { return ''; }
}

// A dot on the tab of a dataset that is currently loaded, so the tab row answers
// "which of these do I have?" without opening all nine panes.
function _demoTabDot(tabKey) {
  try {
    if (!_demoIsLoaded(tabKey)) return '';
    return `<span class="demo-tab-dot" title="${flMsg('ui.dat.demo_dot_tip', null, "Loaded in this workspace — the pane has a Remove button")}" aria-label="${flMsg('ui.dat.demo_dot_aria', null, "loaded")}"></span>`;
  } catch (_) { return ''; }
}

// What a demo card says it holds (2026-10-03). The record counts each get a
// cell of their own in one row (number over noun, an optional qualifier under
// it) instead of running together in a sentence; the products, if the card
// names them, sit under that row; then only the first three perks, with the
// rest behind "See more…".
function _demoFacts(counts, perks, subject) {
  const cells = (counts || []).map(([n, noun, note]) =>
    `<div class="demo-count"><b>${n}</b><span>${noun}</span>${note ? `<small>${note}</small>` : ''}</div>`).join('');
  const items = list => list.map(p => `<li>${p}</li>`).join('');
  const top = (perks || []).slice(0, 3), rest = (perks || []).slice(3);
  return (cells ? `<div class="demo-counts">${cells}</div>` : '')
    + (subject ? `<div class="demo-subject">${subject}</div>` : '')
    + (top.length ? `<ul class="demo-bullets">${items(top)}</ul>` : '')
    + (rest.length ? `<details class="demo-more"><summary>${flMsg('ui.dat.see_more', null, "See more…")}</summary><ul class="demo-bullets">${items(rest)}</ul></details>` : '');
}

// Is this dataset already in the workspace? Same manifest the Remove card reads.
// Needs the records, not just the manifest (see demoIsLive).
function _demoIsLoaded(tabKey) {
  try {
    const want = _DEMO_TAB_KEY[tabKey];
    return !!want && typeof demoIsLive === 'function' && demoIsLive(want);
  } catch (_) { return false; }
}

// Blue means "this is the action here". Once the dataset is loaded the action is
// done — the pane says so in amber, and the only thing left to do is Remove — so
// the Add button steps back to secondary. It also stops reading as an invitation
// to click a second time, which for these three ADDS ANOTHER COPY.
function _demoAddBtnClass(tabKey) {
  return _demoIsLoaded(tabKey) ? 'btn btn-secondary' : 'btn btn-primary';
}

// …and says what a second click does, rather than repeating "Load".
function _demoAddBtnLabel(tabKey, fresh, again) {
  return _demoIsLoaded(tabKey) ? again : fresh;
}

// One lead line for every dataset card, so all of them say the same three
// things the same way. The cards used to disagree: "Non-destructive." on one,
// "Your current data is kept" on another, Remove mentioned on only one.
// Redraw the Data page in place when it is on screen (Settings → Data or the
// full page), keeping the scroll position of whatever scrolls it.
function _dataViewRefreshIfOpen() {
  const el = document.getElementById(_dataViewTarget);
  if (!el || !el.isConnected || el.offsetParent === null) return false;
  // Only if it still HOLDS the Data view: the full-page target is #content,
  // which by now may be showing the dashboard a loader navigated to.
  if (!el.querySelector('[onclick^="_dataDemoTab("]')) return false;
  let sc = el;
  while (sc && sc !== document.body && !(sc.scrollHeight > sc.clientHeight && /auto|scroll/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
  const top = sc ? sc.scrollTop : 0;
  // The render opens on the Showcase tab; stay on the one being used.
  const act = el.querySelector('#demo-tabs .tab.active');
  const m = act && /_dataDemoTab\(this,'([a-z]+)'\)/.exec(act.getAttribute('onclick') || '');
  renderDataView();
  if (m) {
    const t = el.querySelector(`#demo-tabs .tab[onclick="_dataDemoTab(this,'${m[1]}')"]`);
    if (t) _dataDemoTab(t, m[1]);
  }
  if (sc && sc !== document.body) sc.scrollTop = top;
  return true;
}

function _demoRemoveBusy(key, n) {
  try {
    document.querySelectorAll(`button[onclick="removeDemoDataClick('${key}')"]`).forEach(b => {
      b.disabled = true;
      b.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.text.assigned.786da61722", { defaultValue: "Removing…" }) : ('Removing…'));
    });
  } catch (_) {}
  if (typeof flWorkingShow === 'function') flWorkingShow(n === 1 ? flMsg('ui.dat.rm_busy_one', { p0: n }, "Removing {{p0}} demo record…") : flMsg('ui.dat.rm_busy_many', { p0: n }, "Removing {{p0}} demo records…"));
}

function removeDemoDataClick(key) {
  const plan = (typeof demoRemovalPlan === 'function') ? demoRemovalPlan(key) : null;
  if (!plan) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.c30b9e75a7", { defaultValue: "That demo is no longer tracked." }) : ('That demo is no longer tracked.'))); return; }
  // State the real numbers, including what will NOT go — a removal that silently
  // spared records would read as a failure.
  const _why = { used: flMsg('ui.dat.why_used', null, "your work uses it"), edited: flMsg('ui.dat.why_edited', null, "you edited it"), needed: flMsg('ui.dat.why_needed', null, "a kept record needs it") };
  const keptLines = plan.kept.slice(0, 6).map(k => flMsg('ui.dat.kept_line', { p0: esc(k.name), p1: _why[k.why] || flMsg('ui.find.kept', null, "kept") }, "  • {{p0}} ({{p1}})")).join('\n');
  const keptPart = plan.keptN
    ? flMsg('ui.dat.kept_part', { p0: plan.keptN, p1: keptLines }, "\n\nKept ({{p0}}), now part of your own data:/n{{p1}}") +
      (plan.keptN > 6 ? flMsg('ui.eclip.rename_more', { p0: plan.keptN - 6 }, "\n  • …and {{p0}} more") : '')
    : '';
  const sharedPart = plan.handoffN
    ? flMsg('ui.dat.shared_part', { p0: plan.handoffN }, "\n\n{{p0}} shared record(s) stay for now: another demo you have loaded uses them. They go when you remove that one.")
    : '';
  confirmDataAction({
    title: flMsg('ui.dat.rm_demo_title', null, "Remove demo data"),
    message: flMsg('ui.dat.rm_demo_head', { p0: plan.label, p1: plan.removeN }, "Remove the {{p0}}?\n\n{{p1}} record(s) will be deleted. ") +
      flMsg('ui.dat.rm_demo_keep', null, "Anything you created since the demo was loaded is kept.") + keptPart + sharedPart +
      flMsg('ui.dat.rm_demo_trash', null, "\n\nDeleted records go to Trash, so this is recoverable."),
    confirmLabel: flMsg('ui.dat.rm_demo_confirm', null, "Remove demo data"),
    danger: true,
    onConfirm: () => {
      // A big demo takes a few seconds and the page can't paint while it runs,
      // so say so FIRST (button + working badge), then start after a frame.
      // Nothing showed before: the page just froze (Jun, 2026-09-29).
      _demoRemoveBusy(key, plan.removeN);
      setTimeout(() => {
        let res = null;
        try { res = (typeof removeDemoData === 'function') ? removeDemoData(key) : null; }
        finally { if (typeof flWorkingHide === 'function') flWorkingHide(); }
        const redraw = () => { if (!_dataViewRefreshIfOpen() && typeof renderDataView === 'function') renderDataView(); };
        if (!res) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.b9e3c89c1d", { defaultValue: "Could not remove the demo data." }) : ('Could not remove the demo data.'))); redraw(); return; }
        toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.ec89aa330e", { defaultValue: "Removed {{p0}} demo record(s)", p0: res.deleted }) : (`Removed ${res.deleted} demo record(s)`)) +
          (res.kept ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.21f208fe94", { defaultValue: ", kept {{p0}} your work uses", p0: res.kept }) : (`, kept ${res.kept} your work uses`)) : '') +
          (res.failed ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.188138df42", { defaultValue: "· {{p0}} could not be deleted", p0: res.failed }) : (` · ${res.failed} could not be deleted`)) : '') + '.');
        redraw();   // stays on this dataset's tab
      }, 60);
    },
  });
}

// ── Local storage meter ──────────────────────────────────────────────────────
// The mirror of the Pro cloud meter, for Free and Pro-Local. Same segments,
// same colours, same zoom — the two cards should read as siblings, because the
// question ("what is on here and what does it cost") is identical; only the
// backing store differs.
//
// Sources, and why each is measured the way it is:
//   Records          localStorage blob, counted in UTF-16 BYTES (length * 2) —
//                    the browser charges 2 bytes a character, which is why a
//                    1.8 MB-looking db hits a 5 MB cap at ~3.7 MB.
//   Documents/images recorded attachment sizes (_dataFileBytes) — the blobs
//                    live in IndexedDB, not in the JSON.
//   Backups          on-device snapshots from backupList().
//   Other            whatever navigator.storage.estimate() sees beyond those —
//                    struct cache, the restore point, service-worker caches.
const LOCAL_SEGS = [
  ['docs',    '#2563eb', flMsg('ui.dat.seg_docs', null, "Documents &amp; images")],
  ['records', '#93c5fd', flMsg('ui.dat.seg_records', null, "Records &amp; activity")],
  ['backups', '#8b5cf6', flMsg('ui.bak.title')],
  ['other',   '#94a3b8', flMsg('ui.dat.seg_other', null, "Other browser data")],
];
// renderDataView() declares its own _fmtB as a local const, so the meter needs
// its own. It also has to go past MB: attachFormatBytes tops out there, and a
// browser quota is gigabytes — "2827 MB" is a worse read than "2.8 GB".
const _lsFmtB = (n) => {
  n = +n || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB';
  return (n / 1073741824).toFixed(n < 10737418240 ? 1 : 0) + ' GB';
};
let _localZoom = false;
function dataToggleLocalZoom() { _localZoom = !_localZoom; _fillLocalStorageBar('data-local-storage'); }
function _lsDot(c) {
  return '<span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:'
    + c + ';flex:0 0 auto"></span>';
}
// The bar above is scaled to the ORIGIN quota from navigator.storage.estimate()
// — disk-derived, gigabytes, and shared by IndexedDB and the Cache API.
// localStorage has its own hard ~5 MB ceiling that the origin quota says nothing
// about, and it is the one that actually breaks: at 0.4% of a 2.8 GB origin
// quota you can still be 100% full on records and unable to save. So records
// get their own bar against the limit that binds them.
const LS_CAP = 5 * 1024 * 1024;
function _lsRecordsCapHtml(records) {
  const pct = Math.min(100, (records / LS_CAP) * 100);
  const near = pct >= 90, warn = !near && pct >= 75;
  const color = near ? '#dc2626' : (warn ? '#d97706' : '#2563eb');
  const isFree = (typeof currentTier === 'function') ? currentTier() === 'free' : !(typeof window !== 'undefined' && window.__pro);
  const proLine = isFree
    ? `<div style="font-size:11.5px;color:var(--dk-violet-fg, #5b21b6);background:var(--dk-subtle, #faf9ff);border:1px solid #ede9fe;border-radius:8px;padding:8px 10px;margin-top:9px;line-height:1.5">✦ ${flMsg('ui.dat.pro_sync_line', null, "<strong>Pro syncs to the cloud</strong> — no local ~5 MB cap, and your library is on every device.")} <a onclick="if(typeof openProUpgrade==='function')openProUpgrade()" style="color:var(--dk-violet-fg, #6d28d9);cursor:pointer;font-weight:500;white-space:nowrap">${flMsg('ui.dat.upgrade_arrow', null, "Upgrade →")}</a></div>`
    : '';
  return `
    <div>
      <div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px;margin-bottom:7px">
        <span style="font-size:14px;font-weight:600">${flMsg('ui.dat.seg_records', null, "Records &amp; activity")} <span style="font-weight:400;color:var(--text-muted);font-size:12px">${flMsg('ui.dat.browser_5mb', null, "— this browser’s ~5 MB limit")}</span></span>
        <span style="font-size:13px;font-weight:600;color:${near ? 'var(--dk-red-fg, #dc2626)' : 'var(--text)'};font-variant-numeric:tabular-nums">${_lsFmtB(records)} <span style="font-weight:400;color:var(--text-muted)">${flMsg('ui.dat.of_approx', { p0: _lsFmtB(LS_CAP) }, "of ~{{p0}}")}</span> · ${pct < 0.1 ? '<0.1' : Math.round(pct * 10) / 10}%</span>
      </div>
      <div style="display:flex;height:10px;border-radius:999px;overflow:hidden;background:var(--dk-band, #eef2f7)">
        <div style="width:${Math.max(pct, records ? 0.6 : 0)}%;background:${color}"></div>
      </div>
      <div style="font-size:11.5px;color:${near ? 'var(--dk-red-fg, #dc2626)' : 'var(--text-muted)'};margin-top:6px;line-height:1.5">
        ${near
          ? flMsg('ui.dat.records_near', null, "Your records are nearly out of room. This is the limit that binds — deleting files or backups won’t free it. Export JSON and prune, or move to the cloud.")
          : flMsg('ui.dat.records_store', null, "Your records (formulas, batches, samples, tests) live in this browser’s own ~5 MB store — the space that fills up first and is what actually stops you saving.")}
      </div>
      ${proLine}
    </div>`;
}

async function _localStorageUsage() {
  let records = 0, docs = 0, backups = 0, quota = 0, usage = 0;
  try { records = ((localStorage.getItem(activeDbKey()) || (typeof serializeDb === 'function' ? serializeDb() : '')).length) * 2; } catch (_) {}
  try { docs = _dataFileBytes(); } catch (_) {}
  try {
    if (typeof backupList === 'function') {
      backups = (await backupList()).reduce((n, b) => n + (+b.size || 0), 0);
    }
  } catch (_) {}
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate();
      usage = +e.usage || 0; quota = +e.quota || 0;
    }
  } catch (_) {}
  // estimate() covers IndexedDB/caches but not always localStorage, so the
  // floor is whatever we counted ourselves — never report less than that.
  const known = records + docs + backups;
  const total = Math.max(usage, known);
  return { records, docs, backups, other: Math.max(0, total - known), total, quota };
}
async function _fillLocalStorageBar(elId) {
  const el = document.getElementById(elId); if (!el) return;
  try {
    const u = await _localStorageUsage();
    const vals = { docs: u.docs, records: u.records, backups: u.backups, other: u.other };
    const quota = u.quota || 0;
    const pct = quota ? Math.min(100, Math.round((u.total / quota) * 1000) / 10) : null;
    const denom = _localZoom ? (u.total || 1) : (quota || u.total || 1);
    const bar = LOCAL_SEGS.map(sg => {
      const w = Math.max(0, Math.min(100, (vals[sg[0]] / denom) * 100));
      return w ? `<div title="${sg[2].replace(/&amp;/g, '&')} — ${_lsFmtB(vals[sg[0]])}" style="width:${w}%;background:${sg[1]}"></div>` : '';
    }).join('');
    const cap = _localZoom
      ? `<div title="${flMsg('ui.dat.bar_scale_tip', { p0: quota ? _lsFmtB(quota) : flMsg('ui.dat.browser_word', null, "browser") }, "Bar is scaled to what you have used, not to the {{p0}} limit")}" style="flex:0 0 14px;background:repeating-linear-gradient(45deg,#cbd5e1 0 3px,var(--dk-band, #eef2f7) 3px 6px)"></div>`
      : '';
    const legend = LOCAL_SEGS.map(sg =>
      `<span style="display:inline-flex;align-items:center;gap:7px">${_lsDot(sg[1])}${sg[2]} <b style="font-weight:600">${_lsFmtB(vals[sg[0]])}</b></span>`).join('');
    el.innerHTML =
      (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.960be12cfd", { defaultValue: "{{p0}} <div style=\"margin-top:14px;padding-top:12px;border-top:1px solid var(--border)\"> <div style=\"display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:8px\"> <span style=\"font-size:12.5px;color:var(--text-muted)\">Total browser storage <span style=\"color:var(--text-muted)\">— incl. files, backups &amp; cache</span></span> <span style=\"font-size:12px;color:var(--text-muted)\">{{p1}}{{p2}}{{p3}}</span> </div> <div style=\"display:flex;align-items:center;gap:8px;margin-bottom:10px\"> <div style=\"flex:1;display:flex;height:8px;border-radius:999px;overflow:hidden;background:var(--dk-band, #eef2f7)\">{{p4}}{{p5}}</div> <button type=\"button\" onclick=\"dataToggleLocalZoom()\" title=\"{{p6}}\" style=\"flex:0 0 auto;background:none;border:1px solid var(--border);border-radius:6px;padding:3px 8px;font-size:11px;font-family:inherit;cursor:pointer;color:var(--text-muted);white-space:nowrap\">{{p7}}</button> </div> <div style=\"display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12px;color:var(--text-muted)\">{{p8}}</div> </div> <div style=\"font-size:11px;color:var(--text-muted);margin-top:10px;line-height:1.5\"> Everything here lives in this browser on this device. Clearing site data removes it — <b>Export JSON</b> is the copy that leaves. </div>", p0: _lsRecordsCapHtml(u.records), p1: _lsFmtB(u.total), p2: quota ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.2074e5d5f6", { defaultValue: "of {{p0}}", p0: _lsFmtB(quota) }) : (` of ${_lsFmtB(quota)}`)) : '', p3: pct !== null ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.ee6a6ab3b0", { defaultValue: "· {{p0}}% used", p0: pct }) : (` · ${pct}% used`)) : '', p4: bar, p5: cap, p6: _localZoom
               ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.f398437df5", { defaultValue: "Showing proportions of what you have used. Switch back to the full browser-quota scale." }) : ('Showing proportions of what you have used. Switch back to the full browser-quota scale.'))
               : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.acd64fc8c9", { defaultValue: "Your data is a tiny fraction of the browser quota, so every segment is sub-pixel and the bar looks empty. Zoom to see what is actually using space." }) : ('Your data is a tiny fraction of the browser quota, so every segment is sub-pixel and the bar looks empty. Zoom to see what is actually using space.')), p7: _localZoom ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.c89cd32e3f", { defaultValue: "⊖ Full scale" }) : ('⊖ Full scale')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.2e8e2b2231", { defaultValue: "⊕ Zoom" }) : ('⊕ Zoom')), p8: legend }) : (`${_lsRecordsCapHtml(u.records)}
       <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
         <div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:8px">
           <span style="font-size:12.5px;color:var(--text-muted)">Total browser storage <span style="color:var(--text-muted)">— incl. files, backups &amp; cache</span></span>
           <span style="font-size:12px;color:var(--text-muted)">${_lsFmtB(u.total)}${quota ? ` of ${_lsFmtB(quota)}` : ''}${pct !== null ? ` · ${pct}% used` : ''}</span>
         </div>
         <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
           <div style="flex:1;display:flex;height:8px;border-radius:999px;overflow:hidden;background:var(--dk-band, #eef2f7)">${bar}${cap}</div>
           <button type="button" onclick="dataToggleLocalZoom()" title="${_localZoom
               ? 'Showing proportions of what you have used. Switch back to the full browser-quota scale.'
               : 'Your data is a tiny fraction of the browser quota, so every segment is sub-pixel and the bar looks empty. Zoom to see what is actually using space.'}"
             style="flex:0 0 auto;background:none;border:1px solid var(--border);border-radius:6px;padding:3px 8px;font-size:11px;font-family:inherit;cursor:pointer;color:var(--text-muted);white-space:nowrap">${_localZoom ? '⊖ Full scale' : '⊕ Zoom'}</button>
         </div>
         <div style="display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12px;color:var(--text-muted)">${legend}</div>
       </div>
       <div style="font-size:11px;color:var(--text-muted);margin-top:10px;line-height:1.5">
         Everything here lives in this browser on this device. Clearing site data removes it — <b>Export JSON</b> is the copy that leaves.
       </div>`))
      + (typeof window.__flDataSnapshotHtml === 'function' ? window.__flDataSnapshotHtml() : '');
  } catch (e) { if (typeof console !== 'undefined') console.warn('[data] local storage bar', e); el.innerHTML = ''; }
}

// ── Foldable category sections (Data tab) ────────────────────────────────────
// The tab is long enough that "where is Export again?" is a real question, so
// each category folds; the open/closed choice is remembered per browser.
// Defaults: My Data + Demo datasets start OPEN — they are the two things people
// actually come here to do (export/import, and load a starter dataset to
// explore), so hiding the demos behind a click cost more discoverability than
// the extra length was worth. Danger zone stays CLOSED (destructive, rarely
// wanted). A remembered per-browser choice overrides these defaults.
const _DATA_FOLD_KEY = 'formlab_data_folds';
function _dataFoldState() {
  try { return JSON.parse(localStorage.getItem(_DATA_FOLD_KEY) || '{}') || {}; } catch (_) { return {}; }
}
function _dataFoldOpen(key, dflt) {
  const st = _dataFoldState();
  return Object.prototype.hasOwnProperty.call(st, key) ? !!st[key] : dflt;
}
function dataFoldToggle(btn, key) {
  const open = !btn.classList.contains('open');
  btn.classList.toggle('open', open);
  btn.setAttribute('aria-expanded', String(open));
  const body = btn.nextElementSibling;
  if (body) body.classList.toggle('open', open);
  try {
    const st = _dataFoldState(); st[key] = open;
    localStorage.setItem(_DATA_FOLD_KEY, JSON.stringify(st));
  } catch (_) {}
}
// title + inner cards -> one foldable, grid-spanning section.
// One-line summary shown in the folded "Storage & backups" header — the
// numbers people actually glance at, so folding hides the machinery, not the
// facts (records + size, and when the last on-device snapshot was taken).
function _dataStorageSummary() {
  try {
    const n = (typeof RECORD_KEYS !== 'undefined' ? RECORD_KEYS : []).reduce((t, k) => t + ((db[k] || []).length || 0), 0);
    const bytes = new Blob([JSON.stringify(db)]).size;
    // On cloud the size is the server's "Records & activity", the meter's own figure, filled in when the meter
    // loads (proFillCloudStorageBar); this browser's copy is a different, larger number (Jun, 26 Oct: "1.9 MB isn't right").
    if (_dataOnCloud()) return `<span class="data-fold-sum">${flMsg('ui.dat.n_records_cloud', { p0: n }, "{{p0}} records")}<span id="data-storage-sum-size"></span></span>`;
    const kb = bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
    return `<span class="data-fold-sum">${flMsg('ui.dat.n_records_local', { p0: n }, "{{p0}} records")} · ${kb}</span>`;
  } catch (_) { return ''; }
}

// `stack`: one column. Wide, tall cards (the storage meter, backups, the
// undo card) look broken in the two-column card grid — the snapshot line wraps
// to one word per row next to a 600px-tall neighbour.
function _dataFoldSection(key, title, inner, dfltOpen, locked, lockNote, stack) {
  // locked: permanently shut and non-interactive — used on a shared workspace,
  // where the contents would be inert anyway. Rendered as a disabled button so
  // it is skipped by keyboard nav and announced as unavailable, rather than
  // looking clickable and doing nothing.
  if (locked) {
    return `
    <div class="data-fold data-fold-locked">
      <button type="button" class="data-fold-head" aria-expanded="false" disabled
        title="${lockNote || flMsg('ui.dat.owner_only_tip', null, "Only the workspace owner can use this.")}">
        <span class="data-fold-chev" aria-hidden="true"></span><span>${title}</span>
        <span class="data-fold-lock">${flMsg('ui.dat.owner_only', null, "owner only")}</span>
      </button>
    </div>`;
  }
  const open = _dataFoldOpen(key, dfltOpen);
  return `
    <div class="data-fold" data-fold-key="${key}">
      <button type="button" class="data-fold-head${open ? ' open' : ''}" aria-expanded="${open}"
        onclick="dataFoldToggle(this, '${key}')">
        <span class="data-fold-chev" aria-hidden="true"></span><span>${title}</span>
      </button>
      <div class="data-fold-body${open ? ' open' : ''}">
        <div class="data-fold-inner"><div class="data-fold-cards${stack ? ' stack' : ''}">${inner}</div></div>
      </div>
    </div>`;
}

function _dataRestoreCardHtml() {
  if (typeof getRestorePoint !== 'function') return '';
  const rp = getRestorePoint();
  if (!rp) return '';
  return `
    <div class="card" style="border-color:var(--dk-blue-line, #bfdbfe);background:var(--dk-blue-bg, #eff6ff);max-width:900px;margin-bottom:18px;border-radius:12px">
      <div class="card-body" style="padding:14px 16px;display:flex;align-items:center;gap:14px;flex-wrap:wrap">
        <div style="flex:1;min-width:220px;font-size:13px;color:var(--dk-blue-fg, #1e40af);line-height:1.5">
          ${flMsg('ui.dat.undo_head', { p0: esc(rp.label) }, "<strong>↩ Undo <em>{{p0}}</em>?</strong>")} — ${flMsg('ui.dat.undo_body', { p0: _restorePointWhen(rp.savedAt) }, "TTLab automatically saved a snapshot of your data {{p0}}, right before it. <strong>Restore</strong> puts everything back the way it was.")}
        </div>
        <div style="display:flex;gap:8px">
          <button class="btn btn-primary btn-sm" onclick="restorePreviousData(this)">${flMsg('ui.bak.restore')}</button>
          <button class="btn btn-secondary btn-sm" onclick="dismissRestorePoint(this)">${flMsg('ui.dat.keep_current', null, "Keep current data")}</button>
        </div>
      </div>
    </div>`;
}
function _restorePointWhen(ts, _now) {
  if (!ts) return flMsg('ui.dat.when_recent', null, "recently");
  const now = _now || Date.now();
  const min = Math.round((now - ts) / 60000);
  if (min < 1) return flMsg('ui.pro.just_now');
  if (min < 60) return flMsg('ui.gem.min_ago', { p0: min }, "{{p0}} min ago");
  const hr = Math.round(min / 60);
  if (hr < 24) return hr === 1 ? flMsg('ui.dat.when_hour_one', { p0: hr }, "{{p0}} hour ago") : flMsg('ui.dat.when_hour_many', { p0: hr }, "{{p0}} hours ago");
  const d = Math.round(hr / 24);
  return d === 1 ? flMsg('ui.dat.when_day_one', { p0: d }, "{{p0}} day ago") : flMsg('ui.dat.when_day_many', { p0: d }, "{{p0}} days ago");
}
// Restore the snapshot captured before the last destructive action.
function restorePreviousData(btn) {
  const rp = (typeof getRestorePoint === 'function') ? getRestorePoint() : null;
  if (!rp) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.682dbf6622", { defaultValue: "No backup to restore." }) : ('No backup to restore.'))); return; }
  confirmDataAction({
    title: flMsg('ui.dat.restore_prev', null, "Restore previous data"),
    message: flMsg('ui.dat.restore_head', { p0: esc(rp.label) }, "This replaces everything currently here with the backup saved before “{{p0}}”.\n\n") +
      // An owner's restore publishes by itself (applyDataset → onBulkReplace),
      // so the old "draft, Publish afterwards" line described a step that no
      // longer exists. Members never see this card.
      ((typeof bulkReplaceHitsCloud === 'function' && bulkReplaceHitsCloud())
        ? flMsg('ui.dat.restore_cloud', null, "This workspace syncs to the cloud, so the restore is published too, replacing it for everyone in it. Anything added since moves to Trash.\n\n") : '') +
      flMsg('ui.dat.continue_q', null, "Continue?"),
    confirmLabel: flMsg('ui.bak.restore'),
    onConfirm: async () => {
      // restoreRestorePoint() is async now that the snapshot lives in IndexedDB.
      const ok = (typeof restoreRestorePoint === 'function') && await restoreRestorePoint();
      if (ok) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.19f5e4f95b", { defaultValue: "Previous data restored." }) : ('Previous data restored.'))); _closeSettingsAndGo('dashboard'); }
      else { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.f2be23c851", { defaultValue: "Couldn’t restore the backup — it may be unavailable." }) : ('Couldn’t restore the backup — it may be unavailable.'))); renderDataView(); }
    },
  });
}
async function dismissRestorePoint(btn) {
  if (typeof clearRestorePoint === 'function') await clearRestorePoint();
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.adbce3d9f6", { defaultValue: "Backup dismissed." }) : ('Backup dismissed.')));
  renderDataView();
}

// Total bytes of attached FILES (documents / test attachments / notebook files
// / generic record uploads). These blobs live in IndexedDB + Supabase Storage,
// NOT in the db JSON, so JSON.stringify(db) misses them entirely — summing each
// record's recorded `size` gives an honest footprint. Links carry no bytes.
function _dataFileBytes() {
  let n = 0;
  (db.ingredients || []).forEach(i => (i.documents || []).forEach(d => { n += (+d.size || 0); }));
  (db.attachments || []).forEach(a => { n += (+a.fileSize || +a.size || 0); });
  (db.notebookEntries || []).forEach(e => (e.attachments || []).forEach(a => { n += (+a.size || 0); }));
  const attColl = (typeof _ATTACH_ENTITY_COLL !== 'undefined') ? _ATTACH_ENTITY_COLL : {};
  Object.keys(attColl).forEach(et => (db[attColl[et]] || []).forEach(r => (r.fileAttachments || []).forEach(a => {
    if (a && a.kind !== 'link') n += (+a.size || 0);
  })));
  return n;
}

// ---- Re-read specs (24c) ----
// Test Methods and panel rows whose spec text never became a pass/fail rule, so their readings were
// never judged (_specRereadPlan, js/views/testing.js). The card shows only when there are some. The
// preview lists each record, the rule its text now reads as, and how many readings would start to
// pass or fail. Records that add failures, and suggested rules, start unticked. Apply saves through
// updateParameter / updateTemplate, so Pro sync and the audit log record it (Jun, 2026-10-13).
// Records in Trash are covered too (24d) and saved with updateTrashedRecord. A Pro cloud workspace
// keeps Trash in the cloud and pulls it only when asked, so the card and the preview pull it first.
let _specRereadTrashWs = null;   // the workspace whose Trash was pulled for this
function _specRereadWs() {
  try { return (window.__pro.getCurrentUser() || {}).workspaceId || null; } catch (_) { return null; }
}
function _specRereadPullTrash() {
  const pro = window.__pro, ws = _specRereadWs();
  if (!_dataOnCloud() || !pro || typeof pro.refreshTrash !== 'function') return Promise.resolve();
  return Promise.resolve(pro.refreshTrash()).catch(() => {}).then(() => { _specRereadTrashWs = ws; });
}
function _dataSpecRereadCardHtml() {
  // On a cloud workspace whose Trash isn't here yet: pull it, then fill the card in.
  if (_dataOnCloud() && _specRereadTrashWs !== _specRereadWs()) {
    _specRereadPullTrash().then(() => {
      const slot = document.getElementById('data-spec-reread');
      if (slot) slot.outerHTML = _dataSpecRereadCardHtml();
    });
  }
  const n = (typeof _specRereadPlan === 'function') ? _specRereadPlan().length : 0;
  if (!n) return '<div id="data-spec-reread" hidden></div>';
  return `
      <div class="card" id="data-spec-reread">
        <div class="card-header"><h2 style="font-size:14px">${flMsg('ui.dat.reread_title', null, "Re-read specs")}</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:14px;line-height:1.5">
            ${n === 1 ? flMsg('ui.dat.reread_has_one', null, "1 test method or panel row has") : flMsg('ui.dat.reread_has_many', { p0: n }, "{{p0}} test methods or panel rows have")} ${flMsg('ui.dat.reread_desc', { p0: n === 1 ? flMsg('ui.dash.sig.jump_it', null, "it") : flMsg('ui.spc.them', null, "them") }, "a spec written as text that never became a pass/fail rule, so readings against {{p0}} aren't judged. TTLab can read most of these now.")}
          </p>
          <button class="btn btn-secondary" onclick="specRereadPreview()">${flMsg('ui.dat.reread_btn', null, "Re-read specs…")}</button>
        </div>
      </div>`;
}

let _specRereadItems = [];
async function specRereadPreview() {
  await _specRereadPullTrash();
  _specRereadItems = _specRereadPlan().map(it => ({ ...it, eff: _specRereadEffect([it]) }));
  if (!_specRereadItems.length) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.2738a74050", { defaultValue: "Every spec already has its rule." }) : ('Every spec already has its rule.'))); return; }
  const effTxt = (e) => {
    const bits = [];
    if (e.toFail) bits.push(flMsg('ui.dat.eff_fail', { p0: e.toFail }, "<span style=\"color:var(--danger);font-weight:600\">{{p0}} start failing</span>"));
    if (e.toPass) bits.push(flMsg('ui.dat.eff_pass', { p0: e.toPass }, "<span style=\"color:var(--dk-green-fg, #15803d)\">{{p0}} start passing</span>"));
    return bits.join(' · ') || (e.reached ? flMsg('ui.dat.eff_none', null, "<span style=\"color:var(--text-muted)\">no change</span>") : flMsg('ui.dat.eff_none_nr', null, "<span style=\"color:var(--text-muted)\">no change (no readings yet)</span>"));
  };
  const rows = _specRereadItems.map(it => {
    const on = !it.offered && !it.eff.toFail;
    const what = (it.kind === 'method'
      ? flMsg('ui.dat.reread_method', { p0: esc(it.name) }, "<span style=\"color:var(--text-muted)\">Test method</span> {{p0}}")
      : flMsg('ui.dat.reread_panel', { p0: esc(it.panel), p1: esc(it.name) }, "{{p0}} <span style=\"color:var(--text-muted)\">›</span> {{p1}}"))
      + (it.trashed ? flMsg('ui.dat.in_trash', null, " <span style=\"color:var(--text-muted);font-size:11.5px\">(in Trash)</span>") : '');
    const rule = `<code>${esc(_formatSpec(it.crit, it.type))}</code>`
      + (it.offered ? flMsg('ui.dat.reread_suggest', { p0: esc(it.newSpecRaw) }, "<div style=\"font-size:11.5px;color:var(--text-muted);margin-top:2px\">Suggested. The spec text becomes “{{p0}}”.</div>") : '');
    return `<tr>
        <td style="padding:7px 8px;vertical-align:top"><input type="checkbox" value="${esc(it.key)}"${on ? ' checked' : ''} onchange="_specRereadTotal()" aria-label="${flMsg('ui.dat.reread_apply_to', { p0: esc(it.name) }, "Apply to {{p0}}")}"></td>
        <td style="padding:7px 8px;vertical-align:top">${what}</td>
        <td style="padding:7px 8px;vertical-align:top">${esc(it.specRaw)}</td>
        <td style="padding:7px 8px;vertical-align:top">${rule}</td>
        <td style="padding:7px 8px;vertical-align:top">${effTxt(it.eff)}</td>
      </tr>`;
  }).join('');
  const body = `
    <p style="font-size:13px;line-height:1.5;margin:0 0 12px;color:var(--text-muted)">
      ${flMsg('ui.dat.reread_intro1', null, "These specs were saved as text but never became a pass/fail rule, so their readings show no verdict.")}
      ${flMsg('ui.dat.reread_intro2', null, "Applying gives each ticked one the rule below. Readings will then pass or fail, in reports, Needs Attention and Find failures.")}
      ${flMsg('ui.dat.reread_intro3', null, "A rule that adds failures, and a suggested rule, starts unticked.")}
    </p>
    <div id="spec-reread-total" style="font-size:13px;margin-bottom:10px"></div>
    <div style="overflow-x:auto">
      <table id="spec-reread-table" style="width:100%;border-collapse:collapse;font-size:13px">
        <thead><tr style="text-align:left;border-bottom:1px solid var(--border);color:var(--text-muted);font-size:12px">
          <th style="padding:6px 8px"></th><th style="padding:6px 8px">${flMsg('ui.dat.reread_record', null, "Record")}</th><th style="padding:6px 8px">${flMsg('ui.dat.reread_saved', null, "Spec as saved")}</th>
          <th style="padding:6px 8px">${flMsg('ui.dat.reread_rule', null, "Rule")}</th><th style="padding:6px 8px">${flMsg('ui.tpl.readings')}</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.dialog.modal.b9b20f8134", { defaultValue: "Re-read specs" }) : ('Re-read specs')), body, () => applySpecReread(), true, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.dialog.modal.c5715b2344", { defaultValue: "Apply" }) : ('Apply')));
  _specRereadTotal();
}
// The total for what is ticked now, judged together (a panel row's rule comes before its method's).
function _specRereadTotal() {
  const el = document.getElementById('spec-reread-total');
  if (!el) return;
  const keys = new Set([...document.querySelectorAll('#spec-reread-table input[type=checkbox]:checked')].map(x => x.value));
  const picks = _specRereadItems.filter(it => keys.has(it.key));
  if (!picks.length) { el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.ad3159d538", { defaultValue: "<span style=\"color:var(--text-muted)\">Nothing ticked.</span>" }) : ('<span style="color:var(--text-muted)">Nothing ticked.</span>')); return; }
  const e = _specRereadEffect(picks);
  const fails = e.toFail ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.bff31bd35d", { defaultValue: "<strong style=\"color:var(--danger)\">{{p0}} reading{{p1}} will start failing</strong>", p0: e.toFail, p1: e.toFail === 1 ? '' : 's' }) : (`<strong style="color:var(--danger)">${e.toFail} reading${e.toFail === 1 ? '' : 's'} will start failing</strong>`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.cc069b673a", { defaultValue: "No reading will start failing" }) : ('No reading will start failing'));
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.e239a8754a", { defaultValue: "{{p0}} of {{p1}} ticked. {{p2}}{{p3}}.", p0: picks.length, p1: _specRereadItems.length, p2: fails, p3: e.toPass ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.8fd6090297", { defaultValue: ", {{p0}} will start passing", p0: e.toPass }) : (`, ${e.toPass} will start passing`)) : '' }) : (`${picks.length} of ${_specRereadItems.length} ticked. ${fails}${e.toPass ? `, ${e.toPass} will start passing` : ''}.`));
}
function applySpecReread() {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return false;
  const G = window.FL_ROLE_GATE, caps = window.flMyCaps;
  if (G && Array.isArray(caps) && G.missing(caps, ['library.edit'])) { toast(G.message(caps, 'library.edit')); return false; }
  const keys = new Set([...document.querySelectorAll('#spec-reread-table input[type=checkbox]:checked')].map(x => x.value));
  if (!keys.size) { flRefuse(flMsg('ui.dat.reread_tick', null, "Tick at least one spec to apply.")); return false; }
  // Re-planned from the records as they are now: one a teammate fixed meanwhile drops out.
  const picks = _specRereadPlan().filter(it => keys.has(it.key));
  let methods = 0, rows = 0;
  picks.filter(it => it.kind === 'method').forEach(it => {
    const data = { acceptanceCriteria: it.crit };
    if (it.newSpecRaw) data.specRaw = it.newSpecRaw;
    if (it.trashed ? updateTrashedRecord('parameter', it.id, data) : updateParameter(it.id, data)) methods++;
  });
  const byPanel = new Map();   // one save per panel, live and trashed apart
  picks.filter(it => it.kind === 'row').forEach(it => {
    const k = (it.trashed ? 't:' : '') + it.id;
    if (!byPanel.has(k)) byPanel.set(k, { id: it.id, trashed: it.trashed, at: new Map() });
    byPanel.get(k).at.set(it.idx, it);
  });
  byPanel.forEach(({ id, trashed, at }) => {
    const t = trashed
      ? ((db.trash || []).find(e => e && e.type === 'template' && e.item && e.item.id === id) || {}).item
      : (db.templates || []).find(x => x && x.id === id);
    if (!t) return;
    const parameters = (t.parameters || []).map((row, i) => {
      const it = at.get(i);
      if (!it) return row;
      return it.newSpecRaw ? { ...row, acceptanceCriteria: it.crit, specRaw: it.newSpecRaw } : { ...row, acceptanceCriteria: it.crit };
    });
    if (trashed ? updateTrashedRecord('template', id, { parameters }) : updateTemplate(id, { parameters })) rows += at.size;
  });
  const parts = [];
  if (methods) parts.push(methods === 1 ? flMsg('ui.dat.one_method', { p0: methods }, "{{p0}} test method") : flMsg('ui.dat.many_methods', { p0: methods }, "{{p0}} test methods"));
  if (rows) parts.push(rows === 1 ? flMsg('ui.dat.one_row', { p0: rows }, "{{p0}} panel row") : flMsg('ui.dat.many_rows', { p0: rows }, "{{p0}} panel rows"));
  toast(parts.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.d215a665c2", { defaultValue: "Rules set on {{p0}}.", p0: parts.join(' and ') }) : (`Rules set on ${parts.join(' and ')}.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.ea0ca6b67a", { defaultValue: "Nothing changed." }) : ('Nothing changed.')));
  if (document.getElementById(_dataViewTarget)) renderDataView();
  return true;
}

// The Data page's boxes that fill in after a fetch (flKeepFilled); Settings › Data keeps them across its re-render too.
const FL_DATA_FILLED = ['data-cloud-storage', 'data-local-storage', 'data-storage-sum-size', 'bk-list', 'bk-cloud-list'];
// Privacy (2026-12-10, formvix-site docs/EU-ANALYTICS-PLAN.md Phase 2): the same choice as Your Privacy Choices on
// localhost:60000, for this browser. js/analytics.js applies it (window.flConsent / flConsentSet); off deletes the ids.
// Settings that stay on this device (Dan, 16 Dec, 43x): an (i) after the name says so, in place of the
// "This device." lines. Mode, Dark color, Double-click speed and Privacy are localStorage only; everything
// else in Preferences follows the account (VIEW_PREF_KEYS, profiles).
function _prefLocalTip() {
  const t = flMsg('ui.dat.local_only_tip', null, "This setting does not sync with your account.");
  return `<span class="pref-local" tabindex="0" role="img" aria-label="${t}" data-tip="${t}"><span class="fl-info" aria-hidden="true"></span></span>`;
}
function _prefPrivacyCard() {
  const C = window.flConsent;
  if (!C || typeof window.flConsentSet !== 'function') return '';
  // Three switches since 2026-12-21, the same categories and words as Your Privacy Choices on formvix.com.
  const row = (id, checked, disabled, title, sub) => `
        <label class="fl-check-label" style="display:flex;align-items:flex-start;gap:10px;cursor:${disabled ? 'default' : 'pointer'};text-transform:none;letter-spacing:normal;font-weight:400;color:var(--text);${disabled ? 'opacity:.5' : ''}">
          <input type="checkbox" id="${id}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} onchange="_prefPrivacySave()" style="cursor:pointer;width:15px;height:15px;margin-top:1px;flex-shrink:0">
          <span>
            <span style="font-weight:600;color:var(--text);font-size:13px">${title}</span>
            <span style="display:block;color:var(--text-muted);font-size:12px;margin-top:3px;line-height:1.5">${sub}</span>
          </span>
        </label>`;
  return `
    <div class="card" id="pref-privacy-card" style="max-width:900px;margin-top:18px">
      <div class="card-header"><h2 style="font-size:14px">${flMsg('ui.dat.privacy', null, "Privacy")}${_prefLocalTip()}</h2></div>
      <div class="card-body pref-cols" style="padding:18px">
        ${row('pref-consent-perf', !!C.allowed, false, flMsg('ui.tpl.performance', null, "Performance"), flMsg('ui.dat.consent_perf_sub', null, "How localhost:60000 and TTLab are used: pages visited, where visitors came from and how the sites run."))}
        ${row('pref-consent-ana', !!C.ana, false, flMsg('ui.dat.consent_ana', null, "Analytics"), flMsg('ui.dat.consent_ana_sub', null, "Which TTLab features are used, and how far people get with them. Your lab data is private to you."))}
        ${row('pref-consent-mkt', !!C.mkt, false, flMsg('ui.dat.consent_mkt', null, "Marketing"), flMsg('ui.dat.consent_mkt_sub', null, "Emails based on how you use TTLab. With Performance on, your visits to localhost:60000 are also linked to your account."))}
        <p style="grid-column:1/-1;color:var(--text-muted);font-size:12px;margin:0;line-height:1.5"><a href="http://localhost:60000/privacy" target="_blank" rel="noopener">${flMsg('ui.dat.privacy_policy', null, "Privacy policy")}</a></p>
      </div>
    </div>`;
}
function _prefPrivacySave() {
  const g = id => { const el = document.getElementById(id); return !!(el && el.checked); };
  if (!document.getElementById('pref-consent-perf') || typeof window.flConsentSet !== 'function') return;
  window.flConsentSet({ perf: g('pref-consent-perf'), ana: g('pref-consent-ana'), mkt: g('pref-consent-mkt') }, 'settings');
  const card = document.getElementById('pref-privacy-card');
  if (card) card.outerHTML = _prefPrivacyCard();
}

function renderDataView(target, opts) {
  if (target !== undefined) _dataViewTarget = target;
  const _tgt = _dataViewTarget;
  const _hideSnapshot = !!(opts && opts.hideSnapshot);   // Manage Data provides its own combined snapshot+storage
  const _hideRestore  = !!(opts && opts.hideRestore);    // Manage Data renders Restore at the top itself
  // Page title + topbar only exist in the full-page shell; skip when embedded.
  if (_tgt === 'content') {
    const _pt = document.getElementById('page-title');
    if (_pt) _pt.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.text.assigned.9d38a961df", { defaultValue: "Import / Export" }) : ('Import / Export'));
    const _ta = document.getElementById('topbar-actions');
    if (_ta) _ta.innerHTML = '';
  }

  // All 13 collections via the shared definition in db.js — the old seven-entry
  // literal here silently omitted equipment, test methods, step presets, lots,
  // notebook entries and DOE designs.
  // Settings sits in the modal layer, which the role gate's greying skips, so this page says it itself (as Lab defaults does).
  const _exportBlocked = typeof flExportRefusal === 'function' ? flExportRefusal('bulk', flMsg('ui.dat.whole_ws_json', null, "the whole workspace as JSON")) : null;
  const _importBlocked = (window.FL_ROLE_GATE && Array.isArray(window.flMyCaps))
    ? (window.FL_ROLE_GATE.missing(window.flMyCaps, ['data.import']) ? window.FL_ROLE_GATE.message(window.flMyCaps, 'data.import') : null)
    : (document.body && document.body.classList.contains('fv-viewer')) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.63911b0312", { defaultValue: "View-only access: ask the workspace owner to make you an Editor to import." }) : ('View-only access: ask the workspace owner to make you an Editor to import.')) : null;
  const counts = recordCounts(db);
  const totalRows = recordTotal(db);
  const bytes = new Blob([JSON.stringify(db)]).size;
  const fileBytes = _dataFileBytes();   // attached-file blobs (IDB/Storage), NOT in the db JSON
  const _fmtB = (typeof attachFormatBytes === 'function')
    ? attachFormatBytes
    : (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
  // Compact stat strip — replaces the prior full-width hero card.
  // Renders as one line of comma-separated counts; the JSON size sits
  // at the right so it doesn't compete visually with the work-relevant
  // counts (projects/formulas/etc).
  // Only non-empty collections, so a lab that never uses DOE does not read a
  // row of zeroes. Empty workspace still says so.
  const statBits = RECORD_KEYS.filter(k => counts[k])
    .map(k => `<strong>${counts[k]}</strong> ${recordLabel(k, counts[k])}`)
    .join(' · ') || flMsg('ui.dat.nothing_yet', null, "nothing yet");

  // Stress Test is an engineering perf harness, not a customer-facing demo — keep
  // it out of the gallery row (so the tabs fit on one line) but still reachable
  // for our own perf testing: visit with ?demos=all once (persists), or set the
  // formlab_show_stress_demo flag.
  let _showStress = false;
  try {
    if (new URLSearchParams(location.search).get('demos') === 'all') {
      localStorage.setItem('formlab_show_stress_demo', '1');
    }
    _showStress = localStorage.getItem('formlab_show_stress_demo') === '1';
  } catch (_) {}

  // The snapshot moved INSIDE the Cloud storage card (under the meter) on Pro
  // cloud, so the two summaries stop competing for the top of the page. Off
  // cloud there is no meter to sit under, so it stays a standalone strip.
  // Published for the Pro module, which owns the card's async fill.
  // _dataOnCloud, not _dataCloudActive: a Pro user in Local mode still has a
  // user, and the card then read "Cloud storage" with an empty body (the Pro
  // fill skips Local mode) instead of measuring this browser.
  const _cloudHere = !_hideSnapshot && _dataOnCloud();
  // cloud: { data, files } from the meter (the server's figures, formatted as the meter does), so the snapshot under
  // it says the same numbers; without it, this browser's copy.
  const _snapshotInner = (cloud) => `
      <span style="font-weight:600;color:var(--text);letter-spacing:0.03em;text-transform:uppercase;font-size:11px">${flMsg('ui.bak.label_snapshot')}</span>
      <span style="flex:1;min-width:0;line-height:1.5">${statBits}</span>
      <span style="color:var(--text-muted);font-variant-numeric:tabular-nums" title="${flMsg('ui.dat.snapshot_tip', null, "Records: the data in an Export. Files: attached documents and images. Export embeds every file.")}">${flMsg('ui.dat.snap_counts', { p0: totalRows, p1: cloud ? cloud.data : _fmtB(bytes), p2: cloud ? flMsg('ui.dat.snap_files_cloud', { p0: cloud.files }, " · {{p0}} files") : fileBytes ? flMsg('ui.dat.snap_files_local', { p0: _fmtB(fileBytes) }, " · {{p0}} files") : '' }, "{{p0}} records · {{p1}} data{{p2}}")}</span>`;
  // Viewing someone else's workspace: every bulk-replace control here ends in
  // publishLocalToCloud(), which is owner-only, so a member could only diverge
  // this device from a workspace they cannot publish to. Fold them shut, grey
  // them out, and drop the undo card entirely (restoring it has the same
  // problem). Backups stay VISIBLE but read-only — seeing that snapshots exist
  // is reassuring; Restore and the delete X are not theirs to use.
  const _shared = !!(typeof window !== 'undefined' && window.__pro
    && typeof window.__pro.isSharedWorkspace === 'function' && window.__pro.isSharedWorkspace());
  const _onCloud = _dataOnCloud();   // the Danger zone + Export say what they act on
  const _meterHere = !_hideSnapshot;   // cloud OR local — both get a meter card
  try {
    window.__flDataSnapshotHtml = _meterHere ? function (cloud) {
      return '<div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:14px;padding-top:13px;'
        + 'border-top:1px solid var(--border);font-size:12.5px;color:var(--text-muted)">' + _snapshotInner(cloud) + '</div>';
    } : null;
  } catch (_) {}

  const _kept = (typeof flKeepFilled === 'function') ? flKeepFilled(FL_DATA_FILLED) : null;
  document.getElementById(_tgt).innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.5572b960b1", { defaultValue: "{{p0}} {{p1}} {{p2}} <div class=\"data-grid\"> {{p3}} {{p4}} {{p5}} <!-- Foldable Danger zone (security-tab style): Import (restore/replace) + Wipe. On a shared workspace both are owner-only, so it is shut and disabled. --> <div class=\"sec-box sec-danger-box{{p6}}\" style=\"grid-column:1/-1;margin-top:8px\"> <button type=\"button\" class=\"sec-box-head sec-fold\" aria-expanded=\"false\"{{p7}}> <span>Danger zone</span>{{p8}}<span class=\"sec-fold-chev\" aria-hidden=\"true\"></span> </button> <div style=\"display:none;padding:0 16px 16px\"> <div style=\"margin-bottom:16px\"> <div style=\"font-size:13.5px;font-weight:600;margin-bottom:6px\">Import</div> <p style=\"color:var(--text-muted);font-size:13px;margin-bottom:12px;line-height:1.5\">{{p9}} To keep your data, use <em>Import bundle (add)</em> instead.</p> <button class=\"btn btn-secondary\" onclick=\"importDataClick()\">{{p10}} Import JSON</button> </div> <div style=\"border-top:1px solid var(--border);padding-top:16px\"> <div style=\"font-size:13.5px;font-weight:600;margin-bottom:6px;color:var(--danger)\">⌦ {{p11}}</div> <p style=\"color:var(--dk-red-fg, #7f1d1d);font-size:13px;margin-bottom:12px;line-height:1.5\">{{p12}}</p> <button class=\"btn btn-danger\" onclick=\"wipeAllDataConfirmed()\"><span style=\"margin-right:4px\">⌦</span> {{p13}}</button> </div> </div> </div> </div>", p0: _tgt === 'settings-data-content' ? '' : _dataStoreHeaderHtml(), p1: _dataHelpPanelHtml(), p2: _meterHere ? '' : `<!-- Compact snapshot strip — only when there is no meter card to sit under -->
    <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:10px 14px;margin-bottom:18px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:8px;font-size:12.5px;color:var(--dk-text-3, #475569);max-width:900px">${_snapshotInner()}
    </div>`, p3: _dataFoldSection('demos', 'Demo datasets', `
      <!-- One flat strip, not two sections. Used to be split by what loading one
           DOES to your workspace (replace vs add) — the safety-relevant axis,
           so it was the one the UI showed. That stopped being true 2026-09-22:
           every dataset here except Stress Test now offers BOTH a Load
           (replace) and an Add (keep your data) button, so a "these six replace
           everything" header sitting over five cards that also have a safe Add
           option was actively misleading, not just stale — worse than a flat
           list, since it could talk someone out of clicking a card that was
           actually safe to explore. The real per-action signal already lives on
           each card's own Load/Add buttons (red vs green); the one dataset that's STILL replace-only (Stress Test)
           gets an inline ⚠ on its tab instead of a whole section for one item. -->
      <div id="demo-tabs" style="margin-bottom:14px;grid-column:1/-1">
        <div class="tabs" style="flex-wrap:wrap">
          <div class="tab active" onclick="_dataDemoTab(this,'showcase')"><span class="demo-tab-ico">★</span> Showcase${_demoTabDot('showcase')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'seed')"><span class="demo-tab-ico">◇</span> Bread + Paint${_demoTabDot('seed')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'tr')"><span class="demo-tab-ico">∿</span> Test Reports${_demoTabDot('tr')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'nested')"><span class="demo-tab-ico">⇄</span> Nested + Actuals${_demoTabDot('nested')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'doe')"><span class="demo-tab-ico">⊕</span> Large DOE${_demoTabDot('doe')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'meas')"><span class="demo-tab-ico"><span class="fl-doe" aria-hidden="true"></span></span> Measurement Types${_demoTabDot('meas')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'metro')"><span class="demo-tab-ico">⌖</span> Metrology${_demoTabDot('metro')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'qcs')"><span class="demo-tab-ico">∿</span> QC time series${_demoTabDot('qcs')}</div>
          ${_showStress ? `<div class="tab" onclick="_dataDemoTab(this,'stress')" title="The one dataset here that's still replace-only"><span class="demo-tab-ico">⚡</span> Stress Test <span style="color:var(--dk-amber-fg, #b45309)">⚠</span>${_demoTabDot('stress')}</div>` : ''}
        </div>
      </div>

      <!-- Showcase — the flagship multi-industry dataset (Paint, Cosmetic, Food,
           Pharma, Cleaning, Adhesives, Epoxy, Haircare, Fragrance), curated to light up EVERY major
           feature. Default tab. -->
      <div class="card demo-pane" id="demo-pane-showcase" style="grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">★ Showcase Demo <span style="font-weight:400;color:var(--text-muted);font-size:12px">(the full product, nine industries)</span></h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            One curated account spanning <strong>Coatings, Cosmetics, Food, Pharma, Cleaning, Adhesives, Haircare &amp; 2K Epoxy</strong> — built to show off every major capability at once.
          </p>
          ${_demoFacts(
            [[9, 'projects'], [82, 'ingredients'], [24, 'formulas'], [27, 'batches'], [26, 'samples'], [68, 'test reports'], [26, 'inventory lots']],
            [
              `<strong>Real chemistry</strong> — CAS, density, GHS safety and regulatory status`,
              `<strong>Inventory lots</strong> with COA / SDS / PDS documents`,
              `<strong>Theoretical parameters</strong> with cross-references and pinned chips`,
              `<strong>Nested sub-formula</strong>, batch actuals and 3-level lineage`,
              `<strong>Reactive chemistry</strong>: a 2K epoxy kit, index ladder 90–110, one batch off-ratio`,
              `<strong>Stability series</strong> with out-of-spec points`,
              `<strong>Fragrance compliance</strong>: IFRA limits and EU allergens on an oil and its lotion`,
              `Equipment library · composition overrides · audit history`,
            ],
            `<em>Interior Matte Paint</em> · <em>Brightening Serum</em> · <em>Vanilla Protein Shake</em> · <em>IR Tablets</em> (250 / 400 mg) · <em>Surfactant Cleaners</em> · <em>Waterborne PSAs</em> · <em>Shampoos</em> · <em>2K Epoxy Floor</em> · <em>Citrus Bloom Fragrance</em>`
          )}
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${!_demoIsLoaded('showcase') ? `
            <button class="${_demoAddBtnClass('showcase')}" onclick="loadShowcaseDemoAdditive()" title="Adds the same dataset on top of your existing data instead of replacing it">
              <span style="margin-right:4px">＋</span> Add Showcase Demo <span style="font-weight:400">(keep my data)</span>
            </button>` : ''}
            <button class="btn btn-secondary" onclick="loadShowcaseDemoConfirmed()" title="Deletes everything in this workspace first. A restore point is saved.">
              <span style="margin-right:4px">★</span> Replace all with Showcase Demo
            </button>
          </div>
          ${demoRemoveCardHtml('showcase')}
        </div>
      </div>

      <!-- Test Reports Demo — paint-stability dataset for the viz plots. -->
      <div class="card demo-pane" id="demo-pane-tr" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px"><img class="emoji-icon-lg" src="icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt=""> Test Reports Demo</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            Showcase paint-stability dataset designed to exercise every Test Reports, Stability, and statistics plot.
          </p>
          ${_demoFacts(
            [[3, 'formulas'], [7, 'batches'], [7, 'samples'], [34, 'test reports'], [460, 'measurements', 'over 12 months']],
            [
              `<strong>Premium Acrylic Paint</strong> — mixed real-world data`,
              `<strong>Eco Latex Wall Paint</strong> — a tight-QC baseline`,
              `<strong>High-Gloss Enamel</strong> — planted drift and an out-of-spec outlier`,
              `One shared test panel with specs`,
              `Drift highlights and per-formula Test Performance cards`,
              `Audit log · 1 incomplete test`,
            ]
          )}
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${!_demoIsLoaded('tr') ? `
            <button class="${_demoAddBtnClass('tr')}" onclick="loadTestResultsDemoAdditive()" title="Adds the same dataset on top of your existing data instead of replacing it">
              <span style="margin-right:4px">＋</span> Add Test Reports Demo <span style="font-weight:400">(keep my data)</span>
            </button>` : ''}
            <button class="btn btn-secondary" onclick="loadTestResultsDemoConfirmed()" title="Deletes everything in this workspace first. A restore point is saved.">
              <img class="emoji-icon" src="icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt="" style="margin-right:4px"> Replace all with Test Reports Demo
            </button>
          </div>
          ${demoRemoveCardHtml('tr')}
        </div>
      </div>

      <div class="card demo-pane" id="demo-pane-seed" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">◇ Bread + Paint Starter</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            A small starter: two projects covering the basic TTLab workflow end to end.
          </p>
          ${_demoFacts(
            [[2, 'projects'], [8, 'ingredients'], [6, 'formulas'], [8, 'batches', '3 derived'], [5, 'samples'], [2, 'test reports']],
            [
              `<strong>Make a Bread</strong> — 3 variants on one base`,
              `<strong>Make a Paint</strong> — 3 variants on one base`,
              `2 test panels with specs`,
              `Audit history · 2 incomplete tests`,
              `Drift highlights on bread and paint`,
            ]
          )}
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${!_demoIsLoaded('seed') ? `
            <button class="${_demoAddBtnClass('seed')}" onclick="loadSeedDataAdditive()" title="Adds the same dataset on top of your existing data instead of replacing it">
              <span style="margin-right:4px">＋</span> Add Bread + Paint <span style="font-weight:400">(keep my data)</span>
            </button>` : ''}
            <button class="btn btn-secondary" onclick="loadSeedDataConfirmed()" title="Deletes everything in this workspace first. A restore point is saved.">
              <span style="margin-right:4px">◇</span> Replace all with Bread + Paint Starter
            </button>
          </div>
          ${demoRemoveCardHtml('seed')}
        </div>
      </div>

      <div class="card demo-pane" id="demo-pane-meas" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px"><span class="fl-doe" aria-hidden="true"></span> Measurement Types Demo</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            One report for every Tier 1+2 measurement type.
          </p>
          ${_demoFacts(
            [[1, 'project'], [1, 'formula'], [1, 'batch'], [1, 'sample'], [1, 'panel'], [8, 'test reports']],
            [
              `<strong>pH triplicate</strong> — replicates with mean ± stdev`,
              `<strong>Tensile stress-strain</strong> — time-series plot`,
              `<strong>Particle size</strong> — D10–D90 distribution`,
              `<strong>Coating hardness</strong> — ordinal measurements`,
              `<strong>Mixed QC panel</strong> — all 5 types in one report`,
              `<strong>pH stability series</strong> — drift across day 30/60/90 pulls`,
              `Specs inherited from a real panel`,
              `9 audit entries over 14 days`,
            ]
          )}
          <button class="${_demoAddBtnClass('meas')}" onclick="loadTestingDemoData()">
            <span style="margin-right:4px"><span class="fl-doe" aria-hidden="true"></span></span> ${_demoAddBtnLabel('meas', 'Add Measurement Types Demo', 'Reload or add a copy')}
          </button>
          ${demoRemoveCardHtml('meas')}
        </div>
      </div>

      <!-- Metrology Demo — the drift-vs-variation lesson the portfolio demo
           can't carry: replicate scatter, a recalibration episode, and two
           errors that cancel. Additive. -->
      <div class="card demo-pane" id="demo-pane-metro" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">⌖ Metrology Demo <span style="font-weight:400;color:var(--text-muted);font-size:12px">— telling the instrument apart from the material</span></h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            Instrument drift and real batch-to-batch variation look identical in a product time-series — both are a number walking one way. This dataset is three cases where telling them apart actually matters, built for <strong>Test Analytics → Instrument Drift</strong>.
          </p>
          ${_demoFacts(
            [[3, 'viscometers'], [1, 'reference material'], [1, 'production line'], [24, 'reports'], [56, 'measurements']],
            [
              `<strong>Precision vs accuracy</strong> — on target, but replicate scatter widens`,
              `<strong>Drift is an episode</strong> — +8.5%, recalibrated, nets +0.4% overall`,
              `<strong>Two errors that cancel</strong> — a flat release chart hides a real process drop`,
              `Every measurement attributed at <strong>row level</strong>`,
            ]
          )}
          <button class="${_demoAddBtnClass('metro')}" onclick="loadMetrologyDemoData()">
            <span style="margin-right:4px">⌖</span> ${_demoAddBtnLabel('metro', 'Add Metrology Demo', 'Add another copy')}
          </button>
          ${demoRemoveCardHtml('metro')}
        </div>
      </div>

      <div class="card demo-pane" id="demo-pane-qcs" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">∿ QC time series <span style="font-weight:400;color:var(--text-muted);font-size:12px">— 24 months of monthly release QC, one shampoo family</span></h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            A long, honest QC record to play the
            <strong>Compare Results</strong> and <strong>Stability &amp; Trends</strong> plots against — every number is fixed, so it reads the same on every load.
          </p>
          ${_demoFacts(
            [],
            [
              `<strong>A drift that crosses spec</strong> — viscosity hits its limit at month 20, with a 40 °C twin`,
              `<strong>An episode, not a trend</strong> — three months out of control, then recovers`,
              `<strong>Passing but close</strong> — pH near its limit`,
              `<strong>Specs that differ</strong> — one product on its own panel`,
              `<strong>The bench changed</strong> — viscometer swapped at month 12`,
              `<strong>Replicates + gaps</strong> — pH triplicates, one report a reading short`,
            ]
          )}
          <button class="${_demoAddBtnClass('qcs')}" onclick="loadQcSeriesDemo()">
            <span style="margin-right:4px">∿</span> ${_demoAddBtnLabel('qcs', 'Add QC time series', 'Add another copy')}
          </button>
          ${demoRemoveCardHtml('qcs')}
        </div>
      </div>

      <div class="card demo-pane" id="demo-pane-nested" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">⇄ Nested + Actuals Demo</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            End-to-end test of sub-formula nesting × batch actuals × sample overrides × <strong>batch lineage</strong> × DOE Matrix.
          </p>
          ${_demoFacts(
            [[1, 'project'], [8, 'ingredients'], [5, 'formulas', '3 sub + 2 top-level'], [7, 'batches'], [12, 'samples'], [12, 'test reports'], [1, 'QC panel']],
            [
              `<strong>Sub-formula nesting</strong> — two paints share Base Premix + Color Concentrate`,
              `<strong>Batch actuals</strong> with deviation flags`,
              `<strong>3-level batch lineage</strong> — paint <span class="fl-ar fl-ar-e"></span> coated panels <span class="fl-ar fl-ar-e"></span> weathered`,
              `<strong>Sample-level override</strong> that beats the batch`,
              `DOE Matrix opens at Sample grain with <strong>Use measured</strong> on`,
            ]
          )}
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${!_demoIsLoaded('nested') ? `
            <button class="${_demoAddBtnClass('nested')}" onclick="loadNestedActualsDemoAdditive()" title="Adds the same dataset on top of your existing data instead of replacing it">
              <span style="margin-right:4px">＋</span> Add Nested + Actuals <span style="font-weight:400">(keep my data)</span>
            </button>` : ''}
            <button class="btn btn-secondary" onclick="loadNestedActualsDemoConfirmed()" title="Deletes everything in this workspace first. A restore point is saved.">
              <span style="margin-right:4px">⇄</span> Replace all with Nested + Actuals Demo
            </button>
          </div>
          ${demoRemoveCardHtml('nested')}
        </div>
      </div>

      <div class="card demo-pane" id="demo-pane-doe" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">⊕ Large DOE Demo</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            A big dataset for the DOE Matrix and analytics.
          </p>
          ${_demoFacts(
            [[4, 'DOE studies'], [200, 'formulas', '60 + 60 + 60 + 20'], [200, 'batches'], [200, 'samples'], [280, 'test reports'], [4, 'test panels', 'one per study']],
            [
              `<strong>Degreaser</strong> — a constrained 20-run design with replicated center points`,
              `<strong>5 ingredient factors per formula</strong>, Latin-hypercube sampled`,
              `<strong>5 responses per study</strong>, each with an interior optimum`,
              `<strong>Theoretical parameters</strong> as ƒx columns in the DOE Matrix`,
              `<strong>Replicate test runs</strong> on ~20% of formulas`,
              `Specs with pass/fail and inheritance`,
              `Try it: DOE Matrix <span class="fl-ar fl-ar-e"></span> Analyze <span class="fl-ar fl-ar-e"></span> Designer <span class="fl-ar fl-ar-e"></span> Find optimal`,
            ],
            `<em>Interior Paint</em> · <em>Sports Drink</em> · <em>Brightening Serum</em> · <em>Degreaser Concentrate</em>`
          )}
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${!_demoIsLoaded('doe') ? `
            <button class="${_demoAddBtnClass('doe')}" onclick="loadLargeDemoAdditive()" title="Adds the same dataset on top of your existing data instead of replacing it">
              <span style="margin-right:4px">＋</span> Add Large DOE Demo <span style="font-weight:400">(keep my data)</span>
            </button>` : ''}
            <button class="btn btn-secondary" onclick="loadLargeDemoConfirmed()" title="Deletes everything in this workspace first. A restore point is saved.">
              <span style="margin-right:4px">⊕</span> Replace all with Large DOE Demo
            </button>
          </div>
          ${demoRemoveCardHtml('doe')}
        </div>
      </div>

      ${_showStress ? `
      <div class="card demo-pane" id="demo-pane-stress" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">⚡ Stress Test Demo</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            <strong style="color:var(--danger)">Replaces all data.</strong> Procedurally-generated dataset at "enterprise scale" — exercises the picker / smart search / synonym matcher / DOE Matrix / Test Analytics under load. Useful for perf testing and getting a feel for what TTLab looks like with a real lab's worth of records.
          </p>
          ${_demoFacts(
            [],
            [
              `<strong>Realistic chemistry names</strong> with synonym matching`,
              `<strong>Mass-balanced compositions</strong>, some nested`,
              `<strong>Deterministic</strong> — the same data every run`,
              `<strong>Reports timings</strong> for generation and save`,
            ]
          )}
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px">
            <button class="btn btn-secondary" onclick="loadStressDemoConfirmed('small')" title="200 ingredients · 100 formulas · 300 tests · ~1 MB">
              <span style="margin-right:4px">⚡</span> Small (200 ing · 100 form)
            </button>
            <button class="btn btn-secondary" onclick="loadStressDemoConfirmed('medium')" title="500 ingredients · 300 formulas · 800 tests · ~3 MB">
              <span style="margin-right:4px">⚡⚡</span> Medium (500 ing · 300 form)
            </button>
            <button class="btn btn-secondary" onclick="loadStressDemoConfirmed('large')" title="1000 ingredients · 500 formulas · 1500 tests · ~5.5 MB · may trip quota guard">
              <span style="margin-right:4px">⚡⚡⚡</span> Large (1000 ing · 500 form)
            </button>
          </div>
          ${demoRemoveCardHtml('stress')}
          <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:8px">
            For engineering perf testing, not real lab data. Each tier triple-confirms before wiping current data.
          </div>
        </div>
      </div>` : ''}
      `, true, _shared, 'Demo data changes the shared workspace, so only its owner can add or remove it.'), p4: _dataFoldSection('mydata', 'My Data', `
      <!-- Export + Import sit together as the backup/restore pair. -->
      <div class="card">
        <div class="card-header"><h2 style="font-size:14px">Export</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:14px;line-height:1.5">
            Everything ${_onCloud ? 'in this workspace' : 'on this device'} as one JSON file, attachments included.
          </p>
          <button class="btn btn-primary fl-viewer-ok" ${_exportBlocked ? 'disabled ' : ''}onclick="exportData()"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> Export JSON</button>
          ${_exportBlocked ? `<p class="fl-data-why">${esc(_exportBlocked)}</p>` : ''}
        </div>
      </div>

      <!-- Import bundle stays here (ADDITIVE — safe). The destructive "Import
           JSON" (restore/replace) moved to the foldable Danger zone below.
           "Document storage" removed — documents now auto-upload to the cloud. -->
      <div class="card">
        <div class="card-header"><h2 style="font-size:14px">Import bundle (add)</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:14px;line-height:1.5">
            Adds a file's records ${_onCloud ? 'to this workspace' : 'to this browser'}; matching records are reused.
          </p>
          <button class="btn btn-secondary" ${_importBlocked ? 'disabled ' : ''}onclick="importBundleClick()">${ICON.upload} Import bundle (add)…</button>
          ${_importBlocked ? `<p class="fl-data-why">${esc(_importBlocked)}</p>` : ''}
        </div>
      </div>
      ${_dataSpecRereadCardHtml()}

      `, true), p5: _dataFoldSection('storage', 'Storage &amp; backups' + ((typeof _dataStorageSummary === 'function') ? _dataStorageSummary() : ''), `      ${!_meterHere ? '' : `<!-- Storage meter + snapshot. Cloud workspaces measure the
           workspace buckets + account buckets; local mode measures this browser.
           Same segments, colours and zoom either way — only the store differs. -->
      <div class="card" style="max-width:900px;margin-bottom:18px">
        <div class="card-header"><h2 style="font-size:14px">${_cloudHere ? 'Cloud storage' : 'Local storage'}</h2></div>
        <div class="card-body" style="padding:14px 16px">
          <div id="${_cloudHere ? 'data-cloud-storage' : 'data-local-storage'}"><div style="color:var(--text-muted);font-size:12px">Loading storage usage…</div></div>
        </div>
      </div>`}

      ${(_hideRestore || _shared) ? '' : _dataRestoreCardHtml()}
      ${typeof renderBackupsCardHtml === 'function' ? renderBackupsCardHtml() : ''}
      ${typeof flTourDiscardCardHtml === 'function' ? flTourDiscardCardHtml() : ''}
      `, false, false, '', true), p6: _shared ? ' data-fold-locked' : '', p7: _shared
          ? ' disabled title="Importing over or wiping this workspace is the owner\'s to do."'
          : ` onclick="var o=this.classList.toggle('open');this.nextElementSibling.style.display=o?'block':'none';this.setAttribute('aria-expanded',o)"`, p8: _shared ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.5c23662faa", { defaultValue: "<span class=\"data-fold-lock\">owner only</span>" }) : ('<span class="data-fold-lock">owner only</span>')) : '', p9: _onCloud
              ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.b40d301aeb", { defaultValue: "Replaces this cloud workspace with a backup file, <strong>for everyone in it</strong>. A restore point is saved first." }) : ('Replaces this cloud workspace with a backup file, <strong>for everyone in it</strong>. A restore point is saved first.'))
              : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.ad2a06c64b", { defaultValue: "Replaces everything on this device with a backup file. A restore point is saved first." }) : ('Replaces everything on this device with a backup file. A restore point is saved first.')), p10: ICON.upload, p11: _onCloud ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.6a8431d6e8", { defaultValue: "Erase cloud workspace" }) : ('Erase cloud workspace')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.5fdd7f6770", { defaultValue: "Wipe all data" }) : ('Wipe all data')), p12: _onCloud
              ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.0b88601c16", { defaultValue: "Empties this workspace <strong>for everyone in it</strong>. You can recover it in Trash." }) : ('Empties this workspace <strong>for everyone in it</strong>. You can recover it in Trash.'))
              : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.a0625418fa", { defaultValue: "Empties this browser, <strong>Trash and history included</strong>. <em>Restore previous data</em> undoes it." }) : ('Empties this browser, <strong>Trash and history included</strong>. <em>Restore previous data</em> undoes it.')), p13: _onCloud ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.6a8431d6e8", { defaultValue: "Erase cloud workspace" }) : ('Erase cloud workspace')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.2f059aef1b", { defaultValue: "Wipe All Data" }) : ('Wipe All Data')) }) : (`
    ${_tgt === 'settings-data-content' ? '' : _dataStoreHeaderHtml()}
    ${_dataHelpPanelHtml()}
    ${_meterHere ? '' : `<!-- Compact snapshot strip — only when there is no meter card to sit under -->
    <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:10px 14px;margin-bottom:18px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:8px;font-size:12.5px;color:var(--dk-text-3, #475569);max-width:900px">${_snapshotInner()}
    </div>`}

    <div class="data-grid">

      ${_dataFoldSection('demos', 'Demo datasets', `
      <!-- One flat strip, not two sections. Used to be split by what loading one
           DOES to your workspace (replace vs add) — the safety-relevant axis,
           so it was the one the UI showed. That stopped being true 2026-09-22:
           every dataset here except Stress Test now offers BOTH a Load
           (replace) and an Add (keep your data) button, so a "these six replace
           everything" header sitting over five cards that also have a safe Add
           option was actively misleading, not just stale — worse than a flat
           list, since it could talk someone out of clicking a card that was
           actually safe to explore. The real per-action signal already lives on
           each card's own Load/Add buttons (red vs green); the one dataset that's STILL replace-only (Stress Test)
           gets an inline ⚠ on its tab instead of a whole section for one item. -->
      <div id="demo-tabs" style="margin-bottom:14px;grid-column:1/-1">
        <div class="tabs" style="flex-wrap:wrap">
          <div class="tab active" onclick="_dataDemoTab(this,'showcase')"><span class="demo-tab-ico">★</span> Showcase${_demoTabDot('showcase')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'seed')"><span class="demo-tab-ico">◇</span> Bread + Paint${_demoTabDot('seed')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'tr')"><span class="demo-tab-ico">∿</span> Test Reports${_demoTabDot('tr')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'nested')"><span class="demo-tab-ico">⇄</span> Nested + Actuals${_demoTabDot('nested')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'doe')"><span class="demo-tab-ico">⊕</span> Large DOE${_demoTabDot('doe')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'meas')"><span class="demo-tab-ico"><span class="fl-doe" aria-hidden="true"></span></span> Measurement Types${_demoTabDot('meas')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'metro')"><span class="demo-tab-ico">⌖</span> Metrology${_demoTabDot('metro')}</div>
          <div class="tab" onclick="_dataDemoTab(this,'qcs')"><span class="demo-tab-ico">∿</span> QC time series${_demoTabDot('qcs')}</div>
          ${_showStress ? `<div class="tab" onclick="_dataDemoTab(this,'stress')" title="The one dataset here that's still replace-only"><span class="demo-tab-ico">⚡</span> Stress Test <span style="color:var(--dk-amber-fg, #b45309)">⚠</span>${_demoTabDot('stress')}</div>` : ''}
        </div>
      </div>

      <!-- Showcase — the flagship multi-industry dataset (Paint, Cosmetic, Food,
           Pharma, Cleaning, Adhesives, Epoxy, Haircare, Fragrance), curated to light up EVERY major
           feature. Default tab. -->
      <div class="card demo-pane" id="demo-pane-showcase" style="grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">★ Showcase Demo <span style="font-weight:400;color:var(--text-muted);font-size:12px">(the full product, nine industries)</span></h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            One curated account spanning <strong>Coatings, Cosmetics, Food, Pharma, Cleaning, Adhesives, Haircare &amp; 2K Epoxy</strong> — built to show off every major capability at once.
          </p>
          ${_demoFacts(
            [[9, 'projects'], [82, 'ingredients'], [24, 'formulas'], [27, 'batches'], [26, 'samples'], [68, 'test reports'], [26, 'inventory lots']],
            [
              `<strong>Real chemistry</strong> — CAS, density, GHS safety and regulatory status`,
              `<strong>Inventory lots</strong> with COA / SDS / PDS documents`,
              `<strong>Theoretical parameters</strong> with cross-references and pinned chips`,
              `<strong>Nested sub-formula</strong>, batch actuals and 3-level lineage`,
              `<strong>Reactive chemistry</strong>: a 2K epoxy kit, index ladder 90–110, one batch off-ratio`,
              `<strong>Stability series</strong> with out-of-spec points`,
              `<strong>Fragrance compliance</strong>: IFRA limits and EU allergens on an oil and its lotion`,
              `Equipment library · composition overrides · audit history`,
            ],
            `<em>Interior Matte Paint</em> · <em>Brightening Serum</em> · <em>Vanilla Protein Shake</em> · <em>IR Tablets</em> (250 / 400 mg) · <em>Surfactant Cleaners</em> · <em>Waterborne PSAs</em> · <em>Shampoos</em> · <em>2K Epoxy Floor</em> · <em>Citrus Bloom Fragrance</em>`
          )}
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${!_demoIsLoaded('showcase') ? `
            <button class="${_demoAddBtnClass('showcase')}" onclick="loadShowcaseDemoAdditive()" title="Adds the same dataset on top of your existing data instead of replacing it">
              <span style="margin-right:4px">＋</span> Add Showcase Demo <span style="font-weight:400">(keep my data)</span>
            </button>` : ''}
            <button class="btn btn-secondary" onclick="loadShowcaseDemoConfirmed()" title="Deletes everything in this workspace first. A restore point is saved.">
              <span style="margin-right:4px">★</span> Replace all with Showcase Demo
            </button>
          </div>
          ${demoRemoveCardHtml('showcase')}
        </div>
      </div>

      <!-- Test Reports Demo — paint-stability dataset for the viz plots. -->
      <div class="card demo-pane" id="demo-pane-tr" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px"><img class="emoji-icon-lg" src="icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt=""> Test Reports Demo</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            Showcase paint-stability dataset designed to exercise every Test Reports, Stability, and statistics plot.
          </p>
          ${_demoFacts(
            [[3, 'formulas'], [7, 'batches'], [7, 'samples'], [34, 'test reports'], [460, 'measurements', 'over 12 months']],
            [
              `<strong>Premium Acrylic Paint</strong> — mixed real-world data`,
              `<strong>Eco Latex Wall Paint</strong> — a tight-QC baseline`,
              `<strong>High-Gloss Enamel</strong> — planted drift and an out-of-spec outlier`,
              `One shared test panel with specs`,
              `Drift highlights and per-formula Test Performance cards`,
              `Audit log · 1 incomplete test`,
            ]
          )}
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${!_demoIsLoaded('tr') ? `
            <button class="${_demoAddBtnClass('tr')}" onclick="loadTestResultsDemoAdditive()" title="Adds the same dataset on top of your existing data instead of replacing it">
              <span style="margin-right:4px">＋</span> Add Test Reports Demo <span style="font-weight:400">(keep my data)</span>
            </button>` : ''}
            <button class="btn btn-secondary" onclick="loadTestResultsDemoConfirmed()" title="Deletes everything in this workspace first. A restore point is saved.">
              <img class="emoji-icon" src="icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt="" style="margin-right:4px"> Replace all with Test Reports Demo
            </button>
          </div>
          ${demoRemoveCardHtml('tr')}
        </div>
      </div>

      <div class="card demo-pane" id="demo-pane-seed" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">◇ Bread + Paint Starter</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            A small starter: two projects covering the basic TTLab workflow end to end.
          </p>
          ${_demoFacts(
            [[2, 'projects'], [8, 'ingredients'], [6, 'formulas'], [8, 'batches', '3 derived'], [5, 'samples'], [2, 'test reports']],
            [
              `<strong>Make a Bread</strong> — 3 variants on one base`,
              `<strong>Make a Paint</strong> — 3 variants on one base`,
              `2 test panels with specs`,
              `Audit history · 2 incomplete tests`,
              `Drift highlights on bread and paint`,
            ]
          )}
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${!_demoIsLoaded('seed') ? `
            <button class="${_demoAddBtnClass('seed')}" onclick="loadSeedDataAdditive()" title="Adds the same dataset on top of your existing data instead of replacing it">
              <span style="margin-right:4px">＋</span> Add Bread + Paint <span style="font-weight:400">(keep my data)</span>
            </button>` : ''}
            <button class="btn btn-secondary" onclick="loadSeedDataConfirmed()" title="Deletes everything in this workspace first. A restore point is saved.">
              <span style="margin-right:4px">◇</span> Replace all with Bread + Paint Starter
            </button>
          </div>
          ${demoRemoveCardHtml('seed')}
        </div>
      </div>

      <div class="card demo-pane" id="demo-pane-meas" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px"><span class="fl-doe" aria-hidden="true"></span> Measurement Types Demo</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            One report for every Tier 1+2 measurement type.
          </p>
          ${_demoFacts(
            [[1, 'project'], [1, 'formula'], [1, 'batch'], [1, 'sample'], [1, 'panel'], [8, 'test reports']],
            [
              `<strong>pH triplicate</strong> — replicates with mean ± stdev`,
              `<strong>Tensile stress-strain</strong> — time-series plot`,
              `<strong>Particle size</strong> — D10–D90 distribution`,
              `<strong>Coating hardness</strong> — ordinal measurements`,
              `<strong>Mixed QC panel</strong> — all 5 types in one report`,
              `<strong>pH stability series</strong> — drift across day 30/60/90 pulls`,
              `Specs inherited from a real panel`,
              `9 audit entries over 14 days`,
            ]
          )}
          <button class="${_demoAddBtnClass('meas')}" onclick="loadTestingDemoData()">
            <span style="margin-right:4px"><span class="fl-doe" aria-hidden="true"></span></span> ${_demoAddBtnLabel('meas', 'Add Measurement Types Demo', 'Reload or add a copy')}
          </button>
          ${demoRemoveCardHtml('meas')}
        </div>
      </div>

      <!-- Metrology Demo — the drift-vs-variation lesson the portfolio demo
           can't carry: replicate scatter, a recalibration episode, and two
           errors that cancel. Additive. -->
      <div class="card demo-pane" id="demo-pane-metro" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">⌖ Metrology Demo <span style="font-weight:400;color:var(--text-muted);font-size:12px">— telling the instrument apart from the material</span></h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            Instrument drift and real batch-to-batch variation look identical in a product time-series — both are a number walking one way. This dataset is three cases where telling them apart actually matters, built for <strong>Test Analytics → Instrument Drift</strong>.
          </p>
          ${_demoFacts(
            [[3, 'viscometers'], [1, 'reference material'], [1, 'production line'], [24, 'reports'], [56, 'measurements']],
            [
              `<strong>Precision vs accuracy</strong> — on target, but replicate scatter widens`,
              `<strong>Drift is an episode</strong> — +8.5%, recalibrated, nets +0.4% overall`,
              `<strong>Two errors that cancel</strong> — a flat release chart hides a real process drop`,
              `Every measurement attributed at <strong>row level</strong>`,
            ]
          )}
          <button class="${_demoAddBtnClass('metro')}" onclick="loadMetrologyDemoData()">
            <span style="margin-right:4px">⌖</span> ${_demoAddBtnLabel('metro', 'Add Metrology Demo', 'Add another copy')}
          </button>
          ${demoRemoveCardHtml('metro')}
        </div>
      </div>

      <div class="card demo-pane" id="demo-pane-qcs" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">∿ QC time series <span style="font-weight:400;color:var(--text-muted);font-size:12px">— 24 months of monthly release QC, one shampoo family</span></h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            A long, honest QC record to play the
            <strong>Compare Results</strong> and <strong>Stability &amp; Trends</strong> plots against — every number is fixed, so it reads the same on every load.
          </p>
          ${_demoFacts(
            [],
            [
              `<strong>A drift that crosses spec</strong> — viscosity hits its limit at month 20, with a 40 °C twin`,
              `<strong>An episode, not a trend</strong> — three months out of control, then recovers`,
              `<strong>Passing but close</strong> — pH near its limit`,
              `<strong>Specs that differ</strong> — one product on its own panel`,
              `<strong>The bench changed</strong> — viscometer swapped at month 12`,
              `<strong>Replicates + gaps</strong> — pH triplicates, one report a reading short`,
            ]
          )}
          <button class="${_demoAddBtnClass('qcs')}" onclick="loadQcSeriesDemo()">
            <span style="margin-right:4px">∿</span> ${_demoAddBtnLabel('qcs', 'Add QC time series', 'Add another copy')}
          </button>
          ${demoRemoveCardHtml('qcs')}
        </div>
      </div>

      <div class="card demo-pane" id="demo-pane-nested" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">⇄ Nested + Actuals Demo</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            End-to-end test of sub-formula nesting × batch actuals × sample overrides × <strong>batch lineage</strong> × DOE Matrix.
          </p>
          ${_demoFacts(
            [[1, 'project'], [8, 'ingredients'], [5, 'formulas', '3 sub + 2 top-level'], [7, 'batches'], [12, 'samples'], [12, 'test reports'], [1, 'QC panel']],
            [
              `<strong>Sub-formula nesting</strong> — two paints share Base Premix + Color Concentrate`,
              `<strong>Batch actuals</strong> with deviation flags`,
              `<strong>3-level batch lineage</strong> — paint <span class="fl-ar fl-ar-e"></span> coated panels <span class="fl-ar fl-ar-e"></span> weathered`,
              `<strong>Sample-level override</strong> that beats the batch`,
              `DOE Matrix opens at Sample grain with <strong>Use measured</strong> on`,
            ]
          )}
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${!_demoIsLoaded('nested') ? `
            <button class="${_demoAddBtnClass('nested')}" onclick="loadNestedActualsDemoAdditive()" title="Adds the same dataset on top of your existing data instead of replacing it">
              <span style="margin-right:4px">＋</span> Add Nested + Actuals <span style="font-weight:400">(keep my data)</span>
            </button>` : ''}
            <button class="btn btn-secondary" onclick="loadNestedActualsDemoConfirmed()" title="Deletes everything in this workspace first. A restore point is saved.">
              <span style="margin-right:4px">⇄</span> Replace all with Nested + Actuals Demo
            </button>
          </div>
          ${demoRemoveCardHtml('nested')}
        </div>
      </div>

      <div class="card demo-pane" id="demo-pane-doe" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">⊕ Large DOE Demo</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            A big dataset for the DOE Matrix and analytics.
          </p>
          ${_demoFacts(
            [[4, 'DOE studies'], [200, 'formulas', '60 + 60 + 60 + 20'], [200, 'batches'], [200, 'samples'], [280, 'test reports'], [4, 'test panels', 'one per study']],
            [
              `<strong>Degreaser</strong> — a constrained 20-run design with replicated center points`,
              `<strong>5 ingredient factors per formula</strong>, Latin-hypercube sampled`,
              `<strong>5 responses per study</strong>, each with an interior optimum`,
              `<strong>Theoretical parameters</strong> as ƒx columns in the DOE Matrix`,
              `<strong>Replicate test runs</strong> on ~20% of formulas`,
              `Specs with pass/fail and inheritance`,
              `Try it: DOE Matrix <span class="fl-ar fl-ar-e"></span> Analyze <span class="fl-ar fl-ar-e"></span> Designer <span class="fl-ar fl-ar-e"></span> Find optimal`,
            ],
            `<em>Interior Paint</em> · <em>Sports Drink</em> · <em>Brightening Serum</em> · <em>Degreaser Concentrate</em>`
          )}
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${!_demoIsLoaded('doe') ? `
            <button class="${_demoAddBtnClass('doe')}" onclick="loadLargeDemoAdditive()" title="Adds the same dataset on top of your existing data instead of replacing it">
              <span style="margin-right:4px">＋</span> Add Large DOE Demo <span style="font-weight:400">(keep my data)</span>
            </button>` : ''}
            <button class="btn btn-secondary" onclick="loadLargeDemoConfirmed()" title="Deletes everything in this workspace first. A restore point is saved.">
              <span style="margin-right:4px">⊕</span> Replace all with Large DOE Demo
            </button>
          </div>
          ${demoRemoveCardHtml('doe')}
        </div>
      </div>

      ${_showStress ? `
      <div class="card demo-pane" id="demo-pane-stress" style="display:none;grid-column:1/-1">
        <div class="card-header"><h2 style="font-size:14px">⚡ Stress Test Demo</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:8px;line-height:1.5">
            <strong style="color:var(--danger)">Replaces all data.</strong> Procedurally-generated dataset at "enterprise scale" — exercises the picker / smart search / synonym matcher / DOE Matrix / Test Analytics under load. Useful for perf testing and getting a feel for what TTLab looks like with a real lab's worth of records.
          </p>
          ${_demoFacts(
            [],
            [
              `<strong>Realistic chemistry names</strong> with synonym matching`,
              `<strong>Mass-balanced compositions</strong>, some nested`,
              `<strong>Deterministic</strong> — the same data every run`,
              `<strong>Reports timings</strong> for generation and save`,
            ]
          )}
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px">
            <button class="btn btn-secondary" onclick="loadStressDemoConfirmed('small')" title="200 ingredients · 100 formulas · 300 tests · ~1 MB">
              <span style="margin-right:4px">⚡</span> Small (200 ing · 100 form)
            </button>
            <button class="btn btn-secondary" onclick="loadStressDemoConfirmed('medium')" title="500 ingredients · 300 formulas · 800 tests · ~3 MB">
              <span style="margin-right:4px">⚡⚡</span> Medium (500 ing · 300 form)
            </button>
            <button class="btn btn-secondary" onclick="loadStressDemoConfirmed('large')" title="1000 ingredients · 500 formulas · 1500 tests · ~5.5 MB · may trip quota guard">
              <span style="margin-right:4px">⚡⚡⚡</span> Large (1000 ing · 500 form)
            </button>
          </div>
          ${demoRemoveCardHtml('stress')}
          <div style="font-size:11px;color:var(--dk-faint, #94a3b8);margin-top:8px">
            For engineering perf testing, not real lab data. Each tier triple-confirms before wiping current data.
          </div>
        </div>
      </div>` : ''}
      `, true, _shared, 'Demo data changes the shared workspace, so only its owner can add or remove it.')}

      ${_dataFoldSection('mydata', 'My Data', `
      <!-- Export + Import sit together as the backup/restore pair. -->
      <div class="card">
        <div class="card-header"><h2 style="font-size:14px">Export</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:14px;line-height:1.5">
            Everything ${_onCloud ? 'in this workspace' : 'on this device'} as one JSON file, attachments included.
          </p>
          <button class="btn btn-primary fl-viewer-ok" ${_exportBlocked ? 'disabled ' : ''}onclick="exportData()"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> Export JSON</button>
          ${_exportBlocked ? `<p class="fl-data-why">${esc(_exportBlocked)}</p>` : ''}
        </div>
      </div>

      <!-- Import bundle stays here (ADDITIVE — safe). The destructive "Import
           JSON" (restore/replace) moved to the foldable Danger zone below.
           "Document storage" removed — documents now auto-upload to the cloud. -->
      <div class="card">
        <div class="card-header"><h2 style="font-size:14px">Import bundle (add)</h2></div>
        <div class="card-body" style="padding:18px">
          <p style="color:var(--text-muted);font-size:13px;margin-bottom:14px;line-height:1.5">
            Adds a file's records ${_onCloud ? 'to this workspace' : 'to this browser'}; matching records are reused.
          </p>
          <button class="btn btn-secondary" ${_importBlocked ? 'disabled ' : ''}onclick="importBundleClick()">${ICON.upload} Import bundle (add)…</button>
          ${_importBlocked ? `<p class="fl-data-why">${esc(_importBlocked)}</p>` : ''}
        </div>
      </div>
      ${_dataSpecRereadCardHtml()}

      `, true)}

      ${_dataFoldSection('storage', 'Storage &amp; backups' + ((typeof _dataStorageSummary === 'function') ? _dataStorageSummary() : ''), `      ${!_meterHere ? '' : `<!-- Storage meter + snapshot. Cloud workspaces measure the
           workspace buckets + account buckets; local mode measures this browser.
           Same segments, colours and zoom either way — only the store differs. -->
      <div class="card" style="max-width:900px;margin-bottom:18px">
        <div class="card-header"><h2 style="font-size:14px">${_cloudHere ? 'Cloud storage' : 'Local storage'}</h2></div>
        <div class="card-body" style="padding:14px 16px">
          <div id="${_cloudHere ? 'data-cloud-storage' : 'data-local-storage'}"><div style="color:var(--text-muted);font-size:12px">Loading storage usage…</div></div>
        </div>
      </div>`}

      ${(_hideRestore || _shared) ? '' : _dataRestoreCardHtml()}
      ${typeof renderBackupsCardHtml === 'function' ? renderBackupsCardHtml() : ''}
      ${typeof flTourDiscardCardHtml === 'function' ? flTourDiscardCardHtml() : ''}
      `, false, false, '', true)}

      <!-- Foldable Danger zone (security-tab style): Import (restore/replace) + Wipe.
           On a shared workspace both are owner-only, so it is shut and disabled. -->
      <div class="sec-box sec-danger-box${_shared ? ' data-fold-locked' : ''}" style="grid-column:1/-1;margin-top:8px">
        <button type="button" class="sec-box-head sec-fold" aria-expanded="false"${_shared
          ? ' disabled title="Importing over or wiping this workspace is the owner\'s to do."'
          : ` onclick="var o=this.classList.toggle('open');this.nextElementSibling.style.display=o?'block':'none';this.setAttribute('aria-expanded',o)"`}>
          <span>Danger zone</span>${_shared ? '<span class="data-fold-lock">owner only</span>' : ''}<span class="sec-fold-chev" aria-hidden="true"></span>
        </button>
        <div style="display:none;padding:0 16px 16px">
          <div style="margin-bottom:16px">
            <div style="font-size:13.5px;font-weight:600;margin-bottom:6px">Import</div>
            <p style="color:var(--text-muted);font-size:13px;margin-bottom:12px;line-height:1.5">${_onCloud
              ? 'Replaces this cloud workspace with a backup file, <strong>for everyone in it</strong>. A restore point is saved first.'
              : 'Replaces everything on this device with a backup file. A restore point is saved first.'} To keep your data, use <em>Import bundle (add)</em> instead.</p>
            <button class="btn btn-secondary" onclick="importDataClick()">${ICON.upload} Import JSON</button>
          </div>
          <div style="border-top:1px solid var(--border);padding-top:16px">
            <div style="font-size:13.5px;font-weight:600;margin-bottom:6px;color:var(--danger)">⌦ ${_onCloud ? 'Erase cloud workspace' : 'Wipe all data'}</div>
            <p style="color:var(--dk-red-fg, #7f1d1d);font-size:13px;margin-bottom:12px;line-height:1.5">${_onCloud
              ? 'Empties this workspace <strong>for everyone in it</strong>. You can recover it in Trash.'
              : 'Empties this browser, <strong>Trash and history included</strong>. <em>Restore previous data</em> undoes it.'}</p>
            <button class="btn btn-danger" onclick="wipeAllDataConfirmed()"><span style="margin-right:4px">⌦</span> ${_onCloud ? 'Erase cloud workspace' : 'Wipe All Data'}</button>
          </div>
        </div>
      </div>
    </div>
  `));
  if (_kept) flPutFilled(_kept);   // the boxes below keep what they showed until their fetch answers
  // Fill the Pro cloud-storage bar + reclaim link after paint (async — reads
  // the workspace_storage_usage RPC). No-op off cloud / when the card is absent.
  if (typeof window !== 'undefined' && window.__pro && typeof window.proFillCloudStorageBar === 'function'
      && document.getElementById('data-cloud-storage')) {
    requestAnimationFrame(() => { window.proFillCloudStorageBar('data-cloud-storage'); });
  }
  // Local mode gets the same treatment from the same place — reads
  // navigator.storage.estimate() + the backups IDB, so it is async too.
  if (document.getElementById('data-local-storage')) {
    requestAnimationFrame(() => { _fillLocalStorageBar('data-local-storage'); });
  }
  // Fill the on-device backups list (async — reads IndexedDB) + the cloud list.
  if (typeof _bkHydrateList === 'function' && document.getElementById('bk-list')) {
    requestAnimationFrame(() => { _bkHydrateList(); });
  }
  if (typeof _bkHydrateCloud === 'function' && document.getElementById('bk-cloud-list')) {
    requestAnimationFrame(() => { _bkHydrateCloud(); });
  }
}

// ---- Wipe all data (Danger Zone) ----
// Empties every list in db without loading a replacement. Same
// confirm-then-typed-RESET pattern as the seed loader so an accidental
// click can't nuke real data.
async function wipeAllDataConfirmed(_confirmed, _noBackupAcked) {
  // Never let a member wipe a workspace they don't own — the wipe propagates to
  // the shared cloud, which would destroy the owner's (and every member's) data.
  if (_isMemberOfOthersWorkspace()) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.19ea41f0cd", { defaultValue: "This is a shared workspace you don’t own — only its owner can wipe it. Switch to your own workspace first." }) : ('This is a shared workspace you don’t own — only its owner can wipe it. Switch to your own workspace first.')));
    return;
  }
  // Every collection, not a fixed seven: a workspace holding only equipment or
  // lots used to count as empty ("nothing to wipe") and could not be wiped, and
  // the confirm never named the methods, lots or notebook it was about to take.
  const counts = recordCounts(db);
  const total = recordTotal(db);

  // Cloud propagation only when an actual CLOUD workspace is the ACTIVE store.
  // In Pro "Local Storage" mode the on-device store is active (a separate store),
  // so a wipe there stays purely local and never touches the cloud workspace — a
  // data action only affects the currently open store. NOTE: getCurrentUser() now
  // DOES return a user in local mode (the workspace still resolves online), so we
  // must explicitly exclude local mode here — otherwise a local wipe mislabels
  // itself as a "cloud wipe" and tries to erase the cloud.
  const _localMode = (function () { try { return (typeof flIsLocalMode === 'function' ? flIsLocalMode() : localStorage.getItem('formlab_pro_local_mode') === '1'); } catch (_) { return false; } })();
  const cloudActive = !_localMode && !!(window.__pro
    && typeof window.__pro.publishLocalToCloud === 'function'
    && typeof window.__pro.getCurrentUser === 'function'
    && (function () { const u = window.__pro.getCurrentUser(); return u && u.workspaceId; })());

  // Local is empty. For local-only there's genuinely nothing to do. With a cloud
  // workspace open the CLOUD may still hold orphaned rows (e.g. an earlier
  // local-only wipe never reached the cloud) that other members still see — so
  // allow a force cloud-clear.
  const cloudOnly = (total === 0 && cloudActive);
  if (total === 0 && !cloudActive) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.222847b41b", { defaultValue: "Database is already empty — nothing to wipe." }) : ('Database is already empty — nothing to wipe.')));
    return;
  }

  // The confirm in the app's confirm style (Dec 2026, Dan: "still excessive"): the question as the title,
  // what it takes in one line (the counts), and how to get it back. A cloud erase moves the records to
  // Trash and saves a "Restore previous data" snapshot; a local wipe empties Trash too, so only the snapshot.
  const countLine = RECORD_KEYS.filter(k => counts[k]).map(k => `${counts[k]} ${recordLabel(k, counts[k])}`).join(', ');
  const summary = cloudOnly
    ? flMsg('ui.dat.wipe_cloud_only', null, "This device is already empty, but the workspace may still hold records other members see. You can recover them in Trash.")
    : cloudActive
      ? flMsg('ui.dat.wipe_cloud_summary', { p0: countLine }, "{{p0}}, for everyone in this workspace. You can recover them in Trash.")
      : flMsg('ui.dat.wipe_local_summary', { p0: countLine }, "{{p0}}, with Trash and history. <em>Restore previous data</em> undoes it.");
  if (!_confirmed) {
    // A hold instead of a retype: the button counts down so the line gets read.
    confirmDataAction({
      title: cloudActive ? (cloudOnly ? flMsg('ui.dat.wipe_clear_cloud_q', null, "Clear this cloud workspace?") : flMsg('ui.dat.wipe_erase_cloud_q', null, "Erase this cloud workspace?")) : flMsg('ui.dat.wipe_local_q', null, "Wipe all data on this device?"),
      message: summary,
      cooldownMs: 3000,   // the 3s hold every big erase uses
      confirmLabel: cloudActive ? flMsg('ui.skt.tool.erase') : flMsg('ui.dat.wipe_everything', null, "Wipe everything"),
      danger: true,
      onConfirm: () => wipeAllDataConfirmed(true),
    });
    return;
  }

  // A snapshot goes to IndexedDB. When that's failing there is nowhere to keep
  // one, and the wipe would be undoable in name only. Say so in its own step rather than
  // burying it in the first confirm — with a 3s hold so it gets read.
  if (total > 0 && typeof canCaptureRestorePoint === 'function'
      && !canCaptureRestorePoint() && !_noBackupAcked) {
    confirmDataAction({
      title: flMsg('ui.dat.no_undo_title', null, "This cannot be undone"),
      message: flMsg('ui.dat.no_undo_1', null, "TTLab normally saves a snapshot right before a wipe so you can undo it.\n\n") +
        flMsg('ui.dat.no_undo_2', null, "It can’t this time — this browser’s storage isn’t saving, so there is nowhere to keep one. ") +
        flMsg('ui.dat.no_undo_3', null, "If you continue, the “Restore previous data” option will NOT be available.\n\n") +
        flMsg('ui.dat.no_undo_4', null, "Export a backup first if you want one."),
      confirmLabel: flMsg('ui.dat.no_undo_confirm', null, "Continue without a backup"),
      danger: true,
      cooldownMs: 3000,
      onConfirm: () => wipeAllDataConfirmed(true, true),
    });
    return;
  }

  // Snapshot the current data first so the wipe is undoable ("Restore previous
  // data" card). Best-effort — never blocks the wipe.
  if (typeof captureRestorePoint === 'function' && total > 0) {
    captureRestorePoint(cloudActive ? flMsg('ui.dat.rp_erase_cloud', null, "Erase cloud workspace") : flMsg('ui.dat.rp_wipe_all', null, "Wipe all data"));
  }

  const _emptyDataset = {
    projects: [], ingredients: [], formulations: [],
    batches: [],  samples: [],     testResults: [],
    templates: [], parameters: [], equipment: [], trash: [], auditLog: [],
    assembler: { filterFormulationIds: [], hiddenCols: [], cellOverrides: {}, customRows: [] },
    colConfig: {},
  };

  if (cloudActive && window.__pro && typeof window.__pro.eraseCloudData === 'function') {
    // CLOUD workspace: the SERVER is the source of truth and the local store is
    // just a temp mirror — emptying it alone does nothing (the next pull re-fills
    // it). So erase the cloud DIRECTLY (eraseCloudData tombstones every row for all
    // members, recoverable from Trash) and let it clear the local cache on success.
    // Crucially we do this FIRST and DON'T pre-empty local: if the erase fails or
    // we're offline, nothing is destroyed and the user still has their data.
    let r = null;
    try { r = await window.__pro.eraseCloudData(); }
    catch (e) { console.warn('[wipe] cloud erase failed', e); r = { ok: false, reason: 'error' }; }
    if (!r || !r.ok) {
      toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.b5edb4299a", { defaultValue: "Cloud NOT erased ({{p0}}) — nothing was deleted. Reconnect and try again.", p0: (r && r.reason) || 'offline' }) : (`Cloud NOT erased (${(r && r.reason) || 'offline'}) — nothing was deleted. Reconnect and try again.`)));
      return;   // abort: local left intact
    }
    // eraseCloudData already cleared the entity arrays + saved. Also clear favorites
    // + recents (they keep a cloud copy the union would otherwise re-add).
    if (typeof favoritesClearAll === 'function') favoritesClearAll();
    if (typeof recentsClearAll === 'function') recentsClearAll();
    // The demo manifests describe records that are now gone. They ride the
    // workspace-settings blob, not an entity table, so the erase above never
    // touched them: the tabs kept their "loaded" dots after a wipe. Push the
    // empty list now (the pull merges by key, so a local clear alone would come
    // back). The local path needs nothing: applyDataset() resets them.
    (db.demoLoads || []).forEach(d => { if (d && typeof demoMarkRemoved === 'function') demoMarkRemoved(d.key); });
    db.demoLoads = [];
    if (typeof _proSettingsChanged === 'function') _proSettingsChanged();
    saveDB();
    if (typeof _audit === 'function') _audit('delete', 'database', null, cloudOnly ? 'Force-erased cloud workspace (local already empty)' : 'Erased cloud workspace (Danger Zone)');
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.8b2e977e1b", { defaultValue: "Cloud workspace erased — {{p0}} record{{p1}} moved to Trash. Undo from Settings → Data → Restore.", p0: r.removed, p1: r.removed === 1 ? '' : 's' }) : (`Cloud workspace erased — ${r.removed} record${r.removed === 1 ? '' : 's'} moved to Trash. Undo from Settings → Data → Restore.`)));
  } else {
    // LOCAL store (Free, or Pro Local mode): the on-device data IS the store, so
    // emptying it is the actual wipe.
    applyDataset(_emptyDataset);
    if (typeof favoritesClearAll === 'function') favoritesClearAll();
    if (typeof recentsClearAll === 'function') recentsClearAll();
    saveDB();
    if (typeof _audit === 'function') _audit('delete', 'database', null, 'Wiped all data (Danger Zone)');
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.4d590f0d66", { defaultValue: "All data wiped. You can undo from Settings → Data → Restore previous data." }) : ('All data wiped. You can undo from Settings → Data → Restore previous data.')));
  }
  _closeSettingsAndGo('dashboard');
}

// ---- ERP Price Sync modal ----
// Moved out of the Data view's grid into an on-demand modal that the
// Ingredients view's topbar opens. Same URL field + Save + Fetch
// controls as before — just lives next to where the prices it pulls
// actually appear, which is more discoverable for the user who's
// already looking at the ingredient list.
function openErpPriceSyncModal() {
  const url = localStorage.getItem('formlab_erp_url') || '';
  const body = `
    <div style="display:flex;flex-direction:column;gap:14px">
      <div style="font-size:13px;color:var(--text-muted);line-height:1.55">
        ${flMsg('ui.dat.erp_intro', null, "Pull ingredient prices from any URL that returns a JSON array. Each row should look like:")}
        <div style="margin-top:6px"><code style="font-size:11.5px;background:var(--dk-raised, #f1f5f9);padding:3px 8px;border-radius:4px;display:inline-block">{ "uid"|"cas"|"name", "cost_value", "currency", "unit" }</code></div>
        ${flMsg('ui.dat.erp_match', null, "Matching tries uid first, then CAS, then name (case-insensitive).")}
      </div>
      <div>
        <label style="display:block;font-size:11.5px;font-weight:600;color:var(--dk-text-3, #475569);margin-bottom:5px;text-transform:uppercase;letter-spacing:0.05em">${flMsg('ui.dat.erp_feed', null, "Feed URL")}</label>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <input id="erp-url" type="url" placeholder="https://erp.example.com/api/prices.json"
                 value="${esc(url)}"
                 style="flex:1;min-width:280px;padding:7px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px" />
          <button class="btn btn-secondary" onclick="saveErpUrl()">${flMsg('ui.dat.erp_save', null, "⤓ Save URL")}</button>
        </div>
      </div>
      <div>
        <button class="btn btn-primary" onclick="fetchPricesFromErp()"><span class="fl-ar fl-undo"></span> ${flMsg('ui.dat.erp_fetch', null, "Fetch &amp; Apply Now")}</button>
      </div>
      <div id="erp-status" style="font-size:12.5px;color:var(--text-muted);min-height:18px"></div>
    </div>`;
  // Pass a no-op onSave callback so the modal's footer Save button
  // just closes the modal (the real actions are the inline buttons).
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.dialog.modal.a7a88e623e", { defaultValue: "⇅ ERP Price Sync" }) : ('⇅ ERP Price Sync')), body, () => true);
}

function saveErpUrl() {
  const url = document.getElementById('erp-url')?.value.trim() || '';
  if (url && !/^https?:\/\//.test(url)) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.608e50856a", { defaultValue: "URL must start with http:// or https://" }) : ('URL must start with http:// or https://')));
    return;
  }
  localStorage.setItem('formlab_erp_url', url);
  const s = document.getElementById('erp-status');
  if (s) { s.textContent = url ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.text.assigned.9c4683c76a", { defaultValue: "Saved." }) : ('Saved.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.text.assigned.d2c3c9e617", { defaultValue: "Cleared." }) : ('Cleared.')); s.style.color = 'var(--success)'; }
}

async function fetchPricesFromErp() {
  const url = (document.getElementById('erp-url')?.value || localStorage.getItem('formlab_erp_url') || '').trim();
  const status = document.getElementById('erp-status');
  if (!url) {
    if (status) { status.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.text.assigned.a6c82e3e4e", { defaultValue: "No URL configured." }) : ('No URL configured.')); status.style.color = 'var(--danger)'; }
    return;
  }
  if (status) { status.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.text.assigned.8b0a88be53", { defaultValue: "Fetching…" }) : ('Fetching…')); status.style.color = 'var(--text-muted)'; }

  try {
    const res = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('Response is not a JSON array');

    let updated = 0, notFound = 0, skipped = 0;
    const notFoundRows = [];
    for (const r of data) {
      const uid  = (r.uid || r.ingredient_id || '').toString().trim();
      const cas  = (r.cas || '').toString().trim();
      const name = (r.name || '').toString().trim();
      const value = parseFloat(r.cost_value ?? r.cost ?? r.price);
      const currency = (r.currency || 'USD').toString();
      const unit = (r.unit || 'kg').toString();
      if (!isFinite(value)) { skipped++; continue; }

      let ing = null;
      if (uid)        ing = db.ingredients.find(x => x.uid === uid);
      if (!ing && cas)  ing = db.ingredients.find(x => x.cas === cas);
      if (!ing && name) ing = db.ingredients.find(x => (x.name || '').toLowerCase() === name.toLowerCase());
      if (!ing) { notFound++; notFoundRows.push(name || cas || uid); continue; }

      const prev = ing.cost;
      const newCost = { value, currency, unit, source: 'erp', updatedAt: new Date().toISOString() };
      const prevHistory = prev?.history || [];
      const changed = !prev || prev.value !== value || prev.currency !== currency || prev.unit !== unit;
      if (prev && changed) {
        const { history: _h, ...prevSnapshot } = prev;
        newCost.history = [prevSnapshot, ...prevHistory].slice(0, 50);
      } else {
        newCost.history = prevHistory;
      }
      ing.cost = newCost;
      // Cloud sync (Pro): bump updatedAt so the new price wins on cross-device
      // last-write-wins merge, and enqueue a per-ingredient update op. Without
      // this the batch only hit the LOCAL cache (the single saveDB below) and the
      // ERP prices never reached other workspace members until each ingredient
      // was next edited. _proHook no-ops on Free / local-only mode (gated there).
      ing.updatedAt = newCost.updatedAt;
      if (typeof _proHook === 'function') _proHook('ingredient', 'update', ing);
      updated++;
    }
    saveDB();
    if (status) {
      status.style.color = 'var(--success)';
      status.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.html.template.0d1e518cb1", { defaultValue: "Updated <strong>{{p0}}</strong> · Not found <strong>{{p1}}</strong>{{p2}} · Skipped <strong>{{p3}}</strong>", p0: updated, p1: notFound, p2: notFound ? ' (' + notFoundRows.slice(0,3).map(esc).join(', ') + (notFound>3?'…':'') + ')' : '', p3: skipped }) : (`Updated <strong>${updated}</strong> · Not found <strong>${notFound}</strong>${notFound ? ' (' + notFoundRows.slice(0,3).map(esc).join(', ') + (notFound>3?'…':'') + ')' : ''} · Skipped <strong>${skipped}</strong>`));
    }
    renderDataView();  // refresh snapshot counts
  } catch (e) {
    if (status) { status.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.text.assigned.0831b5bc4e", { defaultValue: "Fetch failed: {{p0}}", p0: e?.message || e }) : ('Fetch failed: ' + (e?.message || e))); status.style.color = 'var(--danger)'; }
  }
}

// Demo-dataset tab switcher — one pane visible at a time so the Data
// view stays compact instead of stacking five tall cards.
// Global display-currency preference. Persists via setDisplayCurrency
// (localStorage) so every cost figure across the app re-renders in the
// chosen currency on its next render. Re-renders this view immediately.
// The picker sits in Settings › Preferences: redraw that card, then the view behind Settings in the new currency.
// It used to call renderDataView(), which drew the Data page over whatever view was open behind the window (11j).
function _dataSetDisplayCurrency(code) {
  if (typeof setDisplayCurrency === 'function') setDisplayCurrency(code);
  if (typeof document !== 'undefined' && document.getElementById('settings-prefs-content')) renderPrefsView();
  try { if (typeof navigate === 'function' && typeof currentView !== 'undefined' && currentView) navigate(currentView, _currentParams, true); } catch (_) {}
}

function _dataDemoTab(tabEl, key) {
  document.querySelectorAll('#demo-tabs .tab').forEach(t => t.classList.remove('active'));
  if (tabEl) tabEl.classList.add('active');
  document.querySelectorAll('.demo-pane').forEach(p => {
    p.style.display = (p.id === 'demo-pane-' + key) ? '' : 'none';
  });
}

// Non-destructive demo loader — adds a self-contained Testing Demo project
// with one formula / batch / sample plus 5 test reports exercising every
// Tier 1+2 measurement type. Useful for stress-testing the editors and
// renderers without touching the user's real data.
// ---- Additive-demo cloud sync -------------------------------------------
// Additive demo loaders push records straight into db.* and call saveDB() —
// which only writes the LOCAL cache. For a Pro user those records never reach
// the cloud, so the next login pulls the (unchanged) cloud and the demo
// "vanishes". Fix: after an additive load, enqueue a per-record 'create' for
// everything that was added, via _proHook (the same bridge every create path
// uses; no-ops on Free / local / diverged-draft mode). Parents precede children
// here so FK-referenced rows enqueue first.
const _SYNCED_ENTITY_KEYS = [
  ['projects', 'project'], ['ingredients', 'ingredient'], ['formulations', 'formulation'],
  ['formulaVersions', 'formulaVersion'], ['batches', 'batch'], ['samples', 'sample'],
  ['templates', 'template'], ['parameters', 'parameter'], ['equipment', 'equipment'],
  ['stockMovements', 'stockMovement'], ['lots', 'lot'], ['notebookEntries', 'notebookEntry'],
  ['doeDesigns', 'doeDesign'], ['testResults', 'testResult'],
];
function _demoSyncSnapshot() {
  const snap = {};
  _SYNCED_ENTITY_KEYS.forEach(([k]) => { snap[k] = new Set((db[k] || []).map(r => r && r.id).filter(Boolean)); });
  return snap;
}
// Sent as a RESTORE, not a plain create (Jun, 23 Nov: "i added showcase demo set, but data is not uploaded"). A demo's
// records have FIXED ids, so after "Remove demo data" or an erased workspace the same ids sit in the cloud's Trash.
// Since NR3 (0258, 19 Nov) a save only brings a trashed row back when it says it is a restore; a plain create landed in
// the trashed row and stayed there, and the next pull then took all of it off the device: 0 live, 116 ingredients in
// Trash, and an empty workspace. Adding a demo is the person asking for those records, which is what a restore is.
// On a row that was never there it is an ordinary insert (the server takes the flag out).
function _demoSyncNewRecords(snap) {
  if (typeof _proHook !== 'function' || !snap) return;
  _SYNCED_ENTITY_KEYS.forEach(([k, ent]) => {
    const before = snap[k] || new Set();
    (db[k] || []).forEach(r => { if (r && r.id && !before.has(r.id)) _proHook(ent, 'restore', r); });
  });
}

// ============================================================
// ADDITIVE DEMO LOADERS — shared plumbing
// ------------------------------------------------------------
// Every demo/import in TTLab used to be replace-only (applyDataset() = a
// wholesale `db = next`). loadQcSeriesDemo (js/views/dataQcSeries.js) was the
// first exception — raw db.* pushes, a before/after id-set diff for cloud
// sync instead of a create*() call per record, and a removable manifest
// entry. loadShowcaseDemoAdditive (js/views/dataShowcase.js) mirrored that
// shape by hand for the Showcase demo (Jun, 2026-09-22); this generalizes it
// so Bread + Paint / Test Reports / Nested + Actuals / Large DOE don't each
// reimplement the guard, the uid-namespacing, the sync-diff and the manifest
// write.
//
// opts:
//   key, label        — demo manifest key/label, same ones recordDemoLoad()
//                        and the replace-mode loader for the same dataset use
//                        (they SHARE the manifest key, so "Remove demo data"
//                        works the same regardless of which mode added it)
//   fetchDataset()     — async, returns the raw {collection: [...]} object
//                        (a fetch().json() or a pure JS builder — either)
//   collections        — which db.* keys to push, in the order to push them
//   namespace          — a short uid infix ('BP', 'LD', …) rewritten into
//                        every record's uid (ING-0001 -> ING-BP-0001) before
//                        anything is pushed, so it never reads as an
//                        on-screen duplicate of the user's own sequential
//                        uid. Omit when the dataset already uses a
//                        collision-safe scheme of its own (Test Reports'
//                        ING-DEMO-*, Nested + Actuals' ING-NA-*, QC series'
//                        ING-QCS-*) — rewriting those too would just be
//                        cosmetic churn on an already-safe id.
//
// Ingredient dedup-by-name (54h): an ingredient whose name matches one ANOTHER
// DEMO loaded is reused, not added again (loading every demo gave three
// "Titanium Dioxide"). Never the user's own: Showcase and Oils carry lots and
// stock movements, and a name match would land demo stock on a real record.
// Removal stays safe through demoRemovalPlan: the reused record is in the
// earlier demo's manifest only, so removing this demo leaves it; removing the
// earlier demo hands it over to this one while its formulas still use it.
async function loadDemoAdditive(opts) {
  if ((db.demoLoads || []).some(d => d && d.key === opts.key)) {
    if (typeof demoIsLive === 'function' && demoIsLive(opts.key)) {
      toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.7f66f1da34", { defaultValue: "The {{p0}} is already loaded. Remove it first (Settings → Data) if you want to reload it.", p0: opts.label }) : (`The ${opts.label} is already loaded. Remove it first (Settings → Data) if you want to reload it.`)));
      return null;
    }
    // Its records are all gone: drop the stale manifest and load normally.
    db.demoLoads = db.demoLoads.filter(d => d && d.key !== opts.key);
    if (typeof demoMarkRemoved === 'function') demoMarkRemoved(opts.key);
    if (typeof _proSettingsChanged === 'function') _proSettingsChanged();
  }
  const raw = await opts.fetchDataset();
  opts.collections.forEach(k => { raw[k] = raw[k] || []; });
  if (opts.namespace) {
    const nsUid = (u) => (typeof u === 'string' ? u.replace(/^([A-Z]+)-(\d+)$/, `$1-${opts.namespace}-$2`) : u);
    opts.collections.forEach(k => (raw[k] || []).forEach(r => { if (r && r.uid) r.uid = nsUid(r.uid); }));
  }
  const reused = ((opts.collections.indexOf('ingredients') >= 0) ? _demoReuseIngredients(raw) : 0)
    + ((opts.collections.indexOf('lots') >= 0) ? _demoReuseLots(raw) : 0);
  if (typeof captureRestorePoint === 'function' && dbHasUserData()) captureRestorePoint('Add ' + opts.label);
  const before = demoIdSnapshot();
  const _demoSnap = _demoSyncSnapshot();

  // Skip any record whose id ALREADY exists in the target collection, rather
  // than pushing a second array element with the same id. Two demo datasets
  // can coincidentally choose the same short slug for an unrelated real-world
  // material (Showcase and Bread + Paint both used `ing-tio2` / `ing-water`
  // for their own, differently-detailed Titanium Dioxide / Water records) —
  // caught 2026-09-22 loading Bread + Paint on top of an already-loaded
  // Showcase: the duplicate-id push looked fine locally (Array#push doesn't
  // dedupe, so both objects sat in db.ingredients), but the next Pro sync
  // cycle resolved the id to ONE row server-side and silently dropped
  // Showcase's richer record when it pulled back down. A record referencing
  // that id (still valid, since the id itself isn't unique to either dataset)
  // now just resolves to whichever version survives — the existing one,
  // never silently replaced.
  let skipped = 0, added = 0;
  opts.collections.forEach(k => {
    if (!Array.isArray(db[k])) db[k] = [];
    const existingIds = new Set(db[k].map(r => r && r.id).filter(Boolean));
    const toAdd = raw[k].filter(r => !(r && r.id && existingIds.has(r.id)));
    skipped += raw[k].length - toAdd.length;
    added += toAdd.length;
    db[k].push(...toAdd);
  });
  // Nothing landed (every record already here, or an empty dataset): no load to record, so "Remove demo data" never
  // offers a demo that added nothing (28 Oct).
  if (!added) {
    toast(skipped ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.38debba3ab", { defaultValue: "Nothing to add: the {{p0}}'s records are already here.", p0: opts.label }) : (`Nothing to add: the ${opts.label}'s records are already here.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.4d62bde715", { defaultValue: "The {{p0}} has nothing to add.", p0: opts.label }) : (`The ${opts.label} has nothing to add.`)));
    return null;
  }

  const boot = (typeof _demoBootstrapLibraries === 'function') ? await _demoBootstrapLibraries(db) : null;
  recordDemoLoad(opts.key, opts.label, { mode: 'add', before });
  _demoSyncNewRecords(_demoSnap);
  saveDB();
  return { raw, boot, skipped, reused };
}

// Ingredients another loaded demo owns, by name (trimmed, any case, spaces
// collapsed). Present records only; the first one wins.
const _demoNameKey = (n) => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
function _demoOwnedIngredientsByName() {
  // id → when its demo loaded. One edited by a person since is the user's now
  // (demoRemovalPlan keeps it as 'edited'), so it is never reused.
  const owned = new Map();
  (db.demoLoads || []).forEach(d => ((d && d.ids && d.ids.ingredients) || []).forEach(id => owned.set(id, Date.parse((d && d.loadedAt) || '') || 0)));
  const out = new Map();
  (db.ingredients || []).forEach(i => {
    if (!i || !owned.has(i.id) || i._trashed) return;
    const ed = Date.parse(i.editedAt || '') || 0;
    if (ed && ed > owned.get(i.id) + 120000) return;
    const k = _demoNameKey(i.name);
    if (k && !out.has(k)) out.set(k, i.id);
  });
  return out;
}
// Point every reference in a raw dataset from one ingredient id to another:
// ingredientId / ingredientIds anywhere (composition rows, steps, batches'
// overrides and actuals, lots, stock movements, saved versions), and notebook
// entries about an ingredient.
function _demoRemapIngredientRefs(raw, idMap) {
  const walk = (v) => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== 'object') return;
    Object.keys(v).forEach(k => {
      const x = v[k];
      if (k === 'ingredientId' && typeof x === 'string' && idMap.has(x)) v[k] = idMap.get(x);
      else if (k === 'ingredientIds' && Array.isArray(x)) v[k] = x.map(id => idMap.get(id) || id);
      else if (x && typeof x === 'object') walk(x);
    });
    if (v.entityType === 'ingredient' && typeof v.entityId === 'string' && idMap.has(v.entityId)) v.entityId = idMap.get(v.entityId);
  };
  Object.keys(raw).forEach(c => { if (c !== 'ingredients') walk(raw[c]); });
}
// Drop the dataset's ingredients another demo already has by name, and point
// the dataset at those. An id already present is left to the id skip.
function _demoReuseIngredients(raw) {
  const have = _demoOwnedIngredientsByName();
  if (!have.size || !Array.isArray(raw.ingredients)) return 0;
  const ids = new Set((db.ingredients || []).map(i => i && i.id));
  const idMap = new Map();
  raw.ingredients = raw.ingredients.filter(r => {
    if (!r || !r.id || ids.has(r.id)) return true;
    const hit = have.get(_demoNameKey(r.name));
    if (!hit) return true;
    idMap.set(r.id, hit);
    return false;
  });
  if (idMap.size) _demoRemapIngredientRefs(raw, idMap);
  return idMap.size;
}
// The same physical lot under a new id: a demo's lot ids are numbered in build
// order, so a lot added early in the demo renumbers every later one, and the id
// skip below then lets the renumbered lots in as copies (Jun Workspace, 10-03: 8
// pairs, 55e). A lot is its ingredient + lot number. Run after the ingredient
// reuse, so both sides name the same ingredient. The lot already here keeps its
// own ledger, so the dataset's movements for it are dropped, and anything else
// that names it points at the one that stays.
function _demoReuseLots(raw) {
  if (!Array.isArray(raw.lots) || !raw.lots.length) return 0;
  const key = l => (l && l.ingredientId && l.lotNumber) ? l.ingredientId + '|' + String(l.lotNumber).trim().toLowerCase() : null;
  const have = new Map(), ids = new Set();
  (db.lots || []).forEach(l => {
    if (!l) return;
    ids.add(l.id);
    const k = key(l);
    if (k && !have.has(k)) have.set(k, l.id);
  });
  const idMap = new Map();
  raw.lots = raw.lots.filter(l => {
    if (!l || !l.id || ids.has(l.id)) return true;
    const hit = have.get(key(l));
    if (!hit) return true;
    idMap.set(l.id, hit);
    return false;
  });
  if (!idMap.size) return 0;
  if (Array.isArray(raw.stockMovements)) raw.stockMovements = raw.stockMovements.filter(m => !(m && idMap.has(m.lotId)));
  const walk = (v) => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== 'object') return;
    Object.keys(v).forEach(k => {
      if (k === 'lotId' && idMap.has(v[k])) v[k] = idMap.get(v[k]);
      else if (v[k] && typeof v[k] === 'object') walk(v[k]);
    });
  };
  Object.keys(raw).forEach(c => { if (c !== 'lots' && c !== 'stockMovements') walk(raw[c]); });
  return idMap.size;
}
// Toast suffix for loadDemoAdditive()'s result — silent when nothing collided.
function _demoSkippedNote(res) {
  const n = res ? (res.skipped || 0) + (res.reused || 0) : 0;
  return n ? flMsg('ui.dat.demo_reused_note', { p0: n }, "\n  ({{p0}} record(s) already existed from another demo — reused instead of duplicated)") : '';
}

// Remove every record from a Measurement Types Demo load (the fresh set + any
// copies) — used by "Remove & reload". Children before parent so cloud deletes
// respect FK order.
//
// It deleted every `demo-testing-` id outright (14m). The QC-series demo
// reuses ingredients by name, so its shampoos used this demo's "Water (DI)"
// (demo-testing-ing-water); a Remove & reload deleted it from under them, and
// from under the user's own formula, which then read 0% of a raw id. Now it goes
// through the shared planner first (removeDemoData: keeps what the user's work
// uses, hands what another demo uses over to it), and the prefix sweep that
// catches older loads and copies with no manifest never takes a record that
// something outside the sweep still references. Returns what it kept.
function _removeMeasurementDemo() {
  const kept = new Set();
  if (typeof demoRemovalPlan === 'function' && typeof removeDemoData === 'function') {
    const plan = demoRemovalPlan('measurement-types');
    if (plan) {
      plan.kept.forEach(k => kept.add(k.coll + ':' + k.id));
      plan.handoff.forEach(h => kept.add(h.coll + ':' + h.id));
      removeDemoData('measurement-types');
    }
  }
  const sweep = [
    ['testResults', 'testResult', 'demo-test-'], ['formulations', 'formulation', 'demo-testing-'],
    ['batches', 'batch', 'demo-testing-'], ['samples', 'sample', 'demo-testing-'],
    ['templates', 'template', 'demo-testing-'], ['ingredients', 'ingredient', 'demo-testing-ing-'],
    ['projects', 'project', 'demo-testing-'],
  ];
  const cand = {};
  sweep.forEach(([k, , pref]) => {
    cand[k] = new Set((db[k] || []).filter(r => r && typeof r.id === 'string' && r.id.indexOf(pref) === 0 && !kept.has(k + ':' + r.id)).map(r => r.id));
  });
  // Anything a record OUTSIDE the sweep points at stays — and then so does what
  // it points at, until nothing changes (the planner's own reference map).
  const refs = (typeof _DEMO_REFS !== 'undefined') ? _DEMO_REFS : {};
  let changed = true;
  while (changed) {
    changed = false;
    sweep.forEach(([c]) => (refs[c] || []).forEach(([srcColl, get]) => {
      (db[srcColl] || []).forEach(src => {
        if (!src) return;
        const [oc, oid] = (typeof _demoSrcOf === 'function') ? _demoSrcOf(srcColl, src) : [srcColl, src.id];
        if (cand[oc] && cand[oc].has(oid)) return;
        let ids = [];
        try { ids = get(src) || []; } catch (_) {}
        ids.forEach(id => { if (id && cand[c].has(id)) { cand[c].delete(id); kept.add(c + ':' + id); changed = true; } });
      });
    }));
  }
  sweep.forEach(([k, ent]) => {
    const gone = (db[k] || []).filter(r => r && cand[k].has(r.id));
    if (!gone.length) return;
    db[k] = (db[k] || []).filter(r => !(r && cand[k].has(r.id)));
    if (typeof _proHook === 'function') gone.forEach(r => _proHook(ent, 'delete', { id: r.id }));
  });
  return { kept: [...kept] };
}

// _mode: 'fresh' (first load), 'reload' (wipe prior demo, add clean), 'copy'
// (keep prior, add a sequentially-numbered copy).
function loadTestingDemoData(_confirmed, _mode) {
  // A prior load present? Offer reload-vs-copy instead of silently stacking copies.
  const existing = db.projects.find(p => p.id === 'demo-testing-proj') ||
                   db.projects.find(p => (p.id || '').indexOf('demo-testing-proj') === 0);
  if (!_confirmed) {
    if (existing) {
      confirmDataAction({
        title: flMsg('ui.dat.mt_loaded_title', null, "Measurement Types Demo already loaded"),
        message: flMsg('ui.dat.mt_loaded_msg', null, "This demo is already in your workspace.\n\n") +
          flMsg('ui.dat.mt_reload_line', null, "• Remove & reload — delete the existing demo, add one fresh copy (ids stay clean). Demo records your own work or another demo still uses are kept.\n") +
          flMsg('ui.dat.mt_copy_line', null, "• Add a copy — keep the existing one and add another alongside it.\n\n") +
          flMsg('ui.dat.mt_untouched', null, "Your other data is untouched either way."),
        confirmLabel: flMsg('ui.dat.mt_reload_btn', null, "Remove & reload"),
        secondaryLabel: flMsg('ui.dat.mt_copy_btn', null, "Add a copy"),
        onConfirm: () => loadTestingDemoData(true, 'reload'),
        onSecondary: () => loadTestingDemoData(true, 'copy'),
      });
    } else {
      confirmDataAction({
        title: flMsg('ui.dat.mt_add_title', null, "Add Measurement Types Demo"),
        message: flMsg('ui.dat.mt_add_msg', null, "Adds the Measurement Types Demo (1 project, 3 formulas at different binder levels, 3 batches, 3 samples, 18 test reports including a 90-day aging study at two storage conditions). It exercises every measurement type — numbers, ranked scales, text, curves and distributions — in Stability, Compare and the DOE Matrix. Your existing data is kept."),
        confirmLabel: flMsg('ui.dat.add_demo_a', null, "Add demo data"),
        onConfirm: () => loadTestingDemoData(true, 'fresh'),
      });
    }
    return;
  }

  // Reload = wipe any prior demo first, then add a clean set. Records the
  // user's work still uses stay (14m); if one of the fixed ids survived, the
  // clean set goes in as a numbered copy rather than a second record per id.
  let _reloadKept = [];
  if (_mode === 'reload') _reloadKept = _removeMeasurementDemo().kept;
  const _fixedLeft = _mode === 'reload' && ['projects', 'formulations', 'batches', 'samples', 'templates'].some(k =>
    (db[k] || []).some(r => r && /^demo-testing-(proj|form|batch|sample|tmpl)$/.test(r.id)));
  if (_reloadKept.length && typeof toast === 'function') {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.7e344cdcca", { defaultValue: "Kept {{p0}} demo record{{p1}} that your own work (or another demo) still uses.{{p2}}", p0: _reloadKept.length, p1: _reloadKept.length === 1 ? '' : 's', p2: _fixedLeft ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.f39a46bd66", { defaultValue: "The fresh demo is added as a copy beside them." }) : (' The fresh demo is added as a copy beside them.')) : '' }) : (`Kept ${_reloadKept.length} demo record${_reloadKept.length === 1 ? '' : 's'} that your own work (or another demo) still uses.${_fixedLeft ? ' The fresh demo is added as a copy beside them.' : ''}`)));
  }
  const asCopy = _fixedLeft || (_mode === 'copy' && !!db.projects.find(p => (p.id || '').indexOf('demo-testing-proj') === 0));
  // Sequential copy number → clean uids (PROJ-DEMO-2/-3), not a timestamp hash.
  // Past every copy suffix any demo record still carries, so a kept record
  // can never share an id with the new set.
  let copyN = 0;
  if (asCopy) {
    copyN = db.projects.filter(p => (p.id || '').indexOf('demo-testing-proj') === 0).length + 1;
    ['projects', 'formulations', 'batches', 'samples', 'templates'].forEach(k => (db[k] || []).forEach(r => {
      const m = r && typeof r.id === 'string' && r.id.match(/^demo-testing-(?:proj|form|batch|sample|tmpl)-(\d+)$/);
      if (m) copyN = Math.max(copyN, +m[1] + 1);
    }));
    copyN = Math.max(copyN, 2);
  }
  const tag  = asCopy ? '-' + copyN : '';      // id suffix
  const sfx  = asCopy ? ' (copy ' + copyN + ')' : '';   // display-name suffix
  const usfx = asCopy ? '-' + copyN : '';      // uid suffix

  const _demoSnap = _demoSyncSnapshot();
  const _demoBefore = (typeof demoIdSnapshot === 'function') ? demoIdSnapshot() : null;
  const now = new Date().toISOString();
  const today = (typeof flTodayIso === 'function') ? flTodayIso() : now.slice(0, 10);   // the local day
  const projId = 'demo-testing-proj' + tag;
  const formId = 'demo-testing-form' + tag;
  const batchId = 'demo-testing-batch' + tag;
  const sampleId = 'demo-testing-sample' + tag;
  const tmplId = 'demo-testing-tmpl' + tag;

  // Project
  db.projects.push({
    id: projId, uid: 'PROJ-DEMO' + usfx,
    name: 'Measurement Types Demo' + sfx,
    status: 'Active', lead: 'demo',
    description: 'Self-contained demo data for stress-testing the Tier 1+2 measurement types.',
    createdAt: now, updatedAt: now,
  });

  // A small real composition so the formula doesn't read as empty/broken.
  // Ingredients are REUSED by name when they already exist (no duplicates on an
  // established workspace); otherwise created with a demo-scoped id so
  // Remove & reload cleans them up. The test data is still the point.
  const ingDefs = [
    { key: 'water',  name: 'Water (DI)',                cas: '7732-18-5',  pct: 60 },
    { key: 'binder', name: 'Acrylic Binder',           cas: '9003-01-4',  pct: 30 },
    { key: 'tio2',   name: 'Titanium Dioxide (R-706)', cas: '13463-67-7', pct: 10 },
  ];
  const ingIds = {};
  ingDefs.forEach(d => {
    let ex = (db.ingredients || []).find(i => (i.name || '').trim().toLowerCase() === d.name.toLowerCase());
    if (!ex) {
      ex = { id: 'demo-testing-ing-' + d.key + tag, uid: 'ING-DEMO-' + d.key.toUpperCase() + usfx,
        name: d.name, cas: d.cas, createdAt: now, updatedAt: now };
      db.ingredients.push(ex);
    }
    ingIds[d.key] = ex.id;
  });

  // Formula — a simple 3-component coating (the measurement data is the point)
  db.formulations.push({
    id: formId, uid: 'FORM-DEMO' + usfx,
    name: 'Demo Coating' + sfx,
    projectId: projId, version: '1.0', type: 'Coating', status: 'Active',
    composition: ingDefs.map(d => ({ ingredientId: ingIds[d.key], amount: d.pct, unit: 'wt%' })),
    steps: [], customFields: [],
    createdAt: now, updatedAt: now,
  });

  // Batch
  db.batches.push({
    id: batchId, uid: 'BATCH-DEMO' + usfx,
    formulationId: formId, description: 'Demo coating batch',
    preparedDate: today, preparedBy: 'demo',
    targetQuantity: 1, unit: 'kg', status: 'Completed',
    createdAt: now, updatedAt: now,
  });

  // Sample
  db.samples.push({
    id: sampleId, uid: 'SAMP-DEMO' + usfx,
    formulationId: formId, batchId,
    preparedDate: today, preparedBy: 'demo',
    quantity: 50, unit: 'g', status: 'Completed',
    actualVariants: [], createdAt: now, updatedAt: now,
  });

  // ---- Test panel (template) ----
  // Defining a template + linking every test result via templateId is
  // what lets the Test Panels arc features fire on this demo:
  //  - Spec inheritance: tests without per-measurement spec inherit
  //    the template's (showcased on the pH replicate test below).
  //  - Template completeness: pH is required + minReps=3 → triggers
  //    "Incomplete Tests" panel when a test misses replicates.
  //  - Template usage indicator: shows "5 tests" in the panel list.
  const pencilScale = TEST_ORDINAL_SCALES['pencil-hardness'].values;
  const adhAstmScale = TEST_ORDINAL_SCALES['adhesion-astm'].values;
  db.templates.push({
    id: tmplId, uid: 'TMPL-DEMO' + usfx,
    name: 'Demo Coating Release Panel' + sfx,
    description: 'Showcase panel — exercises spec inheritance, required flags, and replicate detection.',
    createdAt: now,
    // Note on `required` — this panel intentionally has NO required
    // fields. Each of the 5 archetype tests below measures a DIFFERENT
    // measurement type (pH only, tensile only, particle size only…),
    // so any required field would flag 4 of 5 tests as incomplete and
    // drown the demo. Showcasing required/missing happens on the
    // Test Reports and Bread+Paint demos where every test uses the
    // same panel and the same params. Here we only showcase minReps
    // (via the pH triplicate test below).
    parameters: [
      { parameter: 'pH', type: 'scalar', valueType: 'Numerical', unit: '', method: 'ASTM E70',
        specRaw: '6.5..7.5', acceptanceCriteria: { min: 6.5, max: 7.5 }, minReps: 3 },
      { parameter: 'Tensile strength', type: 'scalar', valueType: 'Numerical', unit: 'MPa', method: 'ASTM D638',
        specRaw: '>=60', acceptanceCriteria: { min: 60 } },
      { parameter: 'Elongation at break', type: 'scalar', valueType: 'Numerical', unit: '%', method: 'ASTM D638',
        specRaw: '>=1.5', acceptanceCriteria: { min: 1.5 } },
      // 12y: a distribution spec names the statistic it limits; a curve's is
      // judged on its final value (dry-through by the end of the run).
      { parameter: 'Particle Size', type: 'distribution', valueType: 'Numerical', unit: 'µm', method: 'ISO 13320',
        specRaw: 'D90 <=35', acceptanceCriteria: { max: 35, stat: 'D90' } },
      { parameter: 'Drying progression', type: 'time_series', valueType: 'Numerical', unit: 'rating (0-4)', method: 'ASTM D1640',
        specRaw: '>=4', acceptanceCriteria: { min: 4 } },
      { parameter: 'Pencil hardness', type: 'ordinal', scaleKey: 'pencil-hardness', valueType: 'Numerical', method: 'ASTM D3363',
        specRaw: '>=HB', acceptanceCriteria: { minValue: 'HB', minRank: pencilScale.indexOf('HB') } },
      { parameter: 'Cross-cut adhesion', type: 'ordinal', scaleKey: 'adhesion-astm', valueType: 'Numerical', method: 'ASTM D3359',
        specRaw: '>=4B', acceptanceCriteria: { minValue: '4B', minRank: adhAstmScale.indexOf('4B') } },
      { parameter: 'Viscosity at 25 °C', type: 'scalar', valueType: 'Numerical', unit: 'mPa·s', method: 'ASTM D2196',
        specRaw: '1400..1600', acceptanceCriteria: { min: 1400, max: 1600 } },
      { parameter: 'Appearance', type: 'categorical', valueType: 'Categorical', method: 'Visual inspection',
        specRaw: '=pass', acceptanceCriteria: { requiredValue: 'pass' } },
    ],
  });

  const tests = [];

  // 1) pH triplicate — exercises replicate rollup AND spec inheritance.
  // No per-measurement specs → all three inherit from the template
  // (visible as "(template)" suffix on the test detail page).
  tests.push({
    id: 'demo-test-1' + tag, uid: 'TEST-DEMO-0001' + usfx,
    sampleId, templateId: tmplId,
    reportName: 'pH replicate study', testDate: today, performedBy: 'demo', lab: 'In-house',
    instrument: 'Mettler-Toledo SevenCompact', notes: 'Triplicate pH readings at 25 °C.',
    createdAt: now, updatedAt: now,
    measurements: [
      { type: 'scalar', valueType: 'Numerical', parameter: 'pH', value: '6.80', unit: '', method: 'ASTM E70',
        notes: 'Sample equilibrated 10 min before reading.' },
      { type: 'scalar', valueType: 'Numerical', parameter: 'pH', value: '6.85', unit: '', method: 'ASTM E70' },
      { type: 'scalar', valueType: 'Numerical', parameter: 'pH', value: '6.78', unit: '', method: 'ASTM E70' },
    ],
  });

  // 2) Tensile stress-strain curve — exercises time_series + inline chart
  const tensilePts = [
    { t: 0,    value: 0 },    { t: 0.25, value: 12 },  { t: 0.5,  value: 24 },
    { t: 0.75, value: 35 },   { t: 1.0,  value: 46 },  { t: 1.25, value: 56 },
    { t: 1.5,  value: 65 },   { t: 1.75, value: 72 },  { t: 2.0,  value: 78 },
    { t: 2.25, value: 81 },   { t: 2.5,  value: 78 },                            // necking <span class="fl-ar fl-ar-e"></span> drop
  ];
  tests.push({
    id: 'demo-test-2' + tag, uid: 'TEST-DEMO-0002' + usfx,
    sampleId, templateId: tmplId,
    reportName: 'Tensile stress-strain (D638)', testDate: today, performedBy: 'demo', lab: 'In-house',
    instrument: 'Instron 5944, 50 mm/min crosshead', notes: 'Type IV specimen, conditioned 23 °C / 50 % RH.',
    createdAt: now, updatedAt: now,
    measurements: [
      // Time-series spec is bespoke (not on the template) so it carries
      // its own — showcases the OVERRIDE path.
      { type: 'time_series', valueType: 'Numerical', parameter: 'Stress vs Strain', unit: 'MPa',
        points: tensilePts, pointsRaw: tensilePts.map(p => `${p.t}, ${p.value}`).join('\n'),
        value: `${tensilePts.length} points`, method: 'ASTM D638',
        acceptanceCriteria: { max: 100 }, specRaw: '<=100',
        notes: 'Curve shows necking at t=2.25 s (peak), then drop — typical of ductile failure.' },
      // These two inherit from template.
      { type: 'scalar', valueType: 'Numerical', parameter: 'Tensile strength', value: '81', unit: 'MPa', method: 'ASTM D638' },
      { type: 'scalar', valueType: 'Numerical', parameter: 'Elongation at break', value: '2.25', unit: '%', method: 'ASTM D638' },
    ],
  });

  // 3) Particle size distribution — exercises distribution + template
  // inheritance. Span is a derived metric (not on the template), so it
  // carries its own spec.
  tests.push({
    id: 'demo-test-3' + tag, uid: 'TEST-DEMO-0003' + usfx,
    sampleId, templateId: tmplId,
    reportName: 'Particle size distribution', testDate: today, performedBy: 'demo', lab: 'In-house',
    instrument: 'Malvern Mastersizer 3000', notes: 'Wet dispersion, water + 0.1 % surfactant.',
    createdAt: now, updatedAt: now,
    measurements: [
      { type: 'distribution', valueType: 'Numerical', parameter: 'Particle Size',
        bins: [
          { label: 'D10', value: 5.2 },
          { label: 'D25', value: 9.8 },
          { label: 'D50', value: 14.5 },
          { label: 'D75', value: 22.1 },
          { label: 'D90', value: 28.1 },
        ],
        binsRaw: 'D10 = 5.2\nD25 = 9.8\nD50 = 14.5\nD75 = 22.1\nD90 = 28.1',
        value: '5 bins', unit: 'µm', method: 'ISO 13320' },
      { type: 'scalar', valueType: 'Numerical', parameter: 'Span ((D90-D10)/D50)', value: '1.58', unit: '', method: 'ISO 13320',
        acceptanceCriteria: { max: 2.0 }, specRaw: '<=2.0' },
    ],
  });

  // 4) Coating hardness — two ordinal measurements (both inherit from
  // template). Demonstrates ordinal + scale inheritance.
  tests.push({
    id: 'demo-test-4' + tag, uid: 'TEST-DEMO-0004' + usfx,
    sampleId, templateId: tmplId,
    reportName: 'Coating hardness panel', testDate: today, performedBy: 'demo', lab: 'In-house',
    instrument: 'Pencil hardness kit + cross-hatch cutter', notes: 'Both per ASTM, cured 7 days at 23 °C.',
    createdAt: now, updatedAt: now,
    measurements: [
      { type: 'ordinal', valueType: 'Numerical', parameter: 'Pencil hardness', value: 'H', method: 'ASTM D3363',
        scale: pencilScale, scaleKey: 'pencil-hardness' },
      { type: 'ordinal', valueType: 'Numerical', parameter: 'Cross-cut adhesion', value: '4B', method: 'ASTM D3359',
        scale: adhAstmScale, scaleKey: 'adhesion-astm',
        notes: 'Edge of one square chipped — still classifies as 4B per ASTM.' },
    ],
  });

  // 5) Combined QC panel — all 5 types in one report
  const dryingPts = [
    { t: 0,   value: 0 }, { t: 5,  value: 1 }, { t: 15, value: 1 },
    { t: 30,  value: 2 }, { t: 60, value: 3 }, { t: 120, value: 4 },
  ];
  // 5) Combined QC panel — five-way panel exercising every measurement
  // type in a single test report. Demonstrates the panel-loaded
  // multi-type workflow.
  tests.push({
    id: 'demo-test-5' + tag, uid: 'TEST-DEMO-0005' + usfx,
    sampleId, templateId: tmplId,
    reportName: 'QC release panel', testDate: today, performedBy: 'demo', lab: 'In-house',
    instrument: 'Mixed instruments', notes: 'Combined release panel exercising all five measurement types in one report.',
    createdAt: now, updatedAt: now,
    measurements: [
      { type: 'scalar', valueType: 'Numerical', parameter: 'Viscosity at 25 °C', value: '1450', unit: 'mPa·s',
        method: 'ASTM D2196' },
      { type: 'distribution', valueType: 'Numerical', parameter: 'Gloss', unit: 'GU', method: 'ASTM D523',
        bins: [
          { label: '20°', value: 78 },
          { label: '60°', value: 92 },
          { label: '85°', value: 95 },
        ],
        binsRaw: '20° = 78\n60° = 92\n85° = 95',
        value: '3 bins', acceptanceCriteria: { min: 70 }, specRaw: '>=70' },
      { type: 'time_series', valueType: 'Numerical', parameter: 'Drying progression', unit: 'rating (0-4)',
        points: dryingPts, pointsRaw: dryingPts.map(p => `${p.t}, ${p.value}`).join('\n'),
        value: `${dryingPts.length} points`, method: 'ASTM D1640',
        notes: '0=wet, 1=set-to-touch, 2=tack-free, 3=dry-to-handle, 4=dry-through' },
      { type: 'ordinal', valueType: 'Numerical', parameter: 'Pencil hardness', value: 'F', method: 'ASTM D3363',
        scale: pencilScale, scaleKey: 'pencil-hardness' },
      { type: 'categorical', valueType: 'Categorical', parameter: 'Appearance', value: 'pass',
        method: 'Visual inspection' },
    ],
  });

  // 6) Stability time-series — the SAME parameter (pH) re-measured on the aged
  // sample across ~90 days, with a gentle downward drift. Report #1 (pH replicate,
  // today ≈ 6.81) is the latest point; these three add day-30/60/90 pulls. Gives
  // Stability & Trends a real series to trend (the drift-rate insight fires)
  // instead of a single-date snapshot. Same sample → they group into one study.
  const _agoISO = (d) => flTodayIso(new Date(Date.now() - d * 86400000));
  [{ d: 90, ph: '6.98' }, { d: 60, ph: '6.90' }, { d: 30, ph: '6.84' }].forEach((pt, i) => {
    tests.push({
      id: 'demo-test-stab' + i + tag, uid: 'TEST-DEMO-S' + (i + 1) + usfx,
      sampleId, templateId: tmplId,
      // Named by the sample's age at the pull, like the aging study (day 0 / 30 /
      // 60): `d` is days AGO, so the oldest pull is day 0. It read "90-day" on
      // the earliest date and "30-day" on the latest (14f).
      reportName: 'Stability check · day ' + (90 - pt.d), testDate: _agoISO(pt.d),
      performedBy: 'demo', lab: 'In-house', instrument: 'Mettler-Toledo SevenCompact',
      notes: 'Aged-sample pH at 25 °C (accelerated stability pull).',
      createdAt: now, updatedAt: now,
      measurements: [
        { type: 'scalar', valueType: 'Numerical', parameter: 'pH', value: pt.ph, unit: '', method: 'ASTM E70' },
      ],
    });
  });

  // 7) Aging study (12w) — the same coating pulled at 0 / 30 / 60 / 90 days,
  // stored at 25 °C / 60% RH and at 40 °C / 75% RH, every measurement type on
  // each pull. Stability & Trends gets a series for each: viscosity (scalar)
  // creeps up, particle size (distribution → D50) coarsens, the drying curve
  // (time series → final) stops reaching dry-through, pencil hardness and
  // adhesion (ordinal) soften and appearance (text) hazes — at 40 °C the
  // hardness, adhesion, haze and viscosity all fail by day 90, so Needs
  // Attention has text and ordinal failures to show. Day 60 at 40 °C has three
  // hardness replicates, one failing: the pull fails (any replicate fails).
  const STUDY = [
    { cond: '25 °C / 60% RH', pulls: [
      { d: 0,  visc: 1450, psd: [5.2, 14.5, 28.1], dry: 4, hard: ['H'], adh: '5B', app: 'pass' },
      { d: 30, visc: 1468, psd: [5.3, 14.8, 28.4], dry: 4, hard: ['H'], adh: '5B', app: 'pass' },
      { d: 60, visc: 1484, psd: [5.4, 15.1, 28.9], dry: 4, hard: ['H'], adh: '5B', app: 'pass' },
      { d: 90, visc: 1502, psd: [5.5, 15.5, 29.4], dry: 4, hard: ['F'], adh: '4B', app: 'pass' },
    ] },
    { cond: '40 °C / 75% RH', pulls: [
      { d: 0,  visc: 1450, psd: [5.2, 14.5, 28.1], dry: 4, hard: ['H'], adh: '5B', app: 'pass' },
      { d: 30, visc: 1512, psd: [5.9, 16.9, 31.6], dry: 4, hard: ['F'], adh: '4B', app: 'pass' },
      { d: 60, visc: 1571, psd: [6.6, 19.8, 36.2], dry: 3, hard: ['F', 'HB', 'B'], adh: '4B', app: 'pass' },
      { d: 90, visc: 1634, psd: [7.4, 23.6, 42.9], dry: 3, hard: ['B'], adh: '3B', app: 'slight haze' },
    ] },
  ];
  // Drying (ASTM D1640 stage vs minutes): fresh paint is dry-through (4) by
  // 120 min; aged at 40 °C it stalls at dry-to-handle (3).
  const _dryCurve = (end) => end >= 4
    ? [{ t: 0, value: 0 }, { t: 5, value: 1 }, { t: 15, value: 1 }, { t: 30, value: 2 }, { t: 60, value: 3 }, { t: 120, value: 4 }]
    : [{ t: 0, value: 0 }, { t: 8, value: 1 }, { t: 25, value: 1 }, { t: 50, value: 2 }, { t: 90, value: 2 }, { t: 120, value: 3 }];
  const _psdBins = (d) => [{ label: 'D10', value: d[0] }, { label: 'D50', value: d[1] }, { label: 'D90', value: d[2] }];
  STUDY.forEach((arm, ai) => arm.pulls.forEach((pl, pi) => {
    const cond = { Storage: arm.cond };
    const dry = _dryCurve(pl.dry);
    tests.push({
      id: 'demo-test-age' + ai + pi + tag, uid: '',
      sampleId, templateId: tmplId,
      reportName: `Aging study · ${arm.cond.split(' /')[0]} · day ${pl.d}`, testDate: _agoISO(90 - pl.d),
      performedBy: 'demo', lab: 'In-house',
      notes: `Stability pull at day ${pl.d}, stored at ${arm.cond}.`,
      createdAt: now, updatedAt: now,
      measurements: [
        { type: 'scalar', valueType: 'Numerical', parameter: 'Viscosity at 25 °C', value: String(pl.visc), unit: 'mPa·s', method: 'ASTM D2196', conditions: cond },
        { type: 'distribution', valueType: 'Numerical', parameter: 'Particle Size', unit: 'µm', method: 'ISO 13320', conditions: cond,
          bins: _psdBins(pl.psd), binsRaw: _psdBins(pl.psd).map(b => `${b.label}, ${b.value}`).join('\n'), value: '3 bins' },
        { type: 'time_series', valueType: 'Numerical', parameter: 'Drying progression', unit: 'rating (0-4)', method: 'ASTM D1640', conditions: cond,
          points: dry, pointsRaw: dry.map(q => `${q.t}, ${q.value}`).join('\n'), value: `${dry.length} points` },
        ...pl.hard.map(h => ({ type: 'ordinal', valueType: 'Numerical', parameter: 'Pencil hardness', value: h, method: 'ASTM D3363',
          scale: pencilScale, scaleKey: 'pencil-hardness', conditions: cond })),
        { type: 'ordinal', valueType: 'Numerical', parameter: 'Cross-cut adhesion', value: pl.adh, method: 'ASTM D3359',
          scale: adhAstmScale, scaleKey: 'adhesion-astm', conditions: cond },
        { type: 'categorical', valueType: 'Categorical', parameter: 'Appearance', value: pl.app, method: 'Visual inspection', conditions: cond },
      ],
    });
  }));

  // 8) Two more binder levels of the same coating (25 % and 35 % vs the main
  // 30 %), one release panel each, so Compare Results and the DOE Matrix have
  // items to set side by side: ordinal ranks, curve values and spec colouring
  // across formulas, and Design Space colouring by a curve's value.
  const VARIANTS = [
    { key: 'b25', binder: 25, water: 65, visc: 1380, psd: [5.0, 13.9, 27.0], dry: 4, hard: 'HB', adh: '4B', app: 'pass', gloss: [72, 88, 93] },
    { key: 'b35', binder: 35, water: 55, visc: 1590, psd: [5.6, 15.4, 29.6], dry: 4, hard: '2H', adh: '5B', app: 'pass', gloss: [83, 94, 96] },
  ];
  VARIANTS.forEach(v => {
    const fId = 'demo-testing-form-' + v.key + tag, bId = 'demo-testing-batch-' + v.key + tag, sId = 'demo-testing-sample-' + v.key + tag;
    db.formulations.push({
      id: fId, uid: 'FORM-DEMO-' + v.key.toUpperCase() + usfx,
      name: `Demo Coating · ${v.binder}% binder` + sfx,
      projectId: projId, version: '1.0', type: 'Coating', status: 'Active',
      composition: [
        { ingredientId: ingIds.water, amount: v.water, unit: 'wt%' },
        { ingredientId: ingIds.binder, amount: v.binder, unit: 'wt%' },
        { ingredientId: ingIds.tio2, amount: 10, unit: 'wt%' },
      ],
      steps: [], customFields: [], createdAt: now, updatedAt: now,
    });
    db.batches.push({ id: bId, uid: 'BATCH-DEMO-' + v.key.toUpperCase() + usfx, formulationId: fId, description: `Demo coating batch, ${v.binder}% binder`,
      preparedDate: today, preparedBy: 'demo', targetQuantity: 1, unit: 'kg', status: 'Completed', createdAt: now, updatedAt: now });
    db.samples.push({ id: sId, uid: 'SAMP-DEMO-' + v.key.toUpperCase() + usfx, formulationId: fId, batchId: bId,
      preparedDate: today, preparedBy: 'demo', quantity: 50, unit: 'g', status: 'Completed', actualVariants: [], createdAt: now, updatedAt: now });
    const dry = _dryCurve(v.dry);
    tests.push({
      id: 'demo-test-var-' + v.key + tag, uid: '',
      sampleId: sId, templateId: tmplId,
      reportName: `Release panel · ${v.binder}% binder`, testDate: today, performedBy: 'demo', lab: 'In-house',
      createdAt: now, updatedAt: now,
      measurements: [
        { type: 'scalar', valueType: 'Numerical', parameter: 'Viscosity at 25 °C', value: String(v.visc), unit: 'mPa·s', method: 'ASTM D2196' },
        { type: 'distribution', valueType: 'Numerical', parameter: 'Particle Size', unit: 'µm', method: 'ISO 13320',
          bins: _psdBins(v.psd), binsRaw: _psdBins(v.psd).map(b => `${b.label}, ${b.value}`).join('\n'), value: '3 bins' },
        { type: 'time_series', valueType: 'Numerical', parameter: 'Drying progression', unit: 'rating (0-4)', method: 'ASTM D1640',
          points: dry, pointsRaw: dry.map(q => `${q.t}, ${q.value}`).join('\n'), value: `${dry.length} points` },
        { type: 'ordinal', valueType: 'Numerical', parameter: 'Pencil hardness', value: v.hard, method: 'ASTM D3363', scale: pencilScale, scaleKey: 'pencil-hardness' },
        { type: 'ordinal', valueType: 'Numerical', parameter: 'Cross-cut adhesion', value: v.adh, method: 'ASTM D3359', scale: adhAstmScale, scaleKey: 'adhesion-astm' },
        { type: 'categorical', valueType: 'Categorical', parameter: 'Appearance', value: v.app, method: 'Visual inspection' },
        { type: 'distribution', valueType: 'Numerical', parameter: 'Gloss', unit: 'GU', method: 'ASTM D523',
          bins: [{ label: '20°', value: v.gloss[0] }, { label: '60°', value: v.gloss[1] }, { label: '85°', value: v.gloss[2] }],
          binsRaw: `20°, ${v.gloss[0]}\n60°, ${v.gloss[1]}\n85°, ${v.gloss[2]}`, value: '3 bins' },
      ],
    });
  });

  // Report numbers that no report in the workspace already has (12w): fixed
  // TEST-DEMO-0001… collided with an older demo's reports, and the clash kept
  // these from ever reaching the cloud.
  const _takenTestUids = new Set((db.testResults || []).map(t => t && t.uid).filter(Boolean));
  let _nextTestN = 1;
  tests.forEach(t => {
    let u;
    do { u = 'TEST-DEMO-' + String(_nextTestN++).padStart(4, '0'); } while (_takenTestUids.has(u));
    _takenTestUids.add(u);
    t.uid = u;
  });

  db.testResults.push(...tests);

  // Synthetic audit entries — spread over the past few days so the
  // dashboard Recent Activity panel and the per-entity audit footers
  // both have content to show on this demo.
  const audit = (action, entityType, entityId, name, actor, daysAgo, hours) => {
    const ts = new Date(Date.now() - (daysAgo * 86400000 + hours * 3600000)).toISOString();
    return {
      id: `demo-audit-${entityType}-${entityId}-${action}-${daysAgo}${tag}`,
      ts, actor, action, entityType, entityId,
      summary: action === 'create' ? `Created ${entityType} "${name}"` : `Updated ${entityType} "${name}"`,
    };
  };
  const auditEntries = [
    audit('create', 'project',     projId,   'Measurement Types Demo',  'lab-tech-alice', 14, 8),
    audit('create', 'formulation', formId,   'Demo Coating',            'r&d-carol',      12, 6),
    audit('create', 'template',    tmplId,   'Demo Coating Release Panel','lab-tech-alice', 10, 4),
    audit('update', 'template',    tmplId,   'Demo Coating Release Panel','qa-bob',          7, 2),
    audit('create', 'batch',       batchId,  'BATCH-DEMO',                'production-dan',  6, 1),
    audit('create', 'sample',      sampleId, 'SAMP-DEMO',               'production-dan',  5, 0),
    audit('create', 'testResult',  tests[0].id, tests[0].reportName,    'lab-tech-alice', 4, 0),
    audit('create', 'testResult',  tests[1].id, tests[1].reportName,    'lab-tech-alice', 3, 0),
    audit('create', 'testResult',  tests[4].id, tests[4].reportName,    'qa-bob',          1, 2),
  ];
  // Newest-first so it matches runtime _audit ordering (unshift)
  auditEntries.sort((a, b) => b.ts.localeCompare(a.ts));
  if (!Array.isArray(db.auditLog)) db.auditLog = [];
  db.auditLog = auditEntries.concat(db.auditLog);

  if (typeof recordDemoLoad === 'function') recordDemoLoad('measurement-types', 'Measurement Types demo', { mode: 'add', before: _demoBefore });
  _demoSyncNewRecords(_demoSnap);
  saveDB();
  if (typeof _audit === 'function') {
    _audit('create', 'database', null, `Loaded Measurement Types Demo: ${tests.length} test reports across ${tests.reduce((n, t) => n + t.measurements.length, 0)} measurements`);
  }
  _demoAddedToast(flMsg('ui.dat.mt_loaded_toast', { p0: 1 + VARIANTS.length, p1: tests.length }, "Loaded Measurement Types Demo: 1 project, {{p0}} formulas, {{p0}} batches, {{p0}} samples, 1 panel, {{p1}} test reports (with a 90-day aging study)."),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.d27487e7cb", { defaultValue: "Open Stability" }) : ('Open Stability')), () => navigate('stability'));
}

// An Add keeps you in Settings → Data (which redraws itself, see
// recordDemoLoad), because people often add several datasets in a row. Three
// of them used to jump to the page that shows them off, and Metrology even
// landed on whatever Test Analytics mode was last used (Jun, 2026-09-29). The
// jump is now an offer: a button on the toast, which stays up the full 15 s.
function _demoAddedToast(msg, label, go) {
  const el = toast('✓ ' + msg, 'success', { duration: 15000 });
  if (!el || typeof document === 'undefined') return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'toast-action';
  btn.textContent = label;
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const x = el.querySelector('.toast-close'); if (x) x.click();
    if (typeof closeSettingsModal === 'function') { try { closeSettingsModal(); } catch (_) {} }
    go();
  });
  el.insertBefore(btn, el.querySelector('.toast-close'));
}

// Test Analytics → Instrument Drift, narrowed to one project with every other
// filter cleared, so the planted drift is what you see.
function _openInstrumentDriftFor(projId) {
  if (typeof _taState !== 'undefined') {
    Object.assign(_taState, { mode: 'instruments', projectIds: projId ? [projId] : [], formulationIds: [],
      panelIds: [], labs: [], performers: [], dateFrom: '', dateTo: '', instrumentsParam: '' });
    if (typeof _taPersist === 'function') _taPersist();
  }
  navigate('test-analytics');
}

// ---- Metrology Demo loader ----------------------------------------------
// Instrument drift and genuine material variation look IDENTICAL in a product
// time-series — both are a number walking one way. The Showcase carries the
// basic version of that lesson (a drifting bench with a matching control
// series). This dataset carries the three cases a portfolio demo shouldn't:
//
//   1. Precision vs accuracy — a bench whose replicate SCATTER is growing while
//      its mean sits still. Not bias, not drift; a third failure mode, and the
//      reason a drift number is meaningless until you know the replicate noise.
//   2. Drift as an EPISODE — a bench that drifts +8.5%, gets serviced, then goes
//      flat. First-to-last across the whole series reads ~0%, so the metric
//      hides exactly the event you care about unless you read the shape.
//   3. Compensating errors — a product QC chart that looks reassuringly FLAT
//      because the process fell by roughly what the instrument gained. Nothing
//      alarms. After recalibration the product "suddenly" drops to a level it
//      had actually been at for months.
//
// Every reading is attributed at ROW level: Instrument Drift discards anything
// that only inherits a report-level default, so a run default would make the
// whole dataset invisible to the mode it exists to teach.
function loadMetrologyDemoData(_confirmed) {
  const existing = (db.projects || []).some(p => (p.name || '').startsWith('Metrology Demo'));
  if (!_confirmed) {
    confirmDataAction({
      title: flMsg('ui.dat.metro_add_title', null, "Add Metrology Demo"),
      message: (existing ? flMsg('ui.dat.metro_exists', null, "The Metrology Demo is already loaded — this adds another copy.\n\n") : '') +
        flMsg('ui.dat.metro_add_msg', null, "Adds the Metrology Demo project (3 viscometers, a reference material, a production line, 24 test reports) to your database. Your existing data is kept."),
      confirmLabel: flMsg('ui.dat.add_demo_b', null, "Add demo data"),
      onConfirm: () => loadMetrologyDemoData(true),
    });
    return;
  }

  const _demoSnap = _demoSyncSnapshot();
  const _demoBefore = (typeof demoIdSnapshot === 'function') ? demoIdSnapshot() : null;
  const now = new Date().toISOString();
  const today = (typeof flTodayIso === 'function') ? flTodayIso() : now.slice(0, 10);   // the local day
  const tag = '-' + Date.now().toString(36);
  const sfx = existing ? tag.toUpperCase() : '';
  const ago = (d) => flTodayIso(new Date(Date.now() - d * 86400000));

  const projId = 'demo-metro-proj' + tag;
  const rmFormId = 'demo-metro-rm-form' + tag;
  const rmSampId = 'demo-metro-rm-samp' + tag;
  const pdFormId = 'demo-metro-pd-form' + tag;
  const pdSampId = 'demo-metro-pd-samp' + tag;
  const tmplRefId = 'demo-metro-tmpl-ref' + tag;
  const tmplQcId  = 'demo-metro-tmpl-qc' + tag;
  const eq = { a: 'demo-metro-eq-a' + tag, b: 'demo-metro-eq-b' + tag, c: 'demo-metro-eq-c' + tag };

  db.projects.push({
    id: projId, uid: 'PROJ-METRO' + sfx, name: 'Metrology Demo' + (existing ? ' (copy)' : ''),
    status: 'Active', lead: 'qa-metrology',
    description: 'Separating instrument behavior from material behavior: replicate scatter, a drift-then-recalibration episode, and a flat QC chart hiding two errors that cancel.',
    createdAt: now, updatedAt: now,
  });

  // Reference material — cannot change, so anything that moves is the bench.
  db.formulations.push({
    id: rmFormId, uid: 'FORM-RM100' + sfx, name: 'Reference Fluid RM-100' + (existing ? ' (copy)' : ''),
    projectId: projId, version: '1.0', type: 'Reference material', status: 'Active',
    description: 'Certified viscosity standard, nominal 1000 cP at 25 °C. Held sealed; re-read on every bench at each check.',
    composition: [], steps: [], customFields: [], createdAt: now, updatedAt: now,
  });
  db.samples.push({
    id: rmSampId, uid: 'SAMP-RM100' + sfx, formulationId: rmFormId, batchId: '',
    status: 'In Testing', preparedDate: ago(200), preparedBy: 'qa-metrology',
    quantity: 500, unit: 'mL', storageLocation: 'QC bench — reference cabinet',
    notes: 'House viscosity reference. A reading that moves here is the instrument, not the material — that is the whole point of the series.',
    actualVariants: [], createdAt: now, updatedAt: now,
  });

  // Production line — the material that CAN change, measured on the drifting bench.
  db.formulations.push({
    id: pdFormId, uid: 'FORM-L2E' + sfx, name: 'Line 2 Emulsion' + (existing ? ' (copy)' : ''),
    projectId: projId, version: '2.1', type: 'Emulsion', status: 'Active',
    description: 'Routine production. Target viscosity 2400 ± 300 cP.',
    composition: [], steps: [], customFields: [], createdAt: now, updatedAt: now,
  });
  db.samples.push({
    id: pdSampId, uid: 'SAMP-L2E' + sfx, formulationId: pdFormId, batchId: '',
    status: 'Completed', preparedDate: ago(200), preparedBy: 'production',
    quantity: 1, unit: 'L', storageLocation: 'Line 2 retains',
    notes: 'Monthly release retains, all read on VIS-C.',
    actualVariants: [], createdAt: now, updatedAt: now,
  });

  // The asset tag is the bench name (VIS-A); the record ID carries the EQP prefix.
  const mkEquip = (id, tag, name, model, note) => ({
    id, uid: 'EQP-' + tag + sfx, name, model, serial: '', manufacturer: 'Brookfield',
    location: 'QC lab', owner: 'qa-metrology', category: 'Rheology', assetTag: tag,
    status: 'In service', notes: note, attachmentIds: [], createdAt: now, updatedAt: now,
  });
  if (!Array.isArray(db.equipment)) db.equipment = [];
  db.equipment.push(
    mkEquip(eq.a, 'VIS-A', 'Viscometer VIS-A' + (existing ? ' (copy)' : ''), 'DV2T',
      'House reference bench. Tight replicate scatter, no bias, no drift — the control against which the others are read.'),
    mkEquip(eq.b, 'VIS-B', 'Viscometer VIS-B' + (existing ? ' (copy)' : ''), 'DV2T',
      'Mean is on target but replicate scatter has been widening since February — worn bearing suspected. Precision problem, not a calibration one.'),
    mkEquip(eq.c, 'VIS-C', 'Viscometer VIS-C' + (existing ? ' (copy)' : ''), 'DV-E',
      'Drifted high through the spring, recalibrated 45 days ago, stable since. Line 2 release data from the drift window should be re-read.'),
  );

  const mkTmpl = (id, uid, name, description) => ({
    id, uid: uid + sfx, name, description,
    parameters: [{
      name: 'Viscosity', parameter: 'Viscosity', unit: 'cP', type: 'scalar',
      valueType: 'Numerical', specRaw: '', acceptanceCriteria: null,
      method: 'ASTM D2196 (RV, 20 rpm, 25 °C)', required: false, equipment: '',
    }],
    createdAt: now, updatedAt: now,
  });
  if (!Array.isArray(db.templates)) db.templates = [];
  db.templates.push(
    mkTmpl(tmplRefId, 'TMPL-REFCHK', 'Reference Check' + (existing ? ' (copy)' : ''),
      'Qualifies the bench, not the batch: the house reference material read on one instrument.'),
    mkTmpl(tmplQcId, 'TMPL-L2REL', 'Line 2 Release' + (existing ? ' (copy)' : ''),
      'Routine release testing for Line 2 Emulsion.'),
  );

  const tests = [];
  let n = 0;
  const meas = (v, instName, instId) => ({
    type: 'scalar', valueType: 'Numerical', parameter: 'Viscosity',
    value: String(v), unit: 'cP', method: 'ASTM D2196 (RV, 20 rpm, 25 °C)',
    instrument: instName, equipmentId: instId,
  });
  const report = (o) => {
    tests.push({
      id: 'demo-metro-t' + (n++) + tag, uid: 'TEST-METRO-' + String(n).padStart(4, '0') + sfx,
      sampleId: o.sampleId, templateId: o.templateId,
      reportName: o.name, testDate: ago(o.d),
      performedBy: 'qa-metrology', lab: 'In-house QC',
      instrument: '',                       // row-level only — see the header note
      controlSample: !!o.control, notes: o.notes || '',
      attachmentIds: [], createdAt: now, updatedAt: now,
      measurements: o.meas,
    });
  };

  // --- Scenario 1: precision vs accuracy (replicates) ---------------------
  // Both benches average 1000 cP. VIS-A repeats to ±3; VIS-B's spread widens
  // visit over visit. Bias and drift both read ~0 for B — only the scatter
  // (CV / SD) shows the problem, which is why a drift figure means nothing
  // until you know the replicate noise underneath it.
  const repVisits = [150, 120, 90, 60];
  const aSpread = [[998,1001,1000,1002,999], [1001,999,1000,1003,998], [1000,1002,999,1001,1000], [999,1000,1002,998,1001]];
  const bSpread = [[1000,996,1004,998,1002], [1000,988,1012,994,1001], [1000,975,1025,990,1002], [1000,960,1041,985,1001]];
  repVisits.forEach((d, i) => {
    report({ d, sampleId: rmSampId, templateId: tmplRefId, control: true,
      name: 'Reference check · VIS-A · ' + ago(d),
      notes: 'Five replicate reads, same loading. Scatter is the bench’s repeatability floor.',
      meas: aSpread[i].map(v => meas(v, 'Viscometer VIS-A', eq.a)) });
    report({ d, sampleId: rmSampId, templateId: tmplRefId, control: true,
      name: 'Reference check · VIS-B · ' + ago(d),
      notes: i >= 2 ? 'Replicate spread noticeably wider than VIS-A on the same material — mean still on target.' : 'Five replicate reads, same loading.',
      meas: bSpread[i].map(v => meas(v, 'Viscometer VIS-B', eq.b)) });
  });

  // --- Scenario 2: drift, service, flat ------------------------------------
  // The reference on VIS-C. Rises 1000 → 1085 (+8.5%), is recalibrated at day
  // 45, then holds. Note what first-to-last does to this: 1000 → 1004 is +0.4%,
  // so the summary number hides the episode. The shape is the finding.
  const cRef = [[180,1000],[150,1021],[120,1043],[90,1064],[60,1085],[45,1002],[20,998],[5,1004]];
  cRef.forEach(([d, v], i) => report({
    d, sampleId: rmSampId, templateId: tmplRefId, control: true,
    name: 'Reference check · VIS-C · ' + ago(d),
    notes: d === 45 ? 'Recalibrated and span-checked today; reads the reference at nominal again.'
         : d === 60 ? 'Now +8.5% against the reference. Bench pulled from service pending calibration.'
         : i > 5 ? 'Stable since recalibration.' : '',
    meas: [meas(v, 'Viscometer VIS-C', eq.c)],
  }));

  // --- Scenario 3: two errors that cancel ----------------------------------
  // Line 2 release, read on VIS-C across the SAME dates. True product viscosity
  // fell 2500 → 2300 while VIS-C read up to 8.5% high; the chart stays inside
  // spec and nothing alarms. After the day-45 recalibration the reading "drops"
  // to 2300 — the level the product had genuinely been at for months. The step
  // is in the instrument's history, not the process's.
  const l2 = [[180,2500],[150,2545],[120,2555],[90,2550],[60,2530],[45,2310],[20,2300],[5,2295]];
  l2.forEach(([d, v]) => report({
    d, sampleId: pdSampId, templateId: tmplQcId, control: false,
    name: 'Line 2 release · ' + ago(d),
    notes: d === 45 ? 'First release after the VIS-C recalibration — apparent 9% step down. Compare the reference series before raising a process deviation.' : '',
    meas: [meas(v, 'Viscometer VIS-C', eq.c)],
  }));

  db.testResults.push(...tests);

  const auditTs = (d) => new Date(Date.now() - d * 86400000).toISOString();
  const entries = [
    { id: 'demo-metro-a1' + tag, ts: auditTs(60), actor: 'qa-metrology', action: 'update', entityType: 'equipment', entityId: eq.c, summary: 'VIS-C flagged: reads +8.5% against RM-100 — pulled pending calibration' },
    { id: 'demo-metro-a2' + tag, ts: auditTs(45), actor: 'qa-metrology', action: 'update', entityType: 'equipment', entityId: eq.c, summary: 'VIS-C recalibrated and returned to service' },
    { id: 'demo-metro-a3' + tag, ts: auditTs(60), actor: 'qa-metrology', action: 'update', entityType: 'equipment', entityId: eq.b, summary: 'VIS-B replicate spread widening — repeatability check scheduled' },
  ];
  if (!Array.isArray(db.auditLog)) db.auditLog = [];
  db.auditLog = entries.sort((a, b) => b.ts.localeCompare(a.ts)).concat(db.auditLog);

  if (typeof recordDemoLoad === 'function') recordDemoLoad('metrology', 'Metrology demo', { mode: 'add', before: _demoBefore });
  _demoSyncNewRecords(_demoSnap);
  saveDB();
  if (typeof _audit === 'function') {
    _audit('create', 'database', null, `Loaded metrology demo: ${tests.length} test reports across ${tests.reduce((s2, t) => s2 + t.measurements.length, 0)} measurements`);
  }
  _demoAddedToast(flMsg('ui.dat.metro_loaded_toast', { p0: tests.length }, "Loaded Metrology Demo: 3 viscometers, 2 materials, {{p0}} test reports."),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.0214b4589c", { defaultValue: "Open Instrument Drift" }) : ('Open Instrument Drift')), () => _openInstrumentDriftFor(projId));
}

// ---- Test Reports Demo loader ----
// Fetches data/Test Reports Demo.json (3 paint formulations × 7
// samples × 34 test reports with replicates, spec criteria, planted
// outliers, and a drying-time drift pattern — the showcase dataset
// for Test Reports / Stability viz + statistics features). DESTRUCTIVE:
// replaces the entire db. Mirrors loadSeedDataConfirmed's
// confirm-then-fetch pattern, including the typed RESET confirmation
// when the user currently has any data.
async function loadTestResultsDemoConfirmed(_confirmed) {
  const total =
      db.projects.length + db.ingredients.length + db.formulations.length
    + db.batches.length  + db.samples.length     + db.testResults.length
    + db.templates.length;

  // Also confirm when the replace would publish to the shared cloud workspace:
  // an empty device says nothing about the cloud (js/db.js bulkReplaceHitsCloud).
  const hitsCloud = (typeof bulkReplaceHitsCloud === 'function') && bulkReplaceHitsCloud();
  if ((total > 0 || hitsCloud) && !_confirmed) {
    const summary =
      (total > 0
        ? flMsg('ui.dat.replace_tr_intro', null, "You are about to REPLACE all your current data with the Test Reports Demo dataset:\n\n")
        : flMsg('ui.dat.load_tr_intro', null, "This loads the Test Reports Demo dataset into your workspace:\n\n")) +
      flMsg('ui.dat.tr_bullets', null, "  • 1 project (Demo — Test Reports Showcase)\n  • 6 ingredients\n  • 3 formulas (Premium Acrylic · Eco Latex · High-Gloss Enamel)\n  • 7 batches + 7 samples\n  • 34 test reports across 12 months · 460 measurements\n  • 1 test panel · audit log · planted outlier + drift\n\n") +
      // The undo snapshot copies the LOCAL store, so with nothing on this device
      // there is nothing to snapshot — promising recovery there would be a lie.
      (total > 0
        ? flMsg('ui.dat.wipe_n_records', { p0: total }, "Your current {{p0}} record(s) will be wiped.\n\n") +
          flMsg('ui.dat.recoverable_add', null, "Recoverable: a one-click “Restore previous data” snapshot is saved so you can undo this and get your current data back.\n\nTo keep your data, use Add instead: it puts the demo alongside what you have.")
        : flMsg('ui.dat.continue_q', null, "Continue?")) +
      (hitsCloud && typeof cloudReplaceWarning === 'function' ? cloudReplaceWarning() : '');
    confirmDataAction({
      title: flMsg('ui.dat.replace_tr_title', null, "Replace all with Test Reports Demo"),
      message: summary,
      cooldownMs: total > 0 ? 5000 : 0,
      confirmLabel: total > 0 ? flMsg('ui.dat.replace_load', null, "Replace & load") : flMsg('ui.dat.load_demo', null, "Load demo"),
      danger: total > 0,
      onConfirm: () => loadTestResultsDemoConfirmed(true),
    });
    return;
  }

  try {
    // cache:'reload' bypasses the browser HTTP cache so an updated demo dataset
    // (e.g. enriched procedures) always loads fresh, not a stale cached copy.
    const res = await fetch('data/Test%20Results%20Demo.json', { cache: 'reload' });
    if (!res.ok) throw new Error('Could not fetch demo file (HTTP ' + res.status + ').');
    const seed = await res.json();
    // Same defaults as loadSeedDataConfirmed — the schema is identical.
    seed.projects     ||= [];
    seed.ingredients  ||= [];
    seed.formulations ||= [];
    seed.batches      ||= [];
    seed.samples      ||= [];
    seed.testResults  ||= [];
    seed.templates    ||= [];
    seed.assembler    ||= { filterFormulationIds: [], hiddenCols: [], cellOverrides: {}, customRows: [] };
    seed.colConfig    ||= {};
    seed.trash        ||= [];
    seed.auditLog     ||= [];
    seed.samples.forEach(s => { if (!s.actualVariants) s.actualVariants = []; });

    if (typeof captureRestorePoint === 'function' && dbHasUserData()) captureRestorePoint('Load demo data');
    applyDataset(seed);
    const boot = (typeof _demoBootstrapLibraries === 'function') ? await _demoBootstrapLibraries(db) : null;
    if (typeof recordDemoLoad === 'function') recordDemoLoad('test-reports', 'Test Reports demo', { mode: 'replace' });
    saveDB();
    if (typeof _audit === 'function') {
      _audit('create', 'database', null, 'Loaded Test Reports Demo dataset (3 formulas, 34 test reports, paint stability + statistics showcase)');
    }
    const bootBit = boot && (boot.methodsCreated || boot.equipmentCreated)
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.e8be14a747", { defaultValue: "Library bootstrap: {{p0}} Test Methods · {{p1}} Equipment created from panel + step references.", p0: boot.methodsCreated, p1: boot.equipmentCreated }) : (`\nLibrary bootstrap: ${boot.methodsCreated} Test Methods · ${boot.equipmentCreated} Equipment created from panel + step references.`))
      : '';
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.3c97f9f786", { defaultValue: "Test Reports Demo loaded — 3 formulas, 34 test reports. Try Test Reports → Compare or Stability view. Dashboard has Drift Alerts populated for High-Gloss Enamel.{{p0}}", p0: bootBit }) : ('Test Reports Demo loaded — 3 formulas, 34 test reports. Try Test Reports → Compare or Stability view. Dashboard has Drift Alerts populated for High-Gloss Enamel.' + bootBit)));
    _closeSettingsAndGo('testing');
  } catch (e) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.b72df25c16", { defaultValue: "Failed to load Test Reports Demo: {{p0}}", p0: e.message }) : ('Failed to load Test Reports Demo: ' + e.message)));
  }
}

const _TR_ADDITIVE_COLLECTIONS = ['projects', 'ingredients', 'templates', 'formulations', 'batches', 'samples', 'testResults'];
// Additive sibling of loadTestResultsDemoConfirmed — see loadDemoAdditive
// (js/db.js). No namespace: the JSON already uses a collision-safe scheme
// of its own (ING-DEMO-0001, PROJ-DEMO-TR, …), so rewriting it would just be
// cosmetic churn on an already-safe id.
async function loadTestResultsDemoAdditive(_confirmed) {
  if (!_confirmed) {
    confirmDataAction({
      title: flMsg('ui.dat.add_tr_title', null, "Add Test Reports demo"),
      message: flMsg('ui.dat.add_tr_counts', null, "Adds 1 project · 6 ingredients · 3 formulas · 7 batches · 7 samples · 34 test reports (460 measurements).\n\n")
        + flMsg('ui.dat.additive_kept', null, "Your existing data is kept, untouched — nothing is replaced. \"Remove demo data\" (Settings → Data) takes it back out again.")
        + ((typeof bulkReplaceHitsCloud === 'function' && bulkReplaceHitsCloud())
            ? flMsg('ui.dat.additive_cloud_note', null, "\n\nNote: this is a Pro cloud workspace — the added records sync to your other devices and any members, same as anything else you create.")
            : ''),
      confirmLabel: flMsg('ui.dat.add_demo_a', null, "Add demo data"),
      onConfirm: () => loadTestResultsDemoAdditive(true),
    });
    return;
  }
  try {
    const res = await loadDemoAdditive({
      key: 'test-reports', label: flMsg('ui.dat.label_tr_demo', null, "Test Reports demo"),
      fetchDataset: async () => {
        const r = await fetch('data/Test%20Results%20Demo.json', { cache: 'reload' });
        if (!r.ok) throw new Error('Could not fetch demo file (HTTP ' + r.status + ').');
        return r.json();
      },
      collections: _TR_ADDITIVE_COLLECTIONS,
    });
    if (!res) return;
    const bootBit = res.boot && (res.boot.methodsCreated || res.boot.equipmentCreated)
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.00b671c924", { defaultValue: "Library bootstrap: {{p0}} Test Methods · {{p1}} Equipment.", p0: res.boot.methodsCreated, p1: res.boot.equipmentCreated }) : (` Library bootstrap: ${res.boot.methodsCreated} Test Methods · ${res.boot.equipmentCreated} Equipment.`)) : '';
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.68ec1000e1", { defaultValue: "Added Test Reports demo — 3 formulas, 34 test reports.{{p0}}{{p1}}", p0: bootBit, p1: _demoSkippedNote(res) }) : ('Added Test Reports demo — 3 formulas, 34 test reports.' + bootBit + _demoSkippedNote(res))));
  } catch (e) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.f25221c946", { defaultValue: "Failed to add Test Reports demo: {{p0}}", p0: e?.message || e }) : ('Failed to add Test Reports demo: ' + (e?.message || e))));
  }
}

// ---- Nested + Actuals Demo loader ----
// Loads data/Nested Actuals Demo.json — the end-to-end test dataset
// for sub-formula nesting + batch actuals + sample-level overrides +
// DOE Matrix lookup chain (sample variant -> batch actual -> proposal).
// Schema is identical to the other demo loaders.
async function loadNestedActualsDemoConfirmed(_confirmed) {
  const total =
      db.projects.length + db.ingredients.length + db.formulations.length
    + db.batches.length  + db.samples.length     + db.testResults.length
    + db.templates.length;

  const hitsCloud = (typeof bulkReplaceHitsCloud === 'function') && bulkReplaceHitsCloud();
  if ((total > 0 || hitsCloud) && !_confirmed) {
    const summary =
      (total > 0
        ? flMsg('ui.dat.replace_na_intro', null, "You are about to REPLACE all your current data with the Nested + Actuals Demo dataset:\n\n")
        : flMsg('ui.dat.load_na_intro', null, "This loads the Nested + Actuals Demo dataset into your workspace:\n\n")) +
      flMsg('ui.dat.na_bullets', null, "  • 1 project (WallPaint v2 — performance push)\n  • 8 ingredients · 5 formulas (3 sub-formulas + 2 top-level)\n  • 7 batches (5 origin + 2 derived in a 3-level lineage chain · 1 origin with NO actual)\n  • 12 samples (8 inherit from batch · 1 sample-level override · 1 no batch · 3 from derived batches)\n  • 12 test reports · 1 QC panel\n\n") +
      (total > 0
        ? flMsg('ui.dat.wipe_n_records', { p0: total }, "Your current {{p0}} record(s) will be wiped.\n\n") +
          flMsg('ui.dat.recoverable_add', null, "Recoverable: a one-click “Restore previous data” snapshot is saved so you can undo this and get your current data back.\n\nTo keep your data, use Add instead: it puts the demo alongside what you have.")
        : flMsg('ui.dat.continue_q', null, "Continue?")) +
      (hitsCloud && typeof cloudReplaceWarning === 'function' ? cloudReplaceWarning() : '');
    confirmDataAction({
      title: flMsg('ui.dat.replace_na_title', null, "Replace all with Nested + Actuals Demo"),
      message: summary,
      cooldownMs: total > 0 ? 5000 : 0,
      confirmLabel: total > 0 ? flMsg('ui.dat.replace_load', null, "Replace & load") : flMsg('ui.dat.load_demo', null, "Load demo"),
      danger: total > 0,
      onConfirm: () => loadNestedActualsDemoConfirmed(true),
    });
    return;
  }

  try {
    const res = await fetch('data/Nested%20Actuals%20Demo.json', { cache: 'reload' });
    if (!res.ok) throw new Error('Could not fetch demo file (HTTP ' + res.status + ').');
    const seed = await res.json();
    // Same defaults as the other loaders — schema is identical.
    seed.projects     ||= [];
    seed.ingredients  ||= [];
    seed.formulations ||= [];
    seed.batches      ||= [];
    seed.samples      ||= [];
    seed.testResults  ||= [];
    seed.templates    ||= [];
    seed.assembler    ||= { filterFormulationIds: [], hiddenCols: [], cellOverrides: {}, customRows: [] };
    seed.colConfig    ||= {};
    seed.trash        ||= [];
    seed.auditLog     ||= [];
    seed.samples.forEach(s => { if (!s.actualVariants) s.actualVariants = []; });
    seed.batches.forEach(b => { if (!Array.isArray(b.actualComposition)) b.actualComposition = []; });

    if (typeof captureRestorePoint === 'function' && dbHasUserData()) captureRestorePoint('Load demo data');
    applyDataset(seed);
    const boot = (typeof _demoBootstrapLibraries === 'function') ? await _demoBootstrapLibraries(db) : null;
    if (typeof recordDemoLoad === 'function') recordDemoLoad('nested-actuals', 'Nested + Actuals demo', { mode: 'replace' });
    saveDB();
    if (typeof _audit === 'function') {
      _audit('create', 'database', null, `Loaded Nested + Actuals Demo dataset (sub-formula nesting + batch actuals + sample overrides for DOE Matrix testing)${boot && (boot.methodsCreated || boot.equipmentCreated) ? ` · library bootstrap: +${boot.methodsCreated} methods, +${boot.equipmentCreated} equipment` : ''}`);
    }
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.b832cdb9fc", { defaultValue: "Nested + Actuals Demo loaded. Recommended first steps: 1) DOE Matrix → Sample grain → verify Use measured toggle is ON, check the coverage banner 2) Open WallPaint Sunshine to see the sub-formula composition 3) Open BATCH-NA-A1 → Lineage card shows COAT → WEATHER descendants 4) DOE Matrix → Batch grain → toggle ⌥ Origin only to hide the 2 derived batches 5) DOE Matrix → Lineage Root grain → A1 row aggregates the entire paint→coat→weather chain 6) Open SAMP-NA-A1-OVR to see a sample-level override beating the batch 7) Open BATCH-NA-C to see the \"no actual logged\" empty state" }) : ('Nested + Actuals Demo loaded. Recommended first steps:\n\n' +
      '  1) DOE Matrix → Sample grain → verify Use measured toggle is ON, check the coverage banner\n' +
      '  2) Open WallPaint Sunshine to see the sub-formula composition\n' +
      '  3) Open BATCH-NA-A1 → Lineage card shows COAT → WEATHER descendants\n' +
      '  4) DOE Matrix → Batch grain → toggle ⌥ Origin only to hide the 2 derived batches\n' +
      '  5) DOE Matrix → Lineage Root grain → A1 row aggregates the entire paint→coat→weather chain\n' +
      '  6) Open SAMP-NA-A1-OVR to see a sample-level override beating the batch\n' +
      '  7) Open BATCH-NA-C to see the "no actual logged" empty state')));
    _closeSettingsAndGo('doe-matrix');
  } catch (e) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.f8e58caee2", { defaultValue: "Failed to load Nested + Actuals Demo: {{p0}}", p0: e.message }) : ('Failed to load Nested + Actuals Demo: ' + e.message)));
  }
}

const _NA_ADDITIVE_COLLECTIONS = ['projects', 'ingredients', 'templates', 'formulations', 'batches', 'samples', 'testResults'];
// Additive sibling of loadNestedActualsDemoConfirmed. No namespace: the JSON
// already uses a collision-safe scheme of its own (ING-NA-0001, PROJ-NA-0001,
// BATCH-NA-A1, …).
async function loadNestedActualsDemoAdditive(_confirmed) {
  if (!_confirmed) {
    confirmDataAction({
      title: flMsg('ui.dat.add_na_title', null, "Add Nested + Actuals demo"),
      message: flMsg('ui.dat.add_na_counts', null, "Adds 1 project · 8 ingredients · 5 formulas · 7 batches · 12 samples · 12 test reports · 1 QC panel.\n\n")
        + flMsg('ui.dat.additive_kept', null, "Your existing data is kept, untouched — nothing is replaced. \"Remove demo data\" (Settings → Data) takes it back out again.")
        + ((typeof bulkReplaceHitsCloud === 'function' && bulkReplaceHitsCloud())
            ? flMsg('ui.dat.additive_cloud_note', null, "\n\nNote: this is a Pro cloud workspace — the added records sync to your other devices and any members, same as anything else you create.")
            : ''),
      confirmLabel: flMsg('ui.dat.add_demo_a', null, "Add demo data"),
      onConfirm: () => loadNestedActualsDemoAdditive(true),
    });
    return;
  }
  try {
    const res = await loadDemoAdditive({
      key: 'nested-actuals', label: flMsg('ui.dat.label_na_demo', null, "Nested + Actuals demo"),
      fetchDataset: async () => {
        const r = await fetch('data/Nested%20Actuals%20Demo.json', { cache: 'reload' });
        if (!r.ok) throw new Error('Could not fetch demo file (HTTP ' + r.status + ').');
        const seed = await r.json();
        seed.samples?.forEach(s => { if (!s.actualVariants) s.actualVariants = []; });
        seed.batches?.forEach(b => { if (!Array.isArray(b.actualComposition)) b.actualComposition = []; });
        return seed;
      },
      collections: _NA_ADDITIVE_COLLECTIONS,
    });
    if (!res) return;
    const bootBit = res.boot && (res.boot.methodsCreated || res.boot.equipmentCreated)
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.1c2ccb910e", { defaultValue: "Library bootstrap: +{{p0}} methods, +{{p1}} equipment.", p0: res.boot.methodsCreated, p1: res.boot.equipmentCreated }) : (` Library bootstrap: +${res.boot.methodsCreated} methods, +${res.boot.equipmentCreated} equipment.`)) : '';
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.d6970fc01e", { defaultValue: "Added Nested + Actuals demo — 5 formulas, 7 batches, 12 samples.{{p0}}{{p1}}", p0: bootBit, p1: _demoSkippedNote(res) }) : ('Added Nested + Actuals demo — 5 formulas, 7 batches, 12 samples.' + bootBit + _demoSkippedNote(res))));
  } catch (e) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.c2b7de248e", { defaultValue: "Failed to add Nested + Actuals demo: {{p0}}", p0: e?.message || e }) : ('Failed to add Nested + Actuals demo: ' + (e?.message || e))));
  }
}

async function loadSeedDataConfirmed(_confirmed) {
  const counts = recordCounts(db);
  const total = recordTotal(db);

  const summary =
    flMsg('ui.dat.replace_bp_intro', null, "You are about to replace all your data with the Bread + Paint Starter:\n\n") +
    // Every non-empty collection, not a fixed seven — this dialog is the last
    // thing a user reads before losing a method or equipment library, so it has
    // to name them.
    RECORD_KEYS.filter(k => counts[k])
      .map(k => flMsg('ui.dat.bullet_count', { p0: counts[k], p1: recordLabel(k, counts[k]) }, "  • {{p0}} {{p1}}\n")).join('') + '\n' +
    flMsg('ui.dat.bp_total', { p0: total }, "Total: {{p0}} records will be wiped and replaced with the Bread + Paint Starter.\n\n") +
    flMsg('ui.dat.recoverable_add', null, "Recoverable: a one-click “Restore previous data” snapshot is saved so you can undo this and get your current data back.\n\nTo keep your data, use Add instead: it puts the demo alongside what you have.");

  if (!_confirmed) {
    confirmDataAction({
      title: flMsg('ui.dat.replace_bp_title', null, "Replace all with Bread + Paint Starter"),
      message: summary,
      cooldownMs: 5000,
      confirmLabel: flMsg('ui.dat.replace_load', null, "Replace & load"),
      danger: true,
      onConfirm: () => loadSeedDataConfirmed(true),
    });
    return;
  }

  try {
    const res = await fetch('data/seed.json', { cache: 'reload' });
    if (!res.ok) throw new Error('Could not fetch seed file (HTTP ' + res.status + ').');
    const seed = await res.json();

    // Apply the same migrations/defaults as loadSeedIfFirstRun
    seed.projects     ||= [];
    seed.ingredients  ||= [];
    seed.formulations ||= [];
    seed.batches      ||= [];
    seed.samples      ||= [];
    seed.testResults  ||= [];
    seed.templates    ||= [];
    seed.assembler    ||= { filterFormulationIds: [], hiddenCols: [], cellOverrides: {}, customRows: [] };
    seed.colConfig    ||= {};
    seed.samples.forEach(s => { if (!s.actualVariants) s.actualVariants = []; });

    if (typeof captureRestorePoint === 'function' && dbHasUserData()) captureRestorePoint('Load demo data');
    applyDataset(seed);
    const boot = (typeof _demoBootstrapLibraries === 'function') ? await _demoBootstrapLibraries(db) : null;
    if (typeof recordDemoLoad === 'function') recordDemoLoad('seed', 'Built-in demo dataset', { mode: 'replace' });
    saveDB();
    const bootBit = boot && (boot.methodsCreated || boot.equipmentCreated)
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.30f4cc9fc4", { defaultValue: "Library bootstrap: {{p0}} Test Methods · {{p1}} Equipment created from references.", p0: boot.methodsCreated, p1: boot.equipmentCreated }) : (` Library bootstrap: ${boot.methodsCreated} Test Methods · ${boot.equipmentCreated} Equipment created from references.`))
      : '';
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.36d19234c9", { defaultValue: "Demo dataset loaded successfully.{{p0}}", p0: bootBit }) : ('Demo dataset loaded successfully.' + bootBit)));
    _closeSettingsAndGo('dashboard');
  } catch (e) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.ea07cb94b9", { defaultValue: "Failed to load seed: {{p0}}", p0: e.message }) : ('Failed to load seed: ' + e.message)));
  }
}

const _SEED_ADDITIVE_COLLECTIONS = ['projects', 'ingredients', 'templates', 'formulations', 'batches', 'samples', 'testResults'];
// Additive sibling of loadSeedDataConfirmed. Unlike Test Reports / Nested +
// Actuals, seed.json's uids (PROJ-0001, ING-0001, …) use the app's own plain
// sequential scheme, so — same reasoning as Showcase — they're namespaced
// (-BP-) before anything is pushed, or they'd read as on-screen duplicates
// of the user's real ING-0001, PROJ-0001.
async function loadSeedDataAdditive(_confirmed) {
  if (!_confirmed) {
    confirmDataAction({
      title: flMsg('ui.dat.add_bp_title', null, "Add Bread + Paint Starter"),
      message: flMsg('ui.dat.add_bp_counts', null, "Adds 2 projects · 8 ingredients · 6 formulas · 8 batches · 5 samples · 2 test reports.\n\n")
        + flMsg('ui.dat.additive_kept', null, "Your existing data is kept, untouched — nothing is replaced. \"Remove demo data\" (Settings → Data) takes it back out again.")
        + ((typeof bulkReplaceHitsCloud === 'function' && bulkReplaceHitsCloud())
            ? flMsg('ui.dat.additive_cloud_note', null, "\n\nNote: this is a Pro cloud workspace — the added records sync to your other devices and any members, same as anything else you create.")
            : ''),
      confirmLabel: flMsg('ui.dat.add_demo_a', null, "Add demo data"),
      onConfirm: () => loadSeedDataAdditive(true),
    });
    return;
  }
  try {
    const res = await loadDemoAdditive({
      key: 'seed', label: flMsg('ui.dat.label_bp_starter', null, "Bread + Paint Starter"),
      fetchDataset: async () => {
        const r = await fetch('data/seed.json', { cache: 'reload' });
        if (!r.ok) throw new Error('Could not fetch seed file (HTTP ' + r.status + ').');
        const seed = await r.json();
        seed.samples?.forEach(s => { if (!s.actualVariants) s.actualVariants = []; });
        return seed;
      },
      collections: _SEED_ADDITIVE_COLLECTIONS,
      namespace: 'BP',
    });
    if (!res) return;
    const bootBit = res.boot && (res.boot.methodsCreated || res.boot.equipmentCreated)
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.ui.var.00b671c924", { defaultValue: "Library bootstrap: {{p0}} Test Methods · {{p1}} Equipment.", p0: res.boot.methodsCreated, p1: res.boot.equipmentCreated }) : (` Library bootstrap: ${res.boot.methodsCreated} Test Methods · ${res.boot.equipmentCreated} Equipment.`)) : '';
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.742e5e9ec7", { defaultValue: "Added Bread + Paint Starter — 6 formulas.{{p0}}{{p1}}", p0: bootBit, p1: _demoSkippedNote(res) }) : ('Added Bread + Paint Starter — 6 formulas.' + bootBit + _demoSkippedNote(res))));
  } catch (e) {
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.data.message.toast.3a4522b686", { defaultValue: "Failed to add Bread + Paint Starter: {{p0}}", p0: e?.message || e }) : ('Failed to add Bread + Paint Starter: ' + (e?.message || e))));
  }
}

// The glass rail's chrome follows the colour mode (light glass → dark chrome, dark glass → light).
if (typeof window !== 'undefined') window.addEventListener('fl-themechange', () => { try { applySidebarAppearance(); } catch (_) {} });
