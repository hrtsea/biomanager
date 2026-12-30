// ============================================================
// js/name-match.js — matching names people type to records.
// ------------------------------------------------------------
// Suppliers (build 33d) and clients (Team Phase 1, docs/team/CLIENTS_DESIGN.md)
// both turn free-text names into records. The rule is the same for both: names
// that are equal after tidying join automatically; near names (a typo, one name
// the start of the other) are only SUGGESTED, never merged by themselves.
// Each caller picks how strict "equal" is: suppliers compare flNameTidy
// ("Dow Inc." = "Dow", "Sigma-Aldrich" ≠ "Sigma Aldrich"), clients compare
// flNameKey (punctuation and spacing ignored too). Pure functions; no db.
// ============================================================

const _FL_NAME_SUFFIX_RE = /\b(inc|incorporated|ltd|limited|llc|gmbh|co|corp|corporation|company|ag|sa|plc|bv|nv|srl|s\.?a\.?|pty)\b\.?$/i;

// Case and spacing folded, trailing punctuation and one trailing company word
// dropped. A name that is only a company word keeps it ("Co" stays "co").
function flNameTidy(name) {
  let s = String(name == null ? '' : name).toLowerCase().replace(/\s+/g, ' ').trim();
  s = s.replace(/[\s,.\-]+$/g, '');
  const stripped = s.replace(_FL_NAME_SUFFIX_RE, '').replace(/[\s,.\-]+$/g, '').trim();
  return stripped || s;
}
// Letters and digits only, after tidying: "ACME, Inc." = "acme" = "A.C.M.E.".
function flNameKey(name) { return flNameTidy(name).replace(/[^\p{L}\p{N}]/gu, ''); }

function flEditDistance(a, b) {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

// Records whose name is close to `name` but not equal under opts.same (default
// flNameTidy): same letters ignoring punctuation / spacing, one the start of
// the other (4+ letters: "BASF" ~ "BASF SE"), or within 1–2 edits. Nearest
// first, then by name. opts.excludeId skips the record being edited;
// opts.limit (default 2).
function flNearNames(name, records, opts) {
  opts = opts || {};
  const same = opts.same || flNameTidy;
  const k = flNameKey(name), kn = same(name);
  if (k.length < 3) return [];
  const out = [];
  (records || []).forEach(r => {
    if (!r || r.id === opts.excludeId || same(r.name) === kn) return;
    const rk = flNameKey(r.name);
    if (!rk) return;
    let score = null;
    if (rk === k) score = 0;
    else if (Math.min(rk.length, k.length) >= 4 && (rk.startsWith(k) || k.startsWith(rk))) score = 1;
    else {
      const lim = Math.max(rk.length, k.length) <= 6 ? 1 : 2;
      if (Math.abs(rk.length - k.length) <= lim) { const d = flEditDistance(k, rk); if (d <= lim) score = 1 + d; }
    }
    if (score != null) out.push({ r, score });
  });
  out.sort((a, b) => a.score - b.score || String(a.r.name).localeCompare(String(b.r.name)));
  return out.slice(0, opts.limit || 2).map(x => x.r);
}

// "Did you mean X" → put X in the field and re-run whatever listens to it.
function flUseName(inputId, name) {
  const el = typeof document !== 'undefined' ? document.getElementById(inputId) : null;
  if (!el) return;
  el.value = name;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.focus();
}
