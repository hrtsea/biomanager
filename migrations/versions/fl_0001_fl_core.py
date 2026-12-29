"""The formlab module's core tables (modules/fl): the projects and clients
formulations are made for, the ingredients and their documents, and the
formulations themselves — their composition, process steps, theoretical
parameters, custom fields and version snapshots.

The table structures come from the models (modules/fl/models.py); the helper
only creates what is missing, since create_all() may have run first.
Disabling the module (BIOMANAGER_MODULES) never drops any of it: the tables
and the data stay, so enabling it again finds everything as it was.
"""
from __future__ import annotations

from migrations.helpers import create_table

revision = "fl_0001_fl_core"
down_revision = "0065_box_also_holds"
branch_labels = None
depends_on = None

TABLES = [
    "fl_client",
    "fl_project",
    "fl_ingredient",
    "fl_ingredient_doc",
    "fl_formulation",
    "fl_composition",
    "fl_process_step",
    "fl_theoretical_param",
    "fl_custom_field",
    "fl_formula_version",
]

def upgrade() -> None:
    for name in TABLES:
        create_table(name)

def downgrade() -> None:
    pass
