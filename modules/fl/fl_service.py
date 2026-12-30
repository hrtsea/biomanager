"""The formlab module's rules: what a number means, and what may be saved.

Kept apart from the routes (modules/fl/fl_routes.py) so the arithmetic can be
checked without a browser, and apart from the models so the rules read as
rules rather than as column names.
"""
from __future__ import annotations

import json
import math
import re
from datetime import datetime
from itertools import zip_longest

from sqlalchemy import func, select

from .models import (
    FlBatch,
    FlComposition,
    FlCustomField,
    FlFormulaVersion,
    FlFormulation,
    FlIngredient,
    FlApproval,
    FlLot,
    FlMeasurement,
    FlProcessStep,
    FlSample,
    FlStockMovement,
    FlTestMethod,
    FlTestMethodParam,
    FlTestResult,
    FlTestResultDoc,
    FlTheoreticalParam,
    FlEquipment,
    FlProcedureTemplate,
    FlProcedureTemplateParam,
    FlProcedureTemplateStep,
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

def mass_grams(amount, unit) -> float | None:
    """A composition amount in grams, or None when the unit is not a mass."""
    u = (unit or "").strip()
    if u not in MASS_UNITS:
        return None
    return (amount or 0.0) * MASS_UNITS[u]


def _ingredient_row_cost(ingredient: FlIngredient, amount: float, unit: str) -> float:
    """What one composition row of an ingredient costs for its amount."""
    per = ingredient.cost_value
    if not per or per <= 0:
        return 0.0
    cost_unit = (ingredient.cost_unit or "").strip()
    if cost_unit in MASS_UNITS or cost_unit == "":
        grams = mass_grams(amount, unit)
        if grams is None:
            # no mass unit to convert: take the amount as it stands
            return per * amount
        per_gram = per / MASS_UNITS.get(cost_unit or "g", 1.0)
        return per_gram * grams
    return per * amount


def _sub_row_cost(session, sub: FlFormulation, amount: float, unit: str, seen: frozenset[int]) -> float:
    """What a parent's share of a sub-formulation costs.

    The sub's total is for its whole batch; the share used is the mass used
    over the batch mass. When no mass can be worked out the amount stands."""
    sub_total = cost_of(session, sub.id, seen)
    sub_rows = session.execute(
        select(FlComposition).where(FlComposition.formulation_id_fk == sub.id)
    ).scalars().all()
    sub_mass = sum(mass_grams(r.amount, r.unit) or 0.0 for r in sub_rows)
    used = mass_grams(amount, unit)
    if sub_mass > 0 and used is not None:
        return sub_total * (used / sub_mass)
    return sub_total * amount


def cost_breakdown(session, formulation_id: int, seen: frozenset[int] = frozenset()) -> dict:
    """What a formulation costs, counting what is inside what is inside it.

    An ingredient's cost is its own price for the amount used; a
    sub-formulation's cost is its own total, scaled by the share of its
    batch this formulation uses. A cycle is not followed.
    """
    if formulation_id in seen:
        return {"total": 0.0, "rows": []}
    seen = seen | {formulation_id}
    total = 0.0
    lines = []
    rows = session.execute(
        select(FlComposition).where(FlComposition.formulation_id_fk == formulation_id)
        .order_by(FlComposition.position, FlComposition.id)
    ).scalars().all()
    for row in rows:
        amount = row.amount or 0.0
        cost = 0.0
        name = ""
        if row.ingredient_id_fk:
            ingredient = session.get(FlIngredient, row.ingredient_id_fk)
            if ingredient is None:
                continue
            name = ingredient.name
            cost = _ingredient_row_cost(ingredient, amount, row.unit)
        elif row.sub_formulation_id_fk:
            sub = session.get(FlFormulation, row.sub_formulation_id_fk)
            if sub is None:
                continue
            name = sub.name
            cost = _sub_row_cost(session, sub, amount, row.unit, seen)
        else:
            continue
        total += cost
        lines.append({"kind": "sub" if row.sub_formulation_id_fk else "ingredient",
                      "name": name, "amount": amount, "unit": row.unit,
                      "cost": round(cost, 6)})
    return {"total": round(total, 6), "rows": lines}


def cost_of(session, formulation_id: int, seen: frozenset[int] = frozenset()) -> float:
    """The total of `cost_breakdown`."""
    return cost_breakdown(session, formulation_id, seen)["total"]


def composition_calc(session, formulation_id: int) -> list[dict]:
    """Each composition row with its mass, moles, equivalents and share.

    The maths follows BioManager's own formulation block: grams are the
    amount in a mass unit, moles are |grams| × purity / MW, equivalents are
    moles over the first row's moles (the basis), and the weight share is
    the row's grams over the whole net mass."""
    rows = session.execute(
        select(FlComposition).where(FlComposition.formulation_id_fk == formulation_id)
        .order_by(FlComposition.position, FlComposition.id)
    ).scalars().all()
    out = []
    for row in rows:
        name, mw, purity = "", None, None
        if row.ingredient_id_fk:
            ingredient = session.get(FlIngredient, row.ingredient_id_fk)
            if ingredient is not None:
                name, mw, purity = ingredient.name, ingredient.mw, ingredient.purity
        elif row.sub_formulation_id_fk:
            sub = session.get(FlFormulation, row.sub_formulation_id_fk)
            if sub is not None:
                name = sub.name
        grams = mass_grams(row.amount, row.unit)
        mol = None
        if grams is not None and mw and mw > 0:
            frac = (purity / 100.0) if purity and 0 < purity <= 100 else 1.0
            mol = abs(grams) * frac / mw
        out.append({
            "id": row.id, "kind": "sub" if row.sub_formulation_id_fk else "ingredient",
            "name": name, "amount": row.amount, "unit": row.unit, "role": row.role,
            "ingredient_id": row.ingredient_id_fk,
            "sub_formulation_id": row.sub_formulation_id_fk,
            "grams": grams, "mw": mw, "mol": mol, "eq": None, "wt": None,
            "notes": row.notes,
        })
    basis_mol = out[0]["mol"] if out else None
    total_grams = sum(r["grams"] for r in out if r["grams"] is not None)
    for idx, r in enumerate(out):
        if r["mol"] is not None:
            r["eq"] = 1.0 if idx == 0 else ((r["mol"] / basis_mol) if basis_mol else None)
        if r["grams"] is not None and total_grams > 0:
            r["wt"] = r["grams"] / total_grams * 100.0
    return out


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
    fields = session.execute(
        select(FlCustomField).where(FlCustomField.owner_kind == "formulation",
                                    FlCustomField.owner_id == formulation.id)
        .order_by(FlCustomField.id)
    ).scalars().all()
    return {
        "name": formulation.name,
        "version_label": formulation.version_label,
        "type": formulation.type,
        "status": formulation.status,
        "notes": formulation.notes,
        "linked_folder_id": formulation.linked_folder_id,
        "linked_page_id": formulation.linked_page_id,
        "composition": [
            {"ingredient_id": c.ingredient_id_fk, "sub_formulation_id": c.sub_formulation_id_fk,
             "sub_formula_version": _sub_version(session, c.sub_formulation_id_fk),
             "amount": c.amount, "unit": c.unit, "role": c.role, "notes": c.notes}
            for c in compositions
        ],
        "steps": [{"step_order": s.step_order, "description": s.description} for s in steps],
        "theoretical_parameters": [
            {"name": p.name, "formula": p.formula, "unit": p.unit,
             "spec_min": p.spec_min, "spec_max": p.spec_max, "pinned": p.pinned}
            for p in params
        ],
        "custom_fields": [{"field_name": f.field_name, "field_value": f.field_value,
                           "unit": f.unit} for f in fields],
        "cost": cost_of(session, formulation.id),
    }


def _sub_version(session, sub_id: int | None) -> int | None:
    """The sub-formulation's latest version number when the parent is saved."""
    if not sub_id:
        return None
    return session.scalar(
        select(func.max(FlFormulaVersion.version_number))
        .where(FlFormulaVersion.formulation_id_fk == sub_id)
    )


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
    ingredient.cost_value = range_number(form, "cost_value", "Cost", 0, 1e12)
    ingredient.cost_unit = text(form, "cost_unit", 20)
    ingredient.cost_currency = text(form, "cost_currency", 10)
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


# ---------------------------------------------------------------- the formulations

def _comp_rows(form) -> list[dict]:
    """The composition rows a form posted (flat lists, one entry per row)."""
    refs = form.getlist("comp_ref") if hasattr(form, "getlist") else []
    amounts = form.getlist("comp_amount") if hasattr(form, "getlist") else []
    units = form.getlist("comp_unit") if hasattr(form, "getlist") else []
    roles = form.getlist("comp_role") if hasattr(form, "getlist") else []
    notes = form.getlist("comp_notes") if hasattr(form, "getlist") else []
    rows = []
    for i, ref in enumerate(refs):
        ref = (ref or "").strip()
        if not ref:
            continue
        rows.append({
            "ref": ref,
            "amount": amounts[i] if i < len(amounts) else "",
            "unit": (units[i] if i < len(units) else "g") or "g",
            "role": (roles[i] if i < len(roles) else "") or "",
            "notes": (notes[i] if i < len(notes) else "") or "",
        })
    return rows


def _parse_ref(ref: str) -> tuple[str, int | None]:
    kind, _, value = ref.partition(":")
    try:
        return kind, int(value)
    except ValueError:
        return kind, None


def save_formulation(session, form, formulation: FlFormulation | None = None, by: str = "") -> FlFormulation:
    """A formulation from a form's values, checked or refused (Problem).

    The composition rows are saved into fl_composition (ingredient XOR
    sub-formulation), every sub-formulation is checked for a cycle and the
    nesting depth, and each save leaves an immutable version snapshot."""
    name = text(form, "name", 200)
    if not name and formulation is not None:
        name = formulation.name
    if not name:
        raise Problem("Name is needed.")
    creating = formulation is None
    formulation = formulation or FlFormulation(name=name)
    formulation.name = name
    formulation.version_label = text(form, "version_label", 80)
    formulation.type = text(form, "type", 60)
    formulation.status = text(form, "status", 60)
    formulation.notes = text(form, "notes", 10000)
    project_ref = text(form, "project_id", 20)
    if project_ref:
        try:
            formulation.project_id_fk = int(project_ref)
        except ValueError:
            formulation.project_id_fk = None
    else:
        formulation.project_id_fk = None
    formulation.updated_at = datetime.utcnow()
    session.add(formulation)
    session.flush()

    rows = _comp_rows(form)
    parsed = []
    for index, row in enumerate(rows):
        kind, ref_id = _parse_ref(row["ref"])
        if kind not in ("ingredient", "formulation") or not ref_id:
            raise Problem("Each composition row is an ingredient or a formulation.")
        if kind == "ingredient":
            if session.get(FlIngredient, ref_id) is None:
                raise Problem("That ingredient is not in the library any more.")
        else:
            if session.get(FlFormulation, ref_id) is None:
                raise Problem("That sub-formulation is not in the library any more.")
            check_no_cycle(session, formulation.id, ref_id)
            if depth_of(session, ref_id) >= MAX_DEPTH:
                raise Problem("That sub-formulation is nested too deeply.")
        amount = number(row["amount"])
        if amount is None:
            raise Problem("Each composition row needs an amount.")
        if amount < 0:
            raise Problem("An amount cannot be negative.")
        unit = row["unit"].strip()
        if unit not in UNITS:
            raise Problem("That composition unit is not one of the ones the form offers.")
        parsed.append((index, kind, ref_id, amount, unit, row["role"][:60], row["notes"][:2000]))

    old = session.execute(
        select(FlComposition).where(FlComposition.formulation_id_fk == formulation.id)
    ).scalars().all()
    for row in old:
        session.delete(row)
    for index, kind, ref_id, amount, unit, role, note in parsed:
        session.add(FlComposition(
            formulation_id_fk=formulation.id,
            position=index,
            ingredient_id_fk=ref_id if kind == "ingredient" else None,
            sub_formulation_id_fk=ref_id if kind == "formulation" else None,
            amount=amount, unit=unit, role=role, notes=note,
            owner=by or formulation.owner or "",
        ))
    session.flush()

    if creating:
        formulation.owner = by or formulation.owner or ""
    _save_steps(session, form, formulation, by)
    _save_params(session, form, formulation, by)
    _save_fields(session, form, formulation, by)
    _save_links(session, form, formulation)
    save_version(session, formulation, by, "Created." if creating else "")
    session.flush()
    return formulation


# ---------------------------------------------------------------- process and links

def _list_values(form, key: str) -> list[str]:
    """The flat list a form posted for one column of rows."""
    return [v for v in form.getlist(key)] if hasattr(form, "getlist") else []


def _save_steps(session, form, formulation: FlFormulation, by: str) -> None:
    """The process steps from the form, in the order it gave: existing rows
    are replaced, so removing one is leaving it out."""
    orders = _list_values(form, "step_order")
    descriptions = _list_values(form, "step_desc")
    parsed = []
    for i, description in enumerate(descriptions):
        description = description.strip()
        if not description:
            continue
        raw = orders[i] if i < len(orders) else ""
        order = number(raw)
        parsed.append((int(order) if order is not None else len(parsed) + 1,
                       description[:5000]))
    old = session.execute(
        select(FlProcessStep).where(FlProcessStep.formulation_id_fk == formulation.id)
    ).scalars().all()
    for row in old:
        session.delete(row)
    for order, description in parsed:
        session.add(FlProcessStep(formulation_id_fk=formulation.id, step_order=order,
                                  description=description, owner=by or formulation.owner or ""))
    session.flush()


def _save_params(session, form, formulation: FlFormulation, by: str) -> None:
    """The theoretical parameters from the form: name, formula, unit and the
    spec it must sit in. A row with no name is skipped."""
    names = _list_values(form, "param_name")
    formulas = _list_values(form, "param_formula")
    units = _list_values(form, "param_unit")
    lows = _list_values(form, "param_spec_min")
    highs = _list_values(form, "param_spec_max")
    parsed = []
    for i, name in enumerate(names):
        name = name.strip()
        if not name:
            continue
        unit = (units[i] if i < len(units) else "").strip()[:20]
        spec_min = number(lows[i]) if i < len(lows) else None
        spec_max = number(highs[i]) if i < len(highs) else None
        if spec_min is not None and spec_max is not None and spec_min > spec_max:
            raise Problem(f"{name}: the lower spec cannot be above the higher one.")
        parsed.append((name[:200], (formulas[i] if i < len(formulas) else "").strip()[:2000],
                       unit, spec_min, spec_max))
    old = session.execute(
        select(FlTheoreticalParam).where(FlTheoreticalParam.formulation_id_fk == formulation.id)
    ).scalars().all()
    for row in old:
        session.delete(row)
    for name, formula, unit, spec_min, spec_max in parsed:
        session.add(FlTheoreticalParam(formulation_id_fk=formulation.id, name=name, formula=formula,
                                       unit=unit, spec_min=spec_min, spec_max=spec_max,
                                       owner=by or formulation.owner or ""))
    session.flush()


def _save_fields(session, form, formulation: FlFormulation, by: str) -> None:
    """The custom fields the lab filled for this formulation: a name and a
    value each, no schema change. A row with no name and no value goes."""
    names = _list_values(form, "field_name")
    values = _list_values(form, "field_value")
    units = _list_values(form, "field_unit")
    parsed = []
    for i, name in enumerate(names):
        name, value = name.strip(), (values[i] if i < len(values) else "").strip()
        if not name and not value:
            continue
        if not name:
            raise Problem("A custom field needs a name for its value.")
        parsed.append((name[:120], value[:2000], (units[i] if i < len(units) else "").strip()[:20]))
    old = session.execute(
        select(FlCustomField).where(FlCustomField.owner_kind == "formulation",
                                    FlCustomField.owner_id == formulation.id)
    ).scalars().all()
    for row in old:
        session.delete(row)
    for name, value, unit in parsed:
        session.add(FlCustomField(owner_kind="formulation", owner_id=formulation.id,
                                  field_name=name, field_value=value, unit=unit,
                                  owner=by or formulation.owner or ""))
    session.flush()


def _save_links(session, form, formulation: FlFormulation) -> None:
    """The BioManager project folder and notebook page this formulation
    belongs to: references only, so a deleted one leaves an empty link."""
    for key, column in (("linked_folder_id", "linked_folder_id"),
                        ("linked_page_id", "linked_page_id")):
        raw = text(form, key, 20)
        if raw:
            try:
                setattr(formulation, column, int(raw))
            except ValueError:
                setattr(formulation, column, None)
        else:
            setattr(formulation, column, None)


# ---------------------------------------------------------------- batches, lots and the ledger

STOCK_QTY_MAX = 1e9
STOCK_REASONS = ("receive", "use", "adjust", "discard")
LOT_STATUSES = ("in_stock", "low", "used_up", "expired", "quarantined")

def qty_in(value, what: str) -> float:
    """A quantity a movement carries: there, a number, not negative, and
    small enough that adding two of them cannot float past the precision
    the ledger is read back with."""
    got = positive(value, what)
    if got > STOCK_QTY_MAX:
        raise Problem(f"{what} cannot be above {STOCK_QTY_MAX:g}.")
    return got


def lot_qty_remaining(session, lot_id: int) -> float:
    """What a lot holds, as the ledger says: its receipts and uses cancel to
    one number, so the ledgers and the stock always agree."""
    rows = session.execute(
        select(FlStockMovement.delta).where(FlStockMovement.lot_id_fk == lot_id)
        .order_by(FlStockMovement.id)
    ).scalars().all()
    return round(sum(rows), 6)


def create_batch(session, form, by: str) -> FlBatch:
    """A quantity made from a formulation, from the version snapshot the
    person names: what went in is bound to that snapshot for good."""
    formulation_ref = text(form, "formulation_id", 20)
    if not formulation_ref:
        raise Problem("A batch is made from a formulation.")
    try:
        formulation_id = int(formulation_ref)
    except ValueError:
        raise Problem("A batch is made from a formulation.") from None
    formulation = session.get(FlFormulation, formulation_id)
    if formulation is None:
        raise Problem("That formulation is not in the library any more.")
    version_ref = text(form, "version_id", 20)
    if not version_ref:
        raise Problem("A batch must name the version snapshot it was made from.")
    try:
        version_id = int(version_ref)
    except ValueError:
        raise Problem("A batch must name the version snapshot it was made from.") from None
    version = session.get(FlFormulaVersion, version_id)
    if version is None or version.formulation_id_fk != formulation_id:
        raise Problem("That version snapshot does not belong to this formulation.")
    batch = FlBatch(
        formulation_id_fk=formulation_id, version_id_fk=version_id,
        batch_number=text(form, "batch_number", 80),
        qty=range_number(form, "qty", "Quantity", 0, STOCK_QTY_MAX),
        unit=(text(form, "unit", 20) or "g"),
        made_by=by, made_at=datetime.utcnow(),
        notes=text(form, "notes", 2000),
    )
    batch.owner = by
    session.add(batch)
    session.flush()
    return batch


def save_lot(session, form, lot: FlLot | None = None, by: str = "") -> FlLot:
    """A material's lot, checked or refused (Problem). What it holds is not
    typed here: it arrives as a receive movement through move_stock()."""
    name_ref = text(form, "ingredient_id", 20)
    if lot is None:
        if not name_ref:
            raise Problem("A lot belongs to an ingredient.")
        try:
            ingredient_id = int(name_ref)
        except ValueError:
            raise Problem("A lot belongs to an ingredient.") from None
        if session.get(FlIngredient, ingredient_id) is None:
            raise Problem("That ingredient is not in the library any more.")
        lot = FlLot(ingredient_id_fk=ingredient_id)
        lot.owner = by
    else:
        ingredient_id = lot.ingredient_id_fk
    lot.lot_number = text(form, "lot_number", 120)
    if not lot.lot_number:
        raise Problem("A lot needs its lot number.")
    lot.unit = text(form, "unit", 20) or "g"
    if lot.unit not in UNITS:
        raise Problem("That lot unit is not one of the ones the form offers.")
    lot.supplier = text(form, "supplier", 200)
    lot.manufacturer = text(form, "manufacturer", 200)
    lot.purity = range_number(form, "purity", "Purity", 0, 100)
    expiry = text(form, "expiry_date", 10)
    if expiry:
        try:
            lot.expiry_date = datetime.strptime(expiry, "%Y-%m-%d").date()
        except ValueError:
            raise Problem("The expiry date is written as YYYY-MM-DD.") from None
    else:
        lot.expiry_date = None
    lot.location = text(form, "location", 200)
    lot.status = text(form, "status", 40)
    if lot.status and lot.status not in LOT_STATUSES:
        raise Problem("That lot status is not one of the ones the form offers.")
    lot.unit_cost = range_number(form, "unit_cost", "Unit cost", 0, 1e12)
    lot.notes = text(form, "notes", 2000)
    lot.updated_at = datetime.utcnow()
    session.add(lot)
    session.flush()
    return lot


def move_stock(session, form, by: str) -> FlStockMovement:
    """One change of a lot's quantity, refused unless the lot can take it:
    nothing leaves a lot it does not hold, and no movement is recorded
    without the ledger still agreeing with the stock."""
    lot_ref = text(form, "lot_id", 20)
    if not lot_ref:
        raise Problem("A movement is made against a lot.")
    try:
        lot_id = int(lot_ref)
    except ValueError:
        raise Problem("A movement is made against a lot.") from None
    lot = session.get(FlLot, lot_id)
    if lot is None:
        raise Problem("That lot is not in the library any more.")
    if not lot.lot_number or lot.expiry_date is None:
        raise Problem("A lot needs its lot number and expiry date before stock can move.")
    reason = text(form, "reason", 60)
    if reason not in STOCK_REASONS:
        raise Problem("A movement's reason is one of: " + ", ".join(STOCK_REASONS) + ".")
    delta = qty_in(form.get("delta"), "The quantity")
    # Receiving and adjusting go by what was typed (an adjustment may be a
    # correction either way, typed with its sign); using and discarding take
    # away whatever was typed.
    if reason in ("use", "discard"):
        delta = -delta
    unit = text(form, "unit", 20) or lot.unit
    if unit != lot.unit:
        raise Problem("A movement is counted in the lot's own unit.")
    holding = lot_qty_remaining(session, lot_id)
    after = round(holding + delta, 6)
    if after < 0:
        raise Problem(f"That would take the lot below zero: it holds {holding:g} {lot.unit}.")
    batch_id = None
    batch_ref = text(form, "batch_id", 20)
    if batch_ref:
        try:
            batch_id = int(batch_ref)
        except ValueError:
            raise Problem("That batch is not one of the lab's.") from None
        if session.get(FlBatch, batch_id) is None:
            raise Problem("That batch is not one of the lab's.")
    movement = FlStockMovement(
        ingredient_id_fk=lot.ingredient_id_fk, lot_id_fk=lot_id,
        delta=delta, unit=lot.unit, qty_after=after, reason=reason,
        batch_id_fk=batch_id, note=text(form, "note", 2000), actor=by,
        at=datetime.utcnow(),
    )
    movement.owner = by
    session.add(movement)
    session.flush()
    return movement


# ---------------------------------------------------------------- samples and lineage

SAMPLE_STATUSES = ("prepared", "in_testing", "completed", "failed", "discarded")


def _lineage_path(session, sample_id: int, seen: set[int] | None = None) -> list[int]:
    """A sample's chain back to its root: itself, then its parent, and so on.
    Returns the ids in order from the sample up, refusing a cycle."""
    seen = seen or set()
    path = [sample_id]
    current = sample_id
    while True:
        parent = session.get(FlSample, current).parent_sample_id_fk
        if not parent:
            break
        if parent in seen:
            raise Problem("That would make a loop in the sample lineage.")
        seen.add(parent)
        path.append(parent)
        current = parent
    return path


def lineage_of(session, sample_id: int) -> list[dict]:
    """The sample's lineage as records: the batch it came from and every
    sample up the chain, each named for the page to show and link."""
    path = _lineage_path(session, sample_id)
    out = []
    for sid in path:
        sample = session.get(FlSample, sid)
        batch = session.get(FlBatch, sample.batch_id_fk) if sample.batch_id_fk else None
        version = session.get(FlFormulaVersion, batch.version_id_fk) if batch else None
        formulation = session.get(FlFormulation, batch.formulation_id_fk) if batch else None
        out.append({
            "sample_id": sample.id, "sample_number": sample.sample_number or sample.uid,
            "parent_sample_id": sample.parent_sample_id_fk,
            "batch_id": batch.id if batch else None,
            "batch_number": batch.batch_number or batch.uid if batch else None,
            "version_number": version.version_number if version else None,
            "formulation_name": formulation.name if formulation else None,
        })
    return out


def save_sample(session, form, sample: FlSample | None = None, by: str = "") -> FlSample:
    """A sample drawn from a batch, or a variant derived from another sample.
    The batch and parent it names must exist, and a parent may not name this
    sample (or one below it) — the lineage may not loop."""
    batch_ref = text(form, "batch_id", 20)
    parent_ref = text(form, "parent_sample_id", 20)
    if sample is None:
        if not batch_ref and not parent_ref:
            raise Problem("A sample is drawn from a batch or derived from a sample.")

    batch_id = None
    batch = None
    if batch_ref:
        try:
            batch_id = int(batch_ref)
        except ValueError:
            raise Problem("That batch is not one of the lab's.") from None
        batch = session.get(FlBatch, batch_id)
        if batch is None:
            raise Problem("That batch is not one of the lab's.")

    parent_id = None
    if parent_ref:
        try:
            parent_id = int(parent_ref)
        except ValueError:
            raise Problem("That parent sample is not one of the lab's.") from None
        if session.get(FlSample, parent_id) is None:
            raise Problem("That parent sample is not one of the lab's.")

    if sample is None:
        sample = FlSample(batch_id_fk=batch_id, parent_sample_id_fk=parent_id)
        sample.owner = by
        if parent_id:
            # A variant inherits its parent's batch unless it names its own.
            parent = session.get(FlSample, parent_id)
            if not batch_id and parent.batch_id_fk:
                sample.batch_id_fk = parent.batch_id_fk
            if not sample.formulation_id_fk and parent.formulation_id_fk:
                sample.formulation_id_fk = parent.formulation_id_fk
    else:
        # An edit may move the sample to another batch or parent.
        if batch_id:
            sample.batch_id_fk = batch_id
        elif not parent_ref:
            sample.batch_id_fk = None
        if parent_id:
            sample.parent_sample_id_fk = parent_id
        elif not batch_ref:
            sample.parent_sample_id_fk = None

    # A sample may never name itself, or a sample already below it, as its
    # parent — that would make the lineage a loop.
    if sample.parent_sample_id_fk:
        _lineage_path(session, sample.parent_sample_id_fk, seen={sample.id})

    sample.sample_number = text(form, "sample_number", 80)
    if not sample.sample_number:
        raise Problem("A sample needs its sample number.")
    sample.unit = text(form, "unit", 20) or "g"
    if sample.unit not in UNITS and sample.unit != "units":
        raise Problem("That sample unit is not one of the ones the form offers.")
    sample.quantity = range_number(form, "quantity", "Quantity", 0, STOCK_QTY_MAX)
    sample.status = text(form, "status", 40)
    if sample.status and sample.status not in SAMPLE_STATUSES:
        raise Problem("That sample status is not one of the ones the form offers.")
    if not sample.formulation_id_fk and batch is not None:
        sample.formulation_id_fk = batch.formulation_id_fk
    sample.prepared_by = text(form, "prepared_by", 80) or by
    prepared = text(form, "prepared_date", 10)
    if prepared:
        try:
            sample.prepared_date = datetime.strptime(prepared, "%Y-%m-%d").date()
        except ValueError:
            raise Problem("The prepared date is written as YYYY-MM-DD.") from None
    else:
        sample.prepared_date = None
    variants = _variant_rows(form)
    sample.actual_variants = json.dumps(variants)
    sample.notes = text(form, "notes", 2000)
    sample.updated_at = datetime.utcnow()
    session.add(sample)
    session.flush()
    return sample


def _variant_rows(form) -> list[dict]:
    """A sample's actual composition, one row per ingredient."""
    rows = []
    for ref, amount, unit in zip(_list_values(form, "var_ref"),
                                 _list_values(form, "var_amount"),
                                 _list_values(form, "var_unit")):
        if not ref:
            continue
        kind, ident = _parse_ref(ref)
        if kind != "ingredient" or ident is None:
            raise Problem("A variant row names an ingredient.")
        rows.append({"ingredient_id": ident, "amount": number(amount), "unit": unit or "g"})
    return rows


# ---------------------------------------------------------------- test methods, equipment and presets

METHOD_TYPES = ("scalar", "ordinal", "categorical", "time_series")
EQUIPMENT_STATUSES = ("in_service", "out_of_service", "calibrating", "retired")


def _reference_id(session, form, key: str, model, what: str) -> int | None:
    """An optional reference someone typed: blank means none, a number that
    is not one of the lab's records is refused."""
    ref = text(form, key, 20)
    if not ref:
        return None
    try:
        ident = int(ref)
    except ValueError:
        raise Problem(f"{what} is not one of the lab's.") from None
    if session.get(model, ident) is None:
        raise Problem(f"{what} is not one of the lab's.")
    return ident


def _put(form, row, key: str, value, form_key: str | None = None) -> None:
    """A field the form actually sent replaces what is there; one it left out
    is untouched (so a small edit form cannot wipe a record)."""
    if (form_key or key) in form:
        setattr(row, key, value)


def save_test_method(session, form, method: FlTestMethod | None = None, by: str = "") -> FlTestMethod:
    """A test method and its parameter definitions. The parameters are the
    method's: name, the unit it reads in, and the method it defaults to."""
    name = text(form, "name", 200)
    if method is None:
        if not name:
            raise Problem("A test method needs its name.")
        method = FlTestMethod(name=name)
        method.owner = by
    _put(form, method, "name", name)
    method_type = text(form, "type", 40) or "scalar"
    if method_type not in METHOD_TYPES:
        raise Problem("A test method's type is one of: " + ", ".join(METHOD_TYPES) + ".")
    _put(form, method, "type", method_type)
    _put(form, method, "analyte", text(form, "analyte", 200))
    _put(form, method, "category", text(form, "category", 120))
    _put(form, method, "default_unit", text(form, "default_unit", 40))
    _put(form, method, "default_method", text(form, "default_method", 200))
    _put(form, method, "spec", text(form, "spec", 4000))
    _put(form, method, "decimals", _decimals(form))
    _put(form, method, "sop_text", text(form, "sop_text", 8000))
    _put(form, method, "sample_prep", text(form, "sample_prep", 8000))
    _put(form, method, "equipment_id_fk", _reference_id(session, form, "equipment_id", FlEquipment, "That equipment"), "equipment_id")
    _put(form, method, "calc_formula", text(form, "calc_formula", 8000))
    _put(form, method, "approved_by", text(form, "approved_by", 80) or by)
    _put(form, method, "notes", text(form, "notes", 4000))
    _put(form, method, "retired", text(form, "retired") in ("1", "true", "on"))
    method.updated_at = datetime.utcnow()
    session.add(method)
    session.flush()
    if "param_name" in form:
        _save_method_params(session, form, method)
    return method


def _decimals(form) -> int | None:
    ref = text(form, "decimals", 10)
    if not ref:
        return None
    got = number(ref)
    if got is None or not 0 <= got <= 12:
        raise Problem("The decimals must be a whole number between 0 and 12.")
    return int(got)


def _save_method_params(session, form, method: FlTestMethod) -> None:
    """The method's parameter rows, replaced each save (a row left blank is
    skipped)."""
    session.query(FlTestMethodParam).filter_by(method_id_fk=method.id).delete()
    for name, unit, method_ref in zip_longest(_list_values(form, "param_name"),
                                               _list_values(form, "param_unit"),
                                               _list_values(form, "param_method"), fillvalue=""):
        if not name:
            continue
        session.add(FlTestMethodParam(method_id_fk=method.id, name=name[:200],
                                      unit=(unit or "")[:40], method=(method_ref or "")[:200]))


def save_equipment(session, form, equipment: FlEquipment | None = None, by: str = "") -> FlEquipment:
    """A piece of equipment and its identity."""
    name = text(form, "name", 200)
    if equipment is None:
        if not name:
            raise Problem("A piece of equipment needs its name.")
        equipment = FlEquipment(name=name)
        equipment.owner = by
    else:
        equipment.name = name or equipment.name
    _put(form, equipment, "model", text(form, "model", 200))
    _put(form, equipment, "serial", text(form, "serial", 200))
    _put(form, equipment, "manufacturer", text(form, "manufacturer", 200))
    _put(form, equipment, "location", text(form, "location", 200))
    _put(form, equipment, "category", text(form, "category", 120))
    _put(form, equipment, "asset_tag", text(form, "asset_tag", 80))
    status = text(form, "status", 40)
    if status and status not in EQUIPMENT_STATUSES:
        raise Problem("That equipment status is not one of the ones the form offers.")
    _put(form, equipment, "status", status)
    _put(form, equipment, "notes", text(form, "notes", 4000))
    equipment.updated_at = datetime.utcnow()
    session.add(equipment)
    session.flush()
    return equipment


def save_template(session, form, template: FlProcedureTemplate | None = None, by: str = "") -> FlProcedureTemplate:
    """A step preset / procedure template with its equipment list, steps and
    parameter entries. Applying it is what lays those down in a new test."""
    name = text(form, "name", 200)
    if template is None:
        if not name:
            raise Problem("A procedure template needs its name.")
        template = FlProcedureTemplate(name=name)
        template.owner = by
    else:
        template.name = name or template.name
    _put(form, template, "description", text(form, "description", 8000))
    _put(form, template, "industry", text(form, "industry", 120))
    _put(form, template, "duration", range_number(form, "duration", "The duration", 0, 1e9))
    _put(form, template, "temperature", range_number(form, "temperature", "The temperature", -273, 1e4))
    _put(form, template, "rpm", range_number(form, "rpm", "The rpm", 0, 1e9))
    if "equip_name" in form:
        template.equipment_list = json.dumps(_equipment_list(form))
    _put(form, template, "notes", text(form, "notes", 4000))
    template.updated_at = datetime.utcnow()
    session.add(template)
    session.flush()
    if "step_desc" in form:
        _save_template_steps(session, form, template)
    if "tparam_name" in form:
        _save_template_params(session, form, template)
    return template


def _equipment_list(form) -> list[dict]:
    """The equipment a template uses, as name/id pairs (blanks skipped)."""
    rows = []
    for name, ref in zip_longest(_list_values(form, "equip_name"), _list_values(form, "equip_id"), fillvalue=""):
        if not name:
            continue
        entry = {"name": name[:200]}
        if ref:
            try:
                entry["equipment_id"] = int(ref)
            except ValueError:
                raise Problem("That equipment is not one of the lab's.") from None
        rows.append(entry)
    return rows


def _save_template_steps(session, form, template: FlProcedureTemplate) -> None:
    session.query(FlProcedureTemplateStep).filter_by(template_id_fk=template.id).delete()
    for order, description in zip_longest(_list_values(form, "step_order"), _list_values(form, "step_desc"), fillvalue=""):
        if not description:
            continue
        session.add(FlProcedureTemplateStep(template_id_fk=template.id,
                                            step_order=_step_order(order), description=description))


def _step_order(ref: str) -> int:
    got = number(ref)
    return int(got) if got is not None else 0


def _save_template_params(session, form, template: FlProcedureTemplate) -> None:
    session.query(FlProcedureTemplateParam).filter_by(template_id_fk=template.id).delete()
    for name, unit, method_ref in zip_longest(_list_values(form, "tparam_name"),
                                               _list_values(form, "tparam_unit"),
                                               _list_values(form, "tparam_method"), fillvalue=""):
        if not name:
            continue
        session.add(FlProcedureTemplateParam(template_id_fk=template.id, name=name[:200],
                                             unit=(unit or "")[:40], method=(method_ref or "")[:200]))


def apply_template(session, template: FlProcedureTemplate) -> dict:
    """What applying a template lays down for a new test: its steps in order
    and its parameter entries to be filled in."""
    steps = session.execute(
        select(FlProcedureTemplateStep).where(FlProcedureTemplateStep.template_id_fk == template.id)
        .order_by(FlProcedureTemplateStep.step_order)
    ).scalars().all()
    params = session.execute(
        select(FlProcedureTemplateParam).where(FlProcedureTemplateParam.template_id_fk == template.id)
        .order_by(FlProcedureTemplateParam.id)
    ).scalars().all()
    return {
        "steps": [{"step_order": s.step_order, "description": s.description} for s in steps],
        "params": [{"name": p.name, "unit": p.unit, "method": p.method} for p in params],
        "equipment": json.loads(template.equipment_list or "[]"),
    }

# ---------------------------------------------------------------- test results and readings

RESULT_STATUSES = ("in_testing", "completed", "passed", "failed")
RESULT_DOC_KINDS = ("instrument_export", "chromatogram", "certificate", "other")

def _spec_range_norm(raw: str) -> str:
    """Human ranges people write: '8,000 - 15,000', '5.0 - 7.5', '≥ 8', '≤ 9.5'."""
    s = str(raw or "").strip()
    s = re.sub(r"(^|\.\.|[^\d.,])([1-9]\d{0,2}(?:,\d{3})+)(?![\d,])",
               lambda m: m[1] + m[2].replace(",", ""), s)
    s = re.sub(r"^(-?\d*\.?\d+)\s*(?:-|–|—|to)\s*(-?\d*\.?\d+)$", r"\1..\2", s, flags=re.I)
    return re.sub(r"^≥\s*", ">=", re.sub(r"^≤\s*", "<=", s))

def parse_spec(raw: str, method_type: str = "scalar") -> dict | None:
    """The method's acceptance spec as a rule: '5..7', '>=8', '<=9.5', '=7'
    for numeric readings, '=pass | warn' for categorical ones."""
    s = str(raw or "").strip()
    if not s:
        return None
    if method_type == "categorical":
        m = re.fullmatch(r"=\s*(.+)", s)
        if not m:
            return None
        vals = [v.strip().lower() for v in m[1].split("|") if v.strip()]
        return {"allowed": vals} if vals else None
    s = _spec_range_norm(s)
    num = r"(-?\d*\.?\d+)"
    if (m := re.fullmatch(num + r"\s*\.\.\s*" + num, s)):
        return {"min": float(m[1]), "max": float(m[2])}
    if (m := re.fullmatch(r"\.\.\s*" + num, s)):
        return {"max": float(m[1])}
    if (m := re.fullmatch(num + r"\s*\.\.", s)):
        return {"min": float(m[1])}
    if (m := re.fullmatch(r">=\s*" + num, s)):
        return {"min": float(m[1])}
    if (m := re.fullmatch(r"<=\s*" + num, s)):
        return {"max": float(m[1])}
    if (m := re.fullmatch(r"=\s*" + num, s)):
        return {"min": float(m[1]), "max": float(m[1])}
    return None

def judge(method_type: str, spec: str, value: str) -> str:
    """The server's verdict for one reading, from the method's rule. A spec
    that cannot be read, or a value that is not a number where one is due,
    is refused rather than stored as a guess."""
    if not str(spec or "").strip():
        return "no_criteria"
    crit = parse_spec(spec, method_type)
    raw = str(value or "").strip()
    if not raw:
        raise Problem("Every reading needs a value.")
    if crit is None:
        raise Problem(f"The spec {spec!r} cannot be read as a rule.")
    if method_type == "categorical":
        return "pass" if raw.lower() in crit["allowed"] else "fail"
    got = number(raw)
    if got is None or not math.isfinite(got):
        raise Problem("The readings must be written as numbers.")
    if "min" in crit and got < crit["min"]:
        return "fail"
    if "max" in crit and got > crit["max"]:
        return "fail"
    return "pass"

def _measurement_rows(form, method: FlTestMethod) -> list[dict]:
    """Validate every reading before anything is written, so a missing,
    non-numeric or out-of-rule reading leaves no result behind."""
    names = _list_values(form, "param_name")
    values = _list_values(form, "param_value")
    units = _list_values(form, "param_unit")
    specs = _list_values(form, "param_spec")
    if not names:
        raise Problem("A test result needs at least one reading.")
    rows = []
    for name, value, unit, spec in zip_longest(names, values, units, specs, fillvalue=""):
        name = (name or "").strip()
        if not name:
            continue
        spec = (spec or "").strip() or method.spec
        if not (value or "").strip():
            raise Problem(f"The reading for {name} is missing.")
        rows.append({"param_name": name[:200], "value": value.strip()[:120],
                     "unit": (unit or "").strip()[:40], "spec": spec[:400],
                     "judgement": judge(method.type, spec, value)})
    if not rows:
        raise Problem("A test result needs at least one reading.")
    return rows

def _overall(rows: list[dict]) -> str:
    if any(r["judgement"] == "fail" for r in rows):
        return "fail"
    if all(r["judgement"] == "pass" for r in rows):
        return "pass"
    return "no_criteria"

def save_test_result(session, form, result: FlTestResult | None = None, by: str = "") -> FlTestResult:
    """One test of a sample or a batch, with its readings and their verdicts."""
    sample_ref = text(form, "sample_id", 20)
    batch_ref = text(form, "batch_id", 20)
    if not sample_ref and not batch_ref:
        raise Problem("A test result needs a sample or a batch.")
    if sample_ref and batch_ref:
        raise Problem("A test result names a sample or a batch, not both.")
    sample_id = _reference_id(session, form, "sample_id", FlSample, "That sample") if sample_ref else None
    batch_id = _reference_id(session, form, "batch_id", FlBatch, "That batch") if batch_ref else None
    method_id = _reference_id(session, form, "method_id", FlTestMethod, "That test method")
    if method_id is None:
        raise Problem("A test result needs its test method.")
    equipment_id = _reference_id(session, form, "equipment_id", FlEquipment, "That equipment")
    template_id = _reference_id(session, form, "template_id", FlProcedureTemplate, "That procedure template")
    method = session.get(FlTestMethod, method_id)
    rows = _measurement_rows(form, method)
    overall = _overall(rows)
    status = text(form, "status", 40)
    if status and status not in RESULT_STATUSES:
        raise Problem("That result status is not one of the ones the form offers.")
    tested = text(form, "tested_date", 10)
    if tested:
        try:
            tested_date = datetime.strptime(tested, "%Y-%m-%d").date()
        except ValueError:
            raise Problem("The tested date is written as YYYY-MM-DD.") from None
    else:
        tested_date = None
    if result is None:
        result = FlTestResult(sample_id_fk=sample_id, batch_id_fk=batch_id, method_id_fk=method_id,
                              equipment_id_fk=equipment_id, template_id_fk=template_id)
        result.owner = by
    for key, value in (("sample_id_fk", sample_id), ("batch_id_fk", batch_id),
                       ("method_id_fk", method_id), ("equipment_id_fk", equipment_id),
                       ("template_id_fk", template_id)):
        setattr(result, key, value)
    _put(form, result, "result_number", text(form, "result_number", 80))
    _put(form, result, "tested_date", tested_date, "tested_date")
    _put(form, result, "tested_by", text(form, "tested_by", 80) or by)
    _put(form, result, "status", status)
    result.overall = overall
    _put(form, result, "notes", text(form, "notes", 4000))
    result.updated_at = datetime.utcnow()
    session.add(result)
    session.flush()
    session.query(FlMeasurement).filter_by(result_id_fk=result.id).delete()
    for row in rows:
        session.add(FlMeasurement(result_id_fk=result.id, **row, owner=by))
    return result

# ---------------------------------------------------------------- approvals and signatures

APPROVAL_MODELS = {
    "fl_formulation": FlFormulation,
    "fl_batch": FlBatch,
    "fl_test_result": FlTestResult,
}
APPROVAL_DECISIONS = ("approve", "reject")

def approval_trail(session, record_type: str, record_id: int) -> list[FlApproval]:
    """Every submission of this record, oldest first."""
    return list(session.execute(
        select(FlApproval).where(FlApproval.record_type == record_type,
                                 FlApproval.record_id == record_id).order_by(FlApproval.id)
    ).scalars().all())

def approval_state(session, record_type: str, record_id: int) -> dict:
    """The record's current approval state and its trail."""
    trail = approval_trail(session, record_type, record_id)
    last = trail[-1] if trail else None
    return {"status": last.status if last else "", "released": bool(last and last.released),
            "current": last, "trail": trail}

def request_approval(session, form, by: str = "") -> FlApproval:
    """Submit a formulation, batch or test result for sign-off. A pending or
    approved record already has an active approval; a rejected one may be
    submitted again."""
    record_type = text(form, "record_type", 40)
    model = APPROVAL_MODELS.get(record_type)
    if model is None:
        raise Problem("Only a formulation, batch or test result can be sent for approval.")
    try:
        record_id = int(text(form, "record_id", 20))
    except ValueError:
        raise Problem("That record is not one of the lab's.") from None
    if session.get(model, record_id) is None:
        raise Problem("That record is not one of the lab's.")
    if approval_state(session, record_type, record_id)["status"] in ("pending", "approved"):
        raise Problem("That record already has an active approval.")
    row = FlApproval(record_type=record_type, record_id=record_id, status="pending",
                     requested_by=by, note=text(form, "note", 4000), owner=by)
    session.add(row)
    session.flush()
    return row

def decide_approval(session, approval: FlApproval, form, by: str = "") -> FlApproval:
    """The approver's decision, with the signature that makes it theirs."""
    if approval.status != "pending":
        raise Problem("Only a pending approval can be decided.")
    decision = text(form, "decision", 20)
    if decision not in APPROVAL_DECISIONS:
        raise Problem("An approval decision is either approve or reject.")
    signature = text(form, "signature", 200)
    if not signature:
        raise Problem("A decision needs the approver's signature.")
    approval.status = "approved" if decision == "approve" else "rejected"
    approval.decision = decision
    approval.decided_by = by
    approval.signature = signature
    approval.decided_at = datetime.utcnow()
    if "note" in form:
        approval.note = text(form, "note", 4000)
    approval.updated_at = datetime.utcnow()
    session.flush()
    return approval

def release_approval(session, approval: FlApproval) -> FlApproval:
    """Only an approved record may be marked released for downstream use."""
    if approval.status != "approved":
        raise Problem("Only an approved record can be released.")
    approval.released = True
    approval.updated_at = datetime.utcnow()
    session.flush()
    return approval


# ---------------------------------------------------------------- notebook links

# The record types a notebook page can @link: (model, detail endpoint, view
# argument, name column, @ label, noun for a missing-record message).
NOTEBOOK_RECORDS = {
    "fl_formulation": (FlFormulation, "fl.formulation", "formulation_id", "name", "Formulation", "Formulation"),
    "fl_batch": (FlBatch, "fl.batch", "batch_id", "batch_number", "Batch", "Batch"),
    "fl_sample": (FlSample, "fl.sample", "sample_id", "sample_number", "Sample", "Sample"),
    "fl_test_result": (FlTestResult, "fl.result", "result_id", "result_number", "Test result", "Test result"),
}

def notebook_mention_types() -> list[dict]:
    """The @ words that link a notebook page to a formlab record."""
    from app.i18n import gettext
    return [{"key": key, "label": gettext(spec[4]), "noun": gettext(spec[5])}
            for key, spec in NOTEBOOK_RECORDS.items()]

def notebook_search(session, record_type: str, query: str, limit: int) -> list[dict]:
    """Matches for the @ menu: a number finds that record, words find its
    name or uid."""
    from app.formutil import _record_number, like_pattern
    from app.i18n import gettext
    spec = NOTEBOOK_RECORDS.get(record_type)
    if spec is None:
        return []
    model, _endpoint, _arg, name_field, label, _noun = spec
    stmt = select(model)
    if query:
        like = like_pattern(query)
        found = getattr(model, name_field).ilike(like, escape="\\") | model.uid.ilike(like, escape="\\")
        number = _record_number(query)
        if number is not None:
            stmt = stmt.where(found | (model.id == number)).order_by(model.id != number)
        else:
            stmt = stmt.where(found)
    rows = session.scalars(stmt.order_by(model.id.desc()).limit(limit)).all()
    return [{"type": record_type, "type_label": gettext(label), "id": row.id,
             "name": getattr(row, name_field) or "",
             "label": f"#{row.id} · {getattr(row, name_field) or row.uid or '(no name)'}"}
            for row in rows]

def notebook_lookup(session, record_type: str, record_id: int) -> dict | None:
    """What the popover on an @<fl_type> <id> chip shows, for a record that
    still exists and is visible to whoever is signed in."""
    from app.i18n import gettext
    spec = NOTEBOOK_RECORDS.get(record_type)
    if spec is None:
        return None
    model, _endpoint, _arg, name_field, label, _noun = spec
    row = session.get(model, record_id)
    if row is None:
        return None
    name = getattr(row, name_field) or row.uid or f"#{record_id}"
    fields = [("UID", row.uid), ("Owner", row.owner)]
    if record_type == "fl_formulation":
        fields += [("Version", row.version_label), ("Status", row.status)]
    elif record_type == "fl_batch":
        fields += [("Amount", " ".join(v for v in (row.qty, row.unit) if v)), ("Made by", row.made_by)]
    elif record_type == "fl_sample":
        fields += [("Status", row.status), ("Prepared by", row.prepared_by)]
    elif record_type == "fl_test_result":
        fields += [("Status", row.status), ("Verdict", row.overall), ("Tested by", row.tested_by)]
    return {"ok": True, "label": f"#{record_id} · {name}", "type_label": gettext(label),
            "name": name, "fields": [[k, str(v)] for k, v in fields if v]}


# ---------------------------------------------------------------- list views and export

LIST_COLUMNS = {
    "ingredients": [("name", "Name"), ("cas", "CAS"), ("ingredient_class", "Class"),
                    ("mw", "MW"), ("purity", "Purity"), ("regulatory", "Regulatory"),
                    ("docs", "Documents")],
    "formulations": [("name", "Name"), ("version_label", "Version label"),
                     ("status", "Status"), ("cost", "Cost")],
    "batches": [("batch_number", "Batch"), ("formulation", "Formulation"),
                ("qty", "Quantity"), ("made_by", "Made by"), ("made_at", "Made at")],
    "samples": [("sample_number", "Sample"), ("batch", "From batch"),
                ("parent", "Derived from"), ("quantity", "Quantity"),
                ("status", "Status"), ("prepared_by", "Prepared by")],
    "results": [("number", "Result"), ("sample", "Sample"), ("batch", "Batch"),
                ("method", "Test method"), ("overall", "Verdict"), ("tested_by", "Tested by")],
}
LIST_TITLES = {
    "ingredients": "Ingredients", "formulations": "Formulations", "batches": "Batch",
    "samples": "Samples", "results": "Test results",
}
# (filter key, allowed values or None for a free-text search)
LIST_FILTERS = {
    "ingredients": (("q", None), ("class", INGREDIENT_CLASSES)),
    "formulations": (("q", None), ("status", None)),
    "batches": (("q", None),),
    "samples": (("q", None), ("status", SAMPLE_STATUSES)),
    "results": (("q", None), ("overall", ("pass", "fail", "no_criteria"))),
}
VIEW_MAX = 20
VIEW_NAME_MAX = 60

def _view_key(table: str, username: str) -> str:
    return f"fl_views:{table}:{username}"

def clean_columns(table: str, columns) -> list[str]:
    """A subset of the table's columns in the order asked for, with no
    unknowns or repeats."""
    allowed = [key for key, _label in LIST_COLUMNS[table]]
    if not columns:
        return list(allowed)
    seen, out = set(), []
    for key in columns:
        key = str(key)
        if key not in allowed or key in seen:
            raise Problem("That column is not one this table offers.")
        seen.add(key)
        out.append(key)
    return out

def list_filters(table: str, args) -> dict[str, str]:
    """Only the filters this table offers, with values from its choices."""
    allowed = dict(LIST_FILTERS[table])
    for key in args:
        if key not in allowed:
            raise Problem("That filter is not one this table offers.")
    out = {}
    for key, choices in allowed.items():
        value = str(args.get(key) or "").strip()[:200]
        if value and choices is not None and value not in choices:
            raise Problem("That filter is not one this table offers.")
        if value:
            out[key] = value
    return out

def list_cells(table: str, row: dict) -> list[str]:
    """The text of each column in a row, as the table and its exports show
    it — one source for the screen, the CSV and the print view."""
    from app.i18n import gettext
    out = []
    for key, _label in LIST_COLUMNS[table]:
        value = row.get(key)
        if key == "regulatory":
            regs = (row.get("data") or {}).get("regulatory") or []
            out.append("; ".join(f"{r.get('jurisdiction', '')}: {gettext(r.get('status', ''))}"
                                 for r in regs))
        elif key in ("ingredient_class", "overall") or (table == "samples" and key == "status"):
            out.append(gettext(value) if value else "")
        elif key == "purity" and value is not None:
            out.append(f"{value}%")
        elif key == "cost" and value is not None:
            out.append(f"{value:.2f}")
        elif key in ("mw", "qty", "quantity") and value is not None:
            amount = f"{value:g}"
            out.append(f"{amount} {row.get('unit') or ''}".strip() if key in ("qty", "quantity") else amount)
        else:
            out.append(str(value) if value is not None else "")
    return out

def filter_list_rows(table: str, rows: list[dict], filters: dict[str, str]) -> list[dict]:
    q = (filters.get("q") or "").casefold()
    fields = {"class": "ingredient_class"}
    out = []
    for row in rows:
        if q and not any(q in cell.casefold() for cell in row["cells"]):
            continue
        if any(row.get(fields.get(key, key)) != value for key, value in filters.items() if key != "q"):
            continue
        out.append(row)
    return out

def list_view_state(session, table: str, username: str) -> dict:
    """This person's saved columns and named views for one table, kept with
    the lab in app_settings so they follow them to another computer."""
    from app import inventory_service
    try:
        raw = json.loads(inventory_service.get_setting(session, _view_key(table, username), "{}") or "{}")
    except ValueError:
        raw = {}
    if not isinstance(raw, dict):
        raw = {}
    default = clean_columns(table, raw.get("default") or None)
    views = {}
    for name, cols in (raw.get("views") or {}).items():
        if isinstance(name, str) and 0 < len(name.strip()) <= VIEW_NAME_MAX and isinstance(cols, list):
            try:
                views[name.strip()] = clean_columns(table, cols)
            except Problem:
                continue
    active = raw.get("active") or ""
    if active not in views:
        active = ""
    return {"default": default, "views": views, "active": active,
            "columns": views[active] if active else default}

def save_list_view_state(session, table: str, username: str, state: dict) -> dict:
    from app import inventory_service
    views = {}
    for name, cols in (state.get("views") or {}).items():
        if len(views) >= VIEW_MAX:
            break
        views[name] = clean_columns(table, cols)
    active = state.get("active") or ""
    cleaned = {"default": clean_columns(table, state.get("default") or None),
               "views": views, "active": active if active in views else ""}
    inventory_service.set_setting(session, _view_key(table, username),
                                  json.dumps(cleaned, ensure_ascii=False))
    return cleaned
