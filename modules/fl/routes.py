"""The formlab Ingredient UI pilot, rendered inside BioManager's own shell.

ponytail: S1 is UI-only and uses demo records; S2 replaces this list with
`fl_ingredient` ORM records served by modules/fl/api.py. No localStorage.
"""
from __future__ import annotations

from flask import Blueprint, render_template

from app.web import login_required

bp = Blueprint("fl", __name__, url_prefix="/fl",
               static_folder="frontend", static_url_path="/static")

DEMO_INGREDIENTS = [
    {"id": 1, "name": "Glycerin", "cas": "56-81-5", "ing_class": "small-molecule",
     "grade": "USP", "function": "Humectant", "supplier": "Acme",
     "pictograms": ["GHS07"], "allergens": [], "extra": {"smiles": "OCC(O)CO"}},
    {"id": 2, "name": "Aloe <extract>", "cas": "", "ing_class": "extract",
     "grade": "Cosmetic", "function": "Soothing", "supplier": "Botanica",
     "pictograms": [], "allergens": ["fragrance"],
     "extra": {"source_type": "leaf", "botanical_name": "Aloe barbadensis"}},
    {"id": 3, "name": "Iron oxide red", "cas": "1309-37-1", "ing_class": "pigment",
     "grade": "CI 77491", "function": "Colorant", "supplier": "Pigment Co",
     "pictograms": [], "allergens": [], "extra": {"hex": "#b91c1c", "ci": "77491"}},
]


@bp.route("/ingredients")
@login_required
def ingredients():
    return render_template("fl_ingredients.html", ingredients=DEMO_INGREDIENTS)
