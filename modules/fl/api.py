"""The formlab module's JSON API (modules/fl/api.py): list, detail, save.

A thin seam over fl_ingredient so the Ingredient UI talks HTTP instead of
localStorage. Records are returned in the shape the ported UI renders:
{id, name, cas, ing_class, grade, state, function, supplier, pictograms,
allergens, used_in_formulas, extra}.
"""
from __future__ import annotations

import json
from datetime import datetime

from flask import Blueprint, g, jsonify, request
from sqlalchemy import select

from app.db import SessionLocal

from .models import FlIngredient

bp = Blueprint("fl_api", __name__, url_prefix="/api/fl")

ING_CLASSES = (
    "small-molecule", "surfactant", "polymer", "extract",
    "fragrance", "pigment", "sequence", "mixture", "packaging",
)

class Problem(ValueError):
    """A save that must be refused, and why (in words for the person)."""

def _record(row: FlIngredient) -> dict:
    try:
        data = json.loads(row.data or "{}")
    except ValueError:
        data = {}
    safety = data.get("safety") or {}
    return {
        "id": row.id,
        "name": row.name,
        "cas": row.cas,
        "ing_class": row.ingredient_class,
        "grade": row.grade,
        "state": row.state,
        "function": row.function,
        "supplier": row.supplier,
        "pictograms": list(safety.get("pictograms") or []),
        "allergens": list(data.get("allergens") or []),
        "used_in_formulas": bool(row.used_in_formulas),
        "extra": data.get("extra") or {},
    }

def list_ingredients(session) -> list[dict]:
    rows = session.scalars(select(FlIngredient).order_by(FlIngredient.name, FlIngredient.id)).all()
    return [_record(row) for row in rows]

def get_ingredient(session, ingredient_id: int) -> dict | None:
    row = session.get(FlIngredient, ingredient_id)
    return _record(row) if row is not None else None

def _text(payload: dict, key: str, max_len: int = 200) -> str:
    return str(payload.get(key) or "").strip()[:max_len]

def _words(payload: dict, key: str) -> list[str]:
    value = payload.get(key) or []
    if isinstance(value, str):
        value = value.split(",")
    return [str(v).strip()[:80] for v in value if str(v).strip()]

def save_ingredient(session, payload: dict, ingredient: FlIngredient | None = None) -> FlIngredient:
    """Create or update one ingredient from a JSON body, checked or refused."""
    if not isinstance(payload, dict):
        raise Problem("The request body must be a JSON object.")
    name = _text(payload, "name")
    if not name and ingredient is not None:
        name = ingredient.name
    if not name:
        raise Problem("Name is needed.")
    ingredient = ingredient or FlIngredient(name=name)
    ing_class = _text(payload, "ing_class", 60)
    if ing_class and ing_class not in ING_CLASSES:
        raise Problem("That ingredient class is not one of the ones the form offers.")
    extra = payload.get("extra")
    if extra is None:
        try:
            old = json.loads(ingredient.data or "{}") if ingredient.id else {}
        except ValueError:
            old = {}
        extra = old.get("extra") or {}
    if not isinstance(extra, dict):
        raise Problem("extra must be a JSON object.")

    ingredient.name = name
    ingredient.cas = _text(payload, "cas", 40)
    ingredient.grade = _text(payload, "grade", 80)
    ingredient.state = _text(payload, "state", 40)
    ingredient.function = _text(payload, "function", 120)
    ingredient.supplier = _text(payload, "supplier", 200)
    ingredient.ingredient_class = ing_class
    ingredient.used_in_formulas = bool(payload.get("used_in_formulas"))
    ingredient.updated_at = datetime.utcnow()
    ingredient.data = json.dumps({
        "safety": {"pictograms": _words(payload, "pictograms")},
        "allergens": _words(payload, "allergens"),
        "extra": extra,
    })
    session.add(ingredient)
    return ingredient

def _user_or_none():
    return g.get("user")

def _unauthorized():
    return jsonify({"ok": False, "error": "Not signed in"}), 401

@bp.get("/ingredients")
def api_list_ingredients():
    if _user_or_none() is None:
        return _unauthorized()
    with SessionLocal() as session:
        return jsonify({"ok": True, "ingredients": list_ingredients(session)})

@bp.get("/ingredients/<int:ingredient_id>")
def api_get_ingredient(ingredient_id: int):
    if _user_or_none() is None:
        return _unauthorized()
    with SessionLocal() as session:
        record = get_ingredient(session, ingredient_id)
    if record is None:
        return jsonify({"ok": False, "error": "Ingredient not found."}), 404
    return jsonify({"ok": True, "ingredient": record})

@bp.post("/ingredients")
def api_create_ingredient():
    if _user_or_none() is None:
        return _unauthorized()
    payload = request.get_json(silent=True)
    if payload is None:
        return jsonify({"ok": False, "error": "Send JSON."}), 400
    with SessionLocal() as session:
        try:
            row = save_ingredient(session, payload)
        except Problem as exc:
            return jsonify({"ok": False, "error": str(exc)}), 400
        session.commit()
        return jsonify({"ok": True, "ingredient": _record(row)}), 201

@bp.patch("/ingredients/<int:ingredient_id>")
def api_update_ingredient(ingredient_id: int):
    if _user_or_none() is None:
        return _unauthorized()
    payload = request.get_json(silent=True)
    if payload is None:
        return jsonify({"ok": False, "error": "Send JSON."}), 400
    with SessionLocal() as session:
        row = session.get(FlIngredient, ingredient_id)
        if row is None:
            return jsonify({"ok": False, "error": "Ingredient not found."}), 404
        try:
            save_ingredient(session, payload, row)
        except Problem as exc:
            return jsonify({"ok": False, "error": str(exc)}), 400
        session.commit()
        return jsonify({"ok": True, "ingredient": _record(row)})
