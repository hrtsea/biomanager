"""Rewrite core imports in moved chem modules to absolute app.* paths."""
from pathlib import Path

CHEM = Path(__file__).resolve().parent.parent / 'modules' / 'chem'

def edit(name: str, pairs: list[tuple[str, str]]) -> None:
    p = CHEM / name
    text = p.read_text(encoding='utf-8').replace('\r\n', '\n')
    for old, new in pairs:
        assert old in text, f'{name}: missing {old!r}'
        text = text.replace(old, new)
    p.write_text(text, encoding='utf-8', newline='\n')

edit('chem_cache.py', [
    ('from . import lab, sync_clock',
     'from app import lab, sync_clock\nfrom app.models import InventoryItem, InventoryModule, SyncDeletion'),
    ('from .models import ChemBottle, ChemLot, ChemPlacement, InventoryItem, InventoryModule, SyncDeletion',
     'from .models import ChemBottle, ChemLot, ChemPlacement'),
])
edit('chem_cache_routes.py', [
    ('from . import chem_cache, lab\nfrom .db import SessionLocal\nfrom .models import ChemBottle, ChemPlacement, InventoryItem, InventoryModule',
     'from app import lab\nfrom app.db import SessionLocal\nfrom app.models import InventoryItem, InventoryModule\n\nfrom . import chem_cache\nfrom .models import ChemBottle, ChemPlacement'),
])
edit('chemical_experiments.py', [
    ('from .models import (ChemicalExperiment, ChemicalReference, ExperimentCourse,\n                     InventoryItem, ReagentDemand)',
     'from app.models import InventoryItem\n\nfrom .models import (ChemicalExperiment, ChemicalReference, ExperimentCourse,\n                     ReagentDemand)'),
    ('from . import inventory_service as inventories', 'from app import inventory_service as inventories'),
])
edit('chemical_experiments_routes.py', [
    ('from . import audit\n', 'from app import audit\n'),
    ('from .db import SessionLocal', 'from app.db import SessionLocal'),
    ('from .models import CHEMICAL_EXPERIMENT_KINDS, ChemicalExperiment, ExperimentCourse',
     'from .models import CHEMICAL_EXPERIMENT_KINDS, ChemicalExperiment, ExperimentCourse'),
    ('        from app.models import CHEMICAL_EXPERIMENT_KINDS\n', ''),
])
edit('reagent_workflow.py', [
    ('from .models import (ChemBottle, InventoryItem, InventoryModule, ReagentBorrowOrder,\n                     ReagentReturnRecord, ExperimentCourse)',
     'from app.models import InventoryItem, InventoryModule\n\nfrom .models import (ChemBottle, ReagentBorrowOrder,\n                     ReagentReturnRecord, ExperimentCourse)'),
    ('from . import inventory_service as inventories', 'from app import inventory_service as inventories'),
])
print('IMPORTS_REWRITTEN')
