"""The formulation's batches and the lots and stock movements of its
materials (modules/fl): fl_batch (a quantity made from an exact version
snapshot), fl_lot (what arrived of an ingredient and where it stands) and
fl_stock_movement (the append-only ledger a lot's remaining quantity is
worked out from).
"""
from __future__ import annotations

from migrations.helpers import create_table

revision = "fl_0003_fl_stock"
down_revision = "fl_0002_fl_links"
branch_labels = None
depends_on = None

TABLES = [
    "fl_batch",
    "fl_lot",
    "fl_stock_movement",
]


def upgrade() -> None:
    for name in TABLES:
        create_table(name)


def downgrade() -> None:
    pass
