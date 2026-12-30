"""One-time formlab importer (issue 12), checked through the real database.

A bundle with nested composition, version snapshots, sample lineage and an
IndexedDB attachment goes in once; references are remapped, the backup and
reconciliation match, a second run creates nothing, and a non-admin or a
namespace that already holds records is refused.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path

from sqlalchemy import select

from tests.base import *  # noqa: F401,F403
from tests.base import AppTestCase, SessionLocal, one, rows, uniq

from modules.fl import fl_import
from modules.fl.models import (
    FlApproval, FlBatch, FlComposition, FlFormulaVersion, FlFormulation,
    FlIngredient, FlIngredientDoc, FlLot, FlSample, FlStockMovement,
    FlTestMethod, FlTestResult, FlTestResultDoc,
)


def bundle_bytes(data: bytes, name: str = "coa.pdf") -> dict:
    return {
        "id": "att-coa-1", "testResultId": "test-1", "fileName": name,
        "dataUrl": "data:application/pdf;base64," + base64.b64encode(data).decode("ascii"),
        "sha256": hashlib.sha256(data).hexdigest(),
    }


def sample_bundle() -> dict:
    pdf = b"%PDF-1.4 coa for sample 2"
    return {
        "localStorage": {
            "version": 1,
            "clients": [{"id": "client-1", "uid": "CLI-0001", "name": "Acme Labs"}],
            "projects": [{"id": "proj-1", "uid": "PROJ-0001", "name": "Coating",
                          "clientId": "client-1", "businessUnit": "R&D"}],
            "ingredients": [
                {"id": "ing-water", "uid": "ING-0001", "name": "Water",
                 "cas": "7732-18-5", "mw": 18.02, "ingredientClass": "solvent",
                 "cost": {"value": 0.5, "currency": "USD", "unit": "kg"},
                 "extractDetails": {"regulatory": [{"jurisdiction": "FDA", "status": "listed"}]}},
                {"id": "ing-resin", "uid": "ING-0002", "name": "Resin", "mw": 900},
            ],
            "equipment": [{"id": "eq-1", "uid": "EQ-0001", "name": "Mixer"}],
            "parameters": [{"id": "param-ph", "uid": "PAR-0001", "name": "pH",
                            "spec": "5.0 - 7.5", "equipmentId": "eq-1"}],
            "templates": [{"id": "tmpl-1", "uid": "TMPL-0001", "name": "Coating panel",
                           "parameters": [{"name": "pH", "unit": "pH", "method": "probe"}],
                           "steps": [{"order": 1, "description": "Measure pH"}]}],
            "formulations": [
                {"id": "form-base", "uid": "FORM-0001", "name": "Base Premix",
                 "projectId": "proj-1", "version": "1.0",
                 "composition": [{"ingredientId": "ing-water", "amount": 60, "unit": "wt%"},
                                 {"ingredientId": "ing-resin", "amount": 40, "unit": "wt%"}],
                 "theoreticalParameters": [{"name": "Solid %", "formula": "40", "unit": "%"}]},
                {"id": "form-top", "uid": "FORM-0002", "name": "Top Coat",
                 "projectId": "proj-1", "version": "2.0",
                 "composition": [{"formulationId": "form-base", "amount": 70, "unit": "wt%"},
                                 {"ingredientId": "ing-resin", "amount": 30, "unit": "wt%"}],
                 "steps": [{"order": 1, "description": "Blend"}]},
            ],
            "formulaVersions": [
                {"id": "ver-1", "uid": "VER-0001", "formulationId": "form-top",
                 "versionNumber": 1, "changeNote": "First save",
                 "snapshot": {"name": "Top Coat",
                              "composition": [{"formulationId": "form-base", "amount": 70},
                                              {"ingredientId": "ing-resin", "amount": 30}]}},
            ],
            "batches": [{"id": "batch-1", "uid": "BATCH-0001", "formulationId": "form-top",
                         "versionId": "ver-1", "batchNumber": "B-01", "targetQuantity": 1000,
                         "unit": "g", "preparedBy": "Alice"}],
            "lots": [{"id": "lot-1", "uid": "LOT-0001", "ingredientId": "ing-resin",
                      "lotNumber": "L-1", "qtyReceived": 500, "unit": "g"}],
            "stockMovements": [{"id": "move-1", "ingredientId": "ing-resin", "lotId": "lot-1",
                                "batchId": "batch-1", "delta": -100, "qtyAfter": 400}],
            "samples": [
                {"id": "samp-1", "uid": "SAMP-0001", "batchId": "batch-1",
                 "formulationId": "form-top", "sampleNumber": "S-01", "quantity": 100, "unit": "g"},
                {"id": "samp-2", "uid": "SAMP-0002", "batchId": "batch-1",
                 "parentSampleId": "samp-1", "sampleNumber": "S-02", "quantity": 20, "unit": "g",
                 "actualVariants": [{"name": "baked", "value": 2}]},
            ],
            "testResults": [{"id": "test-1", "uid": "TEST-0001", "sampleId": "samp-2",
                             "templateId": "tmpl-1", "testDate": "2026-04-03",
                             "performedBy": "Bob",
                             "measurements": [{"parameter": "pH", "value": "6.2", "unit": "pH",
                                               "spec": "5.0 - 7.5"}]}],
            "approvals": [{"id": "appr-1", "recordType": "formulation", "recordId": "form-top",
                           "status": "approved", "requestedBy": "Alice", "decidedBy": "Admin",
                           "signature": "Admin"}],
        },
        "supabase": {
            "ingredients": [{"id": "ing-extra", "uid": "ING-0003", "name": "Pigment"}],
        },
        "attachments": [bundle_bytes(pdf)],
    }


def write_bundle(tmp: Path, data: dict) -> Path:
    tmp.mkdir(parents=True, exist_ok=True)
    path = tmp / "bundle.json"
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    return path


class OneTimeImport(AppTestCase):
    def _clear_fl(self):
        # A one-time importer needs an empty namespace; other test classes
        # build their own records in each test, so none depend on fl_ rows here.
        for model in reversed(fl_import.TABLES):
            execute(f"delete from {model.__tablename__}")

    def setUp(self):
        super().setUp()
        self._clear_fl()
        self.admin_name = make_user(uniq("importer-admin"), role="admin")
        self.member_name = make_user(uniq("importer-member"))

    def tearDown(self):
        self._clear_fl()
        for path in (Path(os.environ["BIOMANAGER_DATA_DIR"]) / "fl").glob("att-coa-1*"):
            path.unlink()
        super().tearDown()

    def test_nested_references_lineage_attachments_and_reconciliation(self):
        folder = Path(os.environ["BIOMANAGER_DATA_DIR"]) / "fl-import"
        folder.mkdir(parents=True, exist_ok=True)
        report_path = folder / uniq("report") / "report.json"
        report = fl_import.run_import(write_bundle(folder, sample_bundle()),
                                      self.admin_name, report_path)
        self.assertEqual(report["mismatch"], {})
        self.assertEqual(report["before"], {table: 0 for table in fl_import.BY_TABLE})
        self.assertEqual(report["expected"], report["after"])
        self.assertGreater(report["created"], 20)
        self.assertTrue(Path(report["backup"]).is_file())
        self.assertEqual(hashlib.sha256(Path(report["backup"]).read_bytes()).hexdigest(),
                         report["backup_sha256"])
        self.assertTrue(report_path.is_file())

        with SessionLocal() as s:
            top = s.scalar(select(FlFormulation).where(FlFormulation.source_uid == "form-top"))
            base = s.scalar(select(FlFormulation).where(FlFormulation.source_uid == "form-base"))
            self.assertIsNotNone(s.scalar(select(FlIngredient).where(
                FlIngredient.source_uid == "ing-extra")))
            sub = s.scalar(select(FlComposition).where(
                FlComposition.formulation_id_fk == top.id,
                FlComposition.sub_formulation_id_fk == base.id))
            self.assertIsNotNone(sub)
            self.assertAlmostEqual(sub.amount, 70)
            water = s.scalar(select(FlIngredient).where(FlIngredient.source_uid == "ing-water"))
            self.assertIn("FDA", s.scalar(select(FlIngredient).where(
                FlIngredient.id == water.id)).data)

            ver = s.scalar(select(FlFormulaVersion).where(FlFormulaVersion.source_uid == "ver-1"))
            snap = json.loads(ver.snapshot)
            self.assertEqual(snap["composition"][0]["formulationId"], base.id)
            self.assertEqual(snap["composition"][1]["ingredientId"],
                             s.scalar(select(FlIngredient.id).where(FlIngredient.source_uid == "ing-resin")))

            first = s.scalar(select(FlSample).where(FlSample.source_uid == "samp-1"))
            second = s.scalar(select(FlSample).where(FlSample.source_uid == "samp-2"))
            self.assertEqual(second.parent_sample_id_fk, first.id)
            self.assertEqual(second.batch_id_fk,
                             s.scalar(select(FlBatch.id).where(FlBatch.source_uid == "batch-1")))
            self.assertIn("baked", second.actual_variants)

            result = s.scalar(select(FlTestResult).where(FlTestResult.source_uid == "test-1"))
            doc = s.scalar(select(FlTestResultDoc).where(FlTestResultDoc.source_uid == "att-coa-1"))
            self.assertEqual(doc.result_id_fk, result.id)
            path = Path(doc.stored_path)
            self.assertTrue(path.is_file())
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), doc.sha256)
            self.assertNotIn("dataUrl", str(doc.stored_path))
            approval = s.scalar(select(FlApproval).where(FlApproval.source_uid == "appr-1"))
            self.assertEqual(approval.record_id, top.id)
            self.assertEqual(json.loads(s.scalar(select(FlSample).where(
                FlSample.id == second.id)).actual_variants)[0]["name"], "baked")

        actor = one("select actor from batches where description like 'FormLab one-time import%' "
                    "order by id desc limit 1")
        self.assertEqual(actor, self.admin_name)

    def test_repeating_the_same_bundle_creates_nothing(self):
        folder = Path(os.environ["BIOMANAGER_DATA_DIR"]) / "fl-import"
        report = fl_import.run_import(write_bundle(folder, sample_bundle()), self.admin_name)
        self.assertGreater(report["created"], 0)
        again = fl_import.run_import(write_bundle(folder, sample_bundle()), self.admin_name)
        self.assertEqual(again["created"], 0)
        self.assertEqual(again["checksum"], report["checksum"])
        self.assertEqual(one("select count(*) from fl_formulation"), 2)

    def test_an_existing_namespace_is_refused(self):
        with SessionLocal() as s:
            s.add(FlIngredient(name=uniq("Already here "), owner=self.member_name))
            s.commit()
        folder = Path(os.environ["BIOMANAGER_DATA_DIR"]) / "fl-import"
        with self.assertRaises(fl_import.ImportProblem) as caught:
            fl_import.run_import(write_bundle(folder, sample_bundle()), self.admin_name)
        self.assertIn("empty namespace", str(caught.exception))
        self.assertEqual(one("select count(*) from fl_formulation where source_uid='form-top'"), 0)

    def test_admin_only_and_bad_checksum_rolls_everything_back(self):
        folder = Path(os.environ["BIOMANAGER_DATA_DIR"]) / "fl-import"
        before = one("select count(*) from fl_ingredient")
        with self.assertRaises(fl_import.ImportProblem):
            fl_import.run_import(write_bundle(folder, sample_bundle()), self.member_name)
        bad = sample_bundle()
        bad["attachments"][0]["sha256"] = "0" * 64
        with self.assertRaises(fl_import.ImportProblem):
            fl_import.run_import(write_bundle(folder, bad), self.admin_name)
        self.assertEqual(one("select count(*) from fl_ingredient"), before)
        self.assertEqual(one("select count(*) from fl_test_result_doc where source_uid='att-coa-1'"), 0)
        self.assertEqual(list((Path(os.environ["BIOMANAGER_DATA_DIR"]) / "fl").glob("att-coa-1*")), [])
