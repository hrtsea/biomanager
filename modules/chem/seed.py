"""Built-in chemical references seeded into chem_substance.

(name, CAS number, formula, notes): molecular weight comes from the formula
via chemlib.molecular_weight, so a reference never disagrees with itself.
"""
from __future__ import annotations

# a mix with no single substance (the PBS tablet equivalent) has neither
# and keeps the weight a lab weighs in itself.
DEFAULT_CHEMICALS = [
    ("NaCl", "7647-14-5", "NaCl", "Sodium chloride"),
    ("KCl", "7447-40-7", "KCl", "Potassium chloride"),
    ("Tris base", "77-86-1", "C4H11NO3", "Common buffer component"),
    ("EDTA", "60-00-4", "C10H16N2O8", "Chelating agent (free acid)"),
    ("Glucose", "50-99-7", "C6H12O6", "D-glucose"),
    ("Sucrose", "57-50-1", "C12H22O11", "Disaccharide"),
    ("HEPES", "7365-45-9", "C8H18N2O4S", "Buffering agent"),
    ("CaCl2", "10043-52-4", "CaCl2", "Calcium chloride (anhydrous)"),
    ("MgCl2", "7786-30-3", "MgCl2", "Magnesium chloride (anhydrous)"),
    ("PBS tablet equivalent", "", "", "Enter a custom MW if needed for tablets or mixes"),
]
