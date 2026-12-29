"""The formlab module's pages.

A blueprint rather than more of app/app.py: none of this is BioManager's
own business, and the whole thing is registered only while the module is
enabled (modules/registry.py).

Login is enforced for the whole blueprint in `before_request`, and every
write asks who may do it: the app's own session and roles, never a second
user table of the module's own.
"""
from __future__ import annotations

from flask import Blueprint, abort, flash, g, redirect, render_template, request, url_for
from sqlalchemy import func, select

from app.db import SessionLocal
from app.web import login_required

from .models import FlFormulation, FlIngredient, FlProject
from . import fl_service

bp = Blueprint("fl", __name__, url_prefix="/fl")


@bp.before_request
def require_login():
    """Nobody reaches a formlab page without signing in."""
    if g.get("user") is None:
        return redirect(url_for("login", next=request.path))
    return None


def _may_write(user=None) -> bool:
    """Who may add and change a formlab record.

    The lab's own roles: an admin does everything, animal-care and facility
    staff do the bench work, and a member changes their own records.
    """
    from app import access
    me = user or g.get("user")
    if me is None:
        return False
    return access.is_admin(me) or access.is_care(me)


@bp.get("/")
def index():
    """The module's first page: what the lab has, and where to go next."""
    with SessionLocal() as db_session:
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
    """Whether a sidebar section is folded away.

    Any section the template marks collapsible (Workspace, Databases, a
    module's own) posts here. Kept in app_settings as
    "fl_nav_collapsed:<username>:<section>", the app's own way of remembering
    a person's choice (app/home_layouts.py does the same for the home page's
    view). Returns to the page the person was reading.
    """
    section = (request.form.get("section") or "").strip()
    if not section:
        return redirect(url_for("fl.index"))
    with SessionLocal() as db_session:
        from app import inventory_service
        key = f"fl_nav_collapsed:{g.user.username}:{section}"
        value = "1" if request.form.get("collapsed") == "1" else ""
        inventory_service.set_setting(db_session, key, value)
        db_session.commit()
    target = request.form.get("next") or url_for("fl.index")
    if not target.startswith("/"):
        target = url_for("fl.index")
    return redirect(target)
