"""The formlab Ingredient UI pilot, rendered inside BioManager's own shell.

Records come from fl_ingredient (ORM) through modules/fl/api.py and are
embedded for the first render; the page script refreshes them over HTTP.
No localStorage.
"""
from __future__ import annotations

from flask import Blueprint, render_template

from app.db import SessionLocal
from app.web import login_required

from .api import list_ingredients

bp = Blueprint("fl", __name__, url_prefix="/fl",
               static_folder="frontend", static_url_path="/static")

@bp.route("/ingredients")
@login_required
def ingredients():
    with SessionLocal() as session:
        records = list_ingredients(session)
    return render_template("fl_ingredients.html", ingredients=records)
