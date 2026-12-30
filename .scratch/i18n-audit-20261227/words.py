import re, collections, pathlib

p = pathlib.Path(r"E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/fl-ui-mixed.txt")
c = collections.Counter()
ex = {}
for l in p.read_text(encoding="utf-8").splitlines():
    s = l.split(" || ")[0]
    for w in re.findall(r"[A-Za-z][A-Za-z0-9_-]{1,}", s):
        wl = w.lower()
        c[wl] += 1
        ex.setdefault(wl, l.split(" | ")[1][:70] if " | " in l else "")
with open(r"E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227/words.txt", "w", encoding="utf-8") as f:
    for w, n in c.most_common(160):
        f.write(f"{n:5d} {w:24s} {ex[w]}\n")
print("done")
