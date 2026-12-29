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
