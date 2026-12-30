"""The test methods library, equipment records and procedure templates
(modules/fl): fl_test_method (a method, reused by every reading that measures
the same thing) and its fl_test_method_param rows; fl_equipment (a piece of
equipment a measurement is taken on); and fl_procedure_template (a step
preset) with its fl_procedure_template_param and fl_procedure_template_step
rows, laid down when the template is applied to a new test.
"""
from __future__ import annotations

from migrations.helpers import create_table

revision = "fl_0005_fl_methods_equipment_presets"
down_revision = "fl_0004_fl_samples"
branch_labels = None
depends_on = None

TABLES = [
    "fl_equipment",
    "fl_test_method",
    "fl_test_method_param",
    "fl_procedure_template",
    "fl_procedure_template_param",
    "fl_procedure_template_step",
]

def upgrade() -> None:
    for name in TABLES:
        create_table(name)

def downgrade() -> None:
    pass
