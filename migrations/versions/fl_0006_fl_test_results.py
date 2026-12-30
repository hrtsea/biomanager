"""Test results and their measurements (modules/fl): fl_test_result ties one
test to a sample or a batch, a method, and optionally the equipment and
template it was run with; fl_measurement holds one reading and the verdict
the server worked out from the method's spec; fl_test_result_doc keeps the
metadata of an instrument file stored under the lab's data directory.
"""
from __future__ import annotations

from migrations.helpers import create_table

revision = "fl_0006_fl_test_results"
down_revision = "fl_0005_fl_methods_equipment_presets"
branch_labels = None
depends_on = None

TABLES = [
    "fl_test_result",
    "fl_measurement",
    "fl_test_result_doc",
]

def upgrade() -> None:
    for name in TABLES:
        create_table(name)

def downgrade() -> None:
    pass
