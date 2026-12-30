"""Local DOE, analysis and reports for the formlab module.

Everything is worked out from this lab's own fl_ records with the same
cost and verdict rules the detail pages use, so an analysis number can
always be traced back to a formulation, an ingredient price or a reading.
Reports are files under <data_dir>/fl-reports/ (inside the lab's backup
scope); refreshing a page simply runs these queries again.
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from pathlib import Path

from sqlalchemy import select

from app.paths import data_dir
from app.sheet_export import csv_text

from . import fl_service
from .models import (
    FlComposition, FlFormulation, FlIngredient, FlMeasurement, FlTestMethod, FlTestResult,
)

REPORT_DIR = "fl-reports"
REPORT_NAME = re.compile(r"^fl-analysis-\d{8}-\d{6}-\d{6}\.(csv|json)$")
SWEEP = 0.10


def report_folder() -> Path:
    folder = data_dir() / REPORT_DIR
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def cost_table(session) -> list[dict]:
    """Every formulation's cost, with the lines that add up to it."""
    out = []
    for form in session.scalars(select(FlFormulation).order_by(FlFormulation.name, FlFormulation.id)):
        breakdown = fl_service.cost_breakdown(session, form.id)
        out.append({"id": form.id, "name": form.name, "version_label": form.version_label,
                    "total": breakdown["total"], "rows": breakdown["rows"]})
    return out


def reading_summary(session) -> list[dict]:
    """One row per method and reading name, judged with the method's rule."""
    methods = {m.id: m for m in session.scalars(select(FlTestMethod))}
    results = {r.id: r for r in session.scalars(select(FlTestResult))}
    grouped: dict[tuple[str, str, str, str], dict] = {}
    for reading in session.scalars(select(FlMeasurement).order_by(FlMeasurement.id)):
        result = results.get(reading.result_id_fk)
        method = methods.get(result.method_id_fk) if result else None
        spec = reading.spec or (method.spec if method else "")
        key = (method.name if method else "", reading.param_name, spec, reading.unit or "")
        entry = grouped.setdefault(key, {"method": key[0], "parameter": key[1],
                                          "spec": key[2], "unit": key[3],
                                          "count": 0, "pass": 0, "fail": 0,
                                          "no_criteria": 0, "numbers": []})
        entry["count"] += 1
        verdict = fl_service.judge(method.type if method else "scalar", spec, reading.value)
        entry[verdict] += 1
        value = fl_service.number(reading.value)
        if value is not None:
            entry["numbers"].append(value)
    out = []
    for entry in grouped.values():
        values = entry.pop("numbers")
        entry["min"] = round(min(values), 6) if values else None
        entry["max"] = round(max(values), 6) if values else None
        entry["mean"] = round(sum(values) / len(values), 6) if values else None
        out.append(entry)
    return sorted(out, key=lambda e: (e["method"], e["parameter"]))


def scenario_cost(session, formulation_id: int, amounts: dict[int, float]) -> float:
    """Cost when given composition rows are tried at different amounts."""
    total = 0.0
    rows = session.execute(select(FlComposition).where(
        FlComposition.formulation_id_fk == formulation_id)).scalars().all()
    for row in rows:
        amount = amounts.get(row.id, row.amount or 0.0)
        if row.ingredient_id_fk:
            ingredient = session.get(FlIngredient, row.ingredient_id_fk)
            if ingredient is not None:
                total += fl_service._ingredient_row_cost(ingredient, amount, row.unit)
        elif row.sub_formulation_id_fk:
            sub = session.get(FlFormulation, row.sub_formulation_id_fk)
            if sub is not None:
                total += fl_service._sub_row_cost(session, sub, amount, row.unit, frozenset({formulation_id}))
    return round(total, 6)


def doe_scenarios(session) -> list[dict]:
    """A one-factor-at-a-time mixture sweep: what ±10% of one component does
    to the total cost of the formulation that contains it."""
    out = []
    for form in session.scalars(select(FlFormulation).order_by(FlFormulation.name, FlFormulation.id)):
        rows = session.execute(
            select(FlComposition).where(FlComposition.formulation_id_fk == form.id)
            .order_by(FlComposition.position, FlComposition.id)).scalars().all()
        baseline = fl_service.cost_of(session, form.id)
        for row in rows:
            amount = row.amount or 0.0
            if amount <= 0:
                continue
            component = ""
            if row.ingredient_id_fk:
                ingredient = session.get(FlIngredient, row.ingredient_id_fk)
                component = ingredient.name if ingredient else ""
            elif row.sub_formulation_id_fk:
                sub = session.get(FlFormulation, row.sub_formulation_id_fk)
                component = sub.name if sub else ""
            if not component:
                continue
            low = scenario_cost(session, form.id, {row.id: amount * (1 - SWEEP)})
            high = scenario_cost(session, form.id, {row.id: amount * (1 + SWEEP)})
            out.append({
                "formulation": form.name, "component": component,
                "amount": amount, "unit": row.unit, "baseline": baseline,
                "low_amount": round(amount * (1 - SWEEP), 6), "low_cost": low,
                "high_amount": round(amount * (1 + SWEEP), 6), "high_cost": high,
                "spread": round(high - low, 6),
            })
    return out


def report_data(session) -> dict:
    costs = cost_table(session)
    readings = reading_summary(session)
    scenarios = doe_scenarios(session)
    return {"made_at": datetime.utcnow().isoformat(timespec="seconds"),
            "costs": costs, "readings": readings, "scenarios": scenarios}


def _csv_rows(data: dict) -> list[list[str]]:
    rows = [["Section", "Item", "Detail", "Value", "Unit"]]
    for cost in data["costs"]:
        rows.append(["Cost", cost["name"], "Total", f"{cost['total']:.2f}", ""])
        for line in cost["rows"]:
            rows.append(["Cost", cost["name"], f"{line['kind']}: {line['name']}",
                         f"{line['cost']:.6f}", line["unit"]])
    for r in data["readings"]:
        rows.append(["Reading", r["method"], f"{r['parameter']} ({r['spec']})",
                     f"n={r['count']} pass={r['pass']} fail={r['fail']} "
                     f"min={r['min']} max={r['max']} mean={r['mean']}", r["unit"]])
    for s in data["scenarios"]:
        rows.append(["DOE", s["formulation"], s["component"],
                     f"baseline={s['baseline']:.6f} low={s['low_cost']:.6f} "
                     f"high={s['high_cost']:.6f} spread={s['spread']:.6f}", s["unit"]])
    return rows


def write_report(session) -> dict:
    """Write one CSV and one JSON report under the lab's data directory."""
    data = report_data(session)
    stamp = datetime.utcnow().strftime("%Y%m%d-%H%M%S-%f")
    stem = f"fl-analysis-{stamp}"
    folder = report_folder()
    csv_path = folder / (stem + ".csv")
    json_path = folder / (stem + ".json")
    body = csv_text(_csv_rows(data))
    csv_path.write_text(body, encoding="utf-8")
    json_path.write_text(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True),
                         encoding="utf-8")
    return {"name": csv_path.name, "json_name": json_path.name,
            "path": str(csv_path), "sha256": hashlib.sha256(csv_path.read_bytes()).hexdigest(),
            "rows": len(_csv_rows(data)) - 1,
            "bytes": csv_path.stat().st_size}


def report_files() -> list[dict]:
    out = []
    for path in sorted(report_folder().iterdir(), reverse=True):
        if path.is_file() and REPORT_NAME.match(path.name) and path.suffix == ".csv":
            out.append({"name": path.name, "size": path.stat().st_size,
                        "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
    return out[:30]
