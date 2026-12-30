"""One-off refactor step: extract chem blocks from core files and move chem files."""
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / 'app'
CHEM = ROOT / 'modules' / 'chem'

for folder in (CHEM, CHEM / 'templates', CHEM / 'translations' / 'zh', CHEM / 'frontend',
               CHEM / 'tests', CHEM / 'tools', CHEM / 'docs'):
    folder.mkdir(parents=True, exist_ok=True)

def read(path: Path) -> str:
    return path.read_text(encoding='utf-8').replace('\r\n', '\n')

def write(path: Path, text: str) -> None:
    path.write_text(text.replace('\r\n', '\n'), encoding='utf-8', newline='\n')

def lines(path: Path) -> list[str]:
    return read(path).splitlines()

# 1. Extract chem ORM classes from app/models.py (already done on first partial run)
ml = lines(APP / 'models.py')
if 'class ChemicalReference(Base):' in ml:
    def take(start: int, end: int) -> str:
        return '\n'.join(ml[start - 1:end])
    consts = take(28, 29)
    first = take(218, 337)
    second = take(2130, 2568)
    models_src = (
        '"""Chemical domain ORM models (modules/chem): substance, lot, bottle, placement,\n'
        'controlled list and the reagent document flow, plus chemical experiments.\n\n'
        'Imported by app/models.py so Base.metadata registers them on start-up; the\n'
        'tables are created by migrations/versions/chem_0001..chem_0007.py.\n'
        '"""\nfrom __future__ import annotations\n\n'
        'from datetime import date, datetime\n\n'
        'from sqlalchemy import (BigInteger, Boolean, Date, DateTime, Float, ForeignKey,\n'
        '                        Index, Integer, String, Text, UniqueConstraint, text)\n'
        'from sqlalchemy.orm import Mapped, mapped_column, relationship\n\n'
        'from app.db import Base\n\n'
        + consts + '\n\n' + first + '\n\n' + second + '\n'
    )
    write(CHEM / 'models.py', models_src)
    for start, end in ((2130, 2569), (218, 338), (28, 30)):
        del ml[start - 1:end]
    write(APP / 'models.py', '\n'.join(ml) + '\n')

# 2. Extract DEFAULT_CHEMICALS from app/services.py (already done on first partial run)
sl = lines(APP / 'services.py')
if any(l.startswith('DEFAULT_CHEMICALS = [') for l in sl):
    start = next(i for i, l in enumerate(sl) if l.startswith('DEFAULT_CHEMICALS = ['))
    end = next(i for i in range(start, len(sl)) if sl[i] == ']')
    seed_block = '\n'.join(sl[start - 2:end + 1])
    write(CHEM / 'seed.py',
          '"""Built-in chemical references seeded into chem_substance.\n\n'
          '(name, CAS number, formula, notes): molecular weight comes from the formula\n'
          'via chemlib.molecular_weight, so a reference never disagrees with itself.\n'
          '"""\nfrom __future__ import annotations\n\n' + seed_block + '\n')
    del sl[start - 2:end + 1]
    s = '\n'.join(sl).replace('    ChemicalReference,\n', '').replace('    ControlledList,\n', '')
    write(APP / 'services.py', s)

# 3. Extract reaction helpers/route from app/lab_notebook.py (already done on first partial run)
nl = lines(APP / 'lab_notebook.py')
if any(l.startswith('# ---------------------------------------------------------------- reactions in notebook pages') for l in nl):
    start = next(i for i, l in enumerate(nl) if l.startswith('# ---------------------------------------------------------------- reactions in notebook pages'))
    end = next(i for i in range(start, len(nl)) if nl[i].startswith('# ---------------------------------------------------------------- built-in starters'))
    reaction_block = '\n'.join(nl[start:end])
    reaction_src = (
        '"""Server side of the notebook Reaction block (modules/chem).\n\n'
        'Only the lab records can say which substance a CAS number names and whether\n'
        'an equation balances; the block does its own arithmetic in the browser.\n'
        '"""\nfrom __future__ import annotations\n\n'
        'from flask import jsonify, request\n'
        'from sqlalchemy import select\n\n'
        'from app.db import SessionLocal\n'
        'from app.formutil import like_pattern\n'
        'from app.lab_notebook import _positive\n'
        'from app.models import ChemicalReference, InventoryItem\n\n'
        'from . import chemlib\n'
        'from .chemical_experiments import chemical_modules\n\n\n'
        + reaction_block
        .replace('    from .chemlib import FormulaError, cas_is_valid, molecular_weight\n'
                 '    from .models import ChemicalReference, InventoryItem\n', '')
        .replace('    from .chemlib import FormulaError, Reaction, balance_check\n', '')
        .replace('@bp.post("/api/reaction")\n', '')
        + '\n'
    )
    write(CHEM / 'notebook.py', reaction_src)
    del nl[start:end]
    write(APP / 'lab_notebook.py', '\n'.join(nl) + '\n')

# 4. Move pure chem files
moves = {
    'chemlib.py': 'chemlib.py',
    'controlled.py': 'controlled.py',
    'chem_cache.py': 'chem_cache.py',
    'chem_cache_routes.py': 'chem_cache_routes.py',
    'chemical_experiments.py': 'chemical_experiments.py',
    'chemical_experiments_routes.py': 'chemical_experiments_routes.py',
    'chemical_courses.py': 'chemical_courses.py',
    'reagent_workflow.py': 'reagent_workflow.py',
}
for src, dst in moves.items():
    shutil.move(str(APP / src), str(CHEM / dst))

for name in ('chem_borrows.html', 'chem_course.html', 'chem_course_report.html',
             'chem_courses.html', 'chem_experiment.html', 'chem_experiments.html'):
    shutil.move(str(APP / 'templates' / name), str(CHEM / 'templates' / name))

shutil.move(str(APP / 'translations' / 'zh' / 'chem.json'), str(CHEM / 'translations' / 'zh' / 'chem.json'))
shutil.move(str(ROOT / 'frontend' / 'src' / 'blocks' / 'reaction.js'), str(CHEM / 'frontend' / 'reaction.js'))
shutil.move(str(ROOT / 'tests' / 'js' / 'reaction.check.mjs'), str(CHEM / 'frontend' / 'reaction.check.mjs'))
shutil.move(str(ROOT / 'tools' / 'rename_chem_tables.py'), str(CHEM / 'tools' / 'rename_chem_tables.py'))
shutil.move(str(ROOT / 'docs' / '化学表规范与范式化设计.md'), str(CHEM / 'docs' / '化学表规范与范式化设计.md'))

for name in ('test_chem_cache.py', 'test_chemical_courses.py', 'test_chemical_experiments.py',
             'test_chemlib.py', 'test_controlled.py', 'test_reaction_block.py',
             'test_reagent_workflow.py'):
    shutil.move(str(ROOT / 'tests' / name), str(CHEM / 'tests' / name))

print('EXTRACTED_AND_MOVED')
