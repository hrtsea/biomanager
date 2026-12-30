import json, re, collections, pathlib

root = pathlib.Path(r"E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227")
s = pathlib.Path(r"E:/steven/Documents/zotlab/formlab-i18n/js/i18n/fl-i18n-data.js").read_text(encoding="utf-8")
d = json.loads(re.search(r"window\.FL_I18N_DATA\s*=\s*(\{.*\})\s*;?\s*$", s, re.S).group(1))
en, zh = d["en"], d["zh-CN"]
byval = collections.defaultdict(list)
for k, v in en.items():
    byval[v.strip().lower()].append(k)
zh_re = re.compile(r"[\u4e00-\u9fff]")

settings = json.loads((root / "scan-settings.json").read_text(encoding="utf-8"))
ai = json.loads((root / "scan-ai.json").read_text(encoding="utf-8"))
items = [(x["view"], t) for x in settings for t in x["texts"]]
items += [("AI 助手抽屉", t) for t in ai]

lines = []
for view, t in items:
    if zh_re.search(t):
        words = re.findall(r"[A-Za-z][A-Za-z0-9_-]{1,}", t)
        words = [w for w in words if w.lower() not in ("ttlab", "formvix", "zotlab", "ai", "pro", "csv", "json", "pdf", "api", "url", "mcp", "key", "ghs", "sds", "coa", "sop", "doe", "id", "uid", "erp", "qc")]
        if words:
            lines.append(f"[MIX] {view} | {t[:180]} | {words}")
        continue
    ks = byval.get(t.strip().lower(), [])
    k = next((x for x in ks if x in zh), ks[0] if ks else None)
    lines.append(f"[{'KNOWN ' + k + ' => ' + zh.get(k, '') if k else 'NEW'}] {view} | {t[:180]}")
(root / "settings-summary.txt").write_text("\n".join(lines), encoding="utf-8")
print("LINES", len(lines))
