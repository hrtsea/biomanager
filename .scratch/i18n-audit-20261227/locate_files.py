import json, os, re
from collections import defaultdict

ROOT = "E:/steven/Documents/zotlab/formlab-i18n"
SKIP = ("node_modules", "fork", "test", "docs", "docs-cn", "_i18n-catalog", ".git", "tmp", "results", "supabase", "scripts")

files = []
for dirpath, dirnames, filenames in os.walk(ROOT):
    dirnames[:] = [d for d in dirnames if d not in SKIP]
    for fn in filenames:
        if fn.endswith((".js", ".html")):
            p = os.path.join(dirpath, fn)
            rel = os.path.relpath(p, ROOT).replace("\\", "/")
            if rel.startswith("js/i18n/"):
                continue
            files.append((rel, p))

contents = {}
for rel, p in files:
    try:
        contents[rel] = open(p, encoding="utf-8", errors="ignore").read()
    except OSError:
        pass

def clean(t):
    return re.sub(r"^(title|placeholder|aria-label)=", "", t).strip()

def search(phrase):
    if len(phrase) < 5:
        return []
    return [rel for rel, body in contents.items() if phrase in body]

def phrases(text):
    # whole text, then longest English runs
    out = [text]
    out += sorted(re.findall(r"[A-Za-z][A-Za-z0-9 _\-'’&/()+.]{11,}", text), key=len, reverse=True)
    return out

items = defaultdict(set)
for v in json.load(open("scan-60003-views.json", encoding="utf-8")):
    for k in ("rows", "attrs", "mixed"):
        for r in v.get(k, []):
            t = r["text"] if isinstance(r, dict) else r
            items[clean(t)].add("视图:" + v["view"])
for line in open("scan-60003-submenus.jsonl", encoding="utf-8"):
    v = json.loads(line)
    for m in v["menus"]:
        for t in m["texts"]:
            items[clean(t)].add("菜单:" + v["view"])
for f in ("scan-60003-modals.json", "scan-60003-rest.json", "scan-60003-settings.json", "scan-60003-settings2.json"):
    for v in json.load(open(f, encoding="utf-8")):
        for k in ("texts", "attrs"):
            for t in v.get(k, []):
                items[clean(t)].add("弹窗:" + (v.get("view") or v.get("button")))

out = []
for t, srcs in sorted(items.items()):
    exact, cand = [], []
    for p in phrases(t):
        hits = search(p)
        if hits:
            if p == t:
                exact = hits
            else:
                cand = hits
                break
    out.append((t, "; ".join(sorted(srcs)), ", ".join(exact[:6]), ", ".join(cand[:6])))

with open("60003-located.tsv", "w", encoding="utf-8") as f:
    for t, srcs, exact, cand in out:
        f.write("%s\t%s\t%s\t%s\n" % (t, srcs, exact, cand))
print("TOTAL", len(out), "EXACT", sum(1 for _, _, e, _ in out if e), "CAND", sum(1 for _, _, e, c in out if not e and c))
