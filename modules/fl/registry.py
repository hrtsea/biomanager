"""What the formlab module registers with the core.

The core asks each module for the same few things (app/app.py, app/audit.py,
app/sync_clock.py, app/i18n.py), so they are named here once rather than
repeated in each of them.
"""
from __future__ import annotations

# The tables whose changes go into the Audit log while the module is on.
TRACKED_FL_TABLES = frozenset({
    "fl_project", "fl_client", "fl_ingredient", "fl_ingredient_doc",
    "fl_formulation", "fl_composition", "fl_process_step", "fl_theoretical_param",
    "fl_custom_field", "fl_formula_version",
    "fl_batch", "fl_lot", "fl_stock_movement", "fl_sample",
    "fl_test_method", "fl_test_method_param", "fl_equipment",
    "fl_procedure_template", "fl_procedure_template_param", "fl_procedure_template_step",
    "fl_test_result", "fl_measurement", "fl_test_result_doc", "fl_approval",
})

# The tables a device keeps a copy of, and whose changes carry a version
# number (app/sync_clock.py). The ledger is not copied: a device works out
# what each lot holds from its own movements.
SYNCED_FL_TABLES = frozenset({
    "fl_project", "fl_client", "fl_ingredient", "fl_ingredient_doc",
    "fl_formulation", "fl_composition", "fl_process_step", "fl_theoretical_param",
    "fl_custom_field", "fl_formula_version",
    "fl_batch", "fl_lot", "fl_sample",
    "fl_test_method", "fl_test_method_param", "fl_equipment",
    "fl_procedure_template", "fl_procedure_template_param", "fl_procedure_template_step",
    "fl_test_result", "fl_measurement", "fl_test_result_doc", "fl_approval",
})

# The navigation entry: a section of its own in the sidebar (variant B),
# holding the module's places. `endpoint` is where it opens; `match` is the
# endpoints that light it up as the one being read.
NAV_ENTRY = {
    "key": "fl", "label": "FormLab", "short": "FormLab", "icon": "flask",
    "endpoint": "fl.index", "match": ("fl.index",),
}
