"""The leading formlab module tables are created in fl_0001 (modules/fl).

fl_ingredient is the ingredient library. Its table comes from the model
(modules/fl/models.py); the helper only creates what is missing, since
create_all() may have run first. Disabling the module never drops any of it.
"""
from __future__ import annotations

from migrations.helpers import create_table

revision = "fl_0001_fl_core"
down_revision = "chem_0007_inventory_item_version"
branch_labels = None
depends_on = None

TABLES = [
    "fl_ingredient",
]

def upgrade() -> None:
    for name in TABLES:
        create_table(name)

def downgrade() -> None:
    pass
