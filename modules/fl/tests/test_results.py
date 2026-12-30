"""Test results, reading verdicts and attachments (issue 08), through the
real app over HTTP.

Every reading is judged on the server from its method's acceptance spec;
missing, non-numeric or unreadable-spec readings are refused before anything
is written. Instrument files live under the lab's data directory with their
metadata and checksum in the database.
"""
from __future__ import annotations

import hashlib
from io import BytesIO
from pathlib import Path

from tests.base import *  # noqa: F401,F403
from tests.base import AppTestCase, app, one, rows, uniq

from modules.fl.fl_routes import _docs_folder
from .test_batches_lots import make_batch
from .test_formulations import make_formulation
from .test_methods_equipment import make_equipment, make_method, make_template
from .test_samples import make_sample


def make_result(client, **fields) -> int:
    before = one("select coalesce(max(id), 0) from fl_test_result")
    r = client.post("/fl/results/create", data=fields)
    assert r.status_code == 302, r.get_data(as_text=True)[:500]
    found = one("select max(id) from fl_test_result where id>?", before)
    assert found, "test result was not created"
    return found


def make_batch_for(client) -> int:
    fid = make_formulation(client, name=uniq("BP "), composition=[])
    vid = one("select id from fl_formula_version where formulation_id_fk=? order by version_number limit 1", fid)
    return make_batch(client, fid, version_id=str(vid))


class ReadingsAndVerdicts(AppTestCase):
    def test_a_sample_result_judges_every_reading_from_the_methods_spec(self):
        eq = make_equipment(self.m)
        mid = make_method(self.m, spec="5.0 - 7.5", equipment_id=str(eq),
                          param_name=["pH"], param_unit=["pH"], param_method=["probe"])
        bid = make_batch_for(self.m)
        sid = make_sample(self.m, batch_id=str(bid))
        rid = make_result(self.m, sample_id=str(sid), method_id=str(mid),
                          equipment_id=str(eq), result_number="R-01",
                          param_name=["pH", "pH"], param_value=["6.2", "8.1"],
                          param_unit=["pH", "pH"])
        self.assertEqual(one("select overall from fl_test_result where id=?", rid), "fail")
        self.assertEqual(rows("select param_name, value, spec, judgement from fl_measurement "
                              "where result_id_fk=? order by id", rid),
                         [("pH", "6.2", "5.0 - 7.5", "pass"), ("pH", "8.1", "5.0 - 7.5", "fail")])
        html = self.get_ok(self.m, f"/fl/results/{rid}")
        self.assertIn(f"/fl/samples/{sid}", html)
        self.assertIn(f"/fl/methods/{mid}", html)
        self.assertIn(f"/fl/equipment/{eq}", html)
        self.assertIn("R-01", html)

    def test_a_batch_result_uses_the_template_and_the_method_spec(self):
        mid = make_method(self.m, spec=">= 8")
        tid = make_template(self.m, step_order=["1"], step_desc=["Mix"],
                            tparam_name=["pH"], tparam_unit=["pH"], tparam_method=["probe"])
        bid = make_batch_for(self.m)
        rid = make_result(self.m, batch_id=str(bid), method_id=str(mid), template_id=str(tid),
                          param_name=["pH"], param_value=["9.4"])
        self.assertEqual(one("select overall from fl_test_result where id=?", rid), "pass")
        self.assertEqual(one("select batch_id_fk from fl_test_result where id=?", rid), bid)
        self.assertEqual(one("select template_id_fk from fl_test_result where id=?", rid), tid)
        self.assertEqual(rows("select param_name, value, spec, judgement from fl_measurement "
                              "where result_id_fk=?", rid), [("pH", "9.4", ">= 8", "pass")])
        html = self.get_ok(self.m, f"/fl/results/{rid}")
        self.assertIn(f"/fl/batches/{bid}", html)
        self.assertIn(f"/fl/templates/{tid}", html)

    def test_a_reading_can_override_the_spec_for_that_result_only(self):
        mid = make_method(self.m, spec="5..7")
        bid = make_batch_for(self.m)
        rid = make_result(self.m, batch_id=str(bid), method_id=str(mid),
                          param_name=["pH"], param_value=["8"], param_spec=["<= 10"])
        self.assertEqual(one("select overall from fl_test_result where id=?", rid), "pass")
        self.assertEqual(one("select spec from fl_measurement where result_id_fk=?", rid), "<= 10")


class RefusedResults(AppTestCase):
    def setUp(self):
        super().setUp()
        self.mid = make_method(self.m, spec="5..7")
        self.bid = make_batch_for(self.m)
        self.sid = make_sample(self.m, batch_id=str(self.bid))

    def test_a_missing_reading_is_refused_and_leaves_nothing_behind(self):
        name = uniq("R ")
        r = self.m.post("/fl/results/create", data={
            "result_number": name, "batch_id": str(self.bid), "method_id": str(self.mid),
            "param_name": ["pH"], "param_value": [""]}, follow_redirects=True)
        self.assertFlash(r, "missing", "error")
        self.assertEqual(one("select count(*) from fl_test_result where result_number=?", name), 0)
        self.assertEqual(one("select count(*) from fl_measurement where param_name='pH' and value=''"), 0)

    def test_a_non_numeric_reading_is_refused(self):
        name = uniq("R ")
        r = self.m.post("/fl/results/create", data={
            "result_number": name, "batch_id": str(self.bid), "method_id": str(self.mid),
            "param_name": ["pH"], "param_value": ["high"]}, follow_redirects=True)
        self.assertFlash(r, "written as numbers", "error")
        self.assertEqual(one("select count(*) from fl_test_result where result_number=?", name), 0)

    def test_an_unreadable_spec_is_refused(self):
        name = uniq("R ")
        r = self.m.post("/fl/results/create", data={
            "result_number": name, "batch_id": str(self.bid), "method_id": str(self.mid),
            "param_name": ["pH"], "param_value": ["6"], "param_spec": ["roughly 5"]},
            follow_redirects=True)
        self.assertFlash(r, "cannot be read as a rule", "error")
        self.assertEqual(one("select count(*) from fl_test_result where result_number=?", name), 0)

    def test_a_source_and_a_known_method_are_required(self):
        name = uniq("R ")
        r = self.m.post("/fl/results/create", data={"result_number": name, "method_id": str(self.mid)},
                        follow_redirects=True)
        self.assertFlash(r, "needs a sample or a batch", "error")
        r = self.m.post("/fl/results/create", data={
            "result_number": name, "sample_id": str(self.sid), "batch_id": str(self.bid),
            "method_id": str(self.mid)},
            follow_redirects=True)
        self.assertFlash(r, "not both", "error")
        r = self.m.post("/fl/results/create", data={
            "result_number": name, "batch_id": str(self.bid), "method_id": "999999"}, follow_redirects=True)
        self.assertFlash(r, "not one of the lab", "error")
        self.assertEqual(one("select count(*) from fl_test_result where result_number=?", name), 0)


class Attachments(AppTestCase):
    def setUp(self):
        super().setUp()
        self.mid = make_method(self.m, spec="5..7")
        self.bid = make_batch_for(self.m)

    def test_an_attachment_can_be_uploaded_downloaded_replaced_and_deleted(self):
        rid = make_result(self.m, batch_id=str(self.bid), method_id=str(self.mid),
                          param_name=["pH"], param_value=["6"])
        first = b"instrument,reading\n1,6.0\n"
        r = self.m.post(f"/fl/results/{rid}/docs",
                        data={"kind": "instrument_export",
                              "file": (BytesIO(first), "run1.csv")}, follow_redirects=True)
        self.assertFlash(r, "kept with the test result", "success")
        doc_id = one("select id from fl_test_result_doc where result_id_fk=?", rid)
        stored = one("select stored_path from fl_test_result_doc where id=?", doc_id)
        self.assertEqual(one("select sha256 from fl_test_result_doc where id=?", doc_id),
                         hashlib.sha256(first).hexdigest())
        self.assertEqual(Path(stored).parent, _docs_folder())
        self.assertEqual(self.m.get(f"/fl/results/{rid}/docs/{doc_id}/download").data, first)

        second = b"instrument,reading\n2,6.4\n"
        r = self.m.post(f"/fl/results/{rid}/docs",
                        data={"kind": "instrument_export",
                              "file": (BytesIO(second), "run2.csv")}, follow_redirects=True)
        self.assertFlash(r, "kept with the test result", "success")
        self.assertEqual(one("select count(*) from fl_test_result_doc where result_id_fk=?", rid), 1)
        self.assertFalse(Path(stored).is_file())
        new_id = one("select id from fl_test_result_doc where result_id_fk=?", rid)
        self.assertEqual(self.m.get(f"/fl/results/{rid}/docs/{new_id}/download").data, second)

        r = self.m.post(f"/fl/results/{rid}/docs/{new_id}/delete", follow_redirects=True)
        self.assertFlash(r, "taken off the test result", "success")
        self.assertEqual(one("select count(*) from fl_test_result_doc where result_id_fk=?", rid), 0)

    def test_an_empty_file_or_unknown_kind_is_refused(self):
        rid = make_result(self.m, batch_id=str(self.bid), method_id=str(self.mid),
                          param_name=["pH"], param_value=["6"])
        r = self.m.post(f"/fl/results/{rid}/docs",
                        data={"kind": "nonsense", "file": (BytesIO(b"x"), "a.csv")},
                        follow_redirects=True)
        self.assertFlash(r, "kind is not one of", "error")
        r = self.m.post(f"/fl/results/{rid}/docs",
                        data={"kind": "other", "file": (BytesIO(b""), "empty.csv")},
                        follow_redirects=True)
        self.assertFlash(r, "non-empty file", "error")
        self.assertEqual(one("select count(*) from fl_test_result_doc where result_id_fk=?", rid), 0)


class AccessAndAudit(AppTestCase):
    def test_writing_requires_a_signed_in_user(self):
        r = app.test_client().post("/fl/results/create", data={"batch_id": "1", "method_id": "1"})
        self.assertEqual(r.status_code, 302)
        self.assertIn("/login", r.headers["Location"])

    def test_a_result_its_readings_and_its_file_are_audited(self):
        mid = make_method(self.m, spec="5..7")
        bid = make_batch_for(self.m)
        rid = make_result(self.m, batch_id=str(bid), method_id=str(mid),
                          param_name=["pH"], param_value=["6"])
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_test_result' and record_id=?", rid), 1)
        mid_row = one("select id from fl_measurement where result_id_fk=?", rid)
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_measurement' and record_id=?", mid_row), 1)
        self.m.post(f"/fl/results/{rid}/docs",
                    data={"kind": "other", "file": (BytesIO(b"data"), "a.csv")})
        doc_id = one("select id from fl_test_result_doc where result_id_fk=?", rid)
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_test_result_doc' and record_id=?", doc_id), 1)

    def test_the_module_index_links_to_results(self):
        self.assertIn("/fl/results", self.get_ok(self.m, "/fl/"))
