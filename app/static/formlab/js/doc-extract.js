var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// DOC EXTRACT (Pro) — turn an uploaded PDS / CoA / SDS PDF into structured
// fields using the configured AI provider. Reuses js/gemini.js for the API
// key + provider detection (getGeminiKey / _aiProviderForKey) and the same
// "mock" dev-key path so the flow is testable with zero tokens.
//
// Gated by hasFeature('docs.extract') — the button only reaches here for Pro.
// Flow: extractDocument() → provider call (PDF) → JSON → review modal →
//       applyExtractedFields() merges chosen fields onto the ingredient.
//
// PDF input is supported by Gemini (inline_data). Other providers fall back
// to a clear message. Extracted values are ALWAYS stored on
// doc.extractedFields; applying to ingredient fields is opt-in per field.
// ============================================================

// Per-docType extraction spec: which fields to pull and where each may be
// applied on the ingredient. apply ∈ 'cas' | 'density' | 'attr'.
const DOC_EXTRACT_FIELDS = {
  PDS: [
    { key: 'casNumber',  label: flMsg('ui.col.cas_number', null, "CAS Number"),  apply: 'cas' },
    { key: 'density',    label: flMsg('ui.docext.field_density', null, "Density (g/mL)"), apply: 'density' },
    { key: 'appearance', label: flMsg('ui.ap.title', null, "Appearance"),  apply: 'attr' },
    { key: 'pH',         label: 'pH',          apply: 'attr' },
    { key: 'viscosity',  label: flMsg('ui.docext.field_viscosity', null, "Viscosity"),   apply: 'attr' },
    { key: 'solidsPct',  label: flMsg('ui.docext.field_solids', null, "Solids (%)"),  apply: 'attr' },
    { key: 'flashPoint', label: flMsg('ui.docext.field_flash_point', null, "Flash point"), apply: 'attr' },
  ],
  // lotNumber is applied to the CoA document itself (doc.lotNumber), not the
  // ingredient — see extractDocument. The rest are per-lot test values.
  COA: [
    { key: 'assayPct',   label: flMsg('ui.docext.field_assay_purity', null, "Assay / Purity (%)"), apply: 'attr' },
    { key: 'appearance', label: flMsg('ui.ap.title', null, "Appearance"),  apply: 'attr' },
    { key: 'color',      label: flMsg('ui.ap.color', null, "Color"),       apply: 'attr' },
  ],
  // SDS does NOT use this generic path — it has a dedicated GHS extractor
  // (extractSdsGhs) that merges pictograms / H-P codes into ing.safety,
  // converging with the PubChem lookup. See below.
  OTHER: [
    { key: 'summary',    label: flMsg('ui.col.summary', null, "Summary"),     apply: 'attr' },
  ],
};

function _docExtractSpec(docType) { return DOC_EXTRACT_FIELDS[docType] || DOC_EXTRACT_FIELDS.OTHER; }

function _docExtractPrompt(docType, ing) {
  const spec = _docExtractSpec(docType);
  const label = (typeof DOC_TYPES !== 'undefined' && DOC_TYPES[docType]) ? DOC_TYPES[docType].label : 'document';
  return [
    `You are extracting structured data from a ${label} (the attached PDF) for the raw material "${ing.name || ''}".`,
    `Return ONLY a JSON object with these keys, using null when a value is not present in the document:`,
    spec.map(f => `"${f.key}"`).join(', ') + '.',
    `Also include "effectiveDate" (issue/revision date), "expiryDate" (retest / valid-until date if any), and "version" (document version/revision) when shown — dates as ISO YYYY-MM-DD, null if absent.`,
    `Rules: numeric values as plain numbers without units (e.g. 1.05, not "1.05 g/mL"); strings kept short; do NOT guess or invent values — use null if unsure.`,
  ].join('\n');
}

// Normalize a model-returned date to YYYY-MM-DD (or '' if unparseable).
function _normDate(s) {
  if (!s) return '';
  const str = String(s).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const d = new Date(str);
  return isNaN(d.getTime()) ? '' : flTodayIso(d);   // a parsed "March 5, 2026" is local midnight
}

// Apply extracted effective/expiry/version onto the document record. Fills only
// EMPTY fields (won't clobber manual dates) and requires docs.expiry. Accepts
// revisionDate/issueDate as aliases for effectiveDate, retest/reviewDate for
// expiryDate. Returns how many fields were set.
function _applyExtractedDates(doc, raw) {
  if (!doc || !raw) return 0;
  if (typeof hasFeature === 'function' && !hasFeature('docs.expiry')) return 0;
  let n = 0;
  const setDate = (field, val) => { if (val && !doc[field]) { const v = _normDate(val); if (v) { doc[field] = v; n++; } } };
  setDate('effectiveDate', raw.effectiveDate || raw.revisionDate || raw.issueDate);
  setDate('expiryDate', raw.expiryDate || raw.retestDate || raw.reviewDate);
  if (raw.version && !doc.version) { doc.version = String(raw.version).slice(0, 20); n++; }
  return n;
}

// Resolve the AI key + provider for any extraction entry point. Returns
// { key, provider }, or null after toasting + opening the key prompt.
function _aiKeyAndProvider() {
  const key = (typeof getGeminiKey === 'function') ? getGeminiKey() : '';
  if (!key) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.doc-extract.message.toast.ae5d348652", { defaultValue: "Set an AI API key first (AI Assistant → Set API Key)." }) : ('Set an AI API key first (AI Assistant → Set API Key).')));
    if (typeof promptGeminiKey === 'function') promptGeminiKey();
    return null;
  }
  const provider = (typeof _aiProviderForKey === 'function') ? _aiProviderForKey(key) : 'gemini';
  return { key, provider };
}

// Orchestrator wired to the "Extract" button (Pro).
async function extractDocument(ingredientId, docId) {
  if (typeof hasFeature === 'function' && !hasFeature('docs.extract')) {
    if (typeof docProUpsell === 'function') docProUpsell();
    return;
  }
  const ing = db.ingredients.find(i => i.id === ingredientId);
  const doc = ing && (ing.documents || []).find(d => d.id === docId);
  if (!ing || !doc) return;

  const ap = _aiKeyAndProvider();
  if (!ap) return;
  const { key, provider } = ap;
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.doc-extract.message.toast.18a35555f9", { defaultValue: "Extracting fields…" }) : ('Extracting fields…')), 'info');

  let fields;
  try {
    fields = await _callDocExtract(provider, key, doc, ing);
  } catch (e) {
    if (typeof toast === 'function') toast(flMsg('ui.docext.toast_extract_failed', null, "Extraction failed: ") + (e?.message || e));
    return;
  }
  // CoA lot label — store the lot # on the document (Free metadata).
  if (doc.docType === 'COA' && fields && fields.lotNumber && !doc.lotNumber) doc.lotNumber = String(fields.lotNumber).slice(0, 40);
  // Auto-fill document dates/version onto the doc (objective metadata — applied
  // directly, only into empty fields; the badge updates immediately).
  const datesApplied = _applyExtractedDates(doc, fields || {});

  // Keep only the spec keys for the ingredient-field review; drop null/empty.
  const spec = _docExtractSpec(doc.docType);
  const clean = {};
  spec.forEach(f => {
    const v = fields ? fields[f.key] : null;
    if (v !== null && v !== undefined && String(v).trim() !== '') clean[f.key] = v;
  });

  doc.extractedFields = { ...clean, _extractedAt: new Date().toISOString(), _provider: provider };
  _docPersistIngredient(ing);   // persist + sync the extracted document metadata
  if (typeof _refreshModalDocumentsPane === 'function') _refreshModalDocumentsPane(ingredientId); // show new expiry badge

  if (!Object.keys(clean).length) {
    if (typeof toast === 'function') {
      toast(datesApplied ? flMsg('ui.docext.toast_captured_dates', { p0: datesApplied }, "Captured {{p0}} date/version field(s) from the document.") : flMsg('ui.docext.toast_no_fields', null, "No fields could be extracted from this document."), 'info');
    }
    return;
  }
  _docExtractReviewModal(ingredientId, docId, clean);
}

async function _callDocExtract(provider, key, doc, ing) {
  if (provider === 'mock') return _docExtractMock(doc.docType, ing);
  return _runPdfExtract(provider, key, _docExtractPrompt(doc.docType, ing), doc);
}

// Gemini PDF call — same endpoint as callGeminiAPI but with an inline_data
// PDF part and JSON response mode.
async function callGeminiExtract(key, prompt, base64, mimeType) {
  if (typeof flMemberAiAllowed === 'function' && !flMemberAiAllowed()) throw new Error((typeof flMemberAiOffWhy === 'function' ? flMemberAiOffWhy() : flMsg('ui.ai.tools.member_off', null, "The workspace owner has turned off the AI assistant for members of this workspace.")));
  const body = {
    contents: [{ role: 'user', parts: [
      { text: prompt },
      { inline_data: { mime_type: mimeType || 'application/pdf', data: base64 } },
    ] }],
    // Gemini 2.5 models "think" before answering, and those thinking tokens count
    // against maxOutputTokens — at 1024 the pro model's reasoning starved the JSON
    // and it came back truncated ("could not parse extracted JSON"). Give a roomy
    // budget AND cap thinking (thinkingBudget 512 is valid for both pro [min 128]
    // and flash [0–24576]) so there's always plenty left for the structured output.
    generationConfig: {
      temperature: 0,
      maxOutputTokens: 8192,
      responseMimeType: 'application/json',
      thinkingConfig: { thinkingBudget: 512 },
    },
  };
  // Try the stronger `pro` model first; on a quota/rate-limit (429) or
  // model-availability (404) error, fall back to `flash` so extraction still
  // works (just a bit less capable) instead of failing outright.
  const _call = async (model) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const err = new Error(errJson?.error?.message || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error(flMsg('ui.docext.err_no_gemini_response', null, "No response from Gemini."));
    return text;
  };
  const extractModel = (typeof GEMINI_EXTRACT_MODEL !== 'undefined') ? GEMINI_EXTRACT_MODEL : GEMINI_MODEL;
  try {
    return await _call(extractModel);
  } catch (e) {
    const transient = e && (e.status === 429 || e.status === 404 || e.status === 503);
    if (extractModel !== GEMINI_MODEL && transient) {
      console.warn('[doc-extract] ' + extractModel + ' failed (' + (e.status || '?') + ') — retrying with ' + GEMINI_MODEL);
      return await _call(GEMINI_MODEL);   // graceful fallback to flash
    }
    throw e;
  }
}

// Claude PDF call — document content block + a JSON-only instruction. Mirrors
// callClaudeAPI's auth/headers (incl. direct-browser-access).
// No temperature (current Claude models refuse it); thinking is always on and
// counts against max_tokens, so the budget is roomy (CLAUDE_MAX_TOKENS).
async function callClaudeExtract(key, prompt, base64, mimeType) {
  if (typeof flMemberAiAllowed === 'function' && !flMemberAiAllowed()) throw new Error((typeof flMemberAiOffWhy === 'function' ? flMemberAiOffWhy() : flMsg('ui.ai.tools.member_off', null, "The workspace owner has turned off the AI assistant for members of this workspace.")));
  const model = (typeof CLAUDE_MODEL !== 'undefined') ? CLAUDE_MODEL : 'claude-opus-5-5';
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify({
      model, max_tokens: (typeof CLAUDE_MAX_TOKENS !== 'undefined') ? CLAUDE_MAX_TOKENS : 16000,
      system: 'You extract structured data from documents and reply with ONLY a JSON object — no prose, no code fences.',
      messages: [{ role: 'user', content: [
        { type: 'document', source: { type: 'base64', media_type: mimeType || 'application/pdf', data: base64 } },
        { type: 'text', text: prompt },
      ] }],
    }),
  });
  if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error(e?.error?.message || `HTTP ${res.status}`); }
  const data = await res.json();
  const text = (data?.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
  if (!text) throw new Error(data?.stop_reason === 'refusal' ? flMsg('ui.docext.err_claude_declined', null, "Claude declined to read this document.") : flMsg('ui.docext.err_no_claude_response', null, "No response from Claude."));
  return text;
}

// Shared PDF-extraction dispatch: Gemini + Claude support document input; Groq
// does not. Returns parsed JSON. (Callers handle the "mock" provider + prompt.)
async function _runPdfExtract(provider, key, prompt, doc) {
  const base64 = await docBlobAsBase64(doc);
  if (!base64) throw new Error(flMsg('ui.docext.err_no_file_data', null, "Document has no file data."));
  const mime = doc.type || 'application/pdf';
  let text;
  if (provider === 'gemini') text = await callGeminiExtract(key, prompt, base64, mime);
  else if (provider === 'claude') text = await callClaudeExtract(key, prompt, base64, mime);
  else throw new Error(flMsg('ui.docext.err_pdf_provider', null, "PDF extraction needs a Gemini or Claude API key (Groq has no PDF support)."));
  return _parseExtractJson(text);
}

// Return the first BALANCED {...} object from a string — a brace-depth scan that
// ignores braces inside strings — or null if it never closes. Robust to a stray
// trailing brace, trailing prose, or extra output after the object, which the
// naive first-"{" / last-"}" slice turns into invalid, unbalanced JSON. (A real
// SDS extraction — density/pH/etc, all present — was being discarded because the
// model appended one stray "}", giving 1 open + 2 close braces.)
function _firstBalancedJsonObject(s) {
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return s.slice(start, i + 1); }
  }
  return null;   // never balanced → genuinely truncated
}

function _parseExtractJson(text) {
  let t = String(text || '').trim();
  if (!t) throw new Error(flMsg('ui.docext.err_empty_model_response', null, "The model returned an empty response — try again."));
  // Strip ```json fences if the model added them despite JSON mode.
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  // Try, in order: the first balanced object (drops stray trailing junk), the
  // legacy first-"{"/last-"}" slice, then the raw text. Only fail if ALL fail —
  // i.e. the response is genuinely truncated/unparseable, not just brace-messy.
  const candidates = [];
  const balanced = _firstBalancedJsonObject(t);
  if (balanced) candidates.push(balanced);
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) candidates.push(t.slice(a, b + 1));
  candidates.push(t);
  for (const c of candidates) {
    try { return JSON.parse(c); } catch (_) { /* try the next candidate */ }
  }
  console.warn('[doc-extract] unparseable model output:', t.slice(0, 300));
  throw new Error(flMsg('ui.docext.err_incomplete_response', null, "Could not read the document — the AI response was incomplete. Try again, or use a Claude key for tougher PDFs."));
}

// Mock extraction — canned, plausible fields per docType so the flow is
// testable with key = "mock" (no network, no tokens).
function _docExtractMock(docType, ing) {
  const name = ing.name || 'material';
  if (docType === 'PDS') return { casNumber: '64-17-5', density: 1.05, appearance: 'Clear liquid', pH: 6.8, viscosity: '120 cP', solidsPct: 45, flashPoint: '38 °C', effectiveDate: '2025-03-01', version: '2.1' };
  if (docType === 'COA') return { lotNumber: 'LOT-MOCK-2026-001', assayPct: 99.4, appearance: `White powder (${name})`, color: 'White', effectiveDate: '2026-01-10', expiryDate: '2028-01-10' };
  return { summary: `Mock summary for ${name}.`, effectiveDate: '2025-06-01' };
}

// ============================================================
// SDS → GHS extraction (Pro)
// ------------------------------------------------------------
// Reads the uploaded SDS PDF and merges GHS pictograms / H-codes / P-codes
// into ing.safety via the SAME _mergeSafetyIntoIngredient path the PubChem
// lookup uses — so the two sources converge and user-added codes survive.
// Complements PubChem: this wins for mixtures / proprietary products that
// aren't in PubChem (the SDS is then the only structured source).
// ============================================================

// Button shown in the Safety pane next to "Lookup (PubChem)".
function _sdsExtractBtnHtml(ing, sdsList) {
  const n = (sdsList || []).length;
  const canExtract = (typeof hasFeature === 'function') && hasFeature('docs.extract');
  if (!canExtract) {
    return `<button class="btn btn-secondary btn-sm" style="opacity:0.7" onclick="docProUpsell()" title="${flMsg('ui.docext.sds_pro_title', null, "Reading GHS from your SDS is a Pro feature")}">${flMsg('ui.docext.sds_btn_pro', null, "Extract from SDS ✦ Pro")}</button>`;
  }
  return `<button class="btn btn-secondary btn-sm" onclick="extractSdsGhs('${ing.id}')" ${n ? 'title="' + flMsg('ui.docext.sds_extract_title', null, "Read GHS hazards from the attached SDS PDF") + '"' : 'disabled title="' + flMsg('ui.docext.sds_attach_title', null, "Attach an SDS PDF first") + '"'}>${flMsg('ui.docext.sds_btn', null, "Extract from SDS")}</button>`;
}

function _sdsGhsPrompt(ing) {
  return [
    `Extract the GHS hazard classification from the attached Safety Data Sheet (PDF) for "${ing.name || ''}".`,
    `Return ONLY JSON: {"cas": string|null, "signalWord": "Danger"|"Warning"|null, "ghsCodes": ["GHS02", ...], "hCodes": ["H225", ...], "pCodes": ["P210", ...], "revisionDate": "YYYY-MM-DD"|null, "version": string|null}.`,
    `H-codes start with H, P-codes with P, pictograms are GHS01–GHS09. revisionDate/version come from the SDS header (revision/issue date + revision number). Empty arrays / null where absent.`,
    // Older / consumer SDSs often spell the hazard statement out in WORDS and never print the H/P number.
    // Mapping the standard GHS phrase back to its official code is transcription, not invention — do it.
    `Use codes exactly as printed when the SDS prints them. When a hazard or precautionary statement is written out in WORDS but its code number is NOT printed, map the standard GHS phrase to its official code — these standard phrases ARE the codes. Examples: "Causes serious eye irritation" → H319; "Causes eye irritation" → H320; "Causes skin irritation" → H315; "Highly flammable liquid and vapour" → H225; "Harmful if swallowed" → H302; "Keep out of reach of children" → P102; "IF IN EYES: rinse cautiously with water for several minutes" → P305+P351+P338.`,
    `Only output a hazard the SDS actually states (as a code OR its standard wording). Do NOT infer, upgrade, or invent a classification the SDS does not state, and do NOT add a pictogram the SDS doesn't warrant (e.g. Eye Irritation Category 2B carries a signal word + H320 but NO pictogram).`,
  ].join('\n');
}

function _sdsGhsMock(ing) {
  return { cas: '64-17-5', signalWord: 'Danger', ghsCodes: ['GHS02', 'GHS07'], hCodes: ['H225', 'H319'], pCodes: ['P210', 'P305'], revisionDate: '2024-11-15', version: '4.0' };
}

// Map the model's raw {ghsCodes,hCodes,pCodes} to the res shape that
// _mergeSafetyIntoIngredient expects (pictogram KEYS + canonical codes).
function _sdsGhsToSafetyRes(raw) {
  const pics = (raw.ghsCodes || [])
    .map(c => (typeof GHS_CODE_TO_KEY !== 'undefined' ? GHS_CODE_TO_KEY[String(c).trim().toUpperCase()] : null))
    .filter(Boolean);
  const norm = (arr, re) => [...new Set((arr || []).map(x => String(x).trim().toUpperCase()).filter(x => re.test(x)))];
  return {
    pictograms: [...new Set(pics)],
    hazardStatements: norm(raw.hCodes, /^H\d{3}/),
    precautionaryStatements: norm(raw.pCodes, /^P\d{3}/),
    source: 'sds',
    updatedAt: new Date().toISOString(),
  };
}

async function _callSdsGhs(provider, key, doc, ing) {
  if (provider === 'mock') return _sdsGhsMock(ing);
  return _runPdfExtract(provider, key, _sdsGhsPrompt(ing), doc);
}

async function extractSdsGhs(ingredientId) {
  if (typeof hasFeature === 'function' && !hasFeature('docs.extract')) {
    if (typeof docProUpsell === 'function') docProUpsell();
    return;
  }
  const ing = db.ingredients.find(i => i.id === ingredientId);
  if (!ing) return;
  const sds = (ing.documents || []).filter(d => d.docType === 'SDS');
  if (!sds.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.doc-extract.message.toast.f252c1048e", { defaultValue: "Attach an SDS PDF first." }) : ('Attach an SDS PDF first.'))); return; }
  const ap = _aiKeyAndProvider();
  if (!ap) return;
  const { key, provider } = ap;
  if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.doc-extract.message.toast.dd6815ed2d", { defaultValue: "Reading SDS…" }) : ('Reading SDS…')), 'info');

  const doc = sds[sds.length - 1]; // most recently attached
  let raw;
  try { raw = await _callSdsGhs(provider, key, doc, ing); }
  catch (e) { if (typeof toast === 'function') toast(flMsg('ui.docext.toast_sds_failed', null, "SDS extraction failed: ") + (e?.message || e)); return; }

  const res = _sdsGhsToSafetyRes(raw);
  const stats = (typeof _mergeSafetyIntoIngredient === 'function') ? _mergeSafetyIntoIngredient(ing, res) : null;
  if (raw.cas && !ing.cas) ing.cas = String(raw.cas).trim();
  // Auto-fill the SDS revision date → effectiveDate + version (empty fields only).
  _applyExtractedDates(doc, raw);
  doc.extractedFields = { signalWord: raw.signalWord || null, pictograms: res.pictograms, hCodes: res.hazardStatements, pCodes: res.precautionaryStatements, _extractedAt: new Date().toISOString(), _provider: provider };
  _docPersistIngredient(ing);   // persist + sync the merged safety / CAS / extracted fields

  const msg = (stats && typeof _safetyMergeMessage === 'function') ? _safetyMergeMessage(stats) : flMsg('ui.docext.toast_sds_read', null, "SDS read.");
  if (typeof toast === 'function') toast(msg + (raw.signalWord ? flMsg('ui.docext.signal_word_suffix', { p0: raw.signalWord }, " · Signal word: {{p0}}") : ''), 'info');
  // Refresh whichever Safety view is on screen.
  if (document.getElementById('modal-safety-pane') && typeof _refreshModalSafetyPane === 'function') _refreshModalSafetyPane(ingredientId);
  else if (document.getElementById('ing-tabs') && typeof renderIngredientDetail === 'function') { try { renderIngredientDetail(ingredientId); } catch (e) {} }
}

// ============================================================
// Review + apply UI
// ============================================================

function _docExtractReviewModal(ingredientId, docId, fields) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  const doc = ing && (ing.documents || []).find(d => d.id === docId);
  if (!ing || !doc) return;
  const spec = _docExtractSpec(doc.docType);
  // 4-column grid: checkbox | field | value | applies-to. Explicit overrides
  // because the global `label {}` rule uppercases + mutes text by default.
  const GRID = 'grid-template-columns:20px 150px 1fr auto;gap:12px;align-items:center';
  const RESET = 'text-transform:none;letter-spacing:normal;font-weight:400;color:var(--text)';
  const header = `<div style="display:grid;${GRID};padding:0 10px 2px;font-size:10.5px;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);font-weight:600">
      <span></span><span>${flMsg('ui.docext.col_field', null, "Field")}</span><span>${flMsg('ui.col.value', null, "Value")}</span><span style="text-align:right">${flMsg('ui.docext.col_applies_to', null, "Applies to")}</span>
    </div>`;
  const rows = spec.filter(f => f.key in fields).map(f => {
    const v = fields[f.key];
    const target = f.apply === 'cas' ? flMsg('ui.docext.target_cas', null, "CAS field") : f.apply === 'density' ? flMsg('ui.docext.target_density', null, "Density field") : flMsg('ui.docext.target_custom', { p0: esc(f.label) }, "Custom field \"{{p0}}\"");
    return `<label style="display:grid;${GRID};${RESET};padding:8px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;cursor:pointer">
      <input type="checkbox" id="dx-${f.key}" checked style="margin:0;width:15px;height:15px" />
      <span style="font-weight:600">${esc(f.label)}</span>
      <span style="word-break:break-word">${esc(String(v))}</span>
      <span style="font-size:11px;color:var(--text-muted);white-space:nowrap;text-align:right"><span class="fl-ar fl-ar-e"></span> ${target}</span>
    </label>`;
  }).join('');
  const body = `
    <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px">
      ${flMsg('ui.docext.review_extracted_from', { p0: `<strong>${esc(doc.filename)}</strong>`, p1: doc.extractedFields?._provider ? flMsg('ui.docext.review_via_provider', { p0: esc(doc.extractedFields._provider) }, " via {{p0}}") : '' }, "Extracted from {{p0}}{{p1}}.")}
      ${flMsg('ui.docext.review_instructions', { p0: esc(ing.name) }, "Review and choose which to apply to <strong>{{p0}}</strong>. Values are also saved on the document.")}
    </div>
    ${header}
    <div style="display:flex;flex-direction:column;gap:6px">${rows}</div>`;
  showModal(flMsg('ui.docext.review_title', { p0: DOC_TYPES[doc.docType]?.abbr || 'DOC' }, "Extracted fields — {{p0}}"), body,
    () => applyExtractedFields(ingredientId, docId), true, null, flMsg('ui.docext.apply_selected', null, "Apply selected"));
}

function applyExtractedFields(ingredientId, docId) {
  const ing = db.ingredients.find(i => i.id === ingredientId);
  const doc = ing && (ing.documents || []).find(d => d.id === docId);
  if (!ing || !doc) return;
  const spec = _docExtractSpec(doc.docType);
  const ef = doc.extractedFields || {};
  let applied = 0;
  spec.forEach(f => {
    const cb = document.getElementById('dx-' + f.key);
    if (!cb || !cb.checked) return;
    const v = ef[f.key];
    if (v === null || v === undefined || String(v).trim() === '') return;
    if (f.apply === 'cas') { ing.cas = String(v); applied++; }
    else if (f.apply === 'density') { const n = Number(v); if (isFinite(n)) { ing.density = n; ing.densityUnit = ing.densityUnit || 'g/mL'; applied++; } }
    else {
      // Write to the VISIBLE Custom Fields collection (rendered on the
      // Overview tab), upserting by name. ing.attributes is not surfaced.
      ing.customFields = ing.customFields || [];
      const prov = flMsg('ui.docext.extracted_provenance', { p0: doc.docType, p1: doc.filename }, "Extracted from {{p0}} ({{p1}})");
      const existing = ing.customFields.find(c => c.name === f.label);
      if (existing) { existing.value = String(v); existing.info = prov; }
      else ing.customFields.push({ name: f.label, value: String(v), info: prov });
      applied++;
    }
  });
  _docPersistIngredient(ing);   // persist + sync extracted CAS/density/fields
  if (typeof toast === 'function') toast(flMsg('ui.docext.toast_applied', { p0: applied, p1: ing.name }, "Applied {{p0}} field(s) to {{p1}}."), 'info');
  // Refresh any open Documents panes + the detail view if showing this ingredient.
  if (typeof _refreshModalDocumentsPane === 'function') _refreshModalDocumentsPane(ingredientId);
  if (typeof renderIngredientDetail === 'function' && document.getElementById('ing-tabs')) {
    try { renderIngredientDetail(ingredientId); } catch (e) {}
  }
}
