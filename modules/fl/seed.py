"""Built-in example ingredients seeded into fl_ingredient for a new lab.

The nine records cover all nine ingredient classes, so the library's class
panels and chips have something to render on first start.
"""
from __future__ import annotations

DEFAULT_INGREDIENTS = [
    {"name": "Glycerin", "cas": "56-81-5", "ing_class": "small-molecule",
     "grade": "USP", "state": "liquid", "function": "Humectant|Solvent", "supplier": "Acme",
     "pictograms": ["GHS07"], "allergens": [], "used_in_formulas": True,
     "extra": {"smiles": "OCC(O)CO"}},
    {"name": "Aloe <extract>", "cas": "", "ing_class": "extract",
     "grade": "Cosmetic", "state": "liquid", "function": "Soothing", "supplier": "Botanica",
     "pictograms": [], "allergens": ["fragrance"], "used_in_formulas": True,
     "extra": {"source_type": "leaf", "botanical_name": "Aloe barbadensis",
               "plant_part": "leaf", "extract_ratio": "10:1", "active_marker": "Aloin ≥ 0.5%"}},
    {"name": "Iron oxide red", "cas": "1309-37-1", "ing_class": "pigment",
     "grade": "CI 77491", "state": "powder", "function": "Colorant", "supplier": "Pigment Co",
     "pictograms": [], "allergens": [], "used_in_formulas": False,
     "extra": {"hex": "#b91c1c", "color_index": "PR 101", "particle_size": 0.3}},
    {"name": "Polysorbate 80", "cas": "9005-65-6", "ing_class": "surfactant",
     "grade": "USP", "state": "liquid", "function": "Emulsifier|Solubilizer", "supplier": "Acme",
     "pictograms": ["GHS07"], "allergens": [], "used_in_formulas": True,
     "extra": {"smiles": "OCC(CO)O", "hlb": 15.0, "charge": "Nonionic", "cmc": "0.02 g/L"}},
    {"name": "PEG-400", "cas": "25322-68-3", "ing_class": "polymer",
     "grade": "Technical", "state": "liquid", "function": "Humectant", "supplier": "PolyLab",
     "pictograms": [], "allergens": [], "used_in_formulas": False,
     "extra": {"smiles": "*CCO*", "mn": 400, "mw": 420, "backbone": "Polyethylene"}},
    {"name": "Lavender oil", "cas": "8000-28-0", "ing_class": "fragrance",
     "grade": "Cosmetic", "state": "liquid", "function": "Fragrance", "supplier": "Botanica",
     "pictograms": ["GHS08"], "allergens": ["linalool", "limonene"], "used_in_formulas": True,
     "extra": {"olfactive_family": "Floral", "note_position": "Heart"}},
    {"name": "Signal peptide", "cas": "", "ing_class": "sequence",
     "grade": "Research", "state": "powder", "function": "Active", "supplier": "PolyLab",
     "pictograms": [], "allergens": [], "used_in_formulas": False,
     "extra": {"sequence": "MKWVTFISLLFLFSSAYS", "purity": 95.0, "salt_form": "TFA"}},
    {"name": "Propylene glycol blend", "cas": "", "ing_class": "mixture",
     "grade": "Technical", "state": "liquid", "function": "Solvent", "supplier": "Acme",
     "pictograms": [], "allergens": [], "used_in_formulas": False,
     "extra": {"components": [{"name": "Propylene glycol", "pct": 70, "cas": "57-55-6"},
                              {"name": "Water", "pct": 30, "cas": "7732-18-5"}]}},
    {"name": "Amber bottle 50 mL", "cas": "", "ing_class": "packaging",
     "grade": "Packaging", "state": "solid", "function": "Container", "supplier": "PackCo",
     "pictograms": [], "allergens": [], "used_in_formulas": False,
     "extra": {"kind": "Container", "material": "Glass", "capacity": {"value": 50, "unit": "mL"},
               "color": "Amber", "size": "24-410"}},
]
