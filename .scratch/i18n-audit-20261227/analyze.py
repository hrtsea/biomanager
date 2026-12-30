import json, re, collections, pathlib

root = pathlib.Path(r"E:/steven/Documents/zotlab/.scratch/i18n-audit-20261227")
s = pathlib.Path(r"E:/steven/Documents/zotlab/formlab-i18n/js/i18n/fl-i18n-data.js").read_text(encoding="utf-8")
data = json.loads(re.search(r"window\.FL_I18N_DATA\s*=\s*(\{.*\})\s*;?\s*$", s, re.S).group(1))
en, zh = data["en"], data["zh-CN"]
byval = collections.defaultdict(list)
for k, v in en.items():
    byval[v.strip().lower()].append(k)
zh_re = re.compile(r"[\u4e00-\u9fff]")
brand_re = re.compile(r"^(TT|Lab|Free|Pro|EN|DOE|TTLab|formvix\.com|TTLab Free|TTLab v[\d.]+.*|ID|CSV|JSON|PNG|QR|Esc|⇧ \+ click)$", re.I)

def classify(items, out_prefix):
    known, mixed, unknown = collections.OrderedDict(), collections.OrderedDict(), collections.OrderedDict()
    for view, text, where in items:
        if brand_re.match(text.strip()):
            continue
        if zh_re.search(text):
            words = re.findall(r"[A-Za-z][A-Za-z0-9_-]{1,}", text)
            words = [w for w in words if w.lower() not in ("ttlab", "formvix", "sds", "coa", "sop", "doe", "ai", "pdf", "csv", "json", "png", "qr", "ghs", "cas", "ph", "ku", "rtd", "qac", "erp", "exc", "dsc", "tvc", "cpk", "r²", "bp", "rpm", "hplc", "cfu", "qc", "psa", "nv", "tga", "dh", "rh", "ppm")]
            if words:
                e = mixed.setdefault(text, {"how": set(), "views": set(), "words": words})
                e["how"].add(where); e["views"].add(view)
            continue
        keys = byval.get(text.strip().lower())
        if keys:
            # pick key that has zh translation
            k = next((x for x in keys if x in zh), keys[0])
            e = known.setdefault(text, {"key": k, "zh": zh.get(k, ""), "how": set(), "views": set()})
            e["how"].add(where); e["views"].add(view)
        else:
            e = unknown.setdefault(text, {"how": set(), "views": set()})
            e["how"].add(where); e["views"].add(view)
    for name, obj in (("known", known), ("mixed", mixed), ("unknown", unknown)):
        with open(root / f"{out_prefix}-{name}.txt", "w", encoding="utf-8") as f:
            for text, e in obj.items():
                extra = f" || {e['key']} => {e['zh']}" if name == "known" else (f" || words={e['words']}" if name == "mixed" else "")
                f.write(f"{text}{extra} | {','.join(sorted(e['how'])[:3])} | {','.join(sorted(e['views']))}\n")
        print(out_prefix, name, len(obj))
    return known, mixed, unknown

ui = []
for d in json.loads((root / "scan-ui.json").read_text(encoding="utf-8")):
    v = d["view"]
    for r in d["rows"]:
        ui.append((v, r["text"], r["sel"] + "/text"))
    for r in d["attrs"]:
        ui.append((v, r["text"], r["sel"] + "/" + r["attr"]))
    for r in d["mixed"]:
        ui.append((v, r["text"], r["sel"] + "/mixed"))

modals = []
for d in json.loads((root / "scan-modals.json").read_text(encoding="utf-8")):
    v = "弹窗/" + d["button"]
    for t in d["texts"]:
        modals.append((v, t, "modal/text"))
    for t in d["attrs"]:
        modals.append((v, t, "modal/attr"))

classify(ui, "fl-ui")
classify(modals, "fl-modals")
