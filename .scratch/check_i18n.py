import sys
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app.app import app
from app import i18n

zh = i18n.catalog('zh')
env = app.jinja_env
paths = sorted((ROOT / 'app' / 'templates').glob('chem_*.html'))
print('PATHS', len(paths))
missing = []
for path in paths:
    src = path.read_text(encoding='utf-8')
    items = list(env.extract_translations(src))
    print('EXTRACT', path.name, len(items))
    for lineno, _func, message in items:
        texts = [message] if isinstance(message, str) else list(message or ())
        for text in (m for m in texts if m):
            if text not in zh:
                missing.append((path.name, text))
print('MISSING', len(missing))
zh_like = [t for _, t in missing if any('\u4e00' <= c <= '\u9fff' for c in t)]
en_like = sorted({t for _, t in missing if not any('\u4e00' <= c <= '\u9fff' for c in t)})
print('ZH_LIKE', len(zh_like), 'EN_LIKE', len(en_like))
print('EN_TEXTS', repr(en_like))
