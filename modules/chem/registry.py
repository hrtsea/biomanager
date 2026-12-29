"""Registration data for the chemistry module (imported by core registries)."""
from __future__ import annotations

TRACKED_CHEM_TABLES = frozenset({
    "chem_course", "chem_borrow_order", "chem_return_record",
    "chem_allocation_order", "chem_demand", "chem_manager_change_log",
    "chem_purchase_plan", "chem_purchase_order", "chem_controlled_list",
    "chem_experiment",
})

SYNCED_CHEM_TABLES = frozenset({
    "inventory_items", "chem_bottle", "chem_lot", "chem_placement",
    "chem_course", "chem_borrow_order", "chem_return_record",
    "chem_allocation_order", "chem_demand", "chem_manager_change_log",
    "chem_purchase_plan", "chem_purchase_order", "chem_controlled_list",
    "chem_experiment",
})

NAV_ENTRY = {
    "key": "chem", "label": "Chemical experiments", "short": "Chemistry", "icon": "flask",
    "endpoint": "chem.index", "match": ("chem.index", "chem.new", "chem.detail",
                                       "chem.update", "chem.demands", "chem.record_yield",
                                       "chem.register_product", "chem.start",
                                       "chem.courses", "chem.course", "chem.course_create",
                                       "chem.course_update", "chem.borrows",
                                       "chem.borrow_from_plan", "chem.borrow_decide",
                                       "chem.borrow_sign_out", "chem.borrow_return"),
}
