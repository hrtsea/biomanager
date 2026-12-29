"""FormLab's ingredients and their compliance record.

Each material is described once — CAS, formula, molecular weight, purity,
its GHS hazards and allergen flags, its regulatory status — and its SDS and
CoA are kept with it: the metadata in `fl_ingredient_doc`, the file under
the lab's own data directory (`DATA_DIR/fl/`), no second copy anywhere.
"""
from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

from flask import Blueprint, abort, flash, g, redirect, render_template, request, url_for
from sqlalchemy import func, or_, select

from app.db import SessionLocal
from app.paths import data_dir
from app.web import login_required

from .models import (
    FlComposition, FlFormulaVersion, FlFormulation, FlIngredient, FlIngredientDoc, FlProject,
)
from . import fl_service
from .fl_service import Problem

bp = Blueprint("fl", __name__, url_prefix="/fl")

DOCS_DIR = "fl"


@bp.before_request
def require_login():
    """Nobody reaches a formlab page without signing in."""
    if g.get("user") is None:
        return redirect(url_for("login", next=request.path))
    return None


def _may_write(record=None, user=None) -> bool:
    """Who may add and change a formlab record.

    The lab's own rules (app/access.can_edit), not a second copy of them:
    an admin does everything, animal-care and facility staff do the bench
    work, and anyone signed in may add a record and change their own.
    """
    from app import access
    me = user or g.get("user")
    if me is None:
        return False
    return record is None or access.can_edit(record, me)


def _refuse_write():
    """A write from someone who may not make one."""
    from app.i18n import gettext
    abort(403, description=gettext("You may read FormLab, but changing it is for the lab's staff."))


def _docs_folder() -> Path:
    folder = data_dir() / DOCS_DIR
    folder.mkdir(parents=True, exist_ok=True)
    return folder


@bp.get("/")
def index():
    """The module's first page: what the lab has, and where to go next."""
    with SessionLocal() as db_session:
        from sqlalchemy import func
        counts = {
            "projects": db_session.scalar(select(func.count()).select_from(FlProject)) or 0,
            "ingredients": db_session.scalar(select(func.count()).select_from(FlIngredient)) or 0,
            "formulations": db_session.scalar(select(func.count()).select_from(FlFormulation)) or 0,
        }
        formulations = db_session.execute(
            select(FlFormulation).order_by(FlFormulation.updated_at.desc().nullslast(),
                                            FlFormulation.id.desc()).limit(20)
        ).scalars().all()
        rows = [{"id": f.id, "name": f.name, "status": f.status, "uid": f.uid,
                 "owner": f.owner, "cost": fl_service.cost_of(db_session, f.id)} for f in formulations]
    return render_template("fl_index.html", counts=counts, formulations=rows)


@bp.post("/nav/collapse")
@login_required
def set_nav_collapse():
    """Whether the formlab section of the sidebar is folded away.

    Kept in app_settings as "fl_nav_collapsed:<username>", the app's own
    way of remembering a person's choice (app/home_layouts.py does the same
    for the home page's view).
    """
    with SessionLocal() as db_session:
        from app import inventory_service
        key = f"fl_nav_collapsed:{g.user.username}"
        value = "1" if request.form.get("collapsed") == "1" else ""
        inventory_service.set_setting(db_session, key, value)
        db_session.commit()
    return redirect(url_for("fl.index"))


def _read(ingredient_id: int) -> FlIngredient | None:
    with SessionLocal() as db_session:
        return db_session.get(FlIngredient, ingredient_id)


def _form_data(row: FlIngredient) -> dict:
    """The values an edit form starts from, including the ones in `data`."""
    data = {}
    try:
        data = json.loads(row.data or "{}")
    except ValueError:
        pass
    regulatory = (data.get("regulatory") or [{}])[0]
    detail_key = fl_service.CLASS_DETAIL_KEYS.get(row.ingredient_class, "")
    details = data.get(detail_key) or {}
    form = {c: getattr(row, c) for c in
            ("name", "chemical_name", "cas", "catalog", "supplier", "grade", "state",
             "mw", "density", "density_unit", "function", "storage", "smiles",
             "purity", "cost_value", "cost_unit", "cost_currency",
             "ingredient_class", "notes")}
    safety = data.get("safety") or {}
    form.update({
        "ghs_pictograms": ", ".join(safety.get("pictograms") or []),
        "ghs_hazard_statements": "; ".join(safety.get("hazardStatements") or []),
        "allergens": ", ".join(data.get("allergens") or []),
        "dietary_flags": ", ".join(data.get("dietaryFlags") or []),
        "regulatory_jurisdiction": regulatory.get("jurisdiction", ""),
        "regulatory_status": regulatory.get("status", ""),
        "regulatory_note": regulatory.get("note", ""),
    })
    for field, kind in fl_service.CLASS_DETAIL_FIELDS.get(row.ingredient_class, ()):
        value = details.get(field)
        form[f"d_{field}"] = "" if value is None else value
    return form


# ---------------------------------------------------------------- pages

@bp.get("/ingredients")
def ingredients():
    """The library: what the lab has, filtered by class or a word."""
    the_class = (request.args.get("class") or "").strip()
    look_for = (request.args.get("q") or "").strip()
    with SessionLocal() as db_session:
        query = select(FlIngredient).order_by(FlIngredient.name, FlIngredient.id)
        if the_class:
            query = query.where(FlIngredient.ingredient_class == the_class)
        if look_for:
            like = f"%{look_for}%"
            query = query.where(or_(FlIngredient.name.ilike(like),
                                    FlIngredient.cas.ilike(like),
                                    FlIngredient.chemical_name.ilike(like)))
        found = db_session.execute(query).scalars().all()
        doc_counts = dict(db_session.execute(
            select(FlIngredientDoc.ingredient_id_fk, func.count())
            .group_by(FlIngredientDoc.ingredient_id_fk)).all())
        rows_ = [{"id": i.id, "name": i.name, "cas": i.cas, "mw": i.mw, "purity": i.purity,
                  "ingredient_class": i.ingredient_class, "docs": doc_counts.get(i.id, 0),
                  "data": json.loads(i.data or "{}")} for i in found]
    return render_template("fl_ingredients.html", rows=rows_, the_class=the_class,
                           look_for=look_for, classes=fl_service.INGREDIENT_CLASSES,
                           stop=fl_service.REGULATORY_STOP, may_write=_may_write(None))


@bp.get("/ingredients/<int:ingredient_id>")
def ingredient(ingredient_id: int):
    """One material, its compliance record and its documents."""
    with SessionLocal() as db_session:
        row = db_session.get(FlIngredient, ingredient_id)
        if row is None:
            abort(404)
        docs = db_session.execute(
            select(FlIngredientDoc).where(FlIngredientDoc.ingredient_id_fk == ingredient_id)
            .order_by(FlIngredientDoc.id)).scalars().all()
        data = json.loads(row.data or "{}")
        values = _form_data(row)
    return render_template("fl_ingredient.html", row=row, data=data, docs=docs,
                           values=values, classes=fl_service.INGREDIENT_CLASSES,
                           stop=fl_service.REGULATORY_STOP, may_write=_may_write(row),
                           doc_kinds=fl_service.DOC_KINDS,
                           class_detail_key=fl_service.CLASS_DETAIL_KEYS.get(row.ingredient_class, ""))


@bp.get("/ingredients/new")
@login_required
def ingredient_new():
    return render_template("fl_ingredient_form.html", row=None, values={},
                           classes=fl_service.INGREDIENT_CLASSES,
                           class_fields=fl_service.CLASS_DETAIL_FIELDS,
                           statuses=fl_service.REGULATORY_STATUSES)


@bp.get("/ingredients/<int:ingredient_id>/edit")
@login_required
def ingredient_edit(ingredient_id: int):
    row = _read(ingredient_id)
    if row is None:
        abort(404)
    return render_template("fl_ingredient_form.html", row=row, values=_form_data(row),
                           classes=fl_service.INGREDIENT_CLASSES,
                           class_fields=fl_service.CLASS_DETAIL_FIELDS,
                           statuses=fl_service.REGULATORY_STATUSES)


@bp.post("/ingredients/create")
def ingredient_create():
    """A material described for the first time. Its owner is who added it."""
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        try:
            row = fl_service.save_ingredient(db_session, request.form)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.ingredient_new"))
        row.owner = g.user.username
        db_session.commit()
        flash(f"Saved {row.name}.", "success")
    return redirect(url_for("fl.ingredient", ingredient_id=row.id))


@bp.post("/ingredients/<int:ingredient_id>/update")
def ingredient_update(ingredient_id: int):
    """A material described better than it was."""
    with SessionLocal() as db_session:
        row = db_session.get(FlIngredient, ingredient_id)
        if row is None:
            abort(404)
        if not _may_write(row):
            _refuse_write()
        try:
            fl_service.save_ingredient(db_session, request.form, row)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.ingredient_edit", ingredient_id=ingredient_id))
        db_session.commit()
    flash("Saved.", "success")
    return redirect(url_for("fl.ingredient", ingredient_id=ingredient_id))


# ---------------------------------------------------------------- documents

@bp.post("/ingredients/<int:ingredient_id>/docs")
def doc_upload(ingredient_id: int):
    """Keep an SDS or a CoA with a material: the file in the data directory,
    the metadata with the record. Uploading for a kind that has one replaces it."""
    if not _may_write(None):
        _refuse_write()
    kind = (request.form.get("kind") or "").strip().lower()
    if kind not in fl_service.DOC_KINDS:
        flash(f"That document kind is not one of: {', '.join(fl_service.DOC_KINDS)}.", "error")
        return redirect(url_for("fl.ingredient", ingredient_id=ingredient_id))
    upload = request.files.get("file")
    if upload is None or not upload.filename:
        flash("Choose a file to keep with this ingredient first.", "error")
        return redirect(url_for("fl.ingredient", ingredient_id=ingredient_id))
    with SessionLocal() as db_session:
        row = db_session.get(FlIngredient, ingredient_id)
        if row is None:
            abort(404)
        if not _may_write(row):
            _refuse_write()
        # A safe stored name of our own: the original stays in the record.
        from werkzeug.utils import secure_filename
        import secrets
        stored = f"{datetime.utcnow():%Y%m%d%H%M%S}_{secrets.token_hex(8)}_{secure_filename(upload.filename) or 'file'}"
        destination = _docs_folder() / stored
        upload.save(destination)
        size = destination.stat().st_size if destination.is_file() else 0
        # Replacing: the same kind's previous file's row goes, and its file.
        previous = db_session.execute(
            select(FlIngredientDoc).where(FlIngredientDoc.ingredient_id_fk == ingredient_id,
                                          FlIngredientDoc.kind == kind)).scalars().all()
        for old in previous:
            old_file = Path(old.stored_path) if old.stored_path else None
            db_session.delete(old)
            if old_file and old_file.is_file() and old_file.parent == _docs_folder():
                old_file.unlink()
        db_session.add(FlIngredientDoc(
            ingredient_id_fk=ingredient_id, kind=kind,
            original_name=upload.filename[:300], stored_path=str(destination),
            size_bytes=size, owner=g.user.username, note=(request.form.get("note") or "").strip()[:2000]))
        db_session.commit()
    flash("Document kept with the ingredient.", "success")
    return redirect(url_for("fl.ingredient", ingredient_id=ingredient_id) + "#fl-docs")


@bp.get("/ingredients/<int:ingredient_id>/docs/<int:doc_id>/download")
def doc_download(ingredient_id: int, doc_id: int):
    """The file itself, as it was uploaded."""
    with SessionLocal() as db_session:
        doc = db_session.get(FlIngredientDoc, doc_id)
        if doc is None or doc.ingredient_id_fk != ingredient_id or not doc.stored_path:
            abort(404)
        stored = Path(doc.stored_path)
    folder = _docs_folder()
    if not stored.is_file() or stored.parent != folder:
        abort(404)
    from flask import send_from_directory
    return send_from_directory(folder, stored.name, as_attachment=True,
                               download_name=doc.original_name or stored.name)


@bp.post("/ingredients/<int:ingredient_id>/docs/<int:doc_id>/delete")
def doc_delete(ingredient_id: int, doc_id: int):
    """Take a document off a material: the metadata row and the file both go."""
    with SessionLocal() as db_session:
        doc = db_session.get(FlIngredientDoc, doc_id)
        if doc is None or doc.ingredient_id_fk != ingredient_id:
            abort(404)
        row = db_session.get(FlIngredient, ingredient_id)
        if not _may_write(row or doc):
            _refuse_write()
        stored = Path(doc.stored_path) if doc.stored_path else None
        db_session.delete(doc)
        db_session.commit()
    if stored and stored.is_file() and stored.parent == _docs_folder():
        stored.unlink()
    flash("Document taken off the ingredient.", "success")
    return redirect(url_for("fl.ingredient", ingredient_id=ingredient_id) + "#fl-docs")


# ---------------------------------------------------------------- formulations

def _formulation_data(row: FlFormulation) -> dict:
    """The values a formulation's edit form starts from."""
    return {c: getattr(row, c) for c in
            ("name", "version_label", "type", "status", "notes", "project_id_fk")}


def _formulation_rows(db_session, formulation_id: int) -> list[dict]:
    """The composition rows as form values, refs as 'ingredient:1'."""
    rows = db_session.execute(
        select(FlComposition).where(FlComposition.formulation_id_fk == formulation_id)
        .order_by(FlComposition.position, FlComposition.id)
    ).scalars().all()
    return [{
        "ref": f"ingredient:{r.ingredient_id_fk}" if r.ingredient_id_fk else f"formulation:{r.sub_formulation_id_fk}",
        "amount": r.amount, "unit": r.unit, "role": r.role, "notes": r.notes,
    } for r in rows]


def _library_choices(db_session, exclude_id: int | None = None) -> tuple[list[dict], list[dict]]:
    """The ingredients and (non-self) formulations a composition may pick."""
    ings = db_session.execute(select(FlIngredient).order_by(FlIngredient.name, FlIngredient.id)).scalars().all()
    forms = db_session.execute(select(FlFormulation).order_by(FlFormulation.name, FlFormulation.id)).scalars().all()
    return (
        [{"ref": f"ingredient:{i.id}", "name": i.name, "mw": i.mw, "purity": i.purity} for i in ings],
        [{"ref": f"formulation:{f.id}", "name": f.name} for f in forms if f.id != exclude_id],
    )


@bp.get("/formulations")
def formulations():
    """The recipe library: what the lab has, with its cost."""
    with SessionLocal() as db_session:
        found = db_session.execute(
            select(FlFormulation).order_by(FlFormulation.name, FlFormulation.id)
        ).scalars().all()
        rows_ = [{"id": f.id, "name": f.name, "uid": f.uid, "status": f.status,
                  "version_label": f.version_label, "cost": fl_service.cost_of(db_session, f.id)}
                 for f in found]
    return render_template("fl_formulations.html", rows=rows_, may_write=_may_write(None))


@bp.get("/formulations/new")
@login_required
def formulation_new():
    with SessionLocal() as db_session:
        ings, subs = _library_choices(db_session)
        projects = db_session.execute(select(FlProject).order_by(FlProject.name)).scalars().all()
    return render_template("fl_formulation_form.html", row=None, values={}, rows_=[{}] * 6,
                           ingredients=ings, sub_formulations=subs, projects=projects,
                           units=fl_service.UNITS)


@bp.post("/formulations/create")
def formulation_create():
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        try:
            row = fl_service.save_formulation(db_session, request.form, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.formulation_new"))
        db_session.commit()
        flash(f"Saved {row.name}.", "success")
    return redirect(url_for("fl.formulation", formulation_id=row.id))


@bp.get("/formulations/<int:formulation_id>")
def formulation(formulation_id: int):
    """One recipe: its composition, the numbers, the cost and the history."""
    with SessionLocal() as db_session:
        row = db_session.get(FlFormulation, formulation_id)
        if row is None:
            abort(404)
        calc = fl_service.composition_calc(db_session, formulation_id)
        cost = fl_service.cost_breakdown(db_session, formulation_id)
        versions = db_session.execute(
            select(FlFormulaVersion).where(FlFormulaVersion.formulation_id_fk == formulation_id)
            .order_by(FlFormulaVersion.version_number.desc())
        ).scalars().all()
        depth = fl_service.depth_of(db_session, formulation_id)
        sub_names = {s.id: s.name for s in db_session.execute(select(FlFormulation)).scalars().all()}
    return render_template("fl_formulation.html", row=row, calc=calc, cost=cost,
                           versions=versions, depth=depth, sub_names=sub_names,
                           may_write=_may_write(row))


@bp.get("/formulations/<int:formulation_id>/edit")
@login_required
def formulation_edit(formulation_id: int):
    with SessionLocal() as db_session:
        row = db_session.get(FlFormulation, formulation_id)
        if row is None:
            abort(404)
        ings, subs = _library_choices(db_session, exclude_id=formulation_id)
        projects = db_session.execute(select(FlProject).order_by(FlProject.name)).scalars().all()
        comp_rows = _formulation_rows(db_session, formulation_id)
        comp_rows = comp_rows + [{}] * max(0, 4 - len(comp_rows))
        values = _formulation_data(row)
    return render_template("fl_formulation_form.html", row=row, values=values, rows_=comp_rows,
                           ingredients=ings, sub_formulations=subs, projects=projects,
                           units=fl_service.UNITS)


@bp.post("/formulations/<int:formulation_id>/update")
def formulation_update(formulation_id: int):
    with SessionLocal() as db_session:
        row = db_session.get(FlFormulation, formulation_id)
        if row is None:
            abort(404)
        if not _may_write(row):
            _refuse_write()
        try:
            fl_service.save_formulation(db_session, request.form, row, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.formulation_edit", formulation_id=formulation_id))
        db_session.commit()
    flash("Saved.", "success")
    return redirect(url_for("fl.formulation", formulation_id=formulation_id))


@bp.get("/formulations/<int:formulation_id>/versions/<int:version_id>")
def formulation_version(formulation_id: int, version_id: int):
    """One historical snapshot, read-only."""
    with SessionLocal() as db_session:
        row = db_session.get(FlFormulation, formulation_id)
        if row is None:
            abort(404)
        version = db_session.get(FlFormulaVersion, version_id)
        if version is None or version.formulation_id_fk != formulation_id:
            abort(404)
        snap = json.loads(version.snapshot or "{}")
    return render_template("fl_formulation_version.html", row=row, version=version, snap=snap)
