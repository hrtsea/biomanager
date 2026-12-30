// ============================================================
// Look up in USDA — an ingredient's nutrition from FoodData Central (Pro; Jun, 15 Nov, phase 1 of food labels)
// ------------------------------------------------------------
// The ingredient form's Custom Fields section has "Look up in USDA": search FDC by name, pick a food, review its
// per-100 g nutrients against what the ingredient already holds, and fill the ticked ones as custom fields (the names
// the Food & nutrition calculated values read: ing.protein, ing.carb, ing.fat, …). The pick is remembered on the
// ingredient as `fdc` (id, data type, name, date, factors), so a later label can name its source and use the food's
// own protein and calorie factors. Requests go through the usda-lookup edge function (TTLab's key, paid workspaces).
// Nothing saves until the ingredient form does.
// ============================================================

// TTLab field → label, and the names an existing field may already go by (case-insensitive).
const FL_USDA_FIELDS = [
  { key: 'energy',      label: 'Energy',        also: ['calories', 'kcal'] },
  { key: 'protein',     label: 'Protein',       also: [] },
  { key: 'fat',         label: 'Total fat',     also: ['total fat', 'total_fat', 'lipid'] },
  { key: 'sat_fat',     label: 'Saturated fat', also: ['saturated fat', 'saturated_fat', 'satfat'], indent: true },
  { key: 'trans_fat',   label: 'Trans fat',     also: ['trans fat', 'transfat'], indent: true },
  { key: 'cholesterol', label: 'Cholesterol',   also: [] },
  { key: 'sodium',      label: 'Sodium',        also: [] },
  { key: 'carb',        label: 'Carbohydrate',  also: ['carbs', 'carbohydrate', 'carbohydrates'] },
  { key: 'fiber',       label: 'Dietary fiber', also: ['fibre', 'dietary fiber'], indent: true },
  { key: 'sugar',       label: 'Total sugars',  also: ['sugars', 'total sugars'], indent: true },
  { key: 'added_sugar', label: 'Added sugars',  also: ['added sugars', 'added sugar'], indent: true },
  { key: 'vit_d',       label: 'Vitamin D',     also: ['vitamin d', 'vitd'] },
  { key: 'calcium',     label: 'Calcium',       also: [] },
  { key: 'iron',        label: 'Iron',          also: [] },
  { key: 'potassium',   label: 'Potassium',     also: [] },
  // The other vitamins and minerals (36x): their own group in the dialog, unticked unless the ingredient already has
  // the field, so a lookup doesn't add twenty fields nobody asked for. Names match the label engine (FL_NL_VITMIN).
  { key: 'vit_a',       label: 'Vitamin A',        also: ['vitamin a', 'vita', 'vitamin a rae'], vm: true },
  { key: 'vit_c',       label: 'Vitamin C',        also: ['vitamin c', 'vitc'], vm: true },
  { key: 'vit_e',       label: 'Vitamin E',        also: ['vitamin e', 'vite'], vm: true },
  { key: 'vit_k',       label: 'Vitamin K',        also: ['vitamin k', 'vitk'], vm: true },
  { key: 'thiamin',     label: 'Thiamin',          also: ['thiamine', 'vitamin b1', 'vit_b1'], vm: true },
  { key: 'riboflavin',  label: 'Riboflavin',       also: ['vitamin b2', 'vit_b2'], vm: true },
  { key: 'niacin',      label: 'Niacin',           also: ['vitamin b3', 'vit_b3'], vm: true },
  { key: 'vit_b6',      label: 'Vitamin B6',       also: ['vitamin b6', 'vitb6'], vm: true },
  { key: 'folate',      label: 'Folate',           also: ['folate dfe', 'folate_dfe'], vm: true },
  { key: 'vit_b12',     label: 'Vitamin B12',      also: ['vitamin b12', 'vitb12'], vm: true },
  { key: 'biotin',      label: 'Biotin',           also: ['vitamin b7', 'vit_b7'], vm: true },
  { key: 'pantothenic', label: 'Pantothenic acid', also: ['pantothenic acid', 'pantothenic_acid', 'vitamin b5', 'vit_b5'], vm: true },
  { key: 'choline',     label: 'Choline',          also: [], vm: true },
  { key: 'phosphorus',  label: 'Phosphorus',       also: [], vm: true },
  { key: 'iodine',      label: 'Iodine',           also: [], vm: true },
  { key: 'magnesium',   label: 'Magnesium',        also: [], vm: true },
  { key: 'zinc',        label: 'Zinc',             also: [], vm: true },
  { key: 'selenium',    label: 'Selenium',         also: [], vm: true },
  { key: 'copper',      label: 'Copper',           also: [], vm: true },
  { key: 'manganese',   label: 'Manganese',        also: [], vm: true },
  { key: 'chromium',    label: 'Chromium',         also: [], vm: true },
  { key: 'molybdenum',  label: 'Molybdenum',       also: [], vm: true },
  { key: 'chloride',    label: 'Chloride',         also: [], vm: true },
];
const FL_USDA_TYPES = { 'Foundation': 'Foundation', 'SR Legacy': 'SR Legacy', 'Survey (FNDDS)': 'Survey', 'Branded': 'Branded' };
const FL_USDA_TYPE_TIP = {
  'Foundation': 'Analyzed by USDA, with the food’s own protein and calorie factors',
  'SR Legacy': 'USDA’s long-standing reference values (2018)',
  'Survey (FNDDS)': 'Foods as eaten in the US diet survey',
  'Branded': 'From the manufacturer’s label',
};

let _usda = null;   // { q, foods, busy, err, pick, food, ticks:Set, seq }
let _pendingFdc = null;   // the pick to store on the ingredient at Save

function _usdaApi(body) {
  const p = (typeof window !== 'undefined' && window.__pro && typeof window.__pro.usdaLookup === 'function') ? window.__pro.usdaLookup(body) : null;
  return p || Promise.resolve({ ok: false, error: 'signed-out' });
}
function _usdaErrText(e) {
  return ({
    'signed-out': 'Sign in to look up USDA data.',
    'pro-only': 'USDA lookup is part of Pro.',
    'busy': 'USDA is busy. Try again in a minute.',
    'not-configured': 'USDA lookup isn’t set up yet.',
    'not-found': 'USDA no longer lists that food.',
  })[e] || 'Couldn’t reach USDA. Try again.';
}

// The current custom-field rows of the open ingredient form, by lower-case name.
function _usdaFormRows() {
  const out = new Map();
  document.querySelectorAll('#cf-rows .cf-row').forEach(row => {
    const n = (row.querySelector('.cf-name')?.value || '').trim().toLowerCase();
    if (n && !out.has(n)) out.set(n, row);
  });
  return out;
}
function _usdaRowFor(f, rows) {
  if (rows.has(f.key)) return rows.get(f.key);
  for (const a of f.also) if (rows.has(a)) return rows.get(a);
  return null;
}
const _usdaNum = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : null; };
function _usdaFmt(v) {
  if (v == null || !isFinite(v)) return '';
  const a = Math.abs(v);
  return a === 0 ? '0' : a >= 100 ? String(Math.round(v * 10) / 10) : a >= 1 ? String(Math.round(v * 100) / 100) : String(+v.toPrecision(2));
}
const _usdaUnitLbl = (u) => String(u || '').replace('/100g', '');

// ── Open ────────────────────────────────────────────────────
function ingUsdaOpen() {
  if (typeof hasFeature === 'function' && !hasFeature('ingredients.usdaLookup')) {
    if (typeof proUpsell === 'function') proUpsell('ingredients.usdaLookup');
    return;
  }
  const name = (document.getElementById('f-name')?.value || '').trim();
  _usda = { q: name, foods: null, busy: false, err: '', pick: null, food: null, ticks: new Set(), seq: 0 };
  document.getElementById('usda-backdrop')?.remove();
  const el = document.createElement('div');
  el.className = 'modal-backdrop';
  el.id = 'usda-backdrop';
  el.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.html.template.3c6001332d", { defaultValue: "<div class=\"modal usda-modal\" onclick=\"event.stopPropagation()\" role=\"dialog\" aria-label=\"Look up in USDA\"> <div class=\"modal-header\"> <h3>Look up in USDA <span class=\"usda-sub\">FoodData Central</span></h3> {{p0}} </div> <div class=\"modal-body\"> <div class=\"usda-search\"> <input id=\"usda-q\" type=\"search\" placeholder=\"Search foods, e.g. whole milk powder\" value=\"{{p1}}\" autocomplete=\"off\" onkeydown=\"if(event.key==='Enter'){event.preventDefault();ingUsdaSearch()}\" /> <button type=\"button\" class=\"btn btn-primary btn-sm\" onclick=\"ingUsdaSearch()\">Search</button> </div> <div class=\"usda-panes\"> <div id=\"usda-list\" class=\"usda-list\"></div> <div id=\"usda-preview\" class=\"usda-preview\"></div> </div> </div> <div class=\"modal-footer usda-foot\"> <span id=\"usda-foot-note\" class=\"usda-foot-note\"></span> <button class=\"btn btn-secondary\" onclick=\"ingUsdaClose()\">Cancel</button> <button class=\"btn btn-primary\" id=\"usda-apply\" onclick=\"ingUsdaApply()\" disabled>Fill fields</button> </div> </div>", p0: typeof flModalX === 'function' ? flModalX('ingUsdaClose()') : '<button class="btn btn-secondary btn-sm" onclick="ingUsdaClose()">✕</button>', p1: esc(name) }) : (`
    <div class="modal usda-modal" onclick="event.stopPropagation()" role="dialog" aria-label="Look up in USDA">
      <div class="modal-header">
        <h3>Look up in USDA <span class="usda-sub">FoodData Central</span></h3>
        ${typeof flModalX === 'function' ? flModalX('ingUsdaClose()') : '<button class="btn btn-secondary btn-sm" onclick="ingUsdaClose()">✕</button>'}
      </div>
      <div class="modal-body">
        <div class="usda-search">
          <input id="usda-q" type="search" placeholder="Search foods, e.g. whole milk powder" value="${esc(name)}" autocomplete="off"
            onkeydown="if(event.key==='Enter'){event.preventDefault();ingUsdaSearch()}" />
          <button type="button" class="btn btn-primary btn-sm" onclick="ingUsdaSearch()">Search</button>
        </div>
        <div class="usda-panes">
          <div id="usda-list" class="usda-list"></div>
          <div id="usda-preview" class="usda-preview"></div>
        </div>
      </div>
      <div class="modal-footer usda-foot">
        <span id="usda-foot-note" class="usda-foot-note"></span>
        <button class="btn btn-secondary" onclick="ingUsdaClose()">Cancel</button>
        <button class="btn btn-primary" id="usda-apply" onclick="ingUsdaApply()" disabled>Fill fields</button>
      </div>
    </div>`));
  let _down = null;
  el.addEventListener('mousedown', e => { _down = e.target; });
  el.addEventListener('click', e => { if (e.target === el && _down === el) ingUsdaClose(); });
  document.body.appendChild(el);
  _usdaPaint();
  if (name.length >= 2) ingUsdaSearch(); else requestAnimationFrame(() => document.getElementById('usda-q')?.focus());
}
function ingUsdaClose() { document.getElementById('usda-backdrop')?.remove(); _usda = null; }

// ── Search and pick ─────────────────────────────────────────
async function ingUsdaSearch() {
  if (!_usda) return;
  const q = (document.getElementById('usda-q')?.value || '').trim();
  if (q.length < 2) { typeof flRefuse === 'function' ? flRefuse('Type at least two letters.', 'usda-q') : toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.message.toast.7b42fe1fcc", { defaultValue: "Type at least two letters." }) : ('Type at least two letters.'))); return; }
  const seq = ++_usda.seq;
  Object.assign(_usda, { q, busy: true, err: '', foods: null, pick: null, food: null });
  _usdaPaint();
  const r = await _usdaApi({ action: 'search', query: q });
  if (!_usda || seq !== _usda.seq) return;
  _usda.busy = false;
  if (!r || !r.ok) { _usda.err = _usdaErrText(r && r.error); _usdaPaint(); return; }
  // USDA's own analyses first, the manufacturers' labels after; relevance within each.
  const rank = { 'Foundation': 0, 'SR Legacy': 1, 'Survey (FNDDS)': 2, 'Branded': 3 };
  _usda.foods = (r.foods || []).map((f, i) => ({ ...f, _i: i })).sort((a, b) => ((rank[a.dataType] ?? 4) - (rank[b.dataType] ?? 4)) || (a._i - b._i));
  _usdaPaint();
  if (_usda.foods.length) ingUsdaPick(_usda.foods[0].fdcId);
}
async function ingUsdaPick(fdcId) {
  if (!_usda) return;
  const seq = ++_usda.seq;
  Object.assign(_usda, { pick: fdcId, food: null, busy: true, err: '' });
  _usdaPaintList(); _usdaPaintPreview();
  const r = await _usdaApi({ action: 'food', fdcId });
  if (!_usda || seq !== _usda.seq) return;
  _usda.busy = false;
  if (!r || !r.ok) { _usda.err = _usdaErrText(r && r.error); _usdaPaintPreview(); return; }
  _usda.food = r.food;
  // Ticked: every value USDA has where the ingredient has none, or the same one. A value of yours that differs stays
  // unticked, so nothing of yours is replaced without a tick.
  const rows = _usdaFormRows();
  _usda.ticks = new Set(FL_USDA_FIELDS.filter(f => {
    const u = r.food.nutrients && r.food.nutrients[f.key];
    if (!u) return false;
    const row = _usdaRowFor(f, rows), cur = row ? _usdaNum(row.querySelector('.cf-value')?.value) : null;
    if (f.vm && !row) return false;
    return cur == null || (Math.abs(cur - u.value) < 1e-9 && (row.querySelector('.cf-unit')?.value || '') === u.unit);
  }).map(f => f.key));
  _usdaPaintPreview();
}
function ingUsdaTick(key, on) {
  if (!_usda) return;
  if (key === '__vm__') {
    FL_USDA_FIELDS.filter(f => f.vm && _usda.food && _usda.food.nutrients[f.key]).forEach(f => on ? _usda.ticks.add(f.key) : _usda.ticks.delete(f.key));
    _usdaPaintPreview();
    return;
  }
  if (key === '__all__') {
    const have = FL_USDA_FIELDS.filter(f => _usda.food && _usda.food.nutrients[f.key]).map(f => f.key);
    _usda.ticks = new Set(on ? have : []);
    _usdaPaintPreview();
    return;
  }
  on ? _usda.ticks.add(key) : _usda.ticks.delete(key);
  _usdaPaintFoot();
  const all = document.getElementById('usda-all');
  if (all) { const n = Object.keys(_usda.food.nutrients || {}).filter(k => FL_USDA_FIELDS.some(f => f.key === k)).length; all.checked = _usda.ticks.size === n; all.indeterminate = _usda.ticks.size > 0 && _usda.ticks.size < n; }
  _usdaGroupBox();
}
// The group box's state: on when every vitamin and mineral USDA has is ticked, mixed when some are.
function _usdaGroupBox() {
  const g = document.getElementById('usda-vm');
  if (!g || !_usda || !_usda.food) return;
  const keys = FL_USDA_FIELDS.filter(f => f.vm && _usda.food.nutrients[f.key]).map(f => f.key), n = keys.filter(k => _usda.ticks.has(k)).length;
  g.checked = n > 0 && n === keys.length; g.indeterminate = n > 0 && n < keys.length;
}

// ── Paint ───────────────────────────────────────────────────
function _usdaPaint() { _usdaPaintList(); _usdaPaintPreview(); }
function _usdaTypeChip(t) {
  const lbl = FL_USDA_TYPES[t] || t || '';
  const cls = t === 'Branded' ? 'is-brand' : t === 'Foundation' ? 'is-found' : '';
  return lbl ? `<span class="usda-type ${cls}" data-tip="${esc(FL_USDA_TYPE_TIP[t] || '')}">${esc(lbl)}</span>` : '';
}
function _usdaPaintList() {
  const box = document.getElementById('usda-list');
  if (!box || !_usda) return;
  if (_usda.foods == null) {
    box.innerHTML = _usda.busy && !_usda.pick
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.html.template.307f9eec0d", { defaultValue: "<div class=\"usda-empty\"><span class=\"usda-spin\" aria-hidden=\"true\"></span>Searching USDA…</div>" }) : (`<div class="usda-empty"><span class="usda-spin" aria-hidden="true"></span>Searching USDA…</div>`))
      : `<div class="usda-empty">${_usda.err ? esc(_usda.err) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.html.template.b74ad6e49b", { defaultValue: "Search by food name." }) : ('Search by food name.'))}</div>`;
    return;
  }
  if (!_usda.foods.length) { box.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.html.template.d8f4925dfc", { defaultValue: "<div class=\"usda-empty\">No foods match “{{p0}}”. Try a shorter name.</div>", p0: esc(_usda.q) }) : (`<div class="usda-empty">No foods match “${esc(_usda.q)}”. Try a shorter name.</div>`)); return; }
  box.innerHTML = _usda.foods.map(f => {
    const on = String(f.fdcId) === String(_usda.pick);
    const meta = [f.brand, f.category].filter(Boolean).join(' · ');
    return `<button type="button" class="usda-row${on ? ' on' : ''}" onclick="ingUsdaPick(${Number(f.fdcId)})">
      <span class="usda-row-name">${esc(f.description)}</span>
      <span class="usda-row-meta">${_usdaTypeChip(f.dataType)}${meta ? `<span class="usda-row-sub">${esc(meta)}</span>` : ''}</span>
    </button>`;
  }).join('');
}
function _usdaPaintPreview() {
  const box = document.getElementById('usda-preview');
  if (!box || !_usda) return;
  _usdaPaintFoot();
  if (!_usda.pick) { box.innerHTML = `<div class="usda-empty usda-empty-tall"><span>${_usda.foods && _usda.foods.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.html.template.5d884db491", { defaultValue: "Pick a food to see its nutrients per 100 g." }) : ('Pick a food to see its nutrients per 100 g.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.html.template.45aa47fc57", { defaultValue: "Its nutrients per 100 g show here, beside the values this ingredient already has." }) : ('Its nutrients per 100 g show here, beside the values this ingredient already has.'))}</span></div>`; return; }
  if (!_usda.food) {
    box.innerHTML = _usda.err ? `<div class="usda-empty">${esc(_usda.err)}</div>` : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.html.template.30a1bc5a5c", { defaultValue: "<div class=\"usda-empty\"><span class=\"usda-spin\" aria-hidden=\"true\"></span>Loading nutrients…</div>" }) : (`<div class="usda-empty"><span class="usda-spin" aria-hidden="true"></span>Loading nutrients…</div>`));
    return;
  }
  const food = _usda.food, rows = _usdaFormRows();
  const have = FL_USDA_FIELDS.filter(f => food.nutrients[f.key]);
  // A food with the main lines missing says so before it fills (17 Nov: a Foundation record with no calories).
  const thin = FL_USDA_FIELDS.filter(f => ['energy', 'protein', 'fat', 'carb'].includes(f.key) && !food.nutrients[f.key]).map(f => f.label);
  const fx = food.factors || {};
  const fxBits = [fx.nitrogen ? `protein N × ${_usdaFmt(fx.nitrogen)}` : '', (fx.protein || fx.fat || fx.carb) ? `${[fx.protein, fx.fat, fx.carb].map(v => v ? _usdaFmt(v) : '–').join(' / ')} kcal/g` : ''].filter(Boolean);
  const firstVm = have.find(f => f.vm);
  const body = have.map(f => {
    const u = food.nutrients[f.key];
    const row = _usdaRowFor(f, rows);
    const curV = row ? (row.querySelector('.cf-value')?.value || '').trim() : '';
    const curU = row ? (row.querySelector('.cf-unit')?.value || '') : '';
    const same = curV !== '' && _usdaNum(curV) != null && Math.abs(_usdaNum(curV) - u.value) < 1e-9 && curU === u.unit;
    const yours = curV === '' ? '<span class="usda-none">–</span>' : same ? '<span class="usda-same">same</span>' : `${esc(curV)} <span class="usda-u">${esc(_usdaUnitLbl(curU))}</span>`;
    return `${f === firstVm ? `<tr class="usda-grp"><td class="usda-ck"><input type="checkbox" id="usda-vm" onchange="ingUsdaTick('__vm__', this.checked)" aria-label="Vitamins and minerals" /></td><td colspan="3">Vitamins and minerals</td></tr>` : ''}<tr class="${f.indent ? 'is-sub' : ''}">
      <td class="usda-ck"><input type="checkbox" ${_usda.ticks.has(f.key) ? 'checked' : ''} onchange="ingUsdaTick('${f.key}', this.checked)" aria-label="${esc(f.label)}" /></td>
      <td class="usda-nm">${u.ne ? `<span data-tip="Preformed niacin ${_usdaFmt(u.preformed)} mg plus tryptophan ÷ 60">${esc(f.label)} NE</span>` : esc(f.label)} <code>${esc(row ? (row.querySelector('.cf-name')?.value || f.key) : f.key)}</code></td>
      <td class="usda-v">${_usdaFmt(u.value)} <span class="usda-u">${esc(_usdaUnitLbl(u.unit))}</span></td>
      <td class="usda-cur">${yours}</td>
    </tr>`;
  }).join('');
  box.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.html.template.89a4edaf02", { defaultValue: "<div class=\"usda-head\"> <div class=\"usda-title\">{{p0}}</div> <div class=\"usda-src\">{{p1}}<span>FDC {{p2}}</span>{{p3}}{{p4}}</div> {{p5}} </div> {{p6}} {{p7}}", p0: esc(food.description), p1: _usdaTypeChip(food.dataType), p2: esc(String(food.fdcId)), p3: food.brand ? `<span>${esc(food.brand)}</span>` : '', p4: food.published ? `<span>${esc(food.published)}</span>` : '', p5: fxBits.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.html.template.d49cda1b9d", { defaultValue: "<div class=\"usda-fx\" data-tip=\"This food’s own factors, used by Energy (food factors) and Protein (from nitrogen)\">Factors: {{p0}}</div>", p0: esc(fxBits.join(' · ')) }) : (`<div class="usda-fx" data-tip="This food’s own factors, used by Energy (food factors) and Protein (from nitrogen)">Factors: ${esc(fxBits.join(' · '))}</div>`)) : '', p6: thin.length && have.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.html.template.e159b0af10", { defaultValue: "<div class=\"usda-thin\">USDA has no {{p0}} for this food. Another row may.</div>", p0: esc(thin.join(', ').toLowerCase()) }) : (`<div class="usda-thin">USDA has no ${esc(thin.join(', ').toLowerCase())} for this food. Another row may.</div>`)) : '', p7: have.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.html.template.5bd03ce1c3", { defaultValue: "<table class=\"usda-table\"> <thead><tr><th class=\"usda-ck\"><input type=\"checkbox\" id=\"usda-all\" onchange=\"ingUsdaTick('__all__', this.checked)\" aria-label=\"All\" /></th><th>Per 100 g</th><th class=\"usda-v\">USDA</th><th class=\"usda-cur\">Yours</th></tr></thead> <tbody>{{p0}}</tbody> </table>", p0: body }) : (`<table class="usda-table">
      <thead><tr><th class="usda-ck"><input type="checkbox" id="usda-all" onchange="ingUsdaTick('__all__', this.checked)" aria-label="All" /></th><th>Per 100 g</th><th class="usda-v">USDA</th><th class="usda-cur">Yours</th></tr></thead>
      <tbody>${body}</tbody>
    </table>`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.html.template.002bf1103f", { defaultValue: "<div class=\"usda-empty\">USDA lists no label nutrients for this food.</div>" }) : (`<div class="usda-empty">USDA lists no label nutrients for this food.</div>`)) }) : (`
    <div class="usda-head">
      <div class="usda-title">${esc(food.description)}</div>
      <div class="usda-src">${_usdaTypeChip(food.dataType)}<span>FDC ${esc(String(food.fdcId))}</span>${food.brand ? `<span>${esc(food.brand)}</span>` : ''}${food.published ? `<span>${esc(food.published)}</span>` : ''}</div>
      ${fxBits.length ? `<div class="usda-fx" data-tip="This food’s own factors, used by Energy (food factors) and Protein (from nitrogen)">Factors: ${esc(fxBits.join(' · '))}</div>` : ''}
    </div>
    ${thin.length && have.length ? `<div class="usda-thin">USDA has no ${esc(thin.join(', ').toLowerCase())} for this food. Another row may.</div>` : ''}
    ${have.length ? `<table class="usda-table">
      <thead><tr><th class="usda-ck"><input type="checkbox" id="usda-all" onchange="ingUsdaTick('__all__', this.checked)" aria-label="All" /></th><th>Per 100 g</th><th class="usda-v">USDA</th><th class="usda-cur">Yours</th></tr></thead>
      <tbody>${body}</tbody>
    </table>` : `<div class="usda-empty">USDA lists no label nutrients for this food.</div>`}`));
  const all = document.getElementById('usda-all');
  if (all) { all.checked = have.length > 0 && _usda.ticks.size === have.length; all.indeterminate = _usda.ticks.size > 0 && _usda.ticks.size < have.length; }
  _usdaGroupBox();
}
function _usdaPaintFoot() {
  const btn = document.getElementById('usda-apply'), note = document.getElementById('usda-foot-note');
  const n = _usda && _usda.food ? _usda.ticks.size : 0;
  if (btn) { btn.disabled = !n; btn.textContent = n ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.text.assigned.b6ee87d5a8", { defaultValue: "Fill {{p0}} field{{p1}}", p0: n, p1: n === 1 ? '' : 's' }) : (`Fill ${n} field${n === 1 ? '' : 's'}`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.text.assigned.ef67e68824", { defaultValue: "Fill fields" }) : ('Fill fields')); }
  if (note) note.textContent = _usda && _usda.food ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.text.assigned.2cd662bb9c", { defaultValue: "Saved with the ingredient. Source: USDA FoodData Central." }) : ('Saved with the ingredient. Source: USDA FoodData Central.')) : '';
}

// ── Apply to the form ───────────────────────────────────────
function ingUsdaApply() {
  if (!_usda || !_usda.food || !_usda.ticks.size) return;
  const food = _usda.food, rows = _usdaFormRows(), wrap = document.getElementById('cf-rows');
  if (!wrap) return;
  const info = `USDA FDC ${food.fdcId}`;
  let n = 0;
  FL_USDA_FIELDS.forEach(f => {
    const u = food.nutrients[f.key];
    if (!u || !_usda.ticks.has(f.key)) return;
    let row = _usdaRowFor(f, rows);
    if (!row) {
      wrap.insertAdjacentHTML('beforeend', typeof _customFieldRowHtml === 'function' ? _customFieldRowHtml({ name: f.key }) : '');
      const all = wrap.querySelectorAll('.cf-row');
      row = all[all.length - 1];
      if (!row) return;
    }
    const v = row.querySelector('.cf-value'), sel = row.querySelector('.cf-unit'), inf = row.querySelector('.cf-info');
    if (v) v.value = String(u.value);
    if (sel) {
      if (![...sel.options].some(o => o.value === u.unit) && typeof _customFieldUnitOptionsHtml === 'function') {
        sel.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.html.template.6094ee3901", { defaultValue: "{{p0}}<option value=\"__define__\">+ Define new unit…</option>", p0: _customFieldUnitOptionsHtml(u.unit) }) : (_customFieldUnitOptionsHtml(u.unit) + '<option value="__define__">+ Define new unit…</option>'));
      }
      sel.value = u.unit; sel.dataset.prev = u.unit;
    }
    if (inf && (!inf.value.trim() || /^USDA FDC \d+$/.test(inf.value.trim()))) inf.value = info;
    row.classList.remove('usda-filled'); void row.offsetWidth; row.classList.add('usda-filled');
    n++;
  });
  _pendingFdc = {
    id: Number(food.fdcId), dataType: food.dataType || '', name: food.description || '',
    ...(food.brand ? { brand: food.brand } : {}),
    ...(food.factors && Object.keys(food.factors).length ? { factors: food.factors } : {}),
    at: typeof flTodayIso === 'function' ? flTodayIso() : new Date().toLocaleDateString('en-CA'),
  };
  _usdaPaintSource();
  try { wrap.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {}   // the form counts as edited: a click outside no longer closes it
  // Open the section the values landed in (this once; the saved open/closed choice is left alone).
  wrap.closest('.form-section')?.classList.remove('collapsed');
  ingUsdaClose();
  requestAnimationFrame(() => { try { document.getElementById('usda-srcline')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (_) {} });
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.ingredients-usda.message.toast.128182a68d", { defaultValue: "Filled {{p0}} field{{p1}} from USDA. Save to keep them.", p0: n, p1: n === 1 ? '' : 's' }) : (`Filled ${n} field${n === 1 ? '' : 's'} from USDA. Save to keep them.`)));
}

// "From USDA: Milk, whole · FDC 746782 · Foundation" under Custom Fields: the pick waiting to save, else the saved one.
function _usdaSourceHtml(fdc, pending) {
  if (!fdc || !fdc.id) return '';
  const bits = [`FDC ${fdc.id}`, FL_USDA_TYPES[fdc.dataType] || fdc.dataType, pending ? 'saves with the ingredient' : fdc.at].filter(Boolean);
  // Its own factors, when USDA gave them: what Energy (food factors) and Protein (from nitrogen) use for it (61i).
  const fx = fdc.factors || {};
  const fxBits = [(fx.protein && fx.fat && fx.carb) ? `${[fx.protein, fx.fat, fx.carb].map(_usdaFmt).join(' / ')} kcal/g` : '', fx.nitrogen ? `N × ${_usdaFmt(fx.nitrogen)}` : ''].filter(Boolean);
  const fxHtml = fxBits.length ? ` <span class="usda-srcline-fx" data-tip="This food\u2019s own factors (protein / fat / carb), used by Energy (food factors)">${esc(fxBits.join(' · '))}</span>` : '';
  return `<span class="usda-srcline-lbl">From USDA:</span> <strong>${esc(fdc.name || '')}</strong> <span class="usda-srcline-meta">${esc(bits.join(' · '))}</span>${fxHtml}`;
}
function _usdaPaintSource() {
  const el = document.getElementById('usda-srcline');
  if (!el) return;
  const ing = (typeof _currentEditIngId !== 'undefined' && _currentEditIngId && typeof db !== 'undefined') ? (db.ingredients || []).find(x => x.id === _currentEditIngId) : null;
  const html = _pendingFdc ? _usdaSourceHtml(_pendingFdc, true) : _usdaSourceHtml(ing && ing.fdc, false);
  el.innerHTML = html;
  el.hidden = !html;
}
// The ingredient form: the button sits in the Custom Fields header, so it shows while the section is collapsed (Jun,
// 15 Nov: an ingredient with no custom fields opens collapsed and the button inside was never seen). The source line
// stays inside the section.
function ingUsdaHeadHtml() {
  const pro = typeof hasFeature !== 'function' || hasFeature('ingredients.usdaLookup');
  return `<button type="button" class="btn btn-secondary btn-sm usda-btn" onclick="ingUsdaOpen()" data-tip="Fill nutrition per 100 g from USDA FoodData Central">
      <img class="svg-icon" src="icns-svg/menu-bar/search.svg?v=a511dc8d72" alt="" onerror="this.remove()"> Look up in USDA${pro ? '' : ' <span class="asm-designer-pro-badge usda-pro">Pro</span>'}
    </button>`;
}
function ingUsdaSourceLineHtml(ing) {
  const src = _usdaSourceHtml(ing && ing.fdc, false);
  return `<div id="usda-srcline" class="usda-srcline"${src ? '' : ' hidden'}>${src}</div>`;
}
function ingUsdaFormReset() { _pendingFdc = null; }
function ingUsdaTakePending() { const p = _pendingFdc; _pendingFdc = null; return p; }
