"""One-time offline import of formlab history into BioManager's fl_ namespace.

A bundle is one JSON file holding formlab's localStorage workspace object
(top level or under "localStorage"), optionally a "supabase" object of table
exports, and optionally the IndexedDB attachment export under "attachments".

Everything happens in one transaction: the namespace must be empty (or hold
only rows from the very same bundle), a read-only backup is written first,
and row counts plus a checksum are reconciled before committing. Any failure
rolls the transaction back and removes the files written by that attempt.
"""
from __future__ import annotations

import base64
import hashlib
import json
import re
from datetime import date, datetime
from pathlib import Path

from sqlalchemy import select

from app.audit import batch as audit_batch
from app.db import SessionLocal
from app.models import BatchRecord, UserAccount
from app.paths import data_dir

from .models import (
    FlApproval, FlBatch, FlClient, FlComposition, FlCustomField, FlEquipment,
    FlFormulaVersion, FlFormulation, FlIngredient, FlIngredientDoc, FlLot,
    FlMeasurement, FlProcessStep, FlProcedureTemplate, FlProcedureTemplateParam,
    FlProcedureTemplateStep, FlProject, FlSample, FlStockMovement, FlTestMethod,
    FlTestMethodParam, FlTestResult, FlTestResultDoc, FlTheoreticalParam,
)

# Dependency order: every referenced parent is written before its children.
TABLES = [
    FlClient, FlProject, FlIngredient, FlEquipment, FlTestMethod, FlTestMethodParam,
    FlProcedureTemplate, FlProcedureTemplateParam, FlProcedureTemplateStep,
    FlFormulation, FlComposition, FlProcessStep, FlTheoreticalParam, FlCustomField,
    FlFormulaVersion, FlBatch, FlLot, FlStockMovement, FlSample, FlTestResult,
    FlMeasurement, FlIngredientDoc, FlTestResultDoc, FlApproval,
]
BY_TABLE = {model.__tablename__: model for model in TABLES}
# Source db key -> fl_ table holding that record's source_uid.
KIND_TABLE = {
    "clients": "fl_client", "projects": "fl_project", "ingredients": "fl_ingredient",
    "equipment": "fl_equipment", "parameters": "fl_test_method",
    "templates": "fl_procedure_template", "procedureTemplates": "fl_procedure_template",
    "formulations": "fl_formulation", "formulaVersions": "fl_formula_version",
    "batches": "fl_batch", "lots": "fl_lot", "stockMovements": "fl_stock_movement",
    "samples": "fl_sample", "testResults": "fl_test_result",
    "attachments": "fl_test_result_doc", "approvals": "fl_approval",
    # Singular names used by nested references and approvals.
    "client": "fl_client", "project": "fl_project", "ingredient": "fl_ingredient",
    "equipment": "fl_equipment", "parameter": "fl_test_method",
    "template": "fl_procedure_template", "formulation": "fl_formulation",
    "formulaVersion": "fl_formula_version", "batch": "fl_batch",
    "lot": "fl_lot", "stockMovement": "fl_stock_movement",
    "sample": "fl_sample", "testResult": "fl_test_result",
}


class ImportProblem(ValueError):
    """A refused import, with the reason shown to the administrator."""


def _camel(name: str) -> str:
    parts = str(name).split("_")
    return parts[0] + "".join(part[:1].upper() + part[1:] for part in parts[1:])


def _text(value) -> str:
    if value is None:
        return ""
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False, sort_keys=True)
    return str(value)


def _num(value) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _integer(value) -> int:
    return int(_num(value) or 0)


def _date(value) -> date | None:
    text = _text(value)[:10]
    try:
        return date.fromisoformat(text) if text else None
    except ValueError:
        return None


def _stamp(value) -> datetime | None:
    text = re.split(r"[+Z]", _text(value).strip().replace("T", " "))[0].strip()[:26]
    for fmt in ("%Y-%m-%d %H:%M:%S.%f", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
        try:
            return datetime.strptime(text, fmt)
        except ValueError:
            continue
    return None


def _json(value, default: str) -> str:
    if value is None or value == "":
        return default
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def _uid(row: dict) -> str:
    for key in ("id", "source_uid", "sourceId", "source_id"):
        if row.get(key):
            return str(row[key])
    return ""


def _merge(bundle: dict, key: str, rows: list) -> None:
    """Local rows win over a cloud row with the same formlab id."""
    existing = bundle.setdefault(key, [])
    by_id = {_uid(row): row for row in existing if isinstance(row, dict) and _uid(row)}
    for row in rows:
        if not isinstance(row, dict):
            continue
        ident = _uid(row)
        if not ident or ident not in by_id:
            existing.append(row)
            if ident:
                by_id[ident] = row


def load_bundle(path: Path) -> dict:
    """Read one import bundle, mixing localStorage, Supabase and attachments."""
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ImportProblem("The import file must be a JSON object.")
    local = raw.get("localStorage") or raw.get("db") or raw
    if not isinstance(local, dict):
        raise ImportProblem("The workspace data must be a JSON object.")
    bundle: dict[str, list] = {}
    for key, value in local.items():
        if isinstance(value, list):
            bundle[_camel(key)] = [row for row in value if isinstance(row, dict)]
    supabase = raw.get("supabase")
    if isinstance(supabase, dict):
        for table, value in supabase.items():
            if isinstance(value, dict) and isinstance(value.get("data"), list):
                value = value["data"]
            if isinstance(value, list):
                _merge(bundle, _camel(table), value)
    attachments = raw.get("attachments")
    if isinstance(attachments, list):
        _merge(bundle, "attachments", attachments)
    if not any(bundle.values()):
        raise ImportProblem("The bundle has no formlab records.")
    return bundle


def _rows(bundle: dict, *keys: str) -> list[dict]:
    out: list[dict] = []
    for key in keys:
        out.extend(bundle.get(key) or [])
    return out


def _plan_row(rows: dict, table: str, source_uid: str, values: dict,
              refs: dict | None = None, uid: str = "", owner: str = "") -> None:
    rows.setdefault(table, []).append({
        "source_uid": source_uid, "uid": uid, "owner": owner,
        "values": values, "refs": refs or {},
    })


def build_plan(bundle: dict) -> dict[str, list[dict]]:
    """All fl_ rows to write, with source ids kept for remapping."""
    plan: dict[str, list[dict]] = {}

    def add(table, row, columns, refs=None, source_uid=None, uid=None):
        ident = source_uid or _uid(row)
        values = {col: row.get(src) for col, src in columns.items()}
        if "name" in values and not values["name"]:
            values["name"] = ident
        _plan_row(plan, table, ident, values,
                  refs or {}, uid if uid is not None else _text(row.get("uid")),
                  _text(row.get("owner") or row.get("createdBy")))

    # Clients and projects.
    for r in _rows(bundle, "clients"):
        add("fl_client", r, {
            "name": "name", "kind": "kind", "code": "code", "contact": "contact",
            "email": "email", "phone": "phone",
        })
    for r in _rows(bundle, "projects"):
        add("fl_project", r, {
            "name": "name", "status": "status", "lead": "lead", "customer": "customer",
            "business_unit": "businessUnit", "site": "site", "exploratory": "exploratory",
            "start_date": "startDate", "description": "description",
        }, {"client_id_fk": ("clients", _text(r.get("clientId") or r.get("client_id")))})

    # Ingredients: the remaining formlab detail fields ride in data.
    for r in _rows(bundle, "ingredients"):
        data = {k: v for k, v in r.items() if k not in (
            "id", "uid", "name", "chemicalName", "cas", "catalog", "supplier",
            "grade", "state", "mw", "density", "densityUnit", "function",
            "storage", "smiles", "aliases", "costValue", "cost_currency",
            "cost_value", "cost_unit", "purity", "stockOnHand", "stockUnit",
            "reorderThreshold", "ingredientClass", "notes", "cost", "data",
            "createdAt", "updatedAt", "owner", "createdBy")}
        if isinstance(r.get("cost"), dict):
            data["cost"] = r["cost"]
        elif r.get("cost") is not None:
            data["cost"] = {"value": r["cost"]}
        if isinstance(r.get("extractDetails"), dict):
            data["regulatory"] = r["extractDetails"].get("regulatory") or []
        cost = r.get("cost") if isinstance(r.get("cost"), dict) else {}
        add("fl_ingredient", r, {
            "name": "name", "chemical_name": "chemicalName", "cas": "cas",
            "catalog": "catalog", "supplier": "supplier", "grade": "grade",
            "state": "state", "mw": "mw", "density": "density",
            "density_unit": "densityUnit", "function": "function", "storage": "storage",
            "smiles": "smiles", "aliases_json": "aliases",
            "cost_value": "costValue", "cost_unit": "costUnit", "cost_currency": "costCurrency",
            "purity": "purity", "stock_on_hand": "stockOnHand", "stock_unit": "stockUnit",
            "reorder_threshold": "reorderThreshold", "ingredient_class": "ingredientClass",
            "notes": "notes",
        })
        row = plan["fl_ingredient"][-1]["values"]
        row["cost_value"] = _num(row["cost_value"] if row["cost_value"] is not None else cost.get("value"))
        row["cost_unit"] = _text(row["cost_unit"] or cost.get("unit"))
        row["cost_currency"] = _text(row["cost_currency"] or cost.get("currency"))
        row["aliases_json"] = _json(row["aliases_json"], "[]")
        row["data"] = _json(data, "{}")
        row["mw"] = _num(row["mw"])
        row["density"] = _num(row["density"])
        row["purity"] = _num(row["purity"])
        row["stock_on_hand"] = _num(row["stock_on_hand"]) or 0
        row["reorder_threshold"] = _num(row["reorder_threshold"]) or 0

    # Equipment, test methods (parameters) and procedure templates.
    for r in _rows(bundle, "equipment"):
        add("fl_equipment", r, {
            "name": "name", "model": "model", "serial": "serial",
            "manufacturer": "manufacturer", "location": "location",
            "category": "category", "asset_tag": "assetTag", "status": "status",
            "notes": "notes",
        })
        plan["fl_equipment"][-1]["values"]["owner"] = _text(r.get("owner") or r.get("ownerName"))
    for r in _rows(bundle, "parameters"):
        add("fl_test_method", r, {
            "name": "name", "type": "type", "analyte": "analyte", "category": "category",
            "default_unit": "defaultUnit", "default_method": "defaultMethod",
            "spec": "spec", "decimals": "decimals", "sop_text": "sopText",
            "sample_prep": "samplePrep", "calc_formula": "calcFormula",
            "version": "version", "approved_by": "approvedBy", "retired": "retired",
            "notes": "notes",
        }, {"equipment_id_fk": ("equipment", _text(r.get("equipmentId") or r.get("equipment_id")))})
        for i, p in enumerate(r.get("params") or r.get("parameters") or []):
            _plan_row(plan, "fl_test_method_param", f"{_uid(r)}:param:{i}", {
                "name": _text(p.get("name") or p.get("parameter")),
                "unit": _text(p.get("unit")), "method": _text(p.get("method")),
            }, {"method_id_fk": ("parameters", _uid(r))})

    for r in _rows(bundle, "templates", "procedureTemplates"):
        add("fl_procedure_template", r, {
            "name": "name", "description": "description", "industry": "industry",
            "duration": "duration", "temperature": "temperature", "rpm": "rpm",
            "equipment_list": "equipmentList", "notes": "notes",
        })
        for i, p in enumerate(r.get("parameters") or r.get("params") or []):
            _plan_row(plan, "fl_procedure_template_param", f"{_uid(r)}:param:{i}", {
                "name": _text(p.get("name") or p.get("parameter")),
                "unit": _text(p.get("unit")), "method": _text(p.get("method")),
            }, {"template_id_fk": ("templates", _uid(r))})
        for i, step in enumerate(r.get("steps") or []):
            _plan_row(plan, "fl_procedure_template_step", f"{_uid(r)}:step:{i}", {
                "step_order": _integer(step.get("order") if step.get("order") is not None else i),
                "description": _text(step.get("description") or step.get("text")),
            }, {"template_id_fk": ("templates", _uid(r))})

    # Formulations and their nested composition, steps, theoretical parameters.
    for r in _rows(bundle, "formulations"):
        add("fl_formulation", r, {
            "name": "name", "version_label": "version", "type": "type", "status": "status",
            "shelf_life_months": "shelfLifeMonths", "stability_pulls": "stabilityPulls",
            "label": "label", "notes": "notes",
        }, {"project_id_fk": ("projects", _text(r.get("projectId") or r.get("project_id")))})
        for i, c in enumerate(r.get("composition") or []):
            _plan_row(plan, "fl_composition", f"{_uid(r)}:composition:{i}", {
                "position": i,
                "amount": _num(c.get("amount")), "unit": _text(c.get("unit") or "g"),
                "role": _text(c.get("role")), "notes": _text(c.get("notes")),
            }, {
                "formulation_id_fk": ("formulations", _uid(r)),
                "ingredient_id_fk": ("ingredients", _text(c.get("ingredientId") or c.get("ingredient_id"))),
                "sub_formulation_id_fk": ("formulations", _text(
                    c.get("formulationId") or c.get("subFormulationId") or c.get("sub_formulation_id"))),
            })
        for i, step in enumerate(r.get("steps") or []):
            _plan_row(plan, "fl_process_step", f"{_uid(r)}:step:{i}", {
                "step_order": _integer(step.get("order") if step.get("order") is not None else i),
                "description": _text(step.get("description") or step.get("text")),
            }, {"formulation_id_fk": ("formulations", _uid(r))})
        for i, p in enumerate(r.get("theoreticalParameters") or []):
            _plan_row(plan, "fl_theoretical_param", f"{_uid(r)}:theoretical:{i}", {
                "name": _text(p.get("name")), "formula": _text(p.get("formula")),
                "unit": _text(p.get("unit")), "spec_min": _num(p.get("specMin")),
                "spec_max": _num(p.get("specMax")), "pinned": bool(p.get("pinned")),
            }, {"formulation_id_fk": ("formulations", _uid(r))})
        for i, f in enumerate(r.get("customFields") or []):
            _custom_field(plan, f"{_uid(r)}:custom:{i}", "formulation", _uid(r), f)

    for i, f in enumerate(bundle.get("customFields") or []):
        _custom_field(plan, f"custom:{i}", _text(f.get("ownerKind") or f.get("entityType")),
                      _text(f.get("ownerId") or f.get("entityId")), f)

    # Version snapshots: references inside the snapshot are remapped below.
    for r in _rows(bundle, "formulaVersions"):
        add("fl_formula_version", r, {
            "version_number": "versionNumber", "snapshot_at": "snapshotAt",
            "snapshot_by": "snapshotBy", "change_note": "changeNote", "snapshot": "snapshot",
        }, {"formulation_id_fk": ("formulations", _text(r.get("formulationId") or r.get("formulation_id")))})
        row = plan["fl_formula_version"][-1]["values"]
        row["snapshot"] = _json(row["snapshot"], "{}")
        row["snapshot_at"] = _stamp(row["snapshot_at"])

    for r in _rows(bundle, "batches"):
        form_id = _text(r.get("formulationId") or r.get("formulation_id"))
        version_id = _text(r.get("versionId") or r.get("version_id"))
        if not version_id:
            # Old formlab batches have no saved version snapshot; give them
            # one so the batch still names the exact formulation it used.
            synthetic = f"version:auto:{_uid(r)}"
            _plan_row(plan, "fl_formula_version", synthetic, {
                "version_number": 1,
                "snapshot": _json({"formulationId": form_id}, "{}"),
            }, {"formulation_id_fk": ("formulations", form_id)})
            version_id = synthetic
        add("fl_batch", r, {
            "batch_number": "batchNumber", "qty": "targetQuantity", "unit": "unit",
            "made_by": "preparedBy", "made_at": "preparedDate", "notes": "notes",
        }, {
            "formulation_id_fk": ("formulations", form_id),
            "version_id_fk": ("formulaVersions", version_id),
        })
        values = plan["fl_batch"][-1]["values"]
        values["batch_number"] = _text(values["batch_number"] or r.get("uid"))
        values["qty"] = _num(values["qty"])
        values["made_at"] = _stamp(values["made_at"])

    for r in _rows(bundle, "lots"):
        add("fl_lot", r, {
            "lot_number": "lotNumber", "qty_received": "qtyReceived", "unit": "unit",
            "supplier": "supplier", "manufacturer": "manufacturer", "purity": "purity",
            "expiry_date": "expiryDate", "location": "location", "status": "status",
            "unit_cost": "unitCost", "notes": "notes",
        }, {"ingredient_id_fk": ("ingredients", _text(r.get("ingredientId") or r.get("ingredient_id")))})

    for r in _rows(bundle, "stockMovements"):
        add("fl_stock_movement", r, {
            "delta": "delta", "unit": "unit", "qty_after": "qtyAfter",
            "reason": "reason", "note": "note", "actor": "actor", "at": "at",
        }, {
            "ingredient_id_fk": ("ingredients", _text(r.get("ingredientId") or r.get("ingredient_id"))),
            "lot_id_fk": ("lots", _text(r.get("lotId") or r.get("lot_id"))),
            "batch_id_fk": ("batches", _text(r.get("batchId") or r.get("batch_id"))),
        })
        row = plan["fl_stock_movement"][-1]["values"]
        row["delta"] = _num(row["delta"]) or 0
        row["qty_after"] = _num(row["qty_after"]) or 0
        row["at"] = _stamp(row["at"]) or datetime.utcnow()

    for r in _rows(bundle, "samples"):
        add("fl_sample", r, {
            "sample_number": "sampleNumber", "prepared_date": "preparedDate",
            "prepared_by": "preparedBy", "quantity": "quantity", "unit": "unit",
            "status": "status", "actual_variants": "actualVariants", "notes": "notes",
        }, {
            "batch_id_fk": ("batches", _text(r.get("batchId") or r.get("batch_id"))),
            "formulation_id_fk": ("formulations", _text(r.get("formulationId") or r.get("formulation_id"))),
        })
        row = plan["fl_sample"][-1]["values"]
        row["sample_number"] = _text(row["sample_number"] or r.get("uid"))
        row["quantity"] = _num(row["quantity"])
        row["actual_variants"] = _json(row["actual_variants"], "[]")
        # A sample's parent may be another sample in the same bundle.
        parent = _text(r.get("parentSampleId") or r.get("parentId") or r.get("sourceSampleId"))
        if parent and parent != _uid(r):
            plan["fl_sample"][-1]["refs"]["parent_sample_id_fk"] = ("samples", parent)

    for r in _rows(bundle, "testResults"):
        method_id = _text(r.get("methodId") or r.get("parameterId"))
        refs = {
            "sample_id_fk": ("samples", _text(r.get("sampleId") or r.get("sample_id"))),
            "batch_id_fk": ("batches", _text(r.get("batchId") or r.get("batch_id"))),
            "template_id_fk": ("templates", _text(r.get("templateId") or r.get("template_id"))),
            "method_id_fk": ("parameters", method_id),
            "equipment_id_fk": ("equipment", _text(r.get("equipmentId"))),
        }
        if not method_id:
            # A result always has a method in the new schema; give old rows
            # that never named one a local equivalent instead of losing them.
            synthetic = f"method:auto:{_uid(r)}"
            _plan_row(plan, "fl_test_method", synthetic, {
                "name": "Imported method", "type": "scalar",
            })
            refs["method_id_fk"] = ("parameters", synthetic)
        add("fl_test_result", r, {
            "result_number": "resultNumber", "tested_date": "testDate",
            "tested_by": "performedBy", "status": "status", "notes": "notes",
        }, refs)
        plan["fl_test_result"][-1]["values"]["result_number"] = _text(
            plan["fl_test_result"][-1]["values"]["result_number"] or r.get("uid"))
        for i, m in enumerate(r.get("measurements") or []):
            _plan_row(plan, "fl_measurement", f"{_uid(r)}:measurement:{i}", {
                "param_name": _text(m.get("parameter") or m.get("paramName") or m.get("name")),
                "value": _text(m.get("value")), "unit": _text(m.get("unit")),
                "spec": _text(m.get("spec") or m.get("specRaw")),
                "judgement": _text(m.get("judgement") or "no_criteria"),
                "notes": _text(m.get("notes")),
            }, {"result_id_fk": ("testResults", _uid(r))})

    # Attachments: bytes live under DATA_DIR/fl from here on, never a dataUrl.
    for r in _rows(bundle, "attachments"):
        payload = _attachment_bytes(r)
        if payload is None:
            continue
        data, digest, name = payload
        entity_type = _text(r.get("entityType") or "")
        entity_id = _text(r.get("entityId") or "")
        target = ("ingredient", _text(r.get("ingredientId") or r.get("ingredient_id"))
                  or (entity_id if entity_type == "ingredient" else ""))
        result = ("testResult", _text(r.get("testResultId") or r.get("test_result_id") or r.get("resultId"))
                  or (entity_id if entity_type in ("testResult", "test_result") else ""))
        table = "fl_ingredient_doc" if target[1] else ("fl_test_result_doc" if result[1] else "")
        if not table:
            continue
        values = {
            "original_name": name[:300], "size_bytes": len(data),
            "note": _text(r.get("note"))[:2000],
        }
        if table == "fl_test_result_doc":
            values["kind"] = _text(r.get("kind") or "other")
            values["sha256"] = digest
        else:
            values["kind"] = _text(r.get("kind") or "sds")
        _plan_row(plan, table, _uid(r), values,
                  {"ingredient_id_fk": target if target[1] else None,
                   "result_id_fk": result if result[1] else None},
                  uid=_text(r.get("uid")), owner=_text(r.get("owner")))
        plan[table][-1]["attachment"] = {"id": _uid(r), "data": data, "sha256": digest}
        plan[table][-1]["refs"] = {k: v for k, v in plan[table][-1]["refs"].items() if v}

    for r in _rows(bundle, "approvals"):
        kind = _text(r.get("recordType") or r.get("entityType"))
        rec_id = _text(r.get("recordId") or r.get("entityId"))
        add("fl_approval", r, {
            "record_type": "recordType", "record_id": "recordId", "status": "status",
            "requested_by": "requestedBy", "decided_by": "decidedBy",
            "decision": "decision", "signature": "signature",
            "decided_at": "decidedAt", "released": "released", "note": "note",
        })
        values = plan["fl_approval"][-1]["values"]
        values["record_id"] = _integer(values["record_id"])
        values["decided_at"] = _stamp(values["decided_at"])
        ref_kind = {"formulation": "formulations", "batch": "batches",
                    "sample": "samples", "testResult": "testResults"}.get(kind)
        if ref_kind and rec_id:
            plan["fl_approval"][-1]["refs"]["record_id"] = (ref_kind, rec_id)
    return {name: rows for name, rows in plan.items() if rows}


def _custom_field(plan: dict, source_uid: str, kind: str, owner_id: str, field: dict) -> None:
    _plan_row(plan, "fl_custom_field", source_uid, {
        "owner_kind": kind, "field_name": _text(field.get("name") or field.get("fieldName")),
        "field_value": _text(field.get("value") or field.get("fieldValue")),
        "unit": _text(field.get("unit")),
    }, {"owner_id": (
        {"ingredient": "ingredients", "formulation": "formulations", "batch": "batches",
         "sample": "samples", "testResult": "testResults"}.get(kind, ""), owner_id)})
    if not plan["fl_custom_field"][-1]["refs"]["owner_id"][0]:
        plan["fl_custom_field"][-1]["refs"] = {}


def _attachment_bytes(row: dict) -> tuple[bytes, str, str] | None:
    """Decode an IndexedDB attachment export and verify its checksum."""
    raw = None
    for key in ("dataUrl", "data_url"):
        if row.get(key):
            value = str(row[key])
            raw = base64.b64decode(value.split(",", 1)[-1], validate=False)
            break
    if raw is None:
        for key in ("base64", "content", "bytes"):
            if isinstance(row.get(key), str) and row[key]:
                raw = base64.b64decode(row[key], validate=False)
                break
    if raw is None:
        return None
    digest = hashlib.sha256(raw).hexdigest()
    expected = _text(row.get("sha256") or row.get("hash")).lower()
    if expected and expected != digest:
        raise ImportProblem(f"Attachment {_uid(row)} has a checksum mismatch.")
    name = _text(row.get("fileName") or row.get("original_name") or _uid(row))
    return raw, digest, name


def _remap_json_refs(value, lookup: dict[str, int]):
    """Replace formlab source ids inside version snapshots with their new ids."""
    if isinstance(value, list):
        return [_remap_json_refs(item, lookup) for item in value]
    if isinstance(value, dict):
        out = {}
        for key, item in value.items():
            if key.endswith("Id") or key.endswith("_id") or key == "id":
                if isinstance(item, str) and item in lookup:
                    out[key] = lookup[item]
                    continue
            out[key] = _remap_json_refs(item, lookup)
        return out
    return value


def _existing(session) -> dict[str, list[str]]:
    out = {}
    for model in TABLES:
        out[model.__tablename__] = list(session.scalars(
            select(model.source_uid).order_by(model.id)).all())
    return out


def _dump(session) -> dict:
    """Canonical, stable view of the namespace for checksums and backup."""
    dump = {}
    for model in TABLES:
        rows_ = session.scalars(select(model).order_by(model.id)).all()
        dump[model.__tablename__] = [
            {col.name: getattr(row, col.name) for col in model.__table__.columns
             if col.name not in ("created_at", "updated_at")}
            for row in rows_
        ]
    return dump


def _digest(data) -> str:
    return hashlib.sha256(json.dumps(data, ensure_ascii=False, sort_keys=True,
                                     default=str).encode("utf-8")).hexdigest()


def _convert(model, values: dict) -> dict:
    """Cast JSON strings to the column types the ORM expects."""
    out = {}
    for key, value in values.items():
        col = model.__table__.columns.get(key)
        if col is None or value is None:
            continue
        kind = col.type.python_type
        if kind is bool:
            out[key] = bool(value) if not isinstance(value, str) else value.lower() in ("1", "true", "yes")
        elif kind is int:
            out[key] = _integer(value)
        elif kind is float:
            out[key] = _num(value)
        elif kind is date and not isinstance(value, date):
            out[key] = _date(value)
        elif kind is datetime and not isinstance(value, datetime):
            out[key] = _stamp(value)
        elif kind is str and not isinstance(value, str):
            out[key] = _json(value, "{}" if key in ("data", "label", "snapshot") else "[]")
        else:
            out[key] = value
    return out


def check_admin(username: str) -> None:
    """Only an administrator may run the one-time import."""
    with SessionLocal() as session:
        user = session.scalar(select(UserAccount).where(UserAccount.username == username))
    if user is None or user.role != "admin":
        raise ImportProblem("The one-time importer is for administrators only.")


def run_import(bundle_path: Path, admin: str, report_path: Path | None = None) -> dict:
    """Import one bundle, or safely do nothing when it is already imported."""
    check_admin(admin)
    bundle = load_bundle(bundle_path)
    plan = build_plan(bundle)
    planned_uids = {row["source_uid"] for rows in plan.values() for row in rows if row["source_uid"]}
    if not planned_uids:
        raise ImportProblem("The bundle has no mappable formlab records.")
    source_sha256 = _digest(bundle)

    folder = data_dir() / "fl-import"
    folder.mkdir(parents=True, exist_ok=True)
    stamp = datetime.utcnow().strftime("%Y%m%d-%H%M%S-%f")
    work = folder / stamp
    work.mkdir()

    written_files: list[Path] = []
    with SessionLocal() as session:
        before = _existing(session)
        before_counts = {table: len(uids) for table, uids in before.items()}
        foreign = [(table, uid) for table, uids in before.items()
                   for uid in uids if uid not in planned_uids]
        if foreign:
            raise ImportProblem(
                f"FormLab already has {len(foreign)} records outside this bundle "
                f"(e.g. {foreign[0][0]} {foreign[0][1]}); the importer only runs on an empty namespace.")

        backup = work / "backup.json"
        backup_payload = {"before": _dump(session), "source_sha256": source_sha256}
        backup.write_text(json.dumps(backup_payload, ensure_ascii=False, sort_keys=True, default=str),
                          encoding="utf-8")
        backup_sha256 = hashlib.sha256(backup.read_bytes()).hexdigest()
        written_files.append(backup)

        try:
            ids: dict[str, dict[str, int]] = {}
            global_ids: dict[str, int] = {}
            created = 0
            with audit_batch(session, "create", f"FormLab one-time import by {admin}", "fl_ingredient"):
                for model in TABLES:
                    table, rows = model.__tablename__, plan.get(model.__tablename__, [])
                    if not rows:
                        continue
                    present = set(before[table])
                    for item in rows:
                        source_uid = item["source_uid"]
                        if source_uid in present:
                            continue
                        values = _convert(model, item["values"])
                        values["source_uid"] = source_uid
                        values["uid"] = item["uid"][:40]
                        values["owner"] = item["owner"][:80]
                        attachment = item.get("attachment")
                        if attachment:
                            safe = re.sub(r"[^A-Za-z0-9._-]", "_", attachment["id"])[:80]
                            path = data_dir() / "fl" / f"{safe}.bin"
                            path.parent.mkdir(parents=True, exist_ok=True)
                            if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() != attachment["sha256"]:
                                raise ImportProblem(f"Attachment file collision for {attachment['id']}.")
                            if not path.exists():
                                path.write_bytes(attachment["data"])
                                written_files.append(path)
                            values["stored_path"] = str(path)
                        for col, ref in item["refs"].items():
                            # Sample lineage can point at a row created later in this loop.
                            ref_rows = ids.get(KIND_TABLE.get(ref[0], ""), {}) if ref else {}
                            if col == "parent_sample_id_fk" and ref[1] not in ref_rows:
                                continue
                            mapped = ref_rows.get(str(ref[1]))
                            if ref and ref[0] and ref[1] and mapped is None:
                                raise ImportProblem(f"Unresolved reference in {table}: {ref[0]} {ref[1]}.")
                            if mapped is not None:
                                values[col] = mapped
                        row = model(**values)
                        session.add(row)
                        session.flush()
                        ids.setdefault(table, {})[source_uid] = row.id
                        if source_uid:
                            global_ids[source_uid] = row.id
                        created += 1

                # Second pass: self-referencing sample lineage and snapshot references.
                for item in plan.get("fl_sample", []):
                    ref = item["refs"].get("parent_sample_id_fk")
                    ref_rows = ids.get(KIND_TABLE.get(ref[0], ""), {}) if ref else {}
                    db_id = ids.get("fl_sample", {}).get(item["source_uid"])
                    if db_id and ref and ref[1] in ref_rows:
                        row = session.get(FlSample, db_id)
                        if row.parent_sample_id_fk != ref_rows[ref[1]]:
                            row.parent_sample_id_fk = ref_rows[ref[1]]
                for item in plan.get("fl_formula_version", []):
                    db_id = ids.get("fl_formula_version", {}).get(item["source_uid"])
                    if not db_id:
                        continue
                    row = session.get(FlFormulaVersion, db_id)
                    try:
                        snap = json.loads(row.snapshot or "{}")
                    except ValueError:
                        snap = {}
                    row.snapshot = json.dumps(_remap_json_refs(snap, global_ids), ensure_ascii=False, sort_keys=True)
                session.flush()
                batch_row = session.scalar(select(BatchRecord).order_by(BatchRecord.id.desc()).limit(1))
                if batch_row:
                    batch_row.actor = admin
            session.commit()
        except Exception:
            session.rollback()
            for path in written_files:
                if path.is_file():
                    path.unlink()
            raise

        after = _dump(session)
        after_counts = {table: len(rows) for table, rows in after.items()}
        expected_counts = {table: len(plan.get(table, [])) for table in BY_TABLE}
        mismatch = {table: [expected_counts.get(table, 0), after_counts[table]]
                    for table in BY_TABLE if expected_counts.get(table, 0) != after_counts[table]}
        report = {
            "status": "ok", "admin": admin, "created": created,
            "source_file": str(bundle_path), "source_sha256": source_sha256,
            "backup": str(backup), "backup_sha256": backup_sha256,
            "before": before_counts, "expected": expected_counts, "after": after_counts,
            "mismatch": mismatch, "checksum": _digest(after),
        }
        if mismatch:
            raise ImportProblem(f"Reconciliation failed: {mismatch}")
        report_file = Path(report_path or (work / "report.json"))
        report_file.parent.mkdir(parents=True, exist_ok=True)
        report_file.write_text(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True),
                                     encoding="utf-8")
        report["report"] = str(report_file)
        return report
