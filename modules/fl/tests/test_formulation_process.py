"""Formulation process steps, theoretical parameters, custom fields and the
links into BioManager's projects and notebook (issue 04), through the real
app over HTTP.

A link is a reference only: deleting the folder or the page it names leaves
the record standing, with an empty link and no dead end.
"""
from __future__ import annotations

import json
import unittest

from tests.base import *  # noqa: F401,F403
from tests.base import AppTestCase, SessionLocal, one, rows, uniq

from modules.fl.models import FlCustomField, FlFormulaVersion, FlFormulation
from .test_formulations import make_formulation


def make_project_folder(client, name=None) -> int:
    name = (name or uniq("Proj ")).strip()
    r = client.post("/projects/create", data={"name": name})
    assert r.status_code in (200, 302), r.get_data(as_text=True)[:400]
    return one("select id from project_folders where name=?", name)


def make_notebook_page(client, name=None) -> int:
    name = (name or uniq("Page ")).strip()
    r = client.post("/notebook/tabs/create", data={"title": uniq("Topic ")})
    assert r.status_code == 200, r.get_data(as_text=True)[:400]
    tab_id = r.get_json()["id"]
    r = client.post("/notebook/pages/create", data={"tab_id": tab_id, "title": name})
    assert r.status_code == 200, r.get_data(as_text=True)[:400]
    return r.get_json()["page"]["id"]


def save_formulation_with(client, url, data) -> int:
    """Save a formulation's form and return its id."""
    r = client.post(url, data=data)
    assert r.status_code == 302, r.get_data(as_text=True)[:600]
    return one("select max(id) from fl_formulation")


class ProcessSteps(AppTestCase):
    def test_steps_are_saved_in_their_order_and_shown(self):
        fid = save_formulation_with(self.m, "/fl/formulations/create", {
            "name": uniq("With steps "), "comp_ref": [], "comp_amount": [], "comp_unit": [],
            "step_order": ["2", "1"], "step_desc": ["Second thing", "First thing"],
        })
        self.assertEqual(
            [d for (d,) in rows("select description from fl_process_step where formulation_id_fk=?"
                                " order by step_order", fid)],
            ["First thing", "Second thing"])
        html = self.get_ok(self.m, f"/fl/formulations/{fid}")
        self.assertIn("First thing", html)
        self.assertIn("Second thing", html)

    def test_a_step_left_out_is_gone_and_the_rest_stay(self):
        fid = save_formulation_with(self.m, "/fl/formulations/create", {
            "name": uniq("Steps edit "), "comp_ref": [], "comp_amount": [], "comp_unit": [],
            "step_order": ["1", "2"], "step_desc": ["Keep me", "Drop me"],
        })
        save_formulation_with(self.m, f"/fl/formulations/{fid}/update", {
            "name": "still there", "comp_ref": [], "comp_amount": [], "comp_unit": [],
            "step_order": ["1"], "step_desc": ["Keep me"],
        })
        self.assertEqual(one("select count(*) from fl_process_step where formulation_id_fk=?", fid), 1)
        self.assertEqual(one("select description from fl_process_step where formulation_id_fk=?", fid), "Keep me")


class TheoreticalParameters(AppTestCase):
    def test_params_are_saved_and_shown_with_their_spec(self):
        fid = save_formulation_with(self.m, "/fl/formulations/create", {
            "name": uniq("With params "), "comp_ref": [], "comp_amount": [], "comp_unit": [],
            "param_name": ["Viscosity"], "param_formula": ["ing.1 / 2"], "param_unit": ["mPa·s"],
            "param_spec_min": ["10"], "param_spec_max": ["20"],
        })
        self.assertEqual(one("select name from fl_theoretical_param where formulation_id_fk=?", fid), "Viscosity")
        self.assertAlmostEqual(one("select spec_min from fl_theoretical_param where formulation_id_fk=?", fid), 10.0)
        html = self.get_ok(self.m, f"/fl/formulations/{fid}")
        self.assertIn("Viscosity", html)

    def test_an_inverted_spec_is_refused(self):
        name = uniq("Bad spec ")
        r = self.post(self.m, "/fl/formulations/create", data={
            "name": name, "comp_ref": [], "comp_amount": [], "comp_unit": [],
            "param_name": ["Viscosity"], "param_spec_min": ["20"], "param_spec_max": ["10"],
        })
        self.assertFlash(r, "cannot be above", "error")
        self.assertEqual(one("select count(*) from fl_formulation where name=?", name), 0)


class CustomFields(AppTestCase):
    def test_a_field_is_added_without_a_schema_change_and_shown(self):
        fid = save_formulation_with(self.m, "/fl/formulations/create", {
            "name": uniq("With fields "), "comp_ref": [], "comp_amount": [], "comp_unit": [],
            "field_name": ["Batch yield"], "field_value": ["92"], "field_unit": ["%"],
        })
        self.assertEqual(one("select field_name from fl_custom_field where owner_kind='formulation' and owner_id=?", fid),
                         "Batch yield")
        html = self.get_ok(self.m, f"/fl/formulations/{fid}")
        self.assertIn("Batch yield", html)
        # The formulation's own table did not change shape for it.
        self.assertEqual(one("select count(*) from fl_custom_field where owner_kind='formulation' and owner_id=?", fid), 1)

    def test_a_value_without_a_name_is_refused(self):
        name = uniq("Nameless field ")
        self.m.post("/fl/formulations/create", data={
            "name": name, "comp_ref": [], "comp_amount": [], "comp_unit": [],
            "field_name": [""], "field_value": ["92"],
        }, follow_redirects=True)
        self.assertEqual(one("select count(*) from fl_formulation where name=?", name), 0)


class LinksToProjectAndNotebook(AppTestCase):
    def test_a_formulation_links_to_a_folder_and_the_project_lists_it(self):
        folder = make_project_folder(self.a)
        fid = save_formulation_with(self.m, "/fl/formulations/create", {
            "name": uniq("Linked form "), "comp_ref": [], "comp_amount": [], "comp_unit": [],
            "linked_folder_id": str(folder),
        })
        self.assertEqual(one("select linked_folder_id from fl_formulation where id=?", fid), folder)
        html = self.get_ok(self.a, f"/projects/{folder}")
        self.assertIn("Formulations", html)
        self.assertIn(f"/fl/formulations/{fid}", html)

    def test_a_formulation_links_to_a_page_and_the_page_leads_back(self):
        page = make_notebook_page(self.m)
        fid = save_formulation_with(self.m, "/fl/formulations/create", {
            "name": uniq("Page linked "), "comp_ref": [], "comp_amount": [], "comp_unit": [],
            "linked_page_id": str(page),
        })
        self.assertEqual(one("select linked_page_id from fl_formulation where id=?", fid), page)
        html = self.get_ok(self.m, f"/notebook?page={page}")
        self.assertIn(f"/fl/formulations/{fid}", html)
        # And the formulation's detail page links back to the page.
        html = self.get_ok(self.m, f"/fl/formulations/{fid}")
        self.assertIn(f"page={page}", html)

    def test_a_deleted_target_leaves_an_empty_link_not_a_dead_end(self):
        folder = make_project_folder(self.a)
        fid = save_formulation_with(self.m, "/fl/formulations/create", {
            "name": uniq("Dangling "), "comp_ref": [], "comp_amount": [], "comp_unit": [],
            "linked_folder_id": str(folder),
        })
        self.a.post(f"/projects/{folder}/delete")
        html = self.get_ok(self.m, f"/fl/formulations/{fid}")
        self.assertIn("No project folder linked.", html)

    def test_a_page_not_shared_with_you_is_not_shown(self):
        # Another person links their formulation to a page of theirs; a
        # formulation detail seen by someone else names no page they cannot open.
        page = make_notebook_page(self.o)
        fid = save_formulation_with(self.o, "/fl/formulations/create", {
            "name": uniq("Private page "), "comp_ref": [], "comp_amount": [], "comp_unit": [],
            "linked_page_id": str(page),
        })
        html = self.get_ok(self.m, f"/fl/formulations/{fid}")
        self.assertIn("not shared with you", html)
        self.assertNotIn(f"/notebook?page={page}", html)

    def test_the_links_travel_with_the_version_snapshot(self):
        folder = make_project_folder(self.a)
        page = make_notebook_page(self.m)
        fid = save_formulation_with(self.m, "/fl/formulations/create", {
            "name": uniq("Snapshotted "), "comp_ref": [], "comp_amount": [], "comp_unit": [],
            "linked_folder_id": str(folder), "linked_page_id": str(page),
            "field_name": ["Yield"], "field_value": ["90"],
            "step_desc": ["Mix"], "step_order": ["1"],
            "param_name": ["pH"], "param_spec_min": ["6"], "param_spec_max": ["8"],
        })
        snap = json.loads(one("select snapshot from fl_formula_version where formulation_id_fk=?", fid))
        self.assertEqual(snap["linked_folder_id"], folder)
        self.assertEqual(snap["linked_page_id"], page)
        self.assertEqual(snap["steps"], [{"step_order": 1, "description": "Mix"}])
        self.assertEqual(snap["custom_fields"], [{"field_name": "Yield", "field_value": "90", "unit": ""}])
        self.assertEqual(snap["theoretical_parameters"][0]["name"], "pH")


class DisabledState(unittest.TestCase):
    def test_disabled_app_has_no_formulation_routes_but_keeps_data(self):
        """Covered in depth by test_module_switch.py; here just the pages
        this issue's links lead to must not appear."""
        import subprocess
        import sys
        import tempfile
        from pathlib import Path
        root = Path(__file__).resolve().parents[3]
        folder = tempfile.mkdtemp(prefix="fl-disabled-04-")
        env = {k: v for k, v in __import__("os").environ.items()
               if k not in ("BIOMANAGER_TEST_DATABASE_URL", "BIOMANAGER_SEED_DEFAULTS")}
        env.update(ROOT=str(root), BIOMANAGER_MODULES="", BIOMANAGER_DATA_DIR=folder,
                   DATABASE_URL=f"sqlite:///{folder}/db.sqlite", SECRET_KEY="d", BIOMANAGER_SEED_DEFAULTS="1")
        probe = (
            "import json, sys; sys.path.insert(0, __import__('os').environ['ROOT']);"
            "from app.app import app;"
            "c = app.test_client();"
            "print(json.dumps({'project_has_fl': 'pj-formulations' not in c.get('/projects/1').get_data(as_text=True),"
            "                  'fl_detail': c.get('/fl/formulations/1').status_code}))\n"
        )
        done = subprocess.run([sys.executable, "-c", probe], env=env, capture_output=True,
                              text=True, timeout=180, cwd=str(root))
        self.assertEqual(done.returncode, 0, done.stderr[-2000:])
        report = json.loads(done.stdout.strip().splitlines()[-1])
        self.assertTrue(report["project_has_fl"])
        self.assertEqual(report["fl_detail"], 404)
        import shutil
        shutil.rmtree(folder, True)


if __name__ == "__main__":
    unittest.main()
