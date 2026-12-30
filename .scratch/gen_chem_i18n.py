"""One-off: create zh catalog entries for the ported chem templates."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app.app import app
from app import i18n

zh = i18n.catalog('zh')
env = app.jinja_env
missing = set()
for path in sorted((ROOT / 'app' / 'templates').glob('chem_*.html')):
    for _lineno, _func, message in env.extract_translations(path.read_text(encoding='utf-8')):
        texts = [message] if isinstance(message, str) else list(message or ())
        for text in (m for m in texts if m):
            if text not in zh:
                missing.add(text)

catalog = {}
for text in sorted(missing):
    if any('\u4e00' <= c <= '\u9fff' for c in text):
        catalog[text] = text
    else:
        catalog[text] = {"Chemical experiments": "化学实验"}[text]

out = ROOT / 'app' / 'translations' / 'zh' / 'chem.json'
out.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print('WROTE', out.name, len(catalog))
