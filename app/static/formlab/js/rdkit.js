// ============================================================
// RDKit-JS — lazy WASM harness for local chemistry computation
// ------------------------------------------------------------
// Loads ~7MB of self-hosted WASM on first use, caches the initialized
// module across the page lifetime. Used for:
//   - InChIKey computation (canonical identity hash → dedup hint)
//   - Local 2D SVG rendering (replaces PubChem PNG fetch when online)
//
// Network-only on FIRST use. Once the browser has cached the script + WASM,
// subsequent loads work without network too. If the load fails (no
// network, CDN down) the callers fall back to PubChem PNG fetch so the
// app keeps working — RDKit is enrichment, not a hard dependency.
//
// Design notes:
//   - Lazy because the WASM is ~5MB and 90% of TTLab usage doesn't
//     hit any structure rendering at all. Loading on boot would slow
//     cold start for everyone to pay for a feature few use.
//   - Single in-flight promise so concurrent callers (e.g. Render +
//     Compute-InChIKey clicks in quick succession) share one init.
//   - Mol objects are reference-counted in WASM-land; every get_mol()
//     pairs with a .delete() to avoid leaking C++ memory across the
//     wasm/JS bridge.
// ============================================================

// Singleton promise — populated on first getRDKit() call, reused
// thereafter. Cleared back to null if load fails so a later call
// (after the user comes back online) can retry.
let _rdkitPromise = null;

// Self-hosted at an exact version (@rdkit/rdkit 2026.9.2). It was an unversioned unpkg URL, so whatever that package
// published next ran on our origin (security review, 5 Nov 2026). The .wasm sits beside it.
const RDKIT_CDN_URL = '/js/vendor/rdkit/RDKit_minimal.js';

function _loadRDKitScript() {
  return new Promise((resolve, reject) => {
    // initRDKitModule is the global the script exports.
    if (typeof initRDKitModule === 'function') {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = RDKIT_CDN_URL;
    script.async = true;
    script.onload = () => {
      if (typeof initRDKitModule !== 'function') {
        reject(new Error('RDKit-JS loaded but initRDKitModule undefined — CDN response shape changed?'));
        return;
      }
      resolve();
    };
    script.onerror = () => reject(new Error('Could not load RDKit-JS — check network connection'));
    document.head.appendChild(script);
  });
}

// Public — returns a promise resolving to the initialized RDKit module.
// The module is hot for the rest of the page lifetime; subsequent calls
// are instant. On load failure the promise rejects AND the singleton is
// cleared so the next call retries (e.g. after the user reconnects).
async function getRDKit() {
  if (_rdkitPromise) return _rdkitPromise;
  _rdkitPromise = (async () => {
    try {
      await _loadRDKitScript();
      // initRDKitModule returns a promise that resolves to the wasm-
      // backed RDKit module exposing get_mol, get_inchi_key, etc.
      return await initRDKitModule();
    } catch (e) {
      _rdkitPromise = null;
      throw e;
    }
  })();
  return _rdkitPromise;
}

// Compute InChIKey from a SMILES string — null on failure (invalid
// SMILES, RDKit load fail, etc.). Two-step process per the RDKit-JS API:
//   1. mol.get_inchi()          → InChI string (e.g. "InChI=1S/C2H6O/...")
//   2. module.get_inchikey_for_inchi(inchi)  → 27-char canonical key
// The key helper lives on the module, not on Mol; instance-level
// `get_inchi_key` was never exposed in RDKit-JS as of 2026. We always
// pair get_mol with delete() to avoid leaking across the wasm boundary.
async function computeInChIKey(smiles) {
  if (!smiles) return null;
  try {
    const rdkit = await getRDKit();
    const mol = rdkit.get_mol(smiles);
    if (!mol) return null;
    let key = null;
    try {
      const inchi = typeof mol.get_inchi === 'function' ? mol.get_inchi() : null;
      if (inchi && typeof rdkit.get_inchikey_for_inchi === 'function') {
        key = rdkit.get_inchikey_for_inchi(inchi);
      }
    } finally {
      mol.delete();
    }
    return key || null;
  } catch (e) {
    console.warn('[rdkit] computeInChIKey failed:', e?.message || e);
    return null;
  }
}

// Render a SMILES string as 2D SVG markup — null on failure so the
// caller can fall back to PubChem PNG. Drawing options follow RDKit-JS's
// JSON option-bag shape; width/height in pixels, backgroundColour as
// RGBA float tuple (TTLab uses transparent so it tints to the card
// background).
async function renderSmilesToSvg(smiles, opts = {}) {
  if (!smiles) return null;
  try {
    const rdkit = await getRDKit();
    const mol = rdkit.get_mol(smiles);
    if (!mol) return null;
    let svg = null;
    try {
      const drawOpts = JSON.stringify({
        width:  opts.width  || 300,
        height: opts.height || 300,
        backgroundColour: opts.backgroundColour || [1, 1, 1, 0],
      });
      svg = mol.get_svg_with_highlights ? mol.get_svg_with_highlights(drawOpts) : (mol.get_svg ? mol.get_svg(opts.width || 300, opts.height || 300) : null);
    } finally {
      mol.delete();
    }
    return svg || null;
  } catch (e) {
    console.warn('[rdkit] renderSmilesToSvg failed:', e?.message || e);
    return null;
  }
}

// Convert an InChI string to canonical SMILES — null on failure (invalid
// InChI, RDKit load fail, etc.). RDKit-JS exposes `get_mol_from_inchi`
// at the module level (NOT on Mol); it returns a Mol with a `.get_smiles()`
// method, which we then have to .delete() like any other Mol object.
//
// Replaces the previous PubChem POST round-trip for users who paste an
// InChI string into the structure field. Network-free once RDKit is
// loaded. Caller is expected to fall back to PubChem when this returns
// null (transient RDKit issues, very exotic InChI strings).
async function inchiToSmiles(inchi) {
  if (!inchi) return null;
  try {
    const rdkit = await getRDKit();
    if (typeof rdkit.get_mol_from_inchi !== 'function') {
      // Older RDKit-JS builds (pre-2024) didn't expose this. Defensive
      // because we lazy-load from CDN and can't pin a version.
      console.warn('[rdkit] get_mol_from_inchi not exposed by this RDKit-JS build');
      return null;
    }
    const mol = rdkit.get_mol_from_inchi(inchi);
    if (!mol) return null;
    let smiles = null;
    try {
      smiles = typeof mol.get_smiles === 'function' ? mol.get_smiles() : null;
    } finally {
      mol.delete();
    }
    return smiles || null;
  } catch (e) {
    console.warn('[rdkit] inchiToSmiles failed:', e?.message || e);
    return null;
  }
}

// Render an InChI string as 2D SVG markup. Convenience wrapper around
// inchiToSmiles → renderSmilesToSvg so callers don't have to do the
// two-step themselves. Returns null on any failure so the caller can
// fall back to PubChem's inchi/PNG POST endpoint.
async function renderInChIToSvg(inchi, opts = {}) {
  const smiles = await inchiToSmiles(inchi);
  if (!smiles) return null;
  return renderSmilesToSvg(smiles, opts);
}


// Compute a small panel of molecular descriptors from a SMILES string —
// null on failure (invalid SMILES, RDKit load fail). Uses RDKit-JS's
// mol.get_descriptors() (a JSON bag of ~40 descriptors) for the numeric
// properties, and derives the Hill molecular formula by adding explicit
// hydrogens and counting atoms in the molblock (RDKit-JS minimal exposes
// no direct formula method). Everything stays in WASM-land; one get_mol /
// delete pair as usual.
async function computeDescriptors(smiles) {
  if (!smiles) return null;
  try {
    const rdkit = await getRDKit();
    const mol = rdkit.get_mol(smiles);
    if (!mol) return null;
    let out = null;
    try {
      let d = {};
      try { d = JSON.parse(mol.get_descriptors() || '{}'); } catch { d = {}; }
      let formula = null;
      try {
        // add_hs makes implicit H explicit so the molblock atom count is the
        // true formula; skip silently if the build lacks the method.
        if (typeof mol.add_hs_in_place === 'function') mol.add_hs_in_place();
        const mb = typeof mol.get_molblock === 'function' ? mol.get_molblock() : '';
        formula = _molFormulaFromMolblock(mb);
      } catch { /* formula is best-effort */ }
      const round = (x, p) => (typeof x === 'number' && isFinite(x))
        ? Math.round(x * Math.pow(10, p)) / Math.pow(10, p) : null;
      out = {
        mw:           round(d.amw, 2),
        formula:      formula,
        logP:         round(d.CrippenClogP, 2),
        tpsa:         round(d.tpsa, 1),
        hbd:          d.NumHBD,
        hba:          d.NumHBA,
        rotatable:    d.NumRotatableBonds,
        rings:        d.NumRings,
        aromaticRings: d.NumAromaticRings,
        heavyAtoms:   d.NumHeavyAtoms,
        fsp3:         round(d.FractionCSP3, 2),
      };
    } finally {
      mol.delete();
    }
    return out;
  } catch (e) {
    console.warn('[rdkit] computeDescriptors failed:', e?.message || e);
    return null;
  }
}

// Hill-notation molecular formula from a V2000 molblock (explicit Hs assumed
// already added). Carbon first, hydrogen second, then other elements
// alphabetical; if no carbon, all elements alphabetical (strict Hill).
// Skips `*` dummy/attachment atoms (polymer repeat-unit ends).
function _molFormulaFromMolblock(mb) {
  if (!mb) return null;
  const lines = mb.split('\n');
  if (lines.length < 4) return null;
  const nAtoms = parseInt(lines[3].substring(0, 3), 10);
  if (!Number.isFinite(nAtoms) || nAtoms <= 0) return null;
  const tally = {};
  for (let i = 0; i < nAtoms; i++) {
    const line = lines[4 + i];
    if (!line) break;
    // V2000 atom line: element symbol is a left-justified 3-char field at col 31.
    let sym = line.substring(31, 34).trim();
    if (!sym) { const t = line.trim().split(/\s+/); sym = t[3] || ''; }
    if (!sym || sym === '*') continue;
    tally[sym] = (tally[sym] || 0) + 1;
  }
  const keys = Object.keys(tally);
  if (!keys.length) return null;
  const part = (el) => el + (tally[el] > 1 ? tally[el] : '');
  let order;
  if (tally.C) {
    order = ['C'].concat(tally.H ? ['H'] : [])
      .concat(keys.filter(k => k !== 'C' && k !== 'H').sort());
  } else {
    order = keys.slice().sort();
  }
  return order.map(part).join('') || null;
}

// Test whether parentSmiles contains a SMARTS substructure pattern.
// Returns true/false; null on parse failure of either input.
// SMARTS examples:
//   c1ccccc1      — any aromatic 6-ring (benzene, phenols, anilines, …)
//   [OH]          — any hydroxyl group
//   [CX3](=O)[OX2H1] — carboxylic acid
//   [#7]          — any nitrogen atom
async function matchesSmarts(parentSmiles, smarts) {
  if (!parentSmiles || !smarts) return null;
  try {
    const rdkit = await getRDKit();
    const parent = rdkit.get_mol(parentSmiles);
    if (!parent) return null;
    const query = rdkit.get_qmol(smarts);
    if (!query) { parent.delete(); return null; }
    let isMatch = false;
    try {
      // get_substruct_match returns a JSON string; non-empty atoms[]
      // array means at least one atom of the parent matched the query.
      const raw = parent.get_substruct_match(query);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          isMatch = Array.isArray(parsed.atoms) && parsed.atoms.length > 0;
        } catch { isMatch = false; }
      }
    } finally {
      parent.delete();
      query.delete();
    }
    return isMatch;
  } catch (e) {
    console.warn('[rdkit] matchesSmarts failed:', e?.message || e);
    return null;
  }
}
