var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// GEMINI AI INTEGRATION
// ============================================================
const GEMINI_KEY_STORAGE = 'formlab_gemini_key';
// Equivalent to the @google/genai SDK's
//   ai.models.generateContent({ model: GEMINI_MODEL, ... })
// but called over plain REST so TTLab stays bundler-free (no npm/require).
// Model history on the public v1beta API: Google RETIRES pinned model ids on a
// rolling basis — gemini-1.5-flash → gemini-2.0-flash → gemini-2.5-flash have
// each returned 404 "model is no longer available" (2.5-flash confirmed 404 on
// 2026-07-09, even while still listed by the models endpoint — the list lags).
// So we point at the ROLLING ALIASES, which Google keeps mapped to the current
// GA model and which therefore survive every future retirement:
//   gemini-flash-latest  → current GA flash   (fast, generous free quota)
//   gemini-pro-latest    → current GA pro      (stronger; used for extraction)
// If an alias ever errors, _GEMINI_FALLBACKS below is retried in order.
const GEMINI_MODEL = 'gemini-flash-latest';
// Document EXTRACTION (SDS/CoA/PDS PDFs) uses the stronger `pro` model — it's far
// better at dense, multi-column, table-heavy documents than `flash`. The chat
// assistant stays on `flash` (fast + generous quota). Pro's free-tier rate limit
// is tighter, so callGeminiExtract falls back to GEMINI_MODEL on a quota/avail
// error so an extraction never fails outright when flash would have worked.
const GEMINI_EXTRACT_MODEL = 'gemini-pro-latest';
// Retry chain if the primary model 404s / reports "no longer available" (a
// retirement that outran the alias, or a transient availability blip). Tried in
// order after the requested model; de-duped against it at call time.
const _GEMINI_FALLBACKS = ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.0-flash'];

// Groq Cloud — OpenAI-compatible, free-tier API. Keys start with "gsk_".
// Used as a no-billing alternative to Gemini: paste a Groq key instead and
// the assistant routes to Groq automatically (see _aiProviderForKey).
// NOTE: Groq periodically DECOMMISSIONS models (like Google retires Gemini).
// This id is current as of 2026-07; if it 400s with "model_decommissioned",
// _GROQ_FALLBACKS is retried. Check https://console.groq.com/docs/models for the
// live list. (Unverifiable here without a Groq key — errors surface clearly.)
const GROQ_MODEL = 'llama-3.3-70b-versatile';
const _GROQ_FALLBACKS = ['llama-3.1-8b-instant'];

// Anthropic Claude — keys start with "sk-ant-". Called directly from the
// browser using the anthropic-dangerous-direct-browser-access header (which
// opts the request into CORS). Opus 5.5 (2026-10): the current Opus. Its
// thinking is always on (depth set by CLAUDE_EFFORT, never `thinking` or
// `temperature`; both are refused with a 400), and thinking tokens count
// against max_tokens, so Claude gets its own, larger output budget. On a
// "model not found" (a future retirement) we step down the fallback list,
// which must take the same request shape (effort, no sampling settings).
const CLAUDE_MODEL = 'claude-opus-5-5';
const _CLAUDE_FALLBACKS = ['claude-sonnet-5-5'];
const CLAUDE_EFFORT = 'medium';
const CLAUDE_MAX_TOKENS_STREAM = 32000;
const CLAUDE_MAX_TOKENS = 16000;        // non-streaming: stays under HTTP timeouts
// Server-side refusal fallback: if a safety check declines a request, the API
// re-runs it on a model that answers, inside the same call. Dropped (once) if
// the account refuses the beta.
const CLAUDE_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

// The assistant's system prompt puts this marker after its fixed instructions
// and before the per-question data. Claude caches the part before it (repeat
// questions pay ~10% for it); callAiAPI strips it for every other provider.
const AI_PROMPT_CACHE_BREAK = '\n<!--fl-cache-break-->\n';
let _aiCurrentQuery = '';
function _aiPromptHas(query, ...terms) {
  const q = String(query !== undefined ? query : (_aiCurrentQuery || '')).toLowerCase();
  return !q || terms.some(t => q.includes(t));
}
function _aiIsGreeting(query) {
  const q = String(query || '').trim();
  return /^(hi|hello|hey|yo|howdy|good\s+(morning|afternoon|evening)|thanks?|thank\s+you|thx|ty|ok|okay|got\s+it|cool|great|nice|bye|goodbye|who\s+are\s+you|what\s+can\s+you\s+do|help)[\s!.,?]*$/i.test(q);
}
function _aiIsHowTo(query) {
  const q = String(query || '').trim().toLowerCase();
  return /^(how\s+(do|can|to)|where\s+(is|are|do|can)|can\s+i\b|what\s+(does|is\s+the\s+difference|are\s+the\s+tabs))/i.test(q);
}

// Max output tokens per answer. 1536 was too tight once write tools landed — a
// formula proposal (prose + a composition-array JSON block) could exceed it and
// get truncated mid-block, so the `formlab-action` fence never closed and the
// proposal couldn't be parsed into a confirm card. 4096 gives comfortable headroom
// for long answers AND action blocks. (_aiParseActions also fails gracefully if a
// block is still cut off.)
// 8192 (was 4096) — long structured answers (e.g. the Designer "Explain this
// model" read covers every output with drivers + diagnostics + next steps and
// was truncating mid-sentence). Used by Gemini and Groq; Claude thinks before
// answering and has its own budget (CLAUDE_MAX_TOKENS*).
const AI_MAX_OUTPUT_TOKENS = 8192;

// The key is kept per TTLab user on this device (18s): formlab_gemini_key:<user id>, so switching
// accounts swaps keys and nobody runs questions on someone else's key. Signed out (Free) uses the plain
// slot. Never synced: it stays in this browser. A key saved before 18s moves to the first user who reads it.
function _aiKeyUid() {
  try {
    const u = window.__pro && window.__pro.getCurrentUser ? window.__pro.getCurrentUser() : null;
    return (u && (u.userId || u.id)) || localStorage.getItem('fv_session_uid') || '';
  } catch (_) { return ''; }
}
function _aiKeySlot() { const uid = _aiKeyUid(); return uid ? GEMINI_KEY_STORAGE + ':' + uid : GEMINI_KEY_STORAGE; }
function getGeminiKey() {
  try {
    const slot = _aiKeySlot();
    let v = localStorage.getItem(slot) || '';
    if (!v && slot !== GEMINI_KEY_STORAGE) {
      const old = localStorage.getItem(GEMINI_KEY_STORAGE);
      if (old) { localStorage.setItem(slot, old); localStorage.removeItem(GEMINI_KEY_STORAGE); v = old; }
    }
    return v;
  } catch (_) { return ''; }
}

// Custom AI provider: an OpenAI-compatible endpoint the user configures in this
// browser. Stored per signed-in user with the same slot rule as the API key.
const AI_CUSTOM_CONFIG_STORAGE = 'formlab_ai_custom';
function _aiConfigSlot(base) { const uid = _aiKeyUid(); return uid ? base + ':' + uid : base; }
// Shared Base URL rule: absolute URL, https everywhere, http only on loopback, no
// query/fragment. Normalised to origin + pathname with trailing slashes dropped.
function _aiValidateBaseUrl(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return { ok: false, reason: 'ui.ai.custom.err_url_empty' };
  let u;
  try { u = new URL(s); } catch (_) { return { ok: false, reason: 'ui.ai.custom.err_url_invalid' }; }
  if (u.protocol === 'http:') {
    const h = String(u.hostname || '').toLowerCase();
    if (h !== 'localhost' && h !== '127.0.0.1' && h !== '[::1]' && h !== '::1') return { ok: false, reason: 'ui.ai.custom.err_url_http' };
  } else if (u.protocol !== 'https:') {
    return { ok: false, reason: 'ui.ai.custom.err_url_scheme' };
  }
  if (s.includes('?') || s.includes('#') || u.search || u.hash) return { ok: false, reason: 'ui.ai.custom.err_url_query' };
  return { ok: true, baseUrl: (u.origin + u.pathname).replace(/\/+$/, '') };
}
// Comma-separated model list (ASCII or full-width comma); blank items dropped.
function _aiParseModelList(raw) {
  return String(raw == null ? '' : raw).split(/[,，]/).map(s => s.trim()).filter(Boolean);
}
// One protocol group from the dialog: base URL and model go together or neither;
// a fallback list without its group is a mistake, not an empty config.
function _aiProviderGroupConfig(rawUrl, rawModel, rawFallback) {
  const url = String(rawUrl == null ? '' : rawUrl).trim();
  const model = String(rawModel == null ? '' : rawModel).trim();
  const fallbackModels = _aiParseModelList(rawFallback);
  if (!url && !model) {
    if (fallbackModels.length) return { ok: false, field: 'fallback', reason: 'ui.ai.custom.err_fallback_no_group' };
    return { ok: true, value: null };
  }
  if (!url || !model) return { ok: false, field: url ? 'model' : 'url', reason: 'ui.ai.custom.err_group_partial' };
  const v = _aiValidateBaseUrl(url);
  if (!v.ok) return { ok: false, field: 'url', reason: v.reason };
  return { ok: true, value: { baseUrl: v.baseUrl, model, fallbackModels } };
}
// A stored config that fails validation reads as "not configured": a half-written
// slot must never send workspace data to a host the user did not confirm.
function _aiReadProviderConfig(slot) {
  try {
    const raw = localStorage.getItem(slot);
    if (!raw) return null;
    const o = JSON.parse(raw);
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    const v = _aiValidateBaseUrl(o.baseUrl);
    if (!v.ok) return null;
    const model = typeof o.model === 'string' ? o.model.trim() : '';
    if (!model) return null;
    const fallbackModels = [];
    if (o.fallbackModels !== undefined) {
      if (!Array.isArray(o.fallbackModels)) return null;
      for (const m of o.fallbackModels) {
        if (typeof m !== 'string' || !m.trim()) return null;
        fallbackModels.push(m.trim());
      }
    }
    return { baseUrl: v.baseUrl, model, fallbackModels };
  } catch (_) { return null; }
}
function _aiWriteProviderConfig(base, value) {
  try {
    if (value) localStorage.setItem(_aiConfigSlot(base), JSON.stringify(value));
    else localStorage.removeItem(_aiConfigSlot(base));
  } catch (_) {}
}
function _aiCustomEndpoint(baseUrl) { return /\/chat\/completions$/.test(baseUrl) ? baseUrl : baseUrl + '/chat/completions'; }
function _aiCustomConfig() {
  const c = _aiReadProviderConfig(_aiConfigSlot(AI_CUSTOM_CONFIG_STORAGE));
  if (!c) return null;
  return { baseUrl: c.baseUrl, model: c.model, fallbackModels: c.fallbackModels, endpoint: _aiCustomEndpoint(c.baseUrl) };
}

// ---- Custom provider dialog: mask, in-place validation, save/clear ----
// The saved key echoes as dots; the box holds a stand-in of the same length, never the key itself.
function _aiKeyMask(k) { return k ? '\u2063'.repeat(Math.min(String(k).length, 48)) : ''; }
// English fallbacks for the validation reasons (same text as the ui.ai.custom.err_* entries).
const _AI_CFG_FIELD_ERR = {
  'ui.ai.custom.err_group_partial': 'Fill in both the base URL and the model, or leave both empty.',
  'ui.ai.custom.err_fallback_no_group': 'Fill in a base URL and model before listing fallback models.',
  'ui.ai.custom.err_url_empty': 'Enter a base URL.',
  'ui.ai.custom.err_url_invalid': 'Enter a valid absolute URL.',
  'ui.ai.custom.err_url_http': 'Plain http is allowed only for localhost, 127.0.0.1 or [::1].',
  'ui.ai.custom.err_url_scheme': 'Use https (http is allowed only for localhost, 127.0.0.1 or [::1]).',
  'ui.ai.custom.err_url_query': 'Remove the query string or fragment from the base URL.',
};
function _aiCfgClearFieldErrors() {
  ['url', 'model', 'fallback'].forEach((name) => {
    const err = document.getElementById('ai-cfg-openai-' + name + '-err');
    if (err) { err.textContent = ''; err.style.display = 'none'; }
    const inp = document.getElementById('ai-cfg-openai-' + name);
    if (inp && inp.style && typeof inp.style.removeProperty === 'function') inp.style.removeProperty('border-color');
  });
}
function _aiCfgSetFieldError(field, reason) {
  const err = document.getElementById('ai-cfg-openai-' + field + '-err');
  if (err) { err.textContent = flMsg(reason, null, _AI_CFG_FIELD_ERR[reason] || ''); err.style.display = 'block'; }
  const inp = document.getElementById('ai-cfg-openai-' + field);
  if (inp) {
    if (inp.style && typeof inp.style.setProperty === 'function') inp.style.setProperty('border-color', '#dc2626', 'important');
    if (typeof inp.focus === 'function') inp.focus();
  }
}
function closeAiProviderConfigModal() {
  const el = document.getElementById('ai-cfg-modal');
  if (el && typeof el.remove === 'function') el.remove();
}
// Save the OpenAI-compatible group + API key; a validation error stays in the dialog and
// writes nothing (neither the config slot nor the key slot changes).
function saveAiProviderConfig() {
  const urlEl = document.getElementById('ai-cfg-openai-url');
  const modelEl = document.getElementById('ai-cfg-openai-model');
  const fbEl = document.getElementById('ai-cfg-openai-fallback');
  const keyEl = document.getElementById('ai-cfg-key');
  _aiCfgClearFieldErrors();
  const g = _aiProviderGroupConfig(urlEl ? urlEl.value : '', modelEl ? modelEl.value : '', fbEl ? fbEl.value : '');
  if (!g.ok) { _aiCfgSetFieldError(g.field, g.reason); return; }
  _aiWriteProviderConfig(AI_CUSTOM_CONFIG_STORAGE, g.value);
  const cur = getGeminiKey();
  const kv = String(keyEl && keyEl.value != null ? keyEl.value : '').trim();
  try {
    if (cur && kv === _aiKeyMask(cur)) { /* mask unchanged: keep the saved key */ }
    else if (kv) localStorage.setItem(_aiKeySlot(), kv);
    else localStorage.removeItem(_aiKeySlot());
  } catch (_) {}
  showGeminiMsg(flMsg('ui.ai.custom.saved', null, "Custom provider settings saved."), false);
  closeAiProviderConfigModal();
  if (typeof openAiDrawer === 'function' && document.getElementById('ai-drawer')) openAiDrawer();
}
// Clearing removes the custom endpoint config only; the API key stays in its own slot.
function clearAiProviderConfig() {
  _aiCfgClearFieldErrors();
  _aiWriteProviderConfig(AI_CUSTOM_CONFIG_STORAGE, null);
  showGeminiMsg(flMsg('ui.ai.custom.cleared', null, "Custom provider settings cleared."), false);
  closeAiProviderConfigModal();
  if (typeof openAiDrawer === 'function' && document.getElementById('ai-drawer')) openAiDrawer();
}
// Multi-field dialog (promptModal is single-input and an upstream mirror). Groups are checked
// on save; the API key echoes as dots and can't be copied, cut, dragged or read back.
function openAiProviderConfigModal() {
  closeAiProviderConfigModal();
  const cur = _aiCustomConfig();
  const curKey = getGeminiKey();
  const inpStyle = 'width:100%;padding:9px 12px;border:1px solid var(--border);border-radius:10px;font-size:13.5px';
  const lblStyle = 'display:block;font-size:12px;font-weight:600;color:var(--text-muted);margin:10px 0 4px';
  const errStyle = 'display:none;font-size:12px;color:#dc2626;margin-top:4px';
  const noteStyle = 'font-size:12px;line-height:1.55;color:var(--text-muted);margin-top:8px';
  const field = (name, label, ph) => `<label style="${lblStyle}" for="ai-cfg-openai-${name}">${label}</label>
        <input id="ai-cfg-openai-${name}" autocomplete="off" spellcheck="false" placeholder="${ph}" style="${inpStyle}" oninput="_aiCfgClearFieldErrors()">
        <div id="ai-cfg-openai-${name}-err" role="alert" style="${errStyle}"></div>`;
  const el = document.createElement('div');
  el.className = 'modal-backdrop';
  el.id = 'ai-cfg-modal';
  el.innerHTML = `<div class="modal" style="max-width:560px" onclick="event.stopPropagation()">
      <div class="modal-header">
        <h3>${esc(flMsg('ui.ai.custom.title', null, "Custom AI provider"))}</h3>
        ${typeof flModalX === 'function' ? flModalX('closeAiProviderConfigModal()') : `<button class="btn btn-secondary btn-sm" onclick="closeAiProviderConfigModal()" aria-label="Close">✕</button>`}
      </div>
      <div class="modal-body">
        <div style="${noteStyle}">${esc(flMsg('ui.ai.custom.help', null, "Key routing: keys starting with gsk_ go to Groq, sk-ant- to Claude, and mock/demo/test use demo mode. Other keys go to the OpenAI-compatible endpoint below when configured, otherwise to Gemini. Settings stay in this browser, per signed-in user."))}</div>
        <div style="font-size:12.5px;font-weight:700;color:var(--text);margin:14px 0 2px">${esc(flMsg('ui.ai.custom.section_openai', null, "OpenAI-compatible endpoint"))}</div>
        ${field('url', esc(flMsg('ui.ai.custom.openai_url', null, "Base URL")), esc(flMsg('ui.ai.custom.openai_url_hint', null, "e.g. https://host/v1 or http://localhost:11434/v1")))}
        ${field('model', esc(flMsg('ui.ai.custom.openai_model', null, "Model")), '')}
        ${field('fallback', esc(flMsg('ui.ai.custom.openai_fallback', null, "Fallback models (optional, comma-separated)")), '')}
        <label style="${lblStyle}" for="ai-cfg-key">${esc(flMsg('ui.gem.api_key', null, "API key"))}</label>
        <input id="ai-cfg-key" type="password" autocomplete="new-password" spellcheck="false" data-lpignore="true" data-1p-ignore placeholder="${esc(flMsg('ui.gem.api_key', null, "API key"))}" style="${inpStyle}">
        <div style="${noteStyle}">${esc(flMsg('ui.ai.custom.api_key_hint', null, "The saved key shows as dots; leave the dots unchanged to keep it. A placeholder works for local endpoints without auth."))}</div>
      </div>
      <div class="modal-footer" style="display:flex;align-items:center;gap:8px">
        <button class="btn btn-secondary" id="ai-cfg-clear-btn" style="margin-right:auto" ${cur ? '' : 'disabled'} onclick="clearAiProviderConfig()">${esc(flMsg('ui.ai.custom.clear', null, "Clear custom settings"))}</button>
        <button class="btn btn-secondary" onclick="closeAiProviderConfigModal()">${esc(flMsg('ui.ai.custom.cancel', null, "Cancel"))}</button>
        <button class="btn btn-primary" id="ai-cfg-save-btn" onclick="saveAiProviderConfig()">${esc(flMsg('ui.ai.custom.save', null, "Save"))}</button>
      </div>
    </div>`;
  let downOnBackdrop = null;
  el.addEventListener('mousedown', (e) => { downOnBackdrop = e.target; });
  el.addEventListener('click', (e) => { if (e.target === el && downOnBackdrop === el) closeAiProviderConfigModal(); });
  document.body.appendChild(el);
  const setVal = (id, v) => { const i = el.querySelector('#' + id); if (i) i.value = v; };
  setVal('ai-cfg-openai-url', cur ? cur.baseUrl : '');
  setVal('ai-cfg-openai-model', cur ? cur.model : '');
  setVal('ai-cfg-openai-fallback', cur ? cur.fallbackModels.join(', ') : '');
  setVal('ai-cfg-key', _aiKeyMask(curKey));
  // secret (an API key): once typed it can't be copied, cut, dragged out or read back (no context menu either).
  const keyInput = el.querySelector('#ai-cfg-key');
  if (keyInput) ['copy', 'cut', 'dragstart', 'contextmenu'].forEach((t) => keyInput.addEventListener(t, (e) => e.preventDefault()));
  const first = el.querySelector('#ai-cfg-openai-url');
  if (first && !first.value) first.focus();
}

// Decide which backend a stored key targets, purely from its shape:
//   'mock'  → canned dev answers (mock/demo/test)
//   'groq'  → Groq Cloud       (keys begin "gsk_")
//   'claude'→ Anthropic Claude (keys begin "sk-ant-")
//   'custom'→ the user's OpenAI-compatible endpoint, when configured
//   'gemini'→ Google Gemini    (everything else, e.g. "AIza…")
function _aiProviderForKey(key) {
  const k = String(key || '').trim();
  if (_geminiIsMockKey(k)) return 'mock';
  if (/^gsk_/i.test(k)) return 'groq';
  if (/^sk-ant-/i.test(k)) return 'claude';
  if (_aiCustomConfig()) return 'custom';
  return 'gemini';
}

// Dev "mock mode": enter one of these as the API key to exercise the
// assistant UI with canned answers built from the real DB — no network,
// no tokens, no quota. Lets you (or any developer) demo/test without a
// working Gemini key.
const GEMINI_MOCK_KEYS = ['mock', 'demo', 'test'];
function _geminiIsMockKey(key) {
  return GEMINI_MOCK_KEYS.includes(String(key || '').trim().toLowerCase());
}

// Build a plausible canned answer from the live DB so the panel, markdown
// rendering and flow can be tested with zero API calls.
function _geminiMockAnswer(query) {
  const n = {
    projects:    (db.projects     || []).length,
    ingredients: (db.ingredients  || []).length,
    formulas:    (db.formulations || []).length,
    batches:     (db.batches      || []).length,
    samples:     (db.samples      || []).length,
    tests:       (db.testResults  || []).length,
  };
  // Loose keyword match against formula / ingredient names for a touch of
  // relevance (purely string match — no model).
  const q = String(query || '').toLowerCase();
  const hits = []
    .concat((db.formulations || []).filter(f => (f.name || '').toLowerCase().split(/\s+/).some(w => w && q.includes(w))).slice(0, 3).map(f => f.name))
    .concat((db.ingredients  || []).filter(i => (i.name || '').toLowerCase().split(/\s+/).some(w => w && q.includes(w))).slice(0, 3).map(i => i.name));
  const sample = (db.formulations || []).slice(0, 3).map(f => f.name || f.uid).filter(Boolean);
  return `**Mock (debug response)**

You asked "${esc(query)}"
Your database holds **${n.formulas}** formulas · **${n.ingredients}** ingredients · **${n.batches}** batches · **${n.samples}** samples · **${n.tests}** test reports across **${n.projects}** projects.
${hits.length ? `Possible matches: ${[...new Set(hits)].map(x => `\`${esc(x)}\``).join(', ')}.` : `Example formulas: ${sample.map(x => `\`${esc(x)}\``).join(', ') || flMsg('ui.gem.none_yet', null, "none yet")}.`}
${_geminiMockAction(query)}
Use an API key for real answers.`;
}

// In mock mode, if the question looks like a write request AND the user is on Pro,
// emit a sample formlab-action block so the confirm-card flow is testable offline.
function _geminiMockAction(query) {
  const q = String(query || '').toLowerCase();
  // List-nav mock (everyone): "list/show formulas [containing X] [in card view]" → open_list.
  if (/\b(list|show|filter|all)\b/.test(q) && /\bformulas?\b/.test(q) && /\b(contain|with|containing|having|list|filter|card|table|group|approved|status|all)\b/.test(q)) {
    const fields = { view: 'formulas' };
    if (/\bcard/.test(q)) fields.viewMode = 'cards';
    else if (/\bgroup/.test(q)) fields.viewMode = 'group';
    else if (/\btable/.test(q)) fields.viewMode = 'table';
    const cm = q.match(/\b(?:contain(?:ing|s)?|with|having)\s+([a-z0-9][a-z0-9()%.,\- ]{1,40}?)(?:\s+in\b|\s+as\b|\s+filtered\b|\s+formulas?\b|$)/i);
    if (cm) {
      // Resolve the term to a real ingredient (model would do this from context).
      const term = cm[1].trim().toLowerCase().replace(/^tio2$/, 'titanium');
      const ing = (db.ingredients || []).find(i => (i.name || '').toLowerCase().includes(term))
               || (db.ingredients || []).find(i => term.split(/\s+/).some(w => w.length >= 3 && (i.name || '').toLowerCase().includes(w)));
      if (ing) fields.contains = ing.uid;
    }
    return `\n\n\`\`\`formlab-action\n${JSON.stringify({ action: 'open_list', fields })}\n\`\`\`\n`;
  }
  // Navigation mock (everyone): "show/open/go to <type> <name>" → open_record.
  const nav = q.match(/\b(?:show|open|go to|display|pull up)\b.*?\b(formula|formulation|ingredient|batch|sample|test report|report|test|panel|method|equipment|project)\b\s+(.+)/i);
  if (nav) {
    const type = nav[1].toLowerCase().replace(/\s+/g, '');
    const name = String(query).slice(nav.index).replace(/.*?\b(formula|formulation|ingredient|batch|sample|test report|report|test|panel|method|equipment|project)\b\s+/i, '').replace(/\s+(composition|table|view|page|on (the )?(left|right)( screen)?)\b.*$/i, '').replace(/["'\\]/g, '').trim();
    return `\n\n\`\`\`formlab-action\n{"action":"open_record","fields":{"type":"${type}","query":"${name}"}}\n\`\`\`\n`;
  }
  // Analysis mock (Pro: ai.analysis) — emit a sample correlation/fit action.
  if (_aiCanAnalyze() && /\b(correlat|driver|drives|affect|influence|model|fit|regress|relationship|optim|best recipe|suggest|next experiment|recommend)\b/.test(q)) {
    const ings = (db.ingredients || []).slice(0, 2).map(i => i.name).filter(Boolean);
    const out = (db.parameters && db.parameters[0] && db.parameters[0].name) || 'Viscosity';
    if (/\b(optim|best recipe|maximi|minimi)\b/.test(q) && ings.length) {
      return `\n\n\`\`\`formlab-action\n{"action":"find_optimum","fields":{"inputs":${JSON.stringify(ings)},"targets":[{"output":"${out}","goal":"max"}],"model":"linear"}}\n\`\`\`\n`;
    }
    if (/\b(suggest|next experiment|recommend)\b/.test(q) && ings.length) {
      return `\n\n\`\`\`formlab-action\n{"action":"suggest_experiments","fields":{"inputs":${JSON.stringify(ings)},"output":"${out}","goal":"max","count":5,"model":"linear"}}\n\`\`\`\n`;
    }
    if (/\b(model|fit|regress|drive|driver|affect)\b/.test(q) && ings.length) {
      return `\n\n\`\`\`formlab-action\n{"action":"fit_model","fields":{"inputs":${JSON.stringify(ings)},"output":"${out}","model":"linear"}}\n\`\`\`\n`;
    }
    if (ings.length >= 2) {
      return `\n\n\`\`\`formlab-action\n{"action":"run_correlation","fields":{"variables":${JSON.stringify(ings)}}}\n\`\`\`\n`;
    }
  }
  if (!_aiCanWrite()) return '';
  const creating = /\b(add|create|new|make|register|set up)\b/.test(q);
  const nameMatch = String(query || '').match(/(?:called|named|name[d]?|:)\s*["']?([A-Za-z0-9][A-Za-z0-9 _\-]{1,39})/i);
  const name = (nameMatch && nameMatch[1].trim().replace(/["'\\]/g, '')) || '';
  if (creating && /\bproject\b/.test(q)) {
    return `\n\n\`\`\`formlab-action\n{"action":"create_project","fields":{"name":"${name || 'Demo Project'}","status":"Active"}}\n\`\`\`\n`;
  }
  if (creating && /\bingredient\b/.test(q)) {
    return `\n\n\`\`\`formlab-action\n{"action":"create_ingredient","fields":{"name":"${name || 'Demo Ingredient'}","supplier":"Mock Supplier","cost":{"value":42,"currency":"USD","unit":"kg"}}}\n\`\`\`\n`;
  }
  return '';
}

function promptGeminiKey() {
  // The saved key shows as dots, but the box holds a stand-in of the same length, never the key itself:
  // once entered it can't be read, copied or shared from here. Saving the stand-in unchanged keeps the key.
  const current = getGeminiKey();
  const mask = current ? '\u2063'.repeat(Math.min(current.length, 48)) : '';
  promptModal({
    title: flMsg('ui.gem.key_title', null, "AI API key"),
    message: current ? flMsg('ui.gem.key_replace', null, "A key is saved. Enter a new Gemini, Groq or Claude key to replace it, or leave blank to clear it.") : flMsg('ui.gem.key_new', null, "Paste a Gemini, Groq or Claude key. A free Gemini key comes from aistudio.google.com. The key stays in this browser and goes only to that provider."),
    defaultValue: mask,
    secret: true,
    placeholder: flMsg('ui.gem.api_key', null, "API key"),
    confirmLabel: flMsg('ui.gem.save_key', null, "Save key"),
    required: false,
    onSubmit: (key) => {
      if (mask && key === mask) return;   // unchanged
      if (key) {
        localStorage.setItem(_aiKeySlot(), key);
        showGeminiMsg((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.call.5d8571f260", { defaultValue: "✓ API key saved." }) : ('✓ API key saved.')), false);
      } else {
        localStorage.removeItem(_aiKeySlot());
        showGeminiMsg((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.call.e2f742dbdb", { defaultValue: "API key cleared." }) : ('API key cleared.')), false);
      }
      // Re-render the drawer so the no-key note + input enabled-state refresh.
      if (typeof openAiDrawer === 'function' && document.getElementById('ai-drawer')) openAiDrawer();
    }
  });
}

// ---- Structured DB context for the prompt ----
// Pipe-delimited "tables" (a header row names the columns) so the model can do
// reliable cross-record analysis — enriched with the safety (GHS), regulatory,
// property, inventory, equipment and test-method data the old lean summary
// dropped. Empty cells are "-"; empty sections are skipped entirely. Provider-
// aware: Groq's tight ~12k tok/min free tier gets a leaner slice (fewer columns,
// fewer rows, no secondary sections); Gemini's ~1M window gets the lot.

// Join cells into one pipe-delimited row. Pipes inside a value become "/" so they
// can't break the column structure; newlines/runs of space are collapsed.
// An instrument's calibration for the EQUIPMENT table (22p, js/equipment-calibration.js).
function _aiCtxCal(e) {
  if (typeof eqCalStatus !== 'function') return '';
  const st = eqCalStatus(e);
  if (st.state === 'none') return '';
  return [st.state, st.due ? 'due ' + st.due : '', st.last ? 'last ' + st.last + (st.lastResult ? ' ' + st.lastResult : '') : '', st.interval ? 'every ' + st.interval + ' mo' : ''].filter(Boolean).join(' · ');
}
// The local day a record was added, from createdAt (records made before stamps existed have none).
function _aiAddedDay(r) {
  if (!r || !r.createdAt) return '';
  return flLocalDay(r.createdAt);
}
// "added / edited" as local days: one day when it was never edited after the day it was added. The prompt's
// "latest" and "today" rest on this column (Jun, 17 Dec).
function _aiActCell(r) {
  const a = _aiAddedDay(r);
  const e = (r && r.updatedAt) ? flLocalDay(r.updatedAt) : '';
  if (!a && !e) return '';
  if (!e || e === a) return a;
  return `${a || '?'} / ${e}`;
}
function _aiCtxRow(cells) {
  return cells.map(c => (c == null || c === '') ? '-'
    : String(c).replace(/\s*\|\s*/g, ' / ').replace(/\s+/g, ' ').trim()).join(' | ');
}

// A formula's theoretical parameters, COMPUTED (17n). They store only a formula
// — the value is always worked out — so the old line, which read p.value, was
// empty for every formula: the assistant had never seen an Energy, NV or Cost/kg.
// Same engine as the Params tab (_tpEvaluateAll over _tpBuildRows), with the
// unit and the ⚠ note the table shows, so "how many kcal?" has an answer and
// "why is it low?" has a reason. '' when there are none or the engine is absent.
function _aiCtxTheo(f, cap) {
  try {
    if (typeof _tpEvaluateAll !== 'function' || typeof _tpBuildRows !== 'function') return '';
    const params = (typeof _tpEffectiveParams === 'function') ? _tpEffectiveParams('formulation', f) : (f.theoreticalParameters || []);
    if (!params || !params.length) return '';
    const rows = _tpBuildRows(f.composition || []);
    const res = _tpEvaluateAll(params, rows);
    const fmt = (typeof _tpFmtValue === 'function') ? _tpFmtValue : (v => String(+v.toPrecision(4)));
    return params.filter(p => p && p.name).slice(0, cap || 10).map(p => {
      const r = res[p.id] || {};
      if (r.error) return `${p.name}=ERR (${r.error})`;
      if (r.needsDensity) return `${p.name}=— (${typeof flNeedsLead === 'function' ? flNeedsLead(r.needsDensity).toLowerCase() : 'needs a density'}: ${r.needsDensity.join(', ')})`;
      if (typeof r.value === 'string' && r.value) return `${p.name}="${r.value}"`;   // a condition's text (IF, 49v)
      if (r.held) return `${p.name}=— (a text result, held: some ingredient values it reads are missing)`;
      if (!Number.isFinite(r.value)) return `${p.name}=—`;
      let note = '';
      try { const m = (typeof _tpMissingNote === 'function') ? _tpMissingNote(_tpMissingInputs(p.formula, rows)) : null; if (m) note = ` (⚠ ${m.text})`; } catch (_) {}
      return `${p.name}=${fmt(r.value)}${p.unit ? ' ' + p.unit : ''}${note}`;
    }).join(', ');
  } catch (_) { return ''; }
}

// A formula's nutrition label as its Label tab shows it (62i): the serving, the US lines as declared, the EU energy
// and salt, the Contains line, and how many ingredients have no nutrition data. The assistant knew the tab existed
// but had no numbers, so "how much sodium per serving?" had no answer. Pro, like the tab: '' on Free, and '' for a
// formula with no food data. One line; the vitamins and minerals only when they are not zero.
function _aiCtxLabel(f) {
  try {
    if (typeof flNlCompute !== 'function' || typeof flNlHasFoodData !== 'function') return '';
    if (typeof hasFeature === 'function' && !hasFeature('formulations.nutritionLabel')) return '';
    if (!flNlHasFoodData(f)) return '';
    const c = flNlCompute(f);
    if (!c.ok) return c.why === 'density' ? 'no label yet (a row measured by volume needs a density)' : '';
    const sv = flNlServing(f), st = _nlSettings(f), lines = flNlLines(f, c);
    // Supplement Facts (36q): the panel a dietary supplement carries, its named ingredients, and the list under it.
    if (st.supp && typeof flNlSupplement === 'function') {
      const S = flNlSupplement(f, c), P = flNlSuppStatement(f);
      return `Supplement Facts per serving ${st.household || sv.amount + ' ' + sv.unit}${st.household ? ` (${sv.amount} ${sv.unit})` : ''}${st.servings ? `, ${st.servings} per container` : ''}${st.perDay ? `, ${st.perDay} servings a day (the panel adds Amount Per Day)` : ''}${st.population && typeof FL_NL_POPS !== 'undefined' ? `, for ${FL_NL_POPS[st.population].label.toLowerCase()} (% DV uses that group's Daily Values)` : ''}: `
        + (S.lines.map(l => `${l.label}${l.as ? ' ' + l.as : ''} ${l.text}${l.unit ? ' ' + l.unit : ''} (${l.pctText.replace('*', '') === '†' ? 'no DV' : l.pctText.replace('*', '') + ' DV'}${l.day ? `; per day ${l.day.text}${l.unit ? ' ' + l.unit : ''}${l.day.pct != null ? ', ' + l.day.pctText.replace('*', '') + ' DV' : ''}` : ''})`).concat(S.other.map(o => `${o.name} ${o.text} (named on the panel, no DV)`), (S.blends || []).map(b => `${b.name} ${b.text} (proprietary blend, no DV: ${b.parts.join(', ')})`)).join(', ') || 'nothing to declare yet')
        + (() => { const cl = S.lines.concat(S.other, S.blends || []).filter(l => l.claim); return cl.length ? ` · label claims (the panel prints the claim): ${cl.map(l => `${l.label || l.name} claim ${l.claim + ' ' + l.unit}, formulated ${+(+l.raw).toPrecision(4) + ' ' + l.unit}, overage ${l.overage >= 0 ? '+' : ''}${l.overage.toFixed(1)}%${l.overage < 0 ? ' ⚠ below claim' : ''}`).join('; ')}` : ''; })()
        + (() => { const sc = typeof flNlClaimStability === 'function' ? flNlClaimStability(f, S) : []; return sc.length ? ` · stability vs claim: ${sc.map(x => `${x.label} lowest ${x.lowest.pct}% of claim (${[x.lowest.day, x.lowest.cond].filter(Boolean).join(', ')}), latest ${x.latest.pct}%, ${x.n} readings${x.below ? ' ⚠ below claim' : ''}${(x.projections || []).map(p => `; projection ${p.cond || 'no condition'} (${p.n} readings, R² ${p.r2}, ${p.slopePerMonth}%/mo): ${x.target ? `at the ${x.target.months}-month shelf life ${p.atTarget}% of claim, lower 95% bound ${p.lowerAtTarget}%${p.verdict ? ' → ' + p.verdict : ''}` : 'no shelf life set'}${p.ciBelowAt != null ? `, bound below claim at ${p.ciBelowAt} mo from first reading` : ''}`).join('')}`).join('; ')}` : ''; })()
        + (P.text ? ` · ${P.head}: ${P.text}` : '') + (P.contains.length ? ` · contains: ${P.contains.join(', ')}` : '')
        + (c.noData.length ? ` · ⚠ ${c.noData.length} of ${c.rows} ingredients have no nutrition data (count as 0)` : '');
    }
    const xl = typeof flNlExtraLines === 'function' ? flNlExtraLines(f, c) : [];
    const us = lines.filter(l => !l.micro || l.declared > 0).concat(xl).map(l => `${l.label} ${l.text}${l.key === 'energy' ? '' : (typeof _nlUnit === 'function' ? _nlUnit(l) : l.unit)}${l.pct == null ? '' : ` (${l.pct}% DV)`}`).join(', ');
    const eu = flNlEu(f, c), er = k => (eu.rows.find(r => r.key === k) || {}).per;
    const s = flNlStatement(f);
    const serving = `${sv.amount} ${sv.unit}${sv.unit === 'mL' ? ` = ${+sv.g.toPrecision(4)} g` : ''}${st.household ? ` ("${st.household}")` : ''}${st.servings ? `, ${st.servings} per container` : ''}`;
    return `per serving ${serving}${st.serving == null ? ' [no serving set: 100 g assumed]' : ''}, FDA-rounded: ${us}`
      + ` · EU per ${eu.basis}: ${er('energy')}, salt ${er('salt')}`
      + (st.region === 'uk' && typeof flNlUkFop === 'function' ? (() => { const u = flNlUkFop(f, c); return ` · UK front-of-pack (each ${u.each}): ${u.items.map(x => `${x.label.toLowerCase()} ${x.text} ${x.level}`).join(', ')}`; })() : '')
      + (st.region === 'ca' && typeof flNlCa === 'function' ? (() => { const a = flNlCa(f, c); return ` · Canada: calories ${a.calories}, sodium ${(a.rows.find(r => r.key === 'sodium') || {}).text}${a.high.length ? `, front-of-package High in: ${a.high.map(k => ({ sat: 'saturated fat', sugar: 'sugars', sodium: 'sodium' })[k]).join(', ')}` : ', no High in symbol'}`; })() : '')
      + (st.region === 'anz' && typeof flNlAnz === 'function' ? (() => { const a = flNlAnz(f, c), r = k => (a.rows.find(x => x.key === k) || {}).portion; return ` · AU/NZ per serving ${a.portion}: ${r('energy')}, sodium ${r('sodium')}`; })() : '')
      + (c.yield ? ` · cooking yield ${c.yield}% (as sold)` : '')
      + (() => { try { const k = typeof flNlCost === 'function' ? flNlCost(f) : null; if (!k || !k.ok) return ''; return ` · ingredient cost ${_nlMoney(k.perServing, k.currency)} per serving${k.perContainer != null ? `, ${_nlMoney(k.perContainer, k.currency)} per container${k.pack ? ` (with ${_nlMoney(k.pack, k.currency)} packaging)` : ''}` : ''}${k.labor || k.overheadPct ? `, ${_nlMoney(k.perServingFull, k.currency)} per serving all in (${k.basis.join(', ')})` : ''}${k.price ? `, sell price ${_nlMoney(k.price.perServing, k.currency)} per serving, margin ${+k.price.marginPct.toFixed(1)}%` : ''}${k.unpriced.length ? ` (⚠ ${k.unpriced.length} rows unpriced, counted as 0)` : ''}`; } catch (_) { return ''; } })()
      + (s.contains.length ? ` · contains: ${s.contains.join(', ')}` : '')
      + (c.noData.length ? ` · ⚠ ${c.noData.length} of ${c.rows} ingredients have no nutrition data (count as 0)` : '')
      + (() => { const blank = lines.filter(l => (c.missing[l.key] || []).length >= c.withData).map(l => l.label); return blank.length ? ` · ⚠ no data on any ingredient (the 0 is a blank, not a zero): ${blank.join(', ')}` : ''; })()
      + (c.partial.length ? ` · calories partly from macros on ${c.partial.length}` : '');
  } catch (_) { return ''; }
}

// An ingredient's custom fields with their units ("protein=80 g/100g") — what
// theoretical parameters read as ing.<name>. A 0 is a value, not an absence.
function _aiCtxIngCustom(ing, cap) {
  const cf = (ing && ing.customFields || []).filter(c => c && c.name && c.value != null && String(c.value).trim() !== '');
  if (!cf.length) return '';
  const short = v => { const s = String(v).replace(/\s+/g, ' ').trim(); return s.length > 40 ? s.slice(0, 40) + '…' : s; };
  return cf.slice(0, cap || 10).map(c => `${c.name}=${short(c.value)}${c.unit ? ' ' + c.unit : ''}`).join(', ') + (cf.length > (cap || 10) ? ', …' : '');
}

// Per-entity test-result rollup for the AI context. The SAME rollup as Find by
// Results and smart search — it calls _resultArms (js/views/smart-search.js)
// rather than mirroring it, so the assistant's numbers cannot drift from the
// tool's again (they had: until 2026-09-21 `latest` here was one arbitrary
// replicate while search used the latest date's mean).
//
// Rule: every reading counts, each run condition is its own ARM, a point is a
// test DATE. Search answers a bare `pH` with the PRIMARY arm; the assistant is
// told every arm, labelled, so "how does it hold up at 40 °C?" has an answer.
// Returns one row per parameter × arm, primary first within a parameter:
//   [{ name, cond (label, '' when none), primary, unit, latest, mean, min, max,
//      n (dates), readings }]
function _aiResultRollup(tests) {
  if (!Array.isArray(tests) || !tests.length || typeof _resultArms !== 'function') return [];
  const out = [];
  _resultArms(tests).forEach((arms, name) => {
    arms.forEach((a, i) => {
      const label = a.cond ? ((typeof _condSummary === 'function' && _condSummary(a.m0)) || flCondKeyLabel(a.cond)) : '';
      out.push({ name, cond: label, primary: i === 0, arms: arms.length, unit: a.unit, ...(a.words ? { words: a.words } : {}),
        latest: a.latest, mean: a.mean, min: a.min, max: a.max, n: a.n, readings: a.readings });
    });
  });
  // Ranked scales, text results and distributions with no D50 (13s): they
  // have no number, so _resultArms skipped them and the assistant could not
  // say which formulas fail appearance or sit below HB.
  if (typeof _aiGradedArms === 'function') _aiGradedArms(tests).forEach(r => out.push(r));
  return out.sort((x, y) => x.name.localeCompare(y.name) || (y.primary - x.primary));
}
// Per parameter × run condition (no condition first): one point per test date
// — several readings → the lower-median grade / most frequent text (a tie to a
// failing one) — failing when any reading fails.
function _aiGradedArms(tests) {
  const by = new Map();
  (tests || []).forEach(t => {
    const day = flLocalDay(t.testDate || t.createdAt);
    (t.measurements || []).forEach(m => {
      const name = (m.parameter || '').trim(); if (!name) return;
      const type = (typeof flMeasType === 'function') ? flMeasType(m) : (m.type || 'scalar');
      const num = (typeof flMeasNum === 'function') ? flMeasNum(m).value : NaN;
      const bins = type === 'distribution' && !Number.isFinite(num) && Array.isArray(m.bins) && m.bins.length;
      if (type !== 'ordinal' && type !== 'categorical' && !bins) return;
      const label = bins ? m.bins.map(b => `${b.label} ${b.value}`).join(' · ') : String(m.value == null ? '' : m.value).trim();
      if (!label) return;
      const cond = typeof flReadingCondKey === 'function' ? flReadingCondKey(m, t) : '';
      const k = name + '\u0000' + cond;
      if (!by.has(k)) by.set(k, { name, cond, m0: m, kind: bins ? 'bins' : type, days: new Map() });
      const a = by.get(k);
      if (!a.days.has(day)) a.days.set(day, []);
      const r = type === 'ordinal' && typeof flMeasNum === 'function' ? flMeasNum(m, { ordinal: 'rank' }).value : NaN;
      a.days.get(day).push({ label, rank: Number.isFinite(r) ? r : null, scaleLen: Array.isArray(m.scale) ? m.scale.length : 0,
        pf: (typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : '' });
    });
  });
  const armsOf = new Map();
  by.forEach(a => { if (!armsOf.has(a.name)) armsOf.set(a.name, []); armsOf.get(a.name).push(a); });
  const out = [];
  armsOf.forEach(list => {
    list.sort((x, y) => ((x.cond ? 1 : 0) - (y.cond ? 1 : 0)) || (y.days.size - x.days.size) || x.cond.localeCompare(y.cond));
    list.forEach((a, i) => {
      const pts = [...a.days.keys()].sort().map(d => {
        const rs = a.days.get(d);
        let pick;
        if (a.kind === 'ordinal') { const rk = rs.filter(r => r.rank != null).sort((x, y) => x.rank - y.rank); pick = rk.length ? rk[Math.floor((rk.length - 1) / 2)] : rs[rs.length - 1]; }
        else if (a.kind === 'categorical') { const kf = r => r.label.toLowerCase(); const cnt = new Map(); rs.forEach(r => cnt.set(kf(r), (cnt.get(kf(r)) || 0) + 1)); const top = Math.max(...cnt.values()); const tied = rs.filter(r => cnt.get(kf(r)) === top); pick = tied.find(r => r.pf === 'fail') || tied[0]; }
        else pick = rs[rs.length - 1];
        return { pick, pf: rs.some(r => r.pf === 'fail') ? 'fail' : rs.some(r => r.pf === 'pass') ? 'pass' : '' , n: rs.length };
      });
      const last = pts[pts.length - 1];
      const ranked = pts.filter(p => p.pick.rank != null);
      const label = a.cond ? ((typeof _condSummary === 'function' && _condSummary(a.m0)) || flCondKeyLabel(a.cond)) : '';
      out.push({ name: a.name, cond: label, primary: i === 0, arms: list.length, graded: true, kind: a.kind,
        latestLabel: last.pick.label, rank: last.pick.rank, scaleLen: last.pick.scaleLen, pf: last.pf,
        worst: ranked.length ? ranked.reduce((x, y) => (y.pick.rank < x.pick.rank ? y : x)).pick.label : null,
        best: ranked.length ? ranked.reduce((x, y) => (y.pick.rank > x.pick.rank ? y : x)).pick.label : null,
        failDates: pts.filter(p => p.pf === 'fail').length, n: pts.length, readings: pts.reduce((x, p) => x + p.n, 0) });
    });
  });
  return out;
}

// Compact one-line string of an entity's rolled results for the context dump.
// The latest date's value first; n (DATES), readings and mean/min/max over the
// date means only when there is more than one date, so the common single-
// reading case stays terse. A parameter measured under two run conditions
// lists each arm, labelled, primary first — the assistant must never quote a
// number that averages an ambient arm with an accelerated one.
function _aiResultRollupStr(tests) {
  const rows = _aiResultRollup(tests);
  if (!rows.length) return '';
  const fmt = (v) => (typeof _fmtPerfValue === 'function') ? _fmtPerfValue(v) : String(v);
  return rows.map(p => {
    const u = p.unit ? ' ' + p.unit : '';
    const who = p.arms > 1 ? `${p.name} [${p.cond || 'no condition'}${p.primary ? ', primary' : ''}]` : p.name;
    if (p.graded) {
      // "Pencil hardness=B (grade 6 of 17; latest of 4 test dates; worst B, best H; FAIL)"
      const bits = [];
      if (p.kind === 'ordinal' && p.rank != null) bits.push(`grade ${p.rank} of ${p.scaleLen}`);
      if (p.kind === 'bins') bits.push('distribution with no D50: its bins');
      if (p.n > 1) bits.push(`latest of ${p.n} test dates`);
      if (p.kind === 'ordinal' && p.n > 1 && p.worst != null) bits.push(`worst ${p.worst}, best ${p.best}`);
      if (p.failDates && p.n > 1) bits.push(`${p.failDates} failing date${p.failDates === 1 ? '' : 's'}`);
      if (p.pf === 'fail') bits.push('FAIL'); else if (p.pf === 'pass') bits.push('pass');
      return `${who}=${p.latestLabel}${bits.length ? ` (${bits.join('; ')})` : ''}`;
    }
    const reps = p.readings > p.n ? `, ${p.readings} readings` : '';
    // The latest day has words, not a number ("separated"): the number is an older one, and must not stand for now.
    if (p.words) return `${who}=${p.words.label} (latest, ${p.words.day}: no number; last measured ${fmt(p.latest)}${u}${p.n > 1 ? `, min ${fmt(p.min)}, max ${fmt(p.max)} over ${p.n} test dates` : ''})`;
    return p.n > 1
      ? `${who}=${fmt(p.latest)}${u} (latest of ${p.n} test dates${reps}; mean ${fmt(p.mean)}, min ${fmt(p.min)}, max ${fmt(p.max)} over date means)`
      : `${who}=${fmt(p.latest)}${u}${p.readings > 1 ? ` (mean of ${p.readings} readings on one date)` : ''}`;
  }).join('; ');
}
// Ingredient price normalized to its own currency per kg (handles unit + density);
// falls back to the raw price+unit when a volumetric cost has no density to convert.
// Supplier cell for the ingredient context: the primary approved source's
// supplier (naming the manufacturer when it differs), plus a "+N more" hint so
// the model knows a material has several qualified sources. Falls back to the
// legacy scalar supplier.
function _aiCtxSupplier(ing) {
  const rs = (typeof ingSources === 'function') ? ingSources(ing) : [];
  if (!rs.length) return ing.supplier || '';
  const p = rs.find(s => s.primary) || rs[0];
  let s = p.supplier || ing.supplier || '';
  if (p.manufacturer && p.manufacturer.toLowerCase() !== (p.supplier || '').toLowerCase()) s = (p.manufacturer + ' (via ' + (p.supplier || '?') + ')');
  const extra = rs.length - 1;
  return extra > 0 ? `${s} (+${extra} more source${extra === 1 ? '' : 's'})` : s;
}
function _aiCtxCostPerKg(ing) {
  if (!(ing.cost && ing.cost.value != null && ing.cost.value !== '')) return '';
  if (typeof flCostHidden === 'function' && flCostHidden()) return '';   // 0267: no price for a Viewer with cost hidden
  const ccy = ing.cost.currency || 'USD';
  const perKg = (typeof costPerKgInOwnCurrency === 'function')
    ? costPerKgInOwnCurrency(ing.cost, ing.density, ing.densityUnit, ing.unitMass) : null;
  return (perKg != null && isFinite(perKg)) ? `${+perKg.toFixed(2)} ${ccy}/kg`
    : `${ing.cost.value} ${ccy}/${ing.cost.unit || 'unit'}`;
}
// Computed $/kg for a formula (from its composition) — so the model knows the
// `cost` field IS filterable for formulas, not just ingredients. '' when it
// can't be priced (missing ingredient costs / densities).
function _aiCtxFormulaCost(f) {
  if (typeof computeFormulationCost !== 'function') return '';
  try {
    const c = computeFormulationCost(f);
    if (c && c.perKg != null && isFinite(c.perKg)) return `${+c.perKg.toFixed(2)} ${c.currency || 'USD'}/kg`;
  } catch (_) {}
  return '';
}
// Compact GHS summary: "H225,H319 [flame,exclamation]" — '' when no safety data.
function _aiCtxGhs(ing) {
  const s = ing.safety; if (!s) return '';
  const h = Array.isArray(s.hazardStatements) ? s.hazardStatements : [];
  const pics = Array.isArray(s.pictograms) ? s.pictograms : [];
  if (!h.length && !pics.length) return '';
  return (h.join(',') + (pics.length ? ' [' + pics.join(',') + ']' : '')).trim();
}
// Per-jurisdiction regulatory status: "REACH:listed;TSCA:banned" — '' when none.
function _aiCtxReg(ing) {
  const r = Array.isArray(ing.regulatory) ? ing.regulatory : [];
  return r.length ? r.map(e => `${e.jurisdiction}:${e.status}`).join(';') : '';
}

// What the user currently has SELECTED on screen, so "compare the two I
// selected" / "export these" resolve without making them retype UIDs. Reads the
// same state the bulk action bar acts on: ingredients and formulas keep a
// persisted array (their selection survives navigation), every other view reads
// its bulk region live from the DOM.
const _AI_SEL_VIEWS = {
  ingredients:  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.47c6e3479b", { defaultValue: "Ingredients" }) : ('Ingredients')),  coll: 'ingredients',  region: () => (typeof _ingBulkRegion  === 'function' ? _ingBulkRegion()  : 'ing-tbody'),
                  persisted: () => (typeof _ingSelectedIds !== 'undefined' ? _ingSelectedIds : null) },
  formulations: { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.0451e90983", { defaultValue: "Formulas" }) : ('Formulas')),     coll: 'formulations', region: () => (typeof _formBulkRegion === 'function' ? _formBulkRegion() : 'form-tbody'),
                  persisted: () => (typeof _fCompareIds    !== 'undefined' ? _fCompareIds    : null) },
  parameters:   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.4f94d42573", { defaultValue: "Test Methods" }) : ('Test Methods')), coll: 'parameters',  region: () => (typeof _paramBulkRegion === 'function' ? _paramBulkRegion() : 'param-tbody') },
  templates:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.2a532bd686", { defaultValue: "Test Panels" }) : ('Test Panels')),  coll: 'templates',    region: () => (typeof _tmplBulkRegion  === 'function' ? _tmplBulkRegion()  : 'tmpl-tbody') },
  testing:      { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.b7a8d23d08", { defaultValue: "Test Reports" }) : ('Test Reports')), coll: 'testResults',  region: () => 'all-test-tbody' },
  batches:      { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.91d83e24c2", { defaultValue: "Batches" }) : ('Batches')),      coll: 'batches',      region: () => 'batch-tbody' },
  samples:      { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.74207a240b", { defaultValue: "Samples" }) : ('Samples')),      coll: 'samples',      region: () => 'sample-tbody' },
  equipment:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.f80edcbcef", { defaultValue: "Equipment" }) : ('Equipment')),    coll: 'equipment',    region: () => 'equip-tbody' },
  projects:     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.fdd5146f72", { defaultValue: "Projects" }) : ('Projects')),     coll: 'projects',     region: () => 'proj-tbody' },
};

function _aiCurrentSelection() {
  const view = (typeof currentView !== 'undefined') ? currentView : '';
  const spec = _AI_SEL_VIEWS[view];
  if (!spec) return null;
  let ids = null;
  try {
    const p = spec.persisted ? spec.persisted() : null;
    ids = (Array.isArray(p) && p.length) ? p.slice()
        : (typeof getBulkSelected === 'function' ? (getBulkSelected(spec.region()) || []) : []);
  } catch (_) { return null; }
  if (!ids || !ids.length) return null;
  const coll = (db && db[spec.coll]) || [];
  const rows = ids.map(id => {
    const r = coll.find(x => x && x.id === id);
    if (!r) return null;
    const name = r.name || r.reportName || r.description || r.uid || '';
    return { uid: r.uid || r.id, name };
  }).filter(Boolean);
  if (!rows.length) return null;
  return { view, label: spec.label, rows };
}

// Current-view awareness for the standalone ANALYSIS workspaces (DOE Matrix /
// Stability & Trends / Test Analytics). These have no list selection, so the AI
// was blind to them — "what does this heatmap tell me" pulled examples from an
// arbitrary product family. This describes the variables / scope ON SCREEN so
// answers ground in what the user is actually looking at.
const _AI_ASM_TAB_LABELS = {
  heatmap: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.69e096266a", { defaultValue: "Correlation Heatmap" }) : ('Correlation Heatmap')), scatter: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.f328ab03b2", { defaultValue: "Scatter + Regression" }) : ('Scatter + Regression')), '3d': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.36a6bd632d", { defaultValue: "3D Surface" }) : ('3D Surface')),
  contour: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.9d7daf8a13", { defaultValue: "Contour" }) : ('Contour')), designer: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.33d4df0213", { defaultValue: "Designer" }) : ('Designer')), designspace: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.56f5cd34e0", { defaultValue: "Design Space" }) : ('Design Space')),
};
// The DOE generator's form as it stands, for "why can't this run be set up", "is this design any good".
function _aiDoeGenerateView(A) {
  const nameOf = id => (typeof _asmDoeEntityName === 'function' ? _asmDoeEntityName(id) : '') || '(unnamed)';
  const text = fn => { try { return typeof fn === 'function' ? String(fn() || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() : ''; } catch (_) { return ''; } };
  const factors = (A.factors || []).filter(f => f && f.id);
  const type = typeof _asmDoeLabel === 'function' ? _asmDoeLabel(A.designType) : A.designType;
  const proj = A.projectId ? ((db.projects || []).find(p => p.id === A.projectId) || {}).name : '';
  const lines = [`The user is on the DOE Matrix → Generate right now, setting up new runs (not on Analyze, and no plot or Design Space panel is open). The five steps are on the left; the design space and run summary are on the right.`,
    `Design type: ${type}.`,
    factors.length ? `Factors: ${factors.map(f => `${nameOf(f.id)} ${f.low}–${f.high} ${f.unit || ''}`.trim()).join('; ')}.` : 'Factors: none picked yet.'];
  if (A.baseFormulaId) lines.push(`Base formula: ${nameOf(A.baseFormulaId)}${A.baseBalanceId ? `, balance ${nameOf(A.baseBalanceId)}` : ''}.`);
  else if (A.mixtureMode) lines.push(`Mixture mode is on${A.balanceFactorId ? `, balance ${nameOf(A.balanceFactorId)}` : ''}.`);
  lines.push(`Rules the user added: ${(A.constraints || []).length || 'none'}.`);
  lines.push(`Attached to project: ${proj || 'none'}. Name prefix: ${A.namePrefix || 'none'}.`);
  const blocks = typeof _asmDoeBlockingIssues === 'function' ? _asmDoeBlockingIssues(A) : [];
  if (blocks.length) lines.push(`THIS DESIGN CAN'T BE BUILT as set up. Errors on screen: ${blocks.map(b => `${b.lead}: ${String(b.msg || '').replace(/<[^>]*>/g, '')}`).join(' | ')}`);
  const feas = text(typeof _asmDoeGenFeasibilityHtml === 'function' ? _asmDoeGenFeasibilityHtml : null);
  if (feas) lines.push(`Feasibility shown: ${feas}`);
  const sum = text(typeof _asmDoeGenPreviewText === 'function' ? _asmDoeGenPreviewText : null);
  if (sum) lines.push(`Run summary shown (an estimate: ${(A._lastRuns || []).length ? `a preview of ${A._lastRuns.length} runs has been built` : 'the design has not been built yet'}): ${sum}`);
  if (A.designType === 'dopt') lines.push('Step 3 for this design type: Runs, Replicates (every run made that many times, so 2 doubles the count), Cap, Model, Build on, Run order. It has no center points.');
  lines.push('Answer from this form. If errors are listed above, lead with them and how to fix them. The summary and feasibility are estimates: only Preview runs or Generate runs builds the design and can fail. If the user says a run fails or shows an error, believe them, ask for its wording, and don\'t say it can be created. Otherwise don\'t invent a blocker. Only name controls listed here. Do not send the user to Analyze, Design Space or their controls unless they ask.');
  return { label: 'DOE Matrix · Generate', lines };
}
// A record's page the analysis views don't describe (18 Nov: on a project's page, "a starting formula for this project"
// got "the current project was not specified"). One line: which record, and what "this …" means.
function _aiCurrentRecordLine() {
  const view = (typeof currentView !== 'undefined') ? currentView : '';
  const cp = (typeof _currentParams !== 'undefined') ? _currentParams : null;
  const id = (typeof cp === 'string') ? cp : (cp && cp.id) || null;
  if (typeof db === 'undefined' || !db) return '';
  const map = { 'project-detail': ['projects', 'project'], 'batch-detail': ['batches', 'batch'], 'sample-detail': ['samples', 'sample'],
    'test-detail': ['testResults', 'test report'], 'ingredient-detail': ['ingredients', 'ingredient'], 'equipment-detail': ['equipment', 'equipment'] };
  const m = map[view]; if (!m || !id) return '';
  const r = (db[m[0]] || []).find(x => x && x.id === id); if (!r) return '';
  let line = `The user is viewing ${m[1]} ${r.uid || r.id}${r.name || r.reportName ? ' · ' + (r.name || r.reportName) : ''} right now; "this ${m[1]}" means it.`;
  const pid = view === 'project-detail' ? null : r.projectId || (r.formulationId ? ((db.formulations || []).find(f => f.id === r.formulationId) || {}).projectId : null);
  const p = pid ? (db.projects || []).find(x => x.id === pid) : null;
  if (p) line += ` It belongs to project ${p.uid || ''} · ${p.name || ''}; "this project" means that one.`;
  return line;
}
function _aiCurrentAnalysisView() {
  const view = (typeof currentView !== 'undefined') ? currentView : '';

  if (view === 'doe-matrix') {
    // The Generate side is its own screen: what the last plot was says nothing about it (Jun, 6 Nov: asked about a
    // run on Generate, the assistant answered about Design Space, the plot left open earlier).
    if (db.assembler && db.assembler.matrixTab === 'generate' && typeof _asmDoeGen !== 'undefined' && _asmDoeGen) return _aiDoeGenerateView(_asmDoeGen);
    // Prefer the LIVE analyze state (_asmAnalyze) over the debounced persisted
    // snapshot, so the tab/axes here always match the computed-result summary
    // (which reads _asmAnalyze directly).
    const as = (typeof _asmAnalyze !== 'undefined' && _asmAnalyze) || (db.assembler && db.assembler.analyzeState) || {};
    // A plot only while its panel is open: as.view keeps the last one after it closes.
    const plotOpen = as.open !== false;
    const tabLabel = (plotOpen && _AI_ASM_TAB_LABELS[as.view]) || 'the run matrix';
    const cols = (typeof _asmState !== 'undefined' && _asmState && _asmState.visibleCols) || [];
    const lbls = k => cols.filter(c => (c.kind || c.type) === k).map(c => c.label).filter(Boolean);
    const ings = lbls('ingredient'), params = lbls('parameter'), theo = lbls('theoretical');
    const rows = (typeof _asmState !== 'undefined' && _asmState && _asmState.rows) || [];
    const projSet = new Set();
    try {
      rows.forEach(r => {
        const fs = r._formulas || r.formulas || (r._formula ? [r._formula] : []);
        (Array.isArray(fs) ? fs : []).forEach(f => {
          const fo = (f && typeof f === 'object') ? f : (db.formulations || []).find(x => x.id === f);
          const p = fo && fo.projectId && (db.projects || []).find(x => x.id === fo.projectId);
          if (p && p.name) projSet.add(p.name);
        });
      });
    } catch (_) { /* opaque row shape — variable names carry the signal anyway */ }
    const lines = [`The user is on the DOE Matrix → ${tabLabel} right now, over ${rows.length} formula run${rows.length === 1 ? '' : 's'}${projSet.size ? ` (${projSet.size === 1 ? 'project' : `${projSet.size} projects, including`}: ${[...projSet].slice(0, 4).join(', ')})` : ''}.`];
    if (ings.length)   lines.push(`Ingredients / inputs in view: ${ings.join(', ')}.`);
    if (params.length) lines.push(`Measured parameters / outputs in view: ${params.join(', ')}.`);
    // Columns split by run condition ("pH · 40 °C") are separate responses;
    // the bare name is the base arm. Say so when any are on screen.
    if (cols.some(c => c.condKey)) lines.push('Columns named "<parameter> · <condition>" hold readings taken under that run condition (e.g. storage 40 °C); the bare parameter column holds the base arm (no condition recorded, else the condition with the most readings, on a tie the declared default). They are different responses — treat them separately, never average them.');
    if (theo.length)   lines.push(`Theoretical / derived columns: ${theo.join(', ')}.`);
    if (plotOpen && ['scatter', '3d', 'contour'].includes(as.view)) {
      const keyLbl = key => { const c = cols.find(x => x.key === key); return c ? c.label : ''; };
      const x = keyLbl(as.xKey || as.contourXKey), y = keyLbl(as.yKey || as.contourYKey), z = keyLbl(as.zKey || as.contourZKey);
      const bits = []; if (x) bits.push('x = ' + x); if (y) bits.push('y = ' + y); if (z) bits.push('z = ' + z);
      if (bits.length) lines.push(`Current plot axes: ${bits.join(', ')}.`);
    }
    // The computed result on screen (fit, R², stationary point, top correlations)
    // so the assistant interprets THIS plot instead of teaching generically.
    const _res = (plotOpen && typeof _asmAnalysisAiSummary === 'function') ? _asmAnalysisAiSummary() : '';
    if (_res) lines.push(_res);
    lines.push('When the user asks about "this heatmap / plot / matrix" or "what does this tell me", LEAD with what the computed numbers above actually say about THIS result (the fit, R², coefficients, stationary point, strongest correlations, gaps) — interpret it concretely. Ground examples in THESE on-screen variables; do NOT give a generic how-to-read-a-chart tutorial or pull examples from a different product family.');
    return { label: 'DOE Matrix · ' + tabLabel, lines };
  }

  // Find by Results (30 Nov): its criteria, scope and matches, so Ask AI and "these matches" ground in the page.
  if (view === 'find-results') {
    if (typeof _frAiSummary !== 'function') return null;
    let lines = [];
    try { lines = _frAiSummary(); } catch (_) { return null; }
    return lines.length ? { label: 'Find by Results', lines } : null;
  }

  if (view === 'test-compare') {
    if (typeof _testCompareAiSummary !== 'function') return null;
    let lines = [];
    try { lines = _testCompareAiSummary(); } catch (_) { return null; }
    return lines.length ? { label: 'Compare Results', lines } : null;
  }

  if (view === 'stability') {
    if (typeof _stabState === 'undefined' || !_stabState) return null;
    const level = (typeof _stabLevel === 'function') ? _stabLevel() : (_stabState.level || 'formulation');
    const ids = _stabState.formulationIds || [];
    const names = ids.slice(0, 6).map(id => (typeof _stabItemName === 'function') ? _stabItemName(id) : id).filter(Boolean);
    return { label: 'Stability & Trends', lines: [
      `The user is on Stability & Trends right now, plotting ${_stabState.parameter || 'a parameter'} over time at the ${level} level for ${ids.length} ${level}${ids.length === 1 ? '' : 's'}${names.length ? ': ' + names.join(', ') + (ids.length > names.length ? ', …' : '') : ''}.`,
      'A point is one TEST DATE — every reading taken that day averaged (replicates are never separate time points) — and readings taken under different run conditions (e.g. storage 25 °C vs 40 °C) are separate series, never pooled. The trend, control chart (one item × condition at a time), out-of-control flags, drift and shelf-life projection all use these date points.',
      // A ranked scale / text parameter has no number (13s).
      ...((typeof _stabGradedKind === 'function' && _stabGradedKind()) ? [_stabGradedKind() === 'ordinal'
        ? 'This parameter is a RANKED SCALE (e.g. pencil hardness): the trend plots steps on its scale; a test date with several readings shows their middle grade (never an averaged rank) and fails if any reading fails. There is no control chart, histogram or drift % for it.'
        : 'This parameter is a TEXT result: the trend is a pass/fail strip of each test date\'s value (several differing readings → the most frequent, a tie to a failing one), failing if any reading fails. There is no number, control chart or drift for it.'] : []),
      ...((typeof _stabTrendRel === 'function' && _stabTrendRel()) ? [`The Trend's Y axis shows each series' ${_stabTrendRel() === 'pct' ? '% change' : 'change'} from its own first test (T₀), not the values themselves.`] : []),
      ...((() => { try { return typeof _stabArrAiLines === 'function' ? _stabArrAiLines() : []; } catch (_) { return []; } })()),
      ...((() => { try { return typeof _stabTpAiLines === 'function' ? _stabTpAiLines() : []; } catch (_) { return []; } })()),
      ...((() => { try { return typeof _stabAllParamsAiLines === 'function' ? _stabAllParamsAiLines() : []; } catch (_) { return []; } })()),
      'When the user asks about "this trend / stability / chart", ground your answer in this parameter and these items.',
    ] };
  }

  if (view === 'test-analytics') {
    if (typeof _taState === 'undefined' || !_taState) return null;
    const mode = _taState.mode || 'coverage';
    const projNames = (_taState.projectIds || []).map(id => ((db.projects || []).find(p => p.id === id) || {}).name).filter(Boolean);
    const panelNames = (_taState.panelIds || []).map(id => ((db.templates || []).find(t => t.id === id) || {}).name).filter(Boolean);
    const scope = projNames.length ? ` scoped to project(s) ${projNames.join(', ')}` : (panelNames.length ? ` scoped to panel(s) ${panelNames.join(', ')}` : '');
    const LATEST = 'Each cell/bar is the LATEST reading by test date for that item; when several reports share that latest date their values are averaged (pass/fail fails if any of them fails), and the app shows how many reports were averaged (a ranked scale shows their middle grade instead — never an averaged rank — and a text result the most frequent value, a tie going to a failing one). A parameter measured under two or more run conditions (e.g. storage 25 °C vs 40 °C) is one column per condition — "pH · 40 °C" — and the bare name is the base arm (the readings with no condition, else the longest record); they are different series, never averaged together.';
    const lines = [];
    if (mode === 'rankings') {
      lines.push(`The user is on Test Analytics right now, viewing the RANKING of measured "${_taState.rankingsParam || 'a parameter'}" values at the ${_taState.rankingsGrain || 'sample'} level${scope}.`, LATEST,
        `Bars start at zero${_taState.rankingsZoom ? ' (the user has "Zoom to range" on, so bar length shows position within the min–max range, not magnitude)' : ' so bar length is proportional to the value'}.`);
    } else if (mode === 'failures') {
      lines.push(`The user is on Test Analytics right now, viewing FAILURE ANALYSIS${scope}.`,
        `Parameters are ranked by failure RATE = failing readings ÷ all readings of that parameter (0–100%); a rate resting on fewer than ${typeof _TA_FAIL_MIN_N !== 'undefined' ? _TA_FAIL_MIN_N : 5} readings is flagged "low n" and is tentative.`);
      try {
        const tests = (typeof _taResolveTests === 'function') ? _taResolveTests() : [];
        const rows = (typeof _taFailParamRows === 'function' && typeof _taFlattenMeasurements === 'function') ? _taFailParamRows(_taFlattenMeasurements(tests)).slice(0, 8) : [];
        if (rows.length) lines.push('Top failing parameters on screen: ' + rows.map(r => `${r.param} ${r.fails}/${r.total} (${Math.round(r.rate * 100)}%${r.lowN ? ', low n' : ''})`).join('; ') + '.');
        else lines.push('No failing readings in the current scope.');
      } catch (_) {}
    } else if (mode === 'instruments') {
      lines.push(`The user is on Test Analytics right now, comparing INSTRUMENTS on "${_taState.instrumentsParam || 'a parameter'}"${scope}: bias (one unit vs the others) and drift (one unit's own series over time).`);
    } else {
      lines.push(`The user is on Test Analytics right now, viewing test COVERAGE at the ${_taState.coverageGrain || 'sample'} level${scope}.`, LATEST);
    }
    lines.push('Ground answers about "this" in this scope.');
    return { label: 'Test Analytics', lines };
  }

  // A formulation's detail page — most notably the Test Performance card, which
  // rolls every reading across the recipe's samples into one row per parameter
  // and can be SCOPED to a single sample. Describe the recipe + that rollup
  // (honoring the current per-sample scope) so "how's this doing / summarise this
  // sample's results" grounds in the actual latest readings + pass/fail on screen.
  if (view === 'formulation-detail') {
    const fid = (typeof _currentParams === 'string') ? _currentParams
              : (_currentParams && _currentParams.id) || null;
    const f = fid ? (db.formulations || []).find(x => x.id === fid) : null;
    if (!f) return null;
    const lines = [`The user is viewing formula ${f.uid || f.id}${f.name ? ' · ' + f.name : ''} right now.`];
    // Its project, so "this project" means the one on screen (18 Nov: a DOE card named PROJ-0020 while the user was on a
    // PROJ-0022 formula).
    const _fp = f.projectId ? (db.projects || []).find(p => p.id === f.projectId) : null;
    if (_fp) lines.push(`It belongs to project ${_fp.uid || ''} · ${_fp.name || ''}; "this project" means that one.`);
    if (typeof _formulationTestSummary === 'function') {
      const scopeId = (typeof _formPerfScopeSampleId !== 'undefined') ? _formPerfScopeSampleId : '';
      const scopedSample = scopeId ? (db.samples || []).find(s => s.formulationId === f.id && s.id === scopeId) : null;
      const s = _formulationTestSummary(f.id, scopedSample || /^(all$|v:)/.test(scopeId) ? scopeId : '');
      if (s && s.hasData) {
        const scopeLbl = scopedSample
          ? `scoped to sample ${scopedSample.uid || scopedSample.id} ONLY`
          : s.recipe ? `results of the recipe in version ${s.recipe.version}${s.recipe.current ? ', the current one' : ', an EARLIER recipe; the current one has no results shown here'}${s.recipes.length > 1 ? `; results on ${s.recipes.filter(g => g !== s.recipe).map(g => 'v' + g.version).join(', ')} are left out` : ''}`
          : 'pooled across all its tested samples';
        lines.push(`Its Test Performance rollup (${scopeLbl}): ${s.testCount} report${s.testCount === 1 ? '' : 's'} · ${s.sampleCount} sample${s.sampleCount === 1 ? '' : 's'} · ${s.paramCount} parameter${s.paramCount === 1 ? '' : 's'} tracked.`);
        const fmtV = (typeof _fmtPerfValue === 'function') ? _fmtPerfValue : (v => String(v));
        // The card's own rows (13s): ranked, text and no-D50 results included,
        // in the shared order; failing rows first so a cap never hides them.
        const all = (s.rows || s.paramSummaries).slice().sort((a, b) => (b.pf === 'fail') - (a.pf === 'fail'));
        const rows = all.slice(0, 20).map(p => {
          const val = p.graded ? `${p.latest.label}${p.kind === 'ordinal' && p.latest.rank != null ? ` (grade ${p.latest.rank}${p.latest.m && Array.isArray(p.latest.m.scale) ? ' of ' + p.latest.m.scale.length : ''})` : ''}` : fmtV(p.latest && p.latest.value);
          const pf  = p.pf === 'fail' ? 'FAIL' : (p.pf === 'pass' ? 'pass' : 'no-spec');
          let specStr = '';
          if (p.spec) {
            const type = (typeof _measType === 'function' && p.latest && p.latest.m) ? _measType(p.latest.m) : 'scalar';
            specStr = (typeof _formatSpec === 'function') ? _formatSpec(p.spec, type) : '';
            if (!specStr && p.spec.minValue != null) specStr = '>= ' + p.spec.minValue;
            if (!specStr && p.spec.requiredValue != null) specStr = '= ' + p.spec.requiredValue;
          }
          const failNote = p.failCount ? `, ${p.failCount}/${p.n} failed` : '';
          // A parameter measured under several conditions has one row per
          // condition (ambient vs accelerated), so name the condition.
          return `- ${p.name}${p.cond ? ` (${p.cond})` : ''}: latest ${val}${p.unit ? ' ' + p.unit : ''}${specStr ? ` (spec ${specStr})` : ''} -> ${pf} [n=${p.n}${failNote}]`;
        });
        if (rows.length) lines.push('Latest reading per parameter:\n' + rows.join('\n') + (all.length > rows.length ? `\n(+${all.length - rows.length} more)` : ''));
        lines.push(scopedSample
          ? `When the user asks about "this sample / this recipe here / how it's doing", answer for sample ${scopedSample.uid || scopedSample.id} using these readings and pass/fail results.`
          : 'When the user asks "how is this recipe performing / summarise its test results", ground your answer in these pooled readings and pass/fail results. Note the rollup pools across samples, so "latest" may come from different samples; the card can be scoped to one sample if they want a per-sample view.');
      } else {
        lines.push('It has no test reports logged on its samples yet, so the Test Performance card is empty.');
      }
    }
    return { label: 'Formula ' + (f.uid || f.id), lines };
  }

  return null;
}

// `opts.focus` = a pick spec from aiRetrieveContext() (js/ai-context.js):
// { pick: { <collection>: Set<id> | 'all' }, stats }. With it, each section
// renders ONLY the picked rows ('all' = the full capped section, as before),
// preceded by a spine — workspace totals + a uid|name index of the library
// records NOT listed — so the model always knows what exists. Without it
// (Full workspace mode) the output is byte-identical to the historical dump.
// The workspace's records as the assistant may send them (EX1-2: utils.js flAiDb); the plain workspace without it.
function _flAiSourceDb() { return typeof flAiDb === 'function' ? flAiDb() : db; }
function buildDbContext(provider, opts) {
  const db = _flAiSourceDb();   // EX1-2: without restricted projects when the owner's switch says so
  const lean = provider === 'groq';
  const pick = (opts && opts.focus && opts.focus.pick) ? opts.focus.pick : null;
  const BUDGET = pick ? (lean ? 40000 : 120000) : Infinity;   // chars, focused mode only
  let _used = 0;
  const CAP_ING   = lean ? 60 : 200;
  const CAP_FORM  = lean ? 60 : 250;
  const CAP_BATCH = lean ? 40 : 250;
  const CAP_SAMP  = lean ? 40 : 250;
  const CAP_TEST  = lean ? 80 : 300;
  const CAP_MEAS  = lean ? 10 : 40;   // measurements listed per test
  const CAP_AUX   = 150;              // lots / equipment / methods

  const lines = [];
  // compact(i) (optional): a short stand-in for row i when the budget cuts it, so the cut rows
  // still say what a ranking needs (the formulas' counts, 22m) instead of vanishing.
  const section = (title, header, rows, compact) => {
    if (!rows.length) return;
    let head = `\n## ${title}\ncolumns: ${header}`;
    if (pick) {
      // Focused mode: stay under the char budget — keep whole rows in priority
      // order (direct hits first) and say how many were cut.
      // With stand-ins, rows that won't all fit leave room for the rest's short form (~60
      // chars each, up to STANDIN_CAP): a few fewer full rows, every record still present.
      const reserve = (left) => compact ? Math.min(STANDIN_CAP, left * 60) : 0;
      let acc = head.length, keep = 0;
      while (keep < rows.length && _used + acc + rows[keep].length + 1 + reserve(rows.length - keep - 1) <= BUDGET) { acc += rows[keep].length + 1; keep++; }
      if (!keep) { lines.push(`\n## ${title}\n(not listed — context budget; ask for specific records by name)`); return; }
      lines.push(head);
      for (let i = 0; i < keep; i++) lines.push(rows[i]);
      if (keep < rows.length) {
        // Stand-ins are short and capped (STANDIN_CAP), so the budget still bounds the prompt.
        const restTxt = compact ? _standIns(rows.slice(keep).map((_, j) => keep + j), compact, Math.max(0, Math.min(STANDIN_CAP, BUDGET - _used - acc))) : '';
        lines.push(`… and ${rows.length - keep} more not listed (context budget — ask by name or UID)${restTxt ? '; in short (uid [key fields]): ' + restTxt : ''}`);
        acc += restTxt.length;
      }
      _used += acc;
      return;
    }
    lines.push(head);
    rows.forEach(r => lines.push(r));
  };
  // Rows of a collection for this turn: full mode = the historical slice(0, cap);
  // focused = the picked ids in priority order (or the full slice for 'all').
  // Batches, samples and test reports list NEWEST first (22o): records are stored oldest first,
  // so a capped table kept the oldest in full and the latest ("my latest batches", "this
  // month") fell to the short form. Undated records go last; ties keep stored order.
  // A record with no made / test date (a Planned batch, a report not run yet) falls back to the day it was ADDED, not
  // to the end of the list: the newest work used to sort behind years-old batches, so "my latest batch" answered
  // with an old one (Jun, 17 Dec: "AI seems to have trouble understanding what's latest and today"). Formulas and
  // ingredients list newest first too, so a cap drops the oldest rather than the ones just made.
  const _NEWEST_FIRST = { batches: 'preparedDate', samples: 'preparedDate', testResults: 'testDate', formulations: null, ingredients: null };
  const _byNewest = (coll, a) => {
    if (!(coll in _NEWEST_FIRST)) return a;
    const k = _NEWEST_FIRST[coll];
    const key = (r) => String((r && k && r[k]) || '').slice(0, 10) || _aiAddedDay(r);
    return a.map((r, i) => [r, key(r), i]).sort((x, y) => (x[1] && y[1]) ? (y[1].localeCompare(x[1]) || y[2] - x[2]) : (x[1] ? -1 : y[1] ? 1 : x[2] - y[2])).map(x => x[0]);
  };
  const _rowsOf = (coll, cap, arr) => {
    const all = arr || _byNewest(coll, db[coll] || []);
    if (!pick || pick[coll] === 'all') return { rows: all.slice(0, cap), omitted: Math.max(0, all.length - cap), full: true, rest: all.slice(cap) };
    const p = pick[coll];
    if (!p || !p.size) return { rows: [], omitted: all.length, full: false, rest: [] };
    const byId = new Map(); all.forEach(x => { if (x) byId.set(x.id, x); });
    const rows = [], rest = []; p.forEach(id => { const r = byId.get(id); if (r) (rows.length < cap ? rows : rest).push(r); });
    return { rows, omitted: all.length - rows.length, full: false, rest };
  };
  // The trailing "… and N more" line. Full mode keeps the historical wording;
  // focused mode says how to get the rest (and stays silent when the section
  // wasn't listed at all — the totals line covers it).
  // standIn (optional, 22o): the records past the cap that this turn would have listed (the
  // whole collection, or picked ones) come as short stand-ins, so counts and filters still
  // see every one of them.
  const _more = (label, r, standIn, cap = STANDIN_CAP) => {
    if (r.omitted <= 0) return;
    const room = pick ? Math.max(0, Math.min(cap, BUDGET - _used)) : cap;
    const sIn = (standIn && r.rest && r.rest.length && room > 200) ? _standIns(r.rest, standIn, room) : '';
    const tail = sIn ? `; in short (uid [key fields]): ${sIn}` : '';
    let line;
    if (!pick) line = `… and ${r.omitted} more ${label}${tail}`;
    else if (r.rows.length) line = `… and ${r.omitted} more ${label} not listed in full — ask by name or UID to see them${tail}`;
    else return;
    lines.push(line);
    if (pick) _used += line.length + 1;
  };

  // Group test reports by sample, and samples by formula / batch — once — so the
  // per-entity `results:` rollups below don't re-scan db.testResults for every
  // formula, sample and batch.
  const _testsBySample = new Map();
  (db.testResults || []).forEach(t => {
    if (!_testsBySample.has(t.sampleId)) _testsBySample.set(t.sampleId, []);
    _testsBySample.get(t.sampleId).push(t);
  });
  const _samplesByFormula = new Map(), _samplesByBatch = new Map();
  (db.samples || []).forEach(s => {
    if (s.formulationId) { if (!_samplesByFormula.has(s.formulationId)) _samplesByFormula.set(s.formulationId, []); _samplesByFormula.get(s.formulationId).push(s); }
    if (s.batchId)       { if (!_samplesByBatch.has(s.batchId)) _samplesByBatch.set(s.batchId, []);          _samplesByBatch.get(s.batchId).push(s); }
  });
  // Exact batch / sample / test-report counts per formula (22m). The batch, sample and report
  // tables below are capped (250 each), so a model counting rows there undercounts on a big
  // workspace — Jun's 261 batches made "Which formulas have the most batch runs?" (a starter
  // question) unanswerable even with the whole workspace sent. A test report counts toward
  // its sample's formula, or its batch's, as in the TEST REPORTS table.
  const _cntB = new Map(), _cntS = new Map(), _cntT = new Map();
  const _bump = (m, k) => { if (k) m.set(k, (m.get(k) || 0) + 1); };
  const _batchFid = new Map();
  (db.batches || []).forEach(b => { if (b) { _bump(_cntB, b.formulationId); _batchFid.set(b.id, b.formulationId); } });
  const _sampFid = new Map();
  (db.samples || []).forEach(sm => { if (!sm) return; const fid = sm.formulationId || _batchFid.get(sm.batchId); _sampFid.set(sm.id, fid); _bump(_cntS, fid); });
  (db.testResults || []).forEach(t => { if (t) _bump(_cntT, _sampFid.get(t.sampleId) || t.formulationId); });
  const _fCounts = (id) => [_cntB.get(id) || 0, _cntS.get(id) || 0, _cntT.get(id) || 0];
  // Each report's roll-up and its failing parameters, once (22o): the short stand-ins below
  // (records past a table's cap or the focused budget) and the test methods' fail counts use it.
  const _tRoll = new Map(), _tFails = new Map();
  (db.testResults || []).forEach(t => {
    if (!t) return;
    _tRoll.set(t.id, (typeof _testRollupStatus === 'function') ? (_testRollupStatus(t.measurements, t.templateId, t) || '') : '');
    const f = [];
    if (typeof _evalPassFail === 'function') (t.measurements || t.values || []).forEach(m => { if (m && _evalPassFail(m, t.templateId) === 'fail') f.push(m.parameter || ''); });
    _tFails.set(t.id, f);
  });
  const _testsOfSamples = (sids) => sids.flatMap(id => _testsBySample.get(id) || []);
  const _failTag = (tests) => { const f = new Set(); tests.forEach(t => (_tFails.get(t.id) || []).forEach(n => n && f.add(n))); return f.size ? ` · FAIL ${[...f].slice(0, 4).join(',')}` : ''; };
  const _nRep = (n) => `${n} report${n === 1 ? '' : 's'}`;
  // Stand-ins for records a table leaves out: uid + the few fields a count / filter / ranking
  // needs. Joined and capped at 24k chars per table, so a prompt stays bounded.
  const STANDIN_CAP = 24000;
  const _standIns = (recs, fn, cap = STANDIN_CAP) => {
    const parts = []; let n = 0;
    for (let i = 0; i < recs.length; i++) {
      const c = fn(recs[i]); if (!c) continue;
      if (n + c.length + 2 > cap) { parts.push(`… (${recs.length - i} more)`); break; }
      parts.push(c); n += c.length + 2;
    }
    return parts.join('; ');
  };
  const _short = (x, n) => { const t = String(x || ''); return t.length > n ? t.slice(0, n) + '…' : t; };
  // Rolled results line for one entity (mirrors Find by Results' entity model:
  // a formula/batch pools every reading on its samples; a sample uses its own).
  const _resultsLine = (kind, id) => {
    let samples;
    if (kind === 'sample')       samples = [{ id }];
    else if (kind === 'formula') samples = _samplesByFormula.get(id) || [];
    else                         samples = _samplesByBatch.get(id) || [];
    const tests = samples.flatMap(s => _testsBySample.get(s.id) || []);
    const str = _aiResultRollupStr(tests);
    // Readings in doubt behind these results (30 Nov): which parameter, on which report, and why.
    // Compact: parameter → its instruments' short reasons and how many reports (the TEST REPORTS rows carry each one).
    const doubt = new Map();
    // Formulas and batches only: a sample's own report rows already carry each [IN DOUBT] tag.
    if (kind !== 'sample' && typeof flReadingDoubt === 'function') tests.forEach(t => (t.measurements || []).forEach(m => {
      try {
        const d = flReadingDoubt(m, t); if (!d) return;
        const k = String(m.parameter || '').trim(); if (!k) return;
        const e = doubt.get(k) || { why: new Set(), reports: new Set() };
        e.why.add(d.short || d.why); e.reports.add(t.id); doubt.set(k, e);
      } catch (_) {}
    }));
    const dTxt = [...doubt.entries()].slice(0, 8).map(([k, e]) => `${k} (${[...e.why].slice(0, 2).join('; ')}; ${e.reports.size} report${e.reports.size === 1 ? '' : 's'})`).join(', ');
    return (str ? `\n    results: ${str}` : '') + (dTxt ? `\n    IN DOUBT (retest before relying on them): ${dTxt}` : '');
  };

  lines.push('== TTLab database (pipe-delimited tables; "-" = empty) ==');
  // How to read the `results:` sub-lines and answer result queries the SAME way
  // the Find by Results tool + smart search do (so the assistant never diverges
  // from what those show). Each parameter's `results:` value is the LATEST
  // reading (most recent test date); when it has >1 reading it also lists n and
  // mean/min/max. When the user filters entities by a result ("formulas with
  // Opacity ≥ 0.95") or asks about a distribution/spread, aggregate per entity
  // the same way — default to the latest reading unless they say mean/min/max —
  // and count ENTITIES, not individual measurements.
  const _chatOnly = !!(opts && opts.chatOnly);
  if (!_chatOnly) lines.push('NOTE — test results: each entity lists rolled `results:` per parameter. A point is one TEST DATE — the mean of every reading taken that day (replicates are averaged, never picked; but when two reports judged the parameter on different specs that day, e.g. two panels, the later report stands). `latest` is the latest date\'s value; n counts TEST DATES; mean/min/max run over the date means. A parameter measured under two or more run conditions (e.g. storage 25 °C vs 40 °C) is listed once per ARM, labelled, primary first — the arms are different series: never average across them, and say which arm a number comes from. A bare parameter in Find by Results / smart search means the PRIMARY arm (the readings with NO run condition when there are any — the same arm the DOE Matrix and Coverage call by the bare name; otherwise the longest record, on a tie the condition the Test Method / Test Panel declares as its default). Each other condition is its own field (`pH_40_C`) and its own choice in a Find by Results criterion. Entity distributions count entities, not measurements.');

  if (pick && !_chatOnly) {
    lines.push('CONTEXT SCOPE — this prompt lists IN FULL only the records relevant to the current question: records named in the conversation, the records linked to them (a formula\'s ingredients, batches, samples and test reports; an ingredient\'s formulas and lots; a method\'s reports), and any collection the question is about as a whole. "Workspace totals" gives the true counts and "Name index" lists the library records NOT shown in full. If answering needs a record or a whole collection that is not listed in full, say so and name what you need (the user can also switch the assistant to Full workspace context) — never guess values for records you cannot see, and never say a record does not exist when it appears in the name index.');
  }
  // On-screen selection first: it is the smallest, most immediately relevant
  // slice of context, and "the two I selected" is unresolvable without it.
  const _sel = _aiCurrentSelection();
  if (_sel) {
    lines.push(`\n## Current screen\nThe user is on the ${_sel.label} view with ${_sel.rows.length} record${_sel.rows.length === 1 ? '' : 's'} SELECTED right now:`);
    _sel.rows.forEach(r => lines.push(`- ${r.uid} | ${r.name}`));
    lines.push('When they say "selected", "these", "the ones I picked" or similar, they mean exactly these records — use them without asking which.');
  } else {
    // No list selection — but the user may be in an analysis workspace (DOE
    // Matrix / Stability / Test Analytics). Describe what's on screen so answers
    // ground in the on-screen variables, not an arbitrary product family.
    const _av = (typeof _aiCurrentAnalysisView === 'function') ? _aiCurrentAnalysisView() : null;
    if (_av) lines.push(`\n## Current screen\n${_av.lines.join('\n')}`);
    else { const _rl = _aiCurrentRecordLine(); if (_rl) lines.push(`\n## Current screen\n${_rl}`); }
  }
  // Batch Analysis panel (Compare reproducibility / Pivot) — a sub-mode of the
  // Batches view, so it can be open WITH rows still selected; describe it in
  // addition to the selection so "these runs / this pivot / the outlier" ground
  // in the on-screen drift / yield / aggregate numbers.
  if (typeof _batchAnalysisAiSummary === 'function') {
    const _ba = _batchAnalysisAiSummary();
    if (_ba) lines.push(`\n## Batch Analysis on screen\n${_ba}`);
  }
  // Same for the Projects Portfolio Pivot: ground "this pivot / which business
  // unit / site leads" in the on-screen group×metric rollup.
  if (typeof _projectPivotAiSummary === 'function') {
    const _pp = _projectPivotAiSummary();
    if (_pp) lines.push(`\n## Portfolio Pivot on screen\n${_pp}`);
  }
  if (pick) {
    const _tot = [
      ['ingredients', 'ingredients'], ['formulations', 'formulas'], ['batches', 'batches'], ['samples', 'samples'],
      ['testResults', 'test reports'], ['lots', 'lots'], ['suppliers', 'suppliers'], ['equipment', 'equipment'],
      ['parameters', 'test methods'], ['templates', 'test panels'], ['procedureTemplates', 'step presets'],
      ['doeDesigns', 'DOE designs'], ['notebookEntries', 'notebook entries'], ['projects', 'projects'],
    ].map(([k, lbl]) => `${lbl} ${(db[k] || []).length}`).join(' · ');
    lines.push(`\n## Workspace totals\n${_tot}`);
    if (_chatOnly) return lines.join('\n');
    // uid | name for library records not listed in full below (skipped for a
    // collection rendered as 'all'; picked records are listed in their section).
    const _idx = [];
    [['formulations', 'formulas'], ['ingredients', 'ingredients'], ['parameters', 'test methods'], ['templates', 'test panels'], ['equipment', 'equipment']].forEach(([k, lbl]) => {
      if (pick[k] === 'all') return;
      const have = pick[k] || new Set();
      const rest = (db[k] || []).filter(r => r && !have.has(r.id));
      if (!rest.length) return;
      const cnt = (r) => { if (k !== 'formulations') return ''; const [b, sm, t] = _fCounts(r.id); return (b || sm || t) ? ` [${b} b · ${sm} s · ${t} t]` : ''; };
      _idx.push(`${lbl}: ` + rest.map(r => `${r.uid || '?'} ${r.name || ''}`.trim() + cnt(r)).join('; '));
    });
    if (_idx.length) lines.push(`\n## Name index (uid name — not listed in full; ask by name or UID. A formula's [N b · N s · N t] = its exact batch / sample / test-report counts, none shown when all are 0)\n${_idx.join('\n')}`);
    _used = lines.join('\n').length;
  }
  // Projects as a full table so the AI can find/filter by the same fields the
  // in-app project search exposes (name, lead, phase, priority, client,
  // business unit, site) — not just name/status. Without lead here the AI can't
  // answer "find projects led by <person>".
  if ((db.projects || []).length) {
    // target launch + formula / batch counts (22o): two starter questions ("past their target
    // launch date", "active projects and their formula counts") had nothing to read.
    const _pForms = new Map(), _pBatches = new Map();
    (db.formulations || []).forEach(f => { if (f && f.projectId) _pForms.set(f.projectId, (_pForms.get(f.projectId) || 0) + 1); });
    (db.formulations || []).forEach(f => { if (f && f.projectId) _pBatches.set(f.projectId, (_pBatches.get(f.projectId) || 0) + (_cntB.get(f.id) || 0)); });
    section('Projects', 'uid | name | status | lead | phase | priority | client | business unit | site | target launch | formulas | batches  — formulas / batches are EXACT counts',
      (db.projects || []).map(p => [
        p.uid || '-', p.name || '-', p.status || '-', p.lead || '-', p.phase || '-',
        p.priority || '-', p.customer || '-', p.businessUnit || '-', p.site || '-',
        String(p.targetLaunchDate || '').slice(0, 10) || '-', _pForms.get(p.id) || 0, _pBatches.get(p.id) || 0,
      ].join(' | ')));
    // Project briefs (18 Nov): a new formula for WB-PSA2 aimed at 47% solids and 1200 cP while the project's notes said
    // 55% and 300-800, because the description and notes never reached the assistant. Trimmed; only projects that have one.
    const _brief = s => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    const briefs = (db.projects || []).filter(p => _brief(p.description) || _brief(p.notes));
    if (briefs.length) section('Project briefs', 'uid | description | notes  — the project\u2019s own targets and constraints; design a formula for a project to these',
      briefs.map(p => [p.uid || '-', _brief(p.description) || '-', _brief(p.notes) || '-'].join(' | ')));
  } else {
    lines.push('Projects (0): none');
  }

  // Lots grouped by ingredient → lets us total on-hand from lots when stockOnHand
  // isn't set, and drives the LOTS section.
  const allLots = db.lots || [];
  const lotsByIng = {};
  allLots.forEach(l => { (lotsByIng[l.ingredientId] = lotsByIng[l.ingredientId] || []).push(l); });
  // 35z: the stock's value as Inventory shows it (priced lots at what they cost, the rest at the current cost), once per build.
  let _invVal = null;
  const _invValOf = (ing) => {
    if (_invVal == null) { _invVal = new Map(); try { if (typeof _invIngredientRows === 'function') _invIngredientRows().forEach(r => { if (r && r.value != null) _invVal.set(r.id, r); }); } catch (_) {} }
    const r = _invVal.get(ing.id); if (!r) return '';
    const ccy = (typeof getDisplayCurrency === 'function' && getDisplayCurrency()) || 'USD';
    const how = { actual: 'at the prices paid for its lots', mixed: 'priced lots at what they cost, the rest at the current cost', estimate: 'at the current cost' }[r.valueBasis] || '';
    return `, value ${+(+r.value).toFixed(2)} ${ccy}${how ? ' (' + how + ')' : ''}`;
  };
  const stockStr = (ing) => {
    if (ing.stockOnHand != null && ing.stockOnHand !== '') {
      let s = `${ing.stockOnHand} ${ing.stockUnit || ''}`.trim();
      if (ing.reorderThreshold != null && ing.reorderThreshold !== '' && Number(ing.stockOnHand) <= Number(ing.reorderThreshold)) s += ' (LOW)';
      return s + _invValOf(ing);
    }
    const ls = lotsByIng[ing.id];
    if (ls && ls.length) return `${+ls.reduce((n, l) => n + (Number(l.qtyRemaining) || 0), 0).toFixed(2)} ${ls[0].unit || ''}`.trim();
    return '';
  };

  // A counted part (27q, Jun 4 Dec: "make sure AI/MCP can handle per piece unit"): its weight per piece, whether it
  // is outside a recipe's 100 % (Not mixed in), and the unit its stock is kept in when that's a count.
  const _aiCtxCounted = (ing) => {
    const pm = ing.unitMass, bits = [];
    if (pm && parseFloat(pm.value) > 0) bits.push(`weight per piece ${pm.value} ${pm.unit || 'g'}`);
    if (ing.notMixedIn) bits.push('not mixed in (outside a recipe\u2019s 100 %, counted per piece)');
    if (bits.length && ing.stockUnit) bits.push(`stock kept in ${ing.stockUnit}`);
    return bits.length ? `\n    counted: ${bits.join('; ')}` : '';
  };
  // ---- Ingredients (with safety, regulatory, properties, inventory) ----
  // Stand-in builders (22o), one per table that can outgrow its cap.
  const _siIng = (ing) => { const bits = [_aiCtxCostPerKg(ing), stockStr(ing), _short(_aiCtxGhs(ing), 48)].filter(x => x && x !== '-'); return `${ing.uid} ${_short(ing.name, 28)}${bits.length ? ' [' + bits.join(' · ') + ']' : ''}`; };
  // Even a batch past the row cap says who it shipped to and whether it is on hold (complaint questions, 21 Nov).
  const _siBatchStock = (b) => { const sh = (Array.isArray(b.stockLedger) ? b.stockLedger : []).filter(e => e && e.kind === 'shipment'); return (sh.length ? ` · shipped: ${sh.slice(0, 4).map(e => String([e.customer, e.note].filter(Boolean).join(', ') || '?').slice(0, 50)).join(' / ')}${sh.length > 4 ? ' +' + (sh.length - 4) : ''}` : '') + (b.fgHold && b.fgHold.at && !b.fgHold.releasedAt ? ' · ON HOLD' : ''); };
  const _siBatch = (b) => { const f = (db.formulations || []).find(x => x.id === b.formulationId); const ts = _testsOfSamples((_samplesByBatch.get(b.id) || []).map(x => x.id)); return `${b.uid} ${f ? f.uid : '-'} ${b.status || '-'} ${(b.preparedDate || '').slice(0, 10) || '-'}${ts.length ? ` · ${_nRep(ts.length)}${_failTag(ts)}` : ''}${_siBatchStock(b)}`; };
  const _siSample = (sm) => { const b = (db.batches || []).find(x => x.id === sm.batchId); const ts = _testsBySample.get(sm.id) || []; return `${sm.uid} ${b ? b.uid : '-'} ${(sm.preparedDate || '').slice(0, 10) || '-'} · ${ts.length ? `${_nRep(ts.length)}${_failTag(ts)}` : 'untested'}`; };
  const _siTest = (t) => { const sm = (db.samples || []).find(x => x.id === t.sampleId); const f = _tFails.get(t.id) || []; return `${t.uid} ${sm ? sm.uid : '-'} ${String(t.testDate || '').slice(0, 10) || '-'} ${_tRoll.get(t.id) || '-'}${f.length ? ': ' + f.slice(0, 4).join(',') : ''}`; };
  const _rl_ingredients = _rowsOf('ingredients', CAP_ING);
  section('INGREDIENTS (' + (db.ingredients || []).length + ')',
    lean ? 'uid | name | added / edited | CAS | $/kg | GHS_hazards | regulatory'
         : 'uid | name | added / edited | chemical name | class | grade | CAS | supplier | $/kg | density | MW_g/mol | purity_% | Tg_°C | HLB | state | function | storage | GHS_hazards | regulatory | stock',
    _rl_ingredients.rows.map(ing => { const cfx = _aiCtxIngCustom(ing, lean ? 6 : 10); return (lean
      ? _aiCtxRow([ing.uid, ing.name, _aiActCell(ing), ing.cas, _aiCtxCostPerKg(ing), _aiCtxGhs(ing), _aiCtxReg(ing)])
      : _aiCtxRow([ing.uid, ing.name, _aiActCell(ing), ing.chemicalName, ing.ingredientClass, ing.grade, ing.cas, _aiCtxSupplier(ing), _aiCtxCostPerKg(ing),
          ing.density != null && ing.density !== '' ? `${ing.density} ${ing.densityUnit || 'g/mL'}` : '',
          ing.mw != null && ing.mw !== '' ? `${ing.mw}` : '',
          ing.purity != null && ing.purity !== '' ? `${ing.purity}%` : '',
          (typeof _ingTg === 'function' && _ingTg(ing) != null) ? `${_ingTg(ing)}°C` : '',
          (typeof _ingHlb === 'function' && _ingHlb(ing) != null) ? `${_ingHlb(ing)}` : '',
          ing.state, ing.function, ing.storage, _aiCtxGhs(ing), _aiCtxReg(ing), stockStr(ing)])) + (cfx ? `\n    custom fields: ${cfx}` : '')
        + ((!lean && typeof flRxListText === 'function' && flRxListText(ing)) ? `\n    reactive groups: ${flRxListText(ing)}` : '')
        + _aiCtxCounted(ing); }), (i) => _siIng(_rl_ingredients.rows[i]));
  _more('ingredients', _rl_ingredients, _siIng, 36000);   // the largest library (714 on Jun's workspace)

  // ---- Formulas ----
  // Stability verdicts per formula (shared rule: projected shelf life from T0
  // vs the target shelf life) — one scan for all formulas, looked up per row.
  const _stabByF = new Map();
  try { if (typeof _stabWatchScan === 'function') _stabWatchScan().forEach(w => { if (!_stabByF.has(w.fid)) _stabByF.set(w.fid, []); _stabByF.get(w.fid).push(w); }); } catch (_) {}
  // A left-out formula: uid, a short name, status, its counts — none when all are 0 (it ranks last).
  const _siForm = (f) => { if (!f) return ''; const [b, sm, t] = _fCounts(f.id); return `${f.uid} ${_short(f.name, 32)} [${f.status || 'Draft'}${(b || sm || t) ? ` · ${b} b · ${sm} s · ${t} t` : ''}]`; };
  const _frList = _rowsOf('formulations', CAP_FORM);
  section('FORMULAS (' + (db.formulations || []).length + ')',
    'uid | name | added / edited | type | status | version label | family | project | $/kg | batches | samples | test reports | composition (ingredient:amount unit)  — batches / samples / test reports are EXACT counts: rank and count formulas by these, never by counting rows of the (capped) tables below',
    _frList.rows.map(f => {
      const proj = (db.projects || []).find(p => p.id === f.projectId);
      const comp = (f.composition || []).map(c => {
        if (c.formulationId) { const sub = (db.formulations || []).find(g => g.id === c.formulationId); return `${sub ? sub.name : '?'}(sub):${c.amount}${c.unit || ''}`; }
        const ing = (db.ingredients || []).find(i => i.id === c.ingredientId);
        return `${ing ? ing.name : '?'}:${c.amount}${c.unit || ''}`;
      }).join(', ');
      const tp = _aiCtxTheo(f, lean ? 6 : 10);
      const nl = lean ? '' : _aiCtxLabel(f);
      // Fragrance compliance as the Fragrance tab shows it (js/fragrance.js; Pro): the verdict, max dosage, each material
      // against its limit, the allergens to label. '' for a formula with no fragrance to check.
      const frl = lean ? '' : (typeof flFrAiLine === 'function' ? flFrAiLine(f) : '');
      // The Composition tab's balance strip (js/reactive.js): epoxy / NCO indices, and for soap the superfat, lye
      // concentration and lye excess, from the same flRxBalance the MCP server reads.
      const rxl = (() => {
        if (lean || typeof flRxBalance !== 'function') return '';
        try {
          const b = flRxBalance(f.composition || []);
          if (!Array.isArray(b)) return b && b.error ? b.error : '';
          const tg = key => ((f.reactiveTargets || []).find(t => t && t.pair === key)) || null;
          return b.map(x => {
            const t = tg(x.pair);
            if (x.superfat != null) return `superfat ${x.superfat} %${x.lyeExcess ? ' (LYE EXCESS: more lye than the oils take)' : ''}${x.oilsWithoutSap ? ` (no SAP value on ${x.oilsWithoutSap.join(', ')}: left out, so the superfat is wrong until they get one)` : ''}${x.lyeConcentration != null ? `, lye concentration ${x.lyeConcentration} %` : ''}${t ? ` (target superfat ${+(100 - t.index).toFixed(2)} ± ${t.tol || 0} %${t.conc != null ? `, lye ${t.conc} %` : ''})` : ''}`;
            return `${x.label} ${x.index}${x.rowsWithoutGroups ? ` (left out, so the index is wrong until they get one: ${x.rowsWithoutGroups.join(', ')})` : ''}${t ? ` (target ${t.index} ± ${t.tol || 0})` : ''}`;
          }).join('; ');
        } catch (_) { return ''; }
      })();
      // Procedure (f.steps). Without this the model was blind to procedures and
      // wrongly answered "no formula has steps" even when they did — a
      // hallucination-by-omission that also contradicted the "every formula HAS a
      // procedure" instruction. Include the count + a capped action summary.
      const steps = Array.isArray(f.steps) ? f.steps : [];
      const procTxt = steps.map(s => s && (s.description || s.action || s.type)).filter(Boolean).join(' → ');
      const procLine = steps.length ? `\n    procedure (${steps.length} step${steps.length === 1 ? '' : 's'}): ${procTxt.length > 240 ? procTxt.slice(0, 240) + '…' : procTxt}` : '';
      // Free-text intent + user-defined fields (e.g. the "DOE factor"/"DOE value"
      // convention) — otherwise the AI can't answer "what's this formula for" or
      // see anything a user recorded in custom fields.
      const descLine = (f.description && f.description.trim()) ? `\n    description: ${f.description.trim().slice(0, 220)}` : '';
      const cf = (f.customFields || []).filter(c => c && c.name && (c.value != null && c.value !== '')).map(c => `${c.name}=${c.value}`).join(', ');
      const cfLine = cf ? `\n    custom fields: ${cf}` : '';
      // Process-factor values (cure temp, mix time, RPM, pH, … — DOE Matrix "+ Factor"
      // columns). Recorded as INPUTS on the formula, so the AI can answer "what cure
      // temps did I use / does response depend on mix time" and feed find_optimum.
      const fac = (f.factorValues || []).filter(x => x && x.name && x.value != null && x.value !== '').map(x => `${x.name}=${x.value}${x.unit ? ' ' + x.unit : ''}`).join(', ');
      const facLine = fac ? `\n    process factors (DOE inputs): ${fac}` : '';
      // Shelf life drives finished-goods expiry (batch date + shelf life) in Inventory.
      // It is also the TARGET the Stability view judges projected shelf life against.
      const shelfLine = (f.shelfLifeMonths != null && f.shelfLifeMonths !== '') ? `\n    shelf life (target): ${f.shelfLifeMonths} month${(+f.shelfLifeMonths === 1) ? '' : 's'}` : '';
      const stabW = _stabByF.get(f.id) || [];
      const stabLine = stabW.length ? `\n    stability watch: ${stabW.slice(0, 3).map(w => w.kind === 'oos'
        ? `${w.param} OUT OF SPEC`
        : `${w.param} projected shelf life ~${(w.shelfLifeMonths || 0).toFixed(1)} mo from T0${w.ci95Months != null ? ` (95% ~${w.ci95Months.toFixed(1)})` : ''}${w.verdict ? ` → ${w.verdict} vs ${w.targetMonths} mo target` : ' (no target set)'}${w.overdue ? ` · OVERDUE (crossing ~${w.crossDate} already past; re-test)` : ''}`).join('; ')}` : '';
      // Finished (mixed-product) density: the planning density for volume-targeted
      // batches ("250 mL" → mass). Without it the app uses an ideal-mix estimate.
      const fdLine = (() => {
        const fd = f.finishedDensity, dv = fd ? parseFloat(fd.value) : NaN;
        if (!isFinite(dv) || dv <= 0) return '';
        const bu = fd.batchId ? ((db.batches || []).find(x => x.id === fd.batchId)?.uid || null) : null;
        return `\n    finished density: ${dv} g/mL${fd.temp != null && fd.temp !== '' ? ' @ ' + fd.temp + ' °C' : ''} (${fd.source === 'measured' ? 'measured' : 'entered'}${bu ? ' on ' + bu : ''}; volume-targeted batches scale by it)`;
      })();
      // Application / owner / regulatory category — shown in the detail + MCP, so
      // expose them here too so the AI can answer "which formulas does X own", etc.
      const metaBits = [f.application && `application: ${f.application}`, f.owner && `owner: ${f.owner}`, f.regulatoryCategory && `reg category: ${f.regulatoryCategory}`].filter(Boolean).join(' · ');
      const metaLine = metaBits ? `\n    ${metaBits}` : '';
      // Version HISTORY (18l): every save is a snapshot v1, v2… — independent of
      // the Version label column above (a typed "1.0"). Count + the latest one.
      const _hist = (db.formulaVersions || []).filter(v => v && v.formulationId === f.id);
      const _lastV = _hist.reduce((a, v) => (!a || (v.versionNumber || 0) > (a.versionNumber || 0)) ? v : a, null);
      const histLine = _lastV ? `\n    history: ${_hist.length} save${_hist.length === 1 ? '' : 's'} (latest v${_lastV.versionNumber}${_lastV.snapshotAt ? ', ' + flLocalDay(_lastV.snapshotAt) : ''}${_lastV.changeNote ? ': "' + String(_lastV.changeNote).slice(0, 80) + '"' : ''})` : '';
      return _aiCtxRow([f.uid, f.name, _aiActCell(f), f.type, f.status || 'Draft', f.version ? 'v' + f.version : '', f.family, proj ? proj.name : '', _aiCtxFormulaCost(f), ..._fCounts(f.id), comp]) + (tp ? `\n    theoretical: ${tp}` : '') + (nl ? `\n    nutrition label: ${nl}` : '') + (frl ? `\n    fragrance compliance: ${frl}` : '') + (rxl ? `\n    reactive balance: ${rxl}` : '') + procLine + descLine + cfLine + facLine + shelfLine + stabLine + fdLine + metaLine + histLine + _resultsLine('formula', f.id);
    }), (i) => _siForm(_frList.rows[i]));
  _more('formulas', _frList, _siForm);

  // ---- Batches ----
  const _rl_batches = _rowsOf('batches', CAP_BATCH);
  section('BATCHES (' + (db.batches || []).length + ')',
    'uid | formula | added / edited | target | actual yield | status | prepared date | prepared by | process | actual volume | actual mass',
    _rl_batches.rows.map(b => {
      const f = (db.formulations || []).find(x => x.id === b.formulationId);
      const yieldCell = (b.actualYield != null && b.actualYield !== '') ? `${b.actualYield}${b.unit || ''}` : '';
      // Actual volume = measured, else actual mass ÷ measured density (never a sum
      // of per-ingredient volumes). Uses the shared helpers from batches.js.
      const av = (typeof _batchActualVolume === 'function') ? _batchActualVolume(b) : null;
      // No actual → the app's ESTIMATE at the formula's declared finished density
      // (never the ideal-mix estimate), flagged so the model never calls it measured.
      const ev = (!av && typeof _batchEstimatedVolume === 'function') ? _batchEstimatedVolume(b) : null;
      const volCell = av ? ((typeof _fmtBatchVol === 'function') ? _fmtBatchVol(av.liters) : `${av.liters.toFixed(3)}L`) + (av.source === 'measured' ? '' : ' (derived)')
        : ev ? `≈${(typeof _fmtBatchVol === 'function') ? _fmtBatchVol(ev.liters) : ev.liters.toFixed(3) + 'L'} (estimate: ${ev.mass} mass ÷ formula density${ev.batchUid ? ' from ' + ev.batchUid : ''})` : '';
      // Volume-target batches: the planned mass the weigh-out scaled to, and
      // which density did it (declared finished density vs ideal-mix estimate).
      const volTargetLine = (() => {
        if (!f || !(typeof isVolUnit === 'function' && isVolUnit(b.unit)) || typeof scaleCompositionToBatch !== 'function') return '';
        const sc = scaleCompositionToBatch(f, b.targetQuantity, b.unit);
        if (!sc || !sc.density || sc.totalMassKg == null) return '';
        const g = sc.totalMassKg * 1000, mass = g >= 1000 ? `${+(g / 1000).toFixed(3)} kg` : `${+g.toFixed(1)} g`;
        const d = sc.density;
        const src = d.source === 'finished' ? `finished density ${+d.kgPerL.toFixed(4)} g/mL (${d.how === 'measured' ? 'measured' : 'entered'}${d.batchId ? ' on ' + ((db.batches || []).find(x => x.id === d.batchId)?.uid || 'a batch') : ''})` : `ideal-mix ESTIMATE ${+d.kgPerL.toFixed(4)} g/mL (no finished density declared; volumes assumed additive)`;
        return `\n    volume target: ${b.targetQuantity} ${b.unit} ≙ ${mass} at ${src}; rows weigh out to their wt% of that mass, the q.s. row is filled to the mark`;
      })();
      // Actual mass (conserved / additive) — for a volume-unit batch it's
      // derived as measured volume × density (measured, else formula estimate);
      // shown only there, since a mass-unit batch's mass is already its yield.
      const isVol = (typeof isVolUnit === 'function') && isVolUnit(b.unit);
      const mkg = (isVol && typeof _batchActualMassKg === 'function') ? _batchActualMassKg(b) : null;
      const massCell = (mkg && mkg.kg != null) ? (mkg.kg >= 1 ? `${+mkg.kg.toFixed(3)}kg` : `${+(mkg.kg * 1000).toFixed(1)}g`) + (mkg.source === 'vol-density' && mkg.densitySource === 'estimate' ? ' (est)' : '') : '';
      // Per-batch process-factor values (DOE Matrix "+ Factor" at batch grain) —
      // recorded process conditions as DOE INPUTS at the batch (the correct grain).
      const bfac = (b.processFactors || []).filter(x => x && x.name && x.value != null && x.value !== '').map(x => `${x.name}=${x.value}${x.unit ? ' ' + x.unit : ''}`).join(', ');
      const bfacLine = bfac ? `\n    process factors (DOE inputs): ${bfac}` : '';
      // The version it was made on, flagged when the formula has moved on since (dogfood 11 Dec: after a glycerin
      // swap the AI advised stability runs on in-progress batches still made on the old composition).
      const _fvN = b.formulaVersionNumber, _fvLast = (_fvN && f) ? (db.formulaVersions || []).reduce((m, v) => v && v.formulationId === f.id && v.versionNumber > m ? v.versionNumber : m, 0) : 0;
      const _fvCell = _fvN ? ` v${_fvN}${_fvLast > _fvN ? ` (made on an older version; latest v${_fvLast})` : ''}` : '';
      return _aiCtxRow([b.uid, (f ? f.name : '') + _fvCell, _aiActCell(b), `${b.targetQuantity || '?'}${b.unit || ''}`, yieldCell, b.status,
        (b.preparedDate || '').slice(0, 10), b.preparedBy, b.process, volCell, massCell]) + volTargetLine + bfacLine + _aiBatchStockLines(b) + _resultsLine('batch', b.id);
    }), (i) => _siBatch(_rl_batches.rows[i]));
  _more('batches', _rl_batches, _siBatch);

  // ---- Samples ----
  const _rl_samples = _rowsOf('samples', CAP_SAMP);
  section('SAMPLES (' + (db.samples || []).length + ')',
    'uid | name | added / edited | batch | formula | status | prepared date | prepared by | storage',
    _rl_samples.rows.map(s => {
      const b = (db.batches || []).find(b => b.id === s.batchId);
      const f = b ? (db.formulations || []).find(x => x.id === b.formulationId) : null;
      // A sample taken from a raw-material LOT (incoming QC) has no batch: say which lot, and what it took from it.
      const _sl = s.lotId ? (db.lots || []).find(l => l.id === s.lotId) : null;
      const _sli = _sl ? (db.ingredients || []).find(i => i.id === _sl.ingredientId) : null;
      const lotLine = s.lotId ? `\n    lot sample (incoming QC): ${_sli ? _sli.name : 'ingredient'} · lot ${_sl ? (_sl.lotNumber || _sl.uid) : 'deleted'}${s.quantity ? ` · ${s.quantity} ${s.unit || ''} taken` : ''}` : '';
      return _aiCtxRow([s.uid, s.name, _aiActCell(s), b ? b.uid : '', f ? f.name : '', s.status,
        (s.preparedDate || '').slice(0, 10), s.preparedBy, s.storageLocation]) + lotLine + _resultsLine('sample', s.id);
    }), (i) => _siSample(_rl_samples.rows[i]));
  _more('samples', _rl_samples, _siSample);

  // ---- Test reports (richer: date, status, operator, all measurements) ----
  // Usage roll-ups the Usage tabs show (Test Panel / Test Method / Equipment
  // detail) — surfaced on the library rows so "how often is panel X used" /
  // "what does the bench-3 viscometer measure" are answerable from context.
  const _useByPanel = new Map(), _useByMethod = new Map(), _useByEquip = new Map();
  const _tmplNameById = new Map((db.templates || []).map(t => [t.id, t.name || t.uid || '']));
  const _pmByName = new Map((db.parameters || []).map(p => [String(p.name || '').trim().toLowerCase(), p]));
  const _eqByName = new Map((db.equipment || []).map(e => [String(e.name || '').trim().toLowerCase(), e.id]));
  (db.testResults || []).forEach(t => {
    if (t.templateId) _useByPanel.set(t.templateId, (_useByPanel.get(t.templateId) || 0) + 1);
    const seenM = new Set(), seenE = new Set();
    (t.measurements || t.values || []).forEach(m => {
      const pm = m.parameterId ? (db.parameters || []).find(p => p.id === m.parameterId) : _pmByName.get(String(m.parameter || '').trim().toLowerCase());
      if (pm) { const u = _useByMethod.get(pm.id) || { readings: 0, reports: 0, fails: 0 }; u.readings++; if (!seenM.has(pm.id)) { u.reports++; seenM.add(pm.id); } if (typeof _evalPassFail === 'function' && _evalPassFail(m, t.templateId) === 'fail') u.fails++; _useByMethod.set(pm.id, u); }
      let eid = m.equipmentId || (m.instrument ? _eqByName.get(String(m.instrument).trim().toLowerCase()) : '')
        || (pm && (pm.equipmentId || (pm.equipment ? _eqByName.get(String(pm.equipment).trim().toLowerCase()) : ''))) || t.equipmentId
        || (t.instrument ? _eqByName.get(String(t.instrument).trim().toLowerCase()) : '') || '';
      if (eid) { const u = _useByEquip.get(eid) || { measurements: 0, reports: 0, batches: 0 }; u.measurements++; if (!seenE.has(eid)) { u.reports++; seenE.add(eid); } _useByEquip.set(eid, u); }
    });
  });
  (db.batches || []).forEach(b => {
    const ids = new Set();
    if (b.equipmentUsedId) ids.add(b.equipmentUsedId); else if (b.equipmentUsed) { const x = _eqByName.get(String(b.equipmentUsed).trim().toLowerCase()); if (x) ids.add(x); }
    (Array.isArray(b.equipmentUsedList) ? b.equipmentUsedList : []).forEach(e => { if (e && e.equipmentId) ids.add(e.equipmentId); });
    ids.forEach(eid => { const u = _useByEquip.get(eid) || { measurements: 0, reports: 0, batches: 0 }; u.batches++; _useByEquip.set(eid, u); });
  });
  const _rl_testResults = _rowsOf('testResults', CAP_TEST);
  section('TEST REPORTS (' + (db.testResults || []).length + ')',
    'uid | report name | added / edited | sample | formula | panel | date | result (the report\'s roll-up) | performed by | instrument | measurements (param=value unit @instrument-when-it-differs {run conditions} [pass|FAIL|untested] [IN DOUBT: why] when its instrument failed calibration in its window or was Out of service; a ranked grade shows its place on the scale [grade n of N]; a curve / distribution shows the value it is judged on)',
    _rl_testResults.rows.map(t => {
      const samp = (db.samples || []).find(s => s.id === t.sampleId);
      const batch = samp ? (db.batches || []).find(b => b.id === samp.batchId) : null;
      // The sample's own formula (13p) — through a batch only, a sample with no
      // batch showed no formula.
      const fid = (samp && samp.formulationId) || (batch && batch.formulationId) || t.formulationId;
      const form = fid ? (db.formulations || []).find(f => f.id === fid) : null;
      // Instrument is RESOLVED per measurement (override → the parameter's Test
      // Method equipment → this report's default). The raw field is usually
      // empty — blank means inherit — so shipping it unresolved would tell the
      // model almost nothing. Only annotate a measurement when its instrument
      // DIFFERS from the report-level one, so the common case stays terse.
      const runInst = (typeof _trMeasInstrument === 'function') ? (t.instrument || '') : (t.instrument || '');
      const meas = (t.measurements || t.values || []).slice(0, CAP_MEAS)
        .map(m => {
          let ins = '';
          if (typeof _trMeasInstrument === 'function') {
            try { ins = (_trMeasInstrument(m, t) || {}).name || ''; } catch (_) {}
          }
          const also = ((m && m.alsoUsed) || []).map(x => x && x.name).filter(Boolean);
          const insTag = ((ins && ins !== runInst) ? ' @' + ins : '') + (also.length ? ' (also used ' + also.join(', ') + ')' : '');
          // Run conditions the value was measured under (heating rate, which heat,
          // …) — a Tg at 10 K/min second-heat is not comparable to a first-heat one,
          // so the model must see them to reason honestly across runs.
          const condTag = (m.conditions && Object.keys(m.conditions).length)
            ? ' {' + Object.entries(m.conditions).map(([k, v]) => k + '=' + v).join(', ') + '}' : '';
          // Complex types have no scalar `value` (it's a string like "5 points"),
          // so surface the REPRESENTATIVE (time_series → final, distribution →
          // D50) plus a compact shape tag — and, for a time series, whether any
          // timestamp is POINT-replicated (Reading B: repeat readings at one t,
          // averaged). This is distinct from series-level replicates (repeat
          // whole runs, shown in the rolled `results:` summary).
          let valStr = m.value;
          const mtype = (typeof _measType === 'function') ? _measType(m) : (m.type || 'scalar');
          const spec = (typeof _resolveSpec === 'function') ? _resolveSpec(m, t.templateId).spec : null;
          // A ranked grade with its place on the scale, so the model can order
          // grades ("HB [grade 7 of 17]") — 13p.
          if (mtype === 'ordinal' && Array.isArray(m.scale) && m.scale.length) {
            const r = (typeof flMeasNum === 'function') ? flMeasNum(m, { ordinal: 'rank' }).value : NaN;
            if (Number.isFinite(r)) valStr = `${m.value} [grade ${r} of ${m.scale.length}]`;
          }
          if (mtype === 'time_series' || mtype === 'distribution') {
            // The value it is judged on: a distribution at its spec's statistic (D90) — 13p.
            const rep = (typeof _perfTrendScalar === 'function') ? _perfTrendScalar(m, spec) : { value: parseFloat(m.value), redLabel: '' };
            const noBin = mtype === 'distribution' && !Number.isFinite(rep.value) && Array.isArray(m.bins) && m.bins.length;
            const repTxt = Number.isFinite(rep.value)
              ? ((typeof _fmtPerfValue === 'function') ? _fmtPerfValue(rep.value) : rep.value)
              : noBin ? m.bins.map(b => `${b.label} ${b.value}`).join(' · ') : '?';
            let shape;
            if (mtype === 'time_series') {
              const agg = (typeof _tsAggregateByT === 'function') ? _tsAggregateByT(m.points) : [];
              const repd = agg.filter(g => g.n >= 2).length;
              shape = `${agg.length} pts${repd ? `, ${repd} t-replicated mean±sd` : ''}`;
            } else {
              shape = `${(m.bins || []).length} bins`;
            }
            valStr = `${repTxt} (${rep.redLabel || (noBin ? 'no D50 bin' : 'repr')}; ${shape})`;
          }
          const pf = (spec && typeof _evalPassFail === 'function') ? _evalPassFail(m, t.templateId) : '';
          const pfTag = pf === 'pass' ? ' [pass]' : pf === 'fail' ? ' [FAIL]' : pf === 'untested' ? ' [untested]' : '';
          // A reading in doubt (Jun, 30 Nov: "can AI handle in doubt readings?"): its instrument failed calibration in its
          // window, or was Out of service when it was saved. The value and pass / fail stand; the model must say so.
          let doubtTag = '';
          try { const d = typeof flReadingDoubt === 'function' ? flReadingDoubt(m, t) : null; if (d) doubtTag = ` [IN DOUBT: ${d.short || d.why}]`; } catch (_) {}
          return `${m.parameter}=${valStr}${m.unit ? ' ' + m.unit : ''}${insTag}${condTag}${pfTag}${doubtTag}`;
        }).join(', ');
      // testDate / performedBy are the real fields (13p): t.date, t.status and
      // t.operator never existed, so date and operator were always blank.
      const roll = (typeof _testRollupStatus === 'function') ? _testRollupStatus(t.measurements, t.templateId, t) : '';
      return _aiCtxRow([t.uid, t.reportName || '', _aiActCell(t), samp ? samp.uid : '', form ? form.name : '', t.templateId ? (_tmplNameById.get(t.templateId) || '') : '', String(t.testDate || '').slice(0, 10), roll || '', t.performedBy || '', runInst, meas || 'no measurements']);
    }), (i) => _siTest(_rl_testResults.rows[i]));
  _more('test reports', _rl_testResults, _siTest);

  // ---- Secondary sections (full context only — skipped on the lean Groq slice) ----
  if (!lean) {
    // Same rule as Documents → "Lots in stock without CoA" (lotsMissingCoa).
    const _lotCoaMissing = new Set((typeof lotsMissingCoa === 'function') ? lotsMissingCoa(allLots, db.ingredients || []).map(r => r.lot.id) : []);
    section('LOTS (' + allLots.length + ')',
      'uid | ingredient | lot# | remaining | received | expiry | source (manufacturer via supplier) | location | status | CoA (yes / MISSING for an in-stock lot without one / — when not in stock)',
      _rowsOf('lots', CAP_AUX, allLots).rows.map(l => {
        const ing = (db.ingredients || []).find(i => i.id === l.ingredientId);
        const _src = (typeof resolveLotSource === 'function') ? resolveLotSource(l, ing) : null;
        const _srcStr = _src ? (typeof sourceLabel === 'function' ? sourceLabel(_src) : (_src.supplier || '')) : (l.supplier || '');
        return _aiCtxRow([l.uid, ing ? ing.name : '', l.lotNumber, `${l.qtyRemaining != null ? l.qtyRemaining : '?'} ${l.unit || ''}`,
          flLocalDay(l.receivedDate), flLocalDay(l.expiryDate), _srcStr, l.location, l.status,
          _lotCoaMissing.has(l.id) ? 'MISSING' : ((parseFloat(l.qtyRemaining) > 0 && l.status !== 'rejected') ? 'yes' : '—')]) + _aiLotStateLines(l);
      }));

    // Inventory › Locations (34t): what is physically stored where, so "what's in Freezer 2?" and "where is lot X?"
    // read off one section. Same rule as the page: lots with some left, batches with stock, samples not discarded.
    if (typeof flLocItems === 'function') {
      const _locMap = new Map();
      try { flLocItems().forEach(it => { const k = it.loc || ''; if (!_locMap.has(k)) _locMap.set(k, []); _locMap.get(k).push(it); }); } catch (_) {}
      if (_locMap.size) section('LOCATIONS (' + [..._locMap.keys()].filter(Boolean).length + ' places; "No location" = lots and batches with stock nobody placed)',
        'location | lots | batches | samples | items there (kind uid name qty)',
        [..._locMap.entries()].sort((a, b) => (!a[0]) - (!b[0]) || a[0].localeCompare(b[0])).map(([k, its]) => {
          const n = kind => its.filter(i => i.kind === kind).length;
          const shown = its.filter(i => k || i.kind !== 'sample');
          return _aiCtxRow([k || 'No location', n('lot'), n('batch'), k ? n('sample') : '—',
            shown.slice(0, 25).map(i => `${i.kind} ${i.uid || ''} ${i.name || ''}${i.qty != null ? ' ' + (+(+i.qty).toFixed(3)) + ' ' + (i.unit || '') : ''}${i.held ? ' (on hold)' : ''}`).join('; ') + (shown.length > 25 ? `; +${shown.length - 25} more` : '')]);
        }));
    }

    // Suppliers (traceability Phase 2): the entity behind the source/lot supplier
    // strings — approved-for count, lots on hand, open trials, disqualified.
    if (typeof _supRows === 'function' && (db.suppliers || []).length) {
      const _srows = _supRows();
      section('SUPPLIERS (' + _srows.length + ')',
        'uid | name | kind | country | ingredients approved | lots on hand | trial sources | disqualified sources | last received | attachments',
        _rowsOf('suppliers', CAP_AUX, _srows).rows.map(r => {
          const _sup = (db.suppliers || []).find(x => x.id === r.id || (r.uid && x.uid === r.uid));
          return _aiCtxRow([r.uid, r.name, r.kind, r.country, r.ingredientCount, r.onHandLots, r.trial, r.disqualified, r.lastReceived, ((_sup && _sup.fileAttachments) || []).length]);
        }));
    }

    // measurements / reports = readings whose RESOLVED instrument is this unit
    // (named on the row, inherited from the Test Method, or the report default);
    // batches = production runs that record it as used equipment.
    section('EQUIPMENT (' + (db.equipment || []).length + ')',
      'uid | name | category | model | manufacturer | status | location | owner | measurements | reports | batches | calibration (state · next due · last · every N mo; state = ok | soon (≤30 d) | overdue | failed | never; "-" = not tracked)',
      _rowsOf('equipment', CAP_AUX).rows.map(e => { const u = _useByEquip.get(e.id) || { measurements: 0, reports: 0, batches: 0 }; return _aiCtxRow([e.uid, e.name, e.category, e.model, e.manufacturer, e.status, e.location, e.owner, u.measurements, u.reports, u.batches, _aiCtxCal(e)]); }));

    // `run conditions` = the settings each measurement using this method
    // captures (e.g. Storage temp/RH, heating rate). Empty for methods that
    // declare none — so the AI can answer "which methods have conditions
    // defined?" from data instead of guessing at names.
    section('TEST METHODS (' + (db.parameters || []).length + ')',
      'uid | name | analyte | category | type | unit | method | spec | run conditions | retired | readings | reports | failing readings  — readings / reports / failing readings are EXACT counts over every test report: rank methods by these',
      _rowsOf('parameters', CAP_AUX).rows.map(p => _aiCtxRow([p.uid, p.name, p.analyte, p.category, p.type, p.defaultUnit, p.defaultMethod, p.specRaw,
        (Array.isArray(p.conditions) ? p.conditions : []).map(c => {
          const nm = c.label || c.key || '';
          if (!nm) return '';
          if (c.type === 'choice' && Array.isArray(c.options) && c.options.length) return `${nm} (choice: ${c.options.join(' / ')})`;
          return `${nm} (${c.type || 'text'}${c.unit ? ' ' + c.unit : ''})`;
        }).filter(Boolean).join('; '),
        p.retired ? 'retired' : '', (_useByMethod.get(p.id) || {}).readings || 0, (_useByMethod.get(p.id) || {}).reports || 0, (_useByMethod.get(p.id) || {}).fails || 0])));

    // Test Panels (reusable parameter sets) — answers "which panel for X?" /
    // "panels with viscosity" / "required vs optional params".
    section('TEST PANELS (' + (db.templates || []).length + ')',
      'uid | name | industry | parameters | description | used in reports',
      _rowsOf('templates', CAP_AUX).rows.map(t => _aiCtxRow([
        t.uid, t.name,
        Array.isArray(t.industry) ? t.industry.join('/') : (t.industry || ''),
        (t.parameters || []).map(p => p.parameter || p.name || '').filter(Boolean).join('; '),
        t.description, _useByPanel.get(t.id) || 0])));

    // Step Presets (reusable procedure steps) — "what's the temp for the
    // heat-and-mix step?" / "presets for emulsions".
    // `steps` = the step actions joined — the same text the smart view's
    // hasHeat/hasCool/hasMix flags are derived from, so "presets that use heat"
    // grounds. duration/temperature/rpm are the numeric process fields.
    section('STEP PRESETS (' + (db.procedureTemplates || []).length + ')',
      'uid | name | industry | duration | temperature | rpm | equipment | steps | description',
      _rowsOf('procedureTemplates', CAP_AUX).rows.map(t => _aiCtxRow([
        t.uid, t.name,
        Array.isArray(t.industry) ? t.industry.join('/') : (t.industry || ''),
        t.duration, t.temperature, t.rpm, t.equipment,
        (Array.isArray(t.steps) ? t.steps : []).map(s => s && (s.action || s.type)).filter(Boolean).join('; '),
        t.description])));

    // Saved DOE designs — the recipe behind a batch of runs. Lets the AI answer
    // "why do these formulations exist", "what were the ranges", "which design
    // had constraints" without the user re-typing any of it.
    section('DOE DESIGNS (' + (db.doeDesigns || []).length + ')',
      'uid | name | design type | model | runs | factors (low-high) | constraints | mixture | base formula (balance) | D-efficiency | response | project | created',
      _rowsOf('doeDesigns', CAP_AUX).rows.map(d => {
        const proj = d.projectId ? (db.projects || []).find(p => p.id === d.projectId) : null;
        const ixf = typeof flDoeIndexFactor === 'function' ? flDoeIndexFactor(d) : null;
        const facs = [...(d.factors || []).map(x => `${x.name || x.ingredientId || x.formulationId} ${x.low}-${x.high}${x.unit || '%'}`), ixf ? `${ixf.name} at ${ixf.levels.join(', ')}${ixf.unit}` : ''].filter(Boolean).join('; ');
        const cons = (d.constraints || []).map(c =>
          (typeof _asmDoeConstraintLabel === 'function') ? _asmDoeConstraintLabel(c) : '').filter(Boolean).join('; ');
        const _mdl = ({
          'scheffe-linear': 'Scheffe linear (mixture)',
          'scheffe-quadratic': 'Scheffe quadratic (mixture)',
          'scheffe-cubic': 'Scheffe special cubic (mixture)',
          'quadratic-int': 'quadratic + interactions',
        })[(d.settings || {}).doptModel] || (d.settings || {}).doptModel || '';
        return _aiCtxRow([
          d.uid, d.name, d.designType, _mdl, d.runCount, facs, cons,
          d.mixtureMode ? 'yes' : '',
          (() => {   // a design on a base: every run is that recipe with the factors changed
            const st = d.settings || {};
            if (!st.baseFormulaId) return '';
            const bf = (db.formulations || []).find(x => x.id === st.baseFormulaId);
            const bal = st.baseBalanceId ? ((db.ingredients || []).find(i => i.id === st.baseBalanceId) || (db.formulations || []).find(x => x.id === st.baseBalanceId) || {}).name : '';
            return (bf ? (bf.name || bf.uid) : '(deleted formula)') + (bal ? ` (${bal})` : '');
          })(),
          Number.isFinite(d.dEfficiency)
            ? d.dEfficiency.toFixed(0) + '%' + ((d.dEfficiencyKind === 'relative' || /^scheffe-/.test(String((d.settings || {}).doptModel || ''))) ? ' (relative, mixture)' : ' (absolute)')
            : '',
          d.responseText, proj ? proj.name : '',
          flLocalDay(d.createdAt)]);
      }));
    _more('DOE designs', _rowsOf('doeDesigns', CAP_AUX));

    // Notebook / ELN — the lab's free-text record (observations, decisions,
    // deviations), attached to a formula/batch/sample/etc. Entirely absent from
    // context before, so the AI was blind to everything logged here. Body is
    // rich text → strip tags + cap. Newest first (they carry a timestamp).
    const _nbColl = { formulation: 'formulations', formula: 'formulations', ingredient: 'ingredients', batch: 'batches', sample: 'samples', test: 'testResults', testResult: 'testResults', project: 'projects', equipment: 'equipment', parameter: 'parameters', template: 'templates', procedureTemplate: 'procedureTemplates' };
    const _nbLabel = (n) => {
      const coll = db[_nbColl[n.entityType] || (String(n.entityType || '') + 's')] || [];
      const rec = coll.find(x => x.id === n.entityId);
      return rec ? `${rec.uid || ''} ${rec.name || rec.reportName || ''}`.trim() : (n.entityType || '');
    };
    const _nbEntries = (db.notebookEntries || []).slice().sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || '')));
    section('NOTEBOOK / ELN (' + (db.notebookEntries || []).length + ')',
      'linked to | date | author | note',
      _rowsOf('notebookEntries', CAP_AUX, _nbEntries).rows.map(n => {
        const txt = String(n.body || '').replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/gi, ' ').replace(/\s+/g, ' ').trim();
        const atts = (n.attachments || []).length ? ` [${(n.attachments || []).length} file(s)]` : '';
        // A retracted note (12r) was withdrawn by its author: say so up front, so
        // it is never cited as a finding.
        const ret = (n.retracted && typeof n.retracted === 'object') ? `[RETRACTED ${flLocalDay(n.retracted.at)}: ${String(n.retracted.reason || '').slice(0, 120)}] ` : '';
        return _aiCtxRow([_nbLabel(n), flLocalDay(n.ts), n.author, ret + (txt.length > 240 ? txt.slice(0, 240) + '…' : txt) + atts]);
      }));
    _more('notebook entries', _rowsOf('notebookEntries', CAP_AUX, _nbEntries));
  }

  // 2b (0201/0202): discussions beside records and work requests (js/talk.js keeps a fresh copy; walls and the owner's
  // AI switch already applied). Comments newest first; requests open first. A retracted comment is marked, never a finding.
  const _talk = typeof flTalkAiRows === 'function' ? flTalkAiRows() : null;
  if (_talk) {
    const where = (x) => x.entity_type === 'request' ? (() => { const r = _talk.requests.find(q => q.id === x.entity_id); return r ? `${_talk.req(r)} ${r.title}` : 'a request'; })()
      : /^view:/.test(x.entity_type || '') ? `shared view "${_talk.label(x.entity_type, x.entity_id)}"`   // VT (0225)
      : _talk.label(x.entity_type, x.entity_id);
    const live = _talk.comments.filter(x => x.kind === 'comment').slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    if (live.length) section('DISCUSSIONS (' + live.length + ' comments)',
      'on | when | who | comment',
      live.slice(0, 80).map(x => _aiCtxRow([where(x) + (x.context && x.context.tab ? ` (${x.context.tab} tab)` : ''), flLocalDay(x.created_at), x.author_name || '',
        (x.retracted_at ? '(unsent a message)' : String(x.body || '').replace(/\s+/g, ' ').slice(0, 240))])));
    const order = { blocked: 0, open: 1, in_progress: 2, done: 3, cancelled: 4 };
    const reqs = _talk.requests.slice().sort((a, b) => (order[a.status] - order[b.status]) || String(a.due || '9999').localeCompare(String(b.due || '9999')));
    if (reqs.length) section('WORK REQUESTS (' + reqs.length + ')',
      'request | status | for | asked by | due | on | note',
      reqs.slice(0, 80).map(r => _aiCtxRow([_talk.req(r) + ' ' + r.title, String(r.status).replace('_', ' ') + (r.status === 'blocked' && r.blocked_reason ? ': ' + r.blocked_reason : ''),
        _talk.name(r.assignee), r.asked_by_email || '', r.due || '', r.entity_type ? _talk.label(r.entity_type, r.entity_id) : '', String(r.note || '').slice(0, 160)])));
  }

  return lines.join('\n');
}

// ---- Clickable record UIDs in AI answers --------------------------------
// Every entity carries a stable UID (PROJ-001, FORM-012, …). The AI references
// records by UID (it's the first column of every context table), so we turn any
// UID it mentions into a link to that record's detail page — but ONLY when the
// UID actually resolves to a record (a hallucinated/unknown UID stays plain
// text, so there are never dead links).
// Two prefix conventions exist in real data: core records (db.js genUid) use
// FORM/SAMP/TEST, and every demo does too since build 36m, but demos loaded
// before that carry FRM/SMP/TST (and the Large DOE demo INGR). Map both — the
// resolver matches the literal uid against the array, so an unused variant
// simply never resolves.
const _AI_UID_ROUTES = {
  PROJ:  { key: 'projects',     route: 'project-detail' },
  ING:   { key: 'ingredients',  route: 'ingredient-detail' },
  INGR:  { key: 'ingredients',  route: 'ingredient-detail' },  // DOE demo minted INGR-### before 36m
  FORM:  { key: 'formulations', route: 'formulation-detail' },
  FRM:   { key: 'formulations', route: 'formulation-detail' },
  BATCH: { key: 'batches',      route: 'batch-detail' },
  SAMP:  { key: 'samples',      route: 'sample-detail' },
  SMP:   { key: 'samples',      route: 'sample-detail' },
  TEST:  { key: 'testResults',  route: 'test-detail' },
  TST:   { key: 'testResults',  route: 'test-detail' },
  TMPL:  { key: 'templates',    route: 'template-detail' },
  PARAM: { key: 'parameters',   route: 'parameter-detail' },
  EQP:   { key: 'equipment',    route: 'equipment-detail' },
  SUP:   { key: 'suppliers',    route: 'supplier-detail' },
};
// Suffix allows lettered/multi-segment UIDs (PROJ-DEMO, ING-DEMO-WATER,
// PROJ-DEMO-TR) as well as the usual PREFIX-###. Only real, resolving UIDs are
// linked (see the db lookup in _aiLinkifyUids), so a broad pattern can never
// produce a dead link — it just recognizes more valid UID shapes. INGR before
// ING so the longer prefix wins the alternation.
const _AI_UID_RX = /\b(PROJ|INGR|ING|FORM|FRM|BATCH|SAMP|SMP|TEST|TST|TMPL|PARAM|EQP|SUP)-[A-Z0-9]+(?:-[A-Z0-9]+)*\b/g;

// Wrap each KNOWN record UID in `html` with a navigate() link. `dbArg` defaults
// to the global db (injectable for tests). PURE given (html, db).
function _aiLinkifyUids(html, dbArg) {
  const D = dbArg || (typeof db !== 'undefined' ? db : {});
  return String(html == null ? '' : html).replace(_AI_UID_RX, (m, prefix) => {
    const spec = _AI_UID_ROUTES[prefix];
    if (!spec) return m;
    const rec = (D[spec.key] || []).find(x => (x.uid || '').toUpperCase() === m.toUpperCase());
    if (!rec || !rec.id) return m;   // unknown UID → leave as plain text (no dead link)
    return `<a class="ai-link" onclick="aiNav('${spec.route}','${rec.id}')">${m}</a>`;
  });
}

// ---- Render Gemini response (simple markdown-lite) ----
// Models sometimes ignore the "plain text math" instruction and emit LaTeX
// (e.g. `$4{,}000 \text{ g} \times 1.5\% = 60 \text{ g}$`). This chat has no
// math renderer, so that shows up as scrambled characters. Convert the common
// arithmetic markup back to plain text before the Markdown pass. Currency
// ($4,000) is left alone — only $…$ spans that carry a backslash command, or a
// symbol with a sub- or superscript ($Q_{10}$, $k$, $R^2$; Jun, 1 Nov), are
// treated as math.
// x_{10} → x₁₀, R^2 → R²; a script with no Unicode form stays as written (T_ref).
const _AI_SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋', a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ' };
const _AI_SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', n: 'ⁿ', i: 'ⁱ' };
function _aiScripts(m) {
  const conv = (body, map) => [...body].every(c => map[c]) ? [...body].map(c => map[c]).join('') : null;
  return m.replace(/([_^])(?:\{([^{}]*)\}|([A-Za-z0-9+\-]))/g, (all, op, braced, one) => {
    const body = braced != null ? braced : one;
    const out = conv(body, op === '_' ? _AI_SUB : _AI_SUP);
    return out != null ? out : op + body;
  });
}
function _aiDeLatex(text) {
  if (!text || (text.indexOf('\\') === -1 && text.indexOf('$') === -1)) return text;
  // 1. Unwrap block/inline math delimiters, keeping the inner expression.
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (a, m) => _aiScripts(m))
             .replace(/\\\[([\s\S]*?)\\\]/g, (a, m) => _aiScripts(m))
             .replace(/\\\(([\s\S]*?)\\\)/g, (a, m) => _aiScripts(m))
             .replace(/\$([^$\n]*\\[a-zA-Z][^$\n]*)\$/g, (a, m) => _aiScripts(m))   // $…\cmd…$
             // $k$, $Q_{10}$, $E_a$, $R^2$: a letter, optionally scripted; a price ($12) never starts with a letter
             .replace(/\$([A-Za-z](?:[A-Za-z]{0,3})?(?:[_^](?:\{[^{}$\n]{1,12}\}|[A-Za-z0-9]))*)\$/g, (a, m) => _aiScripts(m));
  // 2. Replace the LaTeX commands the model tends to emit for arithmetic.
  text = text
    .replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\d?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/$2')
    .replace(/\\times/g, '×').replace(/\\div/g, '÷').replace(/\\cdot/g, '·')
    .replace(/\\pm/g, '±').replace(/\\approx/g, '≈')
    .replace(/\\leq/g, '≤').replace(/\\geq/g, '≥').replace(/\\neq/g, '≠')
    .replace(/\\(?:rightarrow|to)\b/g, '→')
    .replace(/\\%/g, '%').replace(/\\\$/g, '$').replace(/\\&/g, '&')
    .replace(/\\left|\\right/g, '')
    .replace(/\\[ ,;:!]/g, ' ')      // LaTeX thin/med spaces → a normal space
    .replace(/\{,\}/g, ',');         // 4{,}000 → 4,000
  return text;
}

function renderGeminiMarkdown(text) {
  // Strip any LaTeX math markup the model emitted despite being told not to.
  text = _aiDeLatex(text);
  // Escape BEFORE any markdown transform, because the result goes straight to
  // innerHTML (the streaming bubble and the persisted thread both do). Without
  // this, HTML in the model's reply renders live — and the model's reply quotes
  // the user's own records, which arrive raw in the prompt from buildDbContext.
  // So an ingredient named `<img src=x onerror=…>` — plantable by a CSV/paste
  // import, or by any member of a shared workspace — executes in the reader's
  // session as soon as the assistant echoes the name back. There is no CSP to
  // fall back on. The user and error turns already escape (see _aiRenderThread);
  // the assistant turn was the one path that did not.
  //
  // Order matters: _aiDeLatex emits no markup, so escaping after it is safe, and
  // every transform below emits ITS OWN tags after this point — bold, code,
  // headers, UID links and GHS pictograms all still render.
  text = esc(text);
  // Bold **text**
  text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  // Inline code `code`
  text = text.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Headers ## text — readable indigos on the light AI bubble (the old light
  // lavenders #c7d2fe/#a5b4fc/#818cf8 washed out; size + shade give hierarchy).
  text = text.replace(/^### (.+)$/gm, '<strong style="font-size:14px;color:var(--dk-indigo-fg, #4f46e5)">$1</strong>');
  text = text.replace(/^## (.+)$/gm, '<strong style="font-size:15px;color:var(--dk-indigo-fg, #4338ca)">$1</strong>');
  text = text.replace(/^# (.+)$/gm, '<strong style="font-size:16px;color:var(--dk-indigo-fg, #3730a3)">$1</strong>');
  // Horizontal rule: a line of only --- / *** / ___ (3+) → a divider. Must run
  // BEFORE the bullet transform (which would otherwise treat "- " ... no — a bare
  // "---" has no trailing text so bullets skip it, but ordering keeps it clear)
  // and it never matches a table separator row (those carry '|').
  text = text.replace(/^\s*([-*_])\1{2,}\s*$/gm, '<hr class="ai-hr">');
  // Bullet points
  text = text.replace(/^[-*] (.+)$/gm, '• $1');
  // Clickable record UIDs (PROJ-001 → its project page). Runs on the rendered
  // text; only resolving UIDs become links, so this never produces dead links.
  text = _aiLinkifyUids(text);
  // GHS pictogram shortcodes: [ghs:flame] → the inline hazard diamond, so the
  // AI can SHOW a pictogram (not just name it) when discussing ingredient safety.
  // Only known keys are swapped; an unknown key is left as literal text.
  if (typeof ghsPictogramSvg === 'function' && /\[ghs:/i.test(text)) {
    const valid = (typeof GHS_PICTOGRAMS !== 'undefined') ? GHS_PICTOGRAMS : null;
    text = text.replace(/\[ghs:\s*([a-z-]+)\s*\]/gi, (m, k) => {
      const key = k.toLowerCase();
      if (valid && !valid[key]) return m;
      const label = (valid && valid[key]) ? valid[key].label : key;
      return `<span class="ai-ghs" title="${label}">${ghsPictogramSvg(key, 18)}</span>`;
    });
  }
  // GitHub-style tables — LAST, so cells keep their inline marks (bold / links /
  // pictograms already rendered above). Without this a `| a | b |` +
  // `|:---|:---|` block leaks as literal text (including the separator row).
  text = _aiRenderMarkdownTables(text);
  return text;
}

// Turn markdown table blocks into <table> HTML. Operates on the already-escaped
// + inline-rendered text. A block = a row containing '|' immediately followed by
// a separator row (cells of dashes, optional leading/trailing colons). Cells may
// stack values with an (escaped) <br> — the ONLY tag re-enabled inside a cell
// (a line break has no XSS vector); everything else stays escaped.
function _aiRenderMarkdownTables(text) {
  if (text.indexOf('|') === -1) return text;
  const lines = text.split('\n');
  const sepCell = /^:?-{2,}:?$/;
  const split = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  const isSep = (l) => { if (l.indexOf('|') === -1) return false; const cs = split(l); return cs.length >= 1 && cs.every(c => sepCell.test(c)); };
  const cell = (c) => c.replace(/&lt;br\s*\/?&gt;/gi, '<br>');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].indexOf('|') !== -1 && i + 1 < lines.length && isSep(lines[i + 1])) {
      const header = split(lines[i]);
      i += 2;
      const body = [];
      while (i < lines.length && lines[i].trim() !== '' && lines[i].indexOf('|') !== -1 && !isSep(lines[i])) { body.push(split(lines[i])); i++; }
      i--;   // step back so the for-loop's ++ lands on the first non-table line
      const th = header.map(h => `<th>${cell(h)}</th>`).join('');
      const trs = body.map(r => `<tr>${r.map(c => `<td>${cell(c)}</td>`).join('')}</tr>`).join('');
      out.push(`<div style="overflow-x:auto;margin:6px 0"><table class="ai-analysis-tbl"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table></div>`);
    } else {
      out.push(lines[i]);
    }
  }
  return out.join('\n');
}

// Transient assistant status (key saved/cleared, no-key warning). The thread is
// now the conversation surface, so these one-off notices route to a toast.
function showGeminiMsg(text, isError) {
  if (typeof toast === 'function') { toast(text); return; }
  console[isError ? 'warn' : 'log']('[AI]', text);
}

// ---- AI Assistant view (sidebar entry → 'ai') ----
// AI Assistant is a right-docked drawer (copilot style) — it overlays the
// current view so you can ask about whatever data you're looking at and see
// the answer on the right without leaving the page.
//
// The assistant is a MULTI-TURN chat: _aiConversation holds the running
// transcript ([{role:'user'|'assistant', content}]) so follow-ups ("what about
// rice?") carry context, and the thread renders every turn as a bubble instead
// of overwriting a single answer panel. The history lives in module scope, so it
// survives closing/reopening the drawer, and a reload through the tab's copy below
// (cleared by "New chat" or closing the tab). Each turn re-sends the running history to the model.
let _aiConversation = [];
// Kept per workspace across reloads (Jun, 2026-10-22: "yes, keep it per workspace"): the transcript is mirrored into
// this tab's sessionStorage under the person AND the workspace, so a reload brings the chat back, switching
// workspace shows that workspace's chat, another person signing in on the tab never sees it, and closing the tab
// clears it. Nothing leaves the device. Capped (newest 60 turns, ~400 KB); storage that refuses just means no copy.
const _AI_CHAT_MAX_TURNS = 60, _AI_CHAT_MAX_CHARS = 400000;
let _aiChatLoadedKey = null;
function _aiChatKey() {
  let u = null;
  try { u = (window.__pro && typeof window.__pro.getCurrentUser === 'function') ? window.__pro.getCurrentUser() : null; } catch (_) { u = null; }
  return 'formlab_ai_chat:' + (u ? `${u.id || 'user'}:${u.workspaceId || 'own'}` : 'local');
}
function _aiChatSave() {
  if (!_aiChatLoadedKey) return;
  try {
    let turns = _aiConversation.slice(-_AI_CHAT_MAX_TURNS), json = JSON.stringify(turns);
    while (json.length > _AI_CHAT_MAX_CHARS && turns.length > 1) { turns = turns.slice(1); json = JSON.stringify(turns); }
    if (turns.length) sessionStorage.setItem(_aiChatLoadedKey, json); else sessionStorage.removeItem(_aiChatLoadedKey);
  } catch (_) {}
}
// Bring in this person's chat for the workspace now open (first open, after a reload, after a workspace switch).
function _aiChatSync() {
  const k = _aiChatKey();
  if (k === _aiChatLoadedKey) return;
  if (_aiChatLoadedKey) _aiChatSave();   // the workspace left behind keeps its chat
  let turns = [];
  try { const raw = sessionStorage.getItem(k); const v = raw ? JSON.parse(raw) : []; if (Array.isArray(v)) turns = v.filter(t => t && typeof t === 'object' && typeof t.role === 'string'); } catch (_) { turns = []; }
  _aiConversation = turns;
  _aiChatLoadedKey = k;
}
// In-flight request handles so the user can Stop a generation. _aiAbort is the
// AbortController for a live network call; _aiMockTimer is the mock-mode timeout.
let _aiAbort = null;
let _aiMockTimer = null;

function _aiSampleQueries() {
  // Empty workspace → onboarding prompts
  const formCount = db.formulations?.length || 0;
  const ingCount  = db.ingredients?.length  || 0;
  if (formCount < 2 && ingCount < 3) {
    return [
      flMsg('ui.gem.q_i_m_new_to_formlab_what_should_i_set_up_first', { p0: 'TTLab' }, "I'm new to {{p0}} — what should I set up first?"),
      flMsg('ui.gem.q_what_s_the_difference_between_ingredients_and_formul', null, "What's the difference between ingredients and formulas?"),
      flMsg('ui.gem.q_walk_me_through_adding_my_first_formula', null, "Walk me through adding my first formula"),
      flMsg('ui.gem.q_what_are_the_key_features_i_should_know_about', null, "What are the key features I should know about?"),
    ];
  }
  // View-specific prompts
  const view = document.body?.dataset?.view || '';
  const byView = {
    ingredients:      [flMsg('ui.gem.q_which_of_my_ingredients_are_flagged_as_hazardous', null, "Which of my ingredients are flagged as hazardous?"), flMsg('ui.gem.q_what_are_my_most_expensive_ingredients_by_cost_kg', null, "What are my most expensive ingredients by cost/kg?"), flMsg('ui.gem.q_which_ingredients_have_low_or_no_stock', null, "Which ingredients have low or no stock?"), flMsg('ui.gem.q_explain_the_smart_query_syntax_for_search_filter', null, "Explain the smart query syntax for Search & filter")],
    formulations:     [flMsg('ui.gem.q_which_formulas_are_still_in_draft_status', null, "Which formulas are still in Draft status?"), flMsg('ui.gem.q_compare_cost_per_kg_across_my_approved_formulas', null, "Compare cost per kg across my approved formulas"), flMsg('ui.gem.q_what_are_theoretical_parameters_in_formlab', { p0: 'TTLab' }, "What are theoretical parameters in {{p0}}?"), flMsg('ui.gem.q_which_formulas_share_the_most_ingredients', null, "Which formulas share the most ingredients?")],
    batches:          [flMsg('ui.gem.q_show_me_completed_batches_from_the_last_month', null, "Show me completed batches from the last month"), flMsg('ui.gem.q_which_batches_have_failing_test_results', null, "Which batches have failing test results?"), flMsg('ui.gem.q_what_is_the_difference_between_a_batch_and_a_sample', null, "What is the difference between a batch and a sample?"), flMsg('ui.gem.q_which_formulas_have_the_most_batch_runs', null, "Which formulas have the most batch runs?")],
    samples:          [flMsg('ui.gem.q_which_samples_haven_t_been_tested_yet', null, "Which samples haven't been tested yet?"), flMsg('ui.gem.q_which_samples_are_linked_to_failing_test_results', null, "Which samples are linked to failing test results?"), flMsg('ui.gem.q_how_do_samples_relate_to_batches_in_formlab', { p0: 'TTLab' }, "How do samples relate to batches in {{p0}}?"), flMsg('ui.gem.q_show_me_samples_prepared_in_the_last_30_days', null, "Show me samples prepared in the last 30 days")],
    testing:          [flMsg('ui.gem.q_which_test_reports_have_failing_parameters', null, "Which test reports have failing parameters?"), flMsg('ui.gem.q_summarize_test_results_across_my_latest_batches', null, "Summarize test results across my latest batches"), flMsg('ui.gem.q_which_parameters_are_tested_most_often', null, "Which parameters are tested most often?"), flMsg('ui.gem.q_which_tests_are_missing_spec_limits', null, "Which tests are missing spec limits?")],
    'test-analytics': [flMsg('ui.gem.q_explain_the_coverage_matrix_and_how_to_read_it', null, "Explain the Coverage Matrix and how to read it"), flMsg('ui.gem.q_what_does_failure_analysis_show', null, "What does Failure Analysis show?"), flMsg('ui.gem.q_which_parameters_have_the_most_failures', null, "Which parameters have the most failures?"), flMsg('ui.gem.q_explain_parameter_rankings_mode', null, "Explain Parameter Rankings mode")],
    stability:        [flMsg('ui.gem.q_which_formulas_show_the_most_drift_over_time', null, "Which formulas show the most drift over time?"), flMsg('ui.gem.q_explain_what_stability_trends_measures', null, "Explain what Stability & Trends measures"), flMsg('ui.gem.q_what_does_r_mean_in_the_trend_line', null, "What does R² mean in the trend line?"), flMsg('ui.gem.q_which_samples_have_the_steepest_decline', null, "Which samples have the steepest decline?")],
    compare:          [flMsg('ui.gem.q_explain_the_compare_view_and_what_yellow_highlights', null, "Explain the Compare view and what yellow highlights mean"), flMsg('ui.gem.q_what_is_the_best_way_to_compare_formulas', null, "What is the best way to compare formulas?"), flMsg('ui.gem.q_how_do_i_add_a_test_to_the_comparison', null, "How do I add a test to the comparison?"), flMsg('ui.gem.q_summarize_the_key_differences_in_my_selected_tests', null, "Summarize the key differences in my selected tests")],
    parameters:       [flMsg('ui.gem.q_what_are_theoretical_parameters_and_how_do_i_add_one', null, "What are theoretical parameters and how do I add one?"), flMsg('ui.gem.q_how_do_i_add_a_parameter_with_spec_limits', null, "How do I add a parameter with spec limits?"), flMsg('ui.gem.q_what_is_the_difference_between_a_parameter_and_a_tes', null, "What is the difference between a parameter and a test method?"), flMsg('ui.gem.q_which_parameters_are_used_most_often_in_my_test_repo', null, "Which parameters are used most often in my test reports?")],
    'doe-matrix':     [flMsg('ui.gem.q_what_is_a_doe_matrix_and_how_do_i_use_it', null, "What is a DOE matrix and how do I use it?"), flMsg('ui.gem.q_how_do_i_interpret_the_doe_correlation_heatmap', null, "How do I interpret the DOE correlation heatmap?"), flMsg('ui.gem.q_what_is_the_difference_between_doe_matrix_and_find_b', null, "What is the difference between DOE Matrix and Find by Results?"), flMsg('ui.gem.q_how_do_i_set_up_a_new_experiment_in_doe_matrix', null, "How do I set up a new experiment in DOE Matrix?")],
    projects:         [flMsg('ui.gem.q_show_me_active_projects_and_their_formula_counts', null, "Show me active projects and their formula counts"), flMsg('ui.gem.q_which_projects_are_past_their_target_launch_date', null, "Which projects are past their target launch date?"), flMsg('ui.gem.q_how_do_projects_relate_to_formulas_and_batches', null, "How do projects relate to formulas and batches?"), flMsg('ui.gem.q_summarize_the_status_of_my_current_projects', null, "Summarize the status of my current projects")],
    'find-results':   [flMsg('ui.gem.q_how_does_find_by_results_work', null, "How does Find by Results work?"), flMsg('ui.gem.q_find_formulas_where_ph_is_above_7', null, "Find formulas where pH is above 7"), flMsg('ui.gem.q_what_parameters_can_i_search_by', null, "What parameters can I search by?"), flMsg('ui.gem.q_find_all_approved_formulas_with_viscosity_above_100', null, "Find all approved formulas with Viscosity above 100")],
    equipment:        [flMsg('ui.gem.q_which_equipment_is_overdue_for_calibration', null, "Which equipment is overdue for calibration?"), flMsg('ui.gem.q_list_all_active_equipment_by_category', null, "List all active equipment by category"), flMsg('ui.gem.q_what_equipment_is_used_most_often', null, "What equipment is used most often?"), flMsg('ui.gem.q_which_equipment_hasn_t_been_used_in_any_test_report', null, "Which equipment hasn't been used in any test report?")],
    documents:        [flMsg('ui.gem.q_what_types_of_documents_can_i_attach_in_formlab', { p0: 'TTLab' }, "What types of documents can I attach in {{p0}}?"), flMsg('ui.gem.q_show_me_documents_expiring_in_the_next_30_days', null, "Show me documents expiring in the next 30 days"), flMsg('ui.gem.q_how_do_i_link_a_document_to_a_formula', null, "How do I link a document to a formula?"), flMsg('ui.gem.q_which_records_have_no_attached_documents', null, "Which records have no attached documents?")],
  };
  return byView[view] || [
    flMsg('ui.gem.q_what_ingredients_appear_in_more_than_half_my_formula', null, "What ingredients appear in more than half my formulas?"),
    flMsg('ui.gem.q_compare_cost_per_kg_across_all_approved_formulas', null, "Compare cost per kg across all approved formulas"),
    flMsg('ui.gem.q_which_tests_have_failing_results_this_month', null, "Which tests have failing results this month?"),
    flMsg('ui.gem.q_which_formulas_have_the_most_batch_runs_2', null, "Which formulas have the most batch runs?"),
  ];
}

// The API-key button's icon (a key, not a gear: it sets the key, nothing else).
function _aiKeySvg(px) {
  return `<svg viewBox="0 0 16 16" width="${px}" height="${px}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5.5" cy="10.5" r="3"/><path d="M7.6 8.4 13.5 2.5M11.2 4.8l1.8 1.8M13.5 2.5l1.3 1.3"/></svg>`;
}

// The empty-state shown inside the thread before any question: the no-key note
// (if needed), a one-line intro, and clickable sample queries.
function _aiEmptyStateHtml() {
  // The Tour plays its AI chapter in this drawer with pre-written answers
  // (js/tour-steps.js): no key warning there, just the Tour's questions.
  if (_aiIsTour() && typeof _tsAiEmptyHtml === 'function') return _tsAiEmptyHtml();
  const hasKey = !!getGeminiKey();
  return `
    <div class="ai-empty">
      ${hasKey ? '' : `
        <div class="ai-drawer-note">
          ${flMsg('ui.ai.no_key_prefix', null, "No API key yet. Add your Gemini key with the")} <span class="ai-note-key" aria-label="key">${_aiKeySvg(13)}</span> ${flMsg('ui.ai.no_key_suffix', null, "icon above.")}
        </div>`}
      ${(db.formulations?.length || 0) < 2 && (db.ingredients?.length || 0) < 3
        ? '<div class="ai-empty-intro">' + flMsg('ui.ai.welcome_pre', null, "Welcome to") + ' TTLab!' + ' ' + flMsg('ui.ai.welcome_body', null, "I can guide you through getting started, explain features, and answer questions about your data as it grows.") + '</div>' : ''}
      <div class="ai-suggest-label">${flMsg('ui.ai.try_asking', null, "Try asking")}</div>
      <div class="ai-suggest-list">
        ${_aiSampleQueries().map(q => `<button class="btn btn-secondary ai-suggest-btn" data-query="${esc(q)}" onclick="askGeminiSample(this)" ${hasKey ? '' : 'disabled'}>${esc(q)}</button>`).join('')}
      </div>
    </div>`;
}

// Render the whole transcript into #ai-thread. Empty → the suggestions state;
// otherwise one bubble per turn (user right, assistant left with markdown).
const _AI_CARDS_ONLY = /^Proposed changes? below — review and apply:$/;
function _aiRenderThread(animateLast) {
  _aiChatSave();   // every change to the thread is drawn through here: keep the tab's copy current
  const thread = document.getElementById('ai-thread');
  if (!thread) return;
  if (!_aiConversation.length) { thread.innerHTML = _aiEmptyStateHtml(); return; }
  thread.innerHTML = _aiConversation.map((t, ti) => {
    if (t.role === 'user')
      return `<div class="ai-msg ai-msg-user"><div class="ai-bubble ai-bubble-user">${esc(t.content)}</div></div>`;
    // Error turn: a distinct red bubble for a FAILED request (network / provider /
    // key / rate-limit) — visibly different from a normal answer, so the user knows
    // the AI call failed and their data wasn't processed, vs. the model replying
    // "I don't have that data". Carries a Retry button. Never sent in history.
    if (t.role === 'error')
      // One line of markup: the bubble keeps line breaks (pre-wrap), so template indents showed as blank lines (21o).
      return `<div class="ai-msg ai-msg-ai"><div class="ai-bubble ai-bubble-error"><div class="ai-err-head"><span class="fl-warn" aria-hidden="true"></span> ${esc(t.title || flMsg('ui.gem.err_title', null, "AI request failed"))}</div><div class="ai-err-body">${esc(t.content || '')}</div>${t.hint ? `<div class="ai-err-hint">${esc(t.hint)}</div>` : ''}<div class="ai-err-foot"><span class="ai-err-tag">${esc(t.tag != null ? t.tag : flMsg('ui.gem.err_tag', null, "Connection or provider error, not a data result"))}</span>${t.retry === false ? '' : `<button class="btn btn-secondary btn-sm" onclick="aiRetryError(${ti})"><span class="fl-ar fl-redo" aria-hidden="true"></span> ${flMsg('ui.gem.retry', null, "Retry")}</button>`}</div></div></div>`;
    // Assistant turn: the text bubble (omitted if the turn is pure action) plus a
    // confirm card per proposed write.
    const m = t.meta;
    const _tok = m && m.sent ? (m.cached ? m.billed : m.sent) : 0;
    // Under an answer: a copy button, then "<time> • ~X tokens". The breakdown lives in the tip.
    const _tip = m && m.cached ? `${_aiFmtTokens(m.sent)} sent incl. ${_aiFmtTokens(m.cached)} cached; billed counts cached at a fraction.${m.ctx ? ' ' + m.ctx + '.' : ''}`
      : m && m.sent ? `Estimate of what was sent to your AI provider (~4 characters per token).${m.ctx ? ' ' + m.ctx + '.' : ''}` : '';
    const foot = `<div class="ai-token-foot"><button type="button" class="ai-copy-btn" aria-label="${flMsg('ui.gem.copy_answer', null, "Copy answer")}" onclick="aiCopyAnswer(${ti}, this)">${_AI_COPY_SVG}</button>`
      + `<span${_tip ? ` data-tip="${esc(_tip)}"` : ''}>${t.at ? `<span data-ai-at="${t.at}">${_aiAgo(t.at)}</span>` : ''}${t.at && _tok ? ' • ' : ''}${_tok ? `~${_aiFmtTokens(_tok)} tokens` : ''}</span></div>`;
    // Cards with nothing said beside them need no line announcing them (the text stays in the history sent back).
    const bubble = t.content && !((t.actions || []).length && _AI_CARDS_ONLY.test(t.content))
      ? `<div class="ai-msg ai-msg-ai"><div class="ai-col"><div class="ai-bubble ai-bubble-ai">${renderGeminiMarkdown(t.content)}</div>${foot}</div></div>`
      : '';
    const cards = (t.actions || []).map((a, ai) => _aiActionCardHtml(ti, ai, a)).join('');
    return bubble + cards;
  }).join('');
  // The "send → on screen" transition: animate just the newest message in (a
  // class on the last child only, so older bubbles don't re-animate on re-render).
  if (animateLast && thread.lastElementChild) thread.lastElementChild.classList.add('ai-anim-in');
  if (_aiIsTour() && typeof _tsAiThreadTailHtml === 'function') thread.insertAdjacentHTML('beforeend', _tsAiThreadTailHtml());
  _aiScrollThreadToBottom();
  _aiAgoTick();
}
function _aiIsTour() { return typeof flIsTour === 'function' && flIsTour(); }

// Push an assistant answer into the transcript, splitting any proposed write
// actions out of the visible text. Always parse: the navigation action
// (open_record) is available to everyone (it just opens a view), while the
// write/analysis actions are still gated at execute time and are only ever
// PROPOSED when their (Pro-only) prompt sections are present.
function _aiPushAssistant(answer) {
  const parsed = _aiParseActions(answer);
  _aiConversation.push({ role: 'assistant', content: parsed.text, actions: parsed.actions, at: Date.now() });
  _aiChatSave();   // an answer that lands after the drawer closed is kept too
}

// Answer footer: "now", "5 min ago", ... (kept current while the drawer is open), and a copy button.
const _AI_COPY_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="2"/><path d="M10.5 5.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"/></svg>';
const _AI_CHECK_SVG = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5"/></svg>';
function _aiAgo(at) {
  const s = (Date.now() - at) / 1000;
  if (!(s >= 0) || s < 60) return flMsg('ui.gem.now', null, "now");
  if (s < 3600) return flMsg('ui.gem.min_ago', { p0: Math.floor(s / 60) }, "{{p0}} min ago");
  if (s < 86400) return flMsg('ui.gem.h_ago', { p0: Math.floor(s / 3600) }, "{{p0}} h ago");
  return flMsg('ui.gem.d_ago', { p0: Math.floor(s / 86400) }, "{{p0}} d ago");
}
let _aiAgoTimer = null;
function _aiAgoTick() {
  if (_aiAgoTimer) return;
  _aiAgoTimer = setInterval(() => {
    const els = document.querySelectorAll('#ai-thread [data-ai-at]');
    if (!els.length) { clearInterval(_aiAgoTimer); _aiAgoTimer = null; return; }
    els.forEach(el => { el.textContent = _aiAgo(+el.dataset.aiAt); });
  }, 30000);
}
function aiCopyAnswer(ti, btn) {
  const t = _aiConversation[ti];
  if (!t || !t.content) return;
  // An answer can hold workspace data (a table of records), so copying it is a list export (0114).
  // The records it names (by UID) go with it, so a restricted project is refused or marked like any export (EX1).
  const records = [];
  try { ['projects', 'formulations', 'batches', 'samples', 'testResults'].forEach(c => (db[c] || []).forEach(r => { if (r && r.uid && t.content.includes(r.uid)) records.push(r); })); } catch (_) {}
  if (typeof flExportAllowed === 'function' && !flExportAllowed('bulk', 'a copy of an AI answer', { records, format: 'clipboard' })) return;
  const done = () => { if (!btn) return; btn.innerHTML = _AI_CHECK_SVG; setTimeout(() => { btn.innerHTML = _AI_COPY_SVG; }, 1400); };
  try { navigator.clipboard.writeText(t.content).then(done, () => { if (typeof toast === 'function') toast(flMsg('ui.gem.copy_fail', null, "Could not copy.")); }); }
  catch (_) { if (typeof toast === 'function') toast(flMsg('ui.gem.copy_fail', null, "Could not copy.")); }
}
// Streaming: the text that just arrived fades in. Each render redraws the bubble, so the newest
// runs of text are wrapped again with a negative delay: a run keeps fading from where it was.
const AI_FADE_MS = 450;
function _aiFadeNew(el, st) {
  const now = performance.now(), total = el.textContent.length;
  if (total < st.len) st.marks = st.marks.filter(m => m.from < total);
  else if (total > st.len) st.marks.push({ from: st.len, t: now });
  st.len = total;
  st.marks = st.marks.filter(m => now - m.t < AI_FADE_MS);
  if (!st.marks.length) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), nodes = [];
  let off = 0, n;
  while ((n = walker.nextNode())) { nodes.push([n, off]); off += n.nodeValue.length; }
  for (let k = nodes.length - 1; k >= 0; k--) {
    const [node, start] = nodes[k], end = start + node.nodeValue.length;
    for (let q = st.marks.length - 1; q >= 0; q--) {
      const m = st.marks[q], to = q + 1 < st.marks.length ? st.marks[q + 1].from : total;
      const a = Math.max(m.from, start), b = Math.min(to, end);
      if (a >= b) continue;
      const mid = node.splitText(a - start); mid.splitText(b - a);
      const span = document.createElement('span');
      span.className = 'ai-fade'; span.style.animationDelay = `-${Math.round(now - m.t)}ms`;
      mid.parentNode.replaceChild(span, mid); span.appendChild(mid);
    }
  }
}

// --- Prompt-size estimate (BYOK cost visibility) -----------------------------
// Every turn grounds a slice of the user's lab into the prompt (buildDbContext),
// so a big workspace = a big prompt = a bigger bill on THEIR provider key. We
// can't meter provider-side tokens client-side, so we estimate: ~4 chars/token
// is the standard rough rule for English + the pipe-delimited data tables. The
// number is deliberately labelled "~" — it's for relative feel ("that question
// was expensive"), not billing.
function _aiEstTokens(v) {
  // Accepts either a string (measure its length) or a pre-counted number of
  // characters. The send path passes a char count; the render/test path a string.
  const chars = (typeof v === 'number') ? v : (v ? String(v).length : 0);
  return Math.max(1, Math.ceil(chars / 4));
}
function _aiFmtTokens(n) {
  if (!n || n < 0) return '0';
  if (n < 1000) return String(n);
  if (n < 100000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
  return Math.round(n / 1000) + 'k';
}
// Attach an estimate to the most recent assistant turn (called right after
// _aiPushAssistant on a real provider round-trip). Mock turns get none.
function _aiAttachTokenMeta(sentChars, recvChars, ctxLabel) {
  const last = _aiConversation[_aiConversation.length - 1];
  if (last && last.role === 'assistant')
    last.meta = { sent: _aiEstTokens(sentChars), recv: _aiEstTokens(recvChars), ctx: ctxLabel || '' };
}

// ---- Context scope preference: 'tools' (default, js/ai-tools.js) | 'focused' (retrieval, deprecated) | 'full' (deprecated) ----
const AI_CTX_MODE_KEY = 'formlab_ai_context_mode';
const _AI_CTX_TYPE_LABEL = { formulations: 'formulas', ingredients: 'ingredients', batches: 'batches', samples: 'samples', testResults: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.7af6e813cf", { defaultValue: "test reports" }) : ('test reports')), parameters: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.18b1ec101c", { defaultValue: "test methods" }) : ('test methods')), templates: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.1209869111", { defaultValue: "test panels" }) : ('test panels')), equipment: 'equipment', projects: 'projects', lots: 'lots', suppliers: 'suppliers', procedureTemplates: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.353b34ed49", { defaultValue: "step presets" }) : ('step presets')), doeDesigns: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.97a5bfba6a", { defaultValue: "DOE designs" }) : ('DOE designs')), notebookEntries: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.7cbc00f127", { defaultValue: "notebook entries" }) : ('notebook entries')) };
// Tools is the default (18s); Focused and Full stay as deprecated choices in the dropdown.
function aiContextMode() {
  try { const v = localStorage.getItem(AI_CTX_MODE_KEY); return v === 'full' || v === 'focused' ? v : 'tools'; } catch (_) { return 'tools'; }
}
function aiSetContextMode(m) {
  m = m === 'full' || m === 'focused' ? m : 'tools';
  if (m === aiContextMode()) return;   // no-op (re-selecting the current mode) — no toast, no write
  if (typeof saveViewPref === 'function') saveViewPref(AI_CTX_MODE_KEY, m);
  else { try { localStorage.setItem(AI_CTX_MODE_KEY, m); } catch (_) {} }
}

function _aiScrollThreadToBottom() {
  const thread = document.getElementById('ai-thread');
  if (thread) thread.scrollTop = thread.scrollHeight;
}

// Header +: asks first when there is a chat to lose (Shift-click skips the ask,
// as Shift-click Delete does in the lists).
function aiNewChat(ev) {
  if (_aiConversation.length && !(ev && ev.shiftKey) && typeof confirmDataAction === 'function') {
    confirmDataAction({ title: flMsg('ui.gem.new_chat_title', null, "Start a new conversation?"), message: flMsg('ui.gem.new_chat_msg', null, "This clears the current chat."), confirmLabel: flMsg('ui.ai.new_conversation', null, "New conversation"), onConfirm: () => _aiClearChat() });
    return;
  }
  _aiClearChat();
}
// Clear the transcript and return to the empty state.
function _aiClearChat() {
  _aiConversation = [];
  try { if (_aiChatLoadedKey) sessionStorage.removeItem(_aiChatLoadedKey); } catch (_) {}
  _aiRenderThread();
  const inp = document.getElementById('gemini-input');
  if (inp && !inp.disabled) inp.focus();
}

// ============================================================
// AI WRITE TOOLS (Pro) — propose → confirm card → existing db.js CRUD
// ------------------------------------------------------------
// When the user is on Pro, the assistant may PROPOSE a write by emitting a fenced
// ```formlab-action JSON block. The block is split out of the visible answer and
// rendered as a confirm card; nothing touches the database until the user clicks
// Apply. Apply calls the same createIngredient/createFormulation/… functions a
// manual edit uses — so the existing audit log + cloud-sync hook + Viewer gate all
// fire unchanged (the Viewer gate makes those functions return null, which we
// surface as "view-only"). Because buildDbContext is rebuilt every turn, an applied
// record is automatically visible to the model on the next question.
// ============================================================

// Pro-gated. hasFeature lives in js/features.js (loaded alongside this file).
function _aiCanWrite() {
  return typeof hasFeature === 'function' && hasFeature('ai.write');
}

// The write-capability block appended to the system prompt — only for Pro users,
// so Free models never propose actions (and we never parse for them).
// Tells the model which saved Workflows the user can run by name. Only emitted
// when the user actually has workflows, so it costs nothing otherwise.
function _aiWorkflowsPromptSection() {
  if (typeof wfList !== 'function') return '';
  let list = [];
  try { list = wfList(); } catch (_) { return ''; }
  if (!list.length) return '';
  const lines = list.slice(0, 40).map(w => {
    const steps = (typeof _wfStepLabel === 'function') ? (w.steps || []).map(_wfStepLabel).join(' → ') : `${(w.steps || []).length} step(s)`;
    const asks = (w.params && w.params.length) ? ` [asks: ${w.params.map(p => p.label || p.key).join(', ')}]` : '';
    return `- "${w.name}": ${steps}${asks}`;
  }).join('\n');
  return `
SAVED WORKFLOWS (this user has these one-click automations). When they ask to RUN / play / execute / kick off one by name — or clearly refer to one — reply with one short sentence then a \`formlab-action\` block: {"action":"run_workflow","fields":{"name":"<exact workflow name from the list below>"}}. Match to the closest name; if none clearly matches, do NOT guess — answer in text. The workflow runs its own saved steps in order and prompts for any inputs itself, so never re-create its steps as separate actions — just run it by name.
${lines}`;
}

function _aiWritePromptSection(query = _aiCurrentQuery) {
  if (!_aiCanWrite()) return '';
  if (!_aiPromptHas(query, 'create', 'add', 'new ', 'make ', 'edit', 'update', 'change', 'set ', 'log ', 'record', 'mark ', 'delete', 'remove', 'move ', 'rename', 'duplicate', 'clone', 'copy ', 'assign', 'estimate', 'fill', 'blend', 'register', 'step', 'procedure', 'preset', 'save', 'draft', 'write', 'note', 'apply', 'propose')) return '';
  return `
WRITE CAPABILITY (this user is on Pro): you may PROPOSE changes to the database. When the user asks to create/add/update a record, reply with one short sentence describing the change, then a fenced code block tagged \`formlab-action\` containing a SINGLE JSON object. The user must click Apply to confirm — never say it's done or assume it was applied. Supported actions:
- {"action":"create_ingredient","fields":{"name":"<required>","cas":"","supplier":"","grade":"","function":"","chemicalName":"","density":<number>,"densityUnit":"g/mL","purity":<number, % active for a technical/impure raw material>,"notes":"","cost":{"value":<number>,"currency":"USD","unit":"kg"},"estimateCost":<true to auto-estimate the price>}}
  Cost: if the user gives a price, put it in "cost". If they ask to ESTIMATE/look up the cost and give no number, set "estimateCost":true (NOT a made-up cost) — TTLab fills a rough USD/kg estimate from its internal table (flagged "(estimate)"); it has NO live market-price feed, so never invent prices. Same "estimateCost" flag works on update_ingredient.
- {"action":"estimate_missing_costs","fields":{}}  → when the user asks to estimate / fill in / look up the MISSING costs across ingredients (in bulk), emit this. It finds every ingredient with no cost, applies the internal estimate to the ones that match the table (leaving the rest blank), as ONE confirm card. Prefer this over many separate update_ingredient actions.
- {"action":"update_ingredient","fields":{"target":"<ING-#### uid or exact name>", ...any updatable fields above...}}
- {"action":"update_formula","fields":{"target":"<FRM-#### or name>","status":"<optional>","name":"<optional>","project":"<PROJ-#### or name, optional>"}}
- {"action":"update_batch","fields":{"target":"<BATCH-#### or uid>","status":"<Planned|In Progress|Completed|Failed|Cancelled>","targetQuantity":<number>,"unit":"<>","actualYield":<number>,"measuredDensity":<number, g/mL of the finished blend>,"densityTemp":"<°C, optional>","measuredVolume":<number>,"measuredVolumeUnit":"<mL|L…>","preparedBy":"<>","description":"<>","notes":"<>"}}  (include only what changes; e.g. "mark BATCH-0001 completed" → {target:"BATCH-0001",status:"Completed"}; actual volume is derived as actual mass ÷ measuredDensity, or set measuredVolume directly)
- {"action":"update_sample","fields":{"target":"<SAMP-#### or uid>","status":"<Prepared|In Testing|Completed|Failed|Discarded>","quantity":<number>,"unit":"<>","preparedBy":"<>","storageLocation":"<>","notes":"<>","name":"<>"}}
- {"action":"move_to_location","fields":{"items":["<lot number or LOT uid, BATCH-####, SAMP-####>"],"from":"<a location name: moves everything stored there, instead of items>","to":"<location name; \"\" = no location>","note":"<optional>"}}  (Inventory › Locations: e.g. "move lot HEC-8821 to Fridge 2", "empty Shelf 3 into Warehouse B"; a new name makes a new location; a lot's move is kept on the lot, a batch's in its stock history)
- {"action":"update_project","fields":{"target":"<PROJ-#### or name>","status":"<>","name":"<>","description":"<>"}}
- {"action":"update_test_report","fields":{"target":"<TEST-#### or uid>","reportName":"<>","performedBy":"<>","lab":"<>","testDate":"<>","notes":"<>","addMeasurements":[{"parameter":"<name>","value":<number or text>,"unit":"<>","method":"<>"}]}}  (addMeasurements APPENDS to the report's existing measurements)
Batch status drives INVENTORY automatically: setting a batch In Progress/Completed deducts its ingredients from stock; Cancelled/Failed reverses those movements (idempotent — no double counting). Just set the status; the confirm card shows the stock effect.
- {"action":"create_project","fields":{"name":"<required>","status":"Active","description":""}}
- {"action":"create_formula","fields":{"name":"<required>","status":"Draft","project":"<PROJ-#### or name, optional>","composition":[{"ingredient":"<ING-#### or exact name>","amount":<number>,"unit":"%"}]}}  — a recipe is in % (wt%, summing to 100) unless the user gives masses; never mix % and kg rows in one formula. For a formula in a project, first read that project's line under "Project briefs": design to the targets it states (solids, viscosity, pH, cost…) and say in one line which ones you used.
- {"action":"create_batch","fields":{"formula":"<FRM-#### or exact name — REQUIRED; a batch is made OF a formula>","targetQuantity":<number, optional>,"unit":"kg","status":"<Planned|In Progress|Completed|Failed|Cancelled — default Planned>","preparedBy":"<optional>","description":"<optional>","notes":"<optional>"}}
- {"action":"blend_batches","fields":{"components":[{"batch":"<BATCH-#### / SAMP-#### / uid — a batch OR sample parent, REQUIRED>","amount":<number>,"unit":"g"}],"status":"<default Completed>","process":"<optional>","description":"<optional>","notes":"<optional>","preparedBy":"<optional>"}}  (blends ≥2 existing batches and/or samples into ONE new derived batch — e.g. "blend 500g of BATCH-008 and 1kg of BATCH-018"; the parents' stock was already consumed, so no new deduction)
- {"action":"register_blend_as_formula","fields":{"batch":"<BATCH-#### or uid of the BLEND batch — REQUIRED; must be a batch that was created by blending>","name":"<formula name, optional — defaults from the batch>","project":"<PROJ-#### or name, optional>","mode":"<snapshot|preserve — default snapshot>"}}  (saves a blend batch's composition as a new reusable formula and links it back to the batch; snapshot = flatten leaves & stand alone; preserve = reference parent formulas at the blend ratio, needs every parent to have a linked formula)
- {"action":"create_sample","fields":{"formula":"<FRM-#### or exact name — the formula sampled (required unless a batch is given)>","batch":"<BATCH-#### or uid, optional>","name":"<optional>","quantity":<number, optional>,"unit":"g","status":"<Prepared|In Testing|Completed|Failed|Discarded — default Prepared>","preparedBy":"<optional>","storageLocation":"<optional>","notes":"<optional>"}}
- {"action":"create_test_report","fields":{"sample":"<SAMP-#### or uid — REQUIRED; a test report is run ON a sample>","reportName":"<optional>","performedBy":"<optional>","lab":"<optional>","testDate":"<optional>","notes":"<optional>","measurements":[{"parameter":"<name, required, e.g. pH>","value":<number, grade or text>,"unit":"<optional>","method":"<optional>","notes":"<optional>","points":[{"t":<x>,"value":<y>}] /* optional: a curve */,"bins":[{"label":"D50","value":<n>}] /* optional: a distribution */}],"allowEmpty":<true ONLY if the user explicitly wants an empty draft>}}
  A test report's value is its measurements. If the user names a sample but gives NO measurements, do NOT emit this action — instead ASK in plain text what to record (e.g. "What did you measure — pH, viscosity, appearance?"). Emit the action with allowEmpty:true (and an empty measurements list) ONLY when the user explicitly says to create it empty / they'll add measurements later.
- {"action":"add_formula_steps","fields":{"formula":"<FRM-#### or exact name>","steps":[{"description":"<required step instruction>","duration":<minutes, optional>,"temperature":<°C, optional>,"rpm":<number, optional>,"equipment":"<optional>","notes":"<optional>"}]}}
- {"action":"create_step_preset","fields":{"name":"<required>","description":"<required step instruction>","duration":<minutes, optional>,"temperature":<°C, optional>,"rpm":<number, optional>,"equipment":"<optional>","notes":"<optional>"}}
Every formula HAS a procedure — an ordered list of steps (f.steps). Use add_formula_steps to append steps to a formula's procedure. A "step preset" is a single reusable step saved to the Step Presets library (create_step_preset). Never claim formulas can't store steps/procedures — they can.
Rules: include ONLY fields you have values for (omit the rest — don't send empty strings you made up). Reference existing ingredients/projects/formulas by their UID (preferred) or exact name from the data below. Propose ONE action per turn unless the user clearly asked for several. If the user is only asking a question (not requesting a data change), do NOT emit an action block.`;
}

// ---- Navigation action (open_record) ----------------------------------------
// Available to EVERYONE (it only opens a view — no data change). Maps a record
// type + name/uid to a detail route. The card's Open button calls navigate(),
// which fills the main view while the assistant stays docked beside it.
const _AI_NAV_TYPES = {
  formula: ['formulations', 'formulation-detail'], formulation: ['formulations', 'formulation-detail'],
  ingredient: ['ingredients', 'ingredient-detail'],
  batch: ['batches', 'batch-detail'],
  sample: ['samples', 'sample-detail'],
  test: ['testResults', 'test-detail'], report: ['testResults', 'test-detail'], testreport: ['testResults', 'test-detail'],
  panel: ['templates', 'template-detail'], template: ['templates', 'template-detail'], testpanel: ['templates', 'template-detail'],
  method: ['parameters', 'parameter-detail'], parameter: ['parameters', 'parameter-detail'], testmethod: ['parameters', 'parameter-detail'],
  equipment: ['equipment', 'equipment-detail'],
  project: ['projects', 'project-detail'],
  supplier: ['suppliers', 'supplier-detail'], manufacturer: ['suppliers', 'supplier-detail'], vendor: ['suppliers', 'supplier-detail'],
  client: ['clients', 'client-detail'], customer: ['clients', 'client-detail'],
  steppreset: ['procedureTemplates', 'procedure-template-detail'], preset: ['procedureTemplates', 'procedure-template-detail'],
};
// Resolve a record from a loose reference, tolerant of how the model phrases it:
// a bare UID, a bare name, or the combined "Name (UID)" / "UID — Name" label it
// often echoes from the data context (e.g. "Water (ING-026)", "new drink
// (FORM-0001)"). Matches uid first (exact, or a UID token embedded anywhere),
// then exact name (with a trailing "(…)" stripped), then a loose contains either
// direction. Shared by _aiResolveRecord / _aiResolveIngredient / _aiResolveProject.
function _aiFindByRef(arr, ref) {
  const q = String(ref == null ? '' : ref).trim();
  if (!q || !Array.isArray(arr)) return null;
  const nameOf = x => (x.name || x.reportName || x.uid || '');
  const uidTok = (q.match(/\b[A-Za-z]{2,8}-\d{1,6}\b/) || [])[0] || '';
  const bare = q.replace(/\s*[([].*?[)\]]\s*$/, '').trim();   // "Name (UID)" → "Name"
  const U = q.toUpperCase(), L = q.toLowerCase(), BL = bare.toLowerCase();
  return arr.find(x => (x.uid || '').toUpperCase() === U)
      || (uidTok && arr.find(x => (x.uid || '').toUpperCase() === uidTok.toUpperCase()))
      || arr.find(x => nameOf(x).trim().toLowerCase() === L)
      || (BL && arr.find(x => nameOf(x).trim().toLowerCase() === BL))
      || arr.find(x => { const n = nameOf(x).trim().toLowerCase(); return n.length >= 3 && (n.includes(L) || L.includes(n) || (BL.length >= 3 && (n.includes(BL) || BL.includes(n)))); })
      || null;
}

// Resolve {type, query} → { rec, route, label } or null.
// move_to_location (34t): items by exact lot number / UID only (a fuzzy name match must never move the wrong stock),
// or everything stored at `from`. Returns { items: [{kind,id,uid}], missing: [refs] }.
function _aiLocMoveItems(f) {
  const out = { items: [], missing: [] };
  if (f.from != null && String(f.from).trim() && typeof _locItemsAt === 'function') {
    _locItemsAt(f.from).forEach(it => out.items.push({ kind: it.kind, id: it.id, uid: it.uid || it.name || '' }));
    return out;
  }
  const refs = (Array.isArray(f.items) ? f.items : [f.items || f.item || f.target]).map(x => String(x == null ? '' : x).trim()).filter(Boolean);
  const live = k => ((db && db[k]) || []).filter(x => x && !x._trashed);
  refs.forEach(r => {
    const U = r.toUpperCase().replace(/^LOT\s+/, '');
    const lot = live('lots').find(l => String(l.lotNumber || '').toUpperCase() === U || String(l.uid || '').toUpperCase() === U);
    if (lot) { out.items.push({ kind: 'lot', id: lot.id, uid: lot.lotNumber || lot.uid }); return; }
    const b = live('batches').find(x => String(x.uid || '').toUpperCase() === U);
    if (b) { out.items.push({ kind: 'batch', id: b.id, uid: b.uid }); return; }
    const sm = live('samples').find(x => String(x.uid || '').toUpperCase() === U);
    if (sm) { out.items.push({ kind: 'sample', id: sm.id, uid: sm.uid }); return; }
    out.missing.push(r);
  });
  return out;
}
function _aiResolveRecord(type, query) {
  const t = String(type || '').trim().toLowerCase().replace(/[\s_-]/g, '');
  const map = _AI_NAV_TYPES[t];
  if (!map) return null;
  const [dbKey, route] = map;
  const rec = _aiFindByRef(((db && db[dbKey]) || []).filter(x => x && !x._trashed), query);
  if (!rec) return null;
  const nameOf = r => (r.name || r.reportName || r.uid || '');
  return { rec, route, label: `${rec.uid ? rec.uid + ' · ' : ''}${nameOf(rec)}`.trim() };
}
// List views the open_list action can target → [route, search-input id].
const _AI_LIST_VIEWS = {
  formula: ['formulations', 'form-search'], formulation: ['formulations', 'form-search'], formulas: ['formulations', 'form-search'],
  ingredient: ['ingredients', 'ing-search'], ingredients: ['ingredients', 'ing-search'],
  batch: ['batches', 'batch-search'], batches: ['batches', 'batch-search'],
  sample: ['samples', 'sample-search'], samples: ['samples', 'sample-search'],
  test: ['testing', 'tr-filter-q'], report: ['testing', 'tr-filter-q'], testreport: ['testing', 'tr-filter-q'], testreports: ['testing', 'tr-filter-q'],
  panel: ['templates', 'tmpl-search'], panels: ['templates', 'tmpl-search'], template: ['templates', 'tmpl-search'], testpanel: ['templates', 'tmpl-search'],
  method: ['parameters', 'param-search'], methods: ['parameters', 'param-search'], parameter: ['parameters', 'param-search'], testmethod: ['parameters', 'param-search'],
  equipment: ['equipment', 'equip-search'],
  project: ['projects', 'proj-search'], projects: ['projects', 'proj-search'],
  document: ['documents', 'doclib-search'], documents: ['documents', 'doclib-search'],
  steppreset: ['procedure-templates', 'ptmpl-search'], steppresets: ['procedure-templates', 'ptmpl-search'],
  // Inventory (Pro) — the shared list engine names its search box `${viewId}-search`.
  inventory: ['inventory', 'inventory-search'], stock: ['inventory', 'inventory-search'],
  materials: ['materials', 'materials-search'], rawmaterials: ['materials', 'materials-search'],
  finishedgoods: ['finished-goods', 'finished-goods-search'], finishedgood: ['finished-goods', 'finished-goods-search'],
  shipments: ['shipments', 'shipments-search'], shipment: ['shipments', 'shipments-search'],
  locations: ['locations', 'locations-search'], location: ['locations', 'locations-search'], storage: ['locations', 'locations-search'],
  supplier: ['suppliers', 'suppliers-search'], suppliers: ['suppliers', 'suppliers-search'], vendors: ['suppliers', 'suppliers-search'],
  procedure: ['procedure-templates', 'ptmpl-search'], proceduretemplate: ['procedure-templates', 'ptmpl-search'], proceduretemplates: ['procedure-templates', 'ptmpl-search'],
  client: ['clients', 'clients-search'], clients: ['clients', 'clients-search'],
};
function _aiListView(type) { return _AI_LIST_VIEWS[String(type || '').trim().toLowerCase().replace(/[\s_-]/g, '')] || null; }

// Standalone ANALYSIS views — whole-page workspaces that are neither a list nor
// a record, so open_list / open_record can't reach them. open_view navigates to
// their route directly (value = navigate() route). Without this, "go to the DOE
// matrix" misfires into a DOE-design report.
const _AI_ANALYSIS_VIEWS = {
  doematrix: 'doe-matrix', doe: 'doe-matrix', matrix: 'doe-matrix', designmatrix: 'doe-matrix', designofexperiments: 'doe-matrix',
  stability: 'stability', stabilitytrends: 'stability', stabilityandtrends: 'stability', trends: 'stability', shelflife: 'stability',
  testanalytics: 'test-analytics', analytics: 'test-analytics',
  packages: 'packages', package: 'packages', techtransferpackages: 'packages', techtransfer: 'packages',   // 3B (Team)
  requests: 'requests', request: 'requests', discussions: 'discussions', discussion: 'discussions', threads: 'discussions',   // 2b (Team)
};
const _AI_ANALYSIS_LABELS = { 'doe-matrix': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.a1321ce647", { defaultValue: "DOE Matrix" }) : ('DOE Matrix')), 'stability': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.2e195ccfdf", { defaultValue: "Stability & Trends" }) : ('Stability & Trends')), 'test-analytics': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.e5c3631b62", { defaultValue: "Test Analytics" }) : ('Test Analytics')), 'packages': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.a37eb2a150", { defaultValue: "Packages" }) : ('Packages')), 'requests': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.bb23bd1f49", { defaultValue: "Requests" }) : ('Requests')), 'discussions': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.13cb52cf9e", { defaultValue: "Discussions" }) : ('Discussions')) };
function _aiAnalysisView(type) { return _AI_ANALYSIS_VIEWS[String(type || '').trim().toLowerCase().replace(/[\s_&-]/g, '')] || null; }

// ---- Tech-transfer packages (3B, Team) ----------------------------------------
// Packages live on the server, not in db, so the assistant reads them only when a question is about them
// (one flPackagesForAi() call per question, js/views/packages.js): the number, status, formula, recipient,
// issuer, dates, reasons and a 12-character fingerprint. Never the frozen content or the full hash, and
// restricted projects' packages are already left out there under the owner's export switch. It may open a
// package, the Packages page or a formula's Packages tab; it never issues, supersedes or revokes (those take
// the person's password and a reason in the dialog).
let _aiPkgCache = null;   // { at, list } from this session's last read, for resolving open_package cards
const _AI_PKG_WORDS = /\bpackages?\b|\bPKG-\d|tech[\s-]?transfer|\breleas(?:e|ed|es|ing)\b|\brevok|\bsupersed/i;
function _aiPackagesAsked(query, conv) {
  const turns = [String(query || '')];
  const prev = (conv || []).slice(-3);   // the last user turn and answer, for follow-ups ("which one was revoked?")
  prev.forEach(t => { if (t && typeof t.content === 'string') turns.push(t.content); });
  return turns.some(t => _AI_PKG_WORDS.test(t));
}
async function _aiPackagesContext(query, conv, lean) {
  if (typeof flPackagesOn !== 'function' || !flPackagesOn() || typeof flPackagesForAi !== 'function') return '';
  if (!_aiPackagesAsked(query, conv)) return '';
  let list = null;
  try { list = await flPackagesForAi(); } catch (_) { list = null; }
  if (!list) return '\n## Tech-transfer packages\n(couldn\u2019t be read just now: offline or not signed in. Say so instead of guessing.)';
  _aiPkgCache = { at: Date.now(), list };
  if (!list.length) return '\n## Tech-transfer packages (0)\nnone issued in this workspace yet';
  const cap = lean ? 40 : 150;
  const day = at => (at && typeof flLocalDay === 'function' ? flLocalDay(at) : String(at || '').slice(0, 10)) || '-';   // issuedAt: its local day
  const cl = v => String(v == null || v === '' ? '-' : v).replace(/\s*[|\r\n]+\s*/g, ' / ');
  const rows = list.slice().sort((a, b) => String(b.issuedAt || '').localeCompare(String(a.issuedAt || ''))).slice(0, cap).map(p => [
    cl(p.package), cl(p.status), cl(p.formula && p.formula.uid), cl(p.formula && p.formula.name), cl(p.recipient), day(p.issuedAt), cl(p.issuedBy),
    cl(p.fingerprint), p.status === 'Current' ? (p.formulaChangedSince ? 'yes' : 'no') : '-', p.override ? cl('yes: ' + (p.overrideReason || '')) : '-',
    p.status === 'Superseded' ? cl(`superseded ${day(p.supersededAt)}${p.supersedeReason ? ': ' + p.supersedeReason : ''}`)
      : p.status === 'Revoked' ? cl(`revoked ${day(p.revokedAt)}${p.revokeReason ? ': ' + p.revokeReason : ''}`) : '-',
  ].join(' | '));
  return `\n## Tech-transfer packages (${list.length})\ncolumns: package | status | formula uid | formula | for | issued | issued by | fingerprint (first 12) | formula changed since | owner override | superseded / revoked`
    + `\n${rows.join('\n')}${list.length > cap ? `\n… and ${list.length - cap} older not listed` : ''}`;
}
// "PKG-0001 v2", "PKG-0001" (its current version, else the newest) or "pkg 1".
function _aiFindPackage(list, q) {
  const m = /PKG[\s-]*0*(\d+)(?:\s*v\s*(\d+))?/i.exec(String(q || ''));
  if (!m || !Array.isArray(list)) return null;
  const n = +m[1], same = list.filter(p => +String(p.number || '').replace(/\D/g, '') === n);
  if (m[2]) return same.find(p => +p.version === +m[2]) || null;
  return same.find(p => p.status === 'Current') || same.sort((a, b) => b.version - a.version)[0] || null;
}
async function aiOpenPackage(ti, ai) {
  const turn = _aiConversation[ti]; if (!turn || !turn.actions) return;
  const a = turn.actions[ai]; if (!a) return;
  const q = (a.fields || {}).package;
  let p = _aiFindPackage(_aiPkgCache && _aiPkgCache.list, q);
  if (!p && typeof flPackagesForAi === 'function') { const list = await flPackagesForAi(); if (list) { _aiPkgCache = { at: Date.now(), list }; p = _aiFindPackage(list, q); } }
  if (!p) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.message.toast.5e3c639e23", { defaultValue: "Can’t find package {{p0}}, or you don’t have access to it.", p0: q || '' }) : (`Can\u2019t find package ${q || ''}, or you don\u2019t have access to it.`))); return; }
  if (typeof flPackageOpen === 'function') flPackageOpen(p.id);
}
function _aiPackagesPromptSection() {
  if (typeof flPackagesOn !== 'function' || !flPackagesOn()) return '';
  if (!_aiPromptHas(_aiCurrentQuery, 'package', 'tech-transfer', 'tech transfer', 'pkg-', 'release', 'superseded', 'revoked', 'override')) return '';
  return `
TECH-TRANSFER PACKAGES (this Team workspace): when the question is about packages, a "Tech-transfer packages" section lists them (number + version, status Current / Superseded / Revoked, the formula, who it is for, when and by whom it was issued, the first 12 characters of its fingerprint, whether the formula changed since a current package was issued, whether the owner issued it by override and why, and why one was superseded or revoked). You never see a package's frozen content: for amounts or test results in a package, say to open it. You can OPEN one: {"action":"open_package","fields":{"package":"PKG-0001 v2"}}, the Packages page: open_view {view:"packages"}, or a formula's Packages tab: open_record {type:"formula", query:"<uid>", tab:"packages"}. You can NOT issue, supersede (issue a new version) or revoke a package: those need the person's own password and a reason, so point them to **Issue tech-transfer package**, **Issue a new version** or **Revoke…** and never emit an action for them.`;
}

// ============================================================
// UI MAP — where things actually are, with the REAL button labels.
// ------------------------------------------------------------
// The glossary tells the model what a feature IS; this tells it how the user
// reaches it. Without it the model answered "how do I record a test report?"
// with invented labels ("+ New Test Report", "Test Reports → + New Report" —
// neither exists; the page has no create button at all). Labels below were read
// off the running app, not recalled — re-read them when the UI moves.
// ============================================================
function _aiGlossarySection(query = _aiCurrentQuery) {
  const q = String(query !== undefined ? query : (_aiCurrentQuery || '')).toLowerCase();
  const has = (...terms) => !q || terms.some(t => q.includes(t));
  const parts = [`**TTLab feature glossary** — use this when the user asks about product features or capabilities (not their data). Explain concisely, then offer to help with their actual records:
- **Ingredients**: raw material library with GHS safety, cost/kg, regulatory status (REACH/TSCA/etc.), physical properties, inventory lots.
- **Formulas**: recipes built from ingredients with wt% composition, cost rollup, and status workflow (Draft → Approved → Archived). (The app calls these "Formulas" everywhere in the UI — use that word, not "formulations".)
- **Test Reports**: lab measurement records attached to samples or batches; parameters can have spec limits (min/max) with pass/fail flags.
- **Batches & Samples**: a batch is a production run of a formula; a sample is a drawn sub-unit. Both link to test reports.
- **Projects**: organizational umbrella for formulas, batches, samples; tracks phase, lead, and status.
- **Smart Query**: filter any list with expressions like \\\`pH > 7 AND status == 'Approved'\\\` — every parameter and property is a queryable field.`];
  // QC definitions as the app applies them (Jun, 30 Nov: "with all these updated definitions such as hold, in doubt
  // etc and logic behind them … make sure AI/MCP captures all updated definitions"). Same rules as the screens.
  if (has('doubt', 'retest', 'hold', 'release', 'coa', 'certificate', 'calibrat', 'review', 'not tested', 'same day', 'same-day', 'replicate', 'out of service', 'quarantine', 'conform', 'ship'))
    parts.push(`- **QC definitions (how TTLab decides; answer by these, never by your own reading)**:
  • **In doubt** (a reading): its instrument failed (or was found out of tolerance at) a calibration, and the reading falls in that window: after the last good calibration before the failure (with none on record: one calibration interval before it, 12 months if no interval is set), up to the repair's passing calibration (or today while it still fails; an out-of-tolerance "Adjusted" ends at the adjustment). On that last day, reports entered after the calibration was logged are not in doubt. Also a reading saved while its instrument was Out of service. Later calibrations do NOT clear it. It leaves In doubt only when the reading is retested, or when a lab manager, formulator or the workspace owner closes the review on the instrument's Calibration card with a reason (Reopen undoes it). The value and its pass/fail stand; it is a warning to retest. Search: test_reports \\\`inDoubt == true\\\`; equipment \\\`inDoubtReports > 0\\\`.
  • **Batch made on an instrument in doubt**: the batch names it under Equipment Used and was prepared in that window. Its page, the Release dialog and the CoA (a warning, never a block) say so until the instrument's review is closed; a retest does not clear it, because it checks the product, not what was weighed. A reading can name more than one instrument (its details line, **Also used**: an oven and a balance); it is in doubt when any of them is.
  • **Retest**: a test report's Retest repeats only the readings that are out of spec or in doubt, linked to the report it retests (retestOf); the form's "All values" switch adds the report's other readings, and any of those left blank is not retested; "New time point" opens the whole report unlinked, so both dates stay on the stability trend (the form starts there when an out-of-spec report is over 14 days old, unless its batch is on hold); the retest replaces those readings in Test Performance and on the CoA, and is not flagged Incomplete for parameters it doesn't repeat.
  • **Same-day readings**: one point per test date. Readings of a day average only when they share a spec (replicates); when two reports judged the parameter on different specs that day (different panels), the later report stands.
  • **Batch on hold**: no shipment can be recorded until released; Needs Attention counts held batches with stock left. Release shows the QC evidence (retests since the hold, latest results, anything missing, in doubt or not approved). **Lot on hold**: status "hold", blocked from auto-consumption (QA or a lab manager may still use it with a reason). Receiving a lot with incoming QC puts it on hold ("Incoming QC"), and that QC decides its release, with approval when reviews are on. TTLab does not set "quarantine" or "rejected" today (reserved statuses; a lot that carries one is blocked the same way): in this app a lot awaiting QC is ON HOLD, not "quarantined". Never describe quarantine as a separate step.
  • **Certificate of Analysis**: the latest RELEASE result per parameter against its spec (stability pulls, i.e. samples with a storage condition or readings with a Storage condition, are left out: they belong to Stability, and a failed pull does not make the batch's release QC out of spec; the exception is the batch's FIRST test day, within 7 days of the batch being made, which counts as its release test even on a sample with a storage condition, and so do retests of it). Required results come from the formula's **Release panel** when it names one, else from every panel used on the batch. Hard blocks: the batch is on hold, not made (Planned / Failed / Cancelled), or has no results. Overridable with a tick and a reason: out-of-spec results (the certificate says "Does not conform") and missing required results (listed as "Not tested"). A reading in doubt is a warning only, never a block. Record shipment shows the same QC and, when it is open, needs "Ship it anyway" plus a reason (both kept on the shipment). Each issued certificate is **saved on the batch as issued** (numbered CoA 1, 2…; results, specs, verdict, override, customer, PO, who and when): the batch's Stock tab lists them (issue one from the Stock tab's **CoA** button or the batch's ⋯ menu → **Certificate of Analysis**), the shipment row and the client's Shipments link the one it went with (a shipment row's **Add PO** / **Edit PO** sets its PO / reference after it was recorded; date, quantity and certificate stay, and an issued CoA keeps the PO it was printed with), and opening one shows the same document even after a retest or a spec change. The shipment dialog picks which saved CoA went with it (latest by default, or None) and warns, without blocking, when no ingredient lots are recorded for the batch or its parents; the shipment row keeps both ("CoA <date>" or "No CoA", "No lots recorded"), and the Trace report shows them.
  • **Instrument status**: In service / Out of service / Retired, with an optional reason kept in History; a failed calibration takes an in-service instrument Out of service in the same save. Test Methods and Test Panels show the instrument's status only when there is a problem.`);
  if (has('version', 'history', 'restore', 'diff', 'label')) parts.push(`- **Formula versions — two different things** (do not mix them up): the **Version label** is text the user types in Edit (1.0, 2.1-alpha); the app never changes it. The **version history** is automatic: every save of a formula is a snapshot numbered v1, v2, v3… on its **Versions** tab (When, By, the "What changed?" note, and a **Label** column with the Version label each save had), with **View**, **Diff** and **Restore** (a restore is itself a new save). So "v1.0" (label) and "v8" (8th save) can both be true of one formula. Saves also come from small edits (an amount in the composition table, steps, a theoretical parameter, density from a batch), so the count can exceed the edits the user remembers. In the data below, a formula's \\\`version label\\\` column is the label and its \\\`history:\\\` line is the save count and latest save.`);
  if (has('theoretical', 'param', 'calc', 'preset', 'nutrition', 'energy', 'kcal', 'kj', 'protein', 'fat', 'carb', 'sugar', 'sodium', 'salt', 'nv', 'ohv', 'av', 'pvc', 'voc', 'hlb', 'food')) parts.push(`- **Theoretical parameters** (also called "calculated params"): properties auto-computed from ingredient composition, e.g. weighted-average density or opacity index. They live on a **formula** (its **Params** tab: **+ Add parameter**, **▤ Preset…** for common ones, the pencil to edit, **Show calc** to see how a value was worked out) and on a **batch**, which starts from its formula's and can go back with **Reset to formula**. They appear alongside test results and are searchable in smart queries. How a value is worked out: rows in g / kg / mL are put on a wt% basis first (volume through each ingredient's density); \\\`ing.X\\\` is the ingredient's custom field of that name as a bare number (its unit is a label the math never reads, so every ingredient must use the same basis, e.g. all g/100g); a row with no value for a field is not counted (in an energy formula one missing fat drops that row's protein and carbs too). The Params table flags both with ⚠ ("2 ingredients missing carb", "sugar in mixed units"). **Preset… → Food & nutrition** adds Energy (kcal from 4/4/9 per g protein/carb/fat, or kJ from 17/17/37), Protein, Total fat, Carbohydrate, Total sugars, Sodium (mg/100g) and Salt (sodium × 2.5), all per 100 g of product; Coatings (NV, OHV, AV, PVC, VOC) and Surfactants (Blend HLB) presets too. In the data below, a formula's \\\`theoretical:\\\` line holds the COMPUTED values (with any ⚠) and an ingredient's \\\`custom fields:\\\` line holds what they read — quote those, never estimate a nutrition or NV value yourself.`);
  if (has('panel', 'qc panel', 'stability panel')) parts.push(`- **Test Panels**: reusable parameter bundles (e.g. "QC Panel", "Stability Panel") applied consistently across test reports. A report's \\\`panel\\\` column names the panel it was created from.`);
  if (has('calibrat', 'overdue', 'calstatus', 'caldue', 'equipment', 'instrument')) parts.push(`- **Calibration (Pro)**: each Equipment page has a **Calibration** card; tracks calibration intervals and logged results (OK / Due / Overdue / Failed / Never calibrated). Smart search: calStatus == overdue, calDue <= 30, lastCalibrated, calInterval. In the data the EQUIPMENT table's calibration column has state, next due, last date and result, and the interval. TTLab does not block test data recorded on an overdue instrument. After a failed or out-of-tolerance calibration the card lists the test reports and batches since the last good one, with **Put N batches on hold** (QA reviewers, lab managers and whoever records batches): it holds them all with one reason; shipped ones still need their Trace. The instrument's **Report** (⋯ menu) prints the same as the Equipment report. **In doubt**: a reading taken on an instrument after its last good calibration and up to a failed (or out-of-tolerance) one (to the repair's pass, or today while it still fails), or saved while the instrument was Out of service, shows an amber **In doubt** beside its result on the test report and in Test Performance (formula, batch, sample pages); hover gives the reason. The value and its Pass / Fail are not changed: retest on a calibrated instrument. Later calibrations do not clear it: a retest replaces the reading, or a lab manager, formulator or the workspace owner clicks **Close the review** on the Calibration card with a reason (**Reopen** undoes it). In the data such readings carry [IN DOUBT: why]: when an answer rests on one, say so and name the instrument.`);
  if (has('usage', 'how often', 'how well', 'referenced by', 'included in panels', 'method', 'panel', 'equipment')) parts.push(`- **Usage tabs**: Test Panel, Test Method and Equipment detail pages each have a Usage tab — where it was used (by formula / batch / sample / project / lab), performance (per-parameter fails, a method's value summary and by-instrument split, an instrument's per-parameter bias vs other units), and the reports. Point users there for "how often / where / how well" questions about one of these records. Which panels include a method (with required ● and spec) is on the method's Definition tab ("Included in panels"); the panels / presets / methods / formula steps that name an instrument are on the equipment's Definition tab ("Referenced by").`);
  if (has('instrument', 'viscometer', 'dsc', 'equipment', '@')) parts.push(`- **Instruments**: recorded **per measurement**, not per report — one panel often spans several (viscosity on a viscometer, Tg on a DSC). Each measurement resolves its instrument in order: its own override → the parameter's **Test Method** equipment → the report-level instrument. Instruments link to **Equipment** records, so an Equipment page lists every test run on it. In the data below, a measurement is tagged \\\`@Instrument\\\` only when it differs from the report-level one.`);
  if (has('analytics', 'coverage', 'ranking', 'failure', 'pareto', 'drift', 'bias')) parts.push(`- **Test Analytics** has four modes (tabs): **Coverage Matrix** (which items lack which tests: rows are samples, batches or formulas, columns every parameter any of them has measured, each cell the latest reading tinted pass/fail, "—" where it was never measured); **Parameter Rankings** (one parameter ranked across items); **Failure Analysis** (where failures concentrate: a Pareto of the top failing parameters by count and fail rate, then the failed measurements); and **Instrument Drift** (below).
- **Instrument Drift** (Test Analytics; bias, drift and the read-out are Pro, Free sees readings, mean, SD and CV): for one parameter, compares what each instrument reads — **bias** (a unit's mean vs its peers = a calibration offset) and **drift** (movement within one unit's own series). It counts only readings whose instrument is actually known, and prefers **control samples**, because pooling different products would measure product variety rather than the instrument.
- **Test Analytics**: fleet-level views — Coverage Matrix (which entities were tested on which parameters), Parameter Rankings (best/worst values), Failure Analysis (parameters ranked by failure RATE = failing ÷ all readings, rates on fewer than 5 readings flagged "low n"), Instruments (bias + drift per unit). Coverage and Rankings show each item's LATEST reading by test date; reports sharing that date are averaged, and a cell fails if any of them fails.`);
  if (has('analyze', 'compare', 'pivot', 'ingredient map', 'diff only', 'transpose', 'formula analysis')) parts.push(`- **Formula Analysis** (Formulas page: pick formulas, then **Analyze**): a panel above the Formulas list with three tabs. **Compare** puts the picked formulas side by side in sections (General, Composition, Custom Fields, Process, Procedure, Test Results), with **Diff only**, **Transpose**, amounts as wt% or as entered, and a cost currency; from there, hand the picks to Compare Results, Stability, the DOE Matrix or the Design Space. **Pivot** groups formulas (by Status, Type, Project, Family, Owner, Regulatory Category, Version or a custom field) and shows a value per group (count, average ingredients or steps, average cost/kg, total samples or batches). **Ingredient Map** shows which ingredients appear in which formulas. Pivot and Ingredient Map run on the picked formulas or on all of them. It does not contain the DOE Matrix (its own page).`);
  if (has('volume', 'mass', 'density', 'ml', 'weigh', 'q.s.', 'balance', 'estimate')) parts.push(`- **Volume ⇄ mass (batches)**: mass is the additive, conserved quantity; volume is not (mixes contract or expand). A batch targeted in mass weighs out to the recipe wt% exactly and its volume is whatever results. A batch targeted in **volume** scales to *volume × the formula's finished density* (declared on the formula, adopted from a measured batch or entered from a spec — see the formula's "finished density" line; without one the app uses an ideal-mix estimate from ingredient densities and says so), then the balance (q.s.) row is filled to the mark, so its composition floats slightly with the fill. A batch's **actual volume** is measured, or actual mass ÷ its own measured density; an "≈ … (estimate)" volume is mass ÷ the formula's finished density and must be called an estimate. As-prepared rows logged in mL convert to mass through **that ingredient's** density, never the formula's. Never sum per-ingredient volumes to get a batch volume.`);
  if (has('piece', 'wick', 'each', 'count', 'weight per piece', 'jar', 'label')) parts.push(`- **Counted recipe rows**: an ingredient may carry a **Weight per piece** (the \\\`unitMass\\\` field, {value, unit}) for something counted, like a wick, jar or label. A recipe row in a count unit (\\\`piece\\\`, \\\`each\\\` or a custom count unit) such as "1 piece" of wick then counts as amount × weight per piece in grams: it costs (a price per piece converts through the same weight), takes its weight share in the percent table and the flattened composition, and a batch deducts it from stock in pieces. The weigh-out sheet shows its grams and, under the name, the count ("10 pieces by count"; a Not mixed in part adds "· not in the total"). A counted row whose ingredient has no weight per piece stays uncosted and unscaled. An ingredient marked **Not mixed in** (the \\\`notMixedIn\\\` field; a wick or a jar) counted in a recipe sits outside the mix, whether the recipe is in wt%, vol% or grams: no percent, not in the total or the per-kg cost; its price counts per piece of product (batch cost, price per piece), and a batch adds it as counted, its count times the pieces made (a gram recipe is one piece). Something mixed in, like half an apple, is not marked: beside wt% rows it is a mixed basis, so write it in wt% or the recipe in grams.`);
  if (has('purity', 'active', 'weigh')) parts.push(`- **Purity & weigh-out**: an ingredient may carry a **Purity (% active)** (the \\\`purity\\\` field, shown in the ingredients table) for a technical/impure raw material. In a batch's weigh-out sheet, that ingredient's composition amount is treated as the ACTIVE target, so TTLab grosses the weighed amount up to \\\`amount ÷ (purity/100)\\\` to deliver the intended active. The nominal is the design basis; when a batch or sample **pins a lot** whose CoA purity is set, that lot's assay is used instead (the row reads \"at lot <number> <purity>%\"), while unpinned batches stay on the nominal and show an amber \"lot X% vs Y%\" badge if the lot drawn deviates. A composition row whose role is exactly **"Balance (q.s.)"** is then set to hold the batch at its target quantity, absorbing the gross-up. So to compute a weigh-out: active per row = wt% × batch size; if the ingredient has purity < 100, weighed amount = that ÷ (purity/100). \\\`purity\\\` is queryable in smart queries (\\\`purity < 90\\\`) and usable in theoretical-parameter formulas as \\\`ing.purity\\\`.`);
  if (has('doe', 'design of experiment', 'response model', 'matrix')) parts.push(`- **DOE Matrix**: Design of Experiments — maps ingredient variables against measured outcomes and fits response models.`);
  if (has('design space', 'gap', 'untested', 'pca', 'ternary')) parts.push(`- **Design Space viewer** (free): maps existing formulas as points in composition space (ternary, scatter, or PCA of all ingredients). Shows untested gaps, can seed a DOE from the biggest gap. Descriptive map — not a statistical tool. Use for "where are the untested regions / gaps?" or "PCA of my formulas" questions.`);
  if (has('compare', 'diff', 'side-by-side', 'side by side')) parts.push(`- **Compare**: (in the test-results compare, a parameter "differs" only when its values spread by more than 5% of the largest one, or text values differ) side-by-side diff of multiple formulas (recipe or test results), test reports, **Test Methods** (a definition & SOP field matrix), or **Test Panels** (a parameter-coverage matrix) — select 2+ in a list and click Compare, or ask me to.`);
  if (has('report', 'pdf', 'sop', 'spec sheet')) parts.push(`- **Reports**: one-click printable PDF for a Project, Formula, Batch, **Test Method** (SOP / spec sheet), or **Test Panel** (spec sheet) — deterministic facts plus an optional AI executive summary. Open from the record's Report button, or ask me to generate one.`);
  if (has('stability', 'trend', 'drift', 'slope', 'r²', 'r2')) parts.push(`- **Stability & Trends**: time-series of one parameter across samples to track drift, slope (drift/month), and R².`);
  if (has('replicat', 'sd', 'mean', 'minreps', 'error bar', 'point', 'series')) parts.push(`- **Replicate handling** (two distinct kinds — keep them apart): **(1) series replicates** = the same parameter measured 2+ times in one report as separate rows; the report's *Replicate statistics* card summarizes them by type — scalar mean ± SD, ordinal mode/median/range, categorical mode/agreement, and time-series/distribution as mean ± SD of the representative (final / D50). **(2) point replicates** = repeat readings at the *same timestamp within one* time-series run (enter the same \\\`t\\\` more than once); these average to one point ± SD per timestamp (charted with error bars) and feed the run's representative "final" value. So "3 replicates" can mean three whole runs (series) or three readings at one time point (point) — ask/infer which. Both satisfy a Test Method's \\\`minReps\\\`. In the data you're given, a measurement value tagged like \\\`(final; 3 pts, 1 t-replicated mean±sd)\\\` denotes point replicates; a rolled \\\`results:\\\` line with n>1 denotes series replicates.`);
  if (has('find by result', 'find_optimum', 'inverse')) parts.push(`- **Find by Results**: cross-formula search on measured test data, e.g. "which formulas have pH > 7?". Reachable from a Test Method (seeded with its parameter) or a Test Panel (scoped). Full ranked match list, Compare / CSV export, and **Design backward** handoff (inverse design to DOE Designer) are **Pro**; Free keeps the query builder and previews top matches. For an inverse-design question run \\\`find_optimum\\\` directly.`);
  if (has('document', 'sds', 'pds', 'coa', 'expir', 'file', 'upload', 'added_by', 'who added')) parts.push(`- **Documents**: one register of every uploaded file — ingredient SDS / PDS / CoA / other, test and notebook attachments, and per-record uploads/links. Quick-filter tiles: Expired · Expiring in 30 days · Missing SDS · SDS/CoA without expiry · Lots in stock without CoA · Added last 7 days. The search box takes smart queries over file details (not the text inside files).
- **Who added a file**: every attachment and document shows "Added by <person> · <time>" under its name (files from before this was recorded show just the time); the Documents page shows it too and filters on \\\`added_by\\\`.`);
  if (has('supplier')) parts.push(`- **Suppliers**: supplier records with approved sources, lots, attachments (files + links) and a logo.`);
  if (has('notebook', 'eln', 'retract', 'note')) parts.push(`- **Notebook (ELN)**: dated, authored notes (with up to 5 images / PDFs) on most records. Append-only: a note can't be edited or deleted on its own; a wrong one is **retracted** — kept in place, struck through, with who retracted it, when and why (reason required, permanent; only the note's author or the workspace owner). To correct something, add a new note. A note goes to Trash only with its record. Writing a note: **Start from** (Observation, Result, Next step, All three) puts bold headings in; type **@** and a UID or name to link a record (a list offers matches; Enter or Tab picks; the link opens it); **#word** is a tag (clicking it opens **Activity** filtered to notebook entries and searched for it). A project's Notebook (tab **Files & notes**) has **This project** / **All records**: All records shows the notes of its formulas, batches, samples and test reports in one timeline, each with its record's chip. The **Notebook notes** tile in **Documents** opens **Activity** with type **Notebook entry**, which reads as the workspace's notebook: each note's text, tags, links and files, the search reads the note's words, and **Note on …** opens the record at the note.`);
  if (has('ghs', 'hazard', 'pictogram', 'safety', 'flammable', 'corros', 'toxic')) parts.push(`When discussing an ingredient's GHS hazards, you MAY render its hazard pictogram(s) inline with a shortcode [ghs:<key>] — valid keys: explosive, flame, oxidizing, gas-cylinder, corrosion, skull, exclamation, health-hazard, environment (these are the pictogram names shown in the data below). e.g. "Acetone is flammable [ghs:flame]". Use them only when safety is the point; don't overuse.`);
  return parts.join('\n');
}

function _aiUiMapSection(query = _aiCurrentQuery) {
  const q = String(query !== undefined ? query : (_aiCurrentQuery || '')).toLowerCase();
  const has = (...terms) => !q || terms.some(t => q.includes(t));
  const sections = [`**TTLab UI map (how-to questions)** — use these EXACT labels. Quote a label only if it appears below; otherwise describe the location in words and offer to navigate there with open_list / open_view / open_record. NEVER invent a button name.
- Sidebar sections: Overview (Dashboard, Projects, Inventory) · Library (Ingredients, Formulas, Step Presets, Test Panels, Test Methods, Equipment, Documents) · Lab (Batches, Samples, Test Reports) · Analyze (DOE Matrix, Find by Results, Compare Results, Stability & Trends, Test Analytics) · System (Workflows, Activity, Trash). The sidebar's bottom row holds the account menu (→ Settings), Scan, ✦ AI, **Help & tips** (the ? icon) and **Feedback** (the envelope icon).
- New record: each list's blue top-right button — **+ Ingredient**, **+ Formula**, **+ Batch**, **+ Sample**, **+ Project**, **+ Panel** (Test Panels), **+ Method** (Test Methods), **+ Preset** (Step Presets), **+ Equipment**.
- Edit a record: **Edit** in its top bar, then **✓ Done** (or Save) when finished. Detail pages are read-only until then.`];
  if (has('tab', 'composition', 'procedure', 'step', 'param', 'theoretical', 'make batch', 'package', 'version', 'duplicate', 'share', 'delete', 'detail page')) sections.push(`- Formula detail tabs: Overview · Composition · Procedure · Params · Properties · Safety · Stock · Documents · Packages (Team workspaces) · Versions. Top bar: Edit · Duplicate · Report · **Make Batch** (far right); its ⋯ menu holds + Add Sample · Duplicate · Design a DOE from it (opens DOE Matrix › Generate with each ingredient row as a factor) · Print (and Report when the bar is narrow), Issue tech-transfer package (Team) · Copy link · Share as file · Copy to another workspace · ✕ Delete.\n  · recipe rows: Composition tab → Edit → **+ Add Row** · steps: Procedure tab → **+ Add Step** · theoretical params: Params tab → **+ Add parameter**.`);
  if (has('ingredient', 'safety', 'regulatory', 'inventory', 'cost', 'usage', 'lot', 'sds')) sections.push(`- Ingredient detail tabs: Identification · Safety · Regulatory · Documents · Inventory · Cost · Usage & History. Each editable card has its own edit button (**Edit Safety**, **Edit Inventory**, …), which must be clicked before that card's action buttons appear and **✓ Done**.`);
  if (has('test report', 'test reports', 'retest', 'complete report', 'panel', 'sample', 'batch', 'report')) sections.push(`- Test reports: there is **no create button on the Test Reports page** — a report is always started from the record it belongs to: a sample's **+ Test Report** (top bar) or **+ Add Test Report** (its card), or the same on a batch. Choosing a **Test Panel** in the report prefills its parameters, methods and spec limits. On an open report the blue top-bar button is **Complete report** when required panel parameters or replicates are missing (opens Edit with those rows added) or **Retest** when it is complete (a blank report for the same sample and panel, dated today). Top bar order: **Edit**, **Print PDF**, ⋯ (**Duplicate**, **Copy link**, **Delete**), then the blue button.`);
  if (has('upload', 'attach', 'file', 'document', 'sds')) sections.push(`- Attach files to any record: **⤴ Upload** on its Documents card (files or links). Ingredient SDS uses the Safety tab's Upload.`);
  if (has('list', 'filter', 'export', 'column', 'search', 'table', 'card', 'group', 'last tested', 'approval', 'csv', 'excel', 'pdf')) sections.push(`- Lists: search box takes plain text OR a smart query · funnel icon = filters · **Columns…** / the cog = which fields show (Formulas, Batches and Samples offer **Last tested**: the date of the latest test report, "Never" when untested, sortable; off by default) · Table / Cards / Group switch · **Export ▾** → CSV, Excel, Print / PDF (on Team, a Formulas or Test Reports export adds **Approval**, **Approved by** and **Approved at** once any record on the list has been through review).`);
  if (has('report', 'print', 'label', 'pdf')) sections.push(`- Reports & printing: a record's **Report** button builds a PDF; **Print** prints the page; **Label** prints a barcode/QR label.`);
  if (has('help', 'welcome', 'dashboard', 'layout', 'arrange', 'checklist', 'tour', 'panel')) sections.push(`- Help: the **?** icon at the bottom of the sidebar opens **Help & tips** (with a Print PDF button). A new workspace also gets a 4-step guided checklist on the Dashboard. While the **Welcome to TTLab** card is open, the Dashboard shows a short set of panels (How TTLab fits together, Recent Formulas, Formula Status, Needs Attention, Design Space, Batch Status); closing the card (×) brings them all back, and **Layout** or **Arrange** keeps a layout of your own.\`;`);
  if (has('change spec', 'spec on many', 'test reports', 'undo', 'reopen', 'review')) sections.push(`- Change a spec on many test reports: tick reports on **Test Reports** and the selection bar's **Change spec…**, or a test method's, formula's, batch's or project's ⋯ → **Change spec on its reports…**, or (Pro) **Open in ▾ → Change spec…** on Test Analytics or Compare Results (the reports in scope; on Test Analytics the parameter on screen is picked). Pick the parameter, type the new spec and **Why**; the preview shows where each report's spec comes from now and which verdicts flip; untick any report. Only the ticked reports change. Pro: **Also make this the default for new reports** (the panel or method), and every other report keeps the old spec. Team: lab managers, QA reviewers and the owner; an approved report loses its approval and is sent back to review with the reason. Each change is in the report's history, and the toast has **Undo** (not once a report went back to review).`);
  if (has('example', 'starter set', 'pubchem', 'suggest', 'in library')) sections.push(`- Example ingredients: Ingredients › **Examples** in the top bar (on a phone: ⋯ → Import → **⊞ Example ingredients…**; also offered when the library is empty); typing a new ingredient's name in **+ Ingredient** also lists matching examples under the field, and picking one fills the form (or shows the one already in the library, with **Open**): about 300 common raw materials in groups (solvents, surfactants, emollients, humectants, thickeners, preservatives, pH and salts, pigments, coatings and adhesives, food, fragrance, lubricants, crop protection, construction, pharma, plastics), with typical density and active %, INCI and CAS; tick and **⇣ Import selected**. Ones already in the library (same name, CAS, INCI or alias) show **In library** and are skipped unless **Also add a second copy of those** is ticked. No hazard data ships: after import use **Lookup safety (PubChem)**. Pro: pick a **Starter set** (29 product types such as shampoo, body lotion, latex wall paint, PSA emulsion, engine oil, herbicide SL, tile adhesive, tablet, cookie, flexo ink, PVC compound; no AI key needed), or describe a product and **✦ Suggest** ticks the usual ingredients for it from the list.`);
  if (has('nutrition', 'usda', 'calorie', 'calories', 'energy', 'food', 'serving', 'atwater', 'label', 'protein', 'carb', 'fat', 'sodium')) sections.push(`- Nutrition from USDA (Pro): ingredient form → Custom Fields → **Look up in USDA** searches FoodData Central (USDA's own analyses first, then Branded labels), shows 15 label nutrients per 100 g beside the ingredient's own values (ticked where it has none), and **Fill N fields** writes them as custom fields (protein, fat, sat_fat, trans_fat, cholesterol, sodium, carb, fiber, sugar, added_sugar, energy, vit_d, calcium, iron, potassium); a **From USDA:** line names the food, FDC id and data type, and the food's protein and calorie factors are kept with the ingredient. Saved with the ingredient.
- Energy by each food's own factors: formula → Params → **Preset…** → Food & nutrition → **Energy (food factors)** (kcal; also a kJ one) reads ing.atwater: each ingredient's energy per 100 g by its own USDA calorie factors (kept by Look up in USDA; shown on its **From USDA:** line), the general 4 / 9 / 4 where it has none; needs protein, fat and carb on the ingredient. **Protein (from nitrogen)** reads ing.nitrogen × ing.nFactor (its own factor, else 6.25). **Show calc** names which ingredients used their own factors. The plain **Energy** preset stays on 4 / 4 / 9.
- Nutrition label (Pro): the "nutrition label:" line under a formula in FORMULAS holds its numbers per serving (as declared, FDA-rounded) with the EU energy and salt; answer label questions from it, and say the label is calculated, not a regulatory review. The region buttons above the panel (**US**, **EU**, **UK**, **AU/NZ**, **CA**) pick the label: CA shows the bilingual Nutrition Facts / Valeur nutritive table and the High in symbol when saturated fat, sugars or sodium reach the threshold (a **Household measure, French** field fills the French serving line); UK shows the EU table and the front-of-pack traffic light (red, amber, green for fat, saturates, sugars and salt); AU/NZ shows the nutrition information panel (per serving and per 100 g, kJ, **% DI** adds the daily intake column) and an ingredient list with the allergens in bold and a **Contains:** line. The same line carries the ingredient cost per serving and per container (ingredients, plus packaging per container, labor per batch and an overhead percent when the user typed them on the Cost card; the "all in" figure counts them) and, when a target sell price is set, the margin per serving; the Label tab shows them when its **Nutrition** / **Cost** switch (under the Serving card) is on **Cost**: three figures, a **Margin goal** field, and **Where a serving’s cost goes** (a bar per ingredient). A formula whose ingredients carry nutrition gets a **Label** tab (after Safety): set **Serving size** (**g** or **mL**; mL uses the formula's density), **Household measure**, **Servings per container** and **Cooking yield** (finished weight as % of mixed weight; nutrients per 100 g as sold = mixed ÷ yield); the **Nutrition Facts** panel (US, FDA rounding and % Daily Value) updates; **Save PNG** / **Print**. A **US** / **EU** toggle above the panel switches to the EU nutrition declaration (per 100 g or 100 ml, kJ and kcal, salt, optional per-portion column) and an EU ingredient list with the 14 allergens in bold (from the ingredients' allergen chips; no Contains line). For US, a second toggle picks the format: **Standard**, **Tabular** (horizontal), **Linear** (one paragraph, small packages), **Dual** (per serving and per container; needs Servings per container above 1), and **Simplified** for a food with eight or more insignificant nutrients. Other vitamins and minerals (A, C, E, K, the B vitamins, folate, choline, phosphorus, iodine, magnesium, zinc, selenium, copper, manganese, chromium, molybdenum, chloride) print after potassium when the ingredients carry them at 2% DV or more. The Serving card's **Food** / **Supplement** switch turns the panel into **Supplement Facts** (21 CFR 101.36) for a dietary supplement: **Serving weight**, **Serving size** as printed ("2 Capsules"), **Servings per container**; nutrients present and vitamins and minerals at 2% DV or more, % DV in whole percents, "†" where no Daily Value exists; the **Name on the panel** card ticks the ingredients to list on the panel with their amount per serving (each with "†"), and the rest go under **Other ingredients**. In the same card, **Vitamin and mineral sources** (on by default) names an ingredient giving a quarter or more of a vitamin or mineral beside it, "Zinc (as zinc gluconate)"; **Proprietary blends** ticks a sub-formula to print as one blend line (its name, total weight, "†") with its parts by weight beneath, no amounts. Botanical names add the ingredient's custom fields latin_name, plant_part and extract: "Ashwagandha (Withania somnifera) (root) 10:1 extract". Sources and blend parts leave the ingredient list. The **Numbers** card has a **Claim** box per vitamin, mineral, named ingredient and blend: a claim is what the panel prints, the formula's own amount is the formulated amount, and **Overage** is formulated over claim (a note warns when below). **Stability vs claim** lists, per claimed line, this formula's test readings whose parameter is the line's name ("Vitamin C assay"), as percent of claim (a % reading as is; mg per serving, or per capsule times the units in Serving size), with the lowest, when and where it was stored, and the latest. **For** (Serving card) picks the group: adults and children 4+, children 1 through 3 years, infants through 12 months, or pregnant and lactating women; % DV, the 2% threshold for declaring a vitamin or mineral, and the column heading then use that group's Daily Values (21 CFR 101.9(c)(8)(iv), (c)(9)). **Servings per day** above 1 (Serving card) adds Amount Per Day and its own % Daily Value column to the panel, each value rounded on its own. With 3 or more readings per storage condition it projects the trend the ICH Q1E way (same math as Stability's shelf life): the lower 95% bound at the formula's shelf life (else the workspace default), shown as **At N mo** for the condition that falls shortest; with no shelf life set, **Below claim** gives the months until that bound drops under 100%. An accelerated condition (40 °C) projects faster loss than real time. **Ingredient statement** lists ingredients by weight (2% or less grouped) with a **Contains** line from the ingredients' allergens, and **Copy**. **Numbers** shows each nutrient per 100 g, per serving, on label and % DV, and which ingredients have no nutrition (counted as 0). An ingredient's custom field label_name replaces its name in the statement. On Free the tab shows the formula's own panel with the numbers blurred and **See what Pro adds**.`);
  if (has('fragrance', 'ifra', 'allergen', 'conforming', 'perfume', 'scent', 'aroma')) sections.push(`- Fragrance compliance: an ingredient of class Fragrance holds its IFRA limits per category and its allergen content (Edit → Fragrance details → **IFRA limits** / **Fragrance allergens**, each with its certificate or declaration picked from the ingredient's Documents; **Paste table**, and **Read from PDF** in Pro). A formula takes an **IFRA category** and **Product use** (Edit → Details). In Pro a formula with fragrance materials has a **Fragrance** tab: the verdict, the highest dosage that passes and the material that limits it, each material's % in the product against its limit, and the EU allergens to name on the label (above 0.001% leave-on, 0.01% rinse-off; category 12, candles and air care with no skin contact, needs no product use and has no cosmetic allergen labelling); a standalone oil is checked at the **Dosage in the product** typed there. The "fragrance compliance:" line under a formula in FORMULAS holds those numbers: answer "can this oil go into X at N%?" from its max dosage and limits, name the limiting material, and say it is based on the certificates on file, not a certification. If the line says no statement can be made, say what is missing; never call a formula conforming when the line does not. TTLab holds no IFRA limits of its own: with no line, or a material with no limit on file, say the limit must come from the supplier's certificate. To find every ingredient that contains an allergen: Ingredients → search its name (e.g. linalool), or Filter → **Fragrance allergen**, or the query "fragranceAllergens contains linalool"; "ifra5A < 0.5" finds materials by their limit. The Formula Sheet print and the Formula Dossier report carry the **IFRA conformity statement** and the **Fragrance allergen declaration** (Pro).`);
  if (has('history', 'change history', 'who changed', 'audit')) sections.push(`- A record's change history (who changed what, and when): formulas, batches, samples, test reports, projects, equipment, test methods and test panels have a **History** tab, the last tab, which reads **History (n)** with its count. Step presets, suppliers and clients show a **History** card at the foot of the page. The page footer's **History →** link opens it. On Team each entry names the person and shows the field's old → new value. The whole workspace's list is **Activity** in the sidebar (System). An ingredient's is its **Usage & History** tab.`);
  if (has('safety', 'sds', 'ghs', 'pubchem', 'hazard')) sections.push(`  · safety: Safety tab → **Lookup safety (PubChem)** (fetches GHS by CAS/name) · **Extract from SDS** · **Upload** (SDS PDF, max 5) · **+ Add pictogram** / **+ Add H-code** / **+ Add P-code** · **Clear all (N)** beside a section heading (3+ entries).`);
  if (has('inventory', 'stock', 'lot', 'coa', 'receive', 'qc', 'incoming', 'supplier', 'finished good', 'hold', 'write off', 'write-off', 'expired', 'best-by', 'reorder', 'calibration', 'equipment', 'location', 'storage')) sections.push(`  · stock: Inventory tab → **⊕ Receive lot** on the Lots card (records a received lot, optionally linking a CoA; no Edit Inventory needed) · **Edit Inventory** for **⊕ Adjust stock** · per-lot **Adjust** / **Hold** / **Dispose** / **Trace** · **⊕ Add source** for approved suppliers. **Dispose** (expired / damaged / contaminated / out of spec / other + note) writes off what's left as a write-off, NOT usage (the runout forecast ignores it), and keeps the lot on record marked Disposed (excluded from consumption and expiry alerts); **Restore** undoes it. The Inventory page's top bar shows **Dispose expired (N)** to clear expired lots with stock left in one go. For expired material the flow is: Hold while you retest → Release (and edit the expiry) if it passes, else Dispose. Don't advise Consume (counts as usage) or Delete lot (trashes the record) for disposal.
- Incoming QC on a raw-material lot: on an ingredient's **Inventory** tab each lot row has **+ Sample** (a sample of that lot, tested like any sample; *Deduct this quantity from the lot* is ticked by default and shows the lot before and after, and deleting the sample puts it back; its reports show on the row as *SAMP-0059 · pass*; in **Samples**, the filter row's **Source** chips (Batch / Material lot / Formula only / Standalone) separate them, and search matches a lot sample's ingredient and lot number), **Hold** / **Release** without **Edit Inventory**, and **Receive lot** has *Receive on hold, until incoming QC releases it*. A new Planned batch takes no stock; it is offered when the batch moves to In Progress or Completed. When a lot's QC sample is out of spec its row also offers **Dispose** beside **Release** (no Edit Inventory needed), and **Release** warns that the QC failed. Disposing or holding a lot that still has stock names the planned batches now short of that ingredient, and the start-batch dialog says why an ingredient would go negative (a lot disposed lately, or stock on hold) and lists the ingredients it skips because they are not stock-tracked. A lot's **Trace** report shows the written-off quantity, the disposal date, who, the reason and the incoming-QC result. A *Run tests* or *Prepare samples* request placed on an ingredient offers the assignee's lot sample or its report as **Found**. In a formula's ingredient picker, two ingredients with the same name show their ID and whether they carry stock. Record IDs typed in a request note or a comment (TEST-0133) are links. In the DATA, a batch's *shipments* line is who received it, *ON HOLD* is a finished-batch hold, *raw lots used* is its upstream trace; a lot's lines give its hold reason, disposal and incoming QC: use these to answer complaint and recall questions (which batch went to a customer, who else received it, what else a lot went into).
- Inventory pages: **Inventory** (sidebar) → tabs Overview · Materials · Finished goods · Shipments · Locations · Suppliers, plus **Reorder list** and **Data ▾** (Import: **Stocktake (counts)…**; Export the current view: CSV, Excel, Print / PDF). Quantities show a rounded figure; hover for the exact amount. **Days of stock** and the **Runout ≤14d** tile use the last 90 days of real usage (batch and sample draws and manual **Consume**, net of reversals); corrections, absolute sets and lot write-offs change the on-hand but never count as usage. The tiles filter the list and keep one order on every tab: the count and its split (Tracked / Not tracked; Finished goods / In stock / Out of stock on Finished goods), Low stock, Runout, Expiring, Expired, **On hold**, then Total value. **On hold** lists materials with a lot on hold and finished goods with a batch on hold, stock left in either; held stock still counts in On hand, and the cell says how much is held. The Dashboard's Inventory Value, Finished Goods and Low Stock panels show the same holds.
- Inventory › **Locations**: one row per place stock is kept (lots with some left, batches with stock, samples not discarded) with Lots / Batches / Samples / Value / Nearest Expiry, plus **No location** for lots and batches nobody placed. A row opens the location's page (breadcrumb **Locations › name**): everything there in a table that sorts and resizes, a **Search** box and a type filter (**All · Lots · Batches · Samples · Expired · On hold**, those present), tick rows and **Move selected…**, or **Move everything…**, **Rename or merge…** (typing an existing name merges the two), **Print label** (a scan of the label opens the page). A lot's move is kept on the lot (from, to, who, when); a batch's in its stock history. **Receive lot** and a lot's **Adjust** dialog have a **Location** field; the lot row shows it.`);
  if (has('batch', 'calibration', 'equipment', 'write off', 'write-off', 'expired', 'best-by', 'stock', 'receive', 'lot', 'procedure', 'params')) sections.push(`- Batch detail tabs: Overview · Composition · Procedure · Params · Stock · Documents (a batch opens on Overview). **Edit** → **+ Add Ingredient** or **＋ Add material (deducts stock)** for actuals · **+ Add parameter** · **Record shipment** · **Adjust stock** · **Hold** / **Release** · **Trace** · **CoA** (Stock tab, in that order; **CoA** opens the Certificate of Analysis, the customer's page: product, batch, quantity, and the latest result per parameter against its spec, so a retest replaces the reading before it, with no recipe; pick **Results up to** a day to leave later stability reports out; refused while the batch is on hold or has no results; when its latest result is out of spec, tick **Issue it anyway** and give a reason, and the certificate says "Does not conform"; on Team, lab managers, QA reviewers and the owner issue it; **Hold** puts the finished batch on hold with a reason so no shipment can be recorded until **Release**; whoever records batches can, and QA reviewers too; **Trace** is the recall report: who it shipped to, its test reports, the raw lots it drew and any material from stock in no lot); a red or amber banner above the tabs says when the batch is on hold, drew from a lot now on hold or disposed out of spec, or its latest test report is out of spec; the Batches list search also reads shipment notes, so a customer name or PO finds the batch; a Planned batch that stock can't cover says what it is short of on its Stock tab; **Adjust** under its Best by (extend or shorten the date with a reason, optional retest report; Reset goes back to the shelf life), and **Write off expired** there once a batch is past its best-by with stock left (also **Write off** on that batch's row in the formula's Stock → Lots; a Planned, Failed or Cancelled batch holds no stock) · top bar **+ Sample**, **Report**, **Label**, **+ Derive new batch**.`);
  if (has('report', 'trace', 'pdf', 'branded', 'print', 'coa')) sections.push(`- Record reports (**Report** on a formula, batch, project, test method, test panel or DOE design; **Trace** on a lot or a batch's Stock tab) open as an on-screen preview for every member, whatever the workspace's member export setting. Only the preview's **Print / Save as PDF** follows that setting: it is greyed, with the reason, unless members may export everything. Restricted projects keep their own export rule.`);
  if (has('open in', 'views', 'saved view', 'save current view', 'export', 'analyze', 'compare', 'stability', 'doe', 'design space', 'find by results', 'test analytics', 'csv', 'excel', 'print', 'approval', 'suggest', 'replace')) sections.push(`- Analyze top bars all read **Open in ▾** · **Views ▾** · **Export ▾** · **✦ Ask AI** (Find by Results: **Views**, **Export** and **✦ Ask AI**; the DOE Matrix: **Views** and **Export** only; Batch Analysis: **CSV**, **Print / PDF**, **✦ Ask AI** and **Close**). **Open in** holds the hand-offs: on Stability & Trends **Test reports** (with their count; the reports behind the chart), **Compare Results** (same picks and date window, the on-screen parameter flashed) and **Formula Compare** (the formulas behind the picks; Back returns to Stability); on Compare Results **Stability & Trends** and **Formula Compare**; on Test Analytics **Test reports** (the reports in scope). The DOE Matrix's **Export** holds **CSV** and **Print / PDF** of the visible matrix. On Compare Results, Stability & Trends and Test Analytics, **Export** also holds **Branded report** (Pro): a preview with the workspace letterhead, the picks and filters, every insight, the chart and the table, then **Print / Save as PDF**.
- Saved views: every Analyze view has **Views** in its top bar (on the DOE Matrix's **Generate** side it keeps design setups: design type, factors and ranges, base formula and balance, constraints, run names; the Analyze side keeps the matrix and its plot). Its menu starts with **⤓ Save current view…** (a name, with **Suggest** for names from what's on screen, never one already in use; click again for another. A name already in use shows a warning under the box and the button turns **Replace**: it replaces that view, a shared one for everyone), then **Mine** and, in a cloud workspace, **Shared with the workspace**. **Share** on one of Mine moves it into Shared, where everyone in the workspace can load it (Editors and up can share; a Viewer can't). On a shared view: the copy button copies it to Mine; its sharer, the owner or an admin can rename it or remove it with × (for its sharer, × stops sharing and puts it back in Mine). Saving under a shared view's name updates it. A view with a restricted project's records can't be shared (it stays one of Mine), and a shared view none of whose records you can see says so instead of loading. Free and on-device workspaces have only their own.`);
  if (has('stability', 'trend', 'trends', 'time point', 'timepoint', 'shelf life', 'arrhenius', 'drift', 'control chart', 'pull schedule', 'pull', 'histogram', 'next pull')) sections.push(`- Stability & Trends chart: plot type (**Trend over time**, **All parameters**, **Time points**, **Shelf life**, **Arrhenius**, **Drift table**, **Control chart**, **Histogram**) sits in the chart header, followed by **Overlays:** **Spec band** and (Trend only) **Control limits** (Pro, as is the Trend's **Projection**); **PNG** and **Add note** sit in the plot's top-right corner (faint until you point at the plot); on the Control chart UCL/LCL are its **±3σ** band; **Points** / **Labels** / **Trend line** / **95% CI band** / **Grid lines** / **Projection** centred above the Trend chart; under the chart **Y axis** (**Value** / **% change** / **Change**: the last two plot each series as its change from its own first test (T₀), so series that start apart share one scale, with a T₀ line at 0 and no spec band, projection or log scale; then Linear / Log / Include 0 / Lock Y to spec) then **X axis** (Date = real calendar spacing, so uneven test dates sit where they fall / Elapsed); **Spec band** is off by default (turn it on to draw the limits and stretch the Y axis to include them); opening a spec risk from Needs Attention shows it for that visit. A shelf-life projection (dotted trend continuation to the spec, diamond marking the crossing with months remaining) draws only with **Trend line** on and the **Elapsed** X axis; the shelf-life insight's **Show on chart** link switches both on. To remove it, uncheck **Projection** above the chart (shown with Trend line + Elapsed) or click **Hide from chart** in the insight; the axis then fits the data again. Projected shelf life is counted from T0 and judged against the formula's **Shelf life** (formula Edit; else Settings → **Lab defaults** → Default target shelf life): **short** (trend crosses spec before the target), **marginal** (only the 95% bound does), **meets**; with no target, by time left (<3 mo high, <12 mo medium). Series with no projection are listed under Insights with the reason. **Time points** (Free) is the study at a glance: one row per item × storage condition, one column per time point from the item's T₀ (weeks, then months), cells ✓ pass / ✗ fail / ● no spec (**Cells** Pass / fail or Values; click one for its readings), an amber – where a time point was skipped (a later one tested), and **Next**: the next pull with its date, on the formula's own schedule if set, else a standard one (1, 2, 3, 6 months at 35 °C and above, else 1, 2, 3, 6, 9, 12, 18, 24, 36 up to the target shelf life), overdue in amber, due within 14 days in blue, or complete; **Sort by** item or next pull; the **Pull schedule** button sets each shown formula's pulls (Long-term, and 35 °C and up; comma-separated months from T₀, weeks written as "1, 2, 4 wk", blank = standard), saved on the formula and shown on its page as Stability pulls (also set in the formula's Edit, under Shelf life); a line above counts overdue, due soon and skipped; Formula, Condition and Next stay put while the time points scroll, and each widens or narrows by dragging its header's right edge. **Shelf life** (Pro) puts the projections side by side: one bar per series, months from T₀, solid to the conservative 95% bound and pale to the trend's estimate, colored by the verdict, a dashed tick at the target; **Sort by** shortest or name; under the bars **X axis** Months / Years and **Grid lines**; series without a projection are listed under it with the reason; clicking a bar shows the projection on the Trend. **Arrhenius** (Pro) predicts long-term stability from accelerated data: each storage condition with a temperature in its name (40 °C / 75% RH, 2–8 °C, 104 F) and 3+ test dates gives a rate (slope per month); ln(rate) against 1/T is fitted (zero-order change) and extended to **Predict at** 5 / 25 / 30 °C; **Order** Zero (a steady change per month) / First (a steady % change, ln value fitted, rates in %/mo, shelf life ln(limit/T₀) ÷ k) and a **95% CI band** checkbox (on by default) sit beside it; the table shows both orders' mean R² (the other in amber when clearly straighter). Each prediction is also an Insights line (Pro) with a **Show plot** link. The chart plots rate (log) against temperature on a 1/T scale with the fit dashed, a shaded 95% CI band around it and a hollow diamond at the prediction; under the chart **Y axis** Log (the fit straight) / Linear (the curve, with **Include 0**), **X axis** 1/T / °C (evenly spaced) and **Grid lines**; the table gives the rates used ("2 points" = an exact line, its CI from each rate's own scatter only), Ea (kJ/mol), Q10, the rate and shelf life at that temperature with their 95% CI (shelf life from the T₀ value to the spec limit, judged against the target shelf life: short, marginal when only the CI's low end misses it, meets) and **Real time**, the trend of readings actually stored at that temperature. Conditions without a temperature, with fewer than 3 dates or changing the other way are listed as not used. On the Trend plot a date with several readings plots as their mean ± SD. Charts share one click model: hovering a point or bar (only when the pointer is on it) shows a short tooltip (value or mean ± SD, n, pass/fail); clicking it always opens a small readings menu, even for one reading, listing each reading (click one to open its report) and **Compare these N** in Compare Results; ✕ closes it. Nothing leaves the page until a report is picked. The same readings menu opens from the clickable **n=N** badge on averaged cells in the Compare Results table, the DOE Matrix and Find by Results, and from clicking a bar / point / heatmap cell in the Compare Results charts (Grouped bar, Mean ± σ, Z-score, Heatmap). Clicking a DOE scatter point opens a menu with **Open formula** (or batch / sample / report, by row grain) plus the readings behind the X and Y values. Back from any of these blinks the point, bar or cell you started from. **All parameters** (Free) draws every parameter of the picks as a small trend per tile by storage condition (spec band shaded, failing readings red; out of spec now first, then by projected months to spec); the line above names the parameter that limits shelf life, the first to cross spec (Pro), and a tile opens its Trend; its **Control limits** checkbox (Pro) adds each tile's center line and ±3σ (one storage condition per tile; with several, points only), rings out-of-control points in amber (tile order unchanged), and makes a tile open its Control chart. A plot opened from a tile shows **← All parameters** at its top left; it returns to the tiles and flashes the one you came from. **Drift table** numbers are links: **N** lists the series' readings, **Drift / month** and **R²** open the Trend, **OOC** opens the Control chart on that series. A **Shelf life** bar and an **Arrhenius** row's rates open the Trend. Each of those shows **← Drift table** / **← Shelf life** / **← Arrhenius** to come back, and the row flashes. A **Histogram** bar opens the readings in its bin. **Control chart** plots every reading individually; the **Moving range** chart under it (on by default; a checkbox beside Grid lines under the chart) plots each jump from the point before, with MR̄ and its UCL (3.267 × MR̄), jumps above it red and listed under the chart; clicking a control chart point lists its readings, and a moving range point lists both dates' readings under the jump between them (with **Compare these N**); the control chart's σ is MR̄ ÷ 1.128. A projection whose crossing date is already past (time left runs from the last test) is flagged **overdue** (re-test). Formulas search: "stability == short", "projectedShelfLife < 18" (both Pro), "shelfLife >= 24". On a phone the formula picker is a bar above the chart. The pickers in Stability & Trends and Compare Results have a search box (name, ID, project, formula; every word must match) and a sort menu: **Recent**, **Name A–Z**, **Most tests**, **Failures first**, **Project** (grouped under project headings). The sort choice is remembered.`);
  if (has('compare', 'side by side', 'heatmap', 'radar', 'z-score', 'parallel coord', 'pca', 'desirability', 'cpk', 'capability', 'scatter matrix', 'pareto', 'reference', 'spec limit', 'shading', 'item column')) sections.push(`- Compare: tick 2+ rows in a list, then the blue **Compare** in the selection bar (Ingredients, Test Methods, Test Panels, Batches, Samples, Projects). Test reports compare in **Compare Results** (sidebar) or **Compare** on the Test Reports page. Compare Results works from one item (its results on their own); Heatmap, Radar, Z-score, Parallel coords and Δ vs control need 2+ items and the PCA map 3+ (dimmed until then, saying so), and Radar and Parallel coords note that they read best with up to 8. In Compare Results, pick the plot from the grouped chips above the chart, in the order a lab asks: **Spec** (Spec compliance, Pass/fail tiles, Pass rate, Pareto failures, Desirability: Pro, items ranked by a 0 to 1 score across their specs), **Compare** (Grouped bar, Heatmap, Radar: a parameter with a spec is scaled to it, in spec = between the dashed rings (upper limit dashed, lower dotted; **Spec limits** / **Shading** checkboxes under it), Z-score deviation, Parallel coords, Δ vs control: Pro, with a Reference picker above it), **Spread** (Mean ± σ, Box plot, Histogram, Capability (Cpk): Pro, needs repeat readings), **Relations & time** (Trend over time, Scatter matrix, PCA map: Pro, items placed by all their results with an arrow per parameter); with no plot chosen yet it opens on Spec compliance when the items have specs, else Grouped bar; greyed chips need items tested more than once; that plot's own options sit in one row under the chart: Sort, the **Transpose** / **Values** / **Data labels** (PCA map: the item names beside the dots; also **Arrows** there) checkboxes, the Y axis Linear / Log / Normalized toggle and **Grid lines** (each shows only on plots it affects). **PNG** and **Add note** sit in the plot's top-right corner, faint until you point at the plot. A mark on a plot lists the readings behind it (pick one to open its report; Back returns and flashes the mark): a bar, heatmap cell, radar point, spec dot, pass/fail or capability tile, box, histogram bar, parallel-coords dot, Δ vs control bar, desirability square and a trend point (that item, that day); a Pareto bar lists the failing items' readings and a Pass rate bar that item's graded readings. Scatter matrix dots open nothing. On the PCA map a dot opens its item (Back returns and blinks it), and pointing at one lights it, its key entry and its table column; an arrow opens Test Analytics → Rankings for that parameter across these items' formulas; dragging a box round some dots zooms the map in on them (**Reset scope** in the row under the chart shows all again). The table plots (Spec compliance's key, Pass/fail tiles, Heatmap, Capability) show each item's whole name, a test report's date under it; drag the Item column's right edge to widen or narrow it. The comparison table's header sets **Cell**, **Parameters as** (**Rows** / **Columns**), **Items** (**Newest** first, or **A–Z** by name with numbers in order, #2 before #10; the chart's series follow) and **Order** (the parameters: **Method** / **A–Z**).`);
  if (has('doe', 'design space', 'matrix', 'generate', 'factor', 'response surface', 'rsm', '3d', 'surface', 'scatter', 'regression', 'trendline', 'contour', 'designer', 'optimal', 'find by results', 'showing:', 'full screen', 'fit to page', 'vary', 'base formula', 'ingredient arrow', 'pass zone', 'gap', 'keep only', 'remove from matrix', 'by role', 'spec pass/fail', 'full view', 'rankings')) sections.push(`- Analyze a list: **Analyze** in the top bar of Formulas, Batches and Projects; **Design Space** on Formulas. DOE work lives in **DOE Matrix** (sidebar) — an Analyze side and a Generate side for new runs. Analyze reopens the tab last used; when that tab can't draw anything from the rows in the matrix it opens on Correlation (two rows: Scatter) and says why. It opens in the page with the sidebar in reach; the **Full screen** icon button in its header uses the whole window, and the same button (**Fit to page**) puts it back (remembered per person; a narrow window is always full screen). Leaving for another page closes it, and Back reopens it. In the page, the DOE Matrix's **Analyze** / **Generate** switch stays above it: **Generate** opens the generator, **Analyze** goes back to the matrix.
  · DOE Matrix → **Generate**, five steps: **1 Design type** · **2 Factors** · **3 Design parameters** · **4 Response to optimize** (optional) · **5 Attach to** (project, Name prefix — numbering continues after the last formula with that prefix). In step 2, **Start from a formula** uses it **As the base** (vary a few of its ingredients: click them under the base box, where its held rows sit as **Vary** chips, each starting at the row's allowable range or half to double its amount (at most 10 points either way); the rest stay at their amounts and a **Balance** row, usually water, fills each run to 100%; the base box's **Runs written as** writes a soap in grams with its oils at their weight, a 2K system in parts, and any other formula written by amount in its own unit at its size (kg at 100 kg), and a formula whose rows mix units (kg and mL) with each row in its own unit (weights in the run size's unit, liquids in mL at a gram run size; the design stays by mass, so a mixture run is the run size exactly), with a run size beside it (for example 500 g, in g or kg, or the soap's oil weight per run) so the runs come out at bench size, and then each factor's range is typed in that unit too, or % with the unit pick on the row; **Every row as a factor** from a formula written by amount offers the same pick, so its runs come back in kg, not wt%) or **Every row as a factor**; then **+ Add factor**, **Suggest factors** (ingredients that vary and are used together; never the solvent), **Use observed for all**, **Mixture mode** (one factor is the balance; hidden when a base is set) and **Constraints** (**+ Add constraint**, **+ Add ratio rule**). Central Composite's step 3 has **Axial points**: Outside low–high (classic) or Inside low–high (inscribed, no run leaves the ranges). Step 3's **Run order** is **Random: make them in number order** by default (so drift over time can't look like a factor) or **Sorted by factor**. A base whose balance is its q.s. row counts each ingredient as weighed at its purity, so ranges that leave no room for water are caught. The right column shows the design space (**Pair** / **All pairs** / **All factors**, **⤢ Expand**) and **↻ Preview runs** (nothing is created) with the runs table; **Generate runs** creates the formulas. A new factor starts at half to double its base amount (at most 10 points either way), its observed range, or 0.5–5% — never 0–100%.
  · DOE Matrix rows: tick rows and the selection bar offers **✦ Ask AI**, **CSV just these**, **Keep only these**, **Remove from matrix** and **× Clear**. Keep/Remove never delete anything: Formula rows change the **Filter by Formula** selection; Batch / Sample / Test rows get an "N shown" chip whose ✕ shows all again.
  · Analyze → **Scatter + Regression**: under the chart, one row with **Y axis** and **X axis** (each **Linear** / **Log**, min–max boxes whose grey placeholder is the automatic data range, and a small slider), then **Grid lines**; **Full view** appears once a range is set. Drag a box on the chart to zoom (it fills in the ranges); double-click, **Full view** or Esc returns to the full data. With **Brush selection** on, a drag selects points instead.
  · Analyze → **3D Surface**: left panel = **X/Y/Z axis**, **Color by**, **Show point labels**, **Response surface** (**None** / **Plane** / **RSM** (quadratic), with **Floor contours** and **Residual drop-lines**). Under the plot, one row: **Rotation**, **Tilt**, **Zoom**, **Z-scale** sliders and **Reset view**; dragging the plot rotates it and scrolling zooms. Response surface also offers **Slice** (the model slice: Contour's model on all inputs, sliced at Contour's held-fixed values, in Contour's colour scale). **View as contour →** (3D title bar, top-right) and **← View in 3D** (Contour title bar) cross between the two with the same X/Y/Z: the camera tilts to overhead, the square view stretches into the contour's wider plot (each point slides to exactly where the map draws it), then fades into the map; the reverse lands stretched, squeezes back to the square and tilts up; the bridge switches the 3D surface to Model slice so both show the same model. Scatter's title bar (top-right, before Add note) has **View in 3D →** (X stays, Scatter's Y becomes Z, and a depth input is picked for Y: the one whose 2-factor quadratic adds the most adjusted R² over X alone, preferring full coverage; the tooltip names it and the gain); it lands side-on (which looks like the scatter) and turns to 3D while the surface fades in. The 3D title bar's **← View as scatter** turns side-on, fades the surface, and returns to Scatter with Z as Y. **Shift-click** any of these View buttons (or a Response surface button) to play the transition in slow motion (¼ speed). Clicking a dot on the 3D Surface or the Contour opens the same menu as a Scatter point (Open formula / batch / sample / report, plus the readings behind X, Y and Z); Back returns to the plot and flashes that dot. On the 3D Surface a drag still rotates. **Selecting several points** (Scatter and Contour share one selection): Shift-click a point to add or remove it; on the Scatter, the **Brush selection** checkbox makes a drag select (Shift-drag adds). With 2 or more selected, right-click one of them (or the **N selected** chip at the plot's bottom-left) for **Compare formulas**, **Compare results**, one color for all, or **Clear selection**; Back returns to the plot with the selection kept. **On Free**, 3D Surface and Contour open as a read-only **preview on the user's own data** (left panel greyed, an **Upgrade to Pro** bar where the chart controls would be, no Save/Print, fixed 3D camera); the Designer's Inverse design card shows what Pro **found** for the user's target (predicted outputs vs target, recipe amounts hidden) with **Unlock the recipe with Pro**. Clicking a **Correlation Heatmap** cell (or a Strongest-correlations row) zooms that cell up into its Scatter; **← Back to heatmap** shrinks the chart back into the same cell, which then flashes. Prev/Next just swap. Contour's title bar also has **Where these formulas sit →**: opens **Design Space** on the same formulas (scope **DOE Matrix**) with Contour's Y as the top corner and X as bottom-right (third = most-varying other ingredient) and Contour's Z as **Color by** (when it's a measured property there), zoomed to the cluster. It is a plain fade, not a geometric morph: ternary % is share of the three shown, not wt%. While you're there, a **← Back to contour** bar (with the X and Y it came from) returns to Contour and restores your previous Design Space settings; leaving by a tab keeps what you explored. Design Space now has the same title bar as the other views (title, the corners as subtitle, **Save image** / **Print PDF**; its **✦ Ask AI** sits in the Analyze header like the Designer's). Its title bar has **Find the best recipe →** (next to **Design the gap → DOE**: that one plans new runs, this one predicts from existing ones): opens the **Designer** with the Color by property as the output and every varying ingredient (corners included) as inputs; the target is left for the user, and that output's **Target** dropdown pulses to show the next step. It lands focused (only that output selected; other outputs' targets are kept, unselected), with a **← Back to Design Space** bar that restores the previous Designer setup. All view hand-off buttons sit top-right in each view's title bar; ← goes to the earlier tab, → to the later one; 3D hand-offs land on the default camera angle. Needs Scope = DOE Matrix and a measured Color by.
  · Analyze, filtered: a **Showing:** strip under the tabs names the study or count, and its **×** shows all formulas again.
  · **Find by Results**: when nothing matches, the table says why (parameters never on the same record, a backward range or dates, nothing in range); **Design backward** shows when a study has all the parameters. Above 20 matches the button reads **Compare (20 max)**.
  · Analyze → **Designer**, Find optimal (Pro; Free gets 3 recipes per browser through **Show this recipe**, and reopening one stays free): **Treat inputs as mixture** is on by default when every run totals the same, and the recipe card shows its **Total** (red if it's off). A target predicted past the measured range reads **beyond data**, not a check.
  · Analyze → **Contour**: over a mixed library it asks for one study (the **Analyze just “…”** button scopes the matrix to it; so do the Designer and a 3D **Slice**); a **max** / **min** tag reading **beyond data** is the model past the **Measured** range. Left panel = **X axis (input)**, **Y axis (input)**, **Z (predicted output)**, **Model** (**Linear** / **Quadratic** / **Quad + Int**) and **Other inputs (held fixed)** sliders that move the slice. Under the map, one row: **Contour lines**, **Data points**, **Point labels**, **Min / max**, **Levels** and **Grid**.
  · Analyze → **Design Space**: left panel **Scope** (**Project** / **DOE Matrix** — maps whatever the DOE Matrix is showing, across projects), **Color by** (measured properties, **Spec pass/fail**, **Date created**, **Project** for a mixed scope), **Axes** (**Ingredients** / **By role** / **PCA**; in a ternary, pick each corner's ingredient or role, **↺ Auto (most varying)** resets), then collapsible **What the axes mean** (in PCA: variance per axis; the top ingredients per axis only with arrows off), **Insights** and **About**. In PCA, arrows from the centre show the 6 ingredients that shape the map most (more of one moves a formula the way its arrow points; hover one for its weights); **Ingredient arrows** under the plot turns them off. Clicking an ingredient arrow colours the dots by that ingredient's wt% (again: back); clicking its name opens the ingredient, and clicking a property arrow opens Test Analytics → Rankings for that property across the map's formulas (Back returns and blinks the arrow); **Color by** also lists **Ingredients (wt%)**. Coloured by a measured property, a dashed amber arrow shows the way it rises and, on hover, how much of it the map explains (Pro; Free sees a locked "<property> arrow ✦"). Hover the **gap** marker for its recipe in wt%. **All properties** (Pro, under the plot) draws an arrow for every measured property the map explains at least 15% (up to 8, each its own colour, a key underneath with each one's %; weaker ones named as a weak fit) and fades the ingredient arrows: arrows pointing the same way move together, opposite ones trade off. In PCA, **Map** (under Axes) picks which two components to show: **PC1 × PC2**, **PC1 × PC3** or **PC2 × PC3**, each with the share of variation it holds. Coloured by **Spec pass/fail**, a dashed green **Pass zone** outlines where the passing formulas sit, and the gap's hover says whether it is inside (Pro; Free sees a locked "Pass zone ✦"). Top right: **✦ Ask AI** and **Design the gap → DOE** (not in By role). Hover a dot for a small card (the axis ingredients' actual wt%, or the top of the recipe in PCA, plus the colour-by value and cost/kg) and coloured read-off lines to each axis (share of the three); click a dot to open the formula; **⤢ Fit to data** zooms to the occupied region.`);
  if (has('new formula', 'start from', 'blank', 'shelf life', 'stability pulls', 'copy', 'duplicate')) sections.push(`- New formula in a project that has formulas: the details its formulas share (Type, Family, Application, Regulatory category, Shelf life, Stability pulls) fill in by themselves, and **Start from** above the Composition offers **Blank**, one of the project's formulas (newest first, "Latest: …"), or a formula from another project (grouped by project name; a new project with no formulas still offers these); picking one copies its composition, details and custom fields into the new formula, with a note above the table whose **Also copy** boxes (ticked) carry its **Procedure** steps, **Calculated parameters** and **Label setup** (serving size, servings per container, costs); Properties and Safety follow the composition; and the formula's page then shows **Started from**. **Duplicate** on a formula records Started from too.`);
  if (has('suggest', 'series', 'name', 'formula name', 'description', 'report name')) sections.push(`- Names in series: **Suggest** beside a new record's **Formula Name**, a batch's **Description** (also on an existing batch whose description is empty), a test report's **Report Name** and a sample's **Name** (also an unnamed one being edited) fills the next name in that series; click it again for another. New batch and sample forms start **Prepared By** with your name.`);
  if (has('column', 'aggregate', 'mean', 'median', 'min', 'max', 'std', 'doe')) sections.push(`- DOE Matrix columns: a column header's menu sets its **Aggregate** statistic (mean, median, min, max, std, count, first, last, values), the **Reduce** step for a curve, **Spread runs into separate columns**, **Color by spec** with a custom min / max, **Pin to left** and **Hide column**; once changed it also shows **Reset to default**. The toolbar's **Reset N column settings** (in **2 Columns**) puts every column back, keeping hidden, pinned and resized columns, the sort and overrides.`);
  if (has('review', 'approve ', 'approve?', 'approval', 'sign', 'signature', 'e-sign', 'part 11', 'audit', 'integrity check', 'withdraw', 'return', 'override', 'signing lock', 'reason for change', 'password')) sections.push(`- Reviews (Team workspaces): a record's review bar offers **Send for review** (on a formula never sent for review there is no bar: a small **Not reviewed** pill and a **Send for review** link sit at the right end of the breadcrumb row; the bar appears once it is sent, returned, approved, changed after approval or taken back; a test report always shows the bar), then for a reviewer **Approve** or **Return** (dialog **Return for changes**), and for the maker it came back to **Send for review again**; a reviewer who didn't make or change a record can also **Approve** it when nobody has sent it (on a test report's bar, or beside a formula's **Not reviewed** pill), since whoever sends it can't approve it; opening a record from the review list, its toast, the Dashboard's For you row or an email / QR link scrolls to the review bar and pulses the button to press; an approved record can be **Withdraw approval**, and at a dead end the owner may **Approve as owner**. With electronic signatures on, Approve opens **Sign: Approved** (also **Sign: Approved (owner override)**, **Sign: Approval withdrawn**): type your **Password** (*Your TTLab password*) and, if you have no display name, *Your full name, printed with your signature*, then **Sign** (**Sign and withdraw**, **Sign and approve as owner**); the bar then shows **e-signed**. Settings → Security → **Sign-in** shows **Authenticator app for everyone** (Team: everyone then signs in, and signs, with a 6-digit code from an authenticator app too; members without one set it up when they next open the workspace), **Sign out after inactivity** (5 to 60 minutes, in the browser and on the server, remembered devices too), **Password expiry** (Off by default, 90 / 180 / 365 days; when it passes, the app asks for a new password and signing is off until then); in a Team workspace these are read here and changed in the Team admin (the owner's link **Change in Team admin**), as is a lost phone's **Reset authenticator**; **Approvals** lists the owner's switch **Part 11 controls** (*Password to approve, audit trail kept*; on by default; turning it off asks **Turn off Part 11 controls?** with **Turn off**, is recorded in the audit trail, and lets the owner set a retention in the Audit Log, which otherwise reads *Kept for as long as the workspace*) with the link **See signatures**, and the owner override (**The owner may approve at a dead end**); under **Audit trail** (the owner, lab managers, QA reviewers and auditors), **Integrity check** has **Check now** and the link **Download audit pack** (optional From / To dates; **Build and download**) saves one ZIP with audit-trail.csv (old and new values, fingerprints, hash_input), earlier-activity.csv, signatures.csv, packages.csv, chain-check.txt and a README with a short Python script that recomputes the chain, and the download is recorded in the trail; **Check now** answers *Intact* (hover it for the rows and the newest fingerprint) or *Broken* with the row in words; it also runs every day, and a break shows under For you on the Dashboard (*audit trail check found a break*) and in the next morning's email; with Part 11 controls on, saving a change to an approved formula or test report (or a formula with an issued package) asks **Reason for change** (**Save change**; Cancel saves nothing): the forms' *Reason for change* field (a formula's *What changed?* note) answers it, **Versions** › **Restore** asks the same question (button **Restore**), a file finishing its upload never asks again, and the reason shows in History and the Audit Log as *Reason: …*, while a change saved without one reads *No reason given* (owner, or anyone who reads the audit trail): When, Who, Record, Meaning, Fingerprint. Five wrong passwords in 15 minutes lock that person's signing for 30 minutes (while a lock is on, the owner sees *signing lock after wrong passwords* under For you on the Dashboard, each item *Signing locked for <name> until <time>*; it ends by itself, nobody lifts it by hand). Prints of an approved record end with an **Approvals** block, titled **Electronic signatures** when every approval in it is signed; one made without a password reads *Approved, not e-signed*.`);
  if (has('people', 'team', 'member', 'role', 'auditor', 'access until', 'invite', 'admin')) sections.push(`- People (Team workspaces): people are managed in the Team admin (team.localhost:60400; Settings › Workspace › **Manage Team**, which asks for the authenticator app): **Invite** as **Can edit**, **Can view** or **Auditor**, roles and seats, **Remove**, **Unlock**, **Reset authenticator**, and each auditor's **Access until** date with **Move date** and **End now**. Settings › Workspace lists everyone with their roles and seats but changes nothing there. An Auditor reads every record and the audit trail (and can run its check) until their end date, default 30 days, at most a year, on a free seat, changing nothing; they join straight into that seat, and the end date ends their access; an auditor invite has no open link. Roles and seats are explained under **Roles and seats**.`);
  if (has('package', 'tech-transfer', 'tech transfer', 'pkg-', 'release', 'released', 'superseded', 'revoked', 'override', 'make batch')) sections.push(`- Tech-transfer packages (Team workspaces): a frozen, signed copy of an **approved** formula and its approved test reports, for a plant, a contract manufacturer or a client; it can't be changed afterwards. Issue one from the formula's ⋯ menu → **Issue tech-transfer package** (with Print and Report), or the same button on its **Packages** tab, which lists every package (Package · Status · For · Issued · By · Fingerprint; status **Current**, **Superseded** or **Revoked**). The dialog **Issue tech-transfer package** asks **For** (who receives it), **Batch size the amounts are printed for**, and **Approved test reports to include** (unapproved ones show *(not approved)*); with signatures on it ends with your password and **Sign and issue** (otherwise **Issue**). Opening a package (e.g. **PKG-0001 v1**) offers **Print**, **Copy link**, **Issue a new version** (dialog **Issue a new version**, which also asks **Why it is replaced**; the old one becomes Superseded) and **Revoke…** (**Revoke package**: **Why**, then **Revoke**; a revoked package stays readable, marked REVOKED). The printed package carries a QR code that opens it, with its current status. Who: Lab managers, QA reviewers and the owner; whoever made or changed the approved version can't issue it, so someone else must (the item still shows for them and opens to the reason, naming who *can issue it*). At a real dead end (*Nobody else can issue it either.*) the owner gets **Issue by owner override**: the dialog **Issue by owner override** adds *Why you’re issuing it yourself*, the package then shows *Issued by owner override* with that reason, its signature reads *Released for transfer (owner override: …)*, and package tables mark it **Owner override**. It is refused when someone else can issue it, for anyone but the owner, or when the owner override is switched off in Settings › Security. In a restricted project, when the owner keeps restricted exports to the owner and lab managers, only they can issue its packages. A formula that isn't approved at this version must go through **Send for review** first. Under the review bar a formula with packages shows **Released** PKG-0002 v1 for the recipient, with date and issuer (amber with **Changed since release** once it's edited; its tooltip reads *The formula changed after this package was issued; the package stays as issued.*), or **No current package** when every one is superseded or revoked. The **Packages** page (not in the sidebar: the Formulas list's ⋯ menu → **Tech-transfer packages**, or **All packages →** under a formula's Packages tab) lists every package in the workspace: search *Search package, formula, recipient or person*, a status filter (**All statuses** / **Current** / **Superseded** / **Revoked**), columns Package · Formula · Status · For · Issued · By · Fingerprint; click a package number to open it. Editing a released formula is allowed: the edit form opens with *Released as PKG-0002 v1 … Your changes won’t touch the package: to release them, get the formula approved again and issue a new version.* (and, while the version label is unchanged, *Give this change its own version label*, e.g. 1.1). **Make Batch** says under the formula whether the batch is the released one: *Matches the released PKG-0002 v1.*, *Changed since PKG-0002 v1 was released: this batch follows the formula as it is now, not the released version.*, or *Approved, but not the released version* (fine for a trial; issue a new version before production).`);
  if (has('project', 'files & notes', 'test reports', 'batches', 'samples')) sections.push(`- Project page: tabs **Overview** · **Formulas** · **Batches** · **Samples** · **Test reports** · **Files & notes**, each with its count. **Overview** holds the summary cards (**Project Info**, **Statistics**, **Pipeline Timeline**, **Project Cost**), moved and resized with **Arrange** and added with **Add Panel**; each list tab has its table and **Open in <list>** (e.g. **Open in Batches**, the full list filtered to this project); **Files & notes** holds **Attachments** and the **Notebook**. In a Team workspace a restricted project's access card sits above the tabs.`);
  if (has('move', 'project', 'make a batch', 'make batch', 'shelf life', 'doe', 'multi-select')) sections.push(`- Move formulas to another project: tick them in **Formulas** (or multi-select in the Columns view), then the selection bar's **More** → **Move to project…** (an existing project, **+ New project…**, or **No project**). Their batches, samples and test reports follow; a DOE design whose runs are all in the selection can move too; the toast's **Undo** puts them back.
- Make a batch for each of several formulas (e.g. every run of a DOE design): tick them in **Formulas** (or multi-select in the Columns view), then **More** → **Make batches…** — one size + unit for all, status (Planned by default), date, operator, notes, "skip formulas that already have a batch". Planned batches take no stock; a batch takes its ingredients out of stock when it leaves Planned (In Progress / Completed), after a confirmation listing the totals — from the batch dialog, bulk Set status or the Columns view alike. "Take ingredients out of stock now" takes it at once.
- Set the shelf life of many formulas at once: tick them in **Formulas** (or multi-select in the Columns view), then **More** → **Set shelf life…** (months; blank clears; "keep the ones that already have one" is on by default; Undo in the toast). Every batch and sample of those formulas then shows its **Best by** (prepared date + the formula's shelf life). The workspace *Default target shelf life* (Settings) is only the Stability & Trends target and never sets a Best by.`);
  if (has('setting', 'settings', 'preference', 'preferences', 'backup', 'export json', 'import', 'appearance', 'color', 'theme', 'dark', 'light', 'interface', 'version number', 'workflow strip', 'data')) sections.push(`- Data, backups, demos: account menu → **Settings** → **Data** — **Export JSON** (the copy that leaves this device), **Import bundle (add)…**, **Import JSON** (replaces everything), **Back up now** + **Restore** (on-device snapshots), **＋ Add Showcase Demo (keep my data)** or **Replace all with Showcase Demo** and the same pair on the other demo datasets, **Remove demo data**, and under **Danger zone** **Import JSON** plus **⌦ Wipe All Data** (on a Pro cloud workspace it reads **Erase cloud workspace**). "How these tools work" sits at the top of the page.
- Settings (account menu → **Settings**): **Preferences** = personal — **Appearance**: Light / Dark / Match system, and Black / Blue in dark, per device; **Customize** opens its own page with a live picture of TTLab; click a part, or its dot, to change it: **Logo** (version number or the localhost:60000 link under it; flat or gradient Lab and badge on Pro and Team; the version is always in Settings → About), **Sidebar** (Docked with a Shaded or Line edge, Floating in Solid or Glass, and its color), **Workflow strip** (the Ingredients › … › Analyze row in the top bar, on or off), **Cards and buttons** (Outlined / Lifted), **Background** (one color, preset or photo), **Charts** (Standard / Color-blind safe, used by every chart). Those follow the account. **Reset to default** is under the picture and leaves Light / Dark alone, then Behavior (double-click speed), Currency, Help and **Language**. Dark mode and color-blind safe are these app-wide settings — there are no per-view dark or CB-safe switches. **Lab defaults** = workspace-wide, applies to everyone (custom units, default target shelf life, lot consumption FEFO / FIFO / Off, **TTLab mark on exports** Shown / Hidden: the small "Made with TTLab" on saved plot images and prints, hideable on Pro and Team by whoever may edit workspace settings, always shown on Free; **Report letterhead** (Pro and Team): **Upload logo** and **Company name**, shown at the top of every report; Viewers see it read-only; on Team the default shelf life and lot consumption are the owner's and lab managers', custom units also Formulators', and other roles see the page read-only with a note); plus Data, About, and for Pro Account / Sharing / Security. Pro: Security → **Email address** → **Change email** (new address + current password; confirmed from the new inbox); Workspaces → a workspace's panel → **Kiosk stations** (approve, revoke or delete its bench stations; a "station waiting" chip marks the workspace); Account → Sync & storage → **Sync to cloud** (sends your changes, then reloads the workspace from the cloud).`);
  if (has('dashboard', 'attention', 'needs attention', 'on hold', 'critical', 'important', 'mine', 'everyone', 'seen', 'welcome', 'starter', 'out of spec', 'near a spec', 'missing a condition', 'signing lock')) sections.push(`- Dashboard **Needs Attention**: "readings out of spec" (latest reading failed) and "readings near a spec limit" (the latest reading passes, but within 15% of the spec range from an edge; a one-sided limit of 0 and a point spec are never near) are separate rows; each chip opens the test report and flashes that measurement, whose Result reads **✓ Pass · near limit** (amber) for the early-warning case. "stability pulls due" lists every formula on a stability study (tests under a storage condition with a temperature, on 2+ dates) whose next pull per condition is overdue (Critical) or due within 7 days (Important): formula · condition · time point · overdue N d / due in N d; a test of any parameter counts as the pull, a pull more than 60 days late is taken as a stopped study and left out, and a chip opens Stability → Time points for that formula; the row's **Pull list** button prints the pulls overdue or due in the next 14 days, one table per chamber (formula, pull, due date, the samples stored under that condition with their barcodes, a box to tick and a "Pulled by · date" column); beside it **Calendar** saves every pull still ahead as an .ics calendar file (Outlook, Google, Apple; one all-day event per formula, chamber and pull, late ones on today marked overdue; importing again updates them); Time points has the same **Pull list** and **Calendar** buttons for the formulas shown (both Pro). On a formula's page the **Samples** table adds a **Next pull** column when the formula has a study with a pull ahead: each sample's next pull (time point · due date; overdue in amber, within 14 days in blue; the soonest when it is stored under two conditions; — when none; a sample tested at only one time point after T₀ reads **Pulled at 6 mo**, in gray, as the container pulled for it; a sample not tested yet takes the study its Storage names, e.g. "Chamber 40 °C"), sortable, and a click opens Time points.
- Needs Attention "test reports missing a condition": reports with no value for a Test Panel run condition (e.g. Storage) that the same sample's other reports carry, so they sit off that storage arm's trend. **Fill in** opens **Missing run conditions**: one row per report with a value picker, prefilled when the sample's other reports agree ("Leave blank" skips it); approved reports show **Edit** instead. **Fill in** saves them, with an Undo.
- Needs Attention "lots on hold" and "batches on hold": held stock with something left, longest-held first, with the hold reason; each row opens the lot or the batch.
- Needs Attention controls: **Critical / Important / All** sets how much shows. On Team, **Mine / Everyone**: Mine keeps the samples, batches, test reports, formulas and stability studies you made, that carry your name (Prepared by / Performed by), or that sit in a project you lead; stock, library and equipment alerts are counted in one "workspace-wide alerts in Everyone" line. Each row has **Seen** (on hover): it hides until something new joins it, and **Show N seen rows** under the list brings it back (**Unhide**). Rows asked of you ("For you") always show.`);
  if (has('discuss', 'discussion', 'request', 'comment', 'mention', 'restricted')) sections.push(`- Discussion and requests (Team; Discussion also in Pro shared workspaces): a record's page (formula, batch, sample, test report, project, ingredient, equipment, test method, test panel, supplier) has **Discuss** in the top bar while it has no discussion; once it has a comment or request, a **Discussion** bar under its title shows the latest and **Open discussion**. Either opens a side panel with a tab per record whose discussion you opened (the record's name on the tab; × closes it), and inside a record **Comments** and **Requests**. Comments read like a chat (one person's comments in a row are grouped, the avatar beside the last). The box starts one line high and grows; **Enter** sends, **Shift + Enter** starts a new line; type @ to mention someone (only people who can see the record are offered; a finished @name shows blue and one Backspace removes it; a name typed for someone who can't see the record stays plain text and they aren't told). A sent comment shows at once, greyed, then *✓ Sent*; if it fails, a **!** beside it sends it again, with **Delete**. **Delete** on your own comment works for 5 minutes after sending, with no dialog; *You unsent a message.* shows in its place (comments can't be edited). **Resolve** / **Reopen** (a comment on a resolved thread reopens it, and the thread shows *Reopened by …*), and **Reply** on a comment (the box shows *Replying to …* with × to post it as a new comment instead; the reply carries a quote of what it answers, and that person hears of it). Those @mentioned, the person replied to, everyone who wrote in the thread before, and on a request its asker and assignee hear of a comment. Settings › Security › *What leaves the workspace* has the owner's switch **Discussions and requests** (*Readable by the AI assistant and MCP*, on by default; while on, *AI can read this* shows under the comment box; off, the assistant and MCP leave them out). A comment remembers the tab it was written on (a chip such as *on Composition*; clicking it, or opening the comment from For you or Projects › Discussions, opens the record at that tab). Unread comments show a **New** divider and a blue dot; the bar and status strip show *1 new*. On a wide window the panel sits beside the page instead of covering it. Auditors read discussions but don't write. In a Pro workspace the record's Discussion bar and the panel's Requests tab show a locked **Request · Team** (it opens **Requests come with Team**, an example request, with **Try Team free for 14 days**, which opens the Team trial form), and the Requests tab a note *Ask a team member for work on this record, with a due date.* with **Try Team free** and **Don't show again** (hides the note and the locked button on that device). On Team, **Request** (in the panel's Requests tab, and on the bar) asks someone to do work on that record (**Request work**: What, Kind: Make a batch / Run tests / Prepare samples / Review / Other, For, Due, Note; **Send request**); only people who can see the record and whose role records work are listed (never Viewers or auditors). A request (REQ-0001…) opens in a dialog: the person it's for has **Start**, **Blocked** (says why), **Unblock**, **Mark done** (and *Found B-0003, made by you after this request. Mark it done?* when the work appears); a **Review** request on a formula or test report also sends it for review, and the reviewer's **Approve** marks the request done (a **Return** leaves it open); the asker or a lab manager has **Edit**, **Cancel request**, **Reopen**; each has its own comments. **Projects › Requests** (a tab beside Projects and Clients) (its **+ New request** has an **On** field to link a formula, batch, sample, test report or project by UID or name; the For list then shows only people who can see it) lists them (On me, Asked by me, Late, All open, All; narrowed by **Any status**, **Any kind** and **Anyone**, a person it is for or asked by; the search reads title, number, record, person, note, kind and due date; a column header sorts the list, a second click reverses it; drag a header's right edge to set a column's width (its text wraps), double-click it for automatic; a count such as *3 of 15* with **Clear**; List or Board). **Projects › Discussions** lists every thread in the workspace, one row each (where, the latest comment, how many, Resolved; filters Open, Mentions me, I took part, All); a row opens its discussion. Requests on you, your requests that moved and new mentions show in the top-bar pill's **For you** list, on the Dashboard's For you rows, and in the morning email. In a Pro workspace with no one else in it, the panel offers **Invite a colleague**. On Free, every Pro dialog (a locked feature's **✦ Upgrade to Pro**) ends with one line, *Working as a lab team?* **Try Team free for 14 days**, which opens the Team trial form (a free account comes first; 3 paid seats, no card). Where the trial doesn't apply (this account already asked, or trials are paused) these say **Talk to us about Team** and open TTLab's message form instead. On Free, **Discuss ✦** opens a Pro dialog with an example thread (Free keeps notes in each record's Notebook); after **Share as file**, and when you type @ in a Notebook note, a one-line hint offers **See how**.`);
  if (has('soap', 'lye', 'superfat', 'saponif', 'sap value', 'naoh', 'koh', 'cold process', 'castile')) sections.push(`- Soap (lye and superfat): an oil, butter or wax gets an **Oil / fat (SAP)** reactive group, entered as **NaOH SAP** (g NaOH per g oil, as soap calculators give it: olive 0.135), **SAP value** (mg KOH/g, as a datasheet gives it: olive 189) or **KOH SAP** (g/g); KOH = NaOH × 1.4025. Sodium hydroxide (CAS 1310-73-2) and potassium hydroxide (1310-58-3) count as lye by CAS; a recipe amount is pure lye (the weigh-out grosses it up by the ingredient's **Purity (% active)**, KOH flakes ~90 %), and a batch counts the weighed flakes at that purity; a **Lye (NaOH / KOH)** group (NaOH % or KOH %) covers a lye solution. A formula with both shows a **Soap** strip on its Composition tab: **Superfat N %** (= 100 − lye index: 5 % means 5 % less lye than the oils take), the lye / oil equivalents, and **lye concentration** (pure lye ÷ (lye + water), water by CAS or a Water group, e.g. on a lye solution or sodium lactate). An oil, butter or fat with no SAP value is named in the strip ("No SAP value: …") and left out of the lye. **Lye excess** (superfat below 0) shows red with or without a target. **+ target**: superfat ± band and an optional lye concentration. **Solve…** (Pro): the lye amount for a target superfat, then a water row for a target lye concentration (blank keeps the water). A batch shows superfat as weighed (Pro: next to planned). Params › Preset › Reactive has **Superfat** and **Lye concentration**. Not built: bar qualities from fatty-acid profiles, iodine / INS.`);
  if (has('reactive', 'epoxy', 'amine', 'isocyanate', 'hydroxyl', 'stoich', 'ahew', 'eew', 'nco', 'coating', 'adhesive', 'neutraliz', 'carbomer')) sections.push(`- Reactive chemistry (coatings, adhesives): an ingredient's form has **Reactive groups** (+ Group: Epoxy, Amine H, Hydroxyl, Isocyanate, Carboxyl, Amine, Si-H, Vinyl; the value as the datasheet gives it: EEW, AHEW, OH number, NCO %, acid or amine value, mmol/g, or MW × groups per molecule), shown as chips (EEW 187 g/eq, OHV 112) on its page and in the optional **Reactive groups** column. A formula holding a reacting pair shows a **Reactive balance** strip on its Composition tab (Amine H : epoxy index 98, Isocyanate index 104, Isocyanate index (with water) when the formula holds water (water itself counts by CAS; a Water group gives an ingredient's moisture), Si-H : vinyl, Neutralization in % (amines, NaOH and KOH count as the base; in a soap the lye counts toward the oils); 100 = stoichiometric; a polyol's acid counts toward the NCO demand) with **+ target** (index ± band: green inside, amber outside, no color without one) and **Solve…** (Pro: the amount of one row that hits a target index, optionally taking it from the q.s. row; Apply is a normal edit with Undo), plus an **eq** column. A batch's Composition tab shows the index as weighed (Pro: next to planned). Params tab › ▤ Preset… › **Reactive**: the same indices, Blend EEW / OHV / AV / NCO as theoretical parameters (ing.epoxy, ing.amineH, ing.oh, ing.nco, ing.cooh, ing.amine, ing.sih, ing.vinyl are meq/g). A sub-formula row (a premix) carries its own groups, and its per-mass fields roll up too (custom fields in %, g/100 g, mg/kg, ppm, mg KOH/g …, and solids / NV, protein, fat, carb, sugar, sodium) when every premix row has one; density, Tg and HLB don't. PVC and VOC (Coatings presets) read per-gram fields every ingredient has (ing.volume, ing.pigmentVolume, ing.dryVolume, ing.volatileOrganic: pigments / fillers by class or function, solvents by function, binders by ing.solids, a VOC % field for a resin solution), so they count through premixes too; a formula made only of sub-formulas is a 2K kit and the strip adds its **Mix ratio** (100 : 17.4 by weight, and by volume when the parts have densities); Solve on Part B sets the ratio. Each eq value shows its arithmetic on hover. In Generate with a base formula, varying one side of a pair lets the other follow at an index you type; several levels (40, 60, 80) make every run at each.`);
  return sections.join('\n');
}

// Today and the time zone (Jun, 28 Nov): the prompts never said what day it is, so "overdue", "this week" and
// "3 days ago" rested on the model's guess. Every date in the context is a local day (flLocalDay), so say so.
function _aiTodayLine() {
  let tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (_) {}
  const d = new Date();
  const day = (typeof flTodayIso === 'function') ? flTodayIso() : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const wd = d.toLocaleDateString('en-US', { weekday: 'long' });
  return `Today is ${day} (${wd})${tz ? `, time zone ${tz}` : ''}. Every date in the data is a local day${tz ? ' in that zone' : ''}: give dates as they are, and count "overdue", "this week" or "N days ago" from today.
"Latest", "newest", "most recent" or "last" mean the most recent DATE, never the highest UID or the first row: for a batch or sample its prepared date, for a test report its test date, and where that is blank (a Planned batch, a report not run yet) the day it was added. Formulas and ingredients have no made date, so theirs is the day added. The "added / edited" column is the day a record was created, then the day it was last saved when that differs; "today", "this week" or "what changed" about ACTIVITY (made, edited, added) reads that column. Batches, samples, test reports, formulas and ingredients are listed newest first.`;
}
function _aiNavPromptSection(query = _aiCurrentQuery) {
  const q = String(query !== undefined ? query : (_aiCurrentQuery || '')).toLowerCase();
  const has = (...terms) => !q || terms.some(t => q.includes(t));
  const parts = [`
NAVIGATION (everyone): for an explicit SHOW / OPEN / GO TO / DISPLAY / LIST / FILTER request, reply with one short sentence then a fenced \\\`formlab-action\\\` block with ONE JSON object. Tag the opening fence EXACTLY \\\`formlab-action\\\` (never \\\`json\\\` or untagged) — otherwise it shows as raw JSON instead of a clickable card. Use ONLY for explicit navigation requests, NOT when the user is just asking a question (answer those in text).
`];
  if (has('open', 'show', 'go to', 'display', 'pull up', 'tab', 'stock', 'history', 'usage', 'safety', 'overview', 'composition', 'steps', 'params', 'documents', 'versions')) parts.push(`- Open ONE record's detail page: {"action":"open_record","fields":{"type":"<formula|ingredient|batch|sample|test|panel|method|equipment|project|supplier|client|step preset>","query":"<UID or exact name>","tab":"<optional landing tab — formula: overview|composition|steps|params|properties|safety|documents|stock|versions|packages (Team)|history; ingredient: identification|safety|regulatory|documents|inventory|cost|usage; batch: overview|composition|params|steps|stock|documents|history; sample or test: overview|documents|history; project: overview|formulas|batches|samples|tests|files|history>"}} — e.g. "show the stock of FRM-004" → tab:"stock"; "open TiO2's lots" → tab:"inventory"; "who changed BATCH-0012?" → tab:"history".`);
  if (has('list', 'show', 'filter', 'find', 'search', 'all ', 'card', 'group', 'table', 'view', 'which', 'open')) parts.push(`- Open a LIST view, optionally filtered / in a view mode: {"action":"open_list","fields":{"view":"<formulas|ingredients|batches|samples|test reports|panels|methods|equipment|step presets|projects|documents|inventory|materials|finished goods|suppliers|clients>","viewMode":"<table|cards|group, optional>","search":"<smart-search query string, optional>","contains":"<ingredient UID or exact name — FORMULAS ONLY: filters to formulas containing it, optional>","tile":"<optional quick filter. DOCUMENTS: expired|soon|noexp|recent|missing|lotcoa. INVENTORY / MATERIALS / FINISHED GOODS: low|runout|expiring|expired|untracked. SUPPLIERS: withStock|trial|disqualified|unused|unpriced>"}}`);
  if (has('doe', 'stability', 'trend', 'analytics', 'request', 'discussion', 'package', 'matrix', 'workspace')) parts.push(`- Go to a whole-page ANALYSIS view (not a list or a record — just navigate there): {"action":"open_view","fields":{"view":"<doe matrix|stability & trends|test analytics|requests|discussions|packages>"}}. Use this — NOT open_report — when the user says go to / open / show me one of these workspaces. e.g. "go to the DOE matrix" / "open the design matrix" → open_view {view:"doe matrix"}; "open stability trends" / "show shelf-life trends" → open_view {view:"stability & trends"}; "go to test analytics" → open_view {view:"test analytics"}.`);
  if (has('compare', 'side by side', 'diff', 'versus', ' vs ')) parts.push(`- Compare records SIDE-BY-SIDE — a true diff table with per-parameter highlighting, NOT a filtered list. Use for "compare X and Y", "side by side", "difference between". TWO surfaces, chosen by the "view" field:
  · "composition" → the Formula Analysis Compare tab: the RECIPE (ingredient %, general fields, cost, theoretical params like density/Tg). Use when comparing what is IN the formulas. This is the DEFAULT for a bare "compare these formulas". {"action":"compare","fields":{"view":"composition","items":["<FRM-#### or exact name>", …]}}
  · "tests" → the Test Compare workspace: rolls up each item's measured test RESULTS (pH, viscosity, pass/fail…). Use when comparing measured performance/test data. {"action":"compare","fields":{"view":"tests","mode":"<formulas|samples|tests — default formulas>","items":["<FRM-#### / SMP-#### / TST-#### or exact name>", …]}}
  · "methods" → the Test Method compare overlay: a field matrix (analyte, type, unit, acceptance spec, SOP) across methods, differences highlighted. Use to compare TEST METHODS. {"action":"compare","fields":{"view":"methods","items":["<method name/UID>", …]}}
  · "ingredients" → the Ingredient compare overlay: a raw-material field matrix (class, function, grade, cost/kg, density, Tg, class-specific details, GHS hazards, per-jurisdiction regulatory status, custom fields), differences highlighted. Use to compare RAW MATERIALS against each other — e.g. two candidate binders for substitution. NOT for what is inside a formula (that is "composition"). {"action":"compare","fields":{"view":"ingredients","items":["<ING-#### or exact name>", …]}}
  · "panels" → the Test Panel compare overlay: a parameter-COVERAGE matrix — which parameters each panel includes and their specs, differences highlighted. Use to compare TEST PANELS. {"action":"compare","fields":{"view":"panels","items":["<panel name/UID>", …]}}
  e.g. "how do these 3 formulas differ in composition" → compare {view:"composition", items:[…]}; "compare pH & viscosity across FRM-011 and FRM-012" → compare {view:"tests", mode:"formulas", items:["FRM-011","FRM-012"]}; "compare the PSA QC and Cleaner QC panels" → compare {view:"panels", items:["PSA QC","Cleaner QC"]}. "compare the two ingredients I selected" → compare {view:"ingredients", items:[<the UIDs from the Current screen section>]}. When unsure for a formula compare, default to composition. Prefer compare over open_list when the user wants to COMPARE rather than just list.`);
  if (has('find by result', 'range', 'which formula', 'measured', 'panel', 'instrument', 'brookfield')) parts.push(`- Find by Results — open the range-query builder to find formulas/samples by their MEASURED test values. Seed it with a Test Method's parameter, or scope it to a Test Panel: {"action":"find_by_results","fields":{"method":"<method name/UID, optional>","panel":"<panel name/UID, optional>"}}. Or scope it to an INSTRUMENT to see only what that instrument measured: {"action":"find_by_results","fields":{"instrument":"<equipment name>"}}. e.g. "which formulas were run through the PSA QC panel" → find_by_results {panel:"PSA QC"}; "find formulas by their pH" → find_by_results {method:"pH"}; "what has the Brookfield measured" → find_by_results {instrument:"Brookfield Viscometer"}.`);
  if (has('report', 'pdf', 'sop', 'spec sheet', 'document the')) parts.push(`- Generate a printable report (PDF) for a record: {"action":"open_report","fields":{"type":"<formula|batch|project|method|panel|doe design>","query":"<UID or exact name>"}}. e.g. "make an SOP sheet for the pH method" → open_report {type:"method", query:"pH"}; "generate the spec sheet for PSA QC" → open_report {type:"panel", query:"PSA QC"}; "document the D-optimal design" → open_report {type:"doe design", query:"DOE-0001"}. A DOE design report covers the factors, ranges, constraints, model and the full run matrix.`);
  if (has('list', 'filter', 'search', 'find', 'which', 'show', '<', '>', '==', 'cost', 'status')) parts.push(`The smart-search query supports operators: > < >= <= == != AND OR NOT contains, and membership: <field> in [a, b, …]. String matches (== != contains in[]) are case-insensitive and whitespace-trimmed, so "status == approved" and "status == Approved" behave identically — don't fuss over exact casing of values. To show a SPECIFIC SET of records you computed (e.g. a list of ingredients/formulas), use the membership form on uid: search:"uid in [ING-010, ING-013, ING-044]" — list the bare UIDs, comma-separated, in square brackets. Do NOT invent other syntax. CRITICAL: each UID must be the EXACT uid from the SAME data row as the record you named in your prose — copy the uid column verbatim, never infer a uid from a name or its number (e.g. a formula named "Drink #11" is NOT uid FORM-011). A wrong uid opens a different record than the one you described.`)
  if (has('filter', 'search', 'cost', 'price', 'density', 'mw', 'purity', 'tg', 'hlb', 'eew', 'ahew', 'ohv', 'av', 'amine', 'nco', 'cas', 'supplier', 'grade', 'class', 'status', '<', '>', '==')) parts.push(`Numeric comparisons take BARE numbers — strip currency symbols and units the user said: cost < 2 (NOT cost < $2/kg). Field names must be REAL field keys, never symbols or units — ingredients: name, cas, chemicalName, supplier, grade, class, function, state, storage, cost, density, mw, purity, tg (glass-transition °C), hlb (surfactant HLB, 0–20), eew, ahew (g/eq), ohv, av, amineValue (mg KOH/g), ncoPct (NCO %), uid; formulas: name, status, type, version, projectName, cost, ingredientCount, sampleCount, batchCount, uid. Price/cost is ALWAYS the bare field cost (NEVER "$/kg", "price", or "cost/kg").`);
  if (has('document', 'sds', 'pds', 'coa', 'expir', 'file', 'upload', 'lot', 'added_by', 'missing')) parts.push(`Documents (each row is a FILE attached to a record) fields: type (SDS, PDS, COA, OTHER, TEST, NOTE, FILE, LINK), format (pdf|image|other), name, linked (name of the record it is attached to), record (ingredient|formulation|batch|sample|test|notebook|supplier|project|equipment|…), lot, version, source, added_by (who added the file — an email; blank for files added before that was recorded), expires_in (days until expiry; negative = expired; blank when no expiry date), expiry (same as expires_in), expired (true/false), age_days (days since upload), size_kb — e.g. "CoAs expiring within 60 days" → search:"type == COA AND expires_in <= 60"; "expired documents" → search:"expired == true"; "files uploaded this week" → search:"age_days <= 7"; "supplier files" → search:"record == supplier". The documents search matches file details only, never the text inside a PDF. The documents view also has quick-filter tiles, set with the optional "tile" field: expired | soon (expiring in 30 days) | noexp (SDS/CoA without an expiry date) | recent (added last 7 days) | missing (ingredients with no SDS) | lotcoa (lots in stock without a Certificate of Analysis) — e.g. "which lots have no CoA" → open_list {view:"documents", tile:"lotcoa"}; "ingredients missing an SDS" → open_list {view:"documents", tile:"missing"}.`);
  if (has('step preset', 'preset', 'heat', 'cool', 'mix', 'rpm')) parts.push(`Step-preset fields: name, industry, duration, temperature, rpm, equipment, stepCount, hasHeat, hasCool, hasMix, uid — e.g. "step presets that use heat" → open_list {view:"step presets", search:"hasHeat == true"}.`);
  if (has('list', 'filter', 'tio2', 'approved', 'brookfield', 'uid in', 'card view')) parts.push(`Examples: "list formulas containing TiO2 in card view" → open_list {view:"formulas", viewMode:"cards", contains:"<the Titanium Dioxide ingredient's UID/name from the data>"}. "show approved formulas" → open_list {view:"formulas", search:"status == Approved"}. "show these ingredients in the list" → open_list {view:"ingredients", search:"uid in [ING-001, ING-026, ING-040]"}. "which test reports used the Brookfield" → open_list {view:"test reports", search:"instrument contains Brookfield"} — the instrument field matches the RESOLVED instrument (per-measurement override, else the Test Method's equipment, else the report default), so it finds reports whose rows only inherit it. Reference records by UID (preferred) or exact name from the data below; map common abbreviations (e.g. TiO2 → the matching ingredient) yourself.`);
  return parts.join('\n');
}

// Apply an open_list action's fields: set any formulas Contains-ingredient
// filter, navigate to the list view (with the requested view mode), then drop
// the smart-search query into that view's search box. Shared by the assistant
// card (aiOpenList).
function _aiApplyOpenList(f) {
  const v = _aiListView(f.view); if (!v) return false;
  _aiCloseAnalyzeForNav();
  const [route, searchId] = v;
  // Start from a clean filter state, then apply only what this action asks
  // for: saved chips, KPI tiles and "★ Favorites only" used to survive and
  // silently narrow the list — a workflow's open_list step returned fewer
  // rows, or none, depending on what was last clicked there. What was cleared
  // is announced with Restore (js/list-filter-reset.js).
  const _cleared = (typeof flListFiltersReset === 'function') ? flListFiltersReset(route) : null;
  // Formulas "Contains <ingredient>" filter — set BEFORE navigate so the view's
  // render auto-applies it (renderFormulations re-filters when a filter is active).
  if (route === 'formulations' && f.contains && typeof _formFilters !== 'undefined') {
    const ing = _aiResolveRecord('ingredient', f.contains);
    if (ing && ing.rec) { _formFilters.ingredients = new Set([ing.rec.id]); _formFilterRowVisible = true; }
  }
  navigate(route, f.viewMode ? { viewMode: f.viewMode } : undefined);
  // Documents quick-filter tile (a panel or filter above the table).
  const _tile = String(f.tile || '').trim().toLowerCase();
  if (route === 'documents' && typeof _docLibSetKpi === 'function' && ['expired', 'soon', 'noexp', 'recent', 'missing', 'lotcoa'].includes(_tile)) {
    if (typeof _docLibKpi !== 'undefined' && _docLibKpi !== _tile) _docLibSetKpi(_tile);
  }
  // Inventory / Suppliers KPI tile (low stock, expiring, trial sources…): the
  // list engine's own toggle, so the tile lights up exactly as a click would.
  if (_tile && ['inventory', 'materials', 'finished-goods', 'suppliers'].includes(route) && typeof _invCfgFor === 'function' && typeof _invEngToggleKpi === 'function') {
    const cfg = _invCfgFor(route);
    const known = cfg && (_tile === 'untracked' || (cfg.kpiPredicate && cfg.kpiPredicate[_tile]));
    if (known && typeof _invState === 'function' && !_invState(cfg).kpi.has(_tile)) _invEngToggleKpi(route, _tile);
  }
  if (f.search && searchId) {
    requestAnimationFrame(() => {
      const inp = document.getElementById(searchId);
      if (inp) { inp.value = f.search; inp.dispatchEvent(new Event('input', { bubbles: true })); }
    });
  }
  if (_cleared && _cleared.labels && _cleared.labels.length && typeof flListFiltersNotice === 'function') {
    requestAnimationFrame(() => flListFiltersNotice(_cleared));
  }
  return true;
}
function aiOpenList(ti, ai) {
  const turn = _aiConversation[ti]; if (!turn || !turn.actions) return;
  const a = turn.actions[ai]; if (!a) return;
  _aiApplyOpenList(a.fields || {});
}

// Resolve a saved workflow the model named — exact, then prefix, then substring
// (case-insensitive). Workflows live in js/workflows.js (wfList).
function _aiResolveWorkflow(name) {
  if (typeof wfList !== 'function' || !name) return null;
  const list = wfList(); const q = String(name).trim().toLowerCase();
  return list.find(w => (w.name || '').toLowerCase() === q)
      || list.find(w => (w.name || '').toLowerCase().startsWith(q))
      || list.find(w => (w.name || '').toLowerCase().includes(q))
      || null;
}
// Run the saved workflow the card names. Delegates to runWorkflow, which owns
// the param prompt + the Pro gate / confirm for any mutating steps — so a
// chat-invoked workflow enforces exactly the same guardrails as a manual run.
function aiRunWorkflow(ti, ai) {
  const turn = _aiConversation[ti]; if (!turn || !turn.actions) return;
  const a = turn.actions[ai]; if (!a) return;
  const wf = _aiResolveWorkflow((a.fields || {}).name);
  if (!wf) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.message.toast.2169de1c13", { defaultValue: "No saved workflow by that name." }) : ('No saved workflow by that name.'))); return; }
  if (typeof runWorkflow === 'function') runWorkflow(wf.id);
}

// Navigate to a standalone analysis view (DOE Matrix / Stability & Trends /
// Test Analytics). Shared by the assistant card (aiOpenView).
function _aiApplyOpenView(f) {
  const route = _aiAnalysisView(f && f.view); if (!route) return false;
  _aiCloseAnalyzeForNav();
  navigate(route);
  return true;
}
function aiOpenView(ti, ai) {
  const turn = _aiConversation[ti]; if (!turn || !turn.actions) return;
  const a = turn.actions[ai]; if (!a) return;
  _aiApplyOpenView(a.fields || {});
}

// Find by Results — read-only deep-link into the range-query builder. Seeded by
// a Test Method's parameter ("find formulas by their pH"), scoped to a Test
// Panel ("which formulas ran this panel"), or scoped to an instrument ("what
// has the Brookfield measured"). Mirrors aiOpenList.
function _aiApplyFindResults(f) {
  _aiCloseAnalyzeForNav();
  const panelRef = f.panel || f.testpanel;
  if (panelRef && typeof openFindByResultsForPanel === 'function') {
    const p = _aiResolveRecord('panel', panelRef);
    if (!p) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.message.toast.f68f7d53db", { defaultValue: "Can't find panel \"{{p0}}\".", p0: panelRef }) : (`Can't find panel "${panelRef}".`))); return false; }
    openFindByResultsForPanel(p.rec.id); return true;
  }
  const instRef = f.instrument || f.equipment;
  if (instRef && typeof openFindByResultsForInstrument === 'function') {
    openFindByResultsForInstrument(String(instRef)); return true;
  }
  const methodRef = f.method || f.parameter || f.param;
  if (methodRef && typeof openFindByResultsFor === 'function') {
    const m = _aiResolveRecord('method', methodRef);   // resolve to the canonical parameter name
    openFindByResultsFor(m ? (m.rec.name || String(methodRef)) : String(methodRef)); return true;
  }
  if (typeof openFindByResultsFor === 'function') { openFindByResultsFor(''); return true; }
  return false;
}
function aiFindByResults(ti, ai) {
  const turn = _aiConversation[ti]; if (!turn || !turn.actions) return;
  const a = turn.actions[ai]; if (!a) return;
  _aiApplyFindResults(a.fields || {});
}

// Generate report — opens the (read-only) report modal for a record. Report
// types map to the registered specs: formula/batch/project + method/panel.
const _AI_REPORT_TYPES = {
  formula: 'formulation', formulation: 'formulation', batch: 'batch', project: 'project',
  method: 'testmethod', testmethod: 'testmethod', parameter: 'testmethod',
  panel: 'testpanel', testpanel: 'testpanel', template: 'testpanel',
  doedesign: 'doedesign', doe: 'doedesign', design: 'doedesign', doerun: 'doedesign',
};
function _aiReportType(t) { return _AI_REPORT_TYPES[String(t || '').trim().toLowerCase().replace(/[\s_-]/g, '')] || null; }
// The nav-type (db key) for a report spec — so _aiResolveRecord finds the record.
function _aiReportNavType(spec) { return spec === 'testmethod' ? 'method' : spec === 'testpanel' ? 'panel' : spec; }
function _aiApplyReport(f) {
  const spec = _aiReportType(f.type);
  if (!spec || typeof openReportModal !== 'function') return false;
  // DOE designs are reportable but have no detail route, so they are resolved
  // here rather than through _AI_NAV_TYPES (which exists to drive navigation).
  if (spec === 'doedesign') {
    const d = _aiFindByRef(db.doeDesigns || [], f.query || f.name || f.uid);
    if (!d) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.message.toast.9c02853d43", { defaultValue: "DOE design not found for the report." }) : ('DOE design not found for the report.'))); return false; }
    openReportModal('doedesign', d.id); return true;
  }
  const rec = _aiResolveRecord(_aiReportNavType(spec), f.query || f.name || f.uid);
  if (!rec) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.message.toast.da549a420e", { defaultValue: "Record not found for the report." }) : ('Record not found for the report.'))); return false; }
  openReportModal(spec, rec.rec.id); return true;
}
function aiOpenReport(ti, ai) {
  const turn = _aiConversation[ti]; if (!turn || !turn.actions) return;
  const a = turn.actions[ai]; if (!a) return;
  _aiApplyReport(a.fields || {});
}

// Open the Test Method / Test Panel compare overlay seeded with named records
// (the AI analog of multi-selecting rows and clicking Compare).
function _aiOpenLibraryCompare(f, kind) {
  const arr = kind === 'method' ? (db.parameters || [])
            : kind === 'ingredient' ? (db.ingredients || [])
            : (db.templates || []);
  const items = Array.isArray(f.items) ? f.items : (Array.isArray(f.formulas) ? f.formulas : []);
  const ids = items.map(it => { const r = _aiFindByRef(arr, it); return r ? r.id : null; }).filter(Boolean);
  if (ids.length < 2) {
    const noun = kind === 'ingredient' ? 'ingredients' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.var.36fc03a438", { defaultValue: "test {{p0}}s", p0: kind }) : (`test ${kind}s`));
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.message.toast.f217701256", { defaultValue: "Need at least 2 known {{p0}} to compare.", p0: noun }) : (`Need at least 2 known ${noun} to compare.`)));
    return false;
  }
  if (kind === 'ingredient' && typeof ingBulkCompare === 'function') { ingBulkCompare(ids); return true; }
  if (kind === 'method' && typeof paramBulkCompare === 'function') { paramBulkCompare(ids); return true; }
  if (kind === 'panel' && typeof tmplBulkCompare === 'function') { tmplBulkCompare(ids); return true; }
  return false;
}

// Apply a `compare` action. Two surfaces, chosen by _aiCompareTarget:
//   • 'composition' → the Formula Analysis Compare tab (recipe: ingredient %,
//     general fields, theoretical params). Default for comparing formulas.
//   • 'tests'       → the Test Compare workspace (rolls up test RESULTS).
// Both are true side-by-side diff tables, not filtered lists.
// The Analyze overlay (DOE Matrix / Design Space) is a layer over #content
// (fitted, z-index 25, 29 Oct) or the whole window (full screen, z-index 200). Any AI action that jumps to a MAIN-APP view/record renders into
// #content — the BASE layer, BEHIND that overlay — so it would open invisibly and
// the action looks dead. Before any such navigation, drop the overlay if it's
// open. (Modals live at z-index 300 and the report overlay at 100000, well above
// the overlay, so those are already on top and are deliberately NOT touched.) The
// AI drawer is a separate docked panel, not a child of the overlay, so it stays.
function _aiCloseAnalyzeForNav(reopenOnBack) {
  if (typeof asmCloseAnalyze !== 'function' || !document.getElementById('asm-analyze-overlay')) return;
  // Compare-from-overlay: prime the same handoff the Design Space dot-click uses
  // (_reopenOnReturn) so the eventual Back-pop to the DOE Matrix RE-OPENS the
  // overlay rather than closing it for good. Without this, asmCloseAnalyze would
  // navigate to _dsReturnView and the overlay context would be lost.
  if (reopenOnBack && typeof _asmAnalyze !== 'undefined' && _asmAnalyze) _asmAnalyze._reopenOnReturn = true;
  asmCloseAnalyze();
}
// Wrapper for the inline record links the assistant renders in-thread (ref chips,
// "Open <record>", the "✓ Applied → <uid>" link) so they don't open behind the overlay.
// Detail tabs an open_record action may land on (anything else is ignored).
const _AI_RECORD_TABS = {
  'formulation-detail': ['overview', 'composition', 'steps', 'params', 'properties', 'safety', 'documents', 'stock', 'versions', 'packages', 'history'],
  'ingredient-detail': ['identification', 'safety', 'regulatory', 'documents', 'inventory', 'cost', 'usage'],
  'batch-detail': ['overview', 'composition', 'params', 'steps', 'stock', 'documents', 'history'],
  'sample-detail': ['overview', 'documents', 'history'],
  'test-detail': ['overview', 'documents', 'history'],
  'project-detail': ['overview', 'formulas', 'batches', 'samples', 'tests', 'files', 'history'],   // PT1; History tab: Team, 34t
};
function _aiRecordTab(route, tab) {
  const t = String(tab || '').trim().toLowerCase();
  return (t && (_AI_RECORD_TABS[route] || []).includes(t)) ? t : '';
}
function aiNav(route, id, tab) {
  _aiCloseAnalyzeForNav();
  const t = _aiRecordTab(route, tab);
  if (typeof navigate === 'function') navigate(route, t ? { id, tab: t } : id);
}

function _aiApplyCompare(f) {
  const mode = _aiCompareMode(f.mode);
  const target = _aiCompareTarget(f, mode);
  // Composition compare lands on the Formula Analysis panel — a sub-mode of the
  // Formulas view that goBack intercepts. If it was launched from the Analyze
  // overlay, close in "reopen-on-back" mode so Back returns to the DOE Matrix.
  // Other compare targets are genuine drill-downs whose Back-to-their-list is fine.
  const fromOverlay = !!document.getElementById('asm-analyze-overlay');
  _aiCloseAnalyzeForNav(target === 'composition' && fromOverlay);
  if (target === 'composition') return _aiOpenCompositionCompare(f, target === 'composition' && fromOverlay);
  if (target === 'ingredients') return _aiOpenLibraryCompare(f, 'ingredient');
  if (target === 'methods') return _aiOpenLibraryCompare(f, 'method');
  if (target === 'panels') return _aiOpenLibraryCompare(f, 'panel');
  if (typeof openTestCompareWith !== 'function') return false;
  const arr = mode === 'formulations' ? (db.formulations || []) : mode === 'samples' ? (db.samples || []) : (db.testResults || []);
  const items = Array.isArray(f.items) ? f.items : (Array.isArray(f.formulas) ? f.formulas : []);
  const ids = items.map(it => { const r = _aiFindByRef(arr, it); return r ? r.id : null; }).filter(Boolean);
  if (ids.length < 2) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.message.toast.d57be15961", { defaultValue: "Need at least 2 known items to compare." }) : ('Need at least 2 known items to compare.'))); return false; }
  return openTestCompareWith(mode, ids);
}

// Which comparison surface a compare action targets. Composition = the recipe
// (what's IN the formulas); tests = measured results. Composition only makes
// sense for formulas, so samples/tests modes always route to Test Compare.
// Default: composition for a bare formula compare, test-results otherwise.
function _aiCompareTarget(f, mode) {
  const v = String(f.view || f.target || '').toLowerCase();
  if (/method/.test(v)) return 'methods';   // Test Method field-matrix compare
  if (/panel/.test(v)) return 'panels';     // Test Panel coverage-matrix compare
  // Must precede the composition test below, which matches the word
  // "ingredient" on purpose (a recipe's CONTENTS). This one is the raw-material
  // library compare, so only an exact-ish "ingredients" / "raw materials" wins.
  if (/^\s*(raw[\s-]?materials?|ingredients?)\s*$/.test(v)) return 'ingredients';
  if (/comp|recipe|ingredient/.test(v)) return 'composition';
  if (/test|result|perform|spec|\bqc\b/.test(v)) return 'tests';
  return mode === 'formulations' ? 'composition' : 'tests';
}

// Open the Formula Analysis Compare tab seeded with the named formulas. Lives
// inside the Formulations view, so navigate there first, then seed _fCompareIds
// and open the panel on the Compare tab (rAF lets the view paint the panel DOM).
function _aiOpenCompositionCompare(f, fromOverlay) {
  const items = Array.isArray(f.items) ? f.items : (Array.isArray(f.formulas) ? f.formulas : []);
  const ids = items.map(it => { const r = _aiFindByRef(db.formulations || [], it); return r ? r.id : null; }).filter(Boolean);
  if (ids.length < 2) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.message.toast.63ad0b8ed0", { defaultValue: "Need at least 2 known formulas to compare." }) : ('Need at least 2 known formulas to compare.'))); return false; }
  navigate('formulations');
  requestAnimationFrame(() => {
    if (typeof _fCompareIds !== 'undefined') _fCompareIds = ids.slice();
    if (typeof _persistLastCompareIds === 'function') _persistLastCompareIds();
    if (typeof _fAnalysisTab !== 'undefined') _fAnalysisTab = 'compare';
    if (typeof _setAnalysisOpen === 'function') _setAnalysisOpen(true);
    // Tag AFTER opening the panel (_setAnalysisOpen clears this flag) so goBack
    // knows this compare should return to the DOE Matrix overlay, not the list.
    window._fAnalysisFromOverlay = !!fromOverlay;
  });
  return true;
}
function aiCompare(ti, ai) {
  const turn = _aiConversation[ti]; if (!turn || !turn.actions) return;
  const a = turn.actions[ai]; if (!a) return;
  _aiApplyCompare(a.fields || {});
}

// Every action name the assistant can emit. Used to salvage action blocks the
// model mis-tagged (```json instead of ```formlab-action) without swallowing
// ordinary JSON a user asked to see.
const _AI_KNOWN_ACTIONS = new Set([
  'open_list', 'open_record', 'open_view', 'open_package', 'compare', 'find_by_results', 'open_report', 'run_workflow',
  'find_optimum', 'suggest_experiments', 'fit_model', 'run_correlation', 'recommend_design',
  'estimate_missing_costs', 'create_project', 'create_ingredient', 'create_formula',
  'create_batch', 'create_sample', 'create_test_report', 'create_step_preset',
  'add_formula_steps', 'blend_batches', 'register_blend_as_formula',
  'update_ingredient', 'update_batch', 'update_test_report', 'update_formula',
  'update_project', 'update_sample', 'move_to_location',
  'need_context',
]);

// ---- Focused-context escalation (Phase 2, docs/AI_RETRIEVAL_CONTEXT_PLAN.md) ----
// Prompt section (focused mode only): the model asks for what it cannot see
// instead of guessing; the app re-runs the question with that scope added.
function _aiContextPromptSection(focused) {
  if (!focused) return '';
  return `
CONTEXT REQUESTS: this prompt lists only part of the workspace in full (see CONTEXT SCOPE). If answering needs a record or a whole collection that is NOT listed in full — including one that appears only in the Name index — do NOT guess and do NOT answer from the index alone: reply with ONLY a fenced \`formlab-action\` block asking for it, and the app will re-ask you with that data loaded. One JSON object per block; several blocks are fine.
- One record: {"action":"need_context","fields":{"type":"<formula|ingredient|batch|sample|test report|method|panel|equipment|project|lot|supplier|step preset|DOE design>","query":"<UID or name>"}}
- A whole collection (for counting / ranking / filtering / "which…" questions): {"action":"need_context","fields":{"type":"<formulas|ingredients|batches|samples|test reports|methods|panels|equipment|projects|lots|suppliers|step presets|DOE designs|notebook>","scope":"all"}}
Only ask for what the question actually needs. Never emit need_context for something already listed in full.`;
}

// Map a need_context "type" to a db collection. Accepts the singular/plural
// words the prompt offers plus the open_list / open_record spellings.
const _AI_CTX_TYPE_TO_COLL = {
  formula: 'formulations', formulas: 'formulations', formulation: 'formulations', formulations: 'formulations', recipe: 'formulations', product: 'formulations', products: 'formulations',
  ingredient: 'ingredients', ingredients: 'ingredients', material: 'ingredients', materials: 'ingredients',
  batch: 'batches', batches: 'batches',
  sample: 'samples', samples: 'samples',
  test: 'testResults', tests: 'testResults', report: 'testResults', reports: 'testResults', testreport: 'testResults', testreports: 'testResults', result: 'testResults', results: 'testResults',
  method: 'parameters', methods: 'parameters', testmethod: 'parameters', testmethods: 'parameters', parameter: 'parameters', parameters: 'parameters',
  panel: 'templates', panels: 'templates', testpanel: 'templates', testpanels: 'templates', template: 'templates',
  equipment: 'equipment', instrument: 'equipment', instruments: 'equipment',
  project: 'projects', projects: 'projects',
  lot: 'lots', lots: 'lots', inventory: 'lots', stock: 'lots',
  supplier: 'suppliers', suppliers: 'suppliers',
  steppreset: 'procedureTemplates', steppresets: 'procedureTemplates', preset: 'procedureTemplates', presets: 'procedureTemplates', procedure: 'procedureTemplates', procedures: 'procedureTemplates',
  doe: 'doeDesigns', doedesign: 'doeDesigns', doedesigns: 'doeDesigns', design: 'doeDesigns', designs: 'doeDesigns',
  notebook: 'notebookEntries', notes: 'notebookEntries', eln: 'notebookEntries',
};
// Turn the need_context actions in an answer into a widened pick spec on top of
// `prev` (the retrieval result of the turn). Returns { pick, stats, added } or
// null when nothing could be resolved (→ caller falls back to Full workspace).
function _aiEscalationScope(actions, prev) {
  const reqs = (actions || []).filter(a => a && a.action === 'need_context');
  if (!reqs.length) return null;
  const pick = {};
  const src = (prev && prev.pick) || {};
  Object.keys(src).forEach(k => { pick[k] = src[k] === 'all' ? 'all' : new Set(src[k]); });
  const added = { all: [], records: [] };
  reqs.forEach(a => {
    const f = a.fields || {};
    const t = String(f.type || '').trim().toLowerCase().replace(/[\s_-]/g, '');
    const coll = _AI_CTX_TYPE_TO_COLL[t];
    if (!coll) return;
    const q = f.query || f.name || f.uid;
    if (!q || String(f.scope || '').toLowerCase() === 'all') {
      if (pick[coll] !== 'all') { pick[coll] = 'all'; added.all.push(coll); }
      return;
    }
    const rec = (typeof _aiFindByRef === 'function') ? _aiFindByRef((db && db[coll]) || [], q) : null;
    if (!rec) { if (pick[coll] !== 'all') { pick[coll] = 'all'; added.all.push(coll); } return; }   // unknown name → the whole collection, never a guess
    if (pick[coll] === 'all') return;
    if (!pick[coll]) pick[coll] = new Set();
    pick[coll].add(rec.id);
    added.records.push(rec);
  });
  if (!added.all.length && !added.records.length) return null;
  // Expand the newly named records through the graph like a first-pass hit.
  if (added.records.length && typeof aiRetrieveContext === 'function') {
    const seed = added.records.map(r => r.uid || r.name).join(' ');
    const r2 = aiRetrieveContext(typeof flAiDb === 'function' ? flAiDb() : db, seed, [], {});
    Object.keys(r2.pick || {}).forEach(k => {
      if (pick[k] === 'all') return;
      if (r2.pick[k] === 'all') return;
      if (!pick[k]) pick[k] = new Set();
      r2.pick[k].forEach(id => pick[k].add(id));
    });
  }
  let picked = 0; const allTypes = [];
  Object.keys(pick).forEach(k => { if (pick[k] === 'all') allTypes.push(k); else picked += pick[k].size; });
  return { pick, stats: { picked, allTypes, direct: (prev && prev.stats && prev.stats.direct) || 0 }, added };
}

// Pull every ```formlab-action block out of an answer. Returns the visible text
// (blocks stripped) and the parsed action list. Unparseable blocks are left in
// the text so the user at least sees something rather than a silent drop.
function _aiParseActions(answer) {
  const actions = [];
  const re = /```formlab-action\s*([\s\S]*?)```/g;
  let m, sawBlock = false, badBlock = false;
  while ((m = re.exec(answer)) !== null) {
    sawBlock = true;
    try {
      const obj = JSON.parse(m[1].trim());
      (Array.isArray(obj) ? obj : [obj]).forEach(o => {
        if (o && o.action) actions.push({ action: String(o.action), fields: o.fields || o.data || {}, status: 'pending' });
      });
    } catch (_) { badBlock = true; }   // closed but invalid JSON
  }
  let text = answer.replace(re, '').replace(/\n{3,}/g, '\n\n').trim();

  // Fence-tag-drift salvage: the model sometimes tags the action block ```json
  // (or leaves it untagged) instead of ```formlab-action, so the strict pass
  // above misses it and the raw JSON leaks into the chat (what the user sees as
  // a naked {"action":"open_list",…} block). Recover any fenced block whose
  // content is a known {action, …} object and turn it into a real action card.
  // Gated on _AI_KNOWN_ACTIONS so a code block a user legitimately asked to see
  // is never swallowed.
  const re2 = /```[a-zA-Z0-9_+-]*[ \t]*\r?\n?([\s\S]*?)```/g;
  const salvaged = [];
  let m2;
  while ((m2 = re2.exec(text)) !== null) {
    let obj;
    try { obj = JSON.parse((m2[1] || '').trim()); } catch (_) { continue; }
    const arr = Array.isArray(obj) ? obj : [obj];
    if (!arr.some(o => o && o.action && _AI_KNOWN_ACTIONS.has(String(o.action)))) continue;
    arr.forEach(o => { if (o && o.action && _AI_KNOWN_ACTIONS.has(String(o.action))) actions.push({ action: String(o.action), fields: o.fields || o.data || {}, status: 'pending' }); });
    salvaged.push(m2[0]);
  }
  if (salvaged.length) {
    salvaged.forEach(b => { text = text.replace(b, ''); });
    text = text.replace(/\n{3,}/g, '\n\n').trim();
  }
  // A leftover opening fence with no closing ``` means the answer was cut off
  // mid-block (output-token limit). Strip the partial JSON so the user never sees
  // raw/broken JSON, and flag it.
  let truncated = false;
  const orphan = text.indexOf('```formlab-action');
  if (orphan !== -1) { text = text.slice(0, orphan).trim(); truncated = true; }

  if (truncated || badBlock) {
    text += (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.var.69bcb3fe82", { defaultValue: "{{p0}}⚠ A proposed change didn’t come through cleanly — it may have been cut off. Ask me to try again, or describe a smaller change (e.g. fewer ingredients at a time).", p0: text ? '\n\n' : '' }) : ((text ? '\n\n' : '') + '⚠ A proposed change didn’t come through cleanly — it may have been cut off. Ask me to try again, or describe a smaller change (e.g. fewer ingredients at a time).'));
  } else if (!text && actions.some(a => a.action !== 'need_context')) {
    // A context request is never shown as a card, so it is not a "proposed change": an answer
    // that is only that keeps empty text, and the caller says plainly that nothing was found.
    const shown = actions.filter(a => a.action !== 'need_context').length;
    text = shown > 1
    ? flMsg('ui.gem.proposed_changes_below', null, "Proposed changes below — review and apply:")
    : flMsg('ui.gem.proposed_change_below', null, "Proposed change below — review and apply:");
  }
  return { text, actions };
}

// ---- ref resolution (model references records by uid or name) ----
function _aiResolveIngredient(ref) {
  return _aiFindByRef(db.ingredients || [], ref);
}
function _aiResolveProject(ref) {
  return _aiFindByRef(db.projects || [], ref);
}
// Resolve a blend-component ref to a batch OR a sample. Tries batches
// first (the common case), then samples, so a single blend can mix both
// entity types. Returns { kind:'batch'|'sample', rec } or null.
function _aiResolveBlendParent(ref) {
  const b = _aiFindByRef(db.batches || [], ref);
  if (b) return { kind: 'batch', rec: b };
  const s = _aiFindByRef(db.samples || [], ref);
  if (s) return { kind: 'sample', rec: s };
  return null;
}

// Whitelist the ingredient fields the model is allowed to set (never id/uid/
// createdAt/stock). Coerces density to a number and validates the cost shape.
const _AI_ING_FIELDS = ['name', 'cas', 'supplier', 'grade', 'function', 'chemicalName', 'notes', 'density', 'densityUnit', 'purity', 'state', 'storage'];
function _aiPickIngredientFields(f) {
  const out = {};
  _AI_ING_FIELDS.forEach(k => { if (f[k] != null && f[k] !== '') out[k] = (k === 'density' || k === 'purity') ? Number(f[k]) : f[k]; });
  if (f.cost && f.cost.value != null && f.cost.value !== '' && isFinite(Number(f.cost.value))) {
    out.cost = { value: Number(f.cost.value), currency: f.cost.currency || 'USD', unit: f.cost.unit || 'kg' };
  } else if (f.estimateCost && typeof lookupIngredientCost === 'function') {
    // The user asked to estimate the cost (no number given) — use the SAME local
    // estimate table as the form's cost "Lookup" button (rough USD/kg; marked as
    // an estimate so the card/record flags it. NOT a live price feed).
    const est = lookupIngredientCost(f.name || f.chemicalName || f.cas || '');
    if (est && est.value != null) out.cost = { value: Number(est.value), currency: 'USD', unit: est.unit || 'kg', source: 'estimate' };
  }
  return out;
}

// Bulk "estimate missing costs": every ingredient with no cost that ALSO matches
// the internal estimate table → a {id,uid,name,value,unit} ready to apply.
// `missingCount` counts all cost-less ingredients (the ones with no table match
// stay blank — never invent a price). Drives the estimate_missing_costs action.
function _aiMissingCostEstimates() {
  const matched = [];
  let missingCount = 0;
  (typeof db !== 'undefined' && Array.isArray(db.ingredients) ? db.ingredients : []).forEach(ing => {
    if (ing.cost && ing.cost.value != null && ing.cost.value !== '') return;   // already priced
    missingCount++;
    const est = (typeof lookupIngredientCost === 'function') ? lookupIngredientCost(ing.chemicalName || ing.name || ing.cas || '') : null;
    if (est && est.value != null) matched.push({ id: ing.id, uid: ing.uid, name: ing.name || ing.uid, value: Number(est.value), unit: est.unit || 'kg' });
  });
  return { matched, missingCount };
}

// A human-readable preview of an action for the confirm card. `blocked` (when set)
// is the reason Apply is disabled — missing required field, unknown ref, etc.
// Pick the fields of a procedure step from a loose AI-supplied object, matching
// the formula step shape ({description, duration, temperature, rpm, equipment,
// notes}). Numbers are coerced; linking fields (equipmentId/ingredientIds/…) are
// left for the user to wire up in the UI.
function _aiPickStepFields(s) {
  s = s || {};
  const out = {};
  if (s.description) out.description = String(s.description).trim();
  if (s.equipment) out.equipment = String(s.equipment).trim();
  if (s.notes) out.notes = String(s.notes).trim();
  [['duration', 'duration'], ['temperature', 'temperature'], ['rpm', 'rpm']].forEach(([src, dst]) => {
    if (s[src] != null && s[src] !== '') { const n = Number(s[src]); if (isFinite(n)) out[dst] = n; }
  });
  return out;
}
// A test-report measurement from a loose AI object → the record shape
// ({parameter, valueType, value, unit, method, notes}). Infers Numerical vs Text
// from the value, and links to a library test method (parameterId) when the name
// matches one (rename-proof), so the report ties into specs/analytics.
// A measurement the assistant records takes its TYPE from the Test Methods
// library (13p): a ranked scale gets its scale, a text result its Categorical
// flag. It used to save "2H" or "clear" as a plain number (valueType 'Text',
// which nothing reads), so a "6B" under an HB floor showed pass and a failing
// text result showed untested. A curve may be given as points, a distribution
// as bins, stored the way the app stores them.
function _aiPickMeasurement(m) {
  m = m || {};
  const param = m.parameter != null ? String(m.parameter).trim() : '';
  if (!param) return { parameter: '' };
  const valStr = m.value == null ? '' : String(m.value).trim();
  const isNum = valStr !== '' && isFinite(Number(valStr));
  const out = { parameter: param, value: valStr, valueType: isNum ? 'Numerical' : 'Categorical' };
  if (m.unit) out.unit = String(m.unit);
  if (m.method) out.method = String(m.method);
  if (m.notes) out.notes = String(m.notes);
  const lib = (typeof db !== 'undefined' && Array.isArray(db.parameters))
    ? db.parameters.find(p => (p.name || '').trim().toLowerCase() === param.toLowerCase()) : null;
  if (lib) out.parameterId = lib.id;
  const libType = lib && ['scalar', 'ordinal', 'categorical', 'time_series', 'distribution'].includes(lib.type) ? lib.type : '';
  const pts = Array.isArray(m.points) ? m.points.map(p => ({ t: Number(p && (p.t ?? p.x)), value: Number(p && (p.value ?? p.y)) })).filter(p => isFinite(p.t) && isFinite(p.value)) : [];
  const bins = Array.isArray(m.bins) ? m.bins.map(b => ({ label: String((b && b.label) || '').trim(), value: Number(b && b.value) })).filter(b => b.label && isFinite(b.value)) : [];
  if (pts.length) { out.type = 'time_series'; out.points = pts; out.value = `${pts.length} points`; out.valueType = 'Numerical'; return out; }
  if (bins.length) { out.type = 'distribution'; out.bins = bins; out.value = `${bins.length} bins`; out.valueType = 'Numerical'; return out; }
  if (libType === 'ordinal') {
    if (typeof _trSyncCustomScales === 'function') _trSyncCustomScales();   // a method's own custom scale (13u)
    const _lk = lib.scaleKey || (Array.isArray(lib.customScale) && lib.customScale.length >= 2 ? 'custom:' + lib.id : ''); const key = _lk && typeof TEST_ORDINAL_SCALES !== 'undefined' && TEST_ORDINAL_SCALES[_lk] ? _lk : '';
    const scale = key ? TEST_ORDINAL_SCALES[key].values : (Array.isArray(lib.scale) ? lib.scale : null);
    out.type = 'ordinal'; out.valueType = 'Numerical';
    if (scale) { out.scale = scale.slice(); if (key) out.scaleKey = key;
      // Match the grade the way the scale writes it ("hb" → "HB").
      const hit = scale.find(g => String(g).toUpperCase() === valStr.toUpperCase()); if (hit != null) out.value = String(hit); }
  } else if (libType === 'categorical' || (!libType && !isNum && valStr !== '')) {
    out.type = 'categorical'; out.valueType = 'Categorical';
  } else if (libType === 'scalar' || isNum) {
    out.type = 'scalar'; out.valueType = 'Numerical';
  }
  return out;
}
function _aiMeasurementSummary(m) {
  return [m.parameter, [m.value, m.unit].filter(s => s !== '' && s != null).join(' ')].filter(Boolean).join(': ');
}

function _aiMeasurementRow(k, m) {
  return { k, v: _aiMeasurementSummary(m), name: String(m.parameter), amt: _aiAmt(m.value, m.unit) };
}

// Scalar update actions — resolve a record by type, pick whitelisted fields, call
// the update fn. Shared by the preview + executor below. `spec` is [[key,'num'?]…].
// `proj:true` also resolves a project name→projectId (formulas only).
const _AI_UPDATE_SPECS = {
  update_formula: { type: 'formula', fnName: 'updateFormulation', label: 'formula', route: 'formulation-detail', proj: true,
    spec: [['status'], ['name']] },
  update_batch:   { type: 'batch', fnName: 'updateBatch', label: 'batch', route: 'batch-detail',
    spec: [['status'], ['targetQuantity', 'num'], ['unit'], ['preparedBy'], ['description'], ['notes'], ['actualYield', 'num'], ['measuredDensity', 'num'], ['densityTemp'], ['measuredVolume', 'num'], ['measuredVolumeUnit']] },
  update_sample:  { type: 'sample', fnName: 'updateSample', label: 'sample', route: 'sample-detail',
    spec: [['status'], ['quantity', 'num'], ['unit'], ['preparedBy'], ['storageLocation'], ['notes'], ['name']] },
  update_project: { type: 'project', fnName: 'updateProject', label: 'project', route: 'project-detail',
    spec: [['status'], ['name'], ['description']] },
};
function _aiPickUpdate(f, spec) {
  const out = {};
  spec.forEach(([key, type]) => {
    const v = f[key];
    if (v == null || v === '') return;
    if (type === 'num') { const n = Number(v); if (isFinite(n)) out[key] = n; }
    else out[key] = String(v);
  });
  return out;
}

// ---- Inventory-aware batch status -------------------------------------------
// Status drives stock: a batch consumes its ingredients when it becomes active
// (In Progress / Completed) and reverses those movements when Cancelled/Failed.
// Idempotent via the active-consumption check, so it can't double-deduct or
// double-reverse however the batch was created (manual or AI) or re-toggled.
// Reuses the same computeBatchConsumption / recordStockMovement /
// reverseBatchStockMovements the manual batch flow uses.
const _AI_BATCH_CONSUMING = ['In Progress', 'Completed'];
// What the stock side of a batch says (21 Nov): who it shipped to, whether it is on hold, which raw lots it drew, and,
// for a Planned batch, what it is short of today. Only the lines that apply are written.
// Which certificate a shipment went with (27s): the saved one by number, else the date the shipment noted.
function _aiShipCoa(b, e) {
  if (!e || !('coaAt' in e || e.coaId)) return '';
  const c = e.coaId && Array.isArray(b.coas) ? b.coas.find(x => x && x.id === e.coaId) : null;
  const rep = Array.isArray(e.coaReplaced) && e.coaReplaced.length ? `, replacing ${e.coaReplaced.map(p => 'CoA ' + ((b.coas.find(x => x && x.id === p.id) || {}).n || '?')).join(', ')} (void)` : '';
  return c ? ` [with CoA ${c.n} issued ${c.issuedOn || ''}${c.voidedAt ? ', since voided' : ''}${rep}]` : e.coaAt ? ` [with a CoA issued ${flLocalDay(e.coaAt)}]` : ' [no CoA]';
}
function _aiBatchStockLines(b) {
  const out = [], q3 = v => +(+v).toFixed(3);
  try {
    if (b.description) out.push(`description: ${String(b.description).slice(0, 100)}`);
    if (b.location) out.push(`stored at: ${b.location}`);
    const ships = (Array.isArray(b.stockLedger) ? b.stockLedger : []).filter(e => e && e.kind === 'shipment');
    if (ships.length) out.push(`shipments (who received this batch): ` + ships.slice(0, 12).map(e => `${flLocalDay(e.ts) || ''} ${+Math.abs(parseFloat(e.delta) || 0).toFixed(3)} ${e.unit || b.unit || ''}${e.customer ? ' to ' + e.customer : ''}${e.note ? ' "' + String(e.note).slice(0, 90) + '"' : ''}${_aiShipCoa(b, e)}`).join('; ') + (ships.length > 12 ? `; +${ships.length - 12} more` : ''));
    // 29i: sample pieces put back into stock, and why.
    const rets = (Array.isArray(b.stockLedger) ? b.stockLedger : []).filter(e => e && e.kind === 'return');
    if (rets.length) out.push('returned to stock from samples: ' + rets.slice(0, 8).map(e => { const sm = (db.samples || []).find(x => x && x.id === e.sampleId); return `${e.ts || ''} +${+(parseFloat(e.delta) || 0).toFixed(3)} ${e.unit || b.unit || ''}${sm ? ' from ' + sm.uid : ''}${e.note ? ' "' + String(e.note).slice(0, 80) + '"' : ''}`; }).join('; '));
    // Saved certificates (27s): each as issued, the verdict and the results it printed.
    const coas = (Array.isArray(b.coas) ? b.coas : []).filter(c => c && c.id);
    if (coas.length) out.push('certificates of analysis issued (saved as issued; a reprint shows the same): ' + coas.slice(-6).map(c => `CoA ${c.n} ${c.issuedOn || ''}${c.issuedBy ? ' by ' + c.issuedBy : ''}${c.voidedAt ? ` (VOID ${flLocalDay(c.voidedAt)}${c.voidedBy ? ' by ' + c.voidedBy : ''}: "${String(c.voidReason || '').slice(0, 120)}")` : ''}${c.customer ? ' for ' + c.customer : ''}${c.po ? ' (' + c.po + ')' : ''}: ${c.conforms === false ? 'does not conform' : c.untested ? 'not tested: ' + (c.notTested || []).join(', ') : c.conforms === true ? 'conforms' : 'reported'}${c.override ? ', override "' + String(c.override).slice(0, 80) + '"' : ''}${c.upTo ? ', results up to ' + c.upTo : ''} [${(c.rows || []).slice(0, 8).map(r => `${r.name} ${r.value}${r.unit ? ' ' + r.unit : ''}${r.spec ? ' (spec ' + r.spec + ')' : ''}`).join('; ')}]`).join(' | '));
    // Finished stock: whenever anything has drawn on it (shipped, sampled, a sub-batch, a blend, an adjustment) or it is
    // held (28 Nov: "how much finished stock is on hold?" had no number). 35z: the parts, and an over-draw.
    const _kids = (db.batches || []).filter(x => x && !x._trashed && !x.deletedAt && x.parentBatchId === b.id);
    if (typeof _batchStockSummary === 'function') {
      const s = _batchStockSummary(b), u = (s && s.unit) || b.unit || '', q = v => +(+v).toFixed(3);
      const drew = s && (s.samplesDrawn || s.childDrawn || s.blendDrawn || s.hiddenDrawn || s.shipped || s.adjusted || s.returned);
      if (s && s.remaining != null && s.holds && (drew || (b.fgHold && b.fgHold.at && !b.fgHold.releasedAt))) {
        const parts = [`${q(s.produced)} ${u} ${s.isActual ? 'produced (actual yield)' : 'produced (target)'}`,
          s.samplesDrawn ? `− ${q(s.samplesDrawn)} samples` : '', s.childDrawn ? `− ${q(s.childDrawn)} sub-batches` : '',
          s.blendDrawn ? `− ${q(s.blendDrawn)} blends` : '', s.hiddenDrawn ? `− ${q(s.hiddenDrawn)} restricted work` : '',
          s.shipped ? `− ${q(s.shipped)} shipped` : '', s.adjusted ? `${s.adjusted > 0 ? '+' : '−'} ${q(Math.abs(s.adjusted))} adjusted` : '',
          s.returned ? `+ ${q(s.returned)} returned from samples` : ''].filter(Boolean).join(' ');
        out.push(`finished stock remaining: ${q(s.remaining)} ${u} (${parts})${s.overdrawn ? `; OVER-DRAWN by ${q(s.overdrawn)} ${u}: the records take more than was made` : ''}`);
      }
    }
    // 35z: what each sub-batch (rework, split) drew: its yield once Completed, capped at its target.
    if (_kids.length && typeof flSubBatchDraw === 'function') out.push('sub-batches derived from it (each draws its actual yield once Completed, capped at its target; else its target): ' + _kids.slice(0, 8).map(x => { const d = flSubBatchDraw(x); return `${x.uid} ${d && d.amount != null ? q3(d.amount) + ' ' + (x.unit || '') : '?'}${d && d.isActual ? '' : ' (target)'}`; }).join('; '));
    // 35z: a derived batch (rework, split) is made from its parent: its cost is the parent's cost per kg.
    if (b.parentBatchId) {
      const par = (db.batches || []).find(x => x && x.id === b.parentBatchId);
      const c = (typeof computeBatchCost === 'function') ? computeBatchCost(b, (typeof getDisplayCurrency === 'function' && getDisplayCurrency()) || 'USD') : null;
      out.push(`derived from ${par ? par.uid : 'a deleted batch'}${c && c.fromParent && c.total != null ? `; batch cost ${q3(c.total)} ${c.currency} = ${q3(c.sizeKg)} kg × ${q3(c.perKg)} ${c.currency}/kg from ${c.fromParent.uid || 'the parent'} (the parent's actual cost, not the recipe price)` : ''}`);
    }
    // 35z: lots used after their expiry date, here or in a parent batch (the app's "Made with an expired lot" banner).
    if (typeof flBatchExpiredDrawsText === 'function') { const ex = flBatchExpiredDrawsText(b); if (ex) out.push(`MADE WITH AN EXPIRED LOT: ${ex}`); }
    if (typeof flBatchMadeDoubts === 'function') { const md = flBatchMadeDoubts(b); if (md.length) out.push(`MADE ON AN INSTRUMENT IN DOUBT: ${md.map(d => d.short).join('; ')}`); }
    if (b.fgHold && b.fgHold.at && b.fgHold.releasedAt) out.push(`hold released ${flLocalDay(b.fgHold.releasedAt)}${b.fgHold.releasedBy ? ' by ' + b.fgHold.releasedBy : ''}${b.fgHold.releaseNote ? ': ' + b.fgHold.releaseNote : ''} (held since ${flLocalDay(b.fgHold.at)}: ${b.fgHold.reason || 'no reason given'})`);   // 28 Nov: a release stays on the batch
    if (b.fgHold && b.fgHold.at && !b.fgHold.releasedAt) out.push(`ON HOLD since ${flLocalDay(b.fgHold.at)}${b.fgHold.by ? ' by ' + b.fgHold.by : ''}: ${b.fgHold.reason || 'no reason given'} (no shipment can be recorded until released)`);
    const used = (typeof lotsUsedInBatch === 'function') ? lotsUsedInBatch(db.stockMovements || [], b.id) : [];
    if (used.length) out.push('raw lots used: ' + used.slice(0, 10).map(u => {
      const l = (db.lots || []).find(x => x.id === u.lotId), ing = l ? (db.ingredients || []).find(i => i.id === l.ingredientId) : null;
      return l ? `${ing ? ing.name + ' ' : ''}lot ${l.lotNumber || l.uid} ${+(+u.qty).toFixed(3)} ${l.unit || ''}${l.status === 'hold' ? ' (lot NOW ON HOLD' + (l.holdReason ? ': ' + l.holdReason : '') + ')' : l.status === 'disposed' ? ' (lot disposed' + (l.disposeReason ? ': ' + String(l.disposeReason).toLowerCase() : '') + ')' : ''}` : 'a deleted lot';
    }).join('; '));
    if ((b.status || 'Planned') === 'Planned' && typeof flBatchShortText === 'function') { const sh = flBatchShortText(b); if (sh) out.push(`short today (stock usable now would not cover it): ${sh}`); }
  } catch (_) {}
  return out.map(x => `\n    ${x}`).join('');
}
// A lot's hold reason, its disposal, and its incoming-QC samples with their result.
function _aiLotStateLines(l) {
  const out = [];
  try {
    // 34t: where it has been moved (Inventory › Locations), latest last.
    if (Array.isArray(l.locationLog) && l.locationLog.length) out.push('moves: ' + l.locationLog.slice(-4).map(m => `${flLocalDay(m.ts) || ''} ${m.from || 'no location'} → ${m.to || 'no location'}${m.by ? ' by ' + m.by : ''}${m.note ? ' "' + String(m.note).slice(0, 60) + '"' : ''}`).join('; '));
    if (l.status === 'hold') out.push(`on hold${l.holdAt ? ' since ' + flLocalDay(l.holdAt) : ''}: ${l.holdReason || 'no reason given'}`);
    if (l.status === 'disposed') out.push(`disposed${l.disposedAt ? ' ' + flLocalDay(l.disposedAt) : ''}${l.disposedBy ? ' by ' + l.disposedBy : ''}: ${[l.disposeReason, l.disposeNote].filter(Boolean).join(': ') || 'no reason given'}${l.disposedQty ? ` · ${l.disposedQty} ${l.unit || ''} written off` : ''}`);
    const ss = (db.samples || []).filter(x => x && x.lotId === l.id);
    if (ss.length) out.push('incoming QC: ' + ss.slice(0, 6).map(x => {
      const ts = (db.testResults || []).filter(t => t && t.sampleId === x.id);
      const st = ts.map(t => (typeof _testRollupStatus === 'function') ? _testRollupStatus(t.measurements, t.templateId, t) : '');
      return `${x.uid || 'sample'} ${!ts.length ? 'no report yet' : st.includes('fail') ? 'OUT OF SPEC' : st.every(v => v === 'pass') ? 'pass' : 'tested'}${ts.length ? ' (' + ts.map(t => t.uid).filter(Boolean).join(', ') + ')' : ''}`;
    }).join('; '));
  } catch (_) {}
  return out.map(x => `\n    ${x}`).join('');
}
function _aiBatchHasActiveConsumption(batchId) {
  if (typeof db === 'undefined' || !Array.isArray(db.stockMovements)) return false;
  const reversed = new Set(db.stockMovements
    .filter(m => m.reason === 'batch-reverse' && m.batchId === batchId)
    .map(m => ((m.note || '').match(/movement-id:([\w-]+)/) || [])[1]).filter(Boolean));
  return db.stockMovements.some(m => m.batchId === batchId && m.reason === 'batch' && !reversed.has(m.id));
}
function _aiBatchOkRows(batchLike) {
  if (typeof computeBatchConsumption !== 'function') return [];
  return (computeBatchConsumption(batchLike) || [])
    .filter(r => r.ok && (typeof _isInventoryTracked !== 'function' || _isInventoryTracked(r.ing)));
}
// What the (new) status WOULD do to stock — for the confirm card. `existing`
// true means the batch already exists (so we can check its movements).
function _aiBatchInventoryNote(batchLike, existing) {
  const status = batchLike.status || '';
  const active = existing && batchLike.id ? _aiBatchHasActiveConsumption(batchLike.id) : false;
  if (_AI_BATCH_CONSUMING.indexOf(status) >= 0 && !active) {
    const n = _aiBatchOkRows(batchLike).length;
    return n ? `deduct ${n} tracked ingredient${n > 1 ? 's' : ''} from stock` : '';
  }
  if ((status === 'Cancelled' || status === 'Failed') && active) return `reverse this batch's stock movements`;
  return '';
}
// Apply the inventory effect of a batch's current status. Returns a short note
// for the result message ('' = no movement). Idempotent.
function _aiApplyBatchInventory(rec) {
  const status = rec.status || '';
  const active = _aiBatchHasActiveConsumption(rec.id);
  if (_AI_BATCH_CONSUMING.indexOf(status) >= 0 && !active) {
    const okRows = _aiBatchOkRows(rec);
    if (typeof recordStockMovement === 'function') {
      // The same stable ids as a start from the batch dialog (24m), so this and another
      // device's start of the same batch converge on one take.
      const bases = okRows.map(r => (typeof _batchTakeIdBase === 'function') ? _batchTakeIdBase(rec.id, r.ing.id, r.unit) : '');
      okRows.forEach((r, ri) => recordStockMovement({ ...(bases[ri] ? { id: bases[ri] + ':all' } : {}), ingredientId: r.ing.id, delta: r.delta, unit: r.unit, reason: 'batch', batchId: rec.id, note: `Auto-deducted on batch ${rec.uid || rec.id} (AI assistant)` }, { silent: true }));
    }
    return okRows.length ? ` · deducted ${okRows.length} ingredient${okRows.length > 1 ? 's' : ''} from stock` : '';
  }
  if ((status === 'Cancelled' || status === 'Failed') && active) {
    const n = (typeof reverseBatchStockMovements === 'function') ? reverseBatchStockMovements(rec.id, { note: `Status → ${status} (AI assistant)` }) : 0;
    return n ? ` · reversed ${n} stock movement${n > 1 ? 's' : ''}` : '';
  }
  return '';
}

function _aiStepSummary(s) {
  return [s.description,
    s.duration != null ? `${s.duration} min` : '',
    s.temperature != null ? `${s.temperature}°C` : '',
    s.rpm != null ? `${s.rpm} rpm` : '',
    s.equipment || ''].filter(Boolean).join(' · ');
}

// What an update replaces, for the card's struck-through old value. '' = nothing to show (empty, or unchanged).
function _aiOldVal(rec, k, next) {
  const o = rec ? rec[k] : null;
  if (o == null || typeof o === 'object' || String(o).trim() === '' || String(o) === String(next)) return '';
  const t = String(o).replace(/\s+/g, ' ').trim();
  return t.length > 60 ? t.slice(0, 59) + '…' : t;
}
// The record a card is about: its name is the card's title, its ID sits beside it.
function _aiHead(rec, name) {
  const n = name || rec.name || rec.reportName || '';
  return { name: n || rec.uid || '', uid: n ? (rec.uid || '') : '' };
}
// "35 %" reads as 35%; every other unit keeps its space.
function _aiAmt(amount, unit) {
  const n = amount != null && amount !== '' ? String(amount) : '?', u = String(unit || '').trim();
  return u[0] === '%' ? n + u : `${n} ${u}`.trim();
}
function _aiActionPreview(a) {
  const f = a.fields || {};
  const fieldRows = (obj, cur) => {
    const rows = [];
    _AI_ING_FIELDS.forEach(k => { if (obj[k] != null && obj[k] !== '') rows.push({ k, v: String(obj[k]), old: _aiOldVal(cur, k, obj[k]) }); });
    if (obj.cost) {
      const per = c => `${c.currency || 'USD'}/${c.unit || 'kg'}`, c0 = cur && cur.cost;
      const had = c0 && c0.value != null && c0.value !== '' && !(typeof flCostHidden === 'function' && flCostHidden());
      const same = had && per(c0) === per(obj.cost);
      rows.push({ k: 'cost', v: `${obj.cost.value} ${obj.cost.currency}/${obj.cost.unit}${obj.cost.source === 'estimate' ? ' (estimate)' : ''}`,
        old: !had || (same && Number(c0.value) === Number(obj.cost.value)) ? '' : same ? String(c0.value) : `${c0.value} ${per(c0)}` });
    }
    return rows;
  };
  if (a.action === 'create_ingredient') {
    const picked = _aiPickIngredientFields(f);
    return { title: flMsg('ui.gem.create_ingredient', null, "Create ingredient"), head: f.name ? { name: String(f.name) } : null, rows: fieldRows(picked), blocked: f.name ? null : flMsg('ui.gem.missing_name', null, "Missing required field: name.") };
  }
  if (a.action === 'update_ingredient') {
    const t = _aiResolveIngredient(f.target || f.ingredient || f.uid || f.name);
    const picked = _aiPickIngredientFields(f);
    // Found by its ID, a name in the fields is a rename; found by name, it only says which one.
    const rows = t ? [{ k: 'target', v: `${t.uid}${t.name ? ' · ' + t.name : ''}`, inHead: true }].concat(fieldRows(picked, t).filter(r => r.k !== 'name' || r.old)) : [];
    return { title: flMsg('ui.gem.update_ingredient', null, "Update ingredient"), head: t ? _aiHead(t) : null, rows,
      blocked: !t ? `Can't find ingredient "${f.target || f.ingredient || f.name || ''}".`
                  : (fieldRows(picked).length ? null : flMsg('ui.gem.no_fields', null, "No fields to update.")) };
  }
  if (a.action === 'create_project') {
    const rows = [];
    ['name', 'status', 'description'].forEach(k => { if (f[k]) rows.push({ k, v: String(f[k]) }); });
    return { title: flMsg('ui.gem.create_project', null, "Create project"), head: f.name ? { name: String(f.name) } : null, rows, blocked: f.name ? null : 'Missing required field: name.' };
  }
  if (a.action === 'create_formula') {
    const rows = [];
    if (f.name) rows.push({ k: 'name', v: f.name });
    if (f.status) rows.push({ k: 'status', v: f.status });
    if (f.project) { const p = _aiResolveProject(f.project); rows.push({ k: 'project', v: p ? `${p.uid} · ${p.name || ''}` : `"${f.project}" not found — will skip`, warn: !p }); }
    const comp = Array.isArray(f.composition) ? f.composition : [];
    let unresolved = 0;
    comp.forEach(row => { const ing = _aiResolveIngredient(row.ingredient); if (!ing) unresolved++; const name = ing ? (ing.name || ing.uid) : String(row.ingredient || '?'), amt = _aiAmt(row.amount, row.unit); rows.push({ k: '•', v: `${name} — ${amt}`, name, amt, warn: !ing }); });
    const units = new Set(comp.map(row => String(row.unit || '').trim())), sum = comp.reduce((t, row) => t + (row.amount === '' || row.amount == null ? NaN : Number(row.amount)), 0);
    if (comp.length > 1 && units.size === 1 && isFinite(sum)) rows.push({ k: 'total', v: _aiAmt(+sum.toFixed(4), [...units][0]), total: true });
    let blocked = null;
    if (!f.name) blocked = flMsg('ui.gem.missing_name', null, "Missing required field: name.");
    else if (!comp.length) blocked = flMsg('ui.gem.a_formula_needs_at_least_one_composition_row', null, "A formula needs at least one composition row.");
    else if (unresolved) blocked = `${unresolved} ingredient${unresolved === 1 ? '' : 's'} not found. Fix the name${unresolved === 1 ? '' : 's'} or add ${unresolved === 1 ? 'it' : 'them'} first.`;
    return { title: flMsg('ui.smp.create_formula', null, "Create formula"), head: f.name ? { name: String(f.name) } : null, rows, blocked };
  }
  if (a.action === 'create_batch') {
    const r = _aiResolveRecord('formula', f.formula || f.formulation || f.target || f.uid || f.name);
    const rows = [];
    if (r) rows.push({ k: 'formula', v: `${r.rec.uid}${r.rec.name ? ' · ' + r.rec.name : ''}` });
    if (f.targetQuantity != null && f.targetQuantity !== '') rows.push({ k: 'target', v: `${f.targetQuantity} ${f.unit || 'kg'}`.trim() });
    rows.push({ k: 'status', v: f.status || 'Planned' });
    ['preparedBy', 'description', 'notes'].forEach(k => { if (f[k]) rows.push({ k, v: String(f[k]) }); });
    if (r) { const inv = _aiBatchInventoryNote({ formulationId: r.rec.id, targetQuantity: Number(f.targetQuantity) || null, unit: f.unit || 'kg', status: f.status || 'Planned' }, false); if (inv) rows.push({ k: 'stock', v: inv }); }
    return { title: flMsg('ui.gem.create_batch', null, "Create batch"), rows,
      blocked: !r ? `Can't find formula "${f.formula || f.name || ''}" — a batch is made of a formula.` : null };
  }
  if (a.action === 'blend_batches') {
    const comps = Array.isArray(f.components) ? f.components : [];
    const rows = [], resolved = [];
    comps.forEach(c => {
      const p = _aiResolveBlendParent(c.batch || c.sample || c.target || c.uid);
      const label = p ? `${p.kind === 'sample' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.var.50121838d1", { defaultValue: "(sample)" }) : ('(sample) ')) : ''}${p.rec.uid}` : (c.batch || c.sample || '?');
      rows.push({ k: '•', v: `${label} — ${_aiAmt(c.amount, c.unit || 'g')}`, name: label, amt: _aiAmt(c.amount, c.unit || 'g'), warn: !p });
      if (p) resolved.push(p.kind === 'sample'
        ? { sampleId: p.rec.id, amount: Number(c.amount), unit: c.unit || 'g' }
        : { batchId: p.rec.id, amount: Number(c.amount), unit: c.unit || 'g' });
    });
    rows.push({ k: 'status', v: f.status || 'Completed' });
    let blocked = null;
    if (resolved.length < 2) blocked = flMsg('ui.gem.a_blend_needs_at_least_2_known_batches_or_samples', null, "A blend needs at least 2 known batches or samples.");
    else if (typeof _computeBatchBlendComposition === 'function') {
      const blend = _computeBatchBlendComposition(resolved);
      if (!blend.ok) blocked = blend.reason;
      else rows.push({ k: 'yields', v: `${+blend.totalAmt.toFixed(2)} ${blend.totalUnit}` });
    }
    return { title: flMsg('ui.gem.blend_batches', null, "Blend batches"), rows, blocked };
  }
  if (a.action === 'move_to_location') {
    const r = _aiLocMoveItems(f), to = typeof flLocNorm === 'function' ? flLocNorm(f.to) : String(f.to || '').trim();
    const rows = [];
    let blocked = null;
    if (r.missing.length) blocked = `Can't find ${r.missing.map(x => `"${x}"`).join(', ')} (use the lot number or the BATCH- / SAMP- ID).`;
    else if (!r.items.length) blocked = f.from ? `Nothing is stored at "${f.from}".` : flMsg('ui.gem.no_items_named_to_move', null, "No items named to move.");
    else {
      rows.push({ k: 'move', v: r.items.slice(0, 12).map(i => `${i.kind} ${i.uid}`).join(', ') + (r.items.length > 12 ? ` +${r.items.length - 12} more` : '') });
      if (f.from) rows.push({ k: 'from', v: String(f.from) });
      rows.push({ k: 'to', v: to || 'No location' });
      if (f.note) rows.push({ k: 'note', v: String(f.note) });
    }
    return { title: `Move ${r.items.length || ''} item${r.items.length === 1 ? '' : 's'}`.replace('  ', ' '), rows, blocked };
  }
  if (a.action === 'register_blend_as_formula') {
    const br = _aiResolveRecord('batch', f.batch || f.target || f.uid);
    const rows = [];
    const mode = (f.mode === 'preserve') ? 'preserve' : 'snapshot';
    let blocked = null;
    if (!br) blocked = `Can't find batch "${f.batch || ''}".`;
    else if (!Array.isArray(br.rec.sourceBlend) || !br.rec.sourceBlend.length) {
      blocked = `${br.rec.uid} isn't a blend batch — only blends can be registered as a formula.`;
    } else {
      rows.push({ k: flMsg('ui.gem.from_blend', null, "from blend"), v: `${br.rec.uid} (${br.rec.sourceBlend.length} parents)` });
      rows.push({ k: 'name', v: f.name || (br.rec.description ? `Blend formula — ${String(br.rec.description).slice(0, 60)}` : `Blend formula from ${br.rec.uid}`) });
      rows.push({ k: 'mode', v: mode === 'preserve' ? flMsg('ui.gem.preserve_sub_formula_structure', null, "preserve sub-formula structure") : flMsg('ui.gem.snapshot_to_leaves', null, "snapshot to leaves") });
      const pr = (f.project) ? _aiResolveProject(f.project) : null;
      if (pr) rows.push({ k: 'project', v: pr.name || pr.uid });
      if (typeof _buildBlendFormulaComposition === 'function') {
        const built = _buildBlendFormulaComposition(br.rec, mode);
        if (!built.ok) blocked = built.reason;
      }
    }
    return { title: flMsg('ui.gem.register_blend_as_formula', null, "Register blend as formula"), rows, blocked };
  }
  if (a.action === 'create_sample') {
    const fr = _aiResolveRecord('formula', f.formula || f.formulation || f.name);
    const br = f.batch ? _aiResolveRecord('batch', f.batch) : null;
    const rows = [];
    if (fr) rows.push({ k: 'formula', v: `${fr.rec.uid}${fr.rec.name ? ' · ' + fr.rec.name : ''}` });
    if (br) rows.push({ k: 'batch', v: br.rec.uid });
    const qty = f.quantity != null ? f.quantity : f.targetQuantity;
    if (qty != null && qty !== '') rows.push({ k: 'quantity', v: `${qty} ${f.unit || 'g'}`.trim() });
    rows.push({ k: 'status', v: f.status || 'Prepared' });
    ['name', 'preparedBy', 'storageLocation', 'notes'].forEach(k => { if (f[k]) rows.push({ k, v: String(f[k]) }); });
    return { title: flMsg('ui.gem.create_sample', null, "Create sample"), rows,
      blocked: (!fr && !br) ? `Can't find a formula or batch for the sample.` : null };
  }
  if (a.action === 'create_test_report') {
    const sr = _aiResolveRecord('sample', f.sample || f.target || f.uid);
    const rows = [];
    if (sr) rows.push({ k: 'sample', v: `${sr.rec.uid}${sr.rec.name ? ' · ' + sr.rec.name : ''}` });
    if (f.reportName) rows.push({ k: 'report', v: String(f.reportName) });
    ['performedBy', 'lab', 'testDate'].forEach(k => { if (f[k]) rows.push({ k, v: String(f[k]) }); });
    const meas = (Array.isArray(f.measurements) ? f.measurements : []).map(_aiPickMeasurement).filter(m => m.parameter);
    meas.forEach(m => rows.push(_aiMeasurementRow('•', m)));
    if (!meas.length && f.allowEmpty) rows.push({ k: 'note', v: flMsg('ui.gem.empty_draft_add_measurements_in_the_report', null, "empty draft — add measurements in the report") });
    return { title: flMsg('ui.gem.create_test_report', null, "Create test report"), rows,
      blocked: !sr ? `Can't find sample "${f.sample || ''}" — a test report is run on a sample.`
                   : ((meas.length || f.allowEmpty) ? null : flMsg('ui.gem.a_test_report_needs_at_least_one_measurement_paramet', null, "A test report needs at least one measurement (parameter + value).")) };
  }
  if (_AI_UPDATE_SPECS[a.action]) {
    const cfg = _AI_UPDATE_SPECS[a.action];
    const r = _aiResolveRecord(cfg.type, f.target || f.uid || f.name || f[cfg.type]);
    const rows = [];
    if (r) rows.push({ k: cfg.label, v: `${r.rec.uid}${r.rec.name ? ' · ' + r.rec.name : ''}`, inHead: true });
    const data = _aiPickUpdate(f, cfg.spec);
    Object.keys(data).forEach(k => rows.push({ k, v: String(data[k]), old: r ? _aiOldVal(r.rec, k, data[k]) : '' }));
    if (cfg.proj && f.project) {
      const p = _aiResolveProject(f.project), p0 = p && r && r.rec.projectId !== p.id ? (db.projects || []).find(x => x.id === r.rec.projectId) : null;
      rows.push({ k: 'project', v: p ? `${p.uid} · ${p.name || ''}` : `"${f.project}" not found — will skip`, warn: !p, old: p0 ? (p0.name || p0.uid || '') : '' });
      if (p) data.project = true;
    }
    if (a.action === 'update_batch' && r && data.status) { const inv = _aiBatchInventoryNote({ ...r.rec, status: data.status }, true); if (inv) rows.push({ k: 'stock', v: inv }); }
    const has = Object.keys(data).length > 0;
    return { title: `Update ${cfg.label}`, head: r ? _aiHead(r.rec) : null, rows,
      blocked: !r ? flMsg('ui.gem.cant_find_that', { p0: cfg.label }, "Can't find that {{p0}}.") : (has ? null : flMsg('ui.gem.no_fields', null, "No fields to update.")) };
  }
  if (a.action === 'update_test_report') {
    const r = _aiResolveRecord('test', f.target || f.test || f.report || f.uid);
    const rows = [];
    if (r) rows.push({ k: 'report', v: `${r.rec.uid}${r.rec.reportName ? ' · ' + r.rec.reportName : ''}`, inHead: true });
    ['reportName', 'performedBy', 'lab', 'testDate', 'notes'].forEach(k => { if (f[k]) rows.push({ k, v: String(f[k]), old: r ? _aiOldVal(r.rec, k, f[k]) : '' }); });
    const add = (Array.isArray(f.addMeasurements) ? f.addMeasurements : Array.isArray(f.measurements) ? f.measurements : []).map(_aiPickMeasurement).filter(m => m.parameter);
    add.forEach(m => rows.push(_aiMeasurementRow('+', m)));
    return { title: flMsg('ui.gem.update_test_report', null, "Update test report"), head: r ? _aiHead(r.rec, r.rec.reportName) : null, rows,
      blocked: !r ? flMsg('ui.gem.no_report', null, "Can't find that test report.") : (rows.length > 1 ? null : flMsg('ui.gem.nothing_to_update_give_fields_or_measurements', null, "Nothing to update — give fields or measurements.")) };
  }
  if (a.action === 'add_formula_steps') {
    const r = _aiResolveRecord('formula', f.formula || f.target || f.uid || f.name);
    const rows = [];
    if (r) rows.push({ k: 'formula', v: `${r.rec.uid}${r.rec.name ? ' · ' + r.rec.name : ''}`, inHead: true });
    const steps = (Array.isArray(f.steps) ? f.steps : []).map(_aiPickStepFields).filter(s => s.description);
    steps.forEach((s, i) => rows.push({ k: `${i + 1}.`, v: _aiStepSummary(s) }));
    return { title: flMsg('ui.gem.add_procedure_steps', null, "Add procedure steps"), head: r ? _aiHead(r.rec) : null, rows,
      blocked: !r ? `Can't find formula "${f.formula || f.name || ''}".` : (steps.length ? null : 'No steps with a description to add.') };
  }
  if (a.action === 'create_step_preset') {
    const picked = _aiPickStepFields(f);
    const rows = [];
    if (f.name) rows.push({ k: 'name', v: String(f.name) });
    ['description', 'duration', 'temperature', 'rpm', 'equipment', 'notes'].forEach(k => { if (picked[k] != null && picked[k] !== '') rows.push({ k, v: String(picked[k]) }); });
    return { title: flMsg('ui.gem.create_step_preset', null, "Create step preset"), head: f.name ? { name: String(f.name) } : null, rows,
      blocked: !f.name ? flMsg('ui.gem.missing_name', null, "Missing required field: name.") : (picked.description ? null : flMsg('ui.gem.preset_desc', null, "A step preset needs a description.")) };
  }
  if (a.action === 'estimate_missing_costs') {
    const t = _aiMissingCostEstimates();
    const rows = t.matched.map(m => ({ k: '•', v: `${m.name} — ${m.value} USD/${m.unit}`, name: m.name, amt: `${m.value} USD/${m.unit}` }));
    const skipped = t.missingCount - t.matched.length;
    if (skipped > 0 && t.matched.length) rows.push({ k: '•', v: `${skipped} more not in the estimate table, left blank`, muted: true });
    return { title: flMsg('ui.gem.estimate_missing_costs', null, "Estimate missing costs"), rows,
      blocked: t.matched.length ? null : (t.missingCount ? `None of the ${t.missingCount} cost-less ingredient(s) match the estimate table.` : flMsg('ui.gem.every_ingredient_already_has_a_cost', null, "Every ingredient already has a cost.")) };
  }
  if (a.action === 'run_correlation') {
    const vars = Array.isArray(f.variables) ? f.variables : [];
    const sc = _aiFormulaScope(f.formulas);
    const rows = [{ k: 'formulas', v: sc.label, warn: !!sc.scopeBlocked }]
      .concat(vars.map(v => ({ k: 'variable', v: String(v) })));
    let blocked = sc.scopeBlocked;
    if (!blocked && vars.length < 2) blocked = flMsg('ui.gem.name_at_least_2_variables_to_correlate', null, "Name at least 2 variables to correlate.");
    else if (!blocked && sc.formulas.length < 3) blocked = flMsg('ui.gem.need_at_least_3_formulas_with_data', null, "Need at least 3 formulas with data.");
    return { title: flMsg('ui.gem.run_correlation', null, "Run correlation"), rows, blocked };
  }
  if (a.action === 'fit_model') {
    const ins = Array.isArray(f.inputs) ? f.inputs : [];
    const sc = _aiFormulaScope(f.formulas);
    const rows = [{ k: 'output', v: String(f.output || '—'), warn: !f.output }]
      .concat(ins.map(v => ({ k: 'input', v: String(v) })))
      .concat([{ k: 'model', v: (f.model === 'quadratic' ? 'quadratic' : 'linear') }, { k: 'formulas', v: sc.label, warn: !!sc.scopeBlocked }]);
    let blocked = sc.scopeBlocked;
    if (!blocked && !f.output) blocked = flMsg('ui.gem.name_the_output_variable_to_model', null, "Name the output variable to model.");
    else if (!blocked && !ins.length) blocked = flMsg('ui.gem.name_at_least_1_input_variable', null, "Name at least 1 input variable.");
    else if (!blocked && sc.formulas.length < 3) blocked = flMsg('ui.gem.need_at_least_3_formulas_with_data_2', null, "Need at least 3 formulas with data.");
    return { title: flMsg('ui.gem.fit_model', null, "Fit model"), rows, blocked };
  }
  if (a.action === 'find_optimum') {
    const ins = Array.isArray(f.inputs) ? f.inputs : [];
    const tgts = Array.isArray(f.targets) ? f.targets : [];
    const sc = _aiFormulaScope(f.formulas);
    const rows = ins.map(v => ({ k: 'vary', v: String(v) }))
      .concat(tgts.map(t => ({ k: 'target', v: `${t.output || t.name || '?'} → ${t.goal || '?'}${t.value != null ? ' ' + t.value : ''}${t.low != null ? ` [${t.low}..${t.high}]` : ''}` })))
      .concat([{ k: 'formulas', v: sc.label, warn: !!sc.scopeBlocked }]);
    let blocked = sc.scopeBlocked;
    if (!blocked && !ins.length) blocked = flMsg('ui.gem.name_at_least_1_input_to_vary', null, "Name at least 1 input to vary.");
    else if (!blocked && !tgts.length) blocked = flMsg('ui.gem.name_at_least_1_output_target', null, "Name at least 1 output target.");
    else if (!blocked && sc.formulas.length < 3) blocked = flMsg('ui.gem.need_at_least_3_formulas_with_data_3', null, "Need at least 3 formulas with data.");
    return { title: flMsg('ui.gem.find_optimal_recipe', null, "Find optimal recipe"), rows, blocked };
  }
  if (a.action === 'suggest_experiments') {
    const ins = Array.isArray(f.inputs) ? f.inputs : [];
    const sc = _aiFormulaScope(f.formulas);
    const rows = ins.map(v => ({ k: 'vary', v: String(v) }))
      .concat([{ k: 'output', v: String(f.output || '—'), warn: !f.output }, { k: 'goal', v: String(f.goal || 'explore') }, { k: 'formulas', v: sc.label, warn: !!sc.scopeBlocked }]);
    let blocked = sc.scopeBlocked;
    if (!blocked && !ins.length) blocked = flMsg('ui.gem.name_at_least_1_input_to_vary_2', null, "Name at least 1 input to vary.");
    else if (!blocked && !f.output) blocked = flMsg('ui.gem.name_the_output_to_improve', null, "Name the output to improve.");
    else if (!blocked && sc.formulas.length < 3) blocked = flMsg('ui.gem.need_at_least_3_formulas_with_data_4', null, "Need at least 3 formulas with data.");
    return { title: flMsg('ui.asd.suggest_next', null, "Suggest next experiments"), rows, blocked };
  }
  if (a.action === 'recommend_design') {
    const facs = Array.isArray(f.factors) ? f.factors : [];
    const rows = facs.map(v => {
      // Factors may be strings or objects {name, low, high, unit} — handle both.
      const name = typeof v === 'string' ? v : (v && (v.name || v.ingredient || ''));
      const range = v && typeof v !== 'string' && v.low != null && v.high != null
        ? ` (${v.low}–${v.high}${v.unit ? ' ' + v.unit : '%'})` : '';
      return { k: 'factor', v: name + range };
    })
      .concat([{ k: 'goal', v: String(f.goal || 'explore') }]);
    if (f.budget != null && f.budget !== '') rows.push({ k: 'budget', v: `${f.budget} runs` });
    if (f.centerPoints != null && f.centerPoints !== '') rows.push({ k: flMsg('ui.gem.center_points', null, "center points"), v: String(f.centerPoints) });
    if (f.project) { const pj = _aiResolveProject(f.project); rows.push({ k: 'project', v: pj ? `${pj.uid || ''} · ${pj.name || ''}` : String(f.project), warn: !pj }); }
    // formulas is used internally for mixture detection only — never block or warn on it.
    let blocked = null;
    if (!facs.length) blocked = flMsg('ui.gem.name_at_least_1_factor_ingredient_to_vary', null, "Name at least 1 factor (ingredient) to vary.");
    return { title: 'Recommend a DOE design', rows, blocked };
  }
  if (a.action === 'open_record') {
    const r = _aiResolveRecord(f.type, f.query || f.name || f.uid);
    if (!r) return { title: flMsg('ui.gem.open_record', null, "Open record"), rows: [{ k: f.type || 'record', v: String(f.query || f.name || f.uid || '?') }], blocked: `Can't find a ${f.type || 'record'} matching "${f.query || f.name || f.uid || ''}".` };
    // Button stays short (uid, or the type) — the full uid·name is in the row above
    // and on the button's hover title.
    const openTab = _aiRecordTab(r.route, f.tab);
    const rows = [{ k: f.type || 'record', v: r.label, inHead: true }];
    if (openTab) rows.push({ k: 'tab', v: openTab });
    return { title: 'Open ' + (f.type || 'record'), head: _aiHead(r.rec), rows, openRoute: r.route, openId: r.rec.id, openTab, openLabel: r.label, openShort: r.rec.uid || f.type || 'record' };
  }
  if (a.action === 'open_package') {
    const q = String(f.package || f.query || '').trim();
    const rows = [{ k: 'package', v: q || '?' }];
    if (typeof flPackagesOn !== 'function' || !flPackagesOn()) return { title: flMsg('ui.gem.open_package', null, "Open package"), rows, blocked: flMsg('ui.gem.tech_transfer_packages_are_part_of_team', null, "Tech-transfer packages are part of Team.") };
    const p = _aiFindPackage(_aiPkgCache && _aiPkgCache.list, q);
    if (_aiPkgCache && !p) return { title: flMsg('ui.gem.open_package_2', null, "Open package"), rows, blocked: `Can't find package "${q}".` };
    if (p) rows.push({ k: 'formula', v: `${p.formula.uid} · ${p.formula.name}` }, { k: 'status', v: p.status });
    return { title: flMsg('ui.gem.open_package_4', null, "Open package"), rows, openPkgLabel: p ? p.package : q, openPkgShort: p ? p.package : (q || flMsg('ui.gem.open_package_3', null, "Open package")) };
  }
  if (a.action === 'open_view') {
    const route = _aiAnalysisView(f.view);
    if (!route) return { title: flMsg('ui.gem.open_view', null, "Open view"), rows: [{ k: 'view', v: String(f.view || '?') }], blocked: `Unknown analysis view "${f.view || ''}".` };
    if (route === 'packages' && (typeof flPackagesOn !== 'function' || !flPackagesOn())) return { title: flMsg('ui.gem.open_view_2', null, "Open view"), rows: [{ k: 'view', v: 'Packages' }], blocked: flMsg('ui.gem.tech_transfer_packages_are_part_of_team_2', null, "Tech-transfer packages are part of Team.") };
    const label = _AI_ANALYSIS_LABELS[route] || String(f.view);
    return { title: flMsg('ui.gem.open_view_3', null, "Open view"), rows: [{ k: 'view', v: label }], openViewLabel: label, openViewShort: label };
  }
  if (a.action === 'open_list') {
    const v = _aiListView(f.view);
    if (!v) return { title: flMsg('ui.gem.open_list', null, "Open list"), rows: [{ k: 'view', v: String(f.view || '?') }], blocked: `Unknown view "${f.view || ''}".` };
    const rows = [{ k: 'view', v: String(f.view) }];
    if (f.viewMode) rows.push({ k: flMsg('ui.gem.view_mode', null, "view mode"), v: String(f.viewMode) });
    let contLabel = '';
    if (f.contains) {
      const ing = _aiResolveRecord('ingredient', f.contains);
      if (!ing) return { title: flMsg('ui.gem.open_list_2', null, "Open list"), rows, blocked: `Can't find ingredient "${f.contains}" to filter by.` };
      contLabel = ing.label;
      rows.push({ k: 'contains', v: ing.label });
    }
    if (f.search) rows.push({ k: 'search', v: String(f.search) });
    // If the search pins a SPECIFIC SET by uid (`uid in [A, B, C]`), resolve each
    // uid to the record that will actually open and show its name — so a uid the
    // AI mis-typed or mis-paired (naming one record in prose but listing another's
    // uid) is visible on the card BEFORE clicking Show, instead of silently
    // opening a different set. Also flags a uid that matches nothing, or matches
    // MORE than one record (uids aren't DB-unique — a large generated set can
    // collide), which would open extra rows. Exact, case-insensitive uid match —
    // the same test the smart-search `in [...]` runs — so this mirrors Show 1:1.
    const mm = f.search ? String(f.search).match(/\buid\s+in\s*\[([^\]]*)\]/i) : null;
    const sel = mm ? _AI_SEL_VIEWS[v[0]] : null;
    const coll = sel ? (db[sel.coll] || []) : null;
    if (mm && coll) {
      const nameOf = r => r.name || r.reportName || r.description || r.uid || '';
      mm[1].split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean).forEach(u => {
        const hits = coll.filter(r => r && String(r.uid || '').toLowerCase() === u.toLowerCase());
        if (!hits.length) rows.push({ k: '•', v: `${u} — not found`, warn: true });
        else if (hits.length > 1) rows.push({ k: '•', v: `${u} · ${nameOf(hits[0])} — ${hits.length} records share this UID`, warn: true });
        else rows.push({ k: '•', v: `${u} · ${nameOf(hits[0])}` });
      });
    }
    // Full description for the hover title; the button shows just the view name
    // (view mode + filter are already in the rows above).
    const bits = [f.view, f.contains ? 'with ' + contLabel : '', f.search ? '“' + f.search + '”' : '', f.viewMode ? '· ' + f.viewMode : ''].filter(Boolean).join(' ');
    return { title: flMsg('ui.gem.open_list_3', null, "Open list"), rows, openListLabel: bits, openListShort: String(f.view) };
  }
  if (a.action === 'run_workflow') {
    const wf = _aiResolveWorkflow(f.name);
    if (!wf) return { title: flMsg('ui.gem.run_workflow', null, "Run workflow"), rows: [{ k: 'workflow', v: String(f.name || '?') }], blocked: `No saved workflow named "${f.name || ''}".` };
    const steps = (typeof _wfStepLabel === 'function') ? (wf.steps || []).map(_wfStepLabel).join(' → ') : `${(wf.steps || []).length} step(s)`;
    const rows = [{ k: 'steps', v: steps || '—' }];
    if (wf.params && wf.params.length) rows.push({ k: 'asks', v: wf.params.map(p => p.label || p.key).join(', ') });
    return { title: `Run “${wf.name}”`, rows, wfName: wf.name };
  }
  if (a.action === 'compare') {
    const mode = _aiCompareMode(f.mode);
    const items = Array.isArray(f.items) ? f.items : (Array.isArray(f.formulas) ? f.formulas : []);
    const tgt = _aiCompareTarget(f, mode);
    // Library compares → Test Method (field matrix) / Test Panel (coverage matrix).
    if (tgt === 'methods' || tgt === 'panels' || tgt === 'ingredients') {
      const arr = tgt === 'methods' ? (db.parameters || [])
                : tgt === 'ingredients' ? (db.ingredients || [])
                : (db.templates || []);
      const rows = [], ids = [];
      items.forEach(it => {
        const rec = _aiFindByRef(arr, it);
        rows.push({ k: '•', v: rec ? `${rec.uid || ''}${rec.name ? ' · ' + rec.name : ''}`.trim() : String(it), warn: !rec });
        if (rec) ids.push(rec.id);
      });
      rows.push({ k: 'compare', v: tgt === 'methods' ? 'definition & SOP fields'
                                 : tgt === 'ingredients' ? 'identity, cost, physical, safety & regulatory'
                                 : flMsg('ui.gem.parameter_coverage_specs', null, "parameter coverage & specs") });
      const noun = tgt === 'methods' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.18b1ec101c", { defaultValue: "test methods" }) : ('test methods')) : tgt === 'ingredients' ? 'ingredients' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.1209869111", { defaultValue: "test panels" }) : ('test panels'));
      const blocked = ids.length < 2 ? `Pick at least 2 known ${noun} to compare.` : null;
      return { title: `Compare ${noun}`, rows, blocked, openListLabel: `${ids.length} ${noun} side-by-side`, openListShort: 'comparison' };
    }
    // Composition compare → Formula Analysis Compare tab (recipe, not results).
    if (tgt === 'composition') {
      const rows = [], ids = [];
      items.forEach(it => {
        const rec = _aiFindByRef(db.formulations || [], it);
        const label = rec ? `${rec.uid || ''}${rec.name ? ' · ' + rec.name : ''}`.trim() : String(it);
        rows.push({ k: '•', v: label, warn: !rec });
        if (rec) ids.push(rec.id);
      });
      rows.push({ k: 'compare', v: flMsg('ui.gem.composition_cost_theoretical_params', null, "composition · cost · theoretical params") });
      const blocked = ids.length < 2 ? flMsg('ui.gem.pick_at_least_2_known_formulas_to_compare', null, "Pick at least 2 known formulas to compare.") : null;
      return { title: flMsg('ui.gem.compare_formula_composition', null, "Compare formula composition"), rows, blocked, openListLabel: `${ids.length} formulas side-by-side`, openListShort: 'comparison' };
    }
    // Test-results compare → Test Compare workspace (rolls up results).
    const arr = mode === 'formulations' ? (db.formulations || []) : mode === 'samples' ? (db.samples || []) : (db.testResults || []);
    const rows = [], ids = [];
    items.forEach(it => {
      const rec = _aiFindByRef(arr, it);
      const label = rec ? `${rec.uid || ''}${rec.name ? ' · ' + rec.name : (rec.reportName ? ' · ' + rec.reportName : '')}`.trim() : String(it);
      rows.push({ k: '•', v: label, warn: !rec });
      if (rec) ids.push(rec.id);
    });
    const noun = mode === 'formulations' ? 'formulas' : mode === 'samples' ? 'samples' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.7af6e813cf", { defaultValue: "test reports" }) : ('test reports'));
    rows.push({ k: 'mode', v: mode === 'tests' ? 'tests' : `${noun} (roll up test results)` });
    let blocked = null;
    if (!(db.testResults || []).length) blocked = flMsg('ui.gem.no_test_reports_exist_yet_to_compare', null, "No test reports exist yet to compare.");
    else if (ids.length < 2) blocked = `Pick at least 2 known ${noun} to compare.`;
    return { title: mode === 'tests' ? flMsg('ui.gem.compare_test_reports', null, "Compare test reports") : `Compare ${noun} · test results`, rows, blocked, openListLabel: `${ids.length} ${noun} side-by-side`, openListShort: 'comparison' };
  }
  if (a.action === 'find_by_results') {
    const panelRef = f.panel || f.testpanel;
    if (panelRef) {
      const p = _aiResolveRecord('panel', panelRef);
      if (!p) return { title: flMsg('ui.tour.analyze.find_nav.title', null, "Find by Results"), rows: [], blocked: `Can't find panel "${panelRef}".` };
      return { title: flMsg('ui.tour.analyze.find_nav.title', null, "Find by Results"), rows: [{ k: 'panel', v: p.label }], openListLabel: `formulas tested with ${p.label}`, openListShort: flMsg('ui.tour.analyze.find_nav.title', null, "Find by Results") };
    }
    const instRef = f.instrument || f.equipment;
    if (instRef) {
      return { title: flMsg('ui.tour.analyze.find_nav.title', null, "Find by Results"), rows: [{ k: 'instrument', v: String(instRef) }],
               openListLabel: `formulas measured on ${instRef}`, openListShort: flMsg('ui.tour.analyze.find_nav.title', null, "Find by Results") };
    }
    const mref = f.method || f.parameter || f.param;
    const rows = [];
    if (mref) { const m = _aiResolveRecord('method', mref); rows.push({ k: 'parameter', v: m ? m.label : String(mref) }); }
    return { title: flMsg('ui.tour.analyze.find_nav.title', null, "Find by Results"), rows, openListLabel: mref ? `formulas by ${mref} range` : flMsg('ui.gem.all_records_with_test_data', null, "all records with test data"), openListShort: 'Find by Results' };
  }
  if (a.action === 'open_report') {
    const spec = _aiReportType(f.type);
    if (!spec) return { title: flMsg('ui.rpt.btn_generate_report', null, "Generate report"), rows: [], blocked: `Unknown report type "${f.type || ''}".` };
    // Mirrors the doedesign branch in _aiApplyReport — designs resolve from
    // their own collection, not through the navigation type map.
    if (spec === 'doedesign') {
      const d = _aiFindByRef(db.doeDesigns || [], f.query || f.name || f.uid);
      const rows = [{ k: 'type', v: 'DOE design' }];
      if (!d) return { title: flMsg('ui.rpt.btn_generate_report', null, "Generate report"), rows, blocked: `Can't find DOE design "${f.query || f.name || f.uid || ''}".` };
      const label = `${d.uid ? d.uid + ' · ' : ''}${d.name || ''}`.trim();
      rows.push({ k: 'record', v: label });
      return { title: flMsg('ui.rpt.btn_generate_report', null, "Generate report"), rows, openListLabel: `report for ${label}`, openListShort: 'report' };
    }
    const navType = _aiReportNavType(spec);
    const rec = _aiResolveRecord(navType, f.query || f.name || f.uid);
    const rows = [{ k: 'type', v: spec }];
    if (!rec) return { title: flMsg('ui.rpt.btn_generate_report', null, "Generate report"), rows, blocked: `Can't find ${navType} "${f.query || f.name || f.uid || ''}".` };
    rows.push({ k: 'record', v: rec.label });
    return { title: flMsg('ui.rpt.btn_generate_report', null, "Generate report"), rows, openListLabel: `report for ${rec.label}`, openListShort: 'report' };
  }
  return { title: flMsg('ui.gem.unsupported_action', null, "Unsupported action"), rows: [], blocked: `Unknown action "${a.action}".` };
}

// Normalize a free-form compare mode hint → the test-compare workspace's
// internal mode string. Defaults to formulations (the usual "compare two
// formulas" intent); samples/tests on explicit request.
function _aiCompareMode(raw) {
  const m = String(raw || '').toLowerCase();
  if (/sample/.test(m)) return 'samples';
  if (/\btest|report/.test(m)) return 'tests';
  return 'formulations';
}

// Field names as the card shows them ("storageLocation" -> flMsg('ui.gem.storage_location', null, "Storage location")).
const _AI_ROW_LABELS = { cas: 'CAS', rpm: 'RPM', performedBy: flMsg('ui.gem.tested_by', null, "Tested by"), chemicalName: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.d0acc1ac9b", { defaultValue: "Chemical" }) : ('Chemical')), targetQuantity: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.711d662448", { defaultValue: "Quantity" }) : ('Quantity')), storageLocation: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.4dc926d14b", { defaultValue: "Location" }) : ('Location')), reportName: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.e5ccda1a81", { defaultValue: "Name" }) : ('Name')), testDate: flMsg('ui.test.test_date', null, "Test date") };
function _aiRowLabel(k) {
  if (_AI_ROW_LABELS[k]) return _AI_ROW_LABELS[k];
  const w = String(k || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
}
// The card's rows: fields as label and value (an update's old value struck through), materials and readings as a
// list with the amounts lined up on the right, steps numbered.
function _aiActionRowsHtml(pv) {
  const creating = /^Create /.test(pv.title || '');
  let prev = '';
  return (pv.rows || []).filter(r => !r.inHead && !(creating && pv.head && r.k === 'name')).map(r => {
    const warn = r.warn ? ' ai-act-warn' : '';
    if (r.k === '•' || r.k === '+' || r.total) {
      prev = '';
      return `<div class="ai-act-item${warn}${r.total || r.muted ? ' ai-act-sub' : ''}"><span>${esc(r.total ? 'Total' : r.name || r.v)}</span>${r.total ? `<b>${esc(r.v)}</b>` : r.name ? `<b>${esc(r.amt || '')}</b>` : ''}</div>`;
    }
    if (/^\d+\.$/.test(r.k)) { prev = ''; return `<div class="ai-act-step"><span class="ai-act-k">${esc(r.k)}</span><span class="ai-act-v">${esc(r.v)}</span></div>`; }
    const label = r.k === prev ? '' : _aiRowLabel(r.k);   // "Variable" once, not on every line
    prev = r.k;
    return `<div class="ai-act-row${warn}"><span class="ai-act-k">${esc(label)}</span><span class="ai-act-v">${r.old ? `<s class="ai-act-old">${esc(r.old)}</s>` : ''}${esc(r.v)}</span></div>`;
  }).join('');
}
// The card's heading: what it does in small type, the record's name under it. No record: the action is the heading.
function _aiActionHeadHtml(pv) {
  const what = String(pv.title || '').replace(/^Create /, 'New ');
  if (!pv.head || !pv.head.name) return `<div class="ai-act-title">${esc(what)}</div>`;
  return `<div class="ai-act-what">${esc(what)}</div><div class="ai-act-title">${esc(pv.head.name)}${pv.head.uid ? `<span class="ai-act-uid">${esc(pv.head.uid)}</span>` : ''}</div>`;
}
// "Created Starter white paint" / "Applied to Titanium dioxide R-706": a finished card is this one line and a link.
// Read before the change runs: afterwards a renamed record no longer answers to the name the card was made with.
function _aiDoneLabel(pv) {
  const name = pv.head && pv.head.name;
  if (!name) return `Applied: ${String(pv.title || '').replace(/^Create /, 'New ')}`;
  return `${/^Create /.test(pv.title) ? 'Created' : flMsg('ui.gem.applied_to', null, "Applied to")} ${name}`;
}
const _AI_NAV_ACTIONS = ['open_record', 'open_list', 'open_view', 'open_package', 'compare', 'find_by_results', 'open_report', 'run_workflow'];

// Render one confirm card. ti/ai index back into _aiConversation[ti].actions[ai]
// so the apply/dismiss handlers can mutate the stored status and re-render.
function _aiActionCardHtml(ti, ai, a) {
  const pv = _aiActionPreview(a);
  const card = (html, cls) => `<div class="ai-msg ai-msg-ai"><div class="ai-action-card${cls || ''}">${html}</div></div>`;
  const save = title => `<button type="button" class="ai-act-quiet" onclick="wfCaptureFromChat(${ti},${ai})" title="${title}">${flMsg('ui.gem.save_wf', null, "Save as workflow")}</button>`;
  const dismiss = `<button type="button" class="ai-act-plain" onclick="aiDismissAction(${ti},${ai})">${flMsg('ui.test.dismiss', null, "Dismiss")}</button>`;
  const btns = (quiet, main) => `<div class="ai-act-btns">${quiet}<span class="ai-act-sp"></span>${main}</div>`;
  if (a.status === 'applied' && a.resultHtml != null) {
    // Analysis result — render the computed table + an optional Matrix link.
    const openBtn = a.openMatrix
      ? `<button class="btn btn-primary btn-sm" onclick="aiOpenAnalysisInMatrix(${ti},${ai})">${a.openMatrix.generate ? flMsg('ui.gem.open_gen', null, "Open in Generator") : flMsg('ui.gem.open_matrix', null, "Open in DOE Matrix")}</button>` : '';
    // Re-runnable: an applied analysis can be saved as a workflow step too.
    const saveAn = (typeof WF_ANALYSIS_ACTIONS !== 'undefined' && WF_ANALYSIS_ACTIONS.has(a.action)) ? save(flMsg('ui.gem.save_wf_analysis', null, "Save this analysis as a re-runnable workflow")) : '';
    return card(`<div class="ai-act-title">${esc(a.resultTitle || pv.title)}</div>
        <div class="ai-act-body">${a.resultHtml}</div>${openBtn || saveAn ? btns(saveAn, openBtn) : ''}`, ' ai-analysis-card');
  }
  if (a.status === 'applied') {
    const open = a.resultRoute ? `<a class="ai-act-link" onclick="aiNav('${a.resultRoute}','${a.resultId}');closeAiDrawer&&closeAiDrawer()">${esc(a.resultUid ? flMsg('ui.gem.open_pre', { p0: a.resultUid }, "Open {{p0}}") : flMsg('ui.cli.act_open', null, "Open"))}</a>` : '';
    return card(`<div class="ai-act-done"><span>${a.held ? flMsg('ui.gem.held_reason', null, "Saves once you give your reason for change") : esc(a.doneLabel || _aiDoneLabel(pv))}</span>${open}</div>`);
  }
  if (a.status === 'dismissed')
    return card(`<div class="ai-act-done ai-act-dismissed">${flMsg('ui.gem.dismissed_pre', null, "Dismissed:")} ${esc((pv.head && pv.head.name) || pv.title)}</div>`);
  if (pv.blocked && !pv.head) {
    // Nothing to apply and no record to show: the reason is the heading, with what to do under it.
    const cut = String(pv.blocked).split(' — ');
    const hint = cut.length > 1 ? cut.slice(1).join(', ') : /^Can't find/.test(pv.blocked) ? flMsg('ui.gem.check_name', null, "Check the name and ask again.") : '';
    return card(`<div class="ai-act-what">${esc(String(pv.title || '').replace(/^Create /, 'New '))}</div><div class="ai-act-title">${esc(cut[0].replace(/\.$/, ''))}</div>${hint ? `<div class="ai-act-note">${esc(hint.charAt(0).toUpperCase() + hint.slice(1))}</div>` : ''}`);
  }
  const rows = _aiActionRowsHtml(pv);
  const top = _aiActionHeadHtml(pv) + (rows ? `<div class="ai-act-body">${rows}</div>` : '');
  if (pv.blocked) return card(top + `<div class="ai-act-blocked">${esc(pv.blocked)}</div>`);
  if (_AI_NAV_ACTIONS.indexOf(a.action) !== -1) {
    // Navigation card — one tap opens the record / filtered list / compare
    // workspace in the main view; the chat stays docked (no closeAiDrawer).
    // No mutation → no apply. Short button label (uid / view) with the full
    // description as a hover title; the label truncates with an ellipsis
    // (ai-act-open class) so it never overflows the narrow chat panel.
    const [title, click, label] = a.action === 'open_record' ? [flMsg('ui.gem.open_pre', { p0: pv.openLabel }, "Open {{p0}}"), `aiNav('${pv.openRoute}','${pv.openId}','${pv.openTab || ''}')`, flMsg('ui.gem.open_pre', { p0: pv.openShort }, "Open {{p0}}")]
      : a.action === 'compare' ? [flMsg('ui.gem.compare_pre', { p0: pv.openListLabel }, "Compare {{p0}}"), `aiCompare(${ti},${ai})`, flMsg('ui.gem.compare_side', null, "Compare side by side")]
      : a.action === 'find_by_results' ? [flMsg('ui.gem.open_pre', { p0: pv.openListLabel }, "Open {{p0}}"), `aiFindByResults(${ti},${ai})`, flMsg('ui.cli.act_open', null, "Open")]
      : a.action === 'open_report' ? [flMsg('ui.gem.gen_pre', { p0: pv.openListLabel }, "Generate {{p0}}"), `aiOpenReport(${ti},${ai})`, flMsg('ui.rpt.btn_generate_report', null, "Generate report")]
      : a.action === 'open_view' ? [flMsg('ui.gem.open_pre', { p0: pv.openViewLabel }, "Open {{p0}}"), `aiOpenView(${ti},${ai})`, flMsg('ui.gem.open_pre', { p0: pv.openViewShort }, "Open {{p0}}")]
      : a.action === 'open_package' ? [flMsg('ui.gem.open_pre', { p0: pv.openPkgLabel }, "Open {{p0}}"), `aiOpenPackage(${ti},${ai})`, pv.openPkgShort]
      : a.action === 'run_workflow' ? [flMsg('ui.gem.run_pre', { p0: pv.wfName }, "Run {{p0}}"), `aiRunWorkflow(${ti},${ai})`, flMsg('ui.rpt.sec_run', null, "Run")]
      : [flMsg('ui.gem.show_pre', { p0: pv.openListLabel }, "Show {{p0}}"), `aiOpenList(${ti},${ai})`, flMsg('ui.gem.show_pre', { p0: pv.openListShort }, "Show {{p0}}")];
    // "Save as workflow" makes no sense on a run_workflow card (it already IS one).
    const saveWf = (a.action === 'run_workflow' || a.action === 'open_package') ? '' : save(flMsg('ui.gem.save_wf_action', null, "Save this action as a re-runnable workflow"));
    return card(top + btns(saveWf, `${dismiss}<button class="btn btn-primary btn-sm ai-act-open" title="${esc(title)}" onclick="${click}"><span class="ai-act-open-lbl">${esc(label)}</span></button>`));
  }
  // Pending write card. Offer "Save as workflow" for actions the workflow
  // engine can re-run (mutating steps are Pro-gated + confirmed at run time).
  const canCapture = (typeof WF_WRITE_ACTIONS !== 'undefined' && WF_WRITE_ACTIONS.has(a.action))
    || (typeof WF_ANALYSIS_ACTIONS !== 'undefined' && WF_ANALYSIS_ACTIONS.has(a.action));
  return card(top + btns(canCapture ? save(flMsg('ui.gem.save_this_change_as_a_re_runnable_workflow', null, "Save this change as a re-runnable workflow")) : '', `${dismiss}<button class="btn btn-primary btn-sm" onclick="aiApplyAction(${ti},${ai})">${_aiIsAnalysisAction(a.action) ? flMsg('ui.rpt.sec_run', null, "Run") : flMsg('ui.ingf.class_apply', null, "Apply")}</button>`));
}

// The assistant's refusal for a view-only member: Team has roles, Pro has Editor/Viewer (as js/viewer-gate.js says it).
function _aiViewOnlyMsg() {
  return Array.isArray(window.flMyCaps) ? flMsg('ui.gem.view_only_admin', null, "View-only access: ask a workspace admin for a role that can change this.")
    : flMsg('ui.gem.view_only_owner', null, "View-only access: ask the workspace owner to make you an Editor to change this.");
}

// Execute a proposed action through the EXISTING create/update functions, so the
// audit log, cloud-sync hook and Viewer gate all apply. Returns {ok, message,
// route?, id?, uid?}. A null return from a create/update fn means the Viewer gate
// blocked it (it already toasted) — we report it as such.
function _aiExecuteAction(a) {
  if (_aiIsAnalysisAction(a.action)) return _aiExecuteAnalysis(a);   // analysis gates on ai.analysis
  if (!_aiCanWrite()) { if (typeof proUpsell === 'function') proUpsell('ai.write'); return { ok: false, message: flMsg('ui.gem.pro_write', null, "AI write is a Pro feature.") }; }
  const f = a.fields || {};
  try {
    if (a.action === 'create_ingredient') {
      if (!f.name) return { ok: false, message: flMsg('ui.gem.missing_name', null, "Missing required field: name.") };
      const rec = createIngredient(Object.assign({ name: f.name }, _aiPickIngredientFields(f)));
      if (!rec) return { ok: false, message: _aiViewOnlyMsg() };
      return { ok: true, message: `Created ${rec.uid}${rec.name ? ' · ' + rec.name : ''}`, route: 'ingredient-detail', id: rec.id, uid: rec.uid };
    }
    if (a.action === 'update_ingredient') {
      const t = _aiResolveIngredient(f.target || f.ingredient || f.uid || f.name);
      if (!t) return { ok: false, message: flMsg('ui.gem.no_ing', null, "Can't find that ingredient.") };
      const data = _aiPickIngredientFields(f);
      if (!Object.keys(data).length) return { ok: false, message: flMsg('ui.gem.no_fields', null, "No fields to update.") };
      const rec = updateIngredient(t.id, data);
      if (!rec) return { ok: false, message: _aiViewOnlyMsg() };
      return { ok: true, message: `Updated ${rec.uid}`, route: 'ingredient-detail', id: rec.id, uid: rec.uid };
    }
    if (a.action === 'create_project') {
      if (!f.name) return { ok: false, message: flMsg('ui.gem.missing_name', null, "Missing required field: name.") };
      const data = { name: f.name };
      if (f.status) data.status = f.status;
      if (f.description) data.description = f.description;
      const rec = createProject(data);
      if (!rec) return { ok: false, message: _aiViewOnlyMsg() };
      return { ok: true, message: `Created ${rec.uid}${rec.name ? ' · ' + rec.name : ''}`, route: 'project-detail', id: rec.id, uid: rec.uid };
    }
    if (a.action === 'create_formula') {
      if (!f.name) return { ok: false, message: flMsg('ui.gem.missing_name', null, "Missing required field: name.") };
      const comp = [], unresolved = [];
      (Array.isArray(f.composition) ? f.composition : []).forEach(row => {
        const ing = _aiResolveIngredient(row.ingredient);
        if (!ing) { unresolved.push(row.ingredient || '?'); return; }
        comp.push({ ingredientId: ing.id, amount: Number(row.amount), unit: row.unit || '' });
      });
      if (!comp.length) return { ok: false, message: flMsg('ui.gem.formula_comp', null, "A formula needs at least one resolvable composition row.") };
      if (unresolved.length) return { ok: false, message: `Unknown ingredient(s): ${unresolved.join(', ')}.` };
      const data = { name: f.name, status: f.status || 'Draft', composition: comp };
      const p = _aiResolveProject(f.project); if (p) data.projectId = p.id;
      const rec = createFormulation(data);
      if (!rec) return { ok: false, message: _aiViewOnlyMsg() };
      return { ok: true, message: `Created ${rec.uid}${rec.name ? ' · ' + rec.name : ''}`, route: 'formulation-detail', id: rec.id, uid: rec.uid };
    }
    if (a.action === 'create_batch') {
      if (typeof createBatch !== 'function') return { ok: false, message: flMsg('ui.gem.batches_are_unavailable', null, "Batches are unavailable.") };
      const r = _aiResolveRecord('formula', f.formula || f.formulation || f.target || f.uid || f.name);
      if (!r) return { ok: false, message: `Can't find that formula — a batch is made of a formula.` };
      const data = { formulationId: r.rec.id, status: f.status || 'Planned' };
      if (f.targetQuantity != null && f.targetQuantity !== '' && isFinite(Number(f.targetQuantity))) { data.targetQuantity = Number(f.targetQuantity); data.unit = f.unit || 'kg'; }
      else if (f.unit) data.unit = String(f.unit);
      if (f.description) data.description = String(f.description);
      if (f.preparedBy) data.preparedBy = String(f.preparedBy);
      if (f.notes) data.notes = String(f.notes);
      const rec = createBatch(data);
      if (!rec) return { ok: false, message: _aiViewOnlyMsg() };
      const inv = _aiApplyBatchInventory(rec);   // consumes stock if created In Progress/Completed
      return { ok: true, message: `Created batch ${rec.uid} of ${r.rec.uid}${r.rec.name ? ' · ' + r.rec.name : ''}${inv}`, route: 'batch-detail', id: rec.id, uid: rec.uid };
    }
    if (a.action === 'blend_batches') {
      if (typeof createBatch !== 'function' || typeof _computeBatchBlendComposition !== 'function') return { ok: false, message: flMsg('ui.gem.batch_blending_is_unavailable', null, "Batch blending is unavailable.") };
      const comps = Array.isArray(f.components) ? f.components : [];
      const rows = [], unresolved = [];
      comps.forEach(c => {
        const p = _aiResolveBlendParent(c.batch || c.sample || c.target || c.uid);
        if (!p) { unresolved.push(c.batch || c.sample || '?'); return; }
        rows.push(p.kind === 'sample'
          ? { sampleId: p.rec.id, amount: Number(c.amount), unit: c.unit || 'g' }
          : { batchId: p.rec.id, amount: Number(c.amount), unit: c.unit || 'g' });
      });
      if (unresolved.length) return { ok: false, message: `Unknown batch/sample(es): ${unresolved.join(', ')}.` };
      const blend = _computeBatchBlendComposition(rows);
      if (!blend.ok) return { ok: false, message: blend.reason };
      // Blend = createBatch DIRECT (no consumption flow): the parents'
      // raw materials were already deducted, so re-deducting would double-count.
      const data = {
        formulationId: '', ...(typeof flBlendFormulaOf === 'function' ? flBlendFormulaOf(rows) : null), status: f.status || 'Completed',
        targetQuantity: blend.totalAmt, unit: blend.totalUnit,
        // Preserve each parent's kind in the lineage: samples carry
        // sampleId, batches carry batchId (matches the manual blend save).
        sourceBlend: rows.map(r => r.sampleId
          ? { sampleId: r.sampleId, amount: r.amount, unit: r.unit }
          : { batchId: r.batchId, amount: r.amount, unit: r.unit }),
        actualComposition: blend.composition,
      };
      if (f.process) data.process = String(f.process);
      if (f.description) data.description = String(f.description);
      if (f.notes) data.notes = String(f.notes);
      if (f.preparedBy) data.preparedBy = String(f.preparedBy);
      const rec = createBatch(data);
      if (!rec) return { ok: false, message: _aiViewOnlyMsg() };
      return { ok: true, message: `Blended ${rows.length} parents → ${rec.uid} (${+blend.totalAmt.toFixed(2)} ${blend.totalUnit})`, route: 'batch-detail', id: rec.id, uid: rec.uid };
    }
    if (a.action === 'move_to_location') {
      if (typeof flLocMoveItems !== 'function') return { ok: false, message: flMsg('ui.gem.locations_are_unavailable', null, "Locations are unavailable.") };
      const r = _aiLocMoveItems(f);
      if (r.missing.length) return { ok: false, message: `Can't find ${r.missing.join(', ')}.` };
      if (!r.items.length) return { ok: false, message: flMsg('ui.loc.nothing_to_move', null, "Nothing to move.") };
      const to = flLocNorm(f.to);
      const n = flLocMoveItems(r.items.map(i => ({ kind: i.kind, id: i.id })), to, { note: f.note ? String(f.note) : '' });
      return { ok: true, message: `Moved ${n} item${n === 1 ? '' : 's'} to ${to || flMsg('ui.gem.no_location', null, "no location")}.`, route: 'location-detail', id: to };
    }
    if (a.action === 'register_blend_as_formula') {
      if (typeof createFormulation !== 'function' || typeof _buildBlendFormulaComposition !== 'function') return { ok: false, message: flMsg('ui.gem.blend_registration_is_unavailable', null, "Blend registration is unavailable.") };
      const br = _aiResolveRecord('batch', f.batch || f.target || f.uid);
      if (!br) return { ok: false, message: `Can't find batch "${f.batch || ''}".` };
      const batch = br.rec;
      if (!Array.isArray(batch.sourceBlend) || !batch.sourceBlend.length) return { ok: false, message: `${batch.uid} isn't a blend batch — only blends can be registered as a formula.` };
      const mode = (f.mode === 'preserve') ? 'preserve' : 'snapshot';
      const built = _buildBlendFormulaComposition(batch, mode);
      if (!built.ok) return { ok: false, message: built.reason };
      const pr = (f.project) ? _aiResolveProject(f.project) : null;
      const name = (f.name && String(f.name).trim()) ||
        (batch.description ? `Blend formula — ${String(batch.description).slice(0, 60)}` : `Blend formula from ${batch.uid || batch.id}`);
      const rec = createFormulation({
        name,
        projectId: pr ? pr.id : '',
        status: 'Draft',
        composition: built.composition,
        description: `Registered from blend batch ${batch.uid || batch.id}${mode === 'preserve' ? flMsg('ui.gem.sub_formula_structure_preserved', null, " (sub-formula structure preserved)") : flMsg('ui.gem.composition_snapshot', null, " (composition snapshot)")}.`,
      });
      if (!rec) return { ok: false, message: _aiViewOnlyMsg() };
      if (typeof updateBatch === 'function') updateBatch(batch.id, { formulationId: rec.id });
      return { ok: true, message: `Registered ${batch.uid} blend as formula ${rec.uid} (${mode}) and linked it back.`, route: 'formulation-detail', id: rec.id, uid: rec.uid };
    }
    if (a.action === 'create_sample') {
      if (typeof createSample !== 'function') return { ok: false, message: flMsg('ui.gem.samples_are_unavailable', null, "Samples are unavailable.") };
      const fr = _aiResolveRecord('formula', f.formula || f.formulation || f.name);
      const br = f.batch ? _aiResolveRecord('batch', f.batch) : null;
      if (!fr && !br) return { ok: false, message: `A sample needs a formula (or batch) — couldn't find one.` };
      const data = { status: f.status || 'Prepared' };
      if (fr) data.formulationId = fr.rec.id;
      if (br) { data.batchId = br.rec.id; if (!data.formulationId && br.rec.formulationId) data.formulationId = br.rec.formulationId; }
      if (f.name) data.name = String(f.name);
      const qty = f.quantity != null ? f.quantity : f.targetQuantity;
      if (qty != null && qty !== '' && isFinite(Number(qty))) { data.quantity = Number(qty); data.unit = f.unit || 'g'; }
      else if (f.unit) data.unit = String(f.unit);
      if (f.preparedBy) data.preparedBy = String(f.preparedBy);
      if (f.storageLocation) data.storageLocation = String(f.storageLocation);
      if (f.notes) data.notes = String(f.notes);
      const rec = createSample(data);
      if (!rec) return { ok: false, message: _aiViewOnlyMsg() };
      return { ok: true, message: `Created sample ${rec.uid}`, route: 'sample-detail', id: rec.id, uid: rec.uid };
    }
    if (a.action === 'create_test_report') {
      if (typeof createTestResult !== 'function') return { ok: false, message: flMsg('ui.gem.test_reports_are_unavailable', null, "Test reports are unavailable.") };
      const sr = _aiResolveRecord('sample', f.sample || f.target || f.uid);
      if (!sr) return { ok: false, message: `Can't find that sample — a test report is run on a sample.` };
      const measurements = (Array.isArray(f.measurements) ? f.measurements : []).map(_aiPickMeasurement).filter(m => m.parameter);
      if (!measurements.length && !f.allowEmpty) return { ok: false, message: flMsg('ui.gem.report_need_meas', null, "A test report needs at least one measurement — give one (e.g. pH 4.2), or create it empty and add them later.") };
      const data = { sampleId: sr.rec.id, measurements };
      if (f.reportName) data.reportName = String(f.reportName);
      if (f.performedBy) data.performedBy = String(f.performedBy);
      if (f.lab) data.lab = String(f.lab);
      if (f.testDate) data.testDate = String(f.testDate);
      if (f.notes) data.notes = String(f.notes);
      const rec = createTestResult(data);
      if (!rec) return { ok: false, message: _aiViewOnlyMsg() };
      const msg = measurements.length
        ? `Created test report ${rec.uid} on ${sr.rec.uid} (${measurements.length} measurement${measurements.length > 1 ? 's' : ''})`
        : `Created empty test report ${rec.uid} on ${sr.rec.uid} — open it to add measurements`;
      return { ok: true, message: msg, route: 'test-detail', id: rec.id, uid: rec.uid };
    }
    if (_AI_UPDATE_SPECS[a.action]) {
      const cfg = _AI_UPDATE_SPECS[a.action];
      const r = _aiResolveRecord(cfg.type, f.target || f.uid || f.name || f[cfg.type]);
      if (!r) return { ok: false, message: `Can't find that ${cfg.label}.` };
      const data = _aiPickUpdate(f, cfg.spec);
      if (cfg.proj && f.project) { const p = _aiResolveProject(f.project); if (p) data.projectId = p.id; }
      if (!Object.keys(data).length) return { ok: false, message: flMsg('ui.gem.no_fields', null, "No fields to update.") };
      const fn = (typeof window !== 'undefined') ? window[cfg.fnName] : null;
      if (typeof fn !== 'function') return { ok: false, message: `Can't update that ${cfg.label} right now.` };
      const rec = fn(r.rec.id, data);
      if (!rec) return _aiHeldForReason(cfg.label, r.rec, cfg.route) || { ok: false, message: _aiViewOnlyMsg() };
      // Batch status drives stock: deduct on becoming active, reverse on Cancelled/Failed.
      const inv = (a.action === 'update_batch' && data.status) ? _aiApplyBatchInventory(rec) : '';
      return { ok: true, message: `Updated ${cfg.label} ${rec.uid}${inv}`, route: cfg.route, id: rec.id, uid: rec.uid };
    }
    if (a.action === 'update_test_report') {
      if (typeof updateTestResult !== 'function') return { ok: false, message: flMsg('ui.gem.test_reports_are_unavailable_2', null, "Test reports are unavailable.") };
      const r = _aiResolveRecord('test', f.target || f.test || f.report || f.uid);
      if (!r) return { ok: false, message: flMsg('ui.gem.no_report', null, "Can't find that test report.") };
      const data = _aiPickUpdate(f, [['reportName'], ['performedBy'], ['lab'], ['testDate'], ['notes']]);
      const add = (Array.isArray(f.addMeasurements) ? f.addMeasurements : Array.isArray(f.measurements) ? f.measurements : []).map(_aiPickMeasurement).filter(m => m.parameter);
      if (add.length) data.measurements = [...(r.rec.measurements || []), ...add];
      if (!Object.keys(data).length) return { ok: false, message: 'Nothing to update — give fields or measurements.' };
      const rec = updateTestResult(r.rec.id, data);
      if (!rec) return _aiHeldForReason(flMsg('ui.test.test_report_lc', null, "Test report"), r.rec, 'test-detail') || { ok: false, message: _aiViewOnlyMsg() };
      return { ok: true, message: `Updated test report ${rec.uid}${add.length ? ` (+${add.length} measurement${add.length > 1 ? 's' : ''})` : ''}`, route: 'test-detail', id: rec.id, uid: rec.uid };
    }
    if (a.action === 'add_formula_steps') {
      const r = _aiResolveRecord('formula', f.formula || f.target || f.uid || f.name);
      if (!r) return { ok: false, message: flMsg('ui.gem.no_formula', null, "Can't find that formula.") };
      const incoming = (Array.isArray(f.steps) ? f.steps : []).map(_aiPickStepFields).filter(s => s.description);
      if (!incoming.length) return { ok: false, message: flMsg('ui.gem.no_steps', null, "No steps with a description to add.") };
      const steps = [...(r.rec.steps || []), ...incoming];
      const rec = updateFormulation(r.rec.id, { steps });
      if (!rec) return _aiHeldForReason('Formula', r.rec, 'formulation-detail') || { ok: false, message: _aiViewOnlyMsg() };
      return { ok: true, message: `Added ${incoming.length} step${incoming.length > 1 ? 's' : ''} to ${rec.uid}`, route: 'formulation-detail', id: rec.id, uid: rec.uid };
    }
    if (a.action === 'create_step_preset') {
      if (!f.name) return { ok: false, message: flMsg('ui.gem.missing_name', null, "Missing required field: name.") };
      if (typeof createProcedureTemplate !== 'function') return { ok: false, message: flMsg('ui.gem.step_presets_are_unavailable', null, "Step presets are unavailable.") };
      const data = _aiPickStepFields(f);
      if (!data.description) return { ok: false, message: flMsg('ui.gem.preset_desc', null, "A step preset needs a description.") };
      data.name = String(f.name).trim();
      const rec = createProcedureTemplate(data);
      if (!rec) return { ok: false, message: _aiViewOnlyMsg() };
      return { ok: true, message: `Created step preset "${rec.name}"`, route: 'procedure-templates', id: rec.id, uid: rec.uid };
    }
    if (a.action === 'estimate_missing_costs') {
      const t = _aiMissingCostEstimates();
      if (!t.matched.length) return { ok: false, message: t.missingCount ? `No estimate-table match for the ${t.missingCount} cost-less ingredient(s).` : flMsg('ui.gem.every_ingredient_already_has_a_cost_2', null, "Every ingredient already has a cost.") };
      let n = 0;
      for (const m of t.matched) {
        const rec = updateIngredient(m.id, { cost: { value: m.value, currency: 'USD', unit: m.unit, source: 'estimate' } });
        if (rec === null) return { ok: false, message: _aiViewOnlyMsg() };
        if (rec) n++;
      }
      return { ok: true, message: `Estimated cost on ${n} ingredient${n > 1 ? 's' : ''} (verify against your vendors)`, route: 'ingredients' };
    }
    return { ok: false, message: flMsg('ui.gem.bad_action', { p0: a.action }, 'Unsupported action "{{p0}}".') };
  } catch (e) {
    console.warn('[AI write] execute failed', e);
    return { ok: false, message: e && e.message ? e.message : flMsg('ui.gem.apply_failed', null, "Could not apply the change.") };
  }
}

// Team with Part 11 controls (3C-6a): saving approved work waits for the person's own "Reason for change" (the
// prompt-modal dialog; the assistant never writes that reason), and the save returns nothing meanwhile. Say it's
// waiting, not that it failed: the change lands once they answer (Team session, 23 Oct).
function _aiHeldForReason(label, rec, route) {
  if (typeof document === 'undefined' || !document.getElementById('prompt-modal-backdrop') || !rec) return null;
  return { ok: true, held: true, message: `${label} ${rec.uid || ''} saves once you give your reason for change.`, route, id: rec.id, uid: rec.uid };
}
function aiApplyAction(ti, ai) {
  const turn = _aiConversation[ti]; if (!turn || !turn.actions) return;
  const a = turn.actions[ai]; if (!a || a.status !== 'pending') return;
  // Marked in the trail (18 Nov: FORM-0050 read "Created by Dan Liu", nothing said the assistant made it). Same mechanism
  // as a workflow run: the local entry says "· via the AI assistant" and the server's trail row carries it (0247).
  let done = ''; try { done = _aiDoneLabel(_aiActionPreview(a)); } catch (_) {}
  const res = typeof flAuditVia === 'function' ? flAuditVia('the AI assistant', () => _aiExecuteAction(a)) : _aiExecuteAction(a);
  if (!res.ok) { showGeminiMsg('⚠ ' + (res.message || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.call.76e79bd1c7", { defaultValue: "Could not apply." }) : ('Could not apply.'))), true); return; }
  a.status = 'applied'; a.resultUid = res.uid; a.resultRoute = res.route; a.resultId = res.id; a.held = !!res.held; a.doneLabel = done;
  // Analysis actions return a computed result to render in-thread instead of a
  // record link, plus an optional "open in the DOE Matrix" target.
  a.resultHtml = res.resultHtml; a.resultTitle = res.resultTitle; a.openMatrix = res.openMatrix;
  _aiRenderThread();
  if (typeof toast === 'function') toast(res.held ? res.message : '✓ ' + res.message);
}

function aiDismissAction(ti, ai) {
  const turn = _aiConversation[ti]; if (!turn || !turn.actions) return;
  const a = turn.actions[ai]; if (!a || a.status !== 'pending') return;
  a.status = 'dismissed';
  _aiRenderThread();
}

// ============================================================
// AI ↔ ANALYSIS BRIDGE  (Pro: ai.analysis)
// ============================================================
// Lets the assistant DRIVE the analysis engine, not just read data. The AI
// proposes a `formlab-action` of kind run_correlation / fit_model; on Apply we
// build a formulas×variables numeric matrix and call the PURE stats primitives
// in assembler-stats.js (_statPearson / _statMultiRegression), render the result
// in the thread, LOG it so the next turn can interpret it, and offer to open the
// full picture in the DOE Matrix. Variables are named: an ingredient (wt%), a
// theoretical parameter, or a measured test parameter (mean across the formula's
// tests).
function _aiCanAnalyze() {
  return typeof hasFeature === 'function' && hasFeature('ai.analysis');
}
const _AI_ANALYSIS_ACTIONS = ['run_correlation', 'fit_model', 'find_optimum', 'suggest_experiments', 'recommend_design'];
function _aiIsAnalysisAction(name) { return _AI_ANALYSIS_ACTIONS.indexOf(name) !== -1; }

// Recent computed results, fed back into the system prompt so the AI can
// interpret the numbers on the user's NEXT turn (no immediate, extra API call).
let _aiAnalysisResults = [];
function _aiLogAnalysis(txt) { _aiAnalysisResults.push(txt); if (_aiAnalysisResults.length > 8) _aiAnalysisResults = _aiAnalysisResults.slice(-8); }
function _aiAnalysisResultsSection() {
  if (!_aiAnalysisResults.length) return '';
  return `\nRECENT ANALYSIS RESULTS (you computed these for the user — reference/interpret them when relevant):\n` +
    _aiAnalysisResults.slice(-4).map((r, i) => `[${i + 1}] ${r}`).join('\n');
}

function _aiAnalyzePromptSection(query = _aiCurrentQuery) {
  if (!_aiCanAnalyze()) return '';
  if (!_aiPromptHas(query, 'correlat', 'driver', 'drive', 'affect', 'influence', 'model', 'fit', 'regress', 'optim', 'best', 'maximi', 'minimi', 'suggest', 'next experiment', 'recommend', 'doe', 'design', 'experiment', 'anova', 'surface', 'gaussian', 'scheff', 'd-optimal', 'simplex', 'factorial', 'box-behnken', 'mixture', 'factor')) return '';
  return `
MODELS IN THE DESIGNER: the user can fit either a POLYNOMIAL (linear / quadratic / quadratic + interactions) or a **Gaussian process**. A Gaussian process is a model, not a design method: it assumes only smoothness rather than a fixed equation, its uncertainty grows away from the data, and it has **no coefficients and no p-values** — never report any for it. Judge it by leave-one-out CV R², and describe influence via each input's effect across its range or its lengthscale (short lengthscale = influential). A polynomial remains the better choice at typical DOE sizes and is the one that yields a defensible coefficient table.

ANALYSIS CAPABILITY (this user is on Pro): you may RUN analyses on the data. When the user asks to correlate variables, find what drives a property, or fit/model a response, reply with one short sentence then a fenced \`formlab-action\` block with a SINGLE JSON object. The user clicks Apply to run it — never invent the numbers; wait for the computed result. Variables are referenced by name: an ingredient name (its composition wt%), a theoretical-parameter name, or a measured test-parameter name. Actions:
- {"action":"run_correlation","fields":{"formulas":["<UID or name>", ...],"variables":["<var>","<var>", ...]}}  — pairwise correlation across the variables over the listed formulas (omit "formulas" to use all).
- {"action":"fit_model","fields":{"formulas":[...],"inputs":["<var>", ...],"output":"<var>","model":"linear|quadratic"}}  — fit output ~ inputs and report R² + the strongest drivers.
- {"action":"find_optimum","fields":{"formulas":[...],"inputs":["<var>", ...],"targets":[{"output":"<var>","goal":"max|min|target|range","value":<n optional>,"low":<n>,"high":<n>}],"model":"linear|quadratic"}}  — fit each target output ~ inputs, then search for the input recipe that best meets the targets ("target" needs value; "range" needs low+high).
- {"action":"suggest_experiments","fields":{"formulas":[...],"inputs":["<var>", ...],"output":"<var>","goal":"max|min|target|range","value":<n optional>,"count":5,"model":"linear|quadratic"}}  — rank the most informative next experiments (active learning) for improving the output.
- {"action":"recommend_design","fields":{"formulas":[...],"factors":["<ingredient>" or {"name":"<ingredient>","low":<n>,"high":<n>}, ...],"centerPoints":<n, optional>,"project":"<PROJ-#### or name, optional>","design":"<full|pb|ccd|bbd|lhs|simplex|dopt, optional: only when the user names a design>","goal":"screen|optimize|explore","budget":<max runs, optional>,"base":"<formula UID or name, optional>","mixture":<true|false, optional: set it when the generator context says Mixture mode is on or off>}}  — recommend WHICH DOE design to GENERATE (and pre-fill it). When the user states a range for a factor, give that factor as {name, low, high} (never drop their numbers); when they ask for center points, set centerPoints; when they name a design ("full factorial", "Box-Behnken"…), set design to it; when the design is for a project, set project so the runs are filed there. Use this when the user asks "what design should I run", "how should I set up a DOE", "design an experiment to optimize/screen X". A design PRODUCES data, so it is chosen from goal + #factors + budget + structure (is it a mixture?), NOT from response values — never claim you optimized the design against results. Map intent: "screen / find which factors matter" → goal=screen; "optimize / find the best / maximize" → goal=optimize; "explore / map the space" → goal=explore. Set "base" when the user varies a few ingredients OF an existing formula ("on my shampoo base", "starting from FRM-012"): the rest of that recipe stays at its amounts and its balance (usually water) fills each run to 100% — never list the water/solvent as a factor then. "factors" are the ingredient names to vary (exact names from the data). "budget" is any stated run cap. The recommender can return a **D-optimal** design (Pro): it is the one type that places runs INSIDE a constrained region rather than generating a box and discarding violations, and it is also the right answer for a fixed run budget no classical design fits. Never claim a D-efficiency figure yourself — it is computed at generation time. For a CONSTRAINED MIXTURE (components sum to 100% AND there are rules) the recommender returns D-optimal with a **Scheffé** model, which is the correct form for a blend: no intercept and no pure squares, because components summing to a constant make those terms inestimable. An unconstrained mixture still gets Simplex-Lattice. Never describe a mixture design's coefficients as factor effects — they are blend effects. The design, model, run count and adequacy (Strong / Adequate / Saturated / Under-determined, terms, runs left for error) all come from TTLab's design engine and are shown on the result card and in RECENT ANALYSIS RESULTS: quote those, and never state a different design, model, run count, minimum or term count of your own. If you think another design would serve better, say so as a suggestion and leave the numbers to the engine.
"formulas" scopes which formulas to analyse: each entry is a formula UID/name OR a PROJECT UID/name (expands to that project's formulas). **When the user names a project or subset ("across the X project", "for the Y formulas"), you MUST set "formulas":["X"] to that name — do NOT analyse all formulas.** Scoping matters: mixing projects pulls in unrelated response columns and breaks the fit. Only OMIT "formulas" (= all) when the user names no subset (and never list every formula by hand).
Rules: give 2+ variables for a correlation; 1+ inputs and exactly one output for a fit; 1+ inputs and 1+ targets for an optimum. Use exact ingredient / parameter names from the data below. Only emit an action when the user asks for an analysis.
Mapping a request to fields: in "fit/model <Y> from/using <X1>, <X2>" (or "what drives <Y>"), <Y> is the OUTPUT (the response to predict) and <X1>,<X2> are the INPUTS (factors). "for <Y>" also makes <Y> the output. NEVER leave "output" empty when the user named a property to model — that property IS the output. For an optimum, the property to maximise/minimise/hit goes in "targets[].output".
CRITICAL — use the EXACT ingredient / parameter names as written in the data below, never abbreviations or chemical formulae: write "Titanium Dioxide (R-706)" not "TiO2", "Sodium Chloride" not "NaCl". An abbreviation that isn't in the data will fail to resolve.
Example — user: "fit a model for Gloss from TiO2 and binder" (mapping abbreviations to the real names in the data) →
\`\`\`formlab-action
{"action":"fit_model","fields":{"inputs":["Titanium Dioxide (R-706)","Acrylic Latex Binder"],"output":"Gloss @60° (GU)","model":"linear"}}
\`\`\``;
}

// Resolve refs → formula objects. A ref may be a formula (uid or name) OR a
// PROJECT (uid or name), in which case it expands to that project's formulas —
// the assistant naturally says "across the X project". Empty list → all (capped).
function _aiResolveFormulas(refs) {
  const all = db.formulations || [];
  if (!Array.isArray(refs) || !refs.length) return all.slice(0, 500);
  const out = [];
  const add = (f) => { if (f && out.indexOf(f) === -1) out.push(f); };
  refs.forEach(r => {
    const s = String(r == null ? '' : r).trim(); if (!s) return;
    const U = s.toUpperCase(), L = s.toLowerCase();
    const f = all.find(x => (x.uid || '').toUpperCase() === U) || all.find(x => (x.name || '').trim().toLowerCase() === L);
    if (f) { add(f); return; }
    const proj = (db.projects || []).find(p => (p.uid || '').toUpperCase() === U || (p.name || '').trim().toLowerCase() === L);
    if (proj) all.forEach(x => { if (x.projectId === proj.id) add(x); });
  });
  return out;
}

// Resolve the formula scope + a human label + a block reason (when refs were
// given but matched nothing) — shared by the analysis-action previews.
function _aiFormulaScope(refs) {
  const formulas = _aiResolveFormulas(refs);
  const specified = Array.isArray(refs) && refs.length;
  const label = !specified ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.var.46664385bb", { defaultValue: "all ({{p0}})", p0: formulas.length }) : (`all (${formulas.length})`))
    : formulas.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.var.d4ff6ba31a", { defaultValue: "{{p0}} selected", p0: formulas.length }) : (`${formulas.length} selected`))
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.var.6da8181100", { defaultValue: "none matched" }) : (`none matched`));
  const scopeBlocked = (specified && !formulas.length)
    ? `Couldn't match those formula/project names — fix them, or omit "formulas" to use all.` : null;
  return { formulas, label, scopeBlocked };
}

// Resolve a variable name → { kind, label, value(formula)->number|null } or null
// if it matches no ingredient / theoretical param / measured param.
function _aiResolveVariable(name, formulas) {
  const raw = String(name == null ? '' : name).trim(); if (!raw) return null;
  let r = _aiResolveVariableExact(raw, formulas);
  if (!r) {
    // Tolerate a trailing "(unit)" the AI may copy from a column label, e.g.
    // "Gloss @60° (GU)" → the measured parameter "Gloss @60°". Strip ONE trailing
    // paren group and retry — but only as a FALLBACK, so names that legitimately
    // end in parens (the ingredient "Titanium Dioxide (R-706)") still resolve via
    // the exact pass first.
    const stripped = raw.replace(/\s*\([^()]*\)\s*$/, '').trim();
    if (stripped && stripped !== raw) r = _aiResolveVariableExact(stripped, formulas);
  }
  return r;
}
function _aiResolveVariableExact(name, formulas) {
  const s = String(name == null ? '' : name).trim(); if (!s) return null;
  const lower = s.toLowerCase();
  const ing = (db.ingredients || []).find(i => (i.name || '').trim().toLowerCase() === lower);
  if (ing && typeof _asmIngredientMap === 'function') {
    return { kind: 'ingredient', ingId: ing.id, label: ing.name + ' (wt%)', value: f => { const v = _asmIngredientMap(f).get(ing.id); return (v == null) ? null : Number(v); } };
  }
  const hasTheo = formulas.some(f => (f.theoreticalParameters || []).some(p => (p.name || '').trim().toLowerCase() === lower));
  if (hasTheo && typeof _tpEvaluateAll === 'function' && typeof _tpBuildRows === 'function') {
    return { kind: 'theoretical', label: s, value: f => {
      const params = (typeof _tpEffectiveParams === 'function') ? _tpEffectiveParams('formulation', f) : (f.theoreticalParameters || []);
      const hit = params.find(p => (p.name || '').trim().toLowerCase() === lower);
      if (!hit) return null;
      const comp = (typeof _tpEffectiveComposition === 'function') ? (_tpEffectiveComposition('formulation', f).rows || []) : (f.composition || []);
      const r = _tpEvaluateAll(params, _tpBuildRows(comp))[hit.id];
      return (r && !r.error && Number.isFinite(r.value)) ? r.value : null;
    } };
  }
  const measExists = (db.testResults || []).some(t => (t.measurements || []).some(m => (m.parameter || '').trim().toLowerCase() === lower));
  if (measExists) {
    return { kind: 'measured', label: s + ' (measured)', value: f => {
      const sampleIds = (db.samples || []).filter(sm => sm.formulationId === f.id).map(sm => sm.id);
      if (!sampleIds.length) return null;
      // The parameter's plain-name readings (13q): no run condition when there
      // are any, the mean of their test-date means (_resultArms) — the DOE
      // Matrix's number. It averaged every reading, 25 °C and 40 °C together.
      const tests = (db.testResults || []).filter(t => sampleIds.indexOf(t.sampleId) !== -1);
      if (typeof _resultArms === 'function') {
        let arms = null;
        _resultArms(tests).forEach((list, name) => { if (!arms && name.toLowerCase() === lower) arms = list; });
        return arms && arms[0] && Number.isFinite(arms[0].mean) ? arms[0].mean : null;
      }
      const vals = [];
      tests.forEach(t => (t.measurements || []).forEach(m => { if ((m.parameter || '').trim().toLowerCase() === lower) { const n = (typeof flMeasNum === 'function') ? flMeasNum(m).value : parseFloat(m.value); if (Number.isFinite(n)) vals.push(n); } }));
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
    } };
  }
  return null;
}

// Pairwise Pearson correlation across the named variables.
function _aiRunCorrelation(formulas, varNames) {
  const names = Array.isArray(varNames) ? varNames : [];
  const specs = names.map(n => _aiResolveVariable(n, formulas));
  const unknown = names.filter((n, i) => !specs[i]);
  if (unknown.length) return { ok: false, message: `Unknown variable(s): ${unknown.join(', ')}.` };
  const good = specs.filter(Boolean);
  if (good.length < 2) return { ok: false, message: flMsg('ui.gem.name_at_least_2_known_variables_to_correlate', null, "Name at least 2 known variables to correlate.") };
  const rows = formulas.map(f => good.map(s => { try { return s.value(f); } catch (_) { return null; } }));
  const pairs = [];
  for (let i = 0; i < good.length; i++) for (let j = i + 1; j < good.length; j++) {
    const xs = [], ys = [];
    rows.forEach(r => { const a = r[i], b = r[j]; if (Number.isFinite(a) && Number.isFinite(b)) { xs.push(a); ys.push(b); } });
    if (xs.length >= 3 && typeof _statPearson === 'function') {
      const res = _statPearson(xs, ys);
      if (res && Number.isFinite(res.r)) pairs.push({ a: good[i].label, b: good[j].label, r: res.r, n: res.n });
    }
  }
  if (!pairs.length) return { ok: false, message: flMsg('ui.gem.not_enough_overlapping_numeric_data_need_3_formulas', null, "Not enough overlapping numeric data (need ≥3 formulas with values for each pair).") };
  pairs.sort((x, y) => Math.abs(y.r) - Math.abs(x.r));
  return { ok: true, pairs };
}

// Fit output ~ inputs via OLS (linear or quadratic).
function _aiRunFit(formulas, inputNames, outputName, modelType) {
  const ins = Array.isArray(inputNames) ? inputNames : [];
  const inSpecs = ins.map(n => _aiResolveVariable(n, formulas));
  if (inSpecs.some(s => !s)) return { ok: false, message: `Unknown input(s): ${ins.filter((n, i) => !inSpecs[i]).join(', ')}.` };
  if (!inSpecs.length) return { ok: false, message: flMsg('ui.gem.name_at_least_1_input_variable_2', null, "Name at least 1 input variable.") };
  const outSpec = _aiResolveVariable(outputName, formulas);
  if (!outSpec) return { ok: false, message: `Unknown output variable "${outputName || ''}".` };
  const X = [], y = [];
  formulas.forEach(f => {
    const xr = inSpecs.map(s => { try { return s.value(f); } catch (_) { return null; } });
    const yv = (() => { try { return outSpec.value(f); } catch (_) { return null; } })();
    if (xr.every(Number.isFinite) && Number.isFinite(yv)) { X.push(xr); y.push(yv); }
  });
  if (y.length < inSpecs.length + 2) return { ok: false, message: `Only ${y.length} formula(s) have complete data — need at least ${inSpecs.length + 2} to fit ${inSpecs.length} input(s).` };
  if (typeof _statMultiRegression !== 'function') return { ok: false, message: flMsg('ui.gem.regression_engine_unavailable', null, "Regression engine unavailable.") };
  const mt = (modelType === 'quadratic') ? 'quadratic' : 'linear';
  const model = _statMultiRegression(X, y, mt);
  if (!model) return { ok: false, message: flMsg('ui.gem.model_fit_failed_degenerate_or_collinear_data', null, "Model fit failed (degenerate or collinear data).") };
  const inLabels = inSpecs.map(s => s.label);
  const termLabel = (t) => {
    if (!t || t.kind === 'intercept') return null;
    if (t.kind === 'linear') return inLabels[t.i] || t.label;
    if (t.kind === 'sq') return (inLabels[t.i] || t.label) + '²';
    if (t.kind === 'int') return (inLabels[t.i] || ('x' + (t.i + 1))) + ' · ' + (inLabels[t.j] || ('x' + (t.j + 1)));
    return t.label;
  };
  const drivers = (model.terms || []).map((t, k) => ({ label: termLabel(t), c: (model.midCoeffs || model.coeffs || [])[k] }))
    .filter(d => d.label && Number.isFinite(d.c)).sort((a, b) => Math.abs(b.c) - Math.abs(a.c));
  return { ok: true, model, drivers, inLabels, outLabel: outSpec.label, n: y.length, modelType: mt };
}

// Fit one model per output over (inputs → output), returning everything the
// optimizer/active-learner need. Used by find_optimum + suggest_experiments.
function _aiFitModels(formulas, inputNames, outputSpecs, modelType) {
  const inSpecs = (inputNames || []).map(n => _aiResolveVariable(n, formulas));
  if (inSpecs.some(s => !s)) return { ok: false, message: `Unknown input(s): ${(inputNames || []).filter((n, i) => !inSpecs[i]).join(', ')}.` };
  if (!inSpecs.length) return { ok: false, message: flMsg('ui.gem.name_at_least_1_input_variable_3', null, "Name at least 1 input variable.") };
  const outSpecs = (outputSpecs || []).map(o => Object.assign({}, o, { spec: _aiResolveVariable(o.name, formulas) }));
  if (!outSpecs.length) return { ok: false, message: flMsg('ui.gem.name_at_least_1_output', null, "Name at least 1 output.") };
  if (outSpecs.some(o => !o.spec)) return { ok: false, message: `Unknown output(s): ${outSpecs.filter(o => !o.spec).map(o => o.name).join(', ')}.` };
  const X = [], ys = outSpecs.map(() => []);
  formulas.forEach(f => {
    const xr = inSpecs.map(s => { try { return s.value(f); } catch (_) { return null; } });
    const yr = outSpecs.map(o => { try { return o.spec.value(f); } catch (_) { return null; } });
    if (xr.every(Number.isFinite) && yr.every(Number.isFinite)) { X.push(xr); yr.forEach((v, k) => ys[k].push(v)); }
  });
  if (X.length < inSpecs.length + 2) return { ok: false, message: `Only ${X.length} formula(s) have complete data — need at least ${inSpecs.length + 2}.` };
  if (typeof _statMultiRegression !== 'function' || typeof _statGridSearch !== 'function') return { ok: false, message: flMsg('ui.gem.analysis_engine_unavailable', null, "Analysis engine unavailable.") };
  const mt = (modelType === 'quadratic') ? 'quadratic' : 'linear';
  const models = ys.map(y => _statMultiRegression(X, y, mt));
  if (models.some(m => !m)) return { ok: false, message: flMsg('ui.gem.a_model_fit_failed_degenerate_or_collinear_data', null, "A model fit failed (degenerate or collinear data).") };
  const inputStats = inSpecs.map((_, i) => { const col = X.map(r => r[i]); return { min: Math.min.apply(null, col), max: Math.max.apply(null, col) }; });
  const outRanges = ys.map(y => Math.max(1e-9, Math.max.apply(null, y) - Math.min.apply(null, y)));
  return { ok: true, inSpecs, outSpecs, models, X, ys, inputStats, outRanges, modelType: mt, n: X.length };
}

// Map a user goal → a _statGridSearch target {mode,val,val2}.
// NOTE the engine's mode semantics are SPEC-style, not optimize-direction:
//   mode 'min' = "y must be ≥ val" (a lower floor — rewards HIGH y)
//   mode 'max' = "y must be ≤ val" (an upper ceiling — rewards LOW y)
// A bare max / min goal ("Brix as low as possible") maps to the engine's
// 'maximize' / 'minimize' modes, scored across the observed range. It used to be
// a floor/ceiling half a range PAST the data, which scored every reachable recipe
// ~0 and swamped the other targets. A max / min WITH a value is a floor / ceiling.
function _aiGoalTarget(o, yk) {
  const goal = String(o.goal || '').toLowerCase();
  const mn = Math.min.apply(null, yk), mx = Math.max.apply(null, yk), rng = Math.max(1e-9, mx - mn);
  if (goal === 'target' || goal === 'hit') return { mode: 'hit', val: Number(o.value) };
  if (goal === 'range') return { mode: 'range', val: Number(o.low), val2: Number(o.high) };
  if (goal === 'min') return o.value != null ? { mode: 'max', val: Number(o.value) } : { mode: 'minimize', val: mn, val2: mn + rng };
  return o.value != null ? { mode: 'min', val: Number(o.value) } : { mode: 'maximize', val: mn, val2: mn + rng };   // maximise (default)
}

// Find the input recipe that best meets a set of output targets.
function _aiRunOptimize(formulas, inputNames, targetsSpec, modelType) {
  const outputSpecs = (targetsSpec || []).map(t => ({ name: t.output || t.name, goal: t.goal, value: t.value, low: t.low, high: t.high }));
  if (!outputSpecs.length) return { ok: false, message: flMsg('ui.gem.name_at_least_one_output_target_to_optimize', null, "Name at least one output target to optimize.") };
  const fit = _aiFitModels(formulas, inputNames, outputSpecs, modelType);
  if (!fit.ok) return fit;
  const outputs = fit.outSpecs.map((o, k) => ({ key: 'o' + k }));
  const targets = {};
  fit.outSpecs.forEach((o, k) => { targets['o' + k] = _aiGoalTarget(o, fit.ys[k]); });
  if (Object.values(targets).some(t => (t.mode === 'hit' && !Number.isFinite(t.val)) || (t.mode === 'range' && !(Number.isFinite(t.val) && Number.isFinite(t.val2))))) {
    return { ok: false, message: flMsg('ui.gem.a_target_value_is_missing_give_a_number_for_a_target', null, "A target value is missing — give a number for a \"target\" goal, or low+high for \"range\".") };
  }
  // Closed recipe → search on the total, as the Designer does (_asmDesignerRunTotal
  // + _asmDesignerMixReach). Without it the AI handed out a drink totalling 98.8 %
  // while the Designer, mixture on, recommended a different, closed one.
  const mixtureTotal = _aiRunTotal(fit);
  const res = _statGridSearch({ inputs: fit.inSpecs.map((_, i) => ({ key: 'i' + i })), outputs, models: fit.models, inputStats: fit.inputStats, targets, outRanges: fit.outRanges, count: 6000, scoreType: 'desirability', yLists: fit.ys,
    mixtureMask: mixtureTotal != null ? fit.inSpecs.map(() => true) : null, mixtureTotal: mixtureTotal || undefined });
  if (!res || !res.length || !res[0]) return { ok: false, message: flMsg('ui.gem.no_feasible_optimum_found_for_those_targets', null, "No feasible optimum found for those targets.") };
  return { ok: true, fit, best: res[0], targets: fit.outSpecs.map((_, k) => targets['o' + k]), mixtureTotal,
    balance: mixtureTotal == null ? _aiBalanceIngredient(formulas, fit) : null };
}

// The one ingredient left out of the inputs that tops every run up to the same
// total (water q.s. to 100), so the recipe card can show it and a total of 100
// instead of five amounts that add up to 5.38. Mirrors _asmDesignerBalanceCol.
function _aiBalanceIngredient(formulas, fit) {
  if (!fit || !fit.inSpecs.length || !fit.inSpecs.every(s => s.kind === 'ingredient' && s.ingId) || typeof _asmIngredientMap !== 'function') return null;
  const used = new Set(fit.inSpecs.map(s => s.ingId)), rows = [];
  (formulas || []).forEach(f => {
    const m = _asmIngredientMap(f), xs = fit.inSpecs.map(s => m.get(s.ingId));
    if (xs.every(v => v != null && Number.isFinite(+v))) rows.push({ m, sum: xs.reduce((a, b) => a + (+b), 0) });
  });
  if (rows.length < 3) return null;
  for (const id of rows[0].m.keys()) {
    if (used.has(id)) continue;
    const tots = rows.map(r => r.sum + Number(r.m.get(id)));
    if (!tots.every(Number.isFinite) || Math.max.apply(null, tots) - Math.min.apply(null, tots) > 0.5) continue;
    const total = +(tots.reduce((a, b) => a + b, 0) / tots.length).toFixed(2);
    if (!(total > 0)) continue;
    const ing = (db.ingredients || []).find(i => i.id === id);
    return { id, label: (ing ? ing.name : id) + ' (wt%)', total };
  }
  return null;
}

// What every run totals when all inputs are ingredients that total the same
// (±0.5) AND their tested ranges can reach it; null otherwise. Mirrors the
// Designer's auto-mixture rule so both optimizers search the same space.
function _aiRunTotal(fit) {
  if (!fit || fit.inSpecs.length < 2 || !fit.inSpecs.every(s => s.kind === 'ingredient') || fit.X.length < 3) return null;
  const sums = fit.X.map(r => r.reduce((a, b) => a + b, 0));
  if (Math.max.apply(null, sums) - Math.min.apply(null, sums) > 0.5) return null;
  const total = +(sums.reduce((a, b) => a + b, 0) / sums.length).toFixed(2);
  if (!(total > 0)) return null;
  const lo = fit.inputStats.reduce((s, st) => s + st.min, 0), hi = fit.inputStats.reduce((s, st) => s + st.max, 0);
  return (lo <= total + 1e-9 && hi >= total - 1e-9) ? total : null;
}

// Rank the most informative next experiments (active learning / EI).
function _aiRunSuggest(formulas, inputNames, outputName, goalSpec, count, modelType) {
  const fit = _aiFitModels(formulas, inputNames, [{ name: outputName, goal: goalSpec.goal, value: goalSpec.value, low: goalSpec.low, high: goalSpec.high }], modelType);
  if (!fit.ok) return fit;
  const targets = { o0: _aiGoalTarget(fit.outSpecs[0], fit.ys[0]) };
  const res = _statGridSearch({ inputs: fit.inSpecs.map((_, i) => ({ key: 'i' + i })), outputs: [{ key: 'o0' }], models: fit.models, inputStats: fit.inputStats, targets, outRanges: fit.outRanges, count: 4000, scoreType: 'al', yLists: fit.ys });
  if (!res || !res.length) return { ok: false, message: flMsg('ui.gem.could_not_rank_candidate_experiments', null, "Could not rank candidate experiments.") };
  return { ok: true, fit, candidates: res.slice(0, Math.max(1, Math.min(8, count || 5))) };
}

// Recommend WHICH DOE design to generate (Slice 3). The choice is principled —
// goal + #factors + budget + structure (mixture?), NOT response-fit — and the
// engine's decision tree (_asmDoeRecommendDesign) makes it; the AI only parses
// intent and narrates. Returns { ok, resultTitle, resultHtml, generate{}, ... }.
function _aiRunRecommendDesign(formulas, factorNames, goal, budget, baseRef, mixtureHint) {
  const names = Array.isArray(factorNames) ? factorNames : [];
  // A base formula (2026-10-10): named by the user ("on my shampoo base"), already set
  // in the generator, or — when the scoped formulas are mixtures but the factors are
  // only part of the recipe — the newest scoped formula that holds every factor.
  // Resolved after the factors below.
  const _gen = (typeof _asmDoeGen !== 'undefined') ? _asmDoeGen : null;
  let baseForm = null, baseWhy = '';
  if (baseRef) {
    baseForm = (typeof _aiFindByRef === 'function') ? _aiFindByRef(db.formulations || [], baseRef) : null;
    if (baseForm) baseWhy = 'named';
  } else if (_gen && _gen.baseFormulaId) {
    baseForm = (db.formulations || []).find(x => x.id === _gen.baseFormulaId) || null;
    if (baseForm) baseWhy = 'set';
  }
  if (!names.length) return { ok: false, message: flMsg('ui.gem.name_the_factors_ingredients_you_want_to_vary', null, "Name the factors (ingredients) you want to vary.") };
  if (typeof _asmDoeRecommendDesign !== 'function') return { ok: false, message: flMsg('ui.gem.doe_generator_is_unavailable', null, "DOE generator is unavailable.") };
  // Resolve factor names → ingredient + observed range (low/high from existing use).
  const factors = [], unknown = [];
  names.forEach(nm => {
    // nm may be a plain string or an object {name, low, high, unit} from the AI.
    const rawName = typeof nm === 'string' ? nm : (nm && (nm.name || nm.ingredient || ''));
    const lower = String(rawName == null ? '' : rawName).trim().toLowerCase();
    if (!lower) return;
    const ing = (db.ingredients || []).find(i => (i.name || '').trim().toLowerCase() === lower);
    if (!ing) { unknown.push(rawName || String(nm)); return; }
    const rng = (typeof _asmDoeGenObservedRange === 'function') ? _asmDoeGenObservedRange(ing.id) : null;
    // Use AI-provided low/high when valid; fall back to observed range.
    const aiLow = nm && typeof nm !== 'string' && nm.low != null ? +nm.low : null;
    const aiHigh = nm && typeof nm !== 'string' && nm.high != null ? +nm.high : null;
    // The generator's own rule (_asmDoeDefaultRange): half to double the base amount (at most 10 points either way), else the
    // observed range, else 0.5–5% — never the 0–100% that used to be the fallback.
    let low = 0.5, high = 5;
    if (Number.isFinite(aiLow) && Number.isFinite(aiHigh) && aiHigh > aiLow) {
      low = aiLow; high = aiHigh;
    } else if (typeof _asmDoeDefaultRange === 'function') {
      const d = _asmDoeDefaultRange(ing.id, baseForm ? { ...(_gen || {}), baseFormulaId: baseForm.id } : _gen);
      low = d.low; high = d.high;
    } else if (rng && Number.isFinite(rng.min) && Number.isFinite(rng.max)) {
      low = +rng.min.toFixed(3); high = +rng.max.toFixed(3);
      if (high <= low) high = +(low + Math.max(1, Math.abs(low) * 0.1)).toFixed(3);
    }
    factors.push({ id: ing.id, name: ing.name, low, high, unit: (nm && nm.unit) || '%' });
  });
  if (!factors.length) return { ok: false, message: `Couldn't match those factor names to ingredients: ${unknown.join(', ')}.` };
  const k = factors.length;
  // Mixture detection: do the scoped formulas' compositions sum to ~100%?
  const sums = (formulas || []).map(f => (f.composition || []).reduce((s, row) => {
    const v = parseFloat(row.amount); return s + (Number.isFinite(v) ? v : 0);
  }, 0));
  const mix = (typeof _asmDoeDetectMixture === 'function') ? _asmDoeDetectMixture(sums) : { isMixture: false };
  // The generator's own Mixture mode, when the request came from it (24h): what the form says
  // beats a guess from the scoped formulas' totals.
  if (typeof mixtureHint === 'boolean') mix.isMixture = mixtureHint;
  // The recipes are mixtures, but these factors can't make a whole blend on their own
  // (their highs reach under 100%): a mixture design would be refused ("can't be
  // built"). Design them on a base instead — the newest scoped formula in % that
  // holds every factor — and let its balance fill each run.
  const sumHigh = factors.reduce((a, fc) => a + (+fc.high || 0), 0);
  if (!baseForm && mix.isMixture && sumHigh < 100 - 1e-6) {
    const ids = factors.map(fc => fc.id);
    const pctOnly = (fm) => (fm.composition || []).every(c => !c || /^(wt|%|$)/i.test(String(c.unit || '%').trim()));
    const holds = (formulas || []).filter(fm => pctOnly(fm) && ids.every(id => (fm.composition || []).some(c => c && c.ingredientId === id)));
    holds.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
    if (holds[0]) { baseForm = holds[0]; baseWhy = 'auto'; }
  }
  if (baseForm) mix.isMixture = false;   // the base's balance closes each run: a process design
  // If the user has already written constraints in the generator, the region is
  // not a box and that must drive the recommendation.
  const _constrained = !!(typeof _asmDoeGen !== 'undefined' && (_asmDoeGen.constraints || []).length);
  // The generator's "Cap total runs" counts every formula, replicates included, so with 2
  // replicates a 12-run cap leaves 6 unique points (24h: sized to the whole cap, every budgeted
  // design came out over it in the generator).
  const _reps = Math.max(1, Math.round(+((_gen && _gen.replicates) || 1)));
  const perPoint = budget > 0 ? Math.max(1, Math.floor(budget / _reps)) : 0;
  const rec = _asmDoeRecommendDesign({ goal, k, budget: perPoint, mixture: mix.isMixture, constrained: _constrained });
  if (_reps > 1 && budget > 0) rec.rationale = `With ${_reps} replicates per point, your ${budget}-run cap leaves **${perPoint} unique runs**. ` + rec.rationale;
  // A central composite whose classic axial points would pass 0 or 100%: keep them inside.
  rec.params = { ...(rec.params || {}) };
  if (rec.designType === 'ccd' && typeof _asmDoeCcdOverflow === 'function'
      && _asmDoeCcdOverflow(factors, rec.params.alpha != null ? rec.params.alpha : 1.682, false).length) {
    rec.params.ccdInscribed = true;
  }
  const LABELS = { full: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.98d07b7e0e", { defaultValue: "Full factorial" }) : ('Full factorial')), pb: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.57e0c5c3a1", { defaultValue: "Plackett-Burman" }) : ('Plackett-Burman')), ccd: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.73fb33eeb5", { defaultValue: "Central Composite (CCD)" }) : ('Central Composite (CCD)')), bbd: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.dd1111d012", { defaultValue: "Box-Behnken (BBD)" }) : ('Box-Behnken (BBD)')), lhs: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.a37dd45be7", { defaultValue: "Latin Hypercube (LHS)" }) : ('Latin Hypercube (LHS)')), simplex: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.1692f0e812", { defaultValue: "Simplex-Lattice (mixture)" }) : ('Simplex-Lattice (mixture)')), dopt: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.f787b65133", { defaultValue: "D-optimal" }) : ('D-optimal')) };
  const designLabel = LABELS[rec.designType] || rec.designType;
  // The same model and adequacy verdict the generator shows once this is applied (24h), so the
  // card and the form can't disagree: computed by the engine, never estimated here.
  const MODEL_LABELS = { linear: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.bbff28351c", { defaultValue: "Linear" }) : ('Linear')), quadratic: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.731e369064", { defaultValue: "Quadratic" }) : ('Quadratic')), 'quadratic-int': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.0677290de0", { defaultValue: "Quadratic + interactions" }) : ('Quadratic + interactions')),
    'scheffe-linear': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.6b5768eaf7", { defaultValue: "Scheffé linear" }) : ('Scheffé linear')), 'scheffe-quadratic': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.object.40b8b5ea47", { defaultValue: "Scheffé quadratic" }) : ('Scheffé quadratic')), 'scheffe-cubic': flMsg('ui.gem.scheff_special_cubic', null, "Scheffé special cubic") };
  const modelLabel = rec.designType === 'dopt' && rec.params.doptModel ? (MODEL_LABELS[rec.params.doptModel] || rec.params.doptModel) : '';
  const adq = (typeof _asmDoeDesignAdequacy === 'function') ? _asmDoeDesignAdequacy({ designType: rec.designType, doptModel: rec.params.doptModel }, k, rec.runCount) : null;
  const reps = _reps;
  const adqLine = adq ? (adq.fits ? `${adq.label}: enough for ${adq.fits} (${adq.fitsP} terms), ${adq.df} run${adq.df === 1 ? '' : 's'} left for error` : `${adq.label}: too few runs, main effects alone need ${adq.pLinear}`) : '';
  const rationaleHtml = String(rec.rationale || '').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*([^*\s][^*]*?)\*/g, '<em>$1</em>');
  const facRows = factors.map(fc => `<tr><td>${esc(fc.name)}</td><td style="text-align:right;font-variant-numeric:tabular-nums">${fc.low} – ${fc.high} ${esc(fc.unit)}</td></tr>`).join('');
  const html = `<div class="ai-analysis-meta">${esc(designLabel)}${modelLabel ? ` · ${esc(modelLabel)}` : ''} · ${rec.runCount} run${rec.runCount === 1 ? '' : 's'}${reps > 1 ? ` × ${reps} replicates = ${rec.runCount * reps} formulas` : ''} · ${k} factor${k === 1 ? '' : 's'}${budget ? ` · budget ${budget}` : ''}</div>` +
    `<div style="font-size:12px;line-height:1.5;color:var(--dk-text-2, #334155);margin:2px 0 7px">${rationaleHtml}</div>` +
    (adqLine ? `<div class="ai-analysis-meta" style="margin:0 0 6px">${esc(adqLine)}</div>` : '') +
    (baseForm ? `<div class="ai-analysis-meta" style="margin:0 0 6px">On the base <strong>${esc(baseForm.name || baseForm.uid)}</strong>${baseWhy === 'auto' ? flMsg('ui.gem.these_factors_are_only_part_of_the_recipe_so_the_res', null, " (these factors are only part of the recipe, so the rest stays at its amounts and the balance fills each run to 100%)") : flMsg('ui.gem.the_rest_of_its_recipe_stays_at_its_amounts', null, " — the rest of its recipe stays at its amounts")}.</div>` : '') +
    (rec.params.ccdInscribed ? `<div class="ai-analysis-meta" style="margin:0 0 6px">Axial points set to <strong>Inside low–high</strong>: outside, they would pass 0 or 100%.</div>` : '') +
    `<table class="ai-analysis-tbl"><thead><tr><th>Factor</th><th>Range (from your data)</th></tr></thead><tbody>${facRows}</tbody></table>` +
    (unknown.length ? `<div class="ai-analysis-meta" style="margin-top:6px;color:var(--dk-amber-fg, #b45309)">Skipped (not found): ${esc(unknown.join(', '))}</div>` : '');
  return {
    ok: true, k, rec, designLabel, modelLabel, adq, adqLine, reps, mixture: mix.isMixture,
    resultTitle: `Design · ${designLabel}`,
    resultHtml: html,
    generate: { designType: rec.designType, params: rec.params, factors: factors.map(fc => ({ id: fc.id, low: fc.low, high: fc.high, unit: fc.unit })), budget: budget || 0, baseFormulaId: baseForm ? baseForm.id : '' },
  };
}

// Run an analysis action → { ok, message, resultHtml?, openMatrix? }.
function _aiExecuteAnalysis(a) {
  if (!_aiCanAnalyze()) { if (typeof proUpsell === 'function') proUpsell('ai.analysis'); return { ok: false, message: flMsg('ui.gem.ai_analysis_is_a_pro_feature', null, "AI analysis is a Pro feature.") }; }
  const f = a.fields || {};
  const formulas = _aiResolveFormulas(f.formulas);
  // recommend_design picks a design to PRODUCE data — it doesn't fit a model, so
  // it isn't subject to the ≥3-rows-with-data requirement (it only needs factors).
  if (a.action !== 'recommend_design' && formulas.length < 3) return { ok: false, message: flMsg('ui.gem.need_at_least_3_formulas_with_data_to_analyze', null, "Need at least 3 formulas with data to analyze.") };
  try {
    if (a.action === 'run_correlation') {
      const r = _aiRunCorrelation(formulas, f.variables);
      if (!r.ok) return r;
      const top = r.pairs.slice(0, 12);
      const html = `<table class="ai-analysis-tbl"><thead><tr><th>Pair</th><th>r</th><th>n</th></tr></thead><tbody>` +
        top.map(p => `<tr><td>${esc(p.a)} ↔ ${esc(p.b)}</td><td style="text-align:right;color:${p.r >= 0 ? 'var(--dk-green-fg, #15803d)' : 'var(--dk-red-fg, #b91c1c)'};font-variant-numeric:tabular-nums">${p.r.toFixed(2)}</td><td style="text-align:right">${p.n}</td></tr>`).join('') + `</tbody></table>`;
      _aiLogAnalysis(`Correlation over ${formulas.length} formulas — ` + top.slice(0, 6).map(p => `${p.a} ↔ ${p.b}: r=${p.r.toFixed(2)} (n=${p.n})`).join('; '));
      return { ok: true, message: flMsg('ui.gem.correlation_computed', null, "Correlation computed"), resultTitle: `Correlation · ${formulas.length} formulas`, resultHtml: html, openMatrix: { ids: formulas.map(x => x.id), view: 'heatmap' } };
    }
    if (a.action === 'fit_model') {
      const r = _aiRunFit(formulas, f.inputs, f.output, f.model);
      if (!r.ok) return r;
      const r2 = Number.isFinite(r.model.r2) ? r.model.r2.toFixed(3) : '—';
      const html = `<div class="ai-analysis-meta">R² ${r2} · n=${r.n} · ${esc(r.modelType)}</div>` +
        `<table class="ai-analysis-tbl"><thead><tr><th>Term</th><th>Coefficient</th></tr></thead><tbody>` +
        r.drivers.slice(0, 8).map(d => `<tr><td>${esc(d.label)}</td><td style="text-align:right;font-variant-numeric:tabular-nums">${d.c.toFixed(4)}</td></tr>`).join('') + `</tbody></table>`;
      _aiLogAnalysis(`Fitted ${r.outLabel} ~ ${r.inLabels.join(' + ')} (${r.modelType}, n=${r.n}): R²=${r2}; drivers ` + r.drivers.slice(0, 5).map(d => `${d.label}=${d.c.toFixed(3)}`).join(', '));
      return { ok: true, message: flMsg('ui.gem.model_fitted', null, "Model fitted"), resultTitle: `Model · ${esc(r.outLabel)} ~ ${esc(r.inLabels.join(' + '))}`, resultHtml: html, openMatrix: { ids: formulas.map(x => x.id), view: 'designer', designer: { inputs: f.inputs, outputs: [f.output], modelType: r.modelType } } };
    }
    if (a.action === 'find_optimum') {
      const r = _aiRunOptimize(formulas, f.inputs, f.targets, f.model);
      if (!r.ok) return r;
      let recipeRows = r.fit.inSpecs.map((s, i) => `<tr><td>${esc(s.label)}</td><td style="text-align:right;font-variant-numeric:tabular-nums">${r.best.xs[i].toFixed(3)}</td></tr>`).join('');
      if (r.balance) {
        const q = r.balance.total - r.best.xs.reduce((a, b) => a + b, 0);
        recipeRows += `<tr><td>${esc(r.balance.label)} q.s.</td><td style="text-align:right;font-variant-numeric:tabular-nums">${q.toFixed(3)}</td></tr>`
          + `<tr><td>Total</td><td style="text-align:right;font-variant-numeric:tabular-nums">${r.balance.total.toFixed(1)}</td></tr>`;
      }
      const predRows = r.fit.outSpecs.map((o, k) => `<tr><td>${esc(o.spec.label)}</td><td style="text-align:right;font-variant-numeric:tabular-nums">${Number.isFinite(r.best.preds[k]) ? r.best.preds[k].toFixed(3) : '—'}</td></tr>`).join('');
      const desir = (r.best.desir != null) ? ` · desirability ${r.best.desir.toFixed(2)}` : '';
      const html = `<div class="ai-analysis-meta">Optimal recipe (n=${r.fit.n}, ${esc(r.fit.modelType)})${desir}</div>` +
        `<table class="ai-analysis-tbl"><thead><tr><th>Input</th><th>Value</th></tr></thead><tbody>${recipeRows}</tbody></table>` +
        `<div class="ai-analysis-meta" style="margin-top:6px">Predicted responses</div>` +
        `<table class="ai-analysis-tbl"><tbody>${predRows}</tbody></table>`;
      _aiLogAnalysis(`Optimum (n=${r.fit.n}): ` + r.fit.inSpecs.map((s, i) => `${s.label}=${r.best.xs[i].toFixed(2)}`).join(', ') + ` → ` + r.fit.outSpecs.map((o, k) => `${o.spec.label}≈${Number.isFinite(r.best.preds[k]) ? r.best.preds[k].toFixed(2) : '?'}`).join(', '));
      return { ok: true, message: flMsg('ui.gem.optimum_found', null, "Optimum found"), resultTitle: flMsg('ui.gem.optimal_recipe', null, "Optimal recipe"), resultHtml: html, openMatrix: { ids: formulas.map(x => x.id), view: 'designer', designer: { inputs: f.inputs, outputs: (f.targets || []).map(t => t.output || t.name), modelType: r.fit.modelType, optimum: r.best.xs,
        // The hand-off shows THIS recipe as the Recommended recipe (with the targets
        // it was found for) instead of leaving the Designer to search again and land
        // on another point of a non-unique optimum.
        targets: r.targets, recipe: { desir: r.best.desir, score: r.best.score }, mixtureTotal: r.mixtureTotal } } };
    }
    if (a.action === 'suggest_experiments') {
      const r = _aiRunSuggest(formulas, f.inputs, f.output, { goal: f.goal, value: f.value, low: f.low, high: f.high }, f.count, f.model);
      if (!r.ok) return r;
      const head = `<tr><th>#</th>${r.fit.inSpecs.map(s => `<th>${esc(s.label)}</th>`).join('')}<th>pred</th><th>±σ</th></tr>`;
      const rows = r.candidates.map((c, i) => `<tr><td>${i + 1}</td>${c.xs.map(x => `<td style="text-align:right;font-variant-numeric:tabular-nums">${x.toFixed(2)}</td>`).join('')}<td style="text-align:right">${Number.isFinite(c.preds[0]) ? c.preds[0].toFixed(2) : '—'}</td><td style="text-align:right">${(c.sigmas && Number.isFinite(c.sigmas[0])) ? c.sigmas[0].toFixed(2) : '—'}</td></tr>`).join('');
      const html = `<div class="ai-analysis-meta">Next experiments to run · active learning (n=${r.fit.n})</div><table class="ai-analysis-tbl"><thead>${head}</thead><tbody>${rows}</tbody></table>`;
      _aiLogAnalysis(`Suggested ${r.candidates.length} experiments for ${r.fit.outSpecs[0].spec.label}: ` + r.candidates.slice(0, 3).map((c, i) => `#${i + 1} {${r.fit.inSpecs.map((s, j) => `${s.label}=${c.xs[j].toFixed(2)}`).join(', ')}}`).join('; '));
      return { ok: true, message: flMsg('ui.gem.experiments_suggested', null, "Experiments suggested"), resultTitle: flMsg('ui.gem.suggested_experiments', null, "Suggested experiments"), resultHtml: html, openMatrix: { ids: formulas.map(x => x.id), view: 'designer', designer: { inputs: f.inputs, outputs: [f.output], modelType: r.fit.modelType } } };
    }
    if (a.action === 'recommend_design') {
      const r = _aiRunRecommendDesign(formulas, f.factors, f.goal, (f.budget != null ? +f.budget : 0), f.base, typeof f.mixture === 'boolean' ? f.mixture : undefined);
      if (!r.ok) return r;
      // What the user asked for that the engine doesn't choose (18 Nov): center points and the project the runs go in.
      if (r.generate && f.centerPoints != null && isFinite(+f.centerPoints) && +f.centerPoints >= 0) r.generate.params = Object.assign({}, r.generate.params, { centerPoints: Math.round(+f.centerPoints) });
      if (r.generate && f.project) { const pj = _aiResolveProject(f.project); if (pj) r.generate.projectId = pj.id; }
      // A design the user named wins over the engine's pick (18 Nov: "2-level full factorial" opened as a CCD).
      const _named = { full: 'full', 'full factorial': 'full', ff: 'full', pb: 'pb', 'plackett-burman': 'pb', ccd: 'ccd', 'central composite': 'ccd', bbd: 'bbd', 'box-behnken': 'bbd', lhs: 'lhs', 'latin hypercube': 'lhs', simplex: 'simplex', dopt: 'dopt', 'd-optimal': 'dopt' }[String(f.design || '').trim().toLowerCase()];
      if (r.generate && _named && _named !== r.generate.designType) {
        r.generate.designType = _named;
        r.generate.params = Object.assign({}, _named === 'ccd' ? { alpha: (r.generate.params || {}).alpha } : {}, f.centerPoints != null ? { centerPoints: Math.round(+f.centerPoints) } : {});
        const _lbl = { full: 'Full factorial', pb: 'Plackett-Burman', ccd: 'Central Composite (CCD)', bbd: 'Box-Behnken (BBD)', lhs: 'Latin Hypercube', simplex: 'Simplex-Lattice', dopt: 'D-optimal' }[_named];
        r.resultHtml = `<div class="ai-analysis-meta" style="margin:0 0 6px">Set to <strong>${esc(_lbl)}</strong>, as you asked (TTLab would have picked ${esc(r.designLabel || r.generate.designType)}).</div>` + (r.resultHtml || '');
      }
      // Everything the AI may later say about this design, from the engine (24h): design, model,
      // runs, adequacy. "Interpret, don't recompute" is only safe if the numbers are all here.
      _aiLogAnalysis(`TTLab's design engine recommended ${r.designLabel}${r.modelLabel ? ` (${r.modelLabel} model)` : ''}, ${r.rec.runCount} runs${r.reps > 1 ? ` × ${r.reps} replicates` : ''}, for ${r.k} factor(s), goal=${r.rec.goal}${r.mixture ? ', mixture' : ''}${r.adqLine ? `. Adequacy — ${r.adqLine}` : ''}. Rationale: ${String(r.rec.rationale || '').replace(/\*\*/g, '')}`);
      return { ok: true, message: flMsg('ui.gem.design_recommended', null, "Design recommended"), resultTitle: r.resultTitle, resultHtml: r.resultHtml, openMatrix: { generate: r.generate } };
    }
    return { ok: false, message: `Unsupported analysis "${a.action}".` };
  } catch (e) { console.warn('[AI analysis] failed', e); return { ok: false, message: (e && e.message) ? e.message : flMsg('ui.gem.analysis_failed', null, "Analysis failed.") }; }
}

// "Open in DOE Matrix" from an applied analysis card — filter the matrix to the
// analyzed formulas (formulation grain, Analyze tab), navigate, THEN open the
// Analyze overlay on the matching view (heatmap for a correlation, designer for
// a fit/optimum/suggestion) so the user lands on the live, set-up analysis — not
// just the matrix table.
function aiOpenAnalysisInMatrix(ti, ai) {
  const turn = _aiConversation[ti]; if (!turn || !turn.actions) return;
  const a = turn.actions[ai]; if (!a || !a.openMatrix) return;
  _aiOpenAnalysisSpec(a.openMatrix);
}
// The same hand-off from a bare openMatrix spec (a workflow's analysis step
// has no chat card to index into).
function _aiOpenAnalysisSpec(openMatrix) {
  if (!openMatrix) return;
  const a = { openMatrix };
  try {
    if (typeof asmInit === 'function') {
      const asm = asmInit();
      asm.filterFormulationIds = (a.openMatrix.ids || []).slice();
      asm.rowGrain = 'formulation';
      asm.matrixTab = 'analyze';
      // (no saveDB — this is transient view config; navigate renders from memory)
    }
    // Leave the drawer in whatever mode the user chose. A DOCKED drawer no longer
    // fights the full-width Analyze overlay: the CSS reflow added later
    // (`body.fl-docked .asm-analyze-panel { width: calc(100vw -
    // var(--fl-dock-w)) }`, styles.css) shrinks the panel and pins it left so the
    // docked drawer sits in the freed gutter. The old code here force-FLOATED the
    // drawer to dodge that fight (2026-06-12), but the reflow (2026-06-24)
    // superseded it — force-floating now just yanks a docked window loose, which
    // reads as a bug. The conversation stays visible either way.
    if (typeof navigate === 'function') navigate('doe-matrix');
    // Generate-AI hand-off: pre-fill the generator state, then switch to the
    // inline Generate tab — more discoverable than the modal and gives full height.
    if (a.openMatrix.generate) {
      const openGen = () => {
        try {
          if (typeof _asmDoeGenApplyRecommendation === 'function') _asmDoeGenApplyRecommendation(a.openMatrix.generate);
          if (typeof setAsmMatrixTab === 'function') setAsmMatrixTab('generate');
        } catch (e) { console.warn('[AI] open generator failed', e); }
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(openGen));
      else setTimeout(openGen, 80);
      return;
    }
    // After the matrix has rendered (so visibleCols/numericCols exist), open the
    // Analyze overlay and switch to the relevant view.
    const view = a.openMatrix.view || 'heatmap';
    const drive = () => {
      try {
        if (typeof asmOpenScatter === 'function') asmOpenScatter();   // builds numericCols + opens overlay
        // Pre-configure the Designer from the action so the user lands on a LIVE,
        // set-up model (inputs/outputs/model type, and the optimum docked into the
        // sliders) — not a blank Designer. Map the AI's variable labels → columns.
        if (view === 'designer' && a.openMatrix.designer && typeof _asmDesignerApplyConfig === 'function'
            && typeof _asmAnalyze !== 'undefined') {
          _asmDesignerApplyConfig(a.openMatrix.designer);
        }
        if (typeof asmAnalyzeSetView === 'function' && typeof _asmAnalyze !== 'undefined' && _asmAnalyze.open) {
          asmAnalyzeSetView(view);
        }
      } catch (e) { console.warn('[AI analysis] drive analyze view failed', e); }
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(drive));
    else setTimeout(drive, 80);
  } catch (e) { console.warn('[AI analysis] open matrix failed', e); }
}

function _aiDrawerHtml() {
  const hasKey = !!getGeminiKey();
  return `
    ${flPaneChromeHtml()}
    <div class="ai-drawer-header">
      <span style="font-weight:600;font-size:14px;display:flex;align-items:center;gap:6px"><span style="color:var(--primary)">✦</span> ${flMsg('ui.ai.title', null, "AI Assistant")}</span>
      <span style="flex:1"></span>
      <button class="ai-dock-btn" onclick="aiNewChat(event)" title="${flMsg('ui.ai.new_conversation', null, "New conversation")}" aria-label="${flMsg('ui.ai.new_conversation', null, "New conversation")}"><svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><line x1="8" y1="3" x2="8" y2="13"/><line x1="3" y1="8" x2="13" y2="8"/></svg></button>
      ${_aiIsTour() ? '' /* Tour: answers are scripted, and the key dialog closed the drawer the step points at (35g) */ : `<button class="ai-dock-btn" onclick="promptGeminiKey()" title="${hasKey ? flMsg('ui.ai.update_key', null, "Update API key") : flMsg('ui.ai.set_key', null, "Set API key")}" aria-label="${flMsg('ui.gem.api_key', null, "API key")}">${_aiKeySvg(18)}</button><button class="ai-dock-btn" onclick="openAiProviderConfigModal()" title="${flMsg('ui.ai.custom.title', null, "Custom AI provider")}" aria-label="${flMsg('ui.ai.custom.title', null, "Custom AI provider")}"${_aiCustomConfig() ? ' style="color:var(--primary)"' : ''}><svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><line x1="2.5" y1="4.5" x2="13.5" y2="4.5"/><circle cx="5.5" cy="4.5" r="1.6"/><line x1="2.5" y1="8" x2="13.5" y2="8"/><circle cx="10.5" cy="8" r="1.6"/><line x1="2.5" y1="11.5" x2="13.5" y2="11.5"/><circle cx="6.5" cy="11.5" r="1.6"/></svg></button>`}
      ${flPaneWinBtnsHtml({ dock: 'aiToggleDock()', min: 'aiMinimize()', close: 'closeAiDrawer()', dockId: 'ai-dock-btn' })}
    </div>
    <div class="ai-drawer-body">
      <div id="ai-thread" class="ai-thread"></div>
      <div class="ai-composer">
        <div class="ai-composer-row">
          <textarea id="gemini-input" class="ai-input" rows="1" placeholder="${_aiIsTour() ? flMsg('ui.ai.placeholder_tour', null, "Tour preview: pick a question above") : hasKey ? flMsg('ui.ai.placeholder_ask', null, "Ask anything about your data") : flMsg('ui.ai.placeholder_no_key', null, "Set a key first to enable")}"
                 ${hasKey ? '' : 'disabled'}
                 oninput="_aiInputGrow(this)"
                 onkeydown="if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();handleGeminiSearch();}"></textarea>
          <button class="ai-send" id="ai-send-btn" ${hasKey ? '' : 'disabled'} onclick="handleGeminiSearch()" title="${flMsg('ui.ai.ask_aria', null, "Ask")}" aria-label="${flMsg('ui.ai.ask_aria', null, "Ask")}">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M2.3 21.4 22 12 2.3 2.6 2.3 9.8 16 12 2.3 14.2z"/></svg>
          </button>
        </div>
        <div class="ai-composer-foot">
          ${_aiIsTour() ? '<div class="ai-privacy-note">' + flMsg('ui.ai.privacy_tour_pre', null, "Tour preview: answers are pre-written and nothing is sent anywhere. Your own") + ' TTLab ' + flMsg('ui.ai.privacy_tour_suf', null, "uses your own API key.") + '</div>' : _aiPrivacyNoteHtml(hasKey, _aiCanWrite() ? flMsg('ui.ai.privacy_confirm', null, "The AI Assistant will confirm before actions.") : flMsg('ui.ai.privacy_readonly', null, "The AI Assistant is read-only."))}
          <span class="ai-ctx" title="${flMsg('ui.ai.privacy_ctx_title', null, "How much of your workspace each question carries. Tools: the assistant looks up only what it needs (smallest prompts). Focused and Full are being retired.")}">${flMsg('ui.ai.context', null, "Context:")}
            <select class="ai-ctx-select" aria-label="Context" onchange="aiSetContextMode(this.value)">
              <option value="tools"${aiContextMode() === 'tools' ? ' selected' : ''}>${flMsg('ui.ai.ctx_tools', null, "Tools")}</option>
              <option value="focused"${aiContextMode() === 'focused' ? ' selected' : ''}>${flMsg('ui.ai.ctx_focused', null, "Focused (deprecated)")}</option>
              <option value="full"${aiContextMode() === 'full' ? ' selected' : ''}>${flMsg('ui.ai.ctx_full', null, "Full (deprecated)")}</option>
            </select>
          </span>
        </div>
      </div>
    </div>`;
}

// Persistent, honest privacy line under the composer. The data DOES leave the
// browser — but only to the provider the user chose, with their own key, never
// to Zotlab.cn. Naming the destination is the trustworthy thing to do.
function _aiProviderLabel() {
  const k = getGeminiKey();
  if (!k) return null;
  const p = (typeof _aiProviderForKey === 'function') ? _aiProviderForKey(k) : '';
  if (p === 'custom') {
    const c = _aiCustomConfig();
    if (c) { try { return flMsg('ui.ai.custom.label_host', { p0: new URL(c.baseUrl).host }, 'Custom ({{p0}})'); } catch (_) {} }
  }
  return p === 'claude' ? 'Claude (Anthropic)' : p === 'groq' ? 'Groq' : p === 'mock' ? flMsg('ui.gem.mock_no_network', null, "mock (no network)") : 'Gemini (Google)';
}
// Team/trial: Log out removes the key from this browser (S2-13, shared lab computers); an idle timeout keeps it (57c).
function _aiKeyLeavesOnLogout() {
  try { const u = window.__pro && window.__pro.getCurrentUser ? window.__pro.getCurrentUser() : null; return !!(u && /^(team|enterprise|trial)$/.test(String(u.tier || ''))); }
  catch (_) { return false; }
}
// One quiet line under the composer: what the assistant may do, then where the key lives. No tooltip.
function _aiPrivacyNoteHtml(hasKey, lead) {
  const out = _aiKeyLeavesOnLogout();
  const text = (lead ? lead + ' ' : '') + (out ? flMsg('ui.gem.privacy_logout', null, "Key kept in this browser until Log out, never to Zotlab.cn.") : flMsg('ui.gem.privacy_stored', null, "Key stored privately, never to Zotlab.cn."));
  // Past two lines it folds into an (i) that shows the same words (_aiFitPrivacyNote).
  return `<div class="ai-privacy-note"><span class="ai-pn-text">${esc(text)}</span><button type="button" class="ai-pn-i" data-tip="${esc(text)}" aria-label="${esc(text)}"><span class="fl-info" aria-hidden="true"></span></button></div>`;
}
// Fold the note into its (i) when it would wrap past two lines; re-checked as the drawer is resized.
let _aiNoteRO = null;
function _aiFitPrivacyNote() {
  const note = document.querySelector('#ai-drawer .ai-privacy-note');
  const txt = note && note.querySelector('.ai-pn-text');
  if (!txt) return;
  note.classList.remove('ai-pn-folded');
  const lh = parseFloat(getComputedStyle(txt).lineHeight) || 14;
  note.classList.toggle('ai-pn-folded', txt.getBoundingClientRect().height > lh * 2 + 1);
}
function _aiWatchPrivacyNote() {
  _aiFitPrivacyNote();
  if (typeof ResizeObserver !== 'function') return;
  if (_aiNoteRO) _aiNoteRO.disconnect();
  const foot = document.querySelector('#ai-drawer .ai-composer-foot');
  if (!foot) return;
  let w = 0;
  _aiNoteRO = new ResizeObserver(es => { const nw = Math.round(es[0].contentRect.width); if (nw !== w) { w = nw; _aiFitPrivacyNote(); } });
  _aiNoteRO.observe(foot);
}

// --- The window: docked / floating / minimized, run by js/fl-pane.js -------
// (shared with the Discussion panel, so the two sit side by side instead of on top of each other).
// (typeof guard: the tests load this file on its own, without js/fl-pane.js)
const _aiPane = typeof flPaneRegister !== 'function' ? { open: false, min: false } : flPaneRegister({
  id: 'ai-drawer', key: 'formlab_ai_win', legacyWKey: 'formlab_ai_drawer_w', defW: 440, head: '.ai-drawer-header',
  peek: '<span class="fl-peek-star">✦</span> AI', peekTitle: flMsg('ui.gem.peek_title', null, "Show the AI Assistant"),
  onRestore: () => {
    const inp = document.getElementById('gemini-input');
    if (inp && !inp.disabled) setTimeout(() => inp.focus(), 230);
  },
});
window.aiToggleDock = function () { flPaneToggleDock(_aiPane); };
// Minimize (−): slides off the right edge and leaves a tab peeking out there, like the DOE Matrix's folded sidebar.
function aiMinimize() { flPaneMinimize(_aiPane); }
function aiRestore() { if (!flPaneIsOpen(_aiPane)) { openAiDrawer(); return; } flPaneRestore(_aiPane); }
function _aiIsMinimized() { return flPaneIsMin(_aiPane); }

function openAiDrawer() {
  let d = document.getElementById('ai-drawer');
  if (!d) {
    d = document.createElement('div');
    d.id = 'ai-drawer';
    d.className = 'ai-drawer';
    document.body.appendChild(d);
  }
  d.innerHTML = _aiDrawerHtml();
  _aiWatchPrivacyNote();
  if (!_aiIsGenerating()) _aiChatSync();  // this workspace's chat, kept across reloads
  _aiRenderThread();                    // restore the running transcript (survives close/reopen)
  // If a request is still in flight (drawer closed + reopened mid-generation),
  // restore the Thinking… bubble and the Stop button.
  if (_aiIsGenerating()) { _aiShowThinking(_aiProviderForKey(getGeminiKey())); _aiSetGenerating(true); }
  flPaneOpen(_aiPane);                  // docked beside any other pane, or floating; slides in
  requestAnimationFrame(() => {
    const inp = document.getElementById('gemini-input');
    if (inp && !inp.disabled) inp.focus();
  });
  // Esc doesn't close the assistant (18s): it's a window you keep open, not a popup.
  // The sidebar ✦ button shows no open state (18s): it's a launcher, not a toggle with a lit "on".
}

function closeAiDrawer() {
  flPaneClose(_aiPane);
}

function toggleAiDrawer() {
  if (_aiIsMinimized()) aiRestore();
  else if (flPaneIsOpen(_aiPane)) closeAiDrawer();
  else openAiDrawer();
}


// Router entry kept for compatibility — opens the drawer over the current view.
function renderAiAssistant() { openAiDrawer(); }

// Click handler for the sample-query buttons. Reads the query from the
// button's data-query attribute, fills the input, and fires the search.
function askGeminiSample(btn) {
  const q = btn?.getAttribute('data-query') || '';
  if (!q) return;
  const input = document.getElementById('gemini-input');
  if (input) input.value = q;
  handleGeminiSearch();
}

// Pre-fill the AI with a question and send it — used by ✦ Explain buttons
// on section headers (theoretical params, analytics modes, etc.).
function _aiAskInline(question) {
  const d = document.getElementById('ai-drawer');
  if (!d || !d.classList.contains('open')) openAiDrawer();
  else if (_aiIsMinimized()) aiRestore();
  // Small delay so the drawer finishes animating open before we submit
  setTimeout(() => {
    const inp = document.getElementById('gemini-input');
    if (inp) { inp.value = question; handleGeminiSearch(); }
  }, d && d.classList.contains('open') ? 0 : 160);
}

// The slice of the transcript to send the model. Caps length (tighter on Groq's
// ~12k tokens/min free tier) and guarantees the first turn is a `user` one —
// Claude/Gemini reject a history that opens on an assistant turn.
function _aiHistoryForSend(provider) {
  const max = provider === 'groq' ? 6 : 40;
  // Error turns are display-only — never send them to the model.
  let h = _aiConversation.filter(t => t.role === 'user' || t.role === 'assistant').slice(-max);
  while (h.length && h[0].role !== 'user') h.shift();
  // Older turns go short: every call re-sends the whole history, and old answers (tables above all) were
  // the part that grew. The last AI_HISTORY_FULL turns stay word for word; earlier answers keep their
  // first lines and the UIDs they named, so "that one" still resolves.
  const cut = h.length - AI_HISTORY_FULL;
  return h.map((t, i) => ({ role: t.role, content: i < cut ? _aiShortTurn(t.role, t.content) : t.content }));
}
const AI_HISTORY_FULL = 4;   // turns (two exchanges) sent in full
const AI_HISTORY_OLD_CAP = 400;   // chars kept of an older turn
function _aiShortTurn(role, text) {
  let s = String(text || '');
  if (s.length <= AI_HISTORY_OLD_CAP) return s;
  const uids = [...new Set((s.match(/\b[A-Z]{2,8}-\d{1,6}\b/g) || []))].slice(0, 30);
  s = s.replace(/```formlab-action[\s\S]*?```/g, '[action]')
    .replace(/(?:^\|.*\|[ \t]*(?:\n|$))+/gm, (m) => `[table: ${Math.max(0, m.trim().split('\n').length - 2)} rows]\n`);
  if (s.length > AI_HISTORY_OLD_CAP) s = s.slice(0, AI_HISTORY_OLD_CAP).replace(/\s+\S*$/, '') + ' …';
  const missing = uids.filter(u => !s.includes(u));
  return missing.length ? `${s} (named: ${missing.join(', ')})` : s;
}

// Classify a thrown adapter error into a short title + actionable hint, so the
// error bubble tells the user WHY (bad key / rate limit / network / provider).
function _aiClassifyError(err, provider) {
  const label = provider === 'custom' ? flMsg('ui.ai.custom.provider_name', null, "Custom") : provider === 'groq' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.var.9771719ae9", { defaultValue: "Groq" }) : ('Groq')) : provider === 'claude' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.var.75bcf4ecb9", { defaultValue: "Claude" }) : ('Claude')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.var.a857201ddf", { defaultValue: "Gemini" }) : ('Gemini'));
  const raw = String((err && err.message) || err || ''), msg = raw.toLowerCase();
  const PROV = flMsg('ui.gem.err_tag', null, "Connection or provider error, not a data result");
  // Not the provider's fault (21o): the assistant itself stopped, or the workspace turned it off. No provider tag.
  if (/turned off the ai assistant/.test(msg))
    return { title: flMsg('ui.gem.err_off', null, "AI assistant is off"), hint: '', tag: '', retry: false };
  if (/kept looking things up|looked things up but wrote no answer/.test(msg))
    return { title: flMsg('ui.gem.err_no_answer', null, "No answer this time"), hint: '', tag: '' };
  if (/declined to answer/.test(msg))
    return { title: flMsg('ui.gem.err_declined', { p0: label }, "{{p0}} declined"), hint: flMsg('ui.gem.err_reword', null, "Try rewording the question."), tag: '' };
  // A key problem: said plainly by the provider, not any 400 that says "invalid".
  if (/\b(401|403|unauthori[sz]ed|forbidden|permission[_ ]denied)\b|api key|x-api-key|authentication/.test(msg))
    return { title: flMsg('ui.gem.err_rejected', { p0: label }, "{{p0}} rejected the request"), hint: flMsg('ui.gem.err_bad_key', null, "The API key is likely invalid or expired. Update it with the settings icon."), tag: PROV };
  // Rate limits only: a token or context limit is a different problem.
  if (/\b429\b|rate[_ ]limit|quota|too many requests|resource[_ ]exhausted|overloaded/.test(msg))
    return { title: flMsg('ui.gem.err_rate', { p0: label }, "{{p0}} rate limit hit"), hint: flMsg('ui.gem.err_rate_hint', null, "Too many requests for now. Wait a moment and retry, or use a key with more quota."), tag: PROV };
  if (/\b(failed to fetch|networkerror|network|timeout|cors|load failed)\b/.test(msg) || (err && err.name === 'TypeError'))
    return { title: flMsg('ui.gem.err_network', null, "Network error"), hint: flMsg('ui.gem.err_network_hint', null, "Couldn’t reach the AI provider. Check your internet connection and retry."), tag: PROV };
  return { title: flMsg('ui.gem.err_req_fail', { p0: label }, "{{p0}} request failed"), hint: flMsg('ui.gem.err_temp', null, "Probably a temporary provider error. Retry in a moment."), tag: PROV };
}

// Retry a failed turn: drop the error bubble + re-ask its stored question.
function aiRetryError(ti) {
  const t = _aiConversation[ti];
  if (!t || t.role !== 'error') return;
  const q = t.query || '';
  _aiConversation.splice(ti, 1);
  _aiRenderThread();
  const input = document.getElementById('gemini-input');
  if (input && q) { input.value = q; handleGeminiSearch(); }
}

// Append a transient "thinking" bubble to the thread; returns its element so the
// caller can remove it once the answer (or error) lands.
// Composer auto-grow: a one-line box that expands with the text (up to ~8
// lines, then scrolls). Enter sends, Shift+Enter inserts a newline.
function _aiInputGrow(el) {
  if (!el || el.tagName !== 'TEXTAREA') return;
  el.style.height = 'auto';
  const max = 8 * 21 + 26;   // ~8 lines × line-height + vertical padding
  // scrollHeight leaves out the 1px borders (border-box): add them back, or the
  // box shrinks 2px on the first keystroke and the send button sits off-center.
  const h = Math.min(el.scrollHeight + (el.offsetHeight - el.clientHeight), max);
  el.style.height = h + 'px';
  el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
}
// The assistant's logo: one place, so the new drawing drops in here (the ✦ is a stand-in).
function _aiLogoHtml() { return '<span class="ai-logo" aria-hidden="true">✦</span>'; }
// What the assistant is doing, each with its own small animation and a gray shimmer on the words (19f):
// waiting on the provider (the star pulses), searching the workspace (a moving magnifier), thinking (three dots).
const _AI_PROV_NAME = { claude: 'Claude', gemini: 'Gemini', groq: 'Groq', custom: 'Custom', mock: flMsg('ui.gem.the_demo', null, "the demo") };
function _aiPhaseHtml(phase, provider) {
  if (phase === 'search') return { ic: '<span class="ai-ph-mag"></span>', txt: 'Searching…' };
  if (phase === 'think') return { ic: '<span class="ai-ph-dots"><i></i><i></i><i></i></span>', txt: flMsg('ui.gem.thinking', null, "Thinking…") };
  return { ic: _aiLogoHtml(), txt: flMsg('ui.gem.waiting', { p0: _AI_PROV_NAME[provider] || flMsg('ui.gem.the_assistant', null, "the assistant") }, "Waiting for {{p0}}…") };
}
function _aiSetPhase(el, phase, provider) {
  const t = el && el.querySelector('.ai-thinking');
  if (!t || t.dataset.phase === phase) return;
  const h = _aiPhaseHtml(phase, provider || t.dataset.provider);
  t.dataset.phase = phase;
  t.querySelector('.ai-ph-ic').innerHTML = h.ic;
  t.querySelector('.ai-ph-txt').textContent = h.txt;
  t._since = Date.now();
}
function _aiShowThinking(provider) {
  const thread = document.getElementById('ai-thread');
  if (!thread) return null;
  const el = document.createElement('div');
  el.className = 'ai-msg ai-msg-ai';
  el.innerHTML = `<div class="ai-bubble ai-bubble-ai"><span class="ai-thinking" role="status"><span class="ai-ph-ic" aria-hidden="true"></span><span class="ai-ph-txt"></span></span></div>`;
  el.querySelector('.ai-thinking').dataset.provider = provider || '';
  _aiSetPhase(el, 'wait', provider);
  thread.appendChild(el);
  _aiScrollThreadToBottom();
  return el;
}

// ---- Main handler ----
// Toggle the send button between Ask (idle) and Stop (generating). Also reflects
// whether a request is in flight, used to block double-submits.
function _aiSetGenerating(on) {
  const btn = document.getElementById('ai-send-btn');
  if (!btn) return;
  btn.classList.toggle('ai-send-stop', on);   // red while generating
  btn.title = on ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.attr.title.af13f5c33a", { defaultValue: "Stop generating" }) : ('Stop generating')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.attr.title.86ffbf95c2", { defaultValue: "Ask" }) : ('Ask'));
  btn.setAttribute('aria-label', btn.title);
  btn.onclick = on ? aiStopGenerating : handleGeminiSearch;
  btn.innerHTML = on
    ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>'   // stop square
    : '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M2.3 21.4 22 12 2.3 2.6 2.3 9.8 16 12 2.3 14.2z"/></svg>'; // paper plane
}
function _aiIsGenerating() { return !!(_aiAbort || _aiMockTimer); }

// Abort the in-flight request. The network path's catch (AbortError) does the
// cleanup; the mock path is torn down here directly.
function aiStopGenerating() {
  if (_aiMockTimer) {
    clearTimeout(_aiMockTimer); _aiMockTimer = null;
    _aiConversation.pop();                 // drop the unanswered user turn
    _aiRenderThread();
    _aiSetGenerating(false);
    const inp = document.getElementById('gemini-input');
    if (inp) inp.focus();
    return;
  }
  if (_aiAbort) { try { _aiAbort.abort(); } catch (_) {} }
}

async function handleGeminiSearch() {
  if (_aiIsGenerating()) return;          // a request is already running — ignore
  const input = document.getElementById('gemini-input');
  if (!input) return;
  const query = input.value.trim();
  if (!query) return;
  // The workspace owner's AI switch (0114, step 3): members only.
  if (typeof flMemberAiAllowed === 'function' && !flMemberAiAllowed()) {
    showGeminiMsg((typeof flMemberAiOffWhy === 'function' ? flMemberAiOffWhy() : flMsg('ui.ai.tools.member_off', null, "The workspace owner has turned off the AI assistant for members of this workspace.")), true);
    return;
  }

  const key = getGeminiKey();
  if (!key) {
    showGeminiMsg((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.ui.call.abad7f6448", { defaultValue: "No API Key configured. Add one with the settings icon above." }) : ('No API Key configured. Add one with the settings icon above.')), true);
    return;
  }

  // Push the user turn, clear the box, and paint it immediately.
  _aiChatSync();   // asked without opening the drawer first (a reload, a workspace switch): the right thread
  _aiConversation.push({ role: 'user', content: query });
  input.value = '';
  _aiInputGrow(input);   // collapse back to one line
  _aiRenderThread(true);            // animate the just-sent message in
  const provider = _aiProviderForKey(key);
  const thinkingEl = _aiShowThinking(provider);
  _aiSetGenerating(true);

  // Dev mock mode — short-circuit before any network call (still Stop-able).
  if (provider === 'mock') {
    _aiMockTimer = setTimeout(() => {
      _aiMockTimer = null;
      _aiPushAssistant(_geminiMockAnswer(query));
      _aiRenderThread(true);  // replaces the thinking bubble; animates the answer in
      _aiSetGenerating(false);
      input.focus();
    }, 350); // tiny delay so the "Thinking…" state is visible
    return;
  }

  const ac = (typeof AbortController === 'function') ? new AbortController() : null;
  _aiAbort = ac;
  try {
    // Context scope: Focused (retrieval-picked records + spine) or Full workspace
    // (the historical whole-db dump). See js/ai-context.js + docs/AI_RETRIEVAL_CONTEXT_PLAN.md.
    let dbContext, _ctxLabel = 'full workspace', _focus = null;
    // Tools (Phase 4): the model looks data up through read-only tools run here (js/ai-tools.js).
    const _toolsMode = aiContextMode() === 'tools' && (provider === 'claude' || provider === 'gemini') && typeof aiAnswerWithTools === 'function';
    const _tools = _toolsMode && !_aiIsGreeting(query);   // a greeting needs no tools: the short chat prompt below
    const _focused = !_tools && aiContextMode() !== 'full' && typeof aiRetrieveContext === 'function';
    const _labelFor = (r, suffix) => {
      const st = (r && r.stats) || {};
      return `focused · ${st.picked || 0} record${st.picked === 1 ? '' : 's'}`
        + (st.allTypes && st.allTypes.length ? ` + all ${st.allTypes.map(k => _AI_CTX_TYPE_LABEL[k] || k).join(', ')}` : '')
        + (suffix || '');
    };
    // EX1-2: say once when the owner's switch keeps restricted projects out of what goes to the AI service.
    if (typeof flAiLeavesOutRestricted === 'function' && flAiLeavesOutRestricted() && !window._flAiRestrictedTold) {
      window._flAiRestrictedTold = true;
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.gemini.message.toast.3bc9f4c8f3", { defaultValue: "Restricted projects’ records aren’t sent to the AI assistant in this workspace (the owner’s setting), so its answers leave them out." }) : ('Restricted projects\u2019 records aren\u2019t sent to the AI assistant in this workspace (the owner\u2019s setting), so its answers leave them out.')));
    }
    // 2b: a fresh copy of discussions and requests for the context (at most 2.5 s; without it they're left out).
    if (typeof flTalkAiRefresh === 'function') { try { await Promise.race([flTalkAiRefresh(), new Promise(r => setTimeout(r, 2500))]); } catch (_) {} }
    if (_tools) {
      // Totals + whatever is on screen; no records (chatOnly stops after the totals).
      dbContext = buildDbContext(provider, { focus: { pick: {}, stats: { empty: true } }, chatOnly: true });
      _ctxLabel = 'tools';
    } else if (!_focused) {
      dbContext = buildDbContext(provider);
    } else {
      _focus = aiRetrieveContext(typeof flAiDb === 'function' ? flAiDb() : db, query, _aiConversation.slice(0, -1), { lean: provider === 'groq' });
      const _chatOnly = !!(_focus && _focus.stats && _focus.stats.empty && (_aiIsGreeting(query) || _aiIsHowTo(query)));
      dbContext = buildDbContext(provider, { focus: _focus, chatOnly: _chatOnly });
      _ctxLabel = _labelFor(_focus);
    }
    // canAsk: the CONTEXT REQUESTS section (ask for what isn't listed) belongs only to a prompt
    // that lists part of the workspace. The Full-workspace escalation lists everything, so it
    // goes without — with it, the model was told it still saw only part and asked again, and
    // the turn ended with no answer (Jun, 22k).
    _aiCurrentQuery = query;
    const _isChat = !!(_toolsMode && !_tools) || !!(_focused && _focus && _focus.stats && _focus.stats.empty && _aiIsGreeting(query));
    const _mkChatPrompt = (dbContext) => `You are a helpful lab data assistant for TTLab, a formulation data management app. You can answer questions about formulas, ingredients, batches, samples, test results, inventory, and help navigate or edit records. Answer concisely in plain text (never LaTeX).\n${_aiTodayLine()}\n${dbContext}`;
    const _mkPrompt = (dbContext, canAsk = _focused) => `You are TTLab's lab data assistant. Workspace data is below as pipe-delimited tables ("-" = empty).
${_aiTodayLine()}
Answer concisely and practically from this data; say clearly if data is missing. ALWAYS include exact record UIDs when naming records (e.g. "Interior Matte (FORM-001)") so they linkify. Resolve follow-ups ("it", "that one") from earlier turns.
Write all math in PLAIN TEXT using Unicode (× ÷ = %), NEVER LaTeX ($...$, \text{}, \frac, \times).
${_aiGlossarySection(query)}
${_aiUiMapSection(query)}
${_aiNavPromptSection()}${AI_PROMPT_CACHE_BREAK}${_aiPackagesPromptSection()}${_aiWorkflowsPromptSection()}
${_aiWritePromptSection()}
${_aiAnalyzePromptSection()}
${_aiAnalysisResultsSection()}
${_aiContextPromptSection(canAsk)}
${dbContext}`;
    // 3B: packages are a server read, so they join the prompt only when the question is about them.
    const _pkgCtx = await _aiPackagesContext(query, _aiConversation.slice(0, -1), provider === 'groq');
    if (_pkgCtx) dbContext += _pkgCtx;
    // Tools: instructions come through get_instructions; only what the question plainly needs is sent up front.
    const _mkToolsPrompt = (dbContext) => `You are TTLab's lab data assistant. Look workspace data up with the tools; never guess a record, value or count.
${_aiTodayLine()}
Answer concisely and practically; say clearly if data is missing. ALWAYS include exact record UIDs when naming records (e.g. "Interior Matte (FORM-001)") so they linkify. Resolve follow-ups ("it", "that one") from earlier turns.
Write all math in PLAIN TEXT using Unicode (× ÷ = %), NEVER LaTeX ($...$, \text{}, \frac, \times).
${aiToolsPromptSection()}${AI_PROMPT_CACHE_BREAK}${aiToolsUpfront(query).map(t => t === 'write' ? _aiWritePromptSection(query) : _aiNavPromptSection(query)).join('\n')}
${_aiPackagesPromptSection()}
${_aiAnalysisResultsSection()}
${dbContext}`;
    let systemPrompt = _isChat ? _mkChatPrompt(dbContext) : _tools ? _mkToolsPrompt(dbContext) : _mkPrompt(dbContext);

    const history = _aiHistoryForSend(provider);
    // Rough size of everything we're about to send (system prompt = glossary +
    // grounded lab data, plus the running conversation). Used for the cost hint.
    let _sentChars = systemPrompt.length + history.reduce((n, t) => n + ((t.content || '').length) + 12, 0);
    const signal = ac ? ac.signal : undefined;
    // Live streaming render: on the first token we swap the "Thinking…" bubble
    // for a live bubble that grows as tokens arrive (real "Claude typing"). A
    // partial formlab-action block is hidden until the answer finalises.
    let liveEl = null, _toolThink = null;
    const onToken = (full) => {
      const shown = _aiStripPartialAction(full);
      if (!shown) return;
      if (!liveEl) {
        if (thinkingEl && thinkingEl.parentNode) thinkingEl.remove();
        if (_toolThink && _toolThink.parentNode) _toolThink.remove();
        const thread = document.getElementById('ai-thread');
        liveEl = document.createElement('div');
        liveEl.className = 'ai-msg ai-msg-ai';
        if (thread) thread.appendChild(liveEl);
      }
      liveEl.innerHTML = `<div class="ai-bubble ai-bubble-ai">${renderGeminiMarkdown(shown)}</div>`;
      _aiFadeNew(liveEl.firstElementChild, liveEl._fade || (liveEl._fade = { len: 0, marks: [] }));
      _aiScrollThreadToBottom();
    };
    const _call = (sys) => callAiAPI(key, sys, history, signal, onToken);
    let answer, _toolRun = null;
    if (_tools) {
      // Each round's text streams live; a round that ends in lookups is replaced by the next one.
      const onTool = (label) => {
        if (liveEl && liveEl.parentNode) { liveEl.remove(); liveEl = null; }
        let el = thinkingEl && thinkingEl.parentNode ? thinkingEl : (_toolThink && _toolThink.parentNode ? _toolThink : null);
        if (!el) el = _toolThink = _aiShowThinking(provider);
        _aiSetPhase(el, 'search');
        const tb = el && el.querySelector('.ai-thinking');
        if (tb) tb.setAttribute('aria-label', label);
      };
      // The lookups run in a blink; Searching stays up a moment before Thinking takes over.
      const onAsk = () => {
        const el = thinkingEl && thinkingEl.parentNode ? thinkingEl : (_toolThink && _toolThink.parentNode ? _toolThink : null);
        const t = el && el.querySelector('.ai-thinking');
        if (!t || t.dataset.phase !== 'search') return;
        const wait = Math.max(0, 900 - (Date.now() - (t._since || 0)));
        setTimeout(() => { if (t.dataset.phase === 'search') { _aiSetPhase(el, 'think'); t.removeAttribute('aria-label'); } }, wait);
      };
      _toolRun = await aiAnswerWithTools(key, provider, systemPrompt, history, signal, onToken, onTool, onAsk);
      answer = _toolRun.text;
      _sentChars = _toolRun.sentChars;
      _ctxLabel = `tools · ${_toolRun.calls} lookup${_toolRun.calls === 1 ? '' : 's'}${_toolRun.capped ? ' · stopped at the lookup limit' : ''}`;
    } else {
      answer = await _call(systemPrompt);
    }
    // Focused-context escalation: the model asked for records / collections it
    // could not see (need_context). Re-ask once with that scope added; if it
    // still asks, once more with the Full workspace. Never more than two extra
    // calls, and the asking turns are not shown — only the final answer is.
    if (_focused) {
      for (let _esc = 0; _esc < 2; _esc++) {
        const _acts = _aiParseActions(answer).actions;
        if (!_acts.some(a => a.action === 'need_context')) break;
        let _next = null, _lbl;
        if (_esc === 0) {
          _next = _aiEscalationScope(_acts, _focus);
          if (_next) { _focus = _next; dbContext = buildDbContext(provider, { focus: _next }) + _pkgCtx; _lbl = _labelFor(_next, ' · expanded'); }
        }
        const _full = !_next;
        if (_full) { dbContext = buildDbContext(provider) + _pkgCtx; _lbl = 'full workspace · escalated'; _esc = 1; }
        _ctxLabel = _lbl;
        systemPrompt = _mkPrompt(dbContext, !_full);
        _sentChars += systemPrompt.length + history.reduce((n, t) => n + ((t.content || '').length) + 12, 0);
        if (liveEl && liveEl.parentNode) { liveEl.remove(); liveEl = null; }
        {
          const _el = thinkingEl && thinkingEl.parentNode ? thinkingEl : _aiShowThinking(provider);
          _aiSetPhase(_el, 'search');   // more records go in, then the model reads them
          setTimeout(() => _aiSetPhase(_el, 'think'), 900);
        }
        answer = await _call(systemPrompt);
      }
    }
    if (liveEl && liveEl.parentNode) liveEl.remove();   // replaced by the finalised turn (with action cards)
    _aiPushAssistant(answer);
    {
      // A leftover need_context (escalation exhausted) renders no card; if the
      // model sent nothing else, say so plainly rather than show an empty bubble.
      const _last = _aiConversation[_aiConversation.length - 1];
      if (_last && Array.isArray(_last.actions) && _last.actions.some(a => a.action === 'need_context')) {
        _last.actions = _last.actions.filter(a => a.action !== 'need_context');
        if (!_last.content) _last.content = /full workspace/.test(_ctxLabel || '')
          ? flMsg('ui.gem.no_answer_full', null, "I could not answer that from your workspace data, even with all of it loaded. Try rephrasing, or name the record (or its UID).")
          : flMsg('ui.gem.no_answer_focused', null, "I could not find that in your workspace data. Try naming the record (or its UID), or switch the assistant to Full workspace context.");
      }
    }
    _aiAttachTokenMeta(_sentChars, answer, _ctxLabel);   // BYOK cost hint on this turn
    if (_toolRun && _toolRun.usage && _toolRun.usage.input) {   // tools: the provider's own counts, every round summed
      const _m = _aiConversation[_aiConversation.length - 1].meta;
      // Cache reads cost about a tenth on Claude, a quarter on Gemini: billed is the full-price equivalent.
      const _u = _toolRun.usage, _f = provider === 'claude' ? 0.1 : 0.25;
      if (_m) { _m.sent = _u.input + _u.cached; _m.cached = _u.cached; _m.billed = Math.round(_u.input + _u.cached * _f); _m.recv = _u.output || _m.recv; }
    }
    _aiRenderThread(!liveEl);   // replaces the thinking/live bubble; slides the answer in only if it didn't stream
    input.focus();
  } catch (err) {
    // Drop the unanswered user turn so the transcript stays a clean user/assistant
    // alternation (a trailing user turn with no reply would break the next call on
    // Claude).
    _aiConversation.pop();
    // A user-initiated Stop (AbortError) is intentional — restore the text, no error.
    if (err && err.name === 'AbortError') {
      _aiRenderThread();
      input.value = query; _aiInputGrow(input); input.focus();
    } else {
      // Real failure: show a DISTINCT inline error bubble (not a fleeting toast),
      // so the user can tell "the AI call failed" from "the AI answered, no data".
      const cls = _aiClassifyError(err, provider);
      _aiConversation.push({ role: 'error', title: cls.title, content: (err && err.message) ? String(err.message) : flMsg('ui.gem.incomplete', null, "The request did not complete."), hint: cls.hint, tag: cls.tag, retry: cls.retry, query: query });
      _aiRenderThread(true);
    }
  } finally {
    _aiCurrentQuery = '';
    _aiAbort = null;
    _aiSetGenerating(false);
  }
}

// ---- Streaming (SSE) ----
// Read a Server-Sent-Events response, pulling text deltas via a provider-
// specific extractor and calling onToken(fullSoFar) as each lands. Returns the
// complete text. Honors the abort signal (the underlying fetch aborts the
// stream; we also bail the loop).
async function _aiStreamSSE(res, extractDelta, onToken, signal) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '', full = '';
  for (;;) {
    if (signal && signal.aborted) { try { reader.cancel(); } catch (_) {} const e = new Error('Aborted'); e.name = 'AbortError'; throw e; }
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, '').trim();
      buf = buf.slice(nl + 1);
      if (!line || line[0] === ':' || !line.startsWith('data:')) continue;   // skip blanks/comments/keepalives
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;
      let j; try { j = JSON.parse(payload); } catch (_) { continue; }
      const delta = extractDelta(j);
      if (delta) { full += delta; try { onToken(full); } catch (_) {} }
    }
  }
  return full.trim();
}

// While streaming, hide a (possibly partial) formlab-action block — never show
// the user raw action JSON mid-stream; the confirm card renders on finalize.
function _aiStripPartialAction(text) {
  const i = text.indexOf('```formlab-action');
  return i === -1 ? text : text.slice(0, i).trim();
}

// Anthropic Claude adapter — Messages API, called straight from the browser.
// The anthropic-dangerous-direct-browser-access header opts the request into
// CORS (otherwise the browser blocks it). System prompt is a top-level field;
// the user turn goes in messages[].
// `history` is the running transcript [{role:'user'|'assistant', content}] — the
// Claude Messages API takes it verbatim (same role names, string content).
// A system prompt carrying AI_PROMPT_CACHE_BREAK goes as two blocks, the first
// cached. Only text is returned: thinking blocks (empty by default) are skipped.
async function callClaudeAPI(key, systemPrompt, history, signal, onToken) {
  // Every AI request leaves through one of these (and the two PDF extract
  // calls in doc-extract.js): the owner's AI switch
  // (0114) is checked here too, so a report's AI summary or any later AI
  // feature can't send a member's workspace data when it is off.
  if (typeof flMemberAiAllowed === 'function' && !flMemberAiAllowed()) throw new Error((typeof flMemberAiOffWhy === 'function' ? flMemberAiOffWhy() : flMsg('ui.ai.tools.member_off', null, "The workspace owner has turned off the AI assistant for members of this workspace.")));
  const stream = !!onToken;
  const sys = String(systemPrompt || '');
  const cut = sys.indexOf(AI_PROMPT_CACHE_BREAK);
  const system = cut < 0 ? sys : [
    { type: 'text', text: sys.slice(0, cut), cache_control: { type: 'ephemeral' } },
    { type: 'text', text: sys.slice(cut + AI_PROMPT_CACHE_BREAK.length) },
  ];
  const models = [CLAUDE_MODEL, ..._CLAUDE_FALLBACKS].filter((m, i, a) => a.indexOf(m) === i);
  let useFallbacks = true, lastErr = null;
  for (let i = 0; i < models.length; i++) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: signal,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        ...(useFallbacks ? { 'anthropic-beta': CLAUDE_FALLBACK_BETA } : {})
      },
      body: JSON.stringify({
        model: models[i],
        max_tokens: stream ? CLAUDE_MAX_TOKENS_STREAM : CLAUDE_MAX_TOKENS,
        output_config: { effort: CLAUDE_EFFORT },
        system: system,
        messages: history,
        ...(useFallbacks ? { fallbacks: 'default' } : {}),
        ...(stream ? { stream: true } : {})
      })
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const msg = errJson?.error?.message || `HTTP ${res.status}`;
      if (useFallbacks && res.status === 400 && /fallback|beta/i.test(msg)) { useFallbacks = false; i--; continue; }
      if (_aiModelGone(res.status, msg) && i < models.length - 1) { lastErr = new Error(msg); continue; }
      throw new Error(msg);
    }

    let stop = '';
    if (stream && res.body && res.body.getReader) {
      const text = await _aiStreamSSE(res, j => {
        if (j && j.type === 'message_delta' && j.delta && j.delta.stop_reason) stop = j.delta.stop_reason;
        return (j && j.type === 'content_block_delta' && j.delta && j.delta.type === 'text_delta') ? (j.delta.text || '') : '';
      }, onToken, signal);
      if (!text) throw new Error(stop === 'refusal' ? flMsg('ui.ai.tools.claude_refused', null, "Claude declined to answer this request.") : flMsg('ui.docext.err_no_claude_response', null, "No response from Claude."));
      return text;
    }
    const data = await res.json();
    const text = (data?.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
    if (!text) throw new Error(data?.stop_reason === 'refusal' ? flMsg('ui.ai.tools.claude_refused', null, "Claude declined to answer this request.") : flMsg('ui.docext.err_no_claude_response', null, "No response from Claude."));
    return text;
  }
  throw lastErr || new Error(flMsg('ui.gem.no_model', { p0: 'Claude' }, "No {{p0}} model available."));
}

// One entry point for every AI text request (the assistant, report summaries):
// picks the adapter from the key's shape. Only Claude uses the cache marker;
// the others get the prompt without it. Mock keys have no model to call.
function callAiAPI(key, systemPrompt, history, signal, onToken) {
  const provider = _aiProviderForKey(key);
  if (provider === 'claude') return callClaudeAPI(key, systemPrompt, history, signal, onToken);
  const sys = String(systemPrompt || '').split(AI_PROMPT_CACHE_BREAK).join('');
  if (provider === 'groq') return callGroqAPI(key, sys, history, signal, onToken);
  if (provider === 'custom') return callCustomAPI(key, sys, history, signal, onToken);
  if (provider === 'mock') return Promise.resolve(flMsg('ui.gem.mock_mode_no_model_was_called_so_there_is_no_ai_text', null, "(Mock mode: no model was called, so there is no AI text here.)"));
  return callGeminiAPI(key, sys, history, signal, onToken);
}

// Groq Cloud adapter — OpenAI-compatible chat completions endpoint. Same
// system/user prompt contract as callGeminiAPI so handleGeminiSearch can
// swap freely based on the detected provider.
async function callGroqAPI(key, systemPrompt, history, signal, onToken) {
  // Every AI request leaves through one of these (and the two PDF extract
  // calls in doc-extract.js): the owner's AI switch
  // (0114) is checked here too, so a report's AI summary or any later AI
  // feature can't send a member's workspace data when it is off.
  if (typeof flMemberAiAllowed === 'function' && !flMemberAiAllowed()) throw new Error((typeof flMemberAiOffWhy === 'function' ? flMemberAiOffWhy() : flMsg('ui.ai.tools.member_off', null, "The workspace owner has turned off the AI assistant for members of this workspace.")));
  const stream = !!onToken;
  const models = [GROQ_MODEL, ..._GROQ_FALLBACKS].filter((m, i, a) => a.indexOf(m) === i);
  let lastErr = null;
  for (let i = 0; i < models.length; i++) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: signal,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${key}`
      },
      body: JSON.stringify({
        model: models[i],
        messages: [{ role: 'system', content: systemPrompt }, ...history],
        temperature: 0.4,
        max_tokens: AI_MAX_OUTPUT_TOKENS,
        ...(stream ? { stream: true } : {})
      })
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const msg = errJson?.error?.message || `HTTP ${res.status}`;
      if (_aiModelGone(res.status, msg) && i < models.length - 1) { lastErr = new Error(msg); continue; }
      throw new Error(msg);
    }

    if (stream && res.body && res.body.getReader) {
      const text = await _aiStreamSSE(res, j => j?.choices?.[0]?.delta?.content || '', onToken, signal);
      if (!text) throw new Error(flMsg('ui.ai.tools.no_response', { p0: 'Groq' }, "No response from {{p0}}."));
      return text;
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    if (!text) throw new Error(flMsg('ui.ai.tools.no_response', { p0: 'Groq' }, "No response from {{p0}}."));
    return text;
  }
  throw lastErr || new Error(flMsg('ui.gem.no_model', { p0: 'Groq' }, "No {{p0}} model available."));
}

// Custom OpenAI-compatible adapter — the endpoint the user configured in this browser
// (formlab_ai_custom). Same prompt/streaming contract as callGroqAPI.
async function callCustomAPI(key, systemPrompt, history, signal, onToken) {
  // Every AI request leaves through one of these (and the two PDF extract
  // calls in doc-extract.js): the owner's AI switch
  // (0114) is checked here too, so a report's AI summary or any later AI
  // feature can't send a member's workspace data when it is off.
  if (typeof flMemberAiAllowed === 'function' && !flMemberAiAllowed()) throw new Error((typeof flMemberAiOffWhy === 'function' ? flMemberAiOffWhy() : flMsg('ui.ai.tools.member_off', null, "The workspace owner has turned off the AI assistant for members of this workspace.")));
  const cfg = _aiCustomConfig();
  if (!cfg) throw new Error(flMsg('ui.ai.custom.err_no_config', null, "Custom endpoint is not configured."));
  const stream = !!onToken;
  const models = [cfg.model, ...cfg.fallbackModels].filter((m, i, a) => a.indexOf(m) === i);
  let lastErr = null;
  for (let i = 0; i < models.length; i++) {
    const res = await fetch(cfg.endpoint, {
      method: 'POST',
      signal: signal,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${key}`
      },
      body: JSON.stringify({
        model: models[i],
        messages: [{ role: 'system', content: systemPrompt }, ...history],
        temperature: 0.4,
        max_tokens: AI_MAX_OUTPUT_TOKENS,
        ...(stream ? { stream: true } : {})
      })
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const msg = errJson?.error?.message || `HTTP ${res.status}`;
      if (_aiModelGone(res.status, msg) && i < models.length - 1) { lastErr = new Error(msg); continue; }
      throw new Error(msg);
    }

    if (stream && res.body && res.body.getReader) {
      const text = await _aiStreamSSE(res, j => j?.choices?.[0]?.delta?.content || '', onToken, signal);
      if (!text) throw new Error(flMsg('ui.ai.tools.no_response', { p0: 'Custom' }, "No response from {{p0}}."));
      return text;
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    if (!text) throw new Error(flMsg('ui.ai.tools.no_response', { p0: 'Custom' }, "No response from {{p0}}."));
    return text;
  }
  throw lastErr || new Error(flMsg('ui.gem.no_model', { p0: 'Custom' }, "No {{p0}} model available."));
}

// A retired/unknown model id → retry the next candidate. Covers every provider:
// Google 404 "is no longer available", Anthropic 404 "model: … not found", Groq
// 400 "model_decommissioned" / "does not exist".
function _aiModelGone(status, msg) {
  return status === 404 || /no longer available|not found|is not supported|not supported for|decommission|does not exist|been deprecated/i.test(msg || '');
}

async function callGeminiAPI(key, systemPrompt, history, signal, onToken) {
  // Every AI request leaves through one of these (and the two PDF extract
  // calls in doc-extract.js): the owner's AI switch
  // (0114) is checked here too, so a report's AI summary or any later AI
  // feature can't send a member's workspace data when it is off.
  if (typeof flMemberAiAllowed === 'function' && !flMemberAiAllowed()) throw new Error((typeof flMemberAiOffWhy === 'function' ? flMemberAiOffWhy() : flMsg('ui.ai.tools.member_off', null, "The workspace owner has turned off the AI assistant for members of this workspace.")));
  const stream = !!onToken;
  const verb = stream ? 'streamGenerateContent?alt=sse&' : 'generateContent?';
  const body = {
    system_instruction: { parts: [{ text: systemPrompt }] },
    // Gemini uses role 'model' (not 'assistant') and a parts[] array per turn.
    contents: history.map(t => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.content }] })),
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: AI_MAX_OUTPUT_TOKENS
    }
  };

  // Try the configured model, then the fallback chain — but ONLY step down when
  // the failure is "this model is gone". The availability error is returned at
  // the initial response (before any tokens stream), so retrying is safe for the
  // streaming path too. Any other error (quota, bad key, network) throws as-is.
  const models = [GEMINI_MODEL, ..._GEMINI_FALLBACKS].filter((m, i, a) => a.indexOf(m) === i);
  let lastErr = null;
  for (let i = 0; i < models.length; i++) {
    // S2-13: the key goes in a header, never the address (addresses end up in logs and history).
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${models[i]}:${verb.replace(/[?&]$/, '')}`;
    const res = await fetch(url, {
      method: 'POST', signal: signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify(body)
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      const msg = errJson?.error?.message || `HTTP ${res.status}`;
      if (_aiModelGone(res.status, msg) && i < models.length - 1) { lastErr = new Error(msg); continue; }
      throw new Error(msg);
    }

    if (stream && res.body && res.body.getReader) {
      const text = await _aiStreamSSE(res, j => j?.candidates?.[0]?.content?.parts?.[0]?.text || '', onToken, signal);
      if (!text) throw new Error(flMsg('ui.docext.err_no_gemini_response', null, "No response from Gemini."));
      return text;
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error(flMsg('ui.docext.err_no_gemini_response', null, "No response from Gemini."));
    return text;
  }
  throw lastErr || new Error(flMsg('ui.gem.no_model', { p0: 'Gemini' }, "No {{p0}} model available."));
}
