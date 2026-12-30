// ============================================================
// TRANSLATE GUARD — keep identifiers out of browser page translation
// ------------------------------------------------------------
// TTLab ships in-app i18n; a Chinese-reading colleague may still turn on Chrome's
// page translation as an opt-in fallback (Settings › Language). That is welcome for prose (descriptions, notes, UI labels)
// and harmful for IDENTIFIERS: a translated formula name no longer matches the
// batch label, "lb" can come back as a currency, INCI names have regulated
// spellings, and a unit is a lookup key into the conversion tables.
//
// Policy (Jun, 2026-09-08):
//   never translate — names of every record type, UIDs, units, people, places,
//                     organisations/customers/suppliers, chemical identifiers
//                     (CAS, INCI, SMILES, InChIKey), lot / part numbers;
//   translate       — descriptions, notes, procedure text, comments, UI chrome.
//
// Mechanism: `translate="no"` (HTML spec; honoured by Chrome/Edge/Safari page
// translation) applied by a MutationObserver over the whole document, so every
// render path — list tables, cards, detail pages, modals, dashboards — is
// covered by a handful of structural rules instead of hundreds of edits:
//   • td[data-col] whose column key is an identifier (name, uid, supplier…)
//   • a[onclick] that opens a *-detail view (record-name links everywhere)
//   • card titles (the shared inline-style convention of .ing-card-body)
//   • "label + value" pairs whose label is an identifier word (detail fields,
//     card meta atoms) — the VALUE is marked, the label keeps translating
//   • breadcrumb tail (the open record's name), compare-table formula headers
//   • unit widgets: unit selects / combos, amount-conversion unit cells
// Inline unit suffix spans in the renderers carry the attribute directly.
// `ntr(html)` wraps already-escaped HTML for new code.
// Value chips (37z): a chip that shows a catalog value you or the library
// define (grade, function, formula type, category, industry, composition role,
// an approver) carries class `fl-val`; status chips (Draft, Active…) and fixed
// lists (Liquid / Solid) don't, and keep translating. Avatar initials carry
// `fl-avatar`. A new value chip needs only the class.
// By name (Jun, 24 Oct: "account email, formula names, input/output names (in DOE matrix)"): any element whose whole
// text is a formula, ingredient, measured-parameter, batch, sample or test-report name (or UID; a trailing "(unit)",
// a "· count" or "· condition" aside) is kept, wherever it renders:
// DOE Matrix headers, the Analyze sidebars and tables, dashboard cards. A select listing those names is kept whole.
// Any email address, and workspace names, are kept too.
// In tooltips and the stats under the plots (24 Oct): formula, ingredient, parameter, batch, sample and test-report
// names inside the text are wrapped in translate="no", so the
// prose around them still translates (the data-tip bubble, the map / 3D / chart hover cards, ingredient info tips).
// ============================================================
(function () {
  const IDENT_COLS = new Set([
    'name', 'uid', 'id', 'chemicalName', 'casNumber', 'cas', 'inci', 'inchiKey', 'smiles',
    'supplier', 'manufacturer', 'formulationName', 'formulation', 'projectName', 'project',
    'ingredient', 'ingredientName', 'batch', 'batchUid', 'sample', 'sampleUid', 'preparedBy',
    'testedBy', 'operator', 'lead', 'owner', 'location', 'site', 'businessUnit', 'customer',
    'lotNumber', 'lot', 'partNo', 'catalogNo', 'unit', 'units', 'stockUnit', 'family',
    'grade', 'aliases', 'equipment', 'instrument', 'method', 'methodName', 'panel',
    'parameter', 'parameterName', 'contact', 'email', 'phone', 'website', 'country',
    'version', 'tags', 'lineage', 'descendants', 'ingredientNames', 'lotNumbers',
  ]);
  const IDENT_LABELS = new Set([
    'name', 'id', 'uid', 'formula', 'formulation', 'ingredient', 'supplier', 'manufacturer',
    'lead', 'owner', 'location', 'site', 'site / location', 'site/location', 'business unit', 'customer', 'client', 'prepared by',
    'tested by', 'operator', 'chemical name', 'cas number', 'cas', 'inci', 'inchikey',
    'smiles', 'catalog #', 'catalog no', 'part no', 'part #', 'lot', 'lot number', 'lot #',
    'batch', 'sample', 'project', 'equipment', 'instrument', 'method', 'panel', 'unit',
    'units', 'aliases', 'family', 'grade', 'version', 'tags', 'email', 'phone', 'website',
    'address', 'country', 'contact', 'brand', 'trade name', 'vendor', 'source', 'sources',
    'ncbi taxon', 'sequence', 'kind', 'parameter', 'test method', 'test panel', 'from',
    'parent', 'parent batch', 'template', 'used in',
  ]);
  const CARD_TITLE_SEL = '.ing-card[data-row-id] .ing-card-body [style*="font-weight:600;font-size:14px"], '
    + '.ing-card[data-row-id] .ing-card-body [style*="font-weight:600;font-size:13.5px"]';
  const UNIT_WIDGET_SEL = 'select.fl-unit-select, .fl-unit-combo-pop, .amt-conv-unit, .ff-cell-trigger-label, '
    + 'datalist[id^="fl-units"], .inv-oh, th[data-compare-col]:not([data-compare-col="Field"]), '
    + '.breadcrumb > span:last-child, .uid-chip, .fl-val, .fl-avatar';
  // Group-view cards (.ing-group-card, seven list pages) carry no data-col: the
  // title, the purple ▣ project line, the blue formula/sample line and the
  // monospace UID are all record identifiers. Dashboard Needs Attention chips
  // and entity-map chips are record labels ("formula · parameter", a lot, a
  // sample); only the ones whose onclick opens a *-detail were covered (37x,
  // found running the Tour through Google Translate to Japanese).
  const GROUP_CARD_SEL = '.ing-group-card [style*="font-weight:500;font-size:13px"], '
    + '.ing-group-card [style*="color:var(--dk-violet-fg, #7e22ce)"], .ing-group-card [style*="color:var(--primary)"], '
    + '.ing-group-card [style*="font-family:monospace"], .dash-att-chip, .emap-chip';
  const norm = (t) => String(t || '').replace(/[:：*]\s*$/, '').trim().toLowerCase();
  const WS_NAME_SEL = '#pro-ws-name, .pro-ws-item-label, .sidebar-account-popup-sub';
  // 2b discussions (js/talk.js): people's names, their initials, @mentions, the @ picker's names and addresses, the
  // record a thread is on. Comment text, request titles and notes, status words and "You" translate.
  const TALK_SEL = '.fl-talk-name, .fl-talk-av, .fl-talk-at, .fl-talk-pi b, .fl-talk-pi .fl-talk-muted, .fl-talk-tab-go, .fl-talk-reqt b, .fl-req-card > b';
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  // The names to keep, rebuilt only when the record counts change.
  let _names = null, _namesKey = '';
  function names() {
    const d = (typeof db !== 'undefined' && db) || {};
    const k = [(d.formulations || []).length, (d.ingredients || []).length, (d.testResults || []).length, (d.batches || []).length, (d.samples || []).length].join(',');
    if (_names && k === _namesKey) return _names;
    const s = new Set();
    (d.formulations || []).forEach(f => { if (f && f.name) s.add(String(f.name).trim()); });
    (d.ingredients || []).forEach(i => { if (i && i.name) s.add(String(i.name).trim()); });
    (d.testResults || []).forEach(t => (t && t.measurements || []).forEach(m => { if (m && m.parameter) s.add(String(m.parameter).trim()); }));
    // Batches, samples and test reports, as pickers name them (24 Oct): their names and UIDs.
    const add = (v) => { if (v && typeof v === 'string' && v.trim()) s.add(v.trim()); };
    (d.batches || []).forEach(b => { if (b) { add(b.name); add(b.uid); } });
    (d.samples || []).forEach(x => { if (x) { add(x.name); add(x.label); add(x.uid); } });
    (d.testResults || []).forEach(t => { if (t) { add(t.reportName); add(t.name); add(t.uid); } });
    _names = s; _namesKey = k;
    return s;
  }
  // Formula and ingredient names inside running text (tooltips): one regex, longest name first, rebuilt with names().
  const TIP_SEL = '[role="tooltip"], .fl-dtip, .asm-ds-tip, #asm-3d-tip, #viz-ext-tip, #fm-pick-tooltip, .ing-info-tip, '
    + '.asm-stats-panel';   // and the stats under the plots ("X = Palmitoyl Tripeptide-1 (%)", 24 Oct)
  let _tipRe = null, _tipReKey = null;
  function tipRe() {
    names();
    if (_tipRe !== null && _tipReKey === _namesKey) return _tipRe;
    const d = (typeof db !== 'undefined' && db) || {};
    const list = [...new Set([...names()].filter(n => n.length >= 3 && !EMAIL_RE.test(n)))]   // every record name above, in running text too
      .sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    _tipRe = list.length ? new RegExp('(?<![\\p{L}\\p{N}])(' + list.join('|') + ')(?![\\p{L}\\p{N}])', 'gu') : false;
    _tipReKey = _namesKey;
    return _tipRe;
  }
  function keepNamesIn(box) {
    const re = tipRe(); if (!re || !box) return;
    const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); const todo = []; let n;
    while ((n = w.nextNode())) { if (!n.parentElement || n.parentElement.closest('[translate="no"]')) continue; re.lastIndex = 0; if (re.test(n.nodeValue)) todo.push(n); }
    const flexy = new Map();   // reads before writes: see keepTermsIn
    todo.forEach(tn => { const p = tn.parentNode; if (p && !flexy.has(p)) flexy.set(p, isFlexy(p)); });
    todo.forEach(tn => {
      const frag = document.createDocumentFragment(), t = tn.nodeValue; let last = 0; re.lastIndex = 0; let m;
      while ((m = re.exec(t))) {
        if (m.index > last) frag.appendChild(document.createTextNode(t.slice(last, m.index)));
        const sp = document.createElement('span'); sp.setAttribute('translate', 'no'); sp.textContent = m[0]; frag.appendChild(sp);
        last = m.index + m[0].length;
      }
      if (last < t.length) frag.appendChild(document.createTextNode(t.slice(last)));
      tn.parentNode.replaceChild(oneItem(flexy.get(tn.parentNode), frag), tn);
    });
  }
  // A name as pickers and tables show it (24 Oct): "pH · 156" (a count), "pH · 25 °C" (a condition), "· Scrub resistance"
  // (a leading dot), "Viscosity (cP)" (a unit). Each form is tried.
  // Remembered per text (11 Dec): a pass asks about every cell and text node, ~120k on a full DOE Matrix, and a
  // matrix repeats the same values thousands of times. Cleared when the names change.
  let _isNameMemo = new Map(), _isNameKey = null;
  const isName = (raw) => {
    names();
    if (_isNameKey !== _namesKey || _isNameMemo.size > 50000) { _isNameMemo = new Map(); _isNameKey = _namesKey; }
    const k = String(raw || ''); let v = _isNameMemo.get(k);
    if (v === undefined) { v = isNameNow(k); _isNameMemo.set(k, v); }
    return v;
  };
  const isNameNow = (t) => {
    t = String(t || '').trim(); if (!t || t.length > 120) return false;
    if (EMAIL_RE.test(t)) return true;
    const s = names(), unit = (x) => x.replace(/\s*\([^()]*\)\s*$/, '');
    const a = t.replace(/^[·•–]\s*/, ''), b = a.replace(/\s+[·•]\s.*$/, '');
    return s.has(t) || s.has(unit(t)) || s.has(a) || s.has(unit(a)) || s.has(b) || s.has(unit(b));
  };

  // Terms (6 Dec, Jun: Google rendered DOE as "Department of Energy" in Chinese): the abbreviation alone keeps its
  // letters, the words around it still translate ("DOE Matrix" → DOE + 矩阵). Whole word, capitals only.
  const TERMS = ['DOE'];
  const TERM_RE = new RegExp('(?<![\\p{L}\\p{N}])(' + TERMS.join('|') + ')(?![\\p{L}\\p{N}])', 'gu');
  function keepTermsIn(root) {
    if (!root) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const todo = []; let n;
    while ((n = w.nextNode())) {
      if (!TERMS.some(t => n.nodeValue.includes(t))) continue;
      const p = n.parentElement;
      if (!p || p.closest('[translate="no"], script, style, option, textarea, title, [contenteditable]:not([contenteditable="false"])')) continue;
      TERM_RE.lastIndex = 0; if (TERM_RE.test(n.nodeValue)) todo.push(n);
    }
    // Read every parent's display BEFORE the first write (11 Dec, Jun: the DOE Matrix froze 8-11 s on Apply filter).
    // Read, write, read, write made each getComputedStyle restyle the whole page, ~38 ms each behind a 60k-cell
    // matrix, ~1,000 times in two minutes. Reads first, then writes: one restyle per pass.
    const flexy = new Map();
    todo.forEach(tn => { const p = tn.parentElement; if (p && !flexy.has(p)) flexy.set(p, isFlexy(p)); });
    todo.forEach(tn => {
      const p = tn.parentElement;
      if (p.namespaceURI !== 'http://www.w3.org/1999/xhtml') { mark(p); return; }   // SVG text: mark it, no HTML span
      const t = tn.nodeValue;
      if (p.childNodes.length === 1 && TERMS.includes(t.trim())) { mark(p); return; }   // the whole element is the term
      const frag = document.createDocumentFragment(); let last = 0, m; TERM_RE.lastIndex = 0;
      while ((m = TERM_RE.exec(t))) {
        if (m.index > last) frag.appendChild(document.createTextNode(t.slice(last, m.index)));
        const sp = document.createElement('span'); sp.setAttribute('translate', 'no'); sp.textContent = m[0]; frag.appendChild(sp);
        last = m.index + m[0].length;
      }
      if (last < t.length) frag.appendChild(document.createTextNode(t.slice(last)));
      p.replaceChild(oneItem(flexy.get(p), frag), tn);
    });
  }
  // 7 Dec, Jun: "DOE Matrix" in the sidebar read "DOE  Matrix". A flex or grid parent spaces each child as its own item
  // (the nav item's 10px gap), so the split text goes back in as one plain inline span there.
  function isFlexy(p) {
    if (!p || p.namespaceURI !== 'http://www.w3.org/1999/xhtml') return false;
    let d = ''; try { d = getComputedStyle(p).display || ''; } catch (_) {}
    return /flex|grid/.test(d);
  }
  function oneItem(flex, frag) {
    if (!flex) return frag;
    const w = document.createElement('span'); w.appendChild(frag); return w;
  }

  function mark(el) { if (el && el.nodeType === 1 && el.getAttribute('translate') !== 'no') el.setAttribute('translate', 'no'); }

  function guard(root) {
    if (!root || root.nodeType !== 1) return;
    const q = (sel) => { const out = root.matches && root.matches(sel) ? [root] : []; return out.concat([...root.querySelectorAll(sel)]); };
    q('td[data-col]').forEach(td => { if (IDENT_COLS.has(td.dataset.col)) mark(td); });
    q('a[onclick]').forEach(a => { const oc = a.getAttribute('onclick') || ''; if (/\bnavigate(?:WithReturn)?\('[a-z-]*-detail'/.test(oc)) mark(a); });
    q(CARD_TITLE_SEL).forEach(mark);
    q(UNIT_WIDGET_SEL).forEach(mark);
    q(GROUP_CARD_SEL).forEach(mark);
    q(WS_NAME_SEL).forEach(mark);
    q(TALK_SEL).forEach(mark);
    // By name: leaf elements whose whole text is a record name or an email address.
    q('td, th, span, a, div, label, li, strong, b, em, p, button, text, tspan').forEach(el => {   // text / tspan: SVG plot labels
      if (el.children.length || !isName(el.textContent)) return;   // the cheap test first: closest() runs on hits only
      if (!el.closest('[translate="no"]')) mark(el);
    });
    q('label').forEach(el => { if (!el.closest('[translate="no"]') && el.querySelector('input') && isName(el.textContent)) mark(el); });   // a checkbox + its name
    // A name that is one piece of text beside other things (a sortable header's arrow, a chip's dot): wrap just it.
    { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); const todo = []; let n;
      while ((n = w.nextNode())) { const p = n.parentElement; if (!p || !isName(n.nodeValue) || p.closest('[translate="no"], script, style, option, textarea, title')) continue; todo.push(n); }
      todo.forEach(tn => {
        const p = tn.parentElement;
        if (p.closest('[contenteditable]:not([contenteditable="false"])')) return;   // never restructure what someone is editing
        if (p.namespaceURI !== 'http://www.w3.org/1999/xhtml') { mark(p); return; }   // SVG text: mark it, no HTML span
        const sp = document.createElement('span'); sp.setAttribute('translate', 'no'); p.replaceChild(sp, tn); sp.appendChild(tn);
      }); }
    keepTermsIn(root);
    q('select').forEach(el => { if (!el.closest('[translate="no"]') && [...el.options].some(o => isName(o.text))) mark(el); });
    const tip = root.closest && root.closest(TIP_SEL);
    if (tip) keepNamesIn(tip); else q(TIP_SEL).forEach(keepNamesIn);
    // Label → value pairs: a short label element immediately followed by its value.
    q('.label, div, span, dt, strong').forEach(el => {
      if (el.children.length > 1 || (el.textContent || '').length > 20) return;
      if (!IDENT_LABELS.has(norm(el.textContent))) return;
      const sib = el.nextElementSibling;
      if (sib && !sib.querySelector('table, .card, .ing-card')) mark(sib);
    });
  }

  function start() {
    if (!document.body) return;
    guard(document.body);
    const mo = new MutationObserver(muts => {
      const roots = [];
      for (const m of muts) {
        if (m.type === 'attributes') {
          // Some list tables render bare <td>s and applyColConfig stamps data-col
          // afterwards (columns.js) — the stamp is the moment the cell becomes
          // identifiable, so react to it.
          const td = m.target;
          if (td.nodeType === 1 && td.tagName === 'TD' && IDENT_COLS.has(td.dataset.col)) mark(td);
          continue;
        }
        m.addedNodes.forEach(n => { if (n.nodeType === 1) roots.push(n); else if (n.nodeType === 3 && n.parentElement) roots.push(n.parentElement); });   // text swapped in place (a dropdown label)
      }
      // Once per subtree (11 Dec): skip a node gone again before this ran, and one inside another added node of the
      // same batch (a list, then its rows), which that node's pass already covers.
      const set = new Set(roots.filter(n => n.isConnected));
      set.forEach(n => { for (let p = n.parentElement; p; p = p.parentElement) if (set.has(p)) return; guard(n); });
    });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-col'] });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  // For new code: wrap already-escaped HTML that is an identifier.
  window.ntr = (html) => `<span translate="no">${html}</span>`;
  window._translateGuard = guard;

  // ── Translation map (37z): see what browser translation would touch ──────
  // ?tmap=1 turns it on (remembered on this device), ?tmap=0 off.
  //   green outline  — kept as is (translate="no", itself or an ancestor)
  //   red dashed     — a pill / chip / badge whose text WOULD translate: the
  //                    audit's suspects (fine for status words, a gap for names)
  // Everything else translates, as prose and labels should.
  const MAP_KEY = 'fl_translate_map';
  try {
    const q = new URLSearchParams(location.search).get('tmap');
    if (q === '1') localStorage.setItem(MAP_KEY, '1');
    else if (q === '0') localStorage.removeItem(MAP_KEY);
  } catch (_) {}
  let mapOn = false; try { mapOn = localStorage.getItem(MAP_KEY) === '1'; } catch (_) {}
  function mapScan() {
    document.querySelectorAll('.fl-tg-miss').forEach(e => e.classList.remove('fl-tg-miss'));
    const root = document.getElementById('content') || document.body;
    [...root.querySelectorAll('span,a,button,div,td,li,label,strong,b,em')].forEach(el => {
      if (!el.offsetParent || el.closest('[translate="no"]')) return;
      const txt = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.nodeValue).join('').trim();
      if (!txt || txt.length > 32 || !/[A-Za-z]/.test(txt)) return;
      const cs = getComputedStyle(el);
      const cls = typeof el.className === 'string' ? el.className : '';
      const pillish = /chip|pill|badge|tag|avatar/i.test(cls)
        || ((parseFloat(cs.borderTopLeftRadius) || 0) >= 8 && el.offsetHeight <= 30
            && (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.borderTopStyle !== 'none')
            && el.tagName !== 'BUTTON');
      if (pillish) el.classList.add('fl-tg-miss');
    });
  }
  function mapStart() {
    const st = document.createElement('style');
    st.textContent = '[translate="no"]{outline:1.5px solid rgba(22,163,74,.95)!important;outline-offset:1px;background-color:rgba(22,163,74,.07)!important}'
      + '[translate="no"] [translate="no"]{outline:none!important;background-color:transparent!important}'
      + '.fl-tg-miss{outline:2px dashed #dc2626!important;outline-offset:1px}'
      + '#fl-tg-legend{position:fixed;bottom:12px;left:50%;transform:translateX(-50%);z-index:99999;background:var(--dk-surface, #fff);color:var(--dk-text, #0f172a);border:1px solid var(--dk-line, #cbd5e1);border-radius:10px;padding:7px 12px;font:12px system-ui;box-shadow:0 4px 12px rgba(0,0,0,.15)}';
    document.head.appendChild(st);
    const l = document.createElement('div');
    l.id = 'fl-tg-legend';
    l.innerHTML = '<b>Translation map</b> · <span style="outline:1.5px solid #16a34a;padding:0 4px">kept as is</span> · '
      + '<span style="outline:2px dashed #dc2626;padding:0 4px">pill that would translate</span> · no outline: translates · '
      + '<a href="?tmap=0" style="color:var(--dk-blue-fg, #2563eb)">turn off</a>';
    document.body.appendChild(l);
    // After the guard has marked a render (its observer runs first).
    let t = null;
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(mapScan, 250); })
      .observe(document.body, { childList: true, subtree: true });
    setTimeout(mapScan, 400);
  }
  if (mapOn) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mapStart); else mapStart(); }
})();
