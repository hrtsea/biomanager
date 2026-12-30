var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// SAFETY — GHS pictograms, hazard/precautionary statements, and
// SDS file attachments per ingredient.
//
// Schema additions to db.ingredients[i]:
//   ing.safety = {
//     pictograms:               ['flame', 'exclamation', 'health-hazard', …],
//     hazardStatements:         ['H225', 'H319', …],     // canonical codes only
//     hazardDescriptions:       { 'H225': 'Highly flammable…', … },
//     precautionaryStatements:  ['P210', 'P305', …],
//     precautionaryDescriptions:{ 'P210': 'Keep away…', … },
//     source: 'pubchem' | 'manual',
//     updatedAt: ISO8601,
//   }
//   SDS files now live in the unified ing.documents[] store with
//   docType 'SDS' (see js/documents.js) — moved there by _migrateDocuments
//   in db.js. The GHS structured data above (ing.safety) is unchanged.
// ============================================================

const SDS_MAX_FILES    = 5;     // 2026-06-02: bumped 3<span class="fl-ar fl-ar-e"></span>5 by user request
const SDS_MAX_BYTES    = 200 * 1_048_576;      // 200 MB (13 Dec) (2026-06-06: blobs moved off localStorage <span class="fl-ar fl-ar-e"></span> js/doc-blobs.js)
const SDS_ACCEPT_TYPES = ['application/pdf'];

// Maps PubChem's GHS pictogram codes (GHS01–GHS09) to our short keys.
const GHS_CODE_TO_KEY = {
  GHS01: 'explosive',
  GHS02: 'flame',
  GHS03: 'oxidizing',
  GHS04: 'gas-cylinder',
  GHS05: 'corrosion',
  GHS06: 'skull',          // acute toxicity (severe)
  GHS07: 'exclamation',
  GHS08: 'health-hazard',
  GHS09: 'environment',
};
// Reverse + human-readable labels
const GHS_PICTOGRAMS = {
  'explosive':     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.safety.ui.object.11bc3d6eb2", { defaultValue: "Explosive" }) : ('Explosive')),         h: 'GHS01' },
  'flame':         { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.safety.ui.object.898a1664e3", { defaultValue: "Flammable" }) : ('Flammable')),         h: 'GHS02' },
  'oxidizing':     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.safety.ui.object.140fbbf254", { defaultValue: "Oxidizer" }) : ('Oxidizer')),          h: 'GHS03' },
  'gas-cylinder':  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.safety.ui.object.bc78056e06", { defaultValue: "Compressed Gas" }) : ('Compressed Gas')),    h: 'GHS04' },
  'corrosion':     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.safety.ui.object.fc8c82b3fc", { defaultValue: "Corrosive" }) : ('Corrosive')),         h: 'GHS05' },
  'skull':         { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.safety.ui.object.48d11ba936", { defaultValue: "Acute Toxicity" }) : ('Acute Toxicity')),    h: 'GHS06' },
  'exclamation':   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.safety.ui.object.d300360ae4", { defaultValue: "Irritant / Harmful" }) : ('Irritant / Harmful')),h: 'GHS07' },
  'health-hazard': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.safety.ui.object.ccdd74542a", { defaultValue: "Health Hazard" }) : ('Health Hazard')),     h: 'GHS08' },
  'environment':   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.safety.ui.object.96d08fa945", { defaultValue: "Environmental" }) : ('Environmental')),     h: 'GHS09' },
};

// Inline SVG for each pictogram — red diamond outline with a black symbol.
// Real GHS uses specific symbols; these are simple stylized versions that
// communicate the hazard at a glance without copyrighted artwork.
function ghsPictogramSvg(key, size = 48) {
  const symbols = {
    flame:         '<path d="M50 24 C 38 38, 36 50, 44 62 C 36 64, 30 56, 32 48 C 20 56, 24 74, 38 78 C 50 82, 64 78, 68 68 C 72 56, 64 48, 56 44 C 60 36, 58 28, 50 24 Z" fill="#1e293b"/>',
    explosive:     '<path d="M50 22 L58 42 L78 38 L66 52 L82 60 L60 60 L62 80 L50 66 L38 80 L40 60 L18 60 L34 52 L22 38 L42 42 Z" fill="#1e293b"/>',
    oxidizing:     '<circle cx="50" cy="52" r="14" fill="none" stroke="#1e293b" stroke-width="3"/><path d="M50 24 C 42 32, 42 40, 50 44 C 58 40, 58 32, 50 24 Z M68 36 C 62 42, 60 50, 66 56 M32 36 C 38 42, 40 50, 34 56" fill="#1e293b"/>',
    'gas-cylinder':'<rect x="40" y="22" width="20" height="60" rx="3" fill="#1e293b"/><rect x="42" y="24" width="16" height="6" fill="#fff"/><rect x="44" y="28" width="12" height="3" fill="#1e293b"/>',
    corrosion:     '<path d="M28 36 L40 30 L40 50 L34 64 L20 64 Z" fill="#1e293b"/><path d="M60 30 L78 36 L80 60 L66 60 L60 50 Z" fill="#1e293b"/><path d="M36 70 L60 70 L64 78 L32 78 Z" fill="#1e293b"/><line x1="40" y1="50" x2="34" y2="66" stroke="#fff" stroke-width="2"/><line x1="60" y1="50" x2="66" y2="62" stroke="#fff" stroke-width="2"/>',
    skull:         '<ellipse cx="50" cy="44" rx="20" ry="22" fill="#1e293b"/><circle cx="42" cy="42" r="4" fill="#fff"/><circle cx="58" cy="42" r="4" fill="#fff"/><path d="M44 56 L46 62 L48 56 L50 62 L52 56 L54 62 L56 56" stroke="#fff" stroke-width="2" fill="none"/><line x1="30" y1="72" x2="70" y2="80" stroke="#1e293b" stroke-width="4"/><line x1="30" y1="80" x2="70" y2="72" stroke="#1e293b" stroke-width="4"/>',
    exclamation:   '<path d="M50 24 L60 70 L40 70 Z" fill="#1e293b"/><circle cx="50" cy="78" r="5" fill="#1e293b"/>',
    'health-hazard':'<circle cx="50" cy="40" r="10" fill="#1e293b"/><path d="M50 50 Q 35 56, 38 78 L 62 78 Q 65 56, 50 50 Z" fill="#1e293b"/><path d="M44 60 L56 60 M44 66 L56 66 M44 72 L56 72" stroke="#fff" stroke-width="1.5"/>',
    environment:   '<path d="M22 64 L40 50 L38 70 L52 56 L48 76 L62 60 L58 78 L74 64" stroke="#1e293b" stroke-width="3" fill="none" stroke-linecap="round"/><path d="M18 78 L82 78" stroke="#1e293b" stroke-width="3"/>',
  };
  const sym = symbols[key] || '<text x="50" y="58" text-anchor="middle" font-size="32" font-weight="700" fill="#1e293b">?</text>';
  // Red diamond rotated 45° around a white centre. The viewBox is
  // extended to -10..110 so the rotated 80x80 square (which extends
  // ~56.5px in each direction from centre — half-diagonal of an
  // 80x80) doesn't clip its corners against a tight 0..100 box.
  // Without this padding the diamond tips get visibly chopped at
  // small render sizes (the original symptom #1 the user reported).
  return `<svg viewBox="-10 -10 120 120" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
    <g transform="rotate(45 50 50)">
      <rect x="10" y="10" width="80" height="80" fill="#fff" stroke="#dc2626" stroke-width="6" stroke-linejoin="round"/>
    </g>
    ${sym}
  </svg>`;
}

// ============================================================
// GHS H/P CODE → HUMAN-READABLE FALLBACK DICTIONARY
// ------------------------------------------------------------
// PubChem-fetched data already populates s.hazardDescriptions /
// s.precautionaryDescriptions. This dictionary is the fallback for:
//   1. Codes a user adds manually (no PubChem fetch → no description)
//   2. Older records whose descMap is empty
//   3. UI surfaces that don't have descMap in scope
//
// Source: UN GHS Rev 8 Annex 3 (most common ~40 of each list — the
// long tail is rarely seen in consumer / cosmetic / paint / food
// chemistry, which is TTLab's working domain).
// ============================================================
const GHS_HAZARD_DESCRIPTIONS = {
  H200: flMsg('ui.safety.h200', null, "Unstable explosive"),
  H201: flMsg('ui.safety.h201', null, "Explosive; mass explosion hazard"),
  H202: flMsg('ui.safety.h202', null, "Explosive; severe projection hazard"),
  H203: flMsg('ui.safety.h203', null, "Explosive; fire, blast or projection hazard"),
  H204: flMsg('ui.safety.h204', null, "Fire or projection hazard"),
  H205: flMsg('ui.safety.h205', null, "May mass explode in fire"),
  H220: flMsg('ui.safety.h220', null, "Extremely flammable gas"),
  H221: flMsg('ui.safety.h221', null, "Flammable gas"),
  H222: flMsg('ui.safety.h222', null, "Extremely flammable aerosol"),
  H223: flMsg('ui.safety.h223', null, "Flammable aerosol"),
  H224: flMsg('ui.safety.h224', null, "Extremely flammable liquid and vapour"),
  H225: flMsg('ui.safety.h225', null, "Highly flammable liquid and vapour"),
  H226: flMsg('ui.safety.h226', null, "Flammable liquid and vapour"),
  H227: flMsg('ui.safety.h227', null, "Combustible liquid"),
  H228: flMsg('ui.safety.h228', null, "Flammable solid"),
  H240: flMsg('ui.safety.h240', null, "Heating may cause an explosion"),
  H241: flMsg('ui.safety.h241', null, "Heating may cause a fire or explosion"),
  H242: flMsg('ui.safety.h242', null, "Heating may cause a fire"),
  H250: flMsg('ui.safety.h250', null, "Catches fire spontaneously if exposed to air"),
  H260: flMsg('ui.safety.h260', null, "In contact with water releases flammable gases which may ignite spontaneously"),
  H261: flMsg('ui.safety.h261', null, "In contact with water releases flammable gases"),
  H270: flMsg('ui.safety.h270', null, "May cause or intensify fire; oxidiser"),
  H271: flMsg('ui.safety.h271', null, "May cause fire or explosion; strong oxidiser"),
  H272: flMsg('ui.safety.h272', null, "May intensify fire; oxidiser"),
  H280: flMsg('ui.safety.h280', null, "Contains gas under pressure; may explode if heated"),
  H281: flMsg('ui.safety.h281', null, "Contains refrigerated gas; may cause cryogenic burns or injury"),
  H290: flMsg('ui.safety.h290', null, "May be corrosive to metals"),
  H300: flMsg('ui.safety.h300', null, "Fatal if swallowed"),
  H301: flMsg('ui.safety.h301', null, "Toxic if swallowed"),
  H302: flMsg('ui.safety.h302', null, "Harmful if swallowed"),
  H304: flMsg('ui.safety.h304', null, "May be fatal if swallowed and enters airways"),
  H310: flMsg('ui.safety.h310', null, "Fatal in contact with skin"),
  H311: flMsg('ui.safety.h311', null, "Toxic in contact with skin"),
  H312: flMsg('ui.safety.h312', null, "Harmful in contact with skin"),
  H314: flMsg('ui.safety.h314', null, "Causes severe skin burns and eye damage"),
  H315: flMsg('ui.safety.h315', null, "Causes skin irritation"),
  H317: flMsg('ui.safety.h317', null, "May cause an allergic skin reaction"),
  H318: flMsg('ui.safety.h318', null, "Causes serious eye damage"),
  H319: flMsg('ui.safety.h319', null, "Causes serious eye irritation"),
  H330: flMsg('ui.safety.h330', null, "Fatal if inhaled"),
  H331: flMsg('ui.safety.h331', null, "Toxic if inhaled"),
  H332: flMsg('ui.safety.h332', null, "Harmful if inhaled"),
  H334: flMsg('ui.safety.h334', null, "May cause allergy or asthma symptoms or breathing difficulties if inhaled"),
  H335: flMsg('ui.safety.h335', null, "May cause respiratory irritation"),
  H336: flMsg('ui.safety.h336', null, "May cause drowsiness or dizziness"),
  H340: flMsg('ui.safety.h340', null, "May cause genetic defects"),
  H341: flMsg('ui.safety.h341', null, "Suspected of causing genetic defects"),
  H350: flMsg('ui.safety.h350', null, "May cause cancer"),
  H351: flMsg('ui.safety.h351', null, "Suspected of causing cancer"),
  H360: flMsg('ui.safety.h360', null, "May damage fertility or the unborn child"),
  H361: flMsg('ui.safety.h361', null, "Suspected of damaging fertility or the unborn child"),
  H362: flMsg('ui.safety.h362', null, "May cause harm to breast-fed children"),
  H370: flMsg('ui.safety.h370', null, "Causes damage to organs"),
  H371: flMsg('ui.safety.h371', null, "May cause damage to organs"),
  H372: flMsg('ui.safety.h372', null, "Causes damage to organs through prolonged or repeated exposure"),
  H373: flMsg('ui.safety.h373', null, "May cause damage to organs through prolonged or repeated exposure"),
  H400: flMsg('ui.safety.h400', null, "Very toxic to aquatic life"),
  H410: flMsg('ui.safety.h410', null, "Very toxic to aquatic life with long lasting effects"),
  H411: flMsg('ui.safety.h411', null, "Toxic to aquatic life with long lasting effects"),
  H412: flMsg('ui.safety.h412', null, "Harmful to aquatic life with long lasting effects"),
  H413: flMsg('ui.safety.h413', null, "May cause long lasting harmful effects to aquatic life"),
  H420: flMsg('ui.safety.h420', null, "Harms public health and the environment by destroying ozone in the upper atmosphere"),
};

const GHS_PRECAUTIONARY_DESCRIPTIONS = {
  P101: flMsg('ui.safety.p101', null, "If medical advice is needed, have product container or label at hand"),
  P102: flMsg('ui.safety.p102', null, "Keep out of reach of children"),
  P103: flMsg('ui.safety.p103', null, "Read carefully and follow all instructions"),
  P201: flMsg('ui.safety.p201', null, "Obtain special instructions before use"),
  P202: flMsg('ui.safety.p202', null, "Do not handle until all safety precautions have been read and understood"),
  P203: flMsg('ui.safety.p203', null, "Obtain, have at hand, understand, and follow all safety instructions before handling"),
  P204: flMsg('ui.safety.p204', null, "Wear respiratory protection"),
  P205: flMsg('ui.safety.p205', null, "Read and follow safety instructions before use"),
  P216: flMsg('ui.safety.p216', null, "Sensitive to friction. Avoid friction"),
  P210: flMsg('ui.safety.p210', null, "Keep away from heat, hot surfaces, sparks, open flames and other ignition sources. No smoking"),
  P211: flMsg('ui.safety.p211', null, "Do not spray on an open flame or other ignition source"),
  P220: flMsg('ui.safety.p220', null, "Keep away from clothing and other combustible materials"),
  P221: flMsg('ui.safety.p221', null, "Take any precaution to avoid mixing with combustibles"),
  P222: flMsg('ui.safety.p222', null, "Do not allow contact with air"),
  P223: flMsg('ui.safety.p223', null, "Do not allow contact with water"),
  P230: flMsg('ui.safety.p230', null, "Keep wetted with…"),
  P231: flMsg('ui.safety.p231', null, "Handle and store contents under inert gas"),
  P232: flMsg('ui.safety.p232', null, "Protect from moisture"),
  P233: flMsg('ui.safety.p233', null, "Keep container tightly closed"),
  P234: flMsg('ui.safety.p234', null, "Keep only in original packaging"),
  P235: flMsg('ui.safety.p235', null, "Keep cool"),
  P240: flMsg('ui.safety.p240', null, "Ground and bond container and receiving equipment"),
  P241: flMsg('ui.safety.p241', null, "Use explosion-proof electrical / ventilating / lighting equipment"),
  P242: flMsg('ui.safety.p242', null, "Use non-sparking tools"),
  P243: flMsg('ui.safety.p243', null, "Take action to prevent static discharges"),
  P250: flMsg('ui.safety.p250', null, "Do not subject to grinding / shock / friction"),
  P251: flMsg('ui.safety.p251', null, "Do not pierce or burn, even after use"),
  P260: flMsg('ui.safety.p260', null, "Do not breathe dust / fume / gas / mist / vapours / spray"),
  P261: flMsg('ui.safety.p261', null, "Avoid breathing dust / fume / gas / mist / vapours / spray"),
  P262: flMsg('ui.safety.p262', null, "Do not get in eyes, on skin, or on clothing"),
  P263: flMsg('ui.safety.p263', null, "Avoid contact during pregnancy and while nursing"),
  P264: flMsg('ui.safety.p264', null, "Wash hands thoroughly after handling"),
  P265: flMsg('ui.safety.p265', null, "Do not touch eyes"),
  P270: flMsg('ui.safety.p270', null, "Do not eat, drink or smoke when using this product"),
  P271: flMsg('ui.safety.p271', null, "Use only outdoors or in a well-ventilated area"),
  P272: flMsg('ui.safety.p272', null, "Contaminated work clothing should not be allowed out of the workplace"),
  P273: flMsg('ui.safety.p273', null, "Avoid release to the environment"),
  P280: flMsg('ui.safety.p280', null, "Wear protective gloves / protective clothing / eye protection / face protection"),
  P281: flMsg('ui.safety.p281', null, "Use personal protective equipment as required"),
  P282: flMsg('ui.safety.p282', null, "Wear cold insulating gloves / face shield / eye protection"),
  P283: flMsg('ui.safety.p283', null, "Wear fire / flame resistant / retardant clothing"),
  P301: flMsg('ui.safety.p301', null, "IF SWALLOWED:"),
  P302: flMsg('ui.safety.p302', null, "IF ON SKIN:"),
  P303: flMsg('ui.safety.p303', null, "IF ON SKIN (or hair):"),
  P304: flMsg('ui.safety.p304', null, "IF INHALED:"),
  P305: flMsg('ui.safety.p305', null, "IF IN EYES:"),
  P306: flMsg('ui.safety.p306', null, "IF ON CLOTHING:"),
  P308: flMsg('ui.safety.p308', null, "IF exposed or concerned:"),
  P310: flMsg('ui.safety.p310', null, "Immediately call a POISON CENTER or doctor / physician"),
  P311: flMsg('ui.safety.p311', null, "Call a POISON CENTER or doctor / physician"),
  P312: flMsg('ui.safety.p312', null, "Call a POISON CENTER or doctor / physician if you feel unwell"),
  P313: flMsg('ui.safety.p313', null, "Get medical advice / attention"),
  P314: flMsg('ui.safety.p314', null, "Get medical advice / attention if you feel unwell"),
  P317: flMsg('ui.safety.p317', null, "Get medical help"),
  P318: flMsg('ui.safety.p318', null, "If exposed or concerned, get medical advice"),
  P319: flMsg('ui.safety.p319', null, "Get medical help if you feel unwell"),
  P321: flMsg('ui.safety.p321', null, "Specific treatment (see label)"),
  P330: flMsg('ui.safety.p330', null, "Rinse mouth"),
  P331: flMsg('ui.safety.p331', null, "Do NOT induce vomiting"),
  P332: flMsg('ui.safety.p332', null, "If skin irritation occurs:"),
  P333: flMsg('ui.safety.p333', null, "If skin irritation or rash occurs:"),
  P337: flMsg('ui.safety.p337', null, "If eye irritation persists:"),
  P338: flMsg('ui.safety.p338', null, "Remove contact lenses, if present and easy to do. Continue rinsing"),
  P340: flMsg('ui.safety.p340', null, "Remove person to fresh air and keep comfortable for breathing"),
  P342: flMsg('ui.safety.p342', null, "If experiencing respiratory symptoms:"),
  P351: flMsg('ui.safety.p351', null, "Rinse cautiously with water for several minutes"),
  P352: flMsg('ui.safety.p352', null, "Wash with plenty of water"),
  P353: flMsg('ui.safety.p353', null, "Rinse skin with water or shower"),
  P354: flMsg('ui.safety.p354', null, "Immediately rinse with water for several minutes"),
  P361: flMsg('ui.safety.p361', null, "Take off immediately all contaminated clothing"),
  P362: flMsg('ui.safety.p362', null, "Take off contaminated clothing"),
  P363: flMsg('ui.safety.p363', null, "Wash contaminated clothing before reuse"),
  P364: flMsg('ui.safety.p364', null, "And wash it before reuse"),
  P370: flMsg('ui.safety.p370', null, "In case of fire:"),
  P371: flMsg('ui.safety.p371', null, "In case of major fire and large quantities:"),
  P372: flMsg('ui.safety.p372', null, "Explosion risk in case of fire"),
  P375: flMsg('ui.safety.p375', null, "Fight fire remotely due to the risk of explosion"),
  P376: flMsg('ui.safety.p376', null, "Stop leak if safe to do so"),
  P378: flMsg('ui.safety.p378', null, "Use … to extinguish"),
  P380: flMsg('ui.safety.p380', null, "Evacuate area"),
  P381: flMsg('ui.safety.p381', null, "In case of leakage, eliminate all ignition sources"),
  P390: flMsg('ui.safety.p390', null, "Absorb spillage to prevent material damage"),
  P391: flMsg('ui.safety.p391', null, "Collect spillage"),
  P401: flMsg('ui.safety.p401', null, "Store in accordance with local / regional / national / international regulations"),
  P402: flMsg('ui.safety.p402', null, "Store in a dry place"),
  P403: flMsg('ui.safety.p403', null, "Store in a well-ventilated place"),
  P404: flMsg('ui.safety.p404', null, "Store in a closed container"),
  P405: flMsg('ui.safety.p405', null, "Store locked up"),
  P406: flMsg('ui.safety.p406', null, "Store in corrosive resistant container with a resistant inner liner"),
  P410: flMsg('ui.safety.p410', null, "Protect from sunlight"),
  P411: flMsg('ui.safety.p411', null, "Store at temperatures not exceeding … °C"),
  P412: flMsg('ui.safety.p412', null, "Do not expose to temperatures exceeding 50 °C"),
  P420: flMsg('ui.safety.p420', null, "Store separately"),
  P501: flMsg('ui.safety.p501', null, "Dispose of contents / container in accordance with regulations"),
  P502: flMsg('ui.safety.p502', null, "Refer to manufacturer / supplier for information on recovery / recycling"),
};

// Detect when a per-record description is actually a leaked code list
// (PubChem returns chains like "P261, P264, P270…" and an older parser
// version captured those as the description of the first code). A
// description that contains OTHER H/P codes is almost certainly such
// pollution; ignore it and let the bundled dictionary take over.
function _ghsDescIsPolluted(desc, ownCode) {
  if (!desc) return false;
  // Trim leading punctuation that's a giveaway ("...P203 description was"
  // got captured as ", P261, P264…" with the leading comma).
  if (/^\s*[,;]/.test(desc)) return true;
  // Find every code-like token in the description. If we see ANY code
  // other than the one we're describing, treat the desc as polluted.
  const codes = desc.match(/\b[HP]\d{3}(?:[+\/][HP]?\d{3})*\b/g) || [];
  if (codes.some(c => c !== ownCode)) return true;
  return false;
}

// Resolve a code to its human-readable text. Resolution order:
//   1. Per-record override (PubChem-fetched description), IF non-polluted
//   2. Bundled dictionary
//   3. null — caller renders a placeholder ("(no description on file)")
//
// Earlier this function had a last-resort `return override` even when
// pollution was detected — well-meaning ("something is better than
// nothing") but in practice it shipped junk text like ", P280, P318,
// P405" to the user. Better to return null and let the caller render
// a clear "add manually" placeholder than to render PubChem's
// concatenated code list as a description.
// Join the component statements of a combination code into one sentence.
// Components carry no trailing period (dict style); a part ending in ":"
// (e.g. "IF IN EYES:") flows straight into the next, otherwise parts are
// joined as sentences.
function _combineGhsDesc(parts) {
  return parts.reduce((acc, p) => {
    p = String(p).trim();
    if (!acc) return p;
    if (acc.endsWith(':')) return acc + ' ' + p;
    return acc.replace(/[.;\s]+$/, '') + '. ' + p;
  }, '');
}

// PubChem tails each H-statement with its class in brackets, signal word
// first: "Causes skin irritation [Warning Skin corrosion/irritation]" (and
// sometimes cut off before the "]"). The tail is the only place older
// lookups kept the signal word, so read it here and strip it for display.
const _GHS_SIGNAL_TAIL_RX = /\s*\[(Danger|Warning)\b[^\]]*\]?\s*$/;
function ghsCleanDesc(desc) {
  return desc ? String(desc).replace(_GHS_SIGNAL_TAIL_RX, '').trim() : desc;
}

// An ingredient's signal word: the one on file, else the strongest one its
// hazard descriptions carry (records saved before lookups kept signalWord).
function ghsSignalWordOf(safety) {
  const s = safety || {};
  if (s.signalWord === 'Danger' || s.signalWord === 'Warning') return s.signalWord;
  let out = '';
  for (const d of Object.values(s.hazardDescriptions || {})) {
    const m = String(d || '').match(_GHS_SIGNAL_TAIL_RX);
    if (m && m[1] === 'Danger') return 'Danger';
    if (m) out = 'Warning';
  }
  return out;
}

function ghsDescribe(code, descMapOverride) {
  if (!code) return null;
  const override = descMapOverride && ghsCleanDesc(descMapOverride[code]);
  if (override && !_ghsDescIsPolluted(override, code)) return override;
  const dict = code.startsWith('H') ? GHS_HAZARD_DESCRIPTIONS : GHS_PRECAUTIONARY_DESCRIPTIONS;
  if (dict[code]) return dict[code];
  // Combination code (e.g. P305+P351+P338): the official statement IS the
  // concatenation of its component statements, so synthesize it from the
  // singles we know — but only when EVERY component resolves, so we never
  // show half a statement (a missing component stays "no description").
  if (code.includes('+')) {
    const prefix = code[0];
    const descs = code.split('+').map(p => dict[/^\d/.test(p) ? prefix + p : p]);
    if (descs.every(Boolean)) return _combineGhsDesc(descs);
  }
  return null;
}

function ghsPictogramHtml(key, { size = 48, withLabel = false } = {}) {
  const info = GHS_PICTOGRAMS[key];
  if (!info) return '';
  const svg = ghsPictogramSvg(key, size);
  const label = withLabel
    ? `<div style="font-size:10px;color:var(--text-muted);margin-top:2px;text-align:center;line-height:1.1">${info.label}</div>`
    : '';
  return `<div class="ghs-pictogram" title="${info.label} (${info.h})">${svg}${label}</div>`;
}

// TiO2 has distinct polymorphs (rutile / anatase) whose PubChem GHS aggregations
// differ materially — rutile is ~87% "not classified" / 13% H351, vs the generic
// "titanium dioxide" umbrella's 63% / 36%. Detect which one an ingredient is from
// its name / grade / CAS so the lookup can report that polymorph's own cohort
// instead of the alarming mixed-form umbrella. Only ACTED ON when PubChem actually
// carries a matching polymorph cohort (which it does only for TiO2), so a stray
// grade code on some unrelated ingredient can never mislabel it.
function _tio2PolymorphFrom(hint, cas) {
  const t = (hint || '').toLowerCase();
  const c = (cas || '').replace(/\s+/g, '');
  if (c === '1317-80-2' || /\brutile\b/.test(t)) return 'rutile';
  if (c === '1317-70-0' || /\banatase\b/.test(t)) return 'anatase';
  // DuPont/Chemours Ti-Pure & similar pigment nomenclature: "R-###" grades are
  // rutile (e.g. R-706, R-902, R-960). Anatase relies on the explicit keyword/CAS
  // above — anatase grade codes are rarer and less standardised.
  if (/\br[-\s]?\d{3}\b/.test(t)) return 'rutile';
  return null;
}

// ============================================================
// PUBCHEM GHS LOOKUP
// Queries PubChem PUG-View for an ingredient's GHS classification
// (pictograms, H- and P-codes). Two-stage: resolve CAS → CID,
// then fetch the GHS section. `polymorphHint` (optional) is extra text
// (ingredient name / grade) used only to pick a TiO2 polymorph cohort.
// ============================================================
async function lookupGhsFromPubchem(casOrName, polymorphHint) {
  if (!casOrName) return null;
  try {
    // Use the shared rate-limited PubChem fetch (defined in ingredients-form.js)
    // so GHS lookups share the same ≤~4/sec budget as the rest of the app and
    // don't burst past PubChem's throttle; fall back to raw fetch if unavailable.
    const _pcFetch = (typeof _pubchemFetch === 'function') ? _pubchemFetch : fetch;
    // 1. Resolve CAS / name → CID. Try normalized name variants so a grade/trade
    //    suffix ("Titanium Dioxide (R-706)") still resolves — PubChem's resolver
    //    chokes on the parenthetical, exactly as the CAS search did. Reuses the
    //    same _casNameVariants normalizer; falls back to the raw query if absent.
    const _variants = (typeof _casNameVariants === 'function') ? _casNameVariants(casOrName) : [casOrName];
    let cid = null;
    for (const v of _variants) {
      const cidRes = await _pcFetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(v)}/cids/JSON`);
      if (!cidRes.ok) continue;
      const cidData = await cidRes.json();
      cid = cidData?.IdentifierList?.CID?.[0];
      if (cid) break;
    }
    if (!cid) return { error: flMsg('ui.safe.err_no_cid', null, "No CID for this CAS/name") };

    // 2. Fetch GHS classification section
    const ghsRes = await _pcFetch(`https://pubchem.ncbi.nlm.nih.gov/rest/pug_view/data/compound/${cid}/JSON?heading=GHS+Classification`);
    if (!ghsRes.ok) return { error: flMsg('ui.safe.err_no_ghs_data', null, "No GHS data on file"), cid };
    const ghsData = await ghsRes.json();

    // The PUG-View payload is deeply nested. We collect:
    //  - plain strings (for H/P-code text matching)
    //  - Markup entries with Type=Icon and a GHS pictogram URL
    const strings = [];
    const pictoSet = new Set();
    // Strings grouped by source cohort (PubChem ReferenceNumber). PubChem
    // aggregates GHS from several sources, each with its OWN report count and
    // per-code percentages; the "not classified" majority note and the minority
    // H-codes must be read from the SAME cohort or the percentages don't line up
    // (a 7-report nanoform reporting H319 at 100% would otherwise leak in as if
    // it spoke for the 11,189-report umbrella).
    const byRef = new Map();
    (function walk(node) {
      if (!node) return;
      if (Array.isArray(node)) return node.forEach(walk);
      if (typeof node === 'object') {
        if (typeof node.String === 'string') strings.push(node.String);
        // An Information node carries a ReferenceNumber + a StringWithMarkup
        // list; bucket its strings under that cohort so consensus + minority
        // codes can be read together below.
        if (node.ReferenceNumber != null && node.Value && Array.isArray(node.Value.StringWithMarkup)) {
          const arr = byRef.get(node.ReferenceNumber) || [];
          for (const sw of node.Value.StringWithMarkup) {
            if (sw && typeof sw.String === 'string') arr.push(sw.String);
          }
          byRef.set(node.ReferenceNumber, arr);
        }
        if (Array.isArray(node.Markup)) {
          for (const m of node.Markup) {
            if (m && m.Type === 'Icon' && typeof m.URL === 'string') {
              const match = m.URL.match(/GHS0[1-9]/);
              if (match) {
                const key = GHS_CODE_TO_KEY[match[0]];
                if (key) pictoSet.add(key);
              }
            }
          }
        }
        return Object.values(node).forEach(walk);
      }
    })(ghsData);

    // ReferenceNumber → source name (e.g. "Rutile (TiO2) (EC: 215-282-2)"), so
    // the consensus block can pick the polymorph-matching cohort.
    const refName = new Map();
    (ghsData?.Record?.Reference || []).forEach(r => {
      if (r && r.ReferenceNumber != null && typeof r.Name === 'string') refName.set(r.ReferenceNumber, r.Name);
    });

    const hSet = new Set();
    const hDesc = {};
    const pSet = new Set();
    const pDesc = {};

    // Two-pass parser:
    //   PASS 1 — extract every H/P code (including combos like
    //            P305+P351+P338) without trying to capture descriptions.
    //   PASS 2 — for each code that's still missing a description,
    //            look for a strict "code : sentence" pattern AFTER it
    //            in the string. Reject the candidate if it contains
    //            other code references — that's a leaked code list,
    //            which is exactly what produced ", P280, P318, P405"
    //            as the "description" of P203 in the original parser.
    //
    // Bundled GHS_HAZARD_DESCRIPTIONS / GHS_PRECAUTIONARY_DESCRIPTIONS
    // cover the common ~80 codes, so missing a per-fetch description
    // is fine — ghsDescribe falls through to the dictionary.
    const codeRx = /\b([HP]\d{3}(?:[+/][HP]?\d{3})*[A-Za-z]?)\b/g;

    for (const s of strings) {
      // GHS pictogram codes appearing as plain text — "GHS02"
      const ghsMatches = s.match(/GHS0[1-9]/g);
      if (ghsMatches) ghsMatches.forEach(code => {
        const key = GHS_CODE_TO_KEY[code];
        if (key) pictoSet.add(key);
      });

      // PASS 1 — extract every code that appears in this string.
      const codesHere = [...s.matchAll(codeRx)].map(m => m[1]);
      for (const code of codesHere) {
        if (code.startsWith('H')) hSet.add(code);
        else pSet.add(code);
      }

      // PASS 2 — try to find a description for each code. Requires a
      // strict separator (colon / dash / period) between the code and
      // the description text, and the candidate must start with a
      // LETTER (rules out continued code lists that start with comma
      // or another code). Then the candidate is rejected if it
      // contains any other code reference, which catches descriptions
      // that legitimately start with letters but trail into a code
      // list ("Highly flammable; H226 also applies" — we'd accept
      // "Highly flammable" only if the cut at `;` happens cleanly).
      for (const code of codesHere) {
        const descMap = code.startsWith('H') ? hDesc : pDesc;
        if (descMap[code]) continue;  // already captured from an earlier string
        // Escape regex-special characters in the code (+ and / appear
        // in combo codes like P305+P351+P338).
        const safeCode = code.replace(/[+/]/g, '\\$&');
        const descRx = new RegExp(`\\b${safeCode}\\b\\s*[:.\\-—]\\s+([A-Za-z][^;\\n]{2,200})`);
        const m = s.match(descRx);
        if (!m) continue;
        const candidate = m[1].trim().replace(/[.\s]+$/, '');  // strip trailing junk
        // Reject if the candidate text itself contains another code
        // reference — that's a leaked list. Strict: any token matching
        // the code pattern disqualifies.
        if (/\b[HP]\d{3}/.test(candidate)) continue;
        // Reject empty or just-punctuation residue
        if (!candidate.replace(/[^\w]/g, '')) continue;
        descMap[code] = candidate;
      }
    }

    // CONSENSUS GUARD — PubChem aggregates GHS from many supplier notifications
    // that often disagree, and the per-code "(100%)" is relative ONLY to the
    // minority that filed any code. Water, e.g., is "not meeting GHS hazard
    // criteria" per 1866 of 1876 companies (99.5%) — yet 10 stray notifications
    // tag it H315/H319/H335, which the scrape above would surface as definitive.
    // When the no-hazard reporters are the clear majority, honour that consensus
    // and report the substance as not classified instead of the stray codes.
    const NM_RX = /not meeting GHS hazard criteria[^.]*?\b(\d+)\s+of\s+(\d+)\b/i;
    // Pick which source cohort to report. DEFAULT = the umbrella (the first "not
    // meeting" in the flat text = PubChem's largest ECHA aggregation) — unchanged.
    // OVERRIDE = when the ingredient names a TiO2 polymorph AND PubChem carries a
    // matching cohort (Rutile / Anatase, separate ReferenceNumbers within the same
    // CID), report THAT cohort instead: its report count and per-code percentages
    // differ materially, so a rutile pigment (e.g. R-706) sees rutile's 87%/13%
    // rather than the mixed umbrella's 63%/36%.
    let safe = null, total = null, cohortText = null, polymorph = null;
    // Scan BOTH the explicit hint and the query name for rutile/anatase keywords
    // or a grade code; pass the raw query as the CAS so an exact polymorph CAS
    // (1317-80-2 / 1317-70-0) is caught too.
    const wantPoly = _tio2PolymorphFrom([polymorphHint, casOrName].filter(Boolean).join(' '), casOrName);
    if (wantPoly) {
      const polyRx = new RegExp('\\b' + wantPoly + '\\b', 'i');
      for (const [ref, arr] of byRef.entries()) {
        if (!polyRx.test(refName.get(ref) || '')) continue;
        const nm = arr.join('  ').match(NM_RX);
        if (nm) { safe = parseInt(nm[1], 10); total = parseInt(nm[2], 10); cohortText = arr.join('  '); polymorph = wantPoly; break; }
      }
    }
    if (safe == null) {
      const nm = strings.join(' ').match(NM_RX);
      if (nm) {
        safe = parseInt(nm[1], 10); total = parseInt(nm[2], 10);
        for (const arr of byRef.values()) { const j = arr.join('  '); if (j.includes(`${safe} of ${total}`)) { cohortText = j; break; } }
      }
    }
    if (safe != null && total > 0 && safe / total > 0.5) {
      // Even when the majority reports no hazard, a substantial minority may
      // classify — TiO2 is the classic case. Surface the leading minority code(s)
      // from the SAME cohort so "not classified" isn't read as "safe", and a
      // different tiny cohort's percentages can't masquerade as this one's.
      let minorityHazards = [];
      if (cohortText) {
        const seen = new Map();
        const rx = /\b(H\d{3})\s*\((\d+(?:\.\d+)?)\s*%\)/g;
        let mm;
        while ((mm = rx.exec(cohortText)) !== null) {
          const code = mm[1], pct = parseFloat(mm[2]);
          if (!seen.has(code) || pct > seen.get(code)) seen.set(code, pct);
        }
        minorityHazards = [...seen.entries()]
          .filter(([, pct]) => pct >= 10)      // a meaningful minority, not a stray 0.3%
          .sort((a, b) => b[1] - a[1])
          .slice(0, 2)                          // lead with at most the top two
          .map(([code, pct]) => ({ code, pct, desc: ghsDescribe(code) || '' }));
      }
      const subject = polymorph ? flMsg('ui.safe.consensus_subject_poly', { polymorph }, "this {{polymorph}} form") : flMsg('ui.safe.consensus_subject', null, "this");
      let consensusNote = flMsg('ui.safe.consensus_note', { safe, total, pct: Math.round(safe / total * 100), subject }, "{{safe}} of {{total}} suppliers ({{pct}}%) report {{subject}} as not meeting GHS hazard criteria");
      if (minorityHazards.length) {
        const clause = minorityHazards.map(h => {
          const d = h.desc ? ` (${h.desc.charAt(0).toLowerCase() + h.desc.slice(1)})` : '';
          return flMsg('ui.safe.consensus_minority', { pct: Math.round(h.pct), code: h.code, desc: d }, "{{pct}}% report {{code}}{{desc}}");
        }).join(', ' + flMsg('ui.fb.win_join_and', null, "and") + ' ');
        consensusNote += flMsg('ui.safe.consensus_but', { clause }, ", but {{clause}}");
      }
      return {
        ok: true, cid, notClassified: true,
        pictograms: [], hazardStatements: [], hazardDescriptions: {},
        precautionaryStatements: [], precautionaryDescriptions: {},
        consensusNote,
        minorityHazards,
        polymorph: polymorph || undefined,
        source: 'pubchem',
        updatedAt: new Date().toISOString(),
      };
    }

    if (!pictoSet.size && !hSet.size && !pSet.size) {
      return { error: flMsg('ui.safe.err_no_classification', null, "No GHS classification on PubChem for this compound"), cid };
    }
    // Signal word: PubChem's "Signal" entry is a bare "Danger" / "Warning"
    // string; the H-statement tails ("[Warning Skin …]") back it up. The
    // strongest one wins. Then drop the tails from the descriptions.
    let signalWord = strings.some(s => /^\s*Danger\s*$/.test(s)) ? 'Danger'
      : strings.some(s => /^\s*Warning\s*$/.test(s)) ? 'Warning' : '';
    const fromTails = ghsSignalWordOf({ hazardDescriptions: hDesc });
    if (fromTails === 'Danger' || !signalWord) signalWord = fromTails || signalWord;
    for (const k of Object.keys(hDesc)) hDesc[k] = ghsCleanDesc(hDesc[k]);
    return {
      ok: true,
      cid,
      signalWord: signalWord || undefined,
      pictograms: [...pictoSet],
      hazardStatements: [...hSet].sort(),
      hazardDescriptions: hDesc,
      precautionaryStatements: [...pSet].sort(),
      precautionaryDescriptions: pDesc,
      source: 'pubchem',
      updatedAt: new Date().toISOString(),
    };
  } catch (e) {
    return { error: e.message || flMsg('ui.safe.err_lookup_failed', null, "Lookup failed") };
  }
}

// ============================================================
// SDS FILE HELPERS
// Stored as base64 data URLs in db (so they survive export/import).
// Capped at SDS_MAX_FILES and SDS_MAX_BYTES per file.
// ============================================================
// SDS files now live in the unified ing.documents[] store (docType 'SDS'),
// shared with PDS / CoA / Other (see js/documents.js). These helpers keep the
// SDS-specific caps (1 MB, max SDS_MAX_FILES) and their callers unchanged —
// the Safety pane still renders SDS next to its GHS context. `index` is the
// position within the SDS-filtered subset, matching the render order.
function _sdsDocs(ing) {
  return (ing && Array.isArray(ing.documents)) ? ing.documents.filter(d => d.docType === 'SDS') : [];
}

async function attachSdsFile(ingredientId, file) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing) return { error: flMsg('ui.safe.err_ingredient_not_found', null, "Ingredient not found") };
  if (!SDS_ACCEPT_TYPES.includes(file.type)) {
    return { error: flMsg('ui.safe.err_pdf_only', null, "Only PDF files are accepted.") };
  }
  if (file.size > SDS_MAX_BYTES) {
    return { error: flMsg('ui.safe.err_file_too_large', { n: (SDS_MAX_BYTES / 1024 / 1024).toFixed(1) }, "File too large (max {{n}} MB).") };
  }
  ing.documents = ing.documents || [];
  if (_sdsDocs(ing).length >= SDS_MAX_FILES) {
    return { error: flMsg('ui.safe.err_max_sds', { n: SDS_MAX_FILES }, "Maximum {{n}} SDS files. Remove one to add another.") };
  }
  const docId = (typeof uid === 'function') ? uid() : String(Date.now()) + Math.random().toString(36).slice(2);
  try {
    // Blob → IndexedDB (+ Supabase Storage if Pro); record keeps only a
    // small blobRef, so the SDS no longer rides in the localStorage db
    // (that was the "Storage full" bug).
    const blobRef = await storeDocFile(file, { entityType: 'ingredient', recordId: ing.id, docId,
      onStorage: flStorageLanded('ingredients', ing.id, 'documents', docId, _docPersistIngredient) });   // re-sync once the cloud path lands
    // The live record, not `ing` (a pull may have replaced it meanwhile, 38i).
    const live = db.ingredients.find(i => i.id === ingredientId);
    if (!live) return { error: flMsg('ui.safe.err_ing_deleted', null, "The ingredient was deleted while the file was saving.") };
    live.documents = live.documents || [];
    live.documents.push({
      id:         docId,
      docType:    'SDS',
      filename:   file.name,
      size:       file.size,
      type:       file.type,
      blobRef,
      source:     'upload',
      uploadedAt: new Date().toISOString(),
      addedBy:    (typeof flFileAddedBy === 'function') ? flFileAddedBy() : null,
    });
    _docPersistIngredient(live);
    return { ok: true };
  } catch (e) {
    console.warn('[safety] SDS attach failed', e);
    return { error: flMsg('ui.safe.err_store_failed', null, "Could not store file") };
  }
}

function removeSdsFile(ingredientId, index, _confirmed) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing || !Array.isArray(ing.documents)) return;
  const doc = _sdsDocs(ing)[index];
  if (!doc) return;
  const label = doc.filename || flMsg('ui.safe.sds_file_n', { n: index + 1 }, "SDS file {{n}}");
  if (!_confirmed) { confirmDataAction({ title: flMsg('ui.safe.delete_sds_title', { label: esc(label) }, "Delete \"{{label}}\"?"), message: _sdsRemoveMessage(label), confirmLabel: flMsg('ui.safe.confirm_delete', null, "Delete"), danger: true, onConfirm: () => removeSdsFile(ingredientId, index, true) }); return; }
  // To Trash like every other document (build 34e): an SDS used to be deleted
  // outright, blob and all, while a PDS / CoA beside it went to Trash. The blob
  // stays until the file is purged from Trash.
  if (typeof _fileToTrash === 'function') _fileToTrash('document', ing, 'documents', doc);
  else { ing.documents = ing.documents.filter(d => d.id !== doc.id); if (doc.blobRef) _docCleanupBlob(doc.blobRef); }
  _docPersistIngredient(ing);
}
function _sdsRemoveMessage(label) {
  return flMsg('ui.safe.sds_recover_trash', null, "You can recover this in Trash.");
}

function sdsSearchUrl(name, cas) {
  const q = encodeURIComponent(`${cas || ''} ${name || ''}`.trim() + ' safety data sheet pdf');
  return `https://www.google.com/search?q=${q}`;
}
