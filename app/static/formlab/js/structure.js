// ============================================================
// structure.js — ONE resolver for every 2-D structure picture.
// ------------------------------------------------------------
// TTLab draws the same molecule in three places: the cover
// thumb on the card/table, the Preview box on the detail view,
// and the Render preview inside the edit form. Each of those
// used to carry its own copy of the "molfile → OCL, SMILES →
// RDKit, otherwise PubChem" ladder, which is why they could
// disagree — one surface showing a PubChem PNG while another
// showed the RDKit drawing of the same compound.
//
// Everything now goes through structResolve(). A resolution
// carries the SOURCE that produced it, that source is stamped
// onto the ingredient (ing.structureImgSrc), and both surfaces
// render from the same stamped picture. Same input → same
// picture, everywhere, by construction rather than by keeping
// two ladders in step by hand.
//
// The sources, in preference order:
//   ocl     — a stored MOLFILE, drawn by OpenChemLib. A molfile
//             carries the layout the user arranged in the
//             sketcher; re-deriving from SMILES rearranges it.
//   rdkit   — a SMILES (or InChI) rendered locally in WASM.
//   pubchem — the network fallback. Also the only source that
//             can start from a CAS or a name, so it stays
//             reachable even with no SMILES at all.
// ============================================================

const STRUCT_SOURCES = ['ocl', 'rdkit', 'pubchem'];
const STRUCT_LABELS = { ocl: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.structure.ui.object.d813e152e2", { defaultValue: "your drawing" }) : ('your drawing')), rdkit: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.structure.ui.object.773f5d02e5", { defaultValue: "RDKit" }) : ('RDKit')), pubchem: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.structure.ui.object.0b08574726", { defaultValue: "PubChem" }) : ('PubChem')) };
const STRUCT_PNG_URL = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound';

// Which sources could produce a picture for this ingredient, in
// preference order. A ctx is { mol, smiles, cas, name } — `mol`
// is a raw molfile and is NEVER trimmed before parsing (line 1
// is the title and is routinely blank; trimming shifts every
// line up one and the parser returns a molecule with 0 atoms).
function structSourcesFor(ctx) {
  const c = ctx || {};
  const smiles = String(c.smiles || '').trim();
  const out = [];
  if (String(c.mol || '').trim()) out.push('ocl');
  if (smiles) out.push('rdkit');
  if (smiles || String(c.cas || '').trim() || String(c.name || '').trim()) out.push('pubchem');
  return out;
}

// Try `prefer` first, then everything else in the usual order.
// An unavailable preference is ignored rather than failing —
// a caller asking for OCL on an ingredient with no drawing
// should still get a picture.
function structOrder(available, prefer) {
  const avail = available || [];
  if (!prefer || !avail.includes(prefer)) return avail.slice();
  return [prefer].concat(avail.filter(s => s !== prefer));
}

// The source "Fetch structure" advances to when the picture on
// screen already came from `cur` — the next available one,
// wrapping. Clicking repeatedly cycles through every source
// this ingredient can offer instead of re-running the same one.
function structNextSource(available, cur) {
  const avail = available || [];
  if (!avail.length) return null;
  const i = avail.indexOf(cur);
  return i < 0 ? avail[0] : avail[(i + 1) % avail.length];
}

async function _structFromOcl(ctx) {
  if (typeof _oclLoad !== 'function') return null;
  const mol = String((ctx && ctx.mol) || '');   // raw — see structSourcesFor
  if (!mol.trim()) return null;
  try {
    const OCL = await _oclLoad();
    const m = OCL.Molecule.fromMolfile(mol);
    if (m && m.getAllAtoms() > 0) {
      const svg = m.toSVG(300, 300);
      if (svg) return { src: 'ocl', svg };
    }
  } catch (_) { /* fall through to the next source */ }
  return null;
}

async function _structFromRdkit(ctx) {
  const s = String((ctx && ctx.smiles) || '').trim();
  if (!s) return null;
  const isInchi = s.startsWith('InChI=');
  try {
    let svg = null;
    if (isInchi) {
      if (typeof renderInChIToSvg === 'function') svg = await renderInChIToSvg(s, { width: 300, height: 300 });
    } else if (typeof renderSmilesToSvg === 'function') {
      svg = await renderSmilesToSvg(s, { width: 300, height: 300 });
    }
    if (svg) return { src: 'rdkit', svg, smiles: isInchi ? null : s, inchi: isInchi ? s : null };
  } catch (_) { /* fall through */ }
  return null;
}

// Ask PubChem for a structure by each identifier in turn, first hit wins.
async function _structPubchemResolve(candidates) {
  if (typeof _pubchemFetchStructure !== 'function') return null;
  for (const raw of candidates || []) {
    const q = String(raw || '').trim();
    if (!q) continue;
    try {
      const found = await _pubchemFetchStructure(q);
      if (found && found.smiles) return { smiles: found.smiles, cid: found.cid || null };
    } catch (_) { /* try the next identifier */ }
  }
  return null;
}

// PubChem always hands back an image URL, never SVG. When there
// is no SMILES it resolves the CAS / name to one first, and
// reports it back as `smiles` so the caller can persist it —
// that is what lets "Fetch structure" work on an ingredient
// that only has a name typed in.
async function _structFromPubchem(ctx) {
  const c = ctx || {};
  let s = String(c.smiles || '').trim();
  let cid = null;

  if (s.startsWith('InChI=')) {
    // InChI can exceed URL limits and carries characters that
    // break encoding, so PubChem takes it by POST. The blob URL
    // it produces is same-origin, so unlike the cross-origin PNG
    // it can always be read back off a canvas.
    try {
      const r = await fetch(STRUCT_PNG_URL + '/inchi/PNG?record_type=2d&image_size=300x300', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'inchi=' + encodeURIComponent(s)
      });
      if (!r.ok) return null;
      return { src: 'pubchem', url: URL.createObjectURL(await r.blob()), inchi: s };
    } catch (_) { return null; }
  }

  if (!s) {
    // CAS and name are tried in TURN, not as one-or-the-other. PubChem indexes
    // CAS numbers as synonyms, so a CAS usually resolves — but when it doesn't
    // (a polymer or a mixture CAS with no single compound record, or simply a
    // typo) the name behind it often still does, and giving up on the first
    // miss threw that away.
    const found = await _structPubchemResolve([c.cas, c.name]);
    if (!found) return null;
    s = found.smiles;
    cid = found.cid || null;
  }

  return {
    src: 'pubchem',
    url: `${STRUCT_PNG_URL}/smiles/${encodeURIComponent(s)}/PNG?record_type=2d&image_size=300x300`,
    smiles: s,
    cid
  };
}

const STRUCT_RUNNERS = { ocl: _structFromOcl, rdkit: _structFromRdkit, pubchem: _structFromPubchem };

// Resolve a picture for `ctx`, trying opts.prefer first and then
// falling down the ladder. Returns { src, svg } for a local
// render, { src:'pubchem', url, smiles, cid } for a fetched one,
// or null when nothing could draw it.
async function structResolve(ctx, opts) {
  const order = structOrder(structSourcesFor(ctx), opts && opts.prefer);
  for (const src of order) {
    const run = STRUCT_RUNNERS[src];
    if (!run) continue;
    const r = await run(ctx);
    if (r) return r;
  }
  return null;
}
