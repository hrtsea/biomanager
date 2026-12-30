var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// js/sketcher.js — 2D structure sketcher, a FREE input method for any
// SMILES field. Hosts the editor in a modal and hands the drawn structure's
// SMILES back to the EXISTING RDKit render pipeline
// (renderStructureFromSmiles → depiction + InChIKey + dedup + cache).
//
// No tier gate: drawing is just a friendlier way to fill the already-free
// `smiles` field. Pro benefits for free — the resulting SMILES syncs via the
// existing cloud.sync path; no new wiring.
//
// ENGINE: OpenChemLib (BSD-3-Clause), SELF-HOSTED at js/vendor/. It replaced
// JSME in v1.16.6. Two reasons the swap was worth it:
//   • JSME loaded from jsDelivr, so drawing silently did not work offline.
//     TTLab has a real offline story; a CDN-only editor undercut it.
//   • OCL ships its browser layer as readable JS rather than one opaque
//     GWT blob, so the UI is ours to change. See docs/OCL_SELFBUILD.md.
//
// The bundle is an ES module and is lazy-loaded on first open — nobody who
// never draws pays for it. Its toolbar icons live in a SEPARATE resources
// JSON that must be registered before the editor is constructed, or the rail
// renders blank.
//
// The bundle is OUR BUILD, not npm's — see vendor-src/openchemlib/build.sh.
// Pan, zoom and the movement grid all need the editor's internals, which
// upstream keeps behind a private class field, so the JS layer carries a small
// TTLab patch exposing flPanBy / flZoomAt / flSetTransparentBackground.
// Mechanism lives in the fork; POLICY (what a wheel tick means, when the grid
// shows) lives here.
// ============================================================

const _OCL_SRC = '/js/vendor/openchemlib-9.25.0-formlab.js?v=65a9766b6e';
const _OCL_RESOURCES = '/js/vendor/openchemlib-resources-9.25.0.json';

let _oclLoadPromise = null;
let _OCL = null;

// Lazy-load OpenChemLib once. Resolves with the module namespace.
function _oclLoad() {
  if (_oclLoadPromise) return _oclLoadPromise;
  _oclLoadPromise = (async () => {
    const mod = await import(_OCL_SRC);
    // Icons for the editor's tool rail. Must precede registerCustomElement().
    await mod.Resources.registerFromUrl(_OCL_RESOURCES);
    mod.registerCustomElement();
    _OCL = mod;
    return mod;
  })().catch((e) => {
    _oclLoadPromise = null;   // let the next open retry
    throw new Error(flMsg('ui.skt.load_error', null, "Could not load the structure sketcher.") + ' ' + (e && e.message || ''));
  });
  return _oclLoadPromise;
}

let _flEditorEl = null;   // current <openchemlib-editor> (one modal at a time)
let _flNavTeardown = null; // removes the pan/zoom listeners on close
let _flToolbarTeardown = null; // removes the replacement toolbar

// ---- toolbar ---------------------------------------------------------------
// OpenChemLib's tool rail is a single Java-painted canvas: 2 columns x 17 rows,
// fixed order, no reflow. We cannot rearrange it, so we replace it — lift the
// icon artwork off that canvas cell by cell, take the rail out of the layout,
// and render our own DOM buttons that drive the editor through flSelectTool.
//
// Indices are GenericEditorToolbar's own constants. Column = index / 17,
// row = index % 17, which is how the Java lays the grid out.
const TOOL = {
  clear: 0, clean: 1, lasso: 2, unknownParity: 3, del: 4, bond: 5, upBond: 6,
  ring3: 7, ring5: 8, ring7: 9, plus: 10, C: 11, N: 12, O: 13, F: 14, Br: 15, H: 16,
  undo: 17, zoom: 18, mapper: 19, esr: 20, text: 21, chain: 22, downBond: 23,
  ring4: 24, ring6: 25, aromatic: 26, minus: 27, Si: 28, P: 29, S: 30, Cl: 31,
  I: 32, custom: 33,
};

// The side rail carries the things that act on the whole drawing rather than on
// what you are drawing with. Listed explicitly rather than by row, because the
// original grid's rows do not group by meaning — Erase sits in the drawing rows
// and Clean up sits with the actions.
const RAIL_TOOLS = [TOOL.clear, TOOL.undo, TOOL.del, TOOL.lasso, 'select'];

// OpenChemLib has exactly ONE selection tool — cToolLassoPointer — and it does
// two jobs: drag on empty canvas lassoes a region, click on an atom picks and
// moves it. TTLab splits that into two buttons by gating which half of the
// gesture is allowed to reach the editor:
//   'lasso' — a press that lands ON the structure is withheld, so it can only lasso
//   'pick'  — a press that lands on EMPTY canvas is withheld, so it can only pick
// Both drive tool index 2; only the gate differs.
let _flToolMode = 'draw';   // 'draw' | 'lasso' | 'pick'

// A pointer arrow, drawn here rather than lifted from the rail — OpenChemLib
// has no pick-only tool, so there is no icon of its own to borrow.
const SELECT_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">' +
      '<path d="M5 3l13 9-5.5.9L15 19l-2.4 1-2.6-6L5 17z" fill="#1e3a8a"/>' +
    '</svg>',
  );

// Is (x, y), in canvas backing pixels, on top of an atom or a bond? Used to
// decide which half of the selection gesture to let through.
function _hitsStructure(ed, x, y) {
  let mol = null;
  try { mol = ed.getMolecule(); } catch (_) { return false; }
  const nAtoms = mol.getAllAtoms();
  if (!nAtoms) return false;

  // Tolerance scales with the drawing, so it stays usable at any zoom.
  let bondLen = 0, nBonds = mol.getAllBonds();
  for (let b = 0; b < nBonds; b++) {
    const a1 = mol.getBondAtom(0, b), a2 = mol.getBondAtom(1, b);
    bondLen += Math.hypot(mol.getAtomX(a1) - mol.getAtomX(a2), mol.getAtomY(a1) - mol.getAtomY(a2));
  }
  bondLen = nBonds ? bondLen / nBonds : 48;
  const atomR = Math.max(8, bondLen * 0.42);
  const bondR = Math.max(5, bondLen * 0.18);

  for (let i = 0; i < nAtoms; i++) {
    if (Math.hypot(mol.getAtomX(i) - x, mol.getAtomY(i) - y) <= atomR) return true;
  }
  // Distance to each bond segment.
  for (let b = 0; b < nBonds; b++) {
    const a1 = mol.getBondAtom(0, b), a2 = mol.getBondAtom(1, b);
    const x1 = mol.getAtomX(a1), y1 = mol.getAtomY(a1);
    const x2 = mol.getAtomX(a2), y2 = mol.getAtomY(a2);
    const dx = x2 - x1, dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    if (!len2) continue;
    let t = ((x - x1) * dx + (y - y1) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    if (Math.hypot(x1 + t * dx - x, y1 + t * dy - y) <= bondR) return true;
  }
  return false;
}

// Is (x, y) within the SELECTION's extent? Deliberately a padded bounding box
// rather than an exact atom/bond hit: once a region has been lassoed it reads
// as one object, and grabbing it anywhere inside — the middle of a ring, the
// gap between two branches — should move it. Requiring a hit on an actual line
// makes a selected ring un-grabbable through its own centre.
function _hitsSelectionBounds(ed, x, y) {
  let mol = null;
  try { mol = ed.getMolecule(); } catch (_) { return false; }
  const n = mol.getAllAtoms();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, any = false;
  for (let i = 0; i < n; i++) {
    if (!mol.isSelectedAtom(i)) continue;
    any = true;
    const ax = mol.getAtomX(i), ay = mol.getAtomY(i);
    if (ax < minX) minX = ax;
    if (ax > maxX) maxX = ax;
    if (ay < minY) minY = ay;
    if (ay > maxY) maxY = ay;
  }
  if (!any) return false;
  // Pad by roughly half a bond so the edge of the selection is grabbable too.
  let bondLen = 0, nBonds = mol.getAllBonds();
  for (let b = 0; b < nBonds; b++) {
    const a1 = mol.getBondAtom(0, b), a2 = mol.getBondAtom(1, b);
    bondLen += Math.hypot(mol.getAtomX(a1) - mol.getAtomX(a2), mol.getAtomY(a1) - mol.getAtomY(a2));
  }
  const pad = (nBonds ? bondLen / nBonds : 48) * 0.5;
  return x >= minX - pad && x <= maxX + pad && y >= minY - pad && y <= maxY + pad;
}

// Shift every selected atom. TTLab performs the move itself rather than
// handing the press to the editor: OpenChemLib hit-tests exactly, so a press
// inside a selected ring — its centre, the gap between branches — reads as
// empty canvas to it, and it starts a fresh lasso and drops the selection.
// Owning the drag is the only way "grab the lassoed object anywhere" can hold.
function _moveSelection(ed, dx, dy) {
  let mol = null;
  try { mol = ed.getMolecule(); } catch (_) { return false; }
  let any = false;
  for (let i = 0; i < mol.getAllAtoms(); i++) {
    if (!mol.isSelectedAtom(i)) continue;
    mol.setAtomX(i, mol.getAtomX(i) + dx);
    mol.setAtomY(i, mol.getAtomY(i) + dy);
    any = true;
  }
  if (any) { try { ed.flRedraw(); } catch (_) {} }
  return any;
}

// Drop the whole selection. Bond selection in OpenChemLib is derived from its
// two atoms — there is no setBondSelection — so clearing the atoms is enough.
function _clearSelection(ed) {
  let mol = null;
  try { mol = ed.getMolecule(); } catch (_) { return false; }
  let any = false;
  for (let i = 0; i < mol.getAllAtoms(); i++) {
    if (mol.isSelectedAtom(i)) { mol.setAtomSelection(i, false); any = true; }
  }
  if (any) { try { ed.flRedraw(); } catch (_) {} }
  return any;
}

// The bar, grouped by what the tools DO rather than by the original grid's rows.
// A run of 26 evenly spaced chips gives the eye nothing to anchor on; these
// seams are where people already expect a break, so a gap at each one makes the
// bar scannable without adding any chrome.
const BAR_GROUPS = [
  [TOOL.bond, TOOL.chain, TOOL.upBond, TOOL.downBond],
  [TOOL.ring3, TOOL.ring4, TOOL.ring5, TOOL.ring6, TOOL.ring7, TOOL.aromatic],
  [TOOL.plus, TOOL.minus],
  [TOOL.C, TOOL.Si, TOOL.N, TOOL.P, TOOL.O, TOOL.S,
   TOOL.F, TOOL.Cl, TOOL.Br, TOOL.I, TOOL.H, TOOL.custom],
  [TOOL.unknownParity, TOOL.esr],
];

// Buttons drawn as TEXT rather than as artwork lifted off the rail. Element
// symbols and charges are letters in the original too — but there they are
// bitmap crops, which land soft and anti-aliased inside a crisp DOM button.
// Real text renders sharp at any size and scales with the fit calculation.
// Compact layout. Below a certain width the choice is between shrinking every
// button until they are hard to hit, or showing fewer of them. Fewer wins: the
// six rings fold into one dropdown (they are variations of a single idea), and
// the rarely-reached tools move behind an overflow. Nothing is removed.
const RING_TOOLS = [TOOL.ring3, TOOL.ring4, TOOL.ring5, TOOL.ring6, TOOL.ring7, TOOL.aromatic];
const RARE_TOOLS = [TOOL.unknownParity, TOOL.esr, TOOL.Si, TOOL.P, TOOL.I];

const TOOL_TEXT = {
  10: '+', 27: '−',
  11: 'C', 28: 'Si', 12: 'N', 29: 'P', 13: 'O', 30: 'S',
  14: 'F', 31: 'Cl', 15: 'Br', 32: 'I', 16: 'H',
  33: '?',
};

// Dead in TTLab's configuration: mode is 'molecule', so MODE_REACTION and
// MODE_DRAWING_OBJECTS are both off and the Java swallows clicks on these two.
// Zoom is retired in favour of the percentage widget.
// Mapper and Text do nothing in molecule mode (the Java swallows their clicks);
// Zoom is retired in favour of the percentage widget; Clean up restructures the
// drawing without being asked, which does not belong next to Undo.
const TOOL_HIDDEN = new Set([TOOL.mapper, TOOL.text, TOOL.zoom, TOOL.clean]);

const TOOL_LABEL = {
  0: flMsg('ui.common.clear', null, "Clear"), 1: flMsg('ui.skt.tool.clean_up', null, "Clean up structure"), 2: flMsg('ui.skt.tool.select', null, "Select"), 3: flMsg('ui.skt.tool.unknown_stereo', null, "Unknown stereo"),
  4: flMsg('ui.skt.tool.erase', null, "Erase"), 5: flMsg('ui.skt.tool.single_bond', null, "Single bond"), 6: flMsg('ui.skt.tool.wedge_up', null, "Wedge bond (up)"), 7: flMsg('ui.skt.tool.ring3', null, "3-ring"), 8: flMsg('ui.skt.tool.ring5', null, "5-ring"),
  9: flMsg('ui.skt.tool.ring7', null, "7-ring"), 10: flMsg('ui.skt.tool.positive_charge', null, "Positive charge"), 11: flMsg('ui.skt.tool.carbon', null, "Carbon"), 12: flMsg('ui.skt.tool.nitrogen', null, "Nitrogen"), 13: flMsg('ui.skt.tool.oxygen', null, "Oxygen"),
  14: flMsg('ui.skt.tool.fluorine', null, "Fluorine"), 15: flMsg('ui.skt.tool.bromine', null, "Bromine"), 16: flMsg('ui.skt.tool.hydrogen', null, "Hydrogen"), 17: flMsg('ui.test.undo', null, "Undo"), 20: flMsg('ui.skt.tool.enhanced_stereo', null, "Enhanced stereo"),
  22: flMsg('ui.skt.tool.chain', null, "Chain"), 23: flMsg('ui.skt.tool.hashed_down', null, "Hashed bond (down)"), 24: flMsg('ui.skt.tool.ring4', null, "4-ring"), 25: flMsg('ui.skt.tool.ring6', null, "6-ring"),
  26: flMsg('ui.skt.tool.aromatic_ring', null, "Aromatic ring"), 27: flMsg('ui.skt.tool.negative_charge', null, "Negative charge"), 28: flMsg('ui.skt.tool.silicon', null, "Silicon"), 29: flMsg('ui.nl.nut.phosphorus', null, "Phosphorus"),
  30: flMsg('ui.skt.tool.sulfur', null, "Sulfur"), 31: flMsg('ui.skt.tool.chlorine', null, "Chlorine"), 32: flMsg('ui.nl.nut.iodine', null, "Iodine"), 33: flMsg('ui.skt.tool.other_atom', null, "Other atom…"),
  2: flMsg('ui.skt.tool.lasso', null, "Lasso — drag around a region"),
  select: flMsg('ui.skt.tool.pick', null, "Select — click a single atom or bond"),
};

// Buttons that DO something once and pop back, rather than staying selected.
const TOOL_MOMENTARY = new Set([TOOL.clear, TOOL.clean, TOOL.undo]);

// Crop one cell out of the rail canvas as a data URL, trimming the 1px seam
// the Java paints between buttons so our own padding does the spacing.
function _cropTool(railCanvas, index, cw, ch) {
  const inset = Math.max(1, Math.round(cw * 0.06));
  const sx = Math.floor(Math.floor(index / 17) * cw) + inset;
  const sy = Math.floor((index % 17) * ch) + inset;
  const sw = Math.max(1, Math.floor(cw) - inset * 2);
  const sh = Math.max(1, Math.floor(ch) - inset * 2);
  const out = document.createElement('canvas');
  out.width = sw; out.height = sh;
  out.getContext('2d').drawImage(railCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return { url: out.toDataURL(), w: sw, h: sh };
}

function _toolButton(icon, key, cssSize) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'fl-tool';
  b.dataset.tool = String(key);
  const label = TOOL_LABEL[key] || '';
  // Deliberately NOT a title attribute: the native tooltip waits about a
  // second, cannot be styled, and would sit alongside ours. dataset carries the
  // text; aria-label keeps it available to assistive tech.
  b.dataset.tip = label;
  b.setAttribute('aria-label', label);
  const text = TOOL_TEXT[key];
  if (text) {
    b.classList.add('fl-tool-txt');
    const span = document.createElement('span');
    span.textContent = text;
    b.appendChild(span);
  } else {
    const img = document.createElement('img');
    img.src = icon.url;
    img.alt = '';
    img.width = cssSize; img.height = cssSize;
    b.appendChild(img);
  }
  return b;
}

// Build the replacement toolbar. Returns a teardown, or null if anything is not
// where we expect — in which case the stock rail is simply left alone.
function _buildToolbar(host, stage, ed) {
  const rail = (typeof ed.flGetToolbarCanvas === 'function') ? ed.flGetToolbarCanvas() : null;
  if (!rail || !rail.width || typeof ed.flSelectTool !== 'function') return null;

  const cw = rail.width / 2, ch = rail.height / 17;
  const cssSize = Math.round(rail.getBoundingClientRect().width / 2) - 4;

  const bar = document.createElement('div');
  bar.className = 'fl-toolbar fl-toolbar-top';
  const railEl = document.createElement('div');
  railEl.className = 'fl-toolbar fl-toolbar-side';

  const buttons = new Map();
  const add = (parent, key) => {
    if (TOOL_HIDDEN.has(key)) return;
    const icon = (key === 'select')
      ? { url: SELECT_ICON }
      : (TOOL_TEXT[key] ? null : _cropTool(rail, key, cw, ch));
    const b = _toolButton(icon, key, cssSize);
    parent.appendChild(b);
    buttons.set(key, b);
  };
  RAIL_TOOLS.forEach((t) => add(railEl, t));

  // ---- popups (ring dropdown, overflow) -----------------------------------
  const popup = document.createElement('div');
  popup.className = 'fl-toolpop';
  popup.hidden = true;
  stage.appendChild(popup);

  const closePopup = () => { popup.hidden = true; popup.innerHTML = ''; };
  const openPopup = (anchorBtn, tools) => {
    popup.innerHTML = '';
    tools.forEach((t) => add(popup, t));
    popup.hidden = false;
    const br = anchorBtn.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    const pr = popup.getBoundingClientRect();
    let left = br.left - sr.left + (br.width - pr.width) / 2;
    left = Math.max(2, Math.min(left, sr.width - pr.width - 2));
    popup.style.left = Math.round(left) + 'px';
    popup.style.top = Math.round(br.bottom - sr.top + 6) + 'px';
  };
  const onDocDown = (e) => {
    if (popup.hidden) return;
    // e.target is not always an Element — a press can land on the document
    // itself — so do not assume closest() exists.
    const t = e.target;
    if (t && t.closest && (t.closest('.fl-toolpop') || t.closest('[data-pop]'))) return;
    closePopup();
  };
  document.addEventListener('pointerdown', onDocDown, true);

  // Which ring the dropdown currently stands for. Starts on benzene, which is
  // what people reach for most.
  let ringChoice = TOOL.ring6;

  const makePopButton = (kind, iconKey, label) => {
    const b = _toolButton(
      TOOL_TEXT[iconKey] ? null : _cropTool(rail, iconKey, cw, ch),
      iconKey,
      cssSize,
    );
    b.dataset.pop = kind;
    b.dataset.tool = '';           // the popup owns selection, not this button
    b.dataset.tip = label;
    b.setAttribute('aria-label', label);
    b.classList.add('fl-tool-pop');
    return b;
  };

  // ---- layout -------------------------------------------------------------
  let layout = null;
  const renderBar = (mode) => {
    if (layout === mode) return;
    layout = mode;
    closePopup();
    bar.innerHTML = '';
    buttons.clear();
    const sep = () => {
      const el = document.createElement('span');
      el.className = 'fl-tool-sep';
      el.setAttribute('aria-hidden', 'true');
      bar.appendChild(el);
    };
    if (mode === 'full') {
      BAR_GROUPS.forEach((group, gi) => { if (gi) sep(); group.forEach((t) => add(bar, t)); });
    } else {
      const rare = new Set(RARE_TOOLS);
      BAR_GROUPS.forEach((group, gi) => {
        const isRings = group === BAR_GROUPS[1];
        const kept = group.filter((t) => !rare.has(t));
        if (!isRings && !kept.length) return;
        if (gi) sep();
        if (isRings) {
          bar.appendChild(makePopButton('ring', ringChoice, flMsg('ui.skt.rings', null, "Rings")));
        } else {
          kept.forEach((t) => add(bar, t));
        }
      });
      sep();
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'fl-tool fl-tool-txt fl-tool-pop';
      more.dataset.pop = 'more';
      more.dataset.tip = 'More tools';
      more.setAttribute('aria-label', (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.sketcher.js.text.6e44304b8a", { defaultValue: "More tools" }) : ('More tools')));
      const sp = document.createElement('span');
      sp.textContent = '⋯';
      more.appendChild(sp);
      bar.appendChild(more);
    }
    paint();
  };

  let current = TOOL.bond;   // GenericEditorArea starts on cToolStdBond
  // Declaration, not a const arrow: renderBar runs before this point in the
  // source and needs to call it.
  function paint() {
    buttons.forEach((b, k) => b.classList.toggle('is-active', k === current));
    // The ring dropdown shows as active whenever any ring tool is.
    const ringBtn = bar.querySelector('[data-pop="ring"]');
    if (ringBtn) ringBtn.classList.toggle('is-active', RING_TOOLS.includes(current));
    const moreBtn = bar.querySelector('[data-pop="more"]');
    if (moreBtn) moreBtn.classList.toggle('is-active', RARE_TOOLS.includes(current));
  }
  const activate = (key) => {
    // 'select' and the lasso are the SAME editor tool; they differ only in
    // which half of the gesture TTLab lets through.
    const index = key === 'select' ? TOOL.lasso : key;
    if (!ed.flSelectTool(index)) return false;
    _flToolMode = key === 'select' ? 'pick' : (key === TOOL.lasso ? 'lasso' : 'draw');
    current = key;
    paint();
    return true;
  };
  const onClick = (e) => {
    // Popup triggers open a menu instead of selecting anything themselves.
    const trigger = e.target.closest('[data-pop]');
    if (trigger && !e.target.closest('.fl-toolpop')) {
      e.preventDefault();
      const kind = trigger.dataset.pop;
      if (!popup.hidden) { closePopup(); return; }
      openPopup(trigger, kind === 'ring' ? RING_TOOLS : RARE_TOOLS);
      return;
    }

    const b = e.target.closest('.fl-tool');
    if (!b || !b.dataset.tool) return;
    e.preventDefault();
    const raw = b.dataset.tool;
    const key = raw === 'select' ? 'select' : Number(raw);

    // Clear and Undo act once and stay out of the active state.
    if (TOOL_MOMENTARY.has(key)) { ed.flSelectTool(key); closePopup(); return; }

    // Picking a ring from the dropdown makes it the one the button stands for,
    // so the next click on the button repeats the choice you just made.
    if (RING_TOOLS.includes(key)) {
      ringChoice = key;
      const ringBtn = bar.querySelector('[data-pop="ring"]');
      if (ringBtn) {
        const fresh = makePopButton('ring', key, flMsg('ui.skt.rings', null, "Rings"));
        ringBtn.replaceWith(fresh);
      }
    }
    closePopup();

    // Clicking the tool that is already active drops back to Select, so Select
    // is the resting state rather than something you have to aim for.
    activate(key === current ? 'select' : key);
  };
  bar.addEventListener('click', onClick);
  railEl.addEventListener('click', onClick);
  popup.addEventListener('click', onClick);

  // Take the stock rail out of the flow. It has to stay in the DOM and keep its
  // size — the Java still paints into it and we still read tool state through
  // it — so it is moved out of sight rather than hidden.
  const prevStyle = rail.getAttribute('style') || '';
  rail.style.position = 'absolute';
  rail.style.left = '-10000px';
  rail.style.top = '0';

  stage.insertBefore(bar, stage.firstChild);
  host.parentNode.insertBefore(railEl, host);
  host.classList.add('fl-has-toolbar');

  // ---- tooltips ----------------------------------------------------------
  // One element, moved and relabelled, rather than one per button.
  const tip = document.createElement('div');
  tip.className = 'fl-tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  stage.appendChild(tip);

  let tipTimer = null;
  const hideTip = () => { clearTimeout(tipTimer); tip.hidden = true; };
  const showTip = (btn) => {
    const text = btn.dataset.tip;
    if (!text) return;
    tip.textContent = text;
    tip.hidden = false;
    // Measure after it is visible, then place it clear of the button.
    const br = btn.getBoundingClientRect();
    const sr = stage.getBoundingClientRect();
    const tr = tip.getBoundingClientRect();
    const inRail = !!btn.closest('.fl-toolbar-side');
    let left, top;
    if (inRail) {
      left = br.right - sr.left + 8;
      top = br.top - sr.top + (br.height - tr.height) / 2;
    } else {
      left = br.left - sr.left + (br.width - tr.width) / 2;
      top = br.bottom - sr.top + 6;
    }
    // Keep it inside the dialog rather than letting it hang off the edge.
    left = Math.max(2, Math.min(left, sr.width - tr.width - 2));
    tip.style.left = Math.round(left) + 'px';
    tip.style.top = Math.round(top) + 'px';
  };
  const onOver = (e) => {
    const btn = e.target.closest('.fl-tool');
    if (!btn) return;
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => showTip(btn), 320);
  };
  const onOut = (e) => {
    if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.fl-tool')) return;
    hideTip();
  };
  [bar, railEl].forEach((el) => {
    el.addEventListener('pointerover', onOver);
    el.addEventListener('pointerout', onOut);
    // A tooltip lingering over the button you just pressed is noise.
    el.addEventListener('pointerdown', hideTip);
  });

  // Size the bar's buttons to the space actually available, so they always land
  // on ONE row. Wrapping to a second line steals canvas height and reads as an
  // overflow the user is meant to do something about.
  const TOOL_GAP = 3, TOOL_MAX = 30, TOOL_MIN = 20, SEP_W = 11;
  // Three tiers, and they mean different things:
  //   full     — the window has room for every tool
  //   compact  — the window has been scaled down and the full set no longer
  //              fits, but this is still the windowed editor: rings fold into
  //              a dropdown and the rarely-reached tools into an overflow
  //   phone    — handled in CSS at TTLab's 768px breakpoint, portrait only,
  //              where the answer is to ask for landscape rather than lay out
  //              a structure editor across 375px
  // Below this button size the chips stop reading as targets, which is the cue
  // to drop from full to compact rather than keep shrinking.
  const COMPACT_BELOW = 26;

  // What size would the FULL bar need at this width? Used to decide the tier
  // without having to render it first.
  const sizeFor = (nBtn, nSep) => {
    const avail = bar.clientWidth;
    if (!avail || !nBtn) return TOOL_MAX;
    const gaps = TOOL_GAP * (nBtn + nSep - 1);
    return Math.floor((avail - gaps - nSep * SEP_W) / nBtn);
  };

  const chooseLayout = () => {
    const fullBtns = BAR_GROUPS.reduce((n, g) => n + g.length, 0);
    renderBar(sizeFor(fullBtns, BAR_GROUPS.length - 1) >= COMPACT_BELOW ? 'full' : 'compact');
  };

  const fitBar = () => {
    chooseLayout();
    const nBtn = bar.querySelectorAll('.fl-tool').length;
    const nSep = bar.querySelectorAll('.fl-tool-sep').length;
    if (!nBtn) return;
    const avail = bar.clientWidth;
    if (!avail) return;
    // Separators take real width, so the buttons get what is left after them.
    const gaps = TOOL_GAP * (nBtn + nSep - 1);
    const size = Math.max(
      TOOL_MIN,
      Math.min(TOOL_MAX, Math.floor((avail - gaps - nSep * SEP_W) / nBtn)),
    );
    bar.style.setProperty('--fl-tool-size', size + 'px');
    // Icons and text both keep a constant proportion of the chip.
    bar.style.setProperty('--fl-tool-icon', Math.round(size * 0.66) + 'px');
    bar.style.setProperty('--fl-tool-font', Math.max(10, Math.round(size * 0.46)) + 'px');
    bar.style.setProperty('--fl-tool-sep', SEP_W + 'px');
  };
  fitBar();
  activate(TOOL.bond);
  let fitObs = null;
  if (typeof ResizeObserver === 'function') {
    fitObs = new ResizeObserver(fitBar);
    fitObs.observe(stage);
  }

  return () => {
    if (fitObs) fitObs.disconnect();
    hideTip();
    tip.remove();
    document.removeEventListener('pointerdown', onDocDown, true);
    closePopup();
    popup.remove();
    _flToolMode = 'draw';
    bar.remove(); railEl.remove();
    host.classList.remove('fl-has-toolbar');
    rail.setAttribute('style', prevStyle);
  };
}

// ---- navigation ------------------------------------------------------------
// Zoom is not a camera: OpenChemLib scales the real atom coordinates. That is
// fine — a molfile's coordinates are arbitrary units and scale uniformly, so
// the depiction is unchanged — but it means zoom is undoable and persists.
const ZOOM_STEP = 1.004;    // per wheel pixel; ~1.6x for a typical 120px notch.
                           // Tune here — it is the only sensitivity knob, and it
                           // scales trackpads and wheels together because both
                           // are measured in deltaY pixels.
// Limits are expressed as a PERCENTAGE, not as a bond length. Bond length is
// undefined on an empty canvas — mean bond length comes out as 0 there, so any
// guard built on it silently stops guarding and a cleared canvas zoomed forever.
// Percent is always defined, and it is what the widget shows, so the number the
// user reads is the number that actually stops.
const ZOOM_PCT_MIN = 10;
const ZOOM_PCT_MAX = 1000;
// The grid is always on. It tracks zoom and pan so the dots stay locked to the
// drawing surface — that is what makes it read as a canvas you are moving over
// rather than a texture painted on the window.
//
// Density is managed by HALVING OR DOUBLING, never by clamping. That matters:
// folding by powers of two means every dot still sits on a true grid point, so
// zooming out just drops every other dot and the structure keeps the same
// position relative to the dots it started on. Clamping would slide the grid
// out of step with the structure, which is exactly what we do not want.
const GRID_BASE = 18;   // px between dots at 1:1
const GRID_MIN = 11;    // fold up below this
const GRID_MAX = 44;    // fold down above this
// Dot size is FIXED. It only shrinks once dots crowd close enough to read as
// noise — zooming in must not inflate them, or the grid stops looking like a
// ruled surface and starts looking like part of the drawing.
const DOT_R = 1;        // nominal radius, px
const DOT_MIN_R = 0.45; // floor once crowded
const DOT_CROWD = 18;   // spacing below which dots start thinning

// The drawing canvas, as opposed to the tool rail. The rail is a direct child
// of the shadow root; the drawing canvas is nested inside a div, so this
// selector distinguishes them without depending on child order.
function _drawCanvas(ed) {
  const root = ed && ed.children[0];
  return root && root.shadowRoot ? root.shadowRoot.querySelector('div canvas') : null;
}

// Cursor -> canvas coordinates. Atom coordinates live in canvas BACKING pixels
// (canvas.width), which is devicePixelRatio times the CSS size, so the ratio
// has to be applied or zoom drifts away from the pointer on HiDPI screens.
function _toCanvasXY(canvas, clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  return {
    x: (clientX - r.left) * (canvas.width / r.width),
    y: (clientY - r.top) * (canvas.height / r.height),
  };
}

// Keep at least a corner of the structure on canvas. Without this a firm pan
// throws the drawing into the void with no way back short of Clean structure.
function _keepOnCanvas(ed) {
  const b = ed.flGetBounds && ed.flGetBounds();
  const size = ed.flGetCanvasSize && ed.flGetCanvasSize();
  if (!b || !size) return;
  const margin = 40;
  let dx = 0, dy = 0;
  if (b.minX > size.width - margin) dx = size.width - margin - b.minX;
  else if (b.maxX < margin) dx = margin - b.maxX;
  if (b.minY > size.height - margin) dy = size.height - margin - b.minY;
  else if (b.maxY < margin) dy = margin - b.maxY;
  if (dx || dy) ed.flPanBy(dx, dy);
}

// Wire wheel-zoom, space-drag-pan, and the movement grid onto one editor.
// Returns a teardown function.
function _bindNav(host, ed) {
  const canvas = _drawCanvas(ed);
  if (!canvas || typeof ed.flZoomAt !== 'function') return () => {};

  // Let the grid behind the canvas show through.
  try {
    ed.flSetTransparentBackground(true);
    ed.children[0].style.background = 'transparent';
    // The rail would otherwise sit on the grid too; give it its own ground.
    // NOT ':scope > canvas' — :scope does not match against a ShadowRoot, so
    // that selector silently returns null and the rail keeps a see-through
    // background. Walk the children instead.
    const rail = [...ed.children[0].shadowRoot.children].find((n) => n.tagName === 'CANVAS');
    if (rail) rail.style.background = '#fff';
  } catch (_) {}
  // Dark mode (build 23j): the forked bundle draws for a dark background — light
  // bonds and labels, atom colours adapted by OpenChemLib's own depictor, a dark
  // selection. It is set before the first paint (fl-dark, _mountEditor); a theme
  // switch while the sketcher is open remounts it with the molecule carried across,
  // since a repaint keeps the colours the drawing was laid out with.
  const applyTheme = () => {
    const dark = typeof flIsDarkTheme === 'function' && flIsDarkTheme();
    if (dark === ed.hasAttribute('fl-dark')) return;
    let mol = null;
    try { mol = ed.getMolecule(); } catch (_) {}
    _mountEditor(host, mol);
  };
  window.addEventListener('fl-themechange', applyTheme);

  // Cursor override.
  //
  // OpenChemLib sets its own cursor inline on the canvas (a crosshair-ish
  // custom bitmap from cursors_24px.js). An inline style cannot be beaten from
  // outside the shadow root by ordinary CSS — but an !important rule in a
  // stylesheet adopted INTO the shadow root does beat it, and the root is open,
  // so we can add one. Keyed off an attribute on the shadow host, which is the
  // editor's inner div.
  let cursorHost = null;
  try {
    cursorHost = ed.children[0];
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      ':host([data-fl-cursor="pick"]) canvas { cursor: pointer !important; }' +
      ':host([data-fl-cursor="grab"]) canvas { cursor: grab !important; }' +
      ':host([data-fl-cursor="grabbing"]) canvas { cursor: grabbing !important; }',
    );
    cursorHost.shadowRoot.adoptedStyleSheets = [
      ...cursorHost.shadowRoot.adoptedStyleSheets,
      sheet,
    ];
  } catch (_) { cursorHost = null; }

  const setCursorMode = (mode) => {
    if (!cursorHost) return;
    if (mode) cursorHost.dataset.flCursor = mode;
    else delete cursorHost.dataset.flCursor;
  };

  // Grid transform, in CSS pixels, mirroring what we do to the molecule.
  // gridSize is the TRUE spacing and tracks zoom exactly; what gets drawn is
  // that spacing folded into a readable band.
  let gridSize = GRID_BASE, gridX = 0, gridY = 0;
  const applyGrid = () => {
    let drawn = gridSize;
    while (drawn < GRID_MIN) drawn *= 2;   // zoomed out: show every 2nd, 4th…
    while (drawn > GRID_MAX) drawn /= 2;   // zoomed in: fill back in
    // Constant size until the dots crowd, then thin out.
    const r = drawn >= DOT_CROWD
      ? DOT_R
      : Math.max(DOT_MIN_R, DOT_R * (drawn / DOT_CROWD));

    // background-position addresses the TILE's corner, but the gradient paints
    // its circle at the tile's CENTRE — so a dot sits half a cell past the
    // position we set. Half a cell is not a constant: it changes whenever the
    // spacing folds, which would shunt the whole grid sideways by D/4 exactly
    // when we halve or double. Subtracting drawn/2 here pins dot CENTRES to
    // gridX + n*drawn, which folding leaves untouched.
    const phase = (v) => {
      const m = (v - drawn / 2) % drawn;
      return (m < 0 ? m + drawn : m);
    };
    host.style.setProperty('--fl-grid', drawn + 'px');
    host.style.setProperty('--fl-dot', r.toFixed(2) + 'px');
    host.style.setProperty('--fl-grid-x', phase(gridX) + 'px');
    host.style.setProperty('--fl-grid-y', phase(gridY) + 'px');
  };
  applyGrid();

  let movingTimer = null;
  const showGrid = () => {
    host.classList.add('fl-sketch-moving');
    clearTimeout(movingTimer);
    movingTimer = setTimeout(() => host.classList.remove('fl-sketch-moving'), 500);
  };

  // Current drawn spacing — the folded one, which is what dots are actually on.
  const drawnSpacing = () => {
    let d = gridSize;
    while (d < GRID_MIN) d *= 2;
    while (d > GRID_MAX) d /= 2;
    return d;
  };

  // Snap a host-space point to the nearest DRAWN dot.
  //
  // Zooming about the raw cursor is not enough. Folding keeps every surviving
  // dot on a true grid point, but it decides WHICH dots survive by counting
  // from the grid origin — so the dot under the cursor is as likely as any
  // other to be the one culled, and it visibly pops out of existence under the
  // pointer. Anchoring on a dot and making that dot the origin fixes it: the
  // origin is on every lattice we can fold to, coarse or fine, so it can never
  // be the one dropped. The cursor is at most half a cell from it.
  const snapToDot = (x, y) => {
    const d = drawnSpacing();
    return {
      x: gridX + Math.round((x - gridX) / d) * d,
      y: gridY + Math.round((y - gridY) / d) * d,
    };
  };

  // Percent readout. 100% is whatever scale the structure opened at, which is
  // the only reference point that means anything here — OpenChemLib lays a
  // molecule out to fit the canvas, so there is no intrinsic 1:1.
  let zoomPct = 100;
  const widget = document.getElementById('fl-zoomwidget');
  const pctEl = widget && widget.querySelector('.fl-zoom-pct');
  const paintPct = () => {
    if (pctEl) pctEl.textContent = Math.round(zoomPct) + '%';
  };
  if (widget) widget.hidden = false;
  paintPct();

  // Zoom about a point that is already a dot. Scaling about the origin leaves
  // the origin exactly where it is — that is the whole point.
  const gridZoom = (ax, ay, factor) => {
    gridSize *= factor;
    gridX = ax;
    gridY = ay;
    applyGrid();
  };
  const gridPan = (cssDX, cssDY) => {
    gridX += cssDX; gridY += cssDY;
    applyGrid();
  };

  // One wheel gesture = one anchor. Re-snapping on every notch would move the
  // anchor by up to half a cell each time (the cell size is changing), and
  // scaling about a slightly different point each notch makes the structure
  // wander under the cursor. Snap once, reuse until the gesture goes quiet.
  let anchorLock = null, anchorTimer = null;
  const gestureAnchor = (hostX, hostY) => {
    if (!anchorLock) anchorLock = snapToDot(hostX, hostY);
    clearTimeout(anchorTimer);
    anchorTimer = setTimeout(() => { anchorLock = null; }, 260);
    return anchorLock;
  };

  // Shared by the wheel and the widget. hostX/hostY pick the anchor; the widget
  // passes the canvas centre because there is no cursor to zoom about.
  const applyZoom = (rawFactor, hostX, hostY) => {
    // Clamp to the limit rather than refusing outright, so the last notch before
    // 10% or 1000% still travels the remaining distance instead of doing nothing.
    const wanted = zoomPct * rawFactor;
    const allowed = Math.max(ZOOM_PCT_MIN, Math.min(ZOOM_PCT_MAX, wanted));
    const factor = allowed / zoomPct;
    if (Math.abs(factor - 1) < 1e-4) return;
    const hr = host.getBoundingClientRect();
    const cr = canvas.getBoundingClientRect();
    const anchor = gestureAnchor(hostX, hostY);
    const ratio = canvas.width / cr.width;
    ed.flZoomAt(
      (anchor.x - (cr.left - hr.left)) * ratio,
      (anchor.y - (cr.top - hr.top)) * ratio,
      factor,
    );
    _keepOnCanvas(ed);
    gridZoom(anchor.x, anchor.y, factor);
    zoomPct = allowed;
    paintPct();
    showGrid();
  };

  const onWheel = (e) => {
    e.preventDefault();
    const hr0 = host.getBoundingClientRect();
    applyZoom(Math.pow(ZOOM_STEP, -e.deltaY), e.clientX - hr0.left, e.clientY - hr0.top);
  };

  // Widget buttons. One notch each, anchored at the canvas centre since there
  // is no cursor position to zoom about. Clicking the percentage resets to the
  // scale the structure opened at.
  const WIDGET_STEP = 1.25;
  const onWidget = (e) => {
    const btn = e.target.closest('[data-zoom]');
    if (!btn) return;
    e.preventDefault();
    const hr = host.getBoundingClientRect();
    const cx = hr.width / 2, cy = hr.height / 2;
    const kind = btn.dataset.zoom;
    if (kind === 'reset') {
      // Land exactly on 100% rather than stepping towards it.
      applyZoom(100 / zoomPct, cx, cy);
      zoomPct = 100;
      paintPct();
      return;
    }
    applyZoom(kind === 'in' ? WIDGET_STEP : 1 / WIDGET_STEP, cx, cy);
  };
  if (widget) widget.addEventListener('click', onWidget);

  // Space held = pan. Space is chosen because it does not collide with the
  // editor's own keyboard shortcuts, which are atom symbols and arrows.
  let spaceDown = false, panning = false, midPan = false, lastX = 0, lastY = 0;
  let lastPointer = null;   // last position seen anywhere over the editor

  const setPanCursor = (on) => { host.classList.toggle('fl-sketch-pan', on); };

  // Do not key off e.code alone. Some input paths (remote desktops, a few
  // automation and IME layers) deliver a keydown with code and key both empty,
  // and then space silently does nothing. Check every spelling.
  const isSpace = (e) =>
    e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar' || e.keyCode === 32;

  const onKeyDown = (e) => {
    if (!isSpace(e) || e.repeat) return;
    // Do not steal the space bar from a text field in one of the editor dialogs.
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    spaceDown = true;
    // Seed from the last position we saw, so the first movement measures a
    // real delta rather than one accumulated while space was up.
    if (lastPointer) { lastX = lastPointer.x; lastY = lastPointer.y; }
    setPanCursor(true);
    // Hand the canvas over. Without this the editor ALSO sees the drag and
    // lassoes while we pan — its listeners sit on the same element, so no
    // amount of stopPropagation on our side can hold them off.
    try { ed.flSetInputSuspended(true); } catch (_) {}
    // Belt and braces: stop the space bar descending to the canvas at all, so
    // it cannot reach the editor even if suspension were somehow not in place.
    e.stopPropagation();
    e.preventDefault();   // stop the page scrolling under the modal
  };
  const onKeyUp = (e) => {
    if (!isSpace(e)) return;
    spaceDown = false; panning = false; setPanCursor(false);
    try { ed.flSetInputSuspended(false); } catch (_) {}
  };
  const onPointerDown = (e) => {
    // Middle-drag pans without touching the keyboard. Worth having on its own
    // merits, and it means panning still works if a keyboard layer eats space.
    const middle = e.button === 1;
    if (!spaceDown && !middle) return;
    if (middle) { try { ed.flSetInputSuspended(true); } catch (_) {} midPan = true; }
    panning = true; lastX = e.clientX; lastY = e.clientY;
    setPanCursor(true);
    // Capture so a fast drag that leaves the canvas keeps panning.
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    e.preventDefault(); e.stopPropagation();
  };
  // Holding space pans on MOVEMENT, with no button held — the canvas follows
  // the pointer directly. Middle-drag still works and goes through the same
  // path, which is why `panning` is checked alongside.
  //
  // lastX/lastY are updated on EVERY move, panning or not. Without that, the
  // first move after space goes down would be measured against wherever the
  // pointer was when the last pan ended, and the canvas would jump.
  // Hover-deselect. Armed only once the pointer has been INSIDE the selection:
  // a lasso ends with the cursor out at the edge of the path it just drew, so
  // clearing the moment the pointer sits outside would wipe the selection the
  // instant it was made. Arming on entry means "you had it, you moved off it".
  let selArmed = false;
  const hoverDeselect = (e) => {
    if (movingSel || spaceDown || panning) { setCursorMode(movingSel ? 'grabbing' : null); return; }
    const p = _toCanvasXY(canvas, e.clientX, e.clientY);
    const onSel = _hitsSelectionBounds(ed, p.x, p.y);
    // Over a selection it can be dragged, so show that. Otherwise the two
    // selection tools get the ordinary hand pointer rather than OpenChemLib's
    // custom bitmap, which reads as a drawing cursor.
    setCursorMode(onSel ? 'grab' : (_flToolMode === 'draw' ? null : 'pick'));
    if (onSel) { selArmed = true; return; }
    if (!selArmed) return;
    selArmed = false;
    _clearSelection(ed);
  };

  const onPointerMove = (e) => {
    if (movingSel) {
      const ratio = canvas.width / canvas.getBoundingClientRect().width;
      _moveSelection(ed, (e.clientX - selLastX) * ratio, (e.clientY - selLastY) * ratio);
      selLastX = e.clientX; selLastY = e.clientY;
      lastX = e.clientX; lastY = e.clientY;   // keep the pan reference honest
      e.preventDefault(); e.stopPropagation();
      return;
    }
    const active = spaceDown || panning;
    if (!active) { lastX = e.clientX; lastY = e.clientY; hoverDeselect(e); return; }
    const dxCss = e.clientX - lastX, dyCss = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    if (!dxCss && !dyCss) return;
    const ratio = canvas.width / canvas.getBoundingClientRect().width;
    ed.flPanBy(dxCss * ratio, dyCss * ratio);
    gridPan(dxCss, dyCss);
    showGrid();
    e.preventDefault(); e.stopPropagation();
  };
  const onPointerUp = (e) => {
    if (!panning) return;
    panning = false;
    if (midPan) {
      midPan = false;
      if (!spaceDown) {
        try { ed.flSetInputSuspended(false); } catch (_) {}
        setPanCursor(false);
      }
    }
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    _keepOnCanvas(ed);
  };

  // The structure moving under a stationary pointer counts as movement too —
  // that is what the grid is an indicator FOR.
  const onEditorChange = () => {
    if (panning || spaceDown) showGrid();
    let empty = false;
    try { empty = ed.getMolecule().getAllAtoms() === 0; } catch (_) {}
    if (empty && zoomPct !== 100) {
      // Back to a fresh canvas: OpenChemLib lays the NEXT structure out to fit,
      // so a leftover percentage would be measured against nothing.
      zoomPct = 100;
      gridSize = GRID_BASE; gridX = 0; gridY = 0;
      anchorLock = null;
      applyGrid();
      paintPct();
    }
  };

  const onAuxDefault = (e) => { if (e.button === 1) e.preventDefault(); };
  canvas.addEventListener('auxclick', onAuxDefault);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  // Repaint when the editor comes back from being hidden.
  //
  // create_editor.js skips its repaint while the container measures zero — a
  // deliberate guard against a Chrome rendering bug — but nothing repaints on
  // the way back, so the canvas returns blank with the molecule still in it.
  // The phone breakpoint hides the whole stage, so rotating a phone to
  // landscape hit exactly this: structure intact, canvas empty.
  let wasZero = false;
  let visObs = null;
  if (typeof ResizeObserver === 'function') {
    visObs = new ResizeObserver(() => {
      const r = host.getBoundingClientRect();
      const zero = r.width < 2 || r.height < 2;
      if (wasZero && !zero) {
        // Next frame: OpenChemLib's own observer resizes the canvas first, and
        // repainting before that would just be overwritten.
        requestAnimationFrame(() => { try { ed.flRedraw(); } catch (_) {} });
      }
      wasZero = zero;
    });
    visObs.observe(host);
  }

  const onHostMove = (e) => { lastPointer = { x: e.clientX, y: e.clientY }; };
  host.addEventListener('pointermove', onHostMove, true);

  // Gate for the split selection tools. This has to run on the HOST in capture
  // phase: the editor listens on the canvas itself, which is the target, so a
  // listener on the canvas — capture or not — is already too late.
  let gestureGated = false, movingSel = false, selLastX = 0, selLastY = 0;
  const onGateDown = (e) => {
    if (spaceDown || e.button === 1) return;      // panning owns this gesture
    if (_flToolMode === 'draw') return;
    const p = _toCanvasXY(canvas, e.clientX, e.clientY);
    const onStructure = _hitsStructure(ed, p.x, p.y);
    const onSelection = _hitsSelectionBounds(ed, p.x, p.y);

    // A press on an EXISTING selection starts a TTLab-owned move. The editor
    // is held off for the whole gesture — see _moveSelection for why it cannot
    // be trusted with this one.
    if (onSelection) {
      try { ed.flSetInputSuspended(true); } catch (_) {}
      gestureGated = true;
      movingSel = true;
      selArmed = true;
      setCursorMode('grabbing');
      selLastX = e.clientX; selLastY = e.clientY;
      e.preventDefault();
      return;
    }

    // Anything else is a press away from the selection, so the selection is
    // finished with. Dropping it here — rather than leaving it to the editor —
    // means it also clears on a plain click, not only when a new lasso is
    // dragged.
    _clearSelection(ed);
    selArmed = false;

    // pick mode: only presses ON the structure count. lasso mode: only presses
    // on empty canvas count. Withhold the other half for this gesture.
    const withhold = _flToolMode === 'pick' ? !onStructure : onStructure;
    if (!withhold) return;
    try { ed.flSetInputSuspended(true); } catch (_) {}
    gestureGated = true;
  };
  const onGateUp = () => {
    if (movingSel) setCursorMode(_flToolMode === 'draw' ? null : 'pick');
    movingSel = false;
    if (!gestureGated) return;
    gestureGated = false;
    if (spaceDown || midPan) return;   // panning still wants input held back
    try { ed.flSetInputSuspended(false); } catch (_) {}
  };
  host.addEventListener('pointerdown', onGateDown, true);
  // On document: a release outside the editor must still lift the gate.
  document.addEventListener('pointerup', onGateUp, true);
  canvas.addEventListener('pointerdown', onPointerDown, true);
  // On the HOST, not the canvas: a hover-pan that stopped at the tool rail edge
  // would feel broken, and the pointer crosses it constantly.
  host.addEventListener('pointermove', onPointerMove, true);
  canvas.addEventListener('pointerup', onPointerUp, true);
  // keydown MUST be capture-phase on document. The editor listens on the canvas
  // itself, which is the event TARGET — target-phase runs before the event ever
  // bubbles up to document, so a bubble-phase listener here suspends input one
  // beat too late and the editor still sees the space bar. Capture runs
  // document -> target, so this lands first.
  document.addEventListener('keydown', onKeyDown, true);
  // keyup stays on bubble on purpose: the editor's own canvas keyup fires first,
  // while input is still suspended, so it is swallowed. Releasing in capture
  // would hand the editor a keyup for a keydown it never saw.
  document.addEventListener('keyup', onKeyUp);
  // The element dispatches 'change' — 'molecule-change' was a guess and never
  // fired, so the reset-on-clear never ran. 'idcode-changed' covers the cases
  // where the structure itself changed identity.
  ed.addEventListener('change', onEditorChange);
  ed.addEventListener('idcode-changed', onEditorChange);

  // A blur while space is held would otherwise leave input suspended forever.
  const onBlur = () => {
    if (!spaceDown) return;
    spaceDown = false; panning = false; setPanCursor(false);
    try { ed.flSetInputSuspended(false); } catch (_) {}
  };
  window.addEventListener('blur', onBlur);

  return () => {
    if (widget) widget.removeEventListener('click', onWidget);
    clearTimeout(anchorTimer);
    window.removeEventListener('blur', onBlur);
    try { ed.flSetInputSuspended(false); } catch (_) {}
    clearTimeout(movingTimer);
    canvas.removeEventListener('auxclick', onAuxDefault);
    canvas.removeEventListener('wheel', onWheel);
    host.removeEventListener('pointermove', onHostMove, true);
    host.removeEventListener('pointerdown', onGateDown, true);
    document.removeEventListener('pointerup', onGateUp, true);
    canvas.removeEventListener('pointerdown', onPointerDown, true);
    host.removeEventListener('pointermove', onPointerMove, true);
    canvas.removeEventListener('pointerup', onPointerUp, true);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('keyup', onKeyUp);
    ed.removeEventListener('change', onEditorChange);
    ed.removeEventListener('idcode-changed', onEditorChange);
    window.removeEventListener('fl-themechange', applyTheme);
    setCursorMode(null);
    host.classList.remove('fl-sketch-moving', 'fl-sketch-pan');
  };
}

// Mount a fresh editor into the host, optionally carrying a molecule across.
function _mountEditor(host, mol) {
  if (_flToolbarTeardown) { _flToolbarTeardown(); _flToolbarTeardown = null; }
  if (_flNavTeardown) { _flNavTeardown(); _flNavTeardown = null; }
  host.innerHTML = '';
  const ed = document.createElement('openchemlib-editor');
  // Dark mode (23j): set before the element draws — the forked bundle fixes the
  // colours when it first lays the drawing out.
  if (typeof flIsDarkTheme === 'function' && flIsDarkTheme()) ed.setAttribute('fl-dark', '');
  host.appendChild(ed);
  _flEditorEl = ed;
  if (mol && mol.getAllAtoms() > 0) { try { ed.setMolecule(mol); } catch (_) {} }
  // Bind after the element upgrades — the shadow root and canvases only exist
  // once connectedCallback has run.
  requestAnimationFrame(() => {
    if (_flEditorEl !== ed) return;   // remounted underneath us
    try { _flNavTeardown = _bindNav(host, ed); } catch (_) {}
    try {
      const stage = host.closest('.fl-sketch-stage');
      if (stage) _flToolbarTeardown = _buildToolbar(host, stage, ed);
    } catch (_) {}
  });
  return ed;
}

// Parse whatever we were seeded with. A molfile carries COORDINATES and a
// SMILES does not, so a stored molfile must win: seeding from SMILES makes the
// editor re-run its own layout and the user's arrangement is lost on every
// reopen — same molecule, different picture.
function _oclParse(OCL, input) {
  const raw = input || '';
  if (!raw.trim()) return null;
  // Detect on a trimmed copy but PARSE THE RAW STRING. A molfile's first line
  // is its title and is routinely blank; trimming it away shifts every line up
  // by one, so the counts record lands where the parser expects the comment and
  // the whole file fails to parse. Cost me a silent empty editor once already.
  const probe = raw.trim();
  const looksLikeMolfile = probe.includes('\n') && /V[23]000|M  END/.test(probe);
  if (looksLikeMolfile) {
    try {
      const m = OCL.Molecule.fromMolfile(raw);
      if (m && m.getAllAtoms() > 0) return m;
    } catch (_) { /* fall through to the SMILES attempt */ }
  }
  try {
    return OCL.Molecule.fromSmiles(probe);
  } catch (_) {
    // A hand-typed SMILES can be invalid; open empty rather than refusing.
    return null;
  }
}

// Open the sketcher in a modal.
//   opts.title    — modal title (default "Draw structure")
//   opts.initial  — SMILES / molfile to pre-load for editing (optional)
//   opts.onAccept — ({ smiles, molfile, render }) => void, called on either
//                   accept button. `render` is true only for "…and Render";
//                   the molfile is handed over either way.
//
// Built as a SELF-CONTAINED overlay (unique id, own buttons) rather than via
// showModal(): the sketcher is almost always launched ON TOP of the ingredient
// form modal, and showModal()/closeModal() share a single id="modal-backdrop"
// + a single _modalCallback, so stacking would remove the wrong backdrop and
// clobber the underlying form's Save. Mirrors the guard-modal pattern.
function flOpenSketcher(opts) {
  opts = opts || {};
  // What the second accept button DOES with the structure, in the caller's own
  // words — "Render" in the ingredient form, "Search" in substructure search.
  const verb = opts.verb || flMsg('ui.ingf.render', null, "Render");
  _flEditorEl = null;
  document.getElementById('fl-sketcher-modal')?.remove();
  const el = document.createElement('div');
  el.className = 'modal-backdrop';
  el.id = 'fl-sketcher-modal';
  const cleanup = () => {
    if (_flToolbarTeardown) { _flToolbarTeardown(); _flToolbarTeardown = null; }
    if (_flNavTeardown) { _flNavTeardown(); _flNavTeardown = null; }
    _flEditorEl = null;
    el.remove();
  };

  // The actions dock directly under the editor, in the slot the hint text used
  // to occupy. One band of chrome below the canvas rather than a floating
  // overlay that covered drawable area.
  el.innerHTML = `
    <div class="modal fl-sketch-modal" onclick="event.stopPropagation()">
      <div class="fl-sketch-head">
        <h3>${esc(opts.title || flMsg('ui.skt.draw_structure', null, "Draw structure"))}</h3>
        <button class="fl-sketch-x" data-act="close" aria-label="${flMsg('ui.common.close', null, "Close")}" title="${flMsg('ui.common.close', null, "Close")}">✕</button>
      </div>
      <div class="fl-sketch-rotate" aria-live="polite">
        <div class="fl-rotate-icon" aria-hidden="true">⟳</div>
        <div class="fl-rotate-title">${flMsg('ui.skt.rotate_title', null, "Turn your phone sideways")}</div>
        <div class="fl-rotate-sub">${flMsg('ui.skt.rotate_sub', null, "Drawing a structure needs the width. Rotate to landscape to continue.")}</div>
      </div>
      <div class="fl-sketch-stage">
        <div class="fl-sketch-row" id="fl-sketch-row">
        <div id="fl-sketch-host" class="fl-sketch-host">
          <div class="fl-sketch-status">${flMsg('ui.skt.loading_sketcher', null, "Loading sketcher…")}</div>
        </div>
        </div>
        <div class="fl-zoomwidget" id="fl-zoomwidget" hidden>
          <button type="button" class="fl-zoom-btn" data-zoom="in" title="${flMsg('ui.skt.zoom_in', null, "Zoom in")}" aria-label="${flMsg('ui.skt.zoom_in', null, "Zoom in")}">+</button>
          <button type="button" class="fl-zoom-pct" data-zoom="reset" title="${flMsg('ui.skt.zoom_reset_title', null, "Reset to 100%")}" aria-label="${flMsg('ui.skt.zoom_reset_aria', null, "Reset zoom to 100 percent")}">100%</button>
          <button type="button" class="fl-zoom-btn" data-zoom="out" title="${flMsg('ui.skt.zoom_out', null, "Zoom out")}" aria-label="${flMsg('ui.skt.zoom_out', null, "Zoom out")}">−</button>
        </div>
      </div>
      <div class="fl-sketch-actions">
        <button class="btn btn-secondary btn-sm" data-act="cancel">${flMsg('ui.test.cancel', null, "Cancel")}</button>
        <button class="btn btn-secondary btn-sm" data-act="use" title="${flMsg('ui.skt.tip_discard', null, "Put the SMILES in the field and keep the drawing, without rendering a preview now.")}">${flMsg('ui.skt.btn_discard', null, "Input SMILES and discard")}</button>
        <button class="btn btn-primary btn-sm" data-act="use-render" title="${flMsg('ui.skt.tip_render', { p0: esc(verb.toLowerCase()) }, "Put the SMILES in the field, keep the drawing, and {{p0}} from it.")}">${flMsg('ui.skt.btn_render', { p0: esc(verb) }, "Input SMILES and {{p0}}")}</button>
      </div>
    </div>`;

  // Close only when both mousedown AND mouseup land on the backdrop itself.
  let _down = null;
  el.addEventListener('mousedown', e => { _down = e.target; });
  el.addEventListener('click', e => { if (e.target === el && _down === el) cleanup(); });
  el.querySelector('[data-act="close"]').onclick = cleanup;
  el.querySelector('[data-act="cancel"]').onclick = cleanup;
  // Both accept buttons take the same structure out of the editor — the SMILES
  // AND the molfile, so the layout survives either way. They differ only in
  // whether the caller renders a preview right away (res.render).
  const accept = (render) => () => {
    if (!_flEditorEl || !_OCL) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.sketcher.message.toast.afa766fa51", { defaultValue: "Sketcher is still loading…" }) : ('Sketcher is still loading…'))); return; }
    let smiles = '', molfile = '';
    try {
      const mol = _flEditorEl.getMolecule();
      if (mol && mol.getAllAtoms() > 0) {
        smiles = (mol.toSmiles() || '').trim();
        molfile = mol.toMolfile() || '';
      }
    } catch (_) {}
    if (!smiles) { flRefuse(flMsg('ui.skt.nothing_drawn', null, "Nothing drawn yet — sketch a structure first, or Cancel.")); return; }
    const acc = opts.onAccept;
    cleanup();
    if (typeof acc === 'function') acc({ smiles: smiles, molfile: molfile, render: !!render });
  };
  el.querySelector('[data-act="use"]').onclick = accept(false);
  el.querySelector('[data-act="use-render"]').onclick = accept(true);
  document.body.appendChild(el);

  // Mount after the modal DOM exists AND the library has loaded.
  requestAnimationFrame(() => {
    _oclLoad().then((OCL) => {
      const host = document.getElementById('fl-sketch-host');
      if (!host) return;   // modal was closed before the lib finished loading
      _mountEditor(host, _oclParse(OCL, opts.initial));
    }).catch((e) => {
      const host = document.getElementById('fl-sketch-host');
      if (host) host.innerHTML = '<div class="fl-sketch-status fl-sketch-error">' + esc(e && e.message || flMsg('ui.skt.could_not_load', null, "Could not load the sketcher.")) + '</div>';
    });
  });
}

// Open the sketcher seeded from a text <input>'s current value; on accept,
// write the SMILES back into that input (firing input so dirty-trackers see it)
// and run an optional after(smiles) hook — e.g. the field's existing Render fn.
function flSketchIntoField(inputId, after, molFieldId, verb) {
  const inp = document.getElementById(inputId);
  const molEl = molFieldId ? document.getElementById(molFieldId) : null;
  // Seed from the stored MOLFILE when there is one — see _oclParse for why.
  // Pass it through UNTRIMMED: a molfile's first line is its title and is
  // normally blank, and trimming it away shifts the whole file up a line so it
  // no longer parses. Trim only to decide whether there is anything stored.
  const stored = molEl ? (molEl.value || '') : '';
  const hasStored = !!stored.trim();
  flOpenSketcher({
    verb: verb,
    initial: hasStored ? stored : (inp ? (inp.value || '').trim() : ''),
    onAccept: function (res) {
      const el = document.getElementById(inputId);
      if (el) {
        el.value = res.smiles;
        // Mark this as a sketcher-authored change so the field's own input
        // handler does not treat it as hand-editing and discard the drawing.
        el.dataset.flSketch = '1';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        delete el.dataset.flSketch;
      }
      const mol = molFieldId ? document.getElementById(molFieldId) : null;
      if (mol) mol.value = res.molfile || '';
      // The drawing is kept either way; `after` is the RENDER step, so it only
      // runs for "Input SMILES and Render".
      if (res.render && typeof after === 'function') { try { after(res.smiles, res.molfile); } catch (_) {} }
    },
  });
}

// Wire a SMILES input so that hand-editing it drops the stored drawing. Without
// this the molfile silently outlives the structure it depicts: type a different
// SMILES, reopen the sketcher, and you are editing the OLD molecule.
function flBindSketchInvalidation(inputId, molFieldId) {
  const inp = document.getElementById(inputId);
  const mol = document.getElementById(molFieldId);
  if (!inp || !mol || inp.dataset.flInvalidationBound) return;
  inp.dataset.flInvalidationBound = '1';
  inp.addEventListener('input', () => {
    if (inp.dataset.flSketch) return;      // written BY the sketcher — keep it
    if (mol.value) mol.value = '';
  });
}
