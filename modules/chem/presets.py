"""Chemical inventory preset added by the chemistry module."""
from __future__ import annotations

from app.inventory import HAZARDS

GRADES = ["GR (guaranteed)", "AR (analytical)", "CP (chemically pure)", "LR (lab reagent)",
          "SP (spectral)", "HPLC", "ACS", "primary standard", "reference material"]

PRESET = {
    "label": "Reagent bottles",
    "icon": "mortar-pestle",
    "item_noun": "reagent bottle", "item_noun_plural": "reagent bottles",
    "blurb": "Every reagent bottle from purchase to scrap: CAS, grade and the controlled "
             "categories, who holds it, when it was opened and how long it keeps after that. "
             "Built for teaching labs that sign bottles out to students.",
    "features": ["storage", "sharing", "quantity", "supplier", "expiry", "received"],
    "category_label": "Kind",
    "categories": ["inorganic", "organic", "indicator", "buffer", "standard", "reference", "gas", "other"],
    "statuses": ["in stock", "in use", "low", "empty", "discarded"],
    "fields": [
        {"key": "cas", "label": "CAS", "type": "text", "icon": "barcode", "width": 92},
        {"key": "purity", "label": "Purity (%)", "type": "number", "icon": "gauge", "width": 72},
        {"key": "grade", "label": "Grade", "type": "select", "options": GRADES, "icon": "star", "width": 128},
        {"key": "hazard", "label": "Hazard", "type": "multiselect", "options": HAZARDS, "icon": "warning", "width": 140},
        {"key": "pack_size", "label": "Pack size", "type": "text", "icon": "box", "width": 88},
        {"key": "opened", "label": "Opened on", "type": "date", "icon": "calendar", "width": 100},
        {"key": "keeps_months", "label": "Keeps (months) after opening", "type": "number", "icon": "calendar-clock", "width": 104},
        {"key": "custodian", "label": "Custodian", "type": "text", "icon": "user", "width": 92},
        {"key": "course", "label": "Course / class", "type": "text", "icon": "notebook", "width": 112, "in_table": False},
    ],
}
