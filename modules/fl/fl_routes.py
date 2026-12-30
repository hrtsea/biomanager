"""FormLab's ingredients and their compliance record.

Each material is described once — CAS, formula, molecular weight, purity,
its GHS hazards and allergen flags, its regulatory status — and its SDS and
CoA are kept with it: the metadata in `fl_ingredient_doc`, the file under
the lab's own data directory (`DATA_DIR/fl/`), no second copy anywhere.
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime
from pathlib import Path

from flask import Blueprint, Response, abort, flash, g, redirect, render_template, request, send_file, url_for
from sqlalchemy import func, or_, select

from app.db import SessionLocal
from app.i18n import gettext
from app.paths import data_dir
from app.sheet_export import csv_text
from app.web import login_required

from .models import (
    FlApproval, FlBatch, FlComposition, FlCustomField, FlEquipment, FlFormulaVersion, FlFormulation,
    FlIngredient, FlIngredientDoc, FlLot, FlMeasurement, FlProcessStep, FlProcedureTemplate,
    FlProcedureTemplateParam, FlProcedureTemplateStep, FlProject, FlSample, FlStockMovement,
    FlTestMethod, FlTestMethodParam, FlTestResult, FlTestResultDoc, FlTheoreticalParam,
)
from . import fl_analysis, fl_service
from .fl_service import Problem

bp = Blueprint("fl", __name__, url_prefix="/fl")

DOCS_DIR = "fl"
MAX_DB_ID = 2**63 - 1   # SQLite INTEGER: a huge ?page= must not become a 500.


@bp.app_context_processor
def inject_project_formulations():
    """The formulations linked to the project folder being rendered, for the
    project page's Formulations panel (app/templates/project_folder.html).
    Nothing on any other page, and nothing when the folder has none."""
    if request.endpoint != "projects.folder":
        return {}
    folder_id = request.view_args.get("folder_id")
    if not folder_id:
        return {}
    with SessionLocal() as db_session:
        rows_ = db_session.execute(
            select(FlFormulation).where(FlFormulation.linked_folder_id == folder_id)
            .order_by(FlFormulation.name, FlFormulation.id).limit(30)
        ).scalars().all()
    return {"fl_project_rows": [{"id": f.id, "name": f.name, "uid": f.uid} for f in rows_]}


@bp.app_context_processor
def inject_page_formulations():
    """The formulations linked to the notebook page being rendered, for the
    page's way back to them (app/templates/notebook.html). The page id is
    the URL's ?page=, as the notebook itself opens it."""
    if request.endpoint != "notebook":
        return {}
    page_id = request.args.get("page", type=int)
    if not page_id or page_id > MAX_DB_ID:
        return {}
    with SessionLocal() as db_session:
        rows_ = db_session.execute(
            select(FlFormulation).where(FlFormulation.linked_page_id == page_id)
            .order_by(FlFormulation.name, FlFormulation.id).limit(30)
        ).scalars().all()
    return {"fl_page_rows": [{"id": f.id, "name": f.name, "uid": f.uid} for f in rows_]}


@bp.app_context_processor
def inject_notebook_links():
    """Notebook pages that mention the record on screen, for the way back
    from a formlab detail page."""
    record_type = next((key for key, spec in fl_service.NOTEBOOK_RECORDS.items()
                        if request.endpoint == spec[1]), None)
    if record_type is None:
        return {}
    record_id = (request.view_args or {}).get(fl_service.NOTEBOOK_RECORDS[record_type][2])
    if record_id is None:
        return {}
    from app.notebook_routes import _page_backlinks
    with SessionLocal() as db_session:
        return {"fl_note_rows": _page_backlinks(db_session, [record_type], record_id)}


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


LIST_DETAIL_URLS = {
    "ingredients": "/fl/ingredients/", "formulations": "/fl/formulations/",
    "batches": "/fl/batches/", "samples": "/fl/samples/", "results": "/fl/results/",
}

def _list_state(table: str, args):
    """The validated filters and this person's column view for one table."""
    try:
        filters = fl_service.list_filters(table, args)
    except Problem as problem:
        abort(400, description=str(problem))
    with SessionLocal() as db_session:
        state = fl_service.list_view_state(db_session, table, g.user.username)
    labels = dict(fl_service.LIST_COLUMNS[table])
    return state, filters, [(key, labels[key]) for key in state["columns"]]

def _list_rows(db_session, table: str, filters: dict) -> list[dict]:
    """One library's rows, with display cells for the screen and exports."""
    if table == "ingredients":
        query = select(FlIngredient).order_by(FlIngredient.name, FlIngredient.id)
        if filters.get("class"):
            query = query.where(FlIngredient.ingredient_class == filters["class"])
        if filters.get("q"):
            like = f"%{filters['q']}%"
            query = query.where(or_(FlIngredient.name.ilike(like), FlIngredient.cas.ilike(like),
                                    FlIngredient.chemical_name.ilike(like)))
        found = db_session.execute(query).scalars().all()
        doc_counts = dict(db_session.execute(
            select(FlIngredientDoc.ingredient_id_fk, func.count())
            .group_by(FlIngredientDoc.ingredient_id_fk)).all())
        rows_ = [{"id": i.id, "name": i.name, "cas": i.cas, "mw": i.mw, "purity": i.purity,
                  "ingredient_class": i.ingredient_class, "docs": doc_counts.get(i.id, 0),
                  "data": json.loads(i.data or "{}")} for i in found]
    elif table == "formulations":
        found = db_session.execute(
            select(FlFormulation).order_by(FlFormulation.name, FlFormulation.id)).scalars().all()
        rows_ = [{"id": f.id, "name": f.name, "uid": f.uid, "status": f.status,
                  "version_label": f.version_label, "cost": fl_service.cost_of(db_session, f.id)}
                 for f in found]
    elif table == "batches":
        found = db_session.execute(
            select(FlBatch).order_by(FlBatch.id.desc()).limit(200)).scalars().all()
        form_names = {f.id: f.name for f in db_session.execute(select(FlFormulation)).scalars().all()}
        rows_ = [{"id": b.id, "batch_number": b.batch_number, "uid": b.uid,
                  "formulation": form_names.get(b.formulation_id_fk, "?"),
                  "qty": b.qty, "unit": b.unit, "made_by": b.made_by, "made_at": b.made_at}
                 for b in found]
    elif table == "samples":
        found = db_session.execute(
            select(FlSample).order_by(FlSample.id.desc()).limit(200)).scalars().all()
        batch_names = {b.id: (b.batch_number or b.uid)
                       for b in db_session.execute(select(FlBatch)).scalars().all()}
        parent_names = {s.id: (s.sample_number or s.uid)
                        for s in db_session.execute(select(FlSample)).scalars().all()}
        rows_ = [{"id": s.id, "sample_number": s.sample_number, "uid": s.uid,
                  "batch": batch_names.get(s.batch_id_fk, "?"),
                  "parent": parent_names.get(s.parent_sample_id_fk, ""),
                  "quantity": s.quantity, "unit": s.unit, "status": s.status,
                  "prepared_by": s.prepared_by} for s in found]
    else:
        found = db_session.execute(
            select(FlTestResult).order_by(FlTestResult.id.desc())).scalars().all()
        samples = {s.id: s.sample_number or s.uid for s in
                   db_session.execute(select(FlSample)).scalars().all()}
        batches = {b.id: b.batch_number for b in
                   db_session.execute(select(FlBatch)).scalars().all()}
        methods = {m.id: m.name for m in
                   db_session.execute(select(FlTestMethod)).scalars().all()}
        rows_ = [{"id": r.id, "uid": r.uid, "number": r.result_number or r.uid,
                  "sample": samples.get(r.sample_id_fk, ""), "batch": batches.get(r.batch_id_fk, ""),
                  "method": methods.get(r.method_id_fk, ""), "overall": r.overall,
                  "tested_by": r.tested_by} for r in found]
    for row in rows_:
        row["cells"] = fl_service.list_cells(table, row)
        row["href"] = LIST_DETAIL_URLS[table] + str(row["id"])
    return fl_service.filter_list_rows(table, rows_, filters)

def _visible_rows(rows: list[dict], table: str, columns: list[str]) -> list[dict]:
    by_key = {key: i for i, (key, _label) in enumerate(fl_service.LIST_COLUMNS[table])}
    for row in rows:
        row["visible"] = [row["cells"][by_key[key]] for key in columns]
    return rows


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
    state, filters, columns = _list_state("ingredients", request.args)
    with SessionLocal() as db_session:
        rows_ = _visible_rows(_list_rows(db_session, "ingredients", filters),
                              "ingredients", state["columns"])
    return render_template("fl_ingredients.html", rows=rows_, table="ingredients",
                           columns=columns, all_columns=fl_service.LIST_COLUMNS["ingredients"],
                           active_columns=state["columns"], views=state["views"],
                           active_view=state["active"], filters=filters,
                           classes=fl_service.INGREDIENT_CLASSES,
                           sample_statuses=fl_service.SAMPLE_STATUSES,
                           verdicts=("pass", "fail", "no_criteria"),
                           may_write=_may_write(None))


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
            ("name", "version_label", "type", "status", "notes", "project_id_fk",
             "linked_folder_id", "linked_page_id")}


def _formulation_steps(db_session, formulation_id: int) -> list[dict]:
    """The process steps as form values, in their order."""
    steps = db_session.execute(
        select(FlProcessStep).where(FlProcessStep.formulation_id_fk == formulation_id)
        .order_by(FlProcessStep.step_order, FlProcessStep.id)
    ).scalars().all()
    return [{"step_order": s.step_order, "description": s.description} for s in steps]


def _formulation_params(db_session, formulation_id: int) -> list[dict]:
    """The theoretical parameters as form values."""
    params = db_session.execute(
        select(FlTheoreticalParam).where(FlTheoreticalParam.formulation_id_fk == formulation_id)
        .order_by(FlTheoreticalParam.id)
    ).scalars().all()
    return [{"name": p.name, "formula": p.formula, "unit": p.unit,
             "spec_min": p.spec_min, "spec_max": p.spec_max} for p in params]


def _formulation_fields(db_session, formulation_id: int) -> list[dict]:
    """The custom fields as form values."""
    fields = db_session.execute(
        select(FlCustomField).where(FlCustomField.owner_kind == "formulation",
                                    FlCustomField.owner_id == formulation_id)
        .order_by(FlCustomField.id)
    ).scalars().all()
    return [{"field_name": f.field_name, "field_value": f.field_value, "unit": f.unit} for f in fields]


def _linked_targets(db_session, row: FlFormulation) -> dict:
    """The BioManager records a formulation links to, as names the page can
    show and follow. A link to something gone reads as none."""
    out = {"folder": None, "page": None}
    if row.linked_folder_id:
        from app.models import ProjectFolder
        folder = db_session.get(ProjectFolder, row.linked_folder_id)
        if folder is not None:
            out["folder"] = {"id": folder.id, "name": folder.name}
    if row.linked_page_id:
        from app.models import NotebookPage, NotebookTab
        from app import access, lab_notebook
        page = db_session.get(NotebookPage, row.linked_page_id)
        if page is not None:
            tab = db_session.get(NotebookTab, page.tab_id_fk)
            open_ = tab is not None and lab_notebook.topic_role(db_session, tab) is not None
            out["page"] = {"id": page.id, "title": page.title,
                           "url": url_for("notebook", tab=tab.id, page=page.id) if tab else None,
                           "open": open_}
    return out


def _link_choices(db_session) -> tuple[list, list]:
    """What a formulation's Links block may point at: every project folder,
    and the notebook pages this person may open (their own and shared with
    them). The links only point there, so any page the person can read will do."""
    from app.models import NotebookPage, NotebookTab, ProjectFolder
    from app import access, lab_notebook
    folders = db_session.execute(select(ProjectFolder).order_by(ProjectFolder.name)).scalars().all()
    pages = []
    me = access.username()
    for page in db_session.execute(select(NotebookPage).order_by(NotebookPage.updated_at.desc())
                                   .limit(200)).scalars().all():
        tab = db_session.get(NotebookTab, page.tab_id_fk)
        if tab is not None and lab_notebook.topic_role(db_session, tab) is not None:
            pages.append(page)
    return folders, [{"id": p.id, "title": p.title} for p in pages[:200]]

def _pages_mentioning(db_session, formulation_id: int) -> list[dict]:
    """The notebook pages whose body @mentions this formulation
    (`@fl-formulation <id>`), newest first — the way back from the notes."""
    from app.models import NotebookPage, NotebookTab
    from app import lab_notebook
    pages = db_session.execute(
        select(NotebookPage).where(NotebookPage.body.contains(f"@fl-formulation {formulation_id}"))
        .order_by(NotebookPage.updated_at.desc()).limit(20)
    ).scalars().all()
    out = []
    for page in pages:
        tab = db_session.get(NotebookTab, page.tab_id_fk)
        if tab is None or lab_notebook.topic_role(db_session, tab) is None:
            continue    # not shared with this person: no title, no link
        out.append({"id": page.id, "title": page.title,
                    "url": url_for("notebook", tab=tab.id, page=page.id)})
    return out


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
    state, filters, columns = _list_state("formulations", request.args)
    with SessionLocal() as db_session:
        rows_ = _visible_rows(_list_rows(db_session, "formulations", filters),
                              "formulations", state["columns"])
    return render_template("fl_formulations.html", rows=rows_, table="formulations",
                           columns=columns, all_columns=fl_service.LIST_COLUMNS["formulations"],
                           active_columns=state["columns"], views=state["views"],
                           active_view=state["active"], filters=filters,
                           sample_statuses=fl_service.SAMPLE_STATUSES,
                           verdicts=("pass", "fail", "no_criteria"),
                           may_write=_may_write(None))


@bp.get("/formulations/new")
@login_required
def formulation_new():
    with SessionLocal() as db_session:
        ings, subs = _library_choices(db_session)
        projects = db_session.execute(select(FlProject).order_by(FlProject.name)).scalars().all()
        folders, page_choices = _link_choices(db_session)
    return render_template("fl_formulation_form.html", row=None, values={}, rows_=[{}] * 6,
                           ingredients=ings, sub_formulations=subs, projects=projects,
                           units=fl_service.UNITS, steps=[], params=[], fields=[],
                           folders=folders, page_choices=page_choices)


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
        steps = _formulation_steps(db_session, formulation_id)
        params = _formulation_params(db_session, formulation_id)
        fields = _formulation_fields(db_session, formulation_id)
        targets = _linked_targets(db_session, row)
        pages = _pages_mentioning(db_session, formulation_id)
        approval = fl_service.approval_state(db_session, "fl_formulation", formulation_id)
    return render_template("fl_formulation.html", row=row, calc=calc, cost=cost,
                           versions=versions, depth=depth, sub_names=sub_names,
                           steps=steps, params=params, fields=fields,
                           targets=targets, pages=pages, approval=approval,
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
        steps = _formulation_steps(db_session, formulation_id)
        params = _formulation_params(db_session, formulation_id)
        fields = _formulation_fields(db_session, formulation_id)
        folders, page_choices = _link_choices(db_session)
    return render_template("fl_formulation_form.html", row=row, values=values, rows_=comp_rows,
                           ingredients=ings, sub_formulations=subs, projects=projects,
                           units=fl_service.UNITS, steps=steps, params=params, fields=fields,
                           folders=folders, page_choices=page_choices)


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


# ---------------------------------------------------------------- batches

@bp.get("/batches")
def batches():
    """What the lab has made, and what each was made from."""
    state, filters, columns = _list_state("batches", request.args)
    with SessionLocal() as db_session:
        rows_ = _visible_rows(_list_rows(db_session, "batches", filters),
                              "batches", state["columns"])
    return render_template("fl_batches.html", rows=rows_, table="batches",
                           columns=columns, all_columns=fl_service.LIST_COLUMNS["batches"],
                           active_columns=state["columns"], views=state["views"],
                           active_view=state["active"], filters=filters,
                           sample_statuses=fl_service.SAMPLE_STATUSES,
                           verdicts=("pass", "fail", "no_criteria"),
                           may_write=_may_write(None))


@bp.get("/batches/new")
@login_required
def batch_new():
    with SessionLocal() as db_session:
        forms = db_session.execute(select(FlFormulation).order_by(FlFormulation.name, FlFormulation.id)).scalars().all()
        form_names = {f.id: f.name for f in forms}
        versions = db_session.execute(
            select(FlFormulaVersion).order_by(FlFormulaVersion.version_number.desc())
        ).scalars().all()
        choices = [
            {"id": v.id, "formulation_id": v.formulation_id_fk,
             "label": f"{form_names.get(v.formulation_id_fk, '?')} — v{v.version_number} — {v.snapshot_at:%Y-%m-%d %H:%M}"}
            for v in versions
        ]
    return render_template("fl_batch_form.html", row=None,
                           formulations=[{"id": f.id, "name": f.name} for f in forms],
                           versions=choices)


@bp.post("/batches/create")
def batch_create():
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        try:
            row = fl_service.create_batch(db_session, request.form, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.batch_new"))
        db_session.commit()
        flash(f"Batch {row.batch_number or row.uid} recorded.", "success")
    return redirect(url_for("fl.batch", batch_id=row.id))


@bp.get("/batches/<int:batch_id>")
def batch(batch_id: int):
    """One batch: the exact snapshot it was made from, unchanged since."""
    with SessionLocal() as db_session:
        row = db_session.get(FlBatch, batch_id)
        if row is None:
            abort(404)
        version = db_session.get(FlFormulaVersion, row.version_id_fk)
        formulation = db_session.get(FlFormulation, row.formulation_id_fk)
        snap = json.loads(version.snapshot or "{}") if version else {}
        movements = db_session.execute(
            select(FlStockMovement).where(FlStockMovement.batch_id_fk == batch_id)
            .order_by(FlStockMovement.id)).scalars().all()
        approval = fl_service.approval_state(db_session, "fl_batch", batch_id)
    return render_template("fl_batch.html", row=row, version=version, snap=snap,
                           formulation=formulation, movements=movements, approval=approval)


# ---------------------------------------------------------------- lots and the ledger

@bp.get("/lots")
def lots():
    """The materials' lots: what the lab holds, where, until when."""
    at_location = (request.args.get("location") or "").strip()
    expiring = (request.args.get("expiring") or "").strip()
    with SessionLocal() as db_session:
        query = select(FlLot).order_by(FlLot.lot_number, FlLot.id)
        if at_location:
            query = query.where(FlLot.location.ilike(f"%{at_location}%"))
        if expiring:
            query = query.where(FlLot.expiry_date.isnot(None)).order_by(FlLot.expiry_date)
        found = db_session.execute(query).scalars().all()
        ing_names = {i.id: i.name for i in db_session.execute(select(FlIngredient)).scalars().all()}
        rows_ = [{"id": l.id, "lot_number": l.lot_number, "uid": l.uid,
                  "ingredient": ing_names.get(l.ingredient_id_fk, "?"),
                  "ingredient_id": l.ingredient_id_fk,
                  "qty_remaining": fl_service.lot_qty_remaining(db_session, l.id),
                  "qty_received": l.qty_received, "unit": l.unit,
                  "location": l.location, "expiry_date": l.expiry_date,
                  "status": l.status} for l in found]
    return render_template("fl_lots.html", rows=rows_, at_location=at_location,
                           expiring=bool(expiring), may_write=_may_write(None))


@bp.get("/lots/new")
@login_required
def lot_new():
    with SessionLocal() as db_session:
        ings = db_session.execute(select(FlIngredient).order_by(FlIngredient.name, FlIngredient.id)).scalars().all()
    return render_template("fl_lot_form.html", row=None, values={},
                           ingredients=[{"id": i.id, "name": i.name} for i in ings],
                           units=fl_service.UNITS, statuses=fl_service.LOT_STATUSES)


@bp.post("/lots/create")
def lot_create():
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        try:
            row = fl_service.save_lot(db_session, request.form, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.lot_new"))
        db_session.commit()
        flash(f"Lot {row.lot_number} recorded.", "success")
    return redirect(url_for("fl.lot", lot_id=row.id))


@bp.get("/lots/<int:lot_id>")
def lot(lot_id: int):
    """One lot: what it holds and every movement behind that number."""
    with SessionLocal() as db_session:
        row = db_session.get(FlLot, lot_id)
        if row is None:
            abort(404)
        ingredient = db_session.get(FlIngredient, row.ingredient_id_fk)
        movements = db_session.execute(
            select(FlStockMovement).where(FlStockMovement.lot_id_fk == lot_id)
            .order_by(FlStockMovement.id.desc())).scalars().all()
        holding = fl_service.lot_qty_remaining(db_session, lot_id)
        batches = db_session.execute(
            select(FlBatch).order_by(FlBatch.id.desc()).limit(200)
        ).scalars().all()
    return render_template("fl_lot.html", row=row, ingredient=ingredient,
                           movements=movements, holding=holding,
                           batches=[{"id": b.id, "label": b.batch_number or b.uid} for b in batches],
                           may_write=_may_write(row))


@bp.post("/lots/<int:lot_id>/move")
def lot_move(lot_id: int):
    """One movement against a lot: receive, use, adjust or discard."""
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        row = db_session.get(FlLot, lot_id)
        if row is None:
            abort(404)
        if not _may_write(row):
            _refuse_write()
        form = request.form.copy()
        form["lot_id"] = str(lot_id)
        try:
            fl_service.move_stock(db_session, form, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.lot", lot_id=lot_id))
        db_session.commit()
    flash("Movement recorded.", "success")
    return redirect(url_for("fl.lot", lot_id=lot_id))


# ---------------------------------------------------------------- samples and lineage

@bp.get("/samples")
def samples():
    """The lab's samples, and the batch or sample each came from."""
    state, filters, columns = _list_state("samples", request.args)
    with SessionLocal() as db_session:
        rows_ = _visible_rows(_list_rows(db_session, "samples", filters),
                              "samples", state["columns"])
    return render_template("fl_samples.html", rows=rows_, table="samples",
                           columns=columns, all_columns=fl_service.LIST_COLUMNS["samples"],
                           active_columns=state["columns"], views=state["views"],
                           active_view=state["active"], filters=filters,
                           sample_statuses=fl_service.SAMPLE_STATUSES,
                           verdicts=("pass", "fail", "no_criteria"),
                           may_write=_may_write(None))


@bp.get("/samples/new")
@login_required
def sample_new():
    with SessionLocal() as db_session:
        batches = db_session.execute(select(FlBatch).order_by(FlBatch.id.desc())).scalars().all()
        parents = db_session.execute(select(FlSample).order_by(FlSample.id.desc())).scalars().all()
        ings = db_session.execute(select(FlIngredient).order_by(FlIngredient.name, FlIngredient.id)).scalars().all()
    return render_template("fl_sample_form.html", row=None, values={},
                           batches=[{"id": b.id, "label": b.batch_number or b.uid} for b in batches],
                           parents=[{"id": p.id, "label": p.sample_number or p.uid} for p in parents],
                           ingredients=[{"id": i.id, "name": i.name} for i in ings],
                           statuses=fl_service.SAMPLE_STATUSES)


@bp.post("/samples/create")
def sample_create():
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        try:
            row = fl_service.save_sample(db_session, request.form, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.sample_new"))
        db_session.commit()
        flash(f"Sample {row.sample_number or row.uid} recorded.", "success")
    return redirect(url_for("fl.sample", sample_id=row.id))


@bp.get("/samples/<int:sample_id>")
def sample(sample_id: int):
    """One sample: its batch, its variants, and the lineage back up."""
    with SessionLocal() as db_session:
        row = db_session.get(FlSample, sample_id)
        if row is None:
            abort(404)
        batch = db_session.get(FlBatch, row.batch_id_fk) if row.batch_id_fk else None
        version = db_session.get(FlFormulaVersion, batch.version_id_fk) if batch else None
        formulation = db_session.get(FlFormulation, batch.formulation_id_fk) if batch else None
        variants = json.loads(row.actual_variants or "[]")
        ing_names = {i.id: i.name for i in db_session.execute(select(FlIngredient)).scalars().all()}
        lineage = fl_service.lineage_of(db_session, sample_id)
    return render_template("fl_sample.html", row=row, batch=batch, version=version,
                           formulation=formulation, variants=variants, ing_names=ing_names,
                           lineage=lineage, may_write=_may_write(row))


@bp.post("/samples/<int:sample_id>/update")
def sample_update(sample_id: int):
    """Move a sample to another batch or parent. The lineage may not loop."""
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        row = db_session.get(FlSample, sample_id)
        if row is None:
            abort(404)
        if not _may_write(row):
            _refuse_write()
        try:
            fl_service.save_sample(db_session, request.form, sample=row, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.sample", sample_id=sample_id))
        db_session.commit()
        flash(f"Sample {row.sample_number or row.uid} updated.", "success")
    return redirect(url_for("fl.sample", sample_id=sample_id))


# ---------------------------------------------------------------- test methods, equipment, presets

@bp.get("/methods")
def methods():
    """The test methods library, and what each one defines."""
    with SessionLocal() as db_session:
        found = db_session.execute(
            select(FlTestMethod).order_by(FlTestMethod.name, FlTestMethod.id)
        ).scalars().all()
        rows_ = [{"id": m.id, "uid": m.uid, "name": m.name, "type": m.type,
                  "analyte": m.analyte, "category": m.category, "retired": m.retired} for m in found]
    return render_template("fl_methods.html", rows=rows_, may_write=_may_write(None))


@bp.get("/methods/new")
@login_required
def method_new():
    with SessionLocal() as db_session:
        eqs = db_session.execute(select(FlEquipment).order_by(FlEquipment.name, FlEquipment.id)).scalars().all()
    return render_template("fl_method_form.html", row=None, values={},
                           equipment=[{"id": e.id, "name": e.name} for e in eqs],
                           types=fl_service.METHOD_TYPES)


@bp.post("/methods/create")
def method_create():
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        try:
            row = fl_service.save_test_method(db_session, request.form, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.method_new"))
        db_session.commit()
        flash(f"Test method {row.name} recorded.", "success")
    return redirect(url_for("fl.method", method_id=row.id))


@bp.get("/methods/<int:method_id>")
def method(method_id: int):
    """One test method: its parameters and the equipment it is taken on."""
    with SessionLocal() as db_session:
        row = db_session.get(FlTestMethod, method_id)
        if row is None:
            abort(404)
        params = db_session.execute(
            select(FlTestMethodParam).where(FlTestMethodParam.method_id_fk == method_id)
            .order_by(FlTestMethodParam.id)
        ).scalars().all()
        equipment = db_session.get(FlEquipment, row.equipment_id_fk) if row.equipment_id_fk else None
        eqs = db_session.execute(select(FlEquipment).order_by(FlEquipment.name, FlEquipment.id)).scalars().all()
    return render_template("fl_method.html", row=row, params=params, equipment=equipment,
                           equipment_choices=[{"id": e.id, "name": e.name} for e in eqs],
                           may_write=_may_write(row))


@bp.post("/methods/<int:method_id>/update")
def method_update(method_id: int):
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        row = db_session.get(FlTestMethod, method_id)
        if row is None:
            abort(404)
        if not _may_write(row):
            _refuse_write()
        try:
            fl_service.save_test_method(db_session, request.form, method=row, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.method", method_id=method_id))
        db_session.commit()
        flash(f"Test method {row.name} updated.", "success")
    return redirect(url_for("fl.method", method_id=method_id))


# ---------------------------------------------------------------- equipment

@bp.get("/equipment")
def equipment():
    """The equipment records: what the lab has, and where it stands."""
    with SessionLocal() as db_session:
        found = db_session.execute(
            select(FlEquipment).order_by(FlEquipment.name, FlEquipment.id)
        ).scalars().all()
        rows_ = [{"id": e.id, "uid": e.uid, "name": e.name, "model": e.model,
                  "serial": e.serial, "location": e.location, "status": e.status,
                  "asset_tag": e.asset_tag} for e in found]
    return render_template("fl_equipment.html", rows=rows_, may_write=_may_write(None))


@bp.get("/equipment/new")
@login_required
def equipment_new():
    return render_template("fl_equipment_form.html", row=None, values={},
                           statuses=fl_service.EQUIPMENT_STATUSES)


@bp.post("/equipment/create")
def equipment_create():
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        try:
            row = fl_service.save_equipment(db_session, request.form, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.equipment_new"))
        db_session.commit()
        flash(f"Equipment {row.name} recorded.", "success")
    return redirect(url_for("fl.equipment_item", equipment_id=row.id))


@bp.get("/equipment/<int:equipment_id>")
def equipment_item(equipment_id: int):
    with SessionLocal() as db_session:
        row = db_session.get(FlEquipment, equipment_id)
        if row is None:
            abort(404)
    return render_template("fl_equipment_detail.html", row=row,
                           statuses=fl_service.EQUIPMENT_STATUSES, may_write=_may_write(row))


@bp.post("/equipment/<int:equipment_id>/update")
def equipment_update(equipment_id: int):
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        row = db_session.get(FlEquipment, equipment_id)
        if row is None:
            abort(404)
        if not _may_write(row):
            _refuse_write()
        try:
            fl_service.save_equipment(db_session, request.form, equipment=row, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.equipment_item", equipment_id=equipment_id))
        db_session.commit()
        flash(f"Equipment {row.name} updated.", "success")
    return redirect(url_for("fl.equipment_item", equipment_id=equipment_id))


# ---------------------------------------------------------------- procedure templates

@bp.get("/templates")
def templates():
    """The step presets / procedure templates."""
    with SessionLocal() as db_session:
        found = db_session.execute(
            select(FlProcedureTemplate).order_by(FlProcedureTemplate.name, FlProcedureTemplate.id)
        ).scalars().all()
        rows_ = [{"id": t.id, "uid": t.uid, "name": t.name, "description": t.description,
                  "industry": t.industry} for t in found]
    return render_template("fl_templates.html", rows=rows_, may_write=_may_write(None))


@bp.get("/templates/new")
@login_required
def template_new():
    with SessionLocal() as db_session:
        eqs = db_session.execute(select(FlEquipment).order_by(FlEquipment.name, FlEquipment.id)).scalars().all()
    return render_template("fl_template_form.html", row=None, values={},
                           equipment=[{"id": e.id, "name": e.name} for e in eqs])


@bp.post("/templates/create")
def template_create():
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        try:
            row = fl_service.save_template(db_session, request.form, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.template_new"))
        db_session.commit()
        flash(f"Template {row.name} recorded.", "success")
    return redirect(url_for("fl.template", template_id=row.id))


@bp.get("/templates/<int:template_id>")
def template(template_id: int):
    """One template: the steps and parameters it lays down when applied."""
    with SessionLocal() as db_session:
        row = db_session.get(FlProcedureTemplate, template_id)
        if row is None:
            abort(404)
        steps = db_session.execute(
            select(FlProcedureTemplateStep).where(FlProcedureTemplateStep.template_id_fk == template_id)
            .order_by(FlProcedureTemplateStep.step_order)
        ).scalars().all()
        params = db_session.execute(
            select(FlProcedureTemplateParam).where(FlProcedureTemplateParam.template_id_fk == template_id)
            .order_by(FlProcedureTemplateParam.id)
        ).scalars().all()
        laid_down = fl_service.apply_template(db_session, row)
    return render_template("fl_template.html", row=row, steps=steps, params=params,
                           laid_down=laid_down, may_write=_may_write(row))


@bp.post("/templates/<int:template_id>/update")
def template_update(template_id: int):
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        row = db_session.get(FlProcedureTemplate, template_id)
        if row is None:
            abort(404)
        if not _may_write(row):
            _refuse_write()
        try:
            fl_service.save_template(db_session, request.form, template=row, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.template", template_id=template_id))
        db_session.commit()
        flash(f"Template {row.name} updated.", "success")
    return redirect(url_for("fl.template", template_id=template_id))

# ---------------------------------------------------------------- test results

RESULT_DOC_MAX_BYTES = 20 * 1024 * 1024

@bp.get("/results")
def results():
    """The lab's tests, and the verdict each one came to."""
    state, filters, columns = _list_state("results", request.args)
    with SessionLocal() as db_session:
        rows_ = _visible_rows(_list_rows(db_session, "results", filters),
                              "results", state["columns"])
    return render_template("fl_results.html", rows=rows_, table="results",
                           columns=columns, all_columns=fl_service.LIST_COLUMNS["results"],
                           active_columns=state["columns"], views=state["views"],
                           active_view=state["active"], filters=filters,
                           sample_statuses=fl_service.SAMPLE_STATUSES,
                           verdicts=("pass", "fail", "no_criteria"),
                           may_write=_may_write(None))

@bp.get("/results/new")
@login_required
def result_new():
    template_id = request.args.get("template_id", type=int)
    with SessionLocal() as db_session:
        template = (db_session.get(FlProcedureTemplate, template_id)
                    if template_id and template_id <= MAX_DB_ID else None)
        eqs = db_session.execute(select(FlEquipment).order_by(FlEquipment.name, FlEquipment.id)).scalars().all()
        methods = db_session.execute(select(FlTestMethod).order_by(FlTestMethod.name, FlTestMethod.id)).scalars().all()
        samples = db_session.execute(select(FlSample).order_by(FlSample.id.desc()).limit(200)).scalars().all()
        batches = db_session.execute(select(FlBatch).order_by(FlBatch.id.desc()).limit(200)).scalars().all()
        templates = db_session.execute(select(FlProcedureTemplate).order_by(FlProcedureTemplate.name)).scalars().all()
        laid_down = fl_service.apply_template(db_session, template) if template else None
    return render_template(
        "fl_result_form.html",
        equipment=[{"id": e.id, "name": e.name} for e in eqs],
        methods=[{"id": m.id, "name": m.name, "default_unit": m.default_unit, "spec": m.spec} for m in methods],
        samples=[{"id": s.id, "label": s.sample_number or s.uid} for s in samples],
        batches=[{"id": b.id, "label": b.batch_number} for b in batches],
        templates=[{"id": t.id, "name": t.name} for t in templates],
        preset_rows=laid_down["params"] if laid_down else [],
        preset_steps=laid_down["steps"] if laid_down else [],
        chosen_template=template_id,
        result_statuses=fl_service.RESULT_STATUSES,
    )

@bp.post("/results/create")
def result_create():
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        try:
            row = fl_service.save_test_result(db_session, request.form, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.result_new"))
        db_session.commit()
        flash(f"Test result {row.result_number or row.uid} recorded: {row.overall}.", "success")
    return redirect(url_for("fl.result", result_id=row.id))

@bp.get("/results/<int:result_id>")
def result(result_id: int):
    """One test: where it came from, the method and equipment, every reading
    and its verdict, and the instrument files kept with it."""
    with SessionLocal() as db_session:
        row = db_session.get(FlTestResult, result_id)
        if row is None:
            abort(404)
        measurements = db_session.execute(
            select(FlMeasurement).where(FlMeasurement.result_id_fk == result_id)
            .order_by(FlMeasurement.id)
        ).scalars().all()
        docs = db_session.execute(
            select(FlTestResultDoc).where(FlTestResultDoc.result_id_fk == result_id)
            .order_by(FlTestResultDoc.id)
        ).scalars().all()
        sample = db_session.get(FlSample, row.sample_id_fk) if row.sample_id_fk else None
        batch = db_session.get(FlBatch, row.batch_id_fk) if row.batch_id_fk else None
        method = db_session.get(FlTestMethod, row.method_id_fk)
        equipment = db_session.get(FlEquipment, row.equipment_id_fk) if row.equipment_id_fk else None
        template = db_session.get(FlProcedureTemplate, row.template_id_fk) if row.template_id_fk else None
        approval = fl_service.approval_state(db_session, "fl_test_result", result_id)
    return render_template("fl_result.html", row=row, measurements=measurements, docs=docs,
                           sample=sample, batch=batch, method=method, equipment=equipment,
                           template=template, doc_kinds=fl_service.RESULT_DOC_KINDS,
                           approval=approval, may_write=_may_write(row))

@bp.post("/results/<int:result_id>/docs")
def result_doc_upload(result_id: int):
    """Keep an instrument file with a test: the bytes under the lab's data
    directory, the metadata and checksum in the database."""
    if not _may_write(None):
        _refuse_write()
    kind = (request.form.get("kind") or "").strip().lower()
    if kind not in fl_service.RESULT_DOC_KINDS:
        flash(f"That document kind is not one of: {', '.join(fl_service.RESULT_DOC_KINDS)}.", "error")
        return redirect(url_for("fl.result", result_id=result_id))
    upload = request.files.get("file")
    if upload is None or not upload.filename:
        flash("Choose a file to keep with this test result first.", "error")
        return redirect(url_for("fl.result", result_id=result_id))
    data = upload.read(RESULT_DOC_MAX_BYTES + 1)
    if not data or len(data) > RESULT_DOC_MAX_BYTES:
        flash("Choose a non-empty file no larger than 20 MB.", "error")
        return redirect(url_for("fl.result", result_id=result_id))
    from werkzeug.utils import secure_filename
    import secrets
    stored = f"{datetime.utcnow():%Y%m%d%H%M%S}_{secrets.token_hex(8)}_{secure_filename(upload.filename) or 'file'}"
    digest = hashlib.sha256(data).hexdigest()
    with SessionLocal() as db_session:
        row = db_session.get(FlTestResult, result_id)
        if row is None:
            abort(404)
        if not _may_write(row):
            _refuse_write()
        destination = _docs_folder() / stored
        destination.write_bytes(data)
        previous = db_session.execute(
            select(FlTestResultDoc).where(FlTestResultDoc.result_id_fk == result_id,
                                          FlTestResultDoc.kind == kind)).scalars().all()
        for old in previous:
            old_file = Path(old.stored_path) if old.stored_path else None
            db_session.delete(old)
            if old_file and old_file.is_file() and old_file.parent == _docs_folder():
                old_file.unlink()
        db_session.add(FlTestResultDoc(
            result_id_fk=result_id, kind=kind, original_name=upload.filename[:300],
            stored_path=str(destination), size_bytes=len(data), sha256=digest,
            owner=g.user.username, note=(request.form.get("note") or "").strip()[:2000]))
        db_session.commit()
    flash("Document kept with the test result.", "success")
    return redirect(url_for("fl.result", result_id=result_id) + "#fl-docs")

@bp.get("/results/<int:result_id>/docs/<int:doc_id>/download")
def result_doc_download(result_id: int, doc_id: int):
    with SessionLocal() as db_session:
        doc = db_session.get(FlTestResultDoc, doc_id)
        if doc is None or doc.result_id_fk != result_id or not doc.stored_path:
            abort(404)
        stored = Path(doc.stored_path)
    folder = _docs_folder()
    if not stored.is_file() or stored.parent != folder:
        abort(404)
    from flask import send_from_directory
    return send_from_directory(folder, stored.name, as_attachment=True,
                               download_name=doc.original_name or stored.name)

@bp.post("/results/<int:result_id>/docs/<int:doc_id>/delete")
def result_doc_delete(result_id: int, doc_id: int):
    with SessionLocal() as db_session:
        doc = db_session.get(FlTestResultDoc, doc_id)
        if doc is None or doc.result_id_fk != result_id:
            abort(404)
        row = db_session.get(FlTestResult, result_id)
        if not _may_write(row or doc):
            _refuse_write()
        stored = Path(doc.stored_path) if doc.stored_path else None
        db_session.delete(doc)
        db_session.commit()
    if stored and stored.is_file() and stored.parent == _docs_folder():
        stored.unlink()
    flash("Document taken off the test result.", "success")
    return redirect(url_for("fl.result", result_id=result_id) + "#fl-docs")

# ---------------------------------------------------------------- approvals and signatures

def _can_approve() -> bool:
    """Sign-off is for the lab's admins, by BioManager's own role check."""
    from app import access
    return access.is_admin(g.get("user"))

def _approval_record_labels(db_session) -> dict[tuple[str, int], str]:
    labels = {}
    for row in db_session.execute(select(FlFormulation)).scalars().all():
        labels[("fl_formulation", row.id)] = row.name
    for row in db_session.execute(select(FlBatch)).scalars().all():
        labels[("fl_batch", row.id)] = row.batch_number
    for row in db_session.execute(select(FlTestResult)).scalars().all():
        labels[("fl_test_result", row.id)] = row.result_number or row.uid
    return labels

@bp.get("/approvals")
def approvals():
    """The approval requests and where each one stands."""
    with SessionLocal() as db_session:
        found = db_session.execute(
            select(FlApproval).order_by(FlApproval.id.desc())
        ).scalars().all()
        labels = _approval_record_labels(db_session)
        rows_ = [{"id": a.id, "uid": a.uid, "label": labels.get((a.record_type, a.record_id), ""),
                  "record_type": a.record_type, "status": a.status, "released": a.released,
                  "requested_by": a.requested_by, "decided_by": a.decided_by} for a in found]
    return render_template("fl_approvals.html", rows=rows_,
                           may_write=_may_write(None), can_approve=_can_approve())

@bp.get("/approvals/new")
@login_required
def approval_new():
    with SessionLocal() as db_session:
        choices = {
            "fl_formulation": [{"id": r.id, "label": r.name} for r in
                               db_session.execute(select(FlFormulation).order_by(FlFormulation.name)).scalars().all()],
            "fl_batch": [{"id": r.id, "label": r.batch_number} for r in
                         db_session.execute(select(FlBatch).order_by(FlBatch.id.desc())).scalars().all()],
            "fl_test_result": [{"id": r.id, "label": r.result_number or r.uid} for r in
                               db_session.execute(select(FlTestResult).order_by(FlTestResult.id.desc())).scalars().all()],
        }
    return render_template("fl_approval_form.html", choices=choices,
                           record_types=list(fl_service.APPROVAL_MODELS))

@bp.post("/approvals/create")
def approval_create():
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        try:
            row = fl_service.request_approval(db_session, request.form, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.approval_new"))
        db_session.commit()
        approval_id = row.id
        flash("Approval requested.", "success")
    return redirect(url_for("fl.approval", approval_id=approval_id))

@bp.get("/approvals/<int:approval_id>")
def approval(approval_id: int):
    """One submission: its state, its signature and the whole trail for the
    record it belongs to."""
    with SessionLocal() as db_session:
        row = db_session.get(FlApproval, approval_id)
        if row is None:
            abort(404)
        state = fl_service.approval_state(db_session, row.record_type, row.record_id)
        label = _approval_record_labels(db_session).get((row.record_type, row.record_id), "")
        decisions = fl_service.APPROVAL_DECISIONS
    return render_template("fl_approval.html", row=row, state=state, label=label,
                           decisions=decisions, can_approve=_can_approve(),
                           may_write=_may_write(row))

@bp.post("/approvals/<int:approval_id>/decide")
def approval_decide(approval_id: int):
    if not _can_approve():
        _refuse_write()
    with SessionLocal() as db_session:
        row = db_session.get(FlApproval, approval_id)
        if row is None:
            abort(404)
        try:
            fl_service.decide_approval(db_session, row, request.form, by=g.user.username)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.approval", approval_id=approval_id))
        db_session.commit()
        flash(f"Approval {row.status}.", "success")
    return redirect(url_for("fl.approval", approval_id=approval_id))

@bp.post("/approvals/<int:approval_id>/release")
def approval_release(approval_id: int):
    if not _can_approve():
        _refuse_write()
    with SessionLocal() as db_session:
        row = db_session.get(FlApproval, approval_id)
        if row is None:
            abort(404)
        try:
            fl_service.release_approval(db_session, row)
        except Problem as problem:
            db_session.rollback()
            flash(str(problem), "error")
            return redirect(url_for("fl.approval", approval_id=approval_id))
        db_session.commit()
        flash("Approved record released.", "success")
    return redirect(url_for("fl.approval", approval_id=approval_id))


# ---------------------------------------------------------------- column views and exports

def _pos(value) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0

@bp.post("/views/<any(ingredients,formulations,batches,samples,results):table>")
def view_columns(table: str):
    """Columns, order and named views, kept per person so one member's
    choices never change another's."""
    if not _may_write(None):
        _refuse_write()
    action = request.form.get("action", "")
    with SessionLocal() as db_session:
        state = fl_service.list_view_state(db_session, table, g.user.username)
        try:
            if action == "columns":
                chosen = request.form.getlist("col")
                if not chosen:
                    raise Problem("Select at least one column.")
                ordered = sorted(chosen, key=lambda key: _pos(request.form.get("pos_" + key)))
                state["default"] = fl_service.clean_columns(table, ordered)
                state["active"] = ""
            elif action == "save":
                name = (request.form.get("name") or "").strip()
                if not name or len(name) > fl_service.VIEW_NAME_MAX:
                    raise Problem("A view needs a name of at most 60 characters.")
                cols = (request.form.get("cols") or "").split(",")
                state["views"][name] = fl_service.clean_columns(table, cols)
                if len(state["views"]) > fl_service.VIEW_MAX:
                    raise Problem("Too many saved views.")
                state["active"] = name
            elif action == "load":
                name = (request.form.get("view") or "").strip()
                if name and name not in state["views"]:
                    raise Problem("That saved view is not yours.")
                state["active"] = name
            elif action == "delete":
                name = (request.form.get("view") or "").strip()
                state["views"].pop(name, None)
                if state["active"] == name:
                    state["active"] = ""
            else:
                raise Problem("That view action is not one this page offers.")
            fl_service.save_list_view_state(db_session, table, g.user.username, state)
            db_session.commit()
        except Problem as problem:
            db_session.rollback()
            flash(gettext(str(problem)), "error")
    return redirect(url_for("fl." + table))

@bp.get("/export/<any(ingredients,formulations,batches,samples,results):table>.csv")
def export_csv(table: str):
    """The current columns and filtered rows as UTF-8 CSV (Excel's BOM, no
    cell a spreadsheet would run as a formula)."""
    state, filters, columns = _list_state(table, request.args)
    with SessionLocal() as db_session:
        rows_ = _visible_rows(_list_rows(db_session, table, filters),
                              table, state["columns"])
    body = [[gettext(label) for _key, label in columns]] + [row["visible"] for row in rows_]
    return Response(csv_text(body), mimetype="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="fl-{table}.csv"'})

@bp.get("/print/<any(ingredients,formulations,batches,samples,results):table>")
def print_view(table: str):
    """The same columns and filtered rows, on a page ready to print."""
    state, filters, columns = _list_state(table, request.args)
    with SessionLocal() as db_session:
        rows_ = _visible_rows(_list_rows(db_session, table, filters),
                              table, state["columns"])
    return render_template("fl_print.html", rows=rows_, table=table, columns=columns,
                           title=fl_service.LIST_TITLES[table], filters=filters)


# ---------------------------------------------------------------- analysis and local reports

@bp.get("/analysis")
def analysis():
    """Cost, reading and local DOE views from this lab's records, on demand."""
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        data = fl_analysis.report_data(db_session)
    return render_template("fl_analysis.html", **data, reports=fl_analysis.report_files(),
                           sweep=fl_analysis.SWEEP)

@bp.post("/analysis/reports")
def analysis_report():
    """Write one CSV and JSON report into the lab's data directory."""
    if not _may_write(None):
        _refuse_write()
    with SessionLocal() as db_session:
        made = fl_analysis.write_report(db_session)
    flash(gettext("Report saved: %(name)s", name=made["name"]), "success")
    return redirect(url_for("fl.analysis"))

@bp.get("/analysis/reports/<name>")
def analysis_report_download(name: str):
    if not _may_write(None):
        _refuse_write()
    if not fl_analysis.REPORT_NAME.match(name):
        abort(404)
    path = fl_analysis.report_folder() / name
    if not path.is_file():
        abort(404)
    return send_file(path, mimetype="text/csv; charset=utf-8", as_attachment=True,
                     download_name=name)
