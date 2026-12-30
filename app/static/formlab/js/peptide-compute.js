// ============================================================
// PEPTIDE COMPUTE — deterministic properties from a sequence string
//
// Given a peptide sequence (e.g. "Pal-KTTKS", "ACDE", "Ac-RGD-NH2"),
// derives:
//   - length   (count of standard 1-letter AA residues)
//   - MW       (average mass in g/mol, including N-term modifications)
//   - pI       (isoelectric point via Henderson-Hasselbalch binary search)
//   - charge   (net charge at physiological pH 7.4)
//
// All deterministic, all in pure JS — no network calls, no ambiguity.
// Modification tokens (Pal-, Ac-, -NH2, -OH) shift MW by known deltas.
// Non-AA tokens that we don't recognize are simply skipped from the MW
// estimate (we still return length, pI, charge for the AA backbone),
// which keeps the result useful for oligo or otherwise-unusual entries.
// ============================================================

// Average residue masses (g/mol) — the mass each AA contributes to a
// peptide chain (i.e. after losing one H2O during peptide bond formation).
const _AA_RESIDUE_MASS = {
  A:  71.0788, R: 156.1875, N: 114.1038, D: 115.0886, C: 103.1388,
  E: 129.1155, Q: 128.1307, G:  57.0519, H: 137.1411, I: 113.1594,
  L: 113.1594, K: 128.1741, M: 131.1926, F: 147.1766, P:  97.1167,
  S:  87.0782, T: 101.1051, W: 186.2132, Y: 163.1760, V:  99.1326,
  // 4-Hydroxyproline (Hyp): proline + one O. Not a coded residue, but a
  // third of collagen's Gly-Pro-Hyp repeat, so collagen peptides need it.
  // Written "Hyp" (e.g. G-P-Hyp) or "O" (GPO), the collagen convention.
  // IUPAC also uses O for pyrrolysine, which formulation peptides don't
  // contain, so the collagen reading wins here.
  O: 113.1161,
};
// Multi-letter residue tokens, matched case-insensitively between dashes
// and folded to their one-letter key above.
const _AA_TOKEN_ALIASES = { hyp: 'O' };
const _WATER_MASS = 18.01528;  // added once for the free termini (H + OH)

// N-terminal modification deltas (g/mol) — added to the unmodified
// peptide MW. The key is the prefix token as it appears in the input.
const _NTERM_MOD_MASS = {
  'Pal': 238.4136,   // Palmitoyl (C16H31O), as in Matrixyl: Pal-KTTKS
  'Ac':   42.0367,   // Acetyl (C2H3O)
  'Boc': 100.1158,   // tert-Butyloxycarbonyl
  'Fmoc': 222.2422,  // 9-Fluorenylmethyloxycarbonyl
  'Myr': 210.3598,   // Myristoyl
  'Bz':  104.1061,   // Benzoyl
};

// C-terminal modification deltas (g/mol) — replace the C-term OH with
// the substitution, so the delta is (substituent mass - OH mass).
const _CTERM_MOD_MASS = {
  'NH2':  -0.9847,   // Amidation (NH2 replaces OH)
  'OMe':  14.0269,   // Methyl ester (OMe replaces OH)
};

// pKa values (most-commonly cited Lehninger/EMBOSS-IPC set). Used for
// pI binary search via Henderson-Hasselbalch.
const _PKA = {
  Nterm: 9.0,  Cterm: 2.0,
  D: 3.65,  E: 4.25,  C: 8.33,  Y: 10.07,
  H: 6.00,  K: 10.53, R: 12.48,
};

// Parse a sequence string into tokens. Splits on '-' which is the
// canonical convention for separating mod prefixes from the AA core
// (and the AA core from suffix mods). Empty tokens are dropped.
// QA sweep (48y): an en / em dash or minus sign (Word, Excel) reads as '-';
// spaces inside a token are dropped ("KTT KS", a pasted block of 10); an IDT
// /…/ mod stays one token (/56-FAM/); the free ends written out, H-…-OH or
// H-…-NH2, are the amine and the acid, not His and Hyp + His.
const _SEQ_DASHES = /[\u2010-\u2015\u2212]/g;
function _seqSplit(raw) {
  if (!raw || typeof raw !== 'string') return [];
  return (raw.replace(_SEQ_DASHES, '-').match(/\/[^\/]*\/|[^\/-]+/g) || []).map(s => s.replace(/\s+/g, '')).filter(Boolean);
}
function _seqFreeEnds(tokens) {
  const n = tokens.length, last = tokens[n - 1];
  return { n: n >= 3 && tokens[0] === 'H' && /^(OH|NH2|OMe)$/.test(last), c: n >= 2 && last === 'OH' };
}
// Peptide or oligo, for a sequence typed with the type still on "None": nucleotide letters only read as an oligo.
// The IDT /…/ mods (/5Phos/, /56-FAM/) and 2'-O-methyl m and LNA + marks are oligo chemistry, not letters to read.
function flSeqGuessType(raw) {
  const letters = String(raw || '').replace(/\/[^\/]*\//g, '').replace(/[m+](?=[ACGTU])/g, '').replace(/[^A-Za-z]/g, '');
  return letters && /^[ACGTUacgtu]+$/.test(letters) ? 'oligo' : 'peptide';
}
function _tokenizeSequence(raw) {
  const t = _seqSplit(raw), e = _seqFreeEnds(t);
  return t.slice(e.n ? 1 : 0, e.c ? -1 : undefined);
}

// Extract the AA residue string (1-letter codes only, all uppercase)
// from a tokenized sequence. Lowercase letters are treated as RNA
// modifications and skipped. Tokens that are not pure-uppercase letters
// are also skipped (they're modification tokens like "Pal" or "/5Phos/").
function _extractResidues(tokens) {
  const aas = [];
  for (const tok of tokens) {
    const alias = _AA_TOKEN_ALIASES[tok.toLowerCase()];
    if (alias) { aas.push(alias); continue; }
    if (/^[A-Z]+$/.test(tok)) {
      for (const letter of tok) {
        if (_AA_RESIDUE_MASS[letter]) aas.push(letter);
      }
    }
  }
  return aas;
}

// Identify the N-terminal modification (if any). The first token is the
// N-term mod when it's not a pure-AA token. Returns the matched mod key
// or null. Modification names are matched case-insensitively against
// the known table; unknown prefixes return null (we count them in the
// raw token list but don't apply a mass delta).
function _nTermMod(tokens) {
  if (!tokens.length) return null;
  const first = tokens[0];
  if (/^[A-Z]+$/.test(first)) return null;  // pure AA, not a mod
  // Match case-insensitively against the known mod table
  for (const key of Object.keys(_NTERM_MOD_MASS)) {
    if (first.toLowerCase() === key.toLowerCase()) return key;
  }
  return null;
}

function _cTermMod(tokens) {
  if (tokens.length < 2) return null;
  const last = tokens[tokens.length - 1];
  if (/^[A-Z]+$/.test(last)) return null;
  for (const key of Object.keys(_CTERM_MOD_MASS)) {
    if (last.toLowerCase() === key.toLowerCase()) return key;
  }
  return null;
}

// Compute the average molecular weight (g/mol) of the peptide. Returns
// null if no AAs were found (sequence is all modifications or empty).
function computePeptideMW(rawSequence) {
  const tokens = _tokenizeSequence(rawSequence);
  const aas = _extractResidues(tokens);
  if (!aas.length) return null;
  let mw = _WATER_MASS + aas.reduce((sum, aa) => sum + _AA_RESIDUE_MASS[aa], 0);
  const nMod = _nTermMod(tokens);
  if (nMod) mw += _NTERM_MOD_MASS[nMod];
  const cMod = _cTermMod(tokens);
  if (cMod) mw += _CTERM_MOD_MASS[cMod];
  return mw;
}

// Net charge at a given pH using Henderson-Hasselbalch. Each ionizable
// group contributes a fractional charge:
//   - Acidic groups (Cterm, D, E, C, Y) contribute -1 / (1 + 10^(pKa - pH))
//   - Basic groups (Nterm, K, R, H) contribute  +1 / (1 + 10^(pH - pKa))
// Terminus blocking matters here: an Ac-/Pal-/Boc-/Fmoc-/Myr-/Bz- N-term
// covers the free amine so it no longer contributes +1; a -NH2 / -OMe
// C-term replaces the free carboxyl so it no longer contributes -1.
// For Pal-KTTKS this drops the predicted charge from ~2.0 (wrong) to
// ~1.0 (matches the literature).
function computePeptideCharge(rawSequence, pH = 7.4) {
  const tokens = _tokenizeSequence(rawSequence);
  const aas = _extractResidues(tokens);
  if (!aas.length) return null;
  const nTermBlocked = _nTermMod(tokens) !== null;
  const cTermBlocked = _cTermMod(tokens) !== null;
  let q = 0;
  if (!nTermBlocked) q += 1 / (1 + Math.pow(10, pH - _PKA.Nterm));
  if (!cTermBlocked) q -= 1 / (1 + Math.pow(10, _PKA.Cterm - pH));
  for (const aa of aas) {
    switch (aa) {
      case 'D': case 'E': case 'C': case 'Y':
        q -= 1 / (1 + Math.pow(10, _PKA[aa] - pH)); break;
      case 'H': case 'K': case 'R':
        q += 1 / (1 + Math.pow(10, pH - _PKA[aa])); break;
    }
  }
  return q;
}

// Isoelectric point via binary search between pH 0 and 14. Stops when
// the bracket is < 0.01 pH wide — well below the resolution of our
// pKa table. Returns null if the sequence has no AAs, OR if there are
// no ionizable groups at all (e.g. Ac-LVF-NH2: both termini blocked,
// no D/E/C/Y/H/K/R sidechain) — in that case pI is undefined.
function computePeptidePI(rawSequence) {
  const tokens = _tokenizeSequence(rawSequence);
  const aas = _extractResidues(tokens);
  if (!aas.length) return null;
  const nTermBlocked = _nTermMod(tokens) !== null;
  const cTermBlocked = _cTermMod(tokens) !== null;
  const hasIonizableSidechain = aas.some(a => /[DECYHKR]/.test(a));
  if (nTermBlocked && cTermBlocked && !hasIonizableSidechain) return null;
  // pI is the pH at which net charge crosses zero. If the charge never
  // crosses zero within the 0–14 search window — e.g. a malformed mod
  // sequence ("Ac-AG-NH2-Pal" leaves the C-term free but blocks the
  // N-term, so net charge stays negative across the entire range; or
  // "Pal-KTTKS-NH2" blocks both termini with two K sidechains that keep
  // net charge positive even at pH 14 — the binary search would just
  // converge on a boundary value (~0 or ~14) and silently lie. Better
  // to declare pI undefined.
  const qLow  = computePeptideCharge(rawSequence, 0);
  const qHigh = computePeptideCharge(rawSequence, 14);
  if (qLow > 0 === qHigh > 0) return null;
  let lo = 0, hi = 14;
  for (let i = 0; i < 60 && (hi - lo) > 0.01; i++) {
    const mid = (lo + hi) / 2;
    const q = computePeptideCharge(rawSequence, mid);
    if (q > 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// One-shot helper: returns all four properties as a single object, or
// null if the sequence has no AA content. Used by the form's hint line.
function computePeptideProps(rawSequence) {
  const aas = _extractResidues(_tokenizeSequence(rawSequence));
  if (!aas.length) return null;
  return {
    length: aas.length,
    mw:     computePeptideMW(rawSequence),
    pi:     computePeptidePI(rawSequence),
    charge: computePeptideCharge(rawSequence, 7.4),
  };
}

// ============================================================
// OLIGONUCLEOTIDE COMPUTE — average MW from a DNA / RNA sequence
// ------------------------------------------------------------
// Per-residue average masses for a 5'-OH, 3'-OH oligo using the standard
// (IDT) coefficients; total MW = Σ(residue masses) + (-61.96) terminal
// adjustment. Accurate for UNMODIFIED DNA/RNA, plus two well-defined,
// chemistry-independent deltas: phosphorothioate linkages (O→S, +16.07
// each) and a terminal phosphate (+79.98). For 2'-modified residues
// (2'-OMe `m`, LNA `+`), fluorophores, or any other /.../ tag we DON'T
// model the mass — emitting a guess would corrupt downstream formulation
// math — so we return mw:null with a reason and let the user enter it.
// ============================================================
const _DNA_BASE_MASS = { A: 313.21, C: 289.18, G: 329.21, T: 304.20 };
const _RNA_BASE_MASS = { A: 329.21, C: 305.18, G: 345.21, U: 306.17 };
const _OLIGO_TERMINAL_ADJ   = -61.96;  // 5'-OH / 3'-OH oligo terminal correction
const _PHOSPHOROTHIOATE_DELTA = 16.07; // per * linkage (non-bridging O→S)
const _TERMINAL_PHOSPHATE_DELTA = 79.98; // 5' or 3' phosphate (adds HPO3)

// Returns { length, mw, type, reason }. mw is null when the sequence
// contains chemistry we don't mass; `reason` is a short machine tag and
// `length` is still the base count (useful even when MW is unknown).
function computeOligoMW(rawSequence) {
  if (!rawSequence || typeof rawSequence !== 'string') return { length: 0, mw: null, reason: 'empty' };
  // 5'-…-3' marks the strand's direction, not chemistry (QA sweep, 48y); any dash Word wrote is a dash.
  let s = rawSequence.replace(_SEQ_DASHES, '-').trim().replace(/^5\s*['′’]\s*-?/, '').replace(/-?\s*3\s*['′’]$/, '');
  let extra = 0;
  let unmassable = null;
  // /.../ end-mod tags — a terminal phosphate we can mass; anything else we can't.
  s = s.replace(/\/([^/]*)\//g, (m, inner) => {
    const t = inner.trim().toLowerCase();
    if (/^[35]?'?\s*phos(phate)?$/.test(t)) extra += _TERMINAL_PHOSPHATE_DELTA;
    else unmassable = unmassable || inner.trim();
    return '';
  });
  // Phosphorothioate linkages (count the * the user typed between bases).
  extra += (s.match(/\*/g) || []).length * _PHOSPHOROTHIOATE_DELTA;
  s = s.replace(/[*\-\s]/g, '');
  // 2'-O-methyl (m), LNA (+), or any other lowercase/symbol → not massable.
  if (/[a-z]/.test(s)) unmassable = unmassable || "2'-modified residues";
  if (s.includes('+')) unmassable = unmassable || 'LNA';
  const up = s.toUpperCase();
  const bases = up.replace(/[^ACGTU]/g, '');
  const stray = up.replace(/[ACGTU]/g, '');
  if (stray && !unmassable) unmassable = stray;
  const length = bases.length;
  if (!length) return { length: 0, mw: null, reason: 'no bases' };
  if (unmassable) return { length, mw: null, reason: 'mod', detail: unmassable };
  const hasT = bases.includes('T'), hasU = bases.includes('U');
  if (hasT && hasU) return { length, mw: null, reason: 'mixedTU' };
  if (!hasT && !hasU) return { length, mw: null, reason: 'ambiguous' }; // all A/C/G — can't tell DNA vs RNA
  const table = hasU ? _RNA_BASE_MASS : _DNA_BASE_MASS;
  let mw = _OLIGO_TERMINAL_ADJ + extra;
  for (const b of bases) mw += table[b];
  return { length, mw, type: hasU ? 'RNA' : 'DNA' };
}

// ============================================================
// Sequence → SMILES. The same residue knowledge that gives MW / pI can
// write the molecule, so a peptide's structure draws with no lookup and
// no network (RDKit renders it locally): H-[NH-CHR-CO]n-OH, L-amino acids,
// proline / 4-hydroxyproline as ring residues, and the same terminal
// modifications the mass table knows. Unknown tokens are skipped exactly
// as they are for MW, so the drawing never invents chemistry. Returns null
// when the sequence has no residues. (2026-09-14)
// ============================================================
const _AA_SIDECHAIN_SMILES = {
  A: 'C', R: 'CCCNC(=N)N', N: 'CC(N)=O', D: 'CC(=O)O', C: 'CS', E: 'CCC(=O)O', Q: 'CCC(N)=O',
  H: 'Cc1c[nH]cn1', I: '[C@@H](C)CC', L: 'CC(C)C', K: 'CCCCN', M: 'CCSC', F: 'Cc1ccccc1',
  S: 'CO', T: '[C@H](O)C', W: 'Cc1c[nH]c2ccccc12', Y: 'Cc1ccc(O)cc1', V: 'C(C)C',
};
// Residue fragments that need their own backbone (glycine has no stereo;
// proline and 4-hydroxyproline close a ring onto the backbone N).
const _AA_FRAGMENT_SMILES = {
  G: 'NCC(=O)',
  P: 'N1CCC[C@H]1C(=O)',
  O: 'N1C[C@H](O)C[C@H]1C(=O)',   // 4-Hyp: OH on C4 (collagen's Gly-Pro-Hyp)
};
const _NTERM_MOD_SMILES = {
  Ac: 'CC(=O)', Pal: 'CCCCCCCCCCCCCCCC(=O)', Myr: 'CCCCCCCCCCCCCC(=O)', Bz: 'c1ccccc1C(=O)',
  Boc: 'CC(C)(C)OC(=O)', Fmoc: 'O=C(OCC1c2ccccc2-c2ccccc12)',
};
const _CTERM_MOD_SMILES = { NH2: 'N', OMe: 'OC' };
function peptideToSmiles(rawSequence) {
  const tokens = _tokenizeSequence(rawSequence);
  const aas = _extractResidues(tokens);
  if (!aas.length) return null;
  const body = aas.map(aa => _AA_FRAGMENT_SMILES[aa] || `N[C@@H](${_AA_SIDECHAIN_SMILES[aa]})C(=O)`).join('');
  const nMod = _nTermMod(tokens), cMod = _cTermMod(tokens);
  return (nMod ? _NTERM_MOD_SMILES[nMod] : '') + body + (cMod ? _CTERM_MOD_SMILES[cMod] : 'O');
}
