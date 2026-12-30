import json, re, collections, pathlib

root = pathlib.Path(r"E:/steven/Documents/zotlab/formlab")
p = root / "js/i18n/fl-i18n-data.js"
s = p.read_text(encoding="utf-8")
m = re.search(r"window\.FL_I18N_DATA\s*=\s*(\{.*\})\s*;?\s*$", s, re.S)
data = json.loads(m.group(1))
print("TOP KEYS", list(data.keys()))
for k, v in data.items():
    print(" ", k, type(v).__name__, len(v) if hasattr(v, "__len__") else "")
    if isinstance(v, dict):
        print("   sample", list(v.items())[:3])
