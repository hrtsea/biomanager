import json, re, collections, pathlib

root = pathlib.Path(r"E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227")
s = pathlib.Path(r"E:/steven/Documents/zotlab/formlab-i18n/js/i18n/fl-i18n-data.js").read_text(encoding="utf-8")
d = json.loads(re.search(r"window\.FL_I18N_DATA\s*=\s*(\{.*\})\s*;?\s*$", s, re.S).group(1))
en, zh = d["en"], d["zh-CN"]
byval = collections.defaultdict(list)
for k, v in en.items():
    byval[v.strip().lower()].append(k)

words = [
    "Sort by", "(1 active)", "Asc", "Desc", "+ Add sort column", "Clear all", "Close",
    "Move up", "Move down", "Remove this sort key", "Columns", "Reset", "Edit", "✕ Delete",
    "Delete", "Selected", "Delete Now", "Export ▾", "Print / PDF…", "Export the current list to CSV",
    "Print / Save as PDF", "Aggregate", "Layout", "Hide column", "first", "mean", "median",
    "min", "max", "std", "count", "last", "values", "donut", "pie", "bar", "hbar", "line",
    "No sort applied. Click", "below.", "Formula",
]
with open(root / "menu-dict-match.txt", "w", encoding="utf-8") as f:
    for w in words:
        ks = byval.get(w.strip().lower(), [])
        k = next((x for x in ks if x in zh), ks[0] if ks else None)
        f.write(f"{w:32s} || {(k + ' => ' + zh.get(k, '')) if k else 'NEW'}\n")
print("done")
