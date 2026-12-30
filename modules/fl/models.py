"""The formlab module's tables (modules/fl).

Imported by app/models.py so Base.metadata registers them on start-up; the
tables are created by migrations/versions/fl_0001_fl_core.py.

Every table carries the common columns formlab's importer needs:
source_uid (formlab's own id, for the one-time import), uid, owner,
sync_version, created_at / updated_at.
"""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, Float, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base

class FlIngredient(Base):
    """A raw material: described once, reused everywhere.

    The columns the library asks by (name, CAS, supplier, class) have their
    own columns; the safety, allergen and per-class detail fields go into
    `data` as JSON, one snapshot of the formlab record as the UI reads it.
    """
    __tablename__ = "fl_ingredient"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    source_uid: Mapped[str] = mapped_column(String(80), default="", index=True)
    uid: Mapped[str] = mapped_column(String(40), default="", index=True)
    owner: Mapped[str] = mapped_column(String(80), default="", index=True)
    sync_version: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

    name: Mapped[str] = mapped_column(String(200))
    chemical_name: Mapped[str] = mapped_column(String(200), default="")
    cas: Mapped[str] = mapped_column(String(40), default="", index=True)
    supplier: Mapped[str] = mapped_column(String(200), default="")
    grade: Mapped[str] = mapped_column(String(80), default="")
    state: Mapped[str] = mapped_column(String(40), default="")
    function: Mapped[str] = mapped_column(String(120), default="")
    storage: Mapped[str] = mapped_column(String(120), default="")
    smiles: Mapped[str] = mapped_column(String(400), default="")
    mw: Mapped[float | None] = mapped_column(Float, nullable=True)
    density: Mapped[float | None] = mapped_column(Float, nullable=True)
    purity: Mapped[float | None] = mapped_column(Float, nullable=True)
    ingredient_class: Mapped[str] = mapped_column(String(60), default="", index=True)
    used_in_formulas: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    notes: Mapped[str] = mapped_column(Text, default="")
    data: Mapped[str] = mapped_column(Text, default="{}")
