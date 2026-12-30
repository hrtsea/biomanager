"""Test methods, equipment records and procedure templates (issue 07),
through the real app over HTTP.

A method defines its parameters once so readings can share one definition;
equipment is identified by name, serial and status; a template lays down
ordered steps and parameter entries to be filled in by a new test.
"""
from __future__ import annotations

from tests.base import *  # noqa: F401,F403
from tests.base import AppTestCase, app, one, rows, uniq


def make_equipment(client, **fields) -> int:
    name = uniq("Balance ")
    r = client.post("/fl/equipment/create", data={"name": name, **fields})
    assert r.status_code == 302, r.get_data(as_text=True)[:500]
    found = one("select id from fl_equipment where name=?", name)
    assert found, "equipment was not created"
    return found


def make_method(client, **fields) -> int:
    name = uniq("HPLC ")
    r = client.post("/fl/methods/create", data={"name": name, **fields})
    assert r.status_code == 302, r.get_data(as_text=True)[:500]
    found = one("select id from fl_test_method where name=?", name)
    assert found, "method was not created"
    return found


def make_template(client, **fields) -> int:
    name = uniq("Routine ")
    r = client.post("/fl/templates/create", data={"name": name, **fields})
    assert r.status_code == 302, r.get_data(as_text=True)[:500]
    found = one("select id from fl_procedure_template where name=?", name)
    assert found, "template was not created"
    return found


class MethodsAndTheirParameters(AppTestCase):
    def test_a_method_defines_its_parameters_and_another_can_use_the_same_ones(self):
        first = uniq("Assay ")
        second = uniq("Assay ")
        self.assertEqual(self.m.post("/fl/methods/create", data={
            "name": first, "type": "scalar", "analyte": "pH", "default_unit": "pH",
            "spec": "5.0 - 7.0", "decimals": "2",
            "param_name": ["pH", "Temperature"],
            "param_unit": ["pH", "C"],
            "param_method": ["potentiometry", "probe"],
        }).status_code, 302)
        self.assertEqual(self.m.post("/fl/methods/create", data={
            "name": second, "type": "scalar", "analyte": "pH", "default_unit": "pH",
            "param_name": ["pH"], "param_unit": ["pH"],             "param_method": ["potentiometry"],
        }).status_code, 302)
        mid = one("select id from fl_test_method where name=?", first)
        self.assertEqual(one("select default_unit from fl_test_method where id=?", mid), "pH")
        self.assertEqual(one("select decimals from fl_test_method where id=?", mid), 2)
        self.assertEqual(rows("select name, unit, method from fl_test_method_param where method_id_fk=? order by id", mid),
                         [("pH", "pH", "potentiometry"), ("Temperature", "C", "probe")])
        other = one("select id from fl_test_method where name=?", second)
        self.assertEqual(rows("select name, unit from fl_test_method_param where method_id_fk=?", other),
                         [("pH", "pH")])
        html = self.get_ok(self.m, f"/fl/methods/{mid}")
        self.assertIn("potentiometry", html)
        self.assertIn("pH", html)

    def test_an_equipment_id_must_be_one_of_the_labs(self):
        name = uniq("Assay ")
        eq = make_equipment(self.m)
        mid = make_method(self.m, equipment_id=str(eq))
        self.assertEqual(one("select equipment_id_fk from fl_test_method where id=?", mid), eq)
        html = self.get_ok(self.m, f"/fl/methods/{mid}")
        self.assertIn(f"/fl/equipment/{eq}", html)

        bad = uniq("Assay ")
        r = self.m.post("/fl/methods/create", data={"name": bad, "equipment_id": "999999"},
                        follow_redirects=True)
        self.assertFlash(r, "not one of the lab", "error")
        self.assertEqual(one("select count(*) from fl_test_method where name=?", bad), 0)

    def test_a_bad_type_or_decimals_is_refused(self):
        name = uniq("Assay ")
        r = self.m.post("/fl/methods/create", data={"name": name, "type": "colour"},
                        follow_redirects=True)
        self.assertFlash(r, "type is one of", "error")
        self.assertEqual(one("select count(*) from fl_test_method where name=?", name), 0)
        r = self.m.post("/fl/methods/create", data={"name": name, "decimals": "99"},
                        follow_redirects=True)
        self.assertFlash(r, "between 0 and 12", "error")
        self.assertEqual(one("select count(*) from fl_test_method where name=?", name), 0)


class EquipmentRecords(AppTestCase):
    def test_equipment_can_be_created_and_edited(self):
        eid = make_equipment(self.m, model="X-200", serial="SN-42", location="Bench 3",
                             asset_tag="EQ-7", status="in_service")
        self.assertEqual(one("select status from fl_equipment where id=?", eid), "in_service")
        r = self.m.post(f"/fl/equipment/{eid}/update",
                        data={"name": " renamed ", "status": "calibrating", "location": "Bench 4"},
                        follow_redirects=True)
        self.assertFlash(r, "updated", "success")
        self.assertEqual(one("select name from fl_equipment where id=?", eid), "renamed")
        self.assertEqual(one("select status from fl_equipment where id=?", eid), "calibrating")
        self.assertEqual(one("select location from fl_equipment where id=?", eid), "Bench 4")
        html = self.get_ok(self.m, f"/fl/equipment/{eid}")
        self.assertIn("SN-42", html)
        self.assertIn("calibrating", html)

    def test_an_unknown_status_is_refused_and_keeps_the_old_one(self):
        eid = make_equipment(self.m, status="in_service")
        r = self.m.post(f"/fl/equipment/{eid}/update", data={"status": "lost"},
                        follow_redirects=True)
        self.assertFlash(r, "status is not one of", "error")
        self.assertEqual(one("select status from fl_equipment where id=?", eid), "in_service")


class ProcedureTemplates(AppTestCase):
    def test_a_template_lays_down_its_steps_in_order_and_its_parameters(self):
        step1, step2 = uniq("Weigh "), uniq("Apply ")
        param = uniq("Force ")
        tid = make_template(self.m, description="Routine pull test", industry="cosmetics",
                            duration="45", temperature="23.5",
                            equip_name=["Tester"], equip_id=[""],
                            step_order=["2", "1"], step_desc=[step2, step1],
                            tparam_name=[param], tparam_unit=["N"], tparam_method=["pull"])
        self.assertEqual(one("select duration from fl_procedure_template where id=?", tid), 45.0)
        self.assertEqual(rows("select step_order, description from fl_procedure_template_step "
                              "where template_id_fk=? order by step_order", tid),
                         [(1, step1), (2, step2)])
        self.assertEqual(rows("select name, unit, method from fl_procedure_template_param "
                              "where template_id_fk=?", tid), [(param, "N", "pull")])
        html = self.get_ok(self.m, f"/fl/templates/{tid}")
        self.assertLess(html.index(step1), html.index(step2))
        self.assertIn(param, html)
        self.assertIn("Tester", html)

    def test_a_template_update_replaces_its_steps(self):
        old, new = uniq("Old "), uniq("New ")
        tid = make_template(self.m, step_order=["1"], step_desc=[old])
        r = self.m.post(f"/fl/templates/{tid}/update", data={"step_order": ["3"], "step_desc": [new]},
                        follow_redirects=True)
        self.assertFlash(r, "updated", "success")
        self.assertEqual(rows("select step_order, description from fl_procedure_template_step "
                              "where template_id_fk=?", tid), [(3, new)])


class AccessAndAudit(AppTestCase):
    def test_writing_requires_a_signed_in_user(self):
        name = uniq("Rogue ")
        r = app.test_client().post("/fl/equipment/create", data={"name": name})
        self.assertEqual(r.status_code, 302)
        self.assertIn("/login", r.headers["Location"])
        self.assertEqual(one("select count(*) from fl_equipment where name=?", name), 0)

    def test_creates_go_into_the_unified_audit_log(self):
        ename = uniq("Audited ")
        self.m.post("/fl/equipment/create", data={"name": ename})
        eid = one("select id from fl_equipment where name=?", ename)
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_equipment' and record_id=?", eid), 1)

        mname = uniq("Audited ")
        self.m.post("/fl/methods/create", data={"name": mname,
                                                "param_name": ["pH"], "param_unit": ["pH"]})
        mid = one("select id from fl_test_method where name=?", mname)
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_test_method' and record_id=?", mid), 1)
        param_id = one("select id from fl_test_method_param where method_id_fk=?", mid)
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_test_method_param' and record_id=?", param_id), 1)

        tname = uniq("Audited ")
        self.m.post("/fl/templates/create", data={"name": tname,
                                                  "step_order": ["1"], "step_desc": ["Mix"]})
        tid = one("select id from fl_procedure_template where name=?", tname)
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_procedure_template' and record_id=?", tid), 1)
        step_id = one("select id from fl_procedure_template_step where template_id_fk=?", tid)
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_procedure_template_step' and record_id=?", step_id), 1)

    def test_the_module_index_links_to_all_three_libraries(self):
        html = self.get_ok(self.m, "/fl/")
        self.assertIn("/fl/methods", html)
        self.assertIn("/fl/equipment", html)
        self.assertIn("/fl/templates", html)
