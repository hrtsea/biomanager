"""Server side of the notebook's Reaction block.

The block does its own arithmetic (modules/chem/frontend/reaction.js, mirroring
chemlib); what only the lab's records know — the name, formula and molecular
weight behind a CAS number, and whether an equation balances — comes from here.
Registered only while the chemistry module is enabled.
"""
from __future__ import annotations

from flask import Blueprint, jsonify, request
from sqlalchemy import select

from app import lab_notebook
from app.db import SessionLocal
from app.models import InventoryItem
from .chemlib import FormulaError, Reaction, balance_check, cas_is_valid, molecular_weight
from .models import ChemSubstance

bp = Blueprint("chem_notebook", __name__, url_prefix="/notebook")
REF = ChemSubstance.__table__.c


def builtin_chemicals(session, query: str, out: list[dict], limit: int) -> list[dict]:
    """Built-in molecular weights matched on name, CAS number and formula."""
    have = {e["name"].lower() for e in out} | {e["abbr"].lower() for e in out if e["abbr"]}
    have_cas = {e["cas"].lower() for e in out if e["cas"]}
    like = lab_notebook.like_pattern(query.strip())
    where = REF.name.ilike(like, escape="\\") | REF.cas.ilike(like, escape="\\") | REF.formula.ilike(like, escape="\\")
    rows = session.execute(select(REF.name, REF.cas, REF.formula, REF.molecular_weight)
                           .where(where).order_by(REF.name))
    for name, cas, formula, mw in rows:
        if (name or "").lower() in have or not lab_notebook._positive(mw):
            continue
        # A lab's own bottle with this CAS already speaks for it.
        if cas and cas.lower() in have_cas:
            continue
        out.append({"ref": "", "database": "", "name": name, "abbr": "", "cas": cas or "",
                    "formula": formula or "", "mw": mw, "purity": None, "density": None, "lot": "",
                    "status": "", "available": True, "builtin": True})
        if len(out) >= limit:
            break
    return out


def _coefficient(value) -> float | None:
    try:
        n = float(str(value).strip())
    except (TypeError, ValueError):
        return None
    return n if n > 0 else None


def reaction_substances(session, cas_list, rows) -> list[dict]:
    """What the lab's records say about the CAS numbers (and the names) a
    notebook Reaction block's rows carry."""
    wanted: list[str] = []
    for cas in list(cas_list) + [r.get("cas") for r in rows]:
        cas = (cas or "").strip()
        if cas and cas not in wanted:
            wanted.append(cas)
    typed = {r.get("cas"): (r.get("formula") or "") for r in rows if r.get("cas")}
    module_ids = [m.id for m in lab_notebook.chemical_modules(session)]
    out = []
    for cas in wanted:
        found = {"cas": cas, "name": "", "formula": "", "mw": None, "source": "", "cas_valid": cas_is_valid(cas)}
        ref = session.execute(select(REF.name, REF.formula, REF.molecular_weight)
                              .where(REF.cas == cas)).first()
        if ref is not None:
            found.update(name=ref[0] or "", formula=ref[1] or "",
                         mw=ref[2] or None, source="reference")
        elif module_ids:
            for item in session.scalars(select(InventoryItem).where(
                    InventoryItem.module_id_fk.in_(module_ids)).order_by(InventoryItem.name)):
                attrs = item.attrs_dict
                if str(attrs.get("cas") or "").strip() == cas:
                    found.update(name=item.name or "", formula=str(attrs.get("formula") or ""),
                                 mw=lab_notebook._positive(attrs.get("mw")), source="inventory")
                    break
        if not found["mw"] and not found["formula"] and typed.get(cas):
            found["formula"] = typed[cas]
        if found["formula"] and not found["mw"]:
            try:
                found["mw"] = round(molecular_weight(found["formula"]), 2)
                if not found["source"]:
                    found["source"] = "formula"
            except FormulaError:
                pass
        out.append(found)
    # A row carrying a name but no CAS number: a reference may name it.
    for row in rows:
        name = (row.get("name") or "").strip()
        if row.get("cas") or not name:
            continue
        ref = session.execute(select(REF.cas, REF.name, REF.formula, REF.molecular_weight)
                              .where(REF.name == name)).first()
        if ref is None:
            ref = session.execute(select(REF.cas, REF.name, REF.formula, REF.molecular_weight)
                                  .where(REF.name.ilike(lab_notebook.like_pattern(name), escape="\\"))
                                  .order_by(REF.name).limit(1)).first()
        if ref is not None and ref[0]:
            entry = {"cas": ref[0], "name": ref[1] or name, "formula": ref[2] or "",
                     "mw": ref[3] or None, "source": "reference",
                     "cas_valid": cas_is_valid(ref[0])}
            if entry["formula"] and not entry["mw"]:
                try:
                    entry["mw"] = round(molecular_weight(entry["formula"]), 2)
                except FormulaError:
                    pass
            out.append(entry)
    return out


def reaction_balance(substances, sides) -> dict:
    """Whether the equation conserves every element."""
    formulas = {s["cas"]: s["formula"] for s in substances if s["formula"]}
    reaction = Reaction(reactants=[(r["cas"], _coefficient(r["coef"])) for r in sides["reactants"] if r["cas"]],
                        products=[(r["cas"], _coefficient(r["coef"])) for r in sides["products"] if r["cas"]])
    missing = sorted({r["cas"] for side in ("reactants", "products") for r in sides[side]
                      if r["cas"] and r["cas"] not in formulas})
    if any(c is None for _cas, c in reaction.reactants + reaction.products):
        return {"checked": False, "problems": ["a coefficient is missing or not a number"], "missing": missing}
    if missing:
        return {"checked": False, "problems": [], "missing": missing}
    if not reaction.reactants or not reaction.products:
        return {"checked": False, "problems": ["an equation needs a reactant and a product"], "missing": []}
    try:
        return {"checked": True, "problems": balance_check(reaction, {}, formulas), "missing": []}
    except FormulaError as exc:
        return {"checked": False, "problems": [str(exc)], "missing": missing}


def _reaction_sides(data) -> dict:
    sides = {}
    for side in ("reactants", "products"):
        rows = []
        for row in data.get(side) or []:
            if not isinstance(row, dict):
                continue
            rows.append({"cas": str(row.get("cas") or "").strip(),
                         "coef": row.get("coef"), "name": str(row.get("name") or "").strip(),
                         "formula": str(row.get("formula") or "").strip()})
        sides[side] = rows
    return sides


@bp.post("/api/reaction")
def reaction():
    """A notebook Reaction block's server side: the substances its CAS
    numbers name, and whether the equation balances."""
    data = request.get_json(silent=True) or {}
    sides = _reaction_sides(data)
    cas_list = [str(c).strip() for c in (data.get("cas_list") or []) if str(c).strip()]
    with SessionLocal() as s:
        substances = reaction_substances(s, cas_list, sides["reactants"] + sides["products"])
        balance = reaction_balance(substances, sides) if data.get("check") else None
        return jsonify({"ok": True, "substances": substances, "balance": balance})
