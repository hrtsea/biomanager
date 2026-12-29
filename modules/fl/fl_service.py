"""The formlab module's rules: what a number means, and what may be saved.

Kept apart from the routes (modules/fl/fl_routes.py) so the arithmetic can be
checked without a browser, and apart from the models so the rules read as
rules rather than as column names.
"""
from __future__ import annotations

import json
from datetime import datetime

from sqlalchemy import func, select

from .models import (
    FlComposition,
    FlFormulaVersion,
    FlFormulation,
    FlIngredient,
    FlProcessStep,
    FlTheoreticalParam,
)

# A nested formulation may not go deeper than this, and may not name itself
# on the way down: a cycle is refused rather than followed.
MAX_DEPTH = 5

# The quantities a composition may be given in.
UNITS = ("g", "kg", "mg", "µg", "mL", "L", "µL", "mol", "mmol", "µmol")
MASS_UNITS = {"kg": 1000.0, "g": 1.0, "mg": 0.001, "µg": 0.000001}

# An ingredient's classes, and the detail fields each one reveals
# (formlab's DATA_MODEL.md, § Ingredient). A class's details are kept in the
# ingredient's `data` JSON under its key, so the record reads back as formlab's.
INGREDIENT_CLASSES = (
    "small-molecule", "surfactant", "polymer", "extract",
    "fragrance", "pigment", "sequence", "mixture",
)

CLASS_DETAIL_KEYS = {
    "extract": "extractDetails",
    "sequence": "sequenceDetails",
    "polymer": "polymerDetails",
    "surfactant": "surfactantDetails",
    "pigment": "pigmentDetails",
    "fragrance": "fragranceDetails",
}

# A class's detail field: its key and whether a number is what goes in it.
CLASS_DETAIL_FIELDS: dict[str, tuple[tuple[str, str], ...]] = {
    "extract": (("sourceType", "text"), ("plantPart", "text"), ("extractionMethod", "text"),
                ("extractRatio", "text"), ("activeMarker", "text"), ("origin", "text")),
    "sequence": (("purity", "number"), ("saltForm", "text"), ("pI", "number"),
                 ("lotAssay", "number"), ("endotoxin", "text")),
    "polymer": (("mn", "number"), ("mw", "number"), ("pdi", "number"), ("tg", "number"),
                ("backbone", "text"), ("endGroup", "text"), ("monomerRatio", "text")),
    "surfactant": (("hlb", "number"), ("charge", "text"), ("cmc", "text"), ("cloudPoint", "number")),
    "pigment": (("colorIndex", "text"), ("hex", "text"), ("particleSize", "number"),
                ("oilAbsorption", "number"), ("lightfastness", "number")),
    "fragrance": (("olfactiveFamily", "text"), ("note", "text"), ("ifraCategory", "text")),
}

# The regulatory statuses a jurisdiction's row may carry, and the ones that
# say "look again before you use this".
REGULATORY_STATUSES = ("listed", "exempt", "pending", "restricted", "not_listed", "banned")
REGULATORY_STOP = ("restricted", "banned", "pending")

# A document kept with an ingredient: an SDS, a CoA, or anything else.
DOC_KINDS = ("sds", "coa", "pds", "other")


class Problem(Exception):
    """A save that must be refused, and why (in words for the person)."""


def number(value) -> float | None:
    """A number someone typed, or None. A blank is not a zero."""
    text = str(value if value is not None else "").strip()
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        raise Problem("The numbers must be written as numbers.") from None


def positive(value, what: str) -> float:
    """A number that must be there and must not be negative."""
    got = number(value)
    if got is None:
        raise Problem(f"{what} is needed.")
    if got < 0:
        raise Problem(f"{what} cannot be negative.")
    return got


def in_mass(value: float, unit: str) -> float:
    """A mass in grams, whatever unit it was given in."""
    return value * MASS_UNITS.get((unit or "").strip(), 1.0)


# ---------------------------------------------------------------- the graph

def cycle_path(session, formulation_id: int, target_id: int) -> list[int]:
    """The way from `target_id` back to itself through sub-formulations.

    Empty when there is no cycle: a formulation may not contain itself, and
    no two may contain each other.
    """
    seen: list[int] = []
    stack = [(formulation_id, [formulation_id])]
    while stack:
        current, path = stack.pop()
        if current == target_id and len(path) > 1:
            return path
        if current in seen:
            continue
        seen.append(current)
        rows = session.execute(
            select(FlComposition.sub_formulation_id_fk)
            .where(FlComposition.formulation_id_fk == current)
            .where(FlComposition.sub_formulation_id_fk.isnot(None))
        ).scalars().all()
        for row in rows:
            if row not in path:
                stack.append((row, path + [row]))
    return []


def check_no_cycle(session, formulation_id: int, sub_id: int | None) -> None:
    """Refuse a composition that would close a loop."""
    if not sub_id:
        return
    if sub_id == formulation_id:
        raise Problem("A formulation cannot contain itself.")
    path = cycle_path(session, sub_id, formulation_id)
    if path:
        names = " → ".join(str(i) for i in path + [formulation_id])
        raise Problem(f"That would make a loop: {names}.")


def depth_of(session, formulation_id: int, seen: set[int] | None = None) -> int:
    """How deep the nesting goes below a formulation."""
    seen = seen or set()
    if formulation_id in seen:
        return 0
    seen.add(formulation_id)
    rows = session.execute(
        select(FlComposition.sub_formulation_id_fk)
        .where(FlComposition.formulation_id_fk == formulation_id)
        .where(FlComposition.sub_formulation_id_fk.isnot(None))
    ).scalars().all()
    if not rows:
        return 1
    return 1 + max(depth_of(session, row, seen) for row in rows)


# ---------------------------------------------------------------- the numbers

def cost_of(session, formulation_id: int) -> float:
    """What a formulation costs, counting what is inside what is inside it.

    An ingredient's cost is its own price for the amount used; a
    sub-formulation's cost is its own total, scaled by how much of it this
    formulation uses. A cycle is not followed (the caller has refused one).
    """
    total = 0.0
    rows = session.execute(
        select(FlComposition).where(FlComposition.formulation_id_fk == formulation_id)
    ).scalars().all()
    for row in rows:
        amount = row.amount or 0.0
        if row.ingredient_id_fk:
            ingredient = session.get(FlIngredient, row.ingredient_id_fk)
            if ingredient is None:
                continue
            per_unit = ingredient.cost_value or 0.0
            unit = (ingredient.cost_unit or "").strip()
            if unit and unit not in MASS_UNITS and unit not in ("kg", "g", "mg", "µg"):
                # Priced per something else (per litre, per item): the amount
                # given is taken as it stands.
                total += per_unit * amount
            else:
                total += per_unit * in_mass(amount, row.unit)
        elif row.sub_formulation_id_fk:
            sub = session.get(FlFormulation, row.sub_formulation_id_fk)
            if sub is None:
                continue
            sub_cost = cost_of(session, sub.id)
            if (row.unit or "g") in MASS_UNITS:
                # A sub-formulation's cost is for its whole batch; scale it by
                # the share of it that is used.
                total += sub_cost
            else:
                total += sub_cost * amount
    return round(total, 6)


def snapshot(session, formulation: FlFormulation) -> dict:
    """A formulation as it stands, ready to be kept as a version."""
    compositions = session.execute(
        select(FlComposition).where(FlComposition.formulation_id_fk == formulation.id)
        .order_by(FlComposition.position, FlComposition.id)
    ).scalars().all()
    steps = session.execute(
        select(FlProcessStep).where(FlProcessStep.formulation_id_fk == formulation.id)
        .order_by(FlProcessStep.step_order, FlProcessStep.id)
    ).scalars().all()
    params = session.execute(
        select(FlTheoreticalParam).where(FlTheoreticalParam.formulation_id_fk == formulation.id)
    ).scalars().all()
    return {
        "name": formulation.name,
        "version_label": formulation.version_label,
        "type": formulation.type,
        "status": formulation.status,
        "notes": formulation.notes,
        "composition": [
            {"ingredient_id": c.ingredient_id_fk, "sub_formulation_id": c.sub_formulation_id_fk,
             "amount": c.amount, "unit": c.unit, "role": c.role, "notes": c.notes}
            for c in compositions
        ],
        "steps": [{"step_order": s.step_order, "description": s.description} for s in steps],
        "theoretical_parameters": [
            {"name": p.name, "formula": p.formula, "unit": p.unit,
             "spec_min": p.spec_min, "spec_max": p.spec_max, "pinned": p.pinned}
            for p in params
        ],
        "cost": cost_of(session, formulation.id),
    }


def save_version(session, formulation: FlFormulation, by: str, note: str = "") -> FlFormulaVersion:
    """Leave an immutable snapshot of a formulation behind."""
    last = session.scalar(
        select(func.max(FlFormulaVersion.version_number))
        .where(FlFormulaVersion.formulation_id_fk == formulation.id)
    ) or 0
    version = FlFormulaVersion(
        formulation_id_fk=formulation.id,
        version_number=int(last) + 1,
        snapshot_at=datetime.utcnow(),
        snapshot_by=by,
        change_note=note,
        snapshot=json.dumps(snapshot(session, formulation), default=str),
    )
    session.add(version)
    return version


# ---------------------------------------------------------------- the ingredients

def text(form, key: str, max_len: int = 200) -> str:
    """A string someone typed, trimmed and capped to its column."""
    return str(form.get(key) or "").strip()[:max_len]


def range_number(form, key: str, what: str, low: float, high: float) -> float | None:
    """A number that must sit between its bounds — a purity, a molecular
    weight. Blank means none was given; a bad or out-of-range one is refused."""
    got = number(form.get(key))
    if got is None:
        return None
    if not low <= got <= high:
        raise Problem(f"{what} must be between {low:g} and {high:g}.")
    return got


def words(form, key: str) -> list[str]:
    """The comma-separated flags someone typed: allergens, GHS pictograms."""
    return [w.strip() for w in str(form.get(key) or "").split(",") if w.strip()]


def save_ingredient(session, form, ingredient: FlIngredient | None = None) -> FlIngredient:
    """An ingredient from a form's values, checked or refused (Problem).

    The columns the record is asked by everywhere (CAS, formula, MW, purity,
    class) get columns of their own; the safety, allergen, dietary, regulatory
    and per-class detail fields go into `data` as JSON, reading back as
    formlab's own record does.
    """
    name = text(form, "name", 200)
    if not name and ingredient is not None:
        name = ingredient.name      # a partial edit keeps the name it had
    if not name:
        raise Problem("Name is needed.")
    ingredient = ingredient or FlIngredient(name=name)
    ingredient.name = name
    ingredient.chemical_name = text(form, "chemical_name", 200)
    ingredient.cas = text(form, "cas", 40)
    ingredient.catalog = text(form, "catalog", 80)
    ingredient.supplier = text(form, "supplier", 200)
    ingredient.grade = text(form, "grade", 80)
    ingredient.state = text(form, "state", 40)
    ingredient.function = text(form, "function", 120)
    ingredient.storage = text(form, "storage", 120)
    ingredient.smiles = text(form, "smiles", 400)
    ingredient.mw = range_number(form, "mw", "Molecular weight", 0, 1e7)
    ingredient.density = range_number(form, "density", "Density", 0, 1e5)
    ingredient.density_unit = text(form, "density_unit", 20)
    ingredient.purity = range_number(form, "purity", "Purity", 0, 100)
    ingredient.ingredient_class = text(form, "ingredient_class", 60)
    if ingredient.ingredient_class and ingredient.ingredient_class not in INGREDIENT_CLASSES:
        raise Problem("That ingredient class is not one of the ones the form offers.")
    ingredient.notes = text(form, "notes", 10000)
    ingredient.updated_at = datetime.utcnow()

    data = json.loads(ingredient.data or "{}") if ingredient.id else {}
    data["safety"] = {
        "pictograms": words(form, "ghs_pictograms"),
        "hazardStatements": [s.strip() for s in text(form, "ghs_hazard_statements", 2000).split(";") if s.strip()],
    }
    data["allergens"] = words(form, "allergens")
    data["dietaryFlags"] = words(form, "dietary_flags")

    jurisdiction = text(form, "regulatory_jurisdiction", 40)
    status = text(form, "regulatory_status", 20)
    if status and status not in REGULATORY_STATUSES:
        raise Problem("That regulatory status is not one of the ones the form offers.")
    if jurisdiction and status:
        data["regulatory"] = [{"jurisdiction": jurisdiction, "status": status,
                               "note": text(form, "regulatory_note", 500)}]
    elif jurisdiction or status:
        raise Problem("A regulatory status needs its jurisdiction as well.")

    detail_key = CLASS_DETAIL_KEYS.get(ingredient.ingredient_class)
    if detail_key:
        details = {}
        for field, kind in CLASS_DETAIL_FIELDS.get(ingredient.ingredient_class, ()):
            raw = text(form, f"d_{field}", 200)
            if not raw:
                continue
            if kind == "number":
                details[field] = range_number(form, f"d_{field}", field.replace("_", " ").capitalize(), -1e9, 1e9)
            else:
                details[field] = raw
        if details:
            data[detail_key] = details
    ingredient.data = json.dumps(data)
    session.add(ingredient)
    return ingredient
