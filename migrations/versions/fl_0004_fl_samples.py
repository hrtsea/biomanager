"""The samples drawn from batches and their lineage (modules/fl):
fl_sample (a sample, its batch and its parent sample, plus the actual
composition variants that make it what it is).
"""
from __future__ import annotations

from migrations.helpers import create_table

revision = "fl_0004_fl_samples"
down_revision = "fl_0003_fl_stock"
branch_labels = None
depends_on = None

TABLES = [
    "fl_sample",
]

def upgrade() -> None:
    for name in TABLES:
        create_table(name)

def downgrade() -> None:
    pass
