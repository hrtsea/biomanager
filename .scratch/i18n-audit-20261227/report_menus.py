import json, pathlib, collections

p = pathlib.Path(r"E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/scan-submenus.jsonl")
seen = {}
for line in p.read_text(encoding="utf-8").splitlines():
    if not line.strip():
        continue
    d = json.loads(line)
    seen[d["view"]] = d
out = []
for v, d in seen.items():
    out.append(f"=== {v} (triggers={d['triggers']})")
    for m in d["menus"]:
        out.append(f"  [{m['trigger']}] -> " + " | ".join(m["texts"][:20]))
text = "\n".join(out)
pathlib.Path(r"E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/menus-summary.txt").write_text(text, encoding="utf-8")
print("VIEWS", len(seen), "LINES", len(out))
