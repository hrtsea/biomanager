"""The formlab module's tables.

Every table carries the same common columns (docs/formlab-首模块数据结构对齐.md):

    id            integer primary key
    source_uid    formlab's own id, kept for the one-time import (idempotent)
    uid           the number formlab shows, e.g. FORM-007
    owner         whose record it is (a BioManager username)
    sync_version  where the record stands among the lab's changes
    created_at / updated_at

The nested structure is normalised into master/child tables rather than one
JSON document, and a formulation's every save leaves an immutable version
snapshot behind it.
"""
from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, Date, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class FlCommon:
    """The columns every fl_ table carries."""
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    source_uid: Mapped[str] = mapped_column(String(80), default="", index=True)
    uid: Mapped[str] = mapped_column(String(40), default="", index=True)
    owner: Mapped[str] = mapped_column(String(80), default="", index=True)
    sync_version: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0", index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class FlClient(FlCommon, Base):
    """Who a formulation is made for. Not the same as a project's customer."""
    __tablename__ = "fl_client"

    name: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(60), default="")
    code: Mapped[str] = mapped_column(String(60), default="")
    contact: Mapped[str] = mapped_column(String(200), default="")
    email: Mapped[str] = mapped_column(String(200), default="")
    phone: Mapped[str] = mapped_column(String(60), default="")
    aliases: Mapped[str] = mapped_column(Text, default="[]")


class FlProject(FlCommon, Base):
    """A piece of work a formulation belongs to. Its own table, not the
    app's project folders: a formulation's project is formlab's."""
    __tablename__ = "fl_project"

    name: Mapped[str] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(60), default="")
    lead: Mapped[str] = mapped_column(String(120), default="")
    customer: Mapped[str] = mapped_column(String(200), default="")
    client_id_fk: Mapped[int | None] = mapped_column(ForeignKey("fl_client.id"), nullable=True, index=True)
    business_unit: Mapped[str] = mapped_column(String(120), default="")
    site: Mapped[str] = mapped_column(String(120), default="")
    exploratory: Mapped[bool] = mapped_column(default=False)
    start_date: Mapped[datetime | None] = mapped_column(Date, nullable=True)
    description: Mapped[str] = mapped_column(Text, default="")


class FlIngredient(FlCommon, Base):
    """A raw material: described once, reused everywhere."""
    __tablename__ = "fl_ingredient"

    name: Mapped[str] = mapped_column(String(200))
    chemical_name: Mapped[str] = mapped_column(String(200), default="")
    cas: Mapped[str] = mapped_column(String(40), default="", index=True)
    catalog: Mapped[str] = mapped_column(String(80), default="")
    supplier: Mapped[str] = mapped_column(String(200), default="")
    grade: Mapped[str] = mapped_column(String(80), default="")
    state: Mapped[str] = mapped_column(String(40), default="")
    mw: Mapped[float | None] = mapped_column(Float, nullable=True)
    density: Mapped[float | None] = mapped_column(Float, nullable=True)
    density_unit: Mapped[str] = mapped_column(String(20), default="")
    function: Mapped[str] = mapped_column(String(120), default="")
    storage: Mapped[str] = mapped_column(String(120), default="")
    smiles: Mapped[str] = mapped_column(String(400), default="")
    aliases_json: Mapped[str] = mapped_column(Text, default="[]")
    cost_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    cost_unit: Mapped[str] = mapped_column(String(20), default="")
    cost_currency: Mapped[str] = mapped_column(String(10), default="")
    purity: Mapped[float | None] = mapped_column(Float, nullable=True)
    stock_on_hand: Mapped[float] = mapped_column(Float, default=0)
    stock_unit: Mapped[str] = mapped_column(String(20), default="")
    reorder_threshold: Mapped[float] = mapped_column(Float, default=0)
    ingredient_class: Mapped[str] = mapped_column(String(60), default="", index=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    # The rest of formlab's ingredient record: safety, allergens, dietary
    # flags, regulatory status and the per-class detail fields.
    data: Mapped[str] = mapped_column(Text, default="{}")


class FlIngredientDoc(FlCommon, Base):
    """An SDS or a CoA, kept with the material it belongs to."""
    __tablename__ = "fl_ingredient_doc"

    ingredient_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_ingredient.id"), index=True)
    kind: Mapped[str] = mapped_column(String(20), default="sds", index=True)
    original_name: Mapped[str] = mapped_column(String(300), default="")
    stored_path: Mapped[str] = mapped_column(String(400), default="")
    size_bytes: Mapped[int] = mapped_column(BigInteger, default=0)
    note: Mapped[str] = mapped_column(Text, default="")


class FlFormulation(FlCommon, Base):
    """A recipe: what goes into it, how it is made, and what it must meet."""
    __tablename__ = "fl_formulation"

    project_id_fk: Mapped[int | None] = mapped_column(ForeignKey("fl_project.id"), nullable=True, index=True)
    name: Mapped[str] = mapped_column(String(200))
    version_label: Mapped[str] = mapped_column(String(80), default="")
    type: Mapped[str] = mapped_column(String(60), default="")
    status: Mapped[str] = mapped_column(String(60), default="", index=True)
    shelf_life_months: Mapped[int | None] = mapped_column(Integer, nullable=True)
    stability_pulls: Mapped[str] = mapped_column(Text, default="[]")
    label: Mapped[str] = mapped_column(Text, default="{}")
    notes: Mapped[str] = mapped_column(Text, default="")
    # The work it belongs to and the page that describes it: references into
    # BioManager's own project folders and notebook (Story 19), not copies of
    # them — a deleted folder or page leaves the link empty, not the record.
    linked_folder_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    linked_page_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)


class FlComposition(FlCommon, Base):
    """One ingredient or sub-formulation in a formulation, and how much."""
    __tablename__ = "fl_composition"

    formulation_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_formulation.id"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    ingredient_id_fk: Mapped[int | None] = mapped_column(ForeignKey("fl_ingredient.id"), nullable=True, index=True)
    sub_formulation_id_fk: Mapped[int | None] = mapped_column(ForeignKey("fl_formulation.id"), nullable=True, index=True)
    amount: Mapped[float | None] = mapped_column(Float, nullable=True)
    unit: Mapped[str] = mapped_column(String(20), default="g")
    role: Mapped[str] = mapped_column(String(60), default="")
    notes: Mapped[str] = mapped_column(Text, default="")


class FlProcessStep(FlCommon, Base):
    """One step of how a formulation is made."""
    __tablename__ = "fl_process_step"

    formulation_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_formulation.id"), index=True)
    step_order: Mapped[int] = mapped_column(Integer, default=0)
    description: Mapped[str] = mapped_column(Text, default="")


class FlTheoreticalParam(FlCommon, Base):
    """A number a formulation must meet, and how it is worked out."""
    __tablename__ = "fl_theoretical_param"

    formulation_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_formulation.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    formula: Mapped[str] = mapped_column(Text, default="")
    unit: Mapped[str] = mapped_column(String(20), default="")
    spec_min: Mapped[float | None] = mapped_column(Float, nullable=True)
    spec_max: Mapped[float | None] = mapped_column(Float, nullable=True)
    pinned: Mapped[bool] = mapped_column(default=False)


class FlCustomField(FlCommon, Base):
    """A field the lab added to its own records."""
    __tablename__ = "fl_custom_field"

    owner_kind: Mapped[str] = mapped_column(String(20), index=True)
    owner_id: Mapped[int] = mapped_column(Integer, index=True)
    field_name: Mapped[str] = mapped_column(String(120))
    field_value: Mapped[str] = mapped_column(Text, default="")
    unit: Mapped[str] = mapped_column(String(20), default="")


class FlFormulaVersion(FlCommon, Base):
    """An immutable snapshot of a formulation as it was saved."""
    __tablename__ = "fl_formula_version"

    formulation_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_formulation.id"), index=True)
    version_number: Mapped[int] = mapped_column(Integer, default=1)
    snapshot_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    snapshot_by: Mapped[str] = mapped_column(String(80), default="")
    change_note: Mapped[str] = mapped_column(Text, default="")
    snapshot: Mapped[str] = mapped_column(Text, default="{}")


class FlBatch(FlCommon, Base):
    """A quantity made from a formulation, tied to the exact version snapshot
    it was made from: what went in is what the snapshot says, however the
    formulation changes afterwards."""
    __tablename__ = "fl_batch"

    formulation_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_formulation.id"), index=True)
    version_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_formula_version.id"), index=True)
    batch_number: Mapped[str] = mapped_column(String(80), default="")
    qty: Mapped[float | None] = mapped_column(Float, nullable=True)
    unit: Mapped[str] = mapped_column(String(20), default="g")
    made_by: Mapped[str] = mapped_column(String(80), default="")
    made_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")


class FlLot(FlCommon, Base):
    """A material's own lot: what arrived, how much of it is left, and where
    it stands. What is left is worked out from the movements, never typed."""
    __tablename__ = "fl_lot"

    ingredient_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_ingredient.id"), index=True)
    lot_number: Mapped[str] = mapped_column(String(120), default="", index=True)
    qty_received: Mapped[float] = mapped_column(Float, default=0)
    unit: Mapped[str] = mapped_column(String(20), default="g")
    supplier: Mapped[str] = mapped_column(String(200), default="")
    manufacturer: Mapped[str] = mapped_column(String(200), default="")
    purity: Mapped[float | None] = mapped_column(Float, nullable=True)
    expiry_date: Mapped[Date | None] = mapped_column(Date, nullable=True, index=True)
    location: Mapped[str] = mapped_column(String(200), default="", index=True)
    status: Mapped[str] = mapped_column(String(40), default="")
    unit_cost: Mapped[float | None] = mapped_column(Float, nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")


class FlStockMovement(FlCommon, Base):
    """One change of a lot's quantity, kept forever: what moved, why, and who
    moved it. Never edited, never removed — the ledgers are the truth."""
    __tablename__ = "fl_stock_movement"

    ingredient_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_ingredient.id"), index=True)
    lot_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_lot.id"), index=True)
    delta: Mapped[float] = mapped_column(Float)
    unit: Mapped[str] = mapped_column(String(20), default="g")
    qty_after: Mapped[float] = mapped_column(Float, default=0)
    reason: Mapped[str] = mapped_column(String(60), default="", index=True)
    batch_id_fk: Mapped[int | None] = mapped_column(ForeignKey("fl_batch.id"), nullable=True, index=True)
    note: Mapped[str] = mapped_column(Text, default="")
    actor: Mapped[str] = mapped_column(String(80), default="")
    at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class FlSample(FlCommon, Base):
    """A physical sample drawn from a batch, and the variants that make it
    what it is. A sample traces back to its batch, that batch's formulation
    version, and — when it is a variant — its parent sample, so its whole
    lineage can be walked up."""
    __tablename__ = "fl_sample"

    batch_id_fk: Mapped[int | None] = mapped_column(ForeignKey("fl_batch.id"), nullable=True, index=True)
    parent_sample_id_fk: Mapped[int | None] = mapped_column(ForeignKey("fl_sample.id"), nullable=True, index=True)
    formulation_id_fk: Mapped[int | None] = mapped_column(ForeignKey("fl_formulation.id"), nullable=True, index=True)
    sample_number: Mapped[str] = mapped_column(String(80), default="")
    prepared_date: Mapped[Date | None] = mapped_column(Date, nullable=True)
    prepared_by: Mapped[str] = mapped_column(String(80), default="")
    quantity: Mapped[float | None] = mapped_column(Float, nullable=True)
    unit: Mapped[str] = mapped_column(String(20), default="g")
    status: Mapped[str] = mapped_column(String(40), default="")
    actual_variants: Mapped[str] = mapped_column(Text, default="[]")
    notes: Mapped[str] = mapped_column(Text, default="")


class FlTestMethod(FlCommon, Base):
    """A test method: how a measurement is made and what it is judged by.
    Described once and reused by every reading that measures the same thing,
    so the whole lab measures on one definition."""
    __tablename__ = "fl_test_method"

    name: Mapped[str] = mapped_column(String(200))
    type: Mapped[str] = mapped_column(String(40), default="scalar")
    analyte: Mapped[str] = mapped_column(String(200), default="")
    category: Mapped[str] = mapped_column(String(120), default="")
    default_unit: Mapped[str] = mapped_column(String(40), default="")
    default_method: Mapped[str] = mapped_column(String(200), default="")
    spec: Mapped[str] = mapped_column(Text, default="")
    decimals: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sop_text: Mapped[str] = mapped_column(Text, default="")
    sample_prep: Mapped[str] = mapped_column(Text, default="")
    equipment_id_fk: Mapped[int | None] = mapped_column(ForeignKey("fl_equipment.id"), nullable=True, index=True)
    calc_formula: Mapped[str] = mapped_column(Text, default="")
    version: Mapped[int] = mapped_column(Integer, default=1)
    approved_by: Mapped[str] = mapped_column(String(80), default="")
    retired: Mapped[bool] = mapped_column(default=False)
    notes: Mapped[str] = mapped_column(Text, default="")


class FlTestMethodParam(FlCommon, Base):
    """A parameter the method defines: its name, the unit it reads in, and
    the method it defaults to."""
    __tablename__ = "fl_test_method_param"

    method_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_test_method.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    unit: Mapped[str] = mapped_column(String(40), default="")
    method: Mapped[str] = mapped_column(String(200), default="")


class FlEquipment(FlCommon, Base):
    """A piece of equipment: what it is, where it lives, and whether it is
    in service. Measurements name the equipment they were taken on."""
    __tablename__ = "fl_equipment"

    name: Mapped[str] = mapped_column(String(200))
    model: Mapped[str] = mapped_column(String(200), default="")
    serial: Mapped[str] = mapped_column(String(200), default="")
    manufacturer: Mapped[str] = mapped_column(String(200), default="")
    location: Mapped[str] = mapped_column(String(200), default="")
    owner: Mapped[str] = mapped_column(String(200), default="")
    category: Mapped[str] = mapped_column(String(120), default="")
    asset_tag: Mapped[str] = mapped_column(String(80), default="")
    status: Mapped[str] = mapped_column(String(40), default="")
    notes: Mapped[str] = mapped_column(Text, default="")


class FlProcedureTemplate(FlCommon, Base):
    """A step preset / procedure template: the routine way a test is done.
    Applying it to a new test lays down the steps and parameter entries to
    be filled in, rather than starting from a blank."""
    __tablename__ = "fl_procedure_template"

    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    industry: Mapped[str] = mapped_column(String(120), default="")
    duration: Mapped[float | None] = mapped_column(Float, nullable=True)
    temperature: Mapped[float | None] = mapped_column(Float, nullable=True)
    rpm: Mapped[float | None] = mapped_column(Float, nullable=True)
    equipment_list: Mapped[str] = mapped_column(Text, default="[]")
    notes: Mapped[str] = mapped_column(Text, default="")


class FlProcedureTemplateParam(FlCommon, Base):
    """A parameter entry a template lays down when it is applied: the name
    to fill in, its unit, and the method it defaults to."""
    __tablename__ = "fl_procedure_template_param"

    template_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_procedure_template.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    unit: Mapped[str] = mapped_column(String(40), default="")
    method: Mapped[str] = mapped_column(String(200), default="")


class FlProcedureTemplateStep(FlCommon, Base):
    """One step of a template, in the order it is done."""
    __tablename__ = "fl_procedure_template_step"

    template_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_procedure_template.id"), index=True)
    step_order: Mapped[int] = mapped_column(Integer, default=0)
    description: Mapped[str] = mapped_column(Text, default="")


class FlTestResult(FlCommon, Base):
    """One test of a sample or a batch, against one test method. The verdict
    of the result as a whole comes from its measurements."""
    __tablename__ = "fl_test_result"

    sample_id_fk: Mapped[int | None] = mapped_column(ForeignKey("fl_sample.id"), nullable=True, index=True)
    batch_id_fk: Mapped[int | None] = mapped_column(ForeignKey("fl_batch.id"), nullable=True, index=True)
    method_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_test_method.id"), index=True)
    equipment_id_fk: Mapped[int | None] = mapped_column(ForeignKey("fl_equipment.id"), nullable=True, index=True)
    template_id_fk: Mapped[int | None] = mapped_column(ForeignKey("fl_procedure_template.id"), nullable=True, index=True)
    result_number: Mapped[str] = mapped_column(String(80), default="")
    tested_date: Mapped[Date | None] = mapped_column(Date, nullable=True)
    tested_by: Mapped[str] = mapped_column(String(80), default="")
    status: Mapped[str] = mapped_column(String(40), default="")
    overall: Mapped[str] = mapped_column(String(20), default="no_criteria")
    notes: Mapped[str] = mapped_column(Text, default="")

class FlMeasurement(FlCommon, Base):
    """One reading of a test result: the value, its unit, the spec it was
    judged by, and the pass/fail verdict the server worked out."""
    __tablename__ = "fl_measurement"

    result_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_test_result.id"), index=True)
    param_name: Mapped[str] = mapped_column(String(200))
    value: Mapped[str] = mapped_column(String(120))
    unit: Mapped[str] = mapped_column(String(40), default="")
    spec: Mapped[str] = mapped_column(String(400), default="")
    judgement: Mapped[str] = mapped_column(String(20), default="no_criteria")
    notes: Mapped[str] = mapped_column(Text, default="")

class FlTestResultDoc(FlCommon, Base):
    """A file kept with a test result: the bytes under the lab's data
    directory, the metadata and checksum here."""
    __tablename__ = "fl_test_result_doc"

    result_id_fk: Mapped[int] = mapped_column(ForeignKey("fl_test_result.id"), index=True)
    kind: Mapped[str] = mapped_column(String(40), default="other")
    original_name: Mapped[str] = mapped_column(String(300))
    stored_path: Mapped[str] = mapped_column(String(500))
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    sha256: Mapped[str] = mapped_column(String(64), default="")
    note: Mapped[str] = mapped_column(Text, default="")

class FlApproval(FlCommon, Base):
    """One submission of a sensitive record for approval, with the decision,
    electronic signature and time. A rejected record can be submitted again."""
    __tablename__ = "fl_approval"

    record_type: Mapped[str] = mapped_column(String(40), index=True)
    record_id: Mapped[int] = mapped_column(Integer, index=True)
    status: Mapped[str] = mapped_column(String(20), default="pending")
    requested_by: Mapped[str] = mapped_column(String(80), default="")
    decided_by: Mapped[str] = mapped_column(String(80), default="")
    decision: Mapped[str] = mapped_column(String(20), default="")
    signature: Mapped[str] = mapped_column(String(200), default="")
    decided_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    released: Mapped[bool] = mapped_column(default=False)
    note: Mapped[str] = mapped_column(Text, default="")

__all__ = [
    "FlClient", "FlProject", "FlIngredient", "FlIngredientDoc", "FlFormulation",
    "FlComposition", "FlProcessStep", "FlTheoreticalParam", "FlCustomField",
    "FlFormulaVersion", "FlBatch", "FlLot", "FlStockMovement", "FlSample",
    "FlTestMethod", "FlTestMethodParam", "FlEquipment",
    "FlProcedureTemplate", "FlProcedureTemplateParam", "FlProcedureTemplateStep",
    "FlTestResult", "FlMeasurement", "FlTestResultDoc", "FlApproval",
]
