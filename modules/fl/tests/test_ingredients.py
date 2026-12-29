"""Ingredients and their compliance record (issue 02): a material described
once — CAS, formula, MW, purity — with its GHS hazards, allergen flags and
regulatory status, and its SDS and CoA kept with it.

Through the real app over HTTP, as a member of the lab would: the fields the
ingredient's class reveals, what a bad number is refused with, the files
kept under the data directory, and what the audit log remembers.
"""
from __future__ import annotations

import io
import json
import os
import unittest
from pathlib import Path

from tests.base import *  # noqa: F401,F403
from tests.base import (AppTestCase, SessionLocal, app, count, errors, flash_text,
                        one, rows, uniq)

from modules.fl.models import FlIngredient, FlIngredientDoc

# The data directory the app was started with (tests/base.py's temp folder):
# where DATA_DIR/fl keeps the files.
DATA_DIR = Path(os.environ["BIOMANAGER_DATA_DIR"])


def make_ingredient(client, **fields) -> int:
    """An ingredient through the real form; returns its row id."""
    name = fields.pop("name", uniq("Glycerol "))
    before = one("select coalesce(max(id), 0) from fl_ingredient")
    r = client.post("/fl/ingredients/create", data={"name": name, **fields})
    assert r.status_code == 302, r.get_data(as_text=True)[:400]
    with client.session_transaction() as sess:
        sess.pop("_flashes", None)   # the saved flash is not part of the next page
    found = one("select max(id) from fl_ingredient where id>?", before)
    assert found, f"ingredient {name!r} was not created"
    return found


class TheIngredientsList(AppTestCase):
    def test_the_page_answers_and_lists_what_is_there(self):
        name = uniq("Sorbitol ")
        make_ingredient(self.m, name=name)
        html = self.get_ok(self.m, "/fl/ingredients")
        self.assertIn(name.strip(), html)

    def test_the_list_filters_by_class_and_search(self):
        a = uniq("Poloxamer ")
        b = uniq("Ascorbic ")
        make_ingredient(self.m, name=a, ingredient_class="polymer")
        make_ingredient(self.m, name=b, ingredient_class="small-molecule")
        html = self.get_ok(self.m, "/fl/ingredients?class=polymer")
        self.assertIn(a.strip(), html)
        self.assertNotIn(b.strip(), html)
        html = self.get_ok(self.m, f"/fl/ingredients?q={b.strip()}")
        self.assertIn(b.strip(), html)
        self.assertNotIn(a.strip(), html)


class TheIngredientForm(AppTestCase):
    def test_a_ingredient_needs_a_name_and_is_refused_without_one(self):
        before = count("fl_ingredient")
        r = self.post(self.m, "/fl/ingredients/create", data={"name": "   "})
        self.assertFlash(r, "Name", "error")
        self.assertEqual(count("fl_ingredient"), before, "nothing was saved")

    def test_a_bad_number_is_refused_and_nothing_lands(self):
        before = count("fl_ingredient")
        r = self.post(self.m, "/fl/ingredients/create",
                      data={"name": uniq("Bad "), "mw": "not-a-number"})
        self.assertTrue(any("number" in text.lower() for text in errors(r)), flash_text(r))
        self.assertEqual(count("fl_ingredient"), before, "nothing was saved")

    def test_purity_over_100_is_refused(self):
        before = count("fl_ingredient")
        r = self.post(self.m, "/fl/ingredients/create",
                      data={"name": uniq("Strong "), "purity": "150"})
        self.assertFlash(r, "Purity", "error")
        self.assertEqual(count("fl_ingredient"), before)

    def test_the_compliance_fields_are_taken_and_shown(self):
        name = uniq("Retinol ")
        ing = make_ingredient(self.m, name=name, cas="68-26-8", chemical_name="Retinol",
                              ingredient_class="small-molecule", mw="286.45", purity="95",
                              ghs_pictograms="GHS07,GHS09", allergens="Soy",
                              regulatory_jurisdiction="REACH", regulatory_status="restricted")
        row = rows("select cas, mw, purity, data from fl_ingredient where id=?", ing)[0]
        self.assertEqual(row[0], "68-26-8")
        self.assertAlmostEqual(row[1], 286.45)
        self.assertAlmostEqual(row[2], 95.0)
        data = json.loads(row[3])
        self.assertEqual(data["safety"]["pictograms"], ["GHS07", "GHS09"])
        self.assertEqual(data["allergens"], ["Soy"])
        self.assertEqual(data["regulatory"][0]["jurisdiction"], "REACH")
        self.assertEqual(data["regulatory"][0]["status"], "restricted")
        # Compliance is visible on the detail page before use.
        html = self.get_ok(self.m, f"/fl/ingredients/{ing}")
        self.assertIn("68-26-8", html)
        self.assertIn("REACH", html)
        self.assertIn("restricted", html)

    def test_class_details_are_kept_with_the_class(self):
        ing = make_ingredient(self.m, ingredient_class="polymer",
                              d_mn="1200", d_mw="3400", d_backbone="Polyacrylate")
        data = json.loads(one("select data from fl_ingredient where id=?", ing))
        self.assertEqual(data["polymerDetails"]["mn"], 1200)
        self.assertEqual(data["polymerDetails"]["mw"], 3400)
        self.assertEqual(data["polymerDetails"]["backbone"], "Polyacrylate")
        # The same fields come back filled for editing.
        html = self.get_ok(self.m, f"/fl/ingredients/{ing}/edit")
        self.assertIn("3400", html)

    def test_an_edit_changes_what_is_there_and_is_audited(self):
        ing = make_ingredient(self.m, cas="56-81-5")
        r = self.post(self.m, f"/fl/ingredients/{ing}/update", data={"cas": "56-82-8"})
        self.assertEqual(errors(r), [], flash_text(r))
        self.assertEqual(one("select cas from fl_ingredient where id=?", ing), "56-82-8")
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_ingredient' "
                             "and record_id=? and action='update'", ing), 1)


class WhoMayWrite(AppTestCase):
    def test_a_member_changes_their_own_not_someone_elses(self):
        ing = make_ingredient(self.m, cas="50-99-7")
        # Anyone signed in reads the library…
        self.get_ok(self.o, "/fl/ingredients")
        # …makes records of their own…
        self.assertTrue(make_ingredient(self.o, cas="50-00-0"))
        # …but cannot change a record that belongs to someone else.
        r = self.o.post(f"/fl/ingredients/{ing}/update", data={"cas": "50-01-1"})
        self.assertEqual(r.status_code, 403, r.status_code)
        self.assertEqual(one("select cas from fl_ingredient where id=?", ing), "50-99-7")

    def test_a_write_needs_a_signed_in_session(self):
        c = app.test_client()
        r = c.post("/fl/ingredients/create", data={"name": "Ghost"})
        self.assertEqual(r.status_code, 302)
        self.assertIn("/login", r.headers["Location"])
        self.assertEqual(count("fl_ingredient", "name='Ghost'"), 0)


class TheDocuments(AppTestCase):
    """SDS and CoA: uploaded, downloaded, replaced and deleted, the file in
    the data directory and the metadata on the record."""

    def doc(self, ing: int, kind: str = "sds", filename: str | None = None):
        filename = filename or (f"sds-{uniq('doc')}.pdf")
        return ({"kind": kind, "note": ""},
                {"file": (io.BytesIO(b"%PDF-1.4 " + b"x" * 40), filename, "application/pdf")}, filename)

    def test_upload_download_replace_delete(self):
        ing = make_ingredient(self.m)
        form, files, filename = self.doc(ing)
        r = self.m.post(f"/fl/ingredients/{ing}/docs", data={**form, **files},
                        content_type="multipart/form-data", follow_redirects=True)
        self.assertNoErrors(r)
        doc_id = one("select id from fl_ingredient_doc where ingredient_id_fk=?", ing)
        self.assertTrue(doc_id)
        row = rows("select kind, original_name, stored_path, size_bytes from fl_ingredient_doc where id=?", doc_id)[0]
        self.assertEqual(row[0], "sds")
        self.assertEqual(row[1], filename)
        stored = Path(row[2])
        self.assertTrue(stored.is_file(), row[2])
        self.assertTrue(DATA_DIR in stored.parents or stored.is_relative_to(DATA_DIR), row[2])
        self.assertEqual(row[3], len(b"%PDF-1.4 " + b"x" * 40))
        self.assertEqual(stored.read_bytes(), b"%PDF-1.4 " + b"x" * 40)

        # The download serves the bytes back under the original name.
        r = self.m.get(f"/fl/ingredients/{ing}/docs/{doc_id}/download")
        self.assertEqual(r.status_code, 200, r.status_code)
        self.assertEqual(r.data, b"%PDF-1.4 " + b"x" * 40)
        r.close()   # let go of the file so Windows may replace it

        # A replacement keeps one row and one file of the new kind's own.
        r = self.m.post(f"/fl/ingredients/{ing}/docs", data={**form, "file": (io.BytesIO(b"NEW"), "sds-new.pdf", "application/pdf")},
                        content_type="multipart/form-data", follow_redirects=True)
        self.assertNoErrors(r)
        self.assertEqual(count("fl_ingredient_doc", "ingredient_id_fk=?", ing), 1)
        self.assertEqual(one("select original_name from fl_ingredient_doc where ingredient_id_fk=?", ing), "sds-new.pdf")

        # Deleting takes the metadata row and the file away.
        doc_id = one("select id from fl_ingredient_doc where ingredient_id_fk=?", ing)
        r = self.m.post(f"/fl/ingredients/{ing}/docs/{doc_id}/delete", follow_redirects=True)
        self.assertNoErrors(r)
        self.assertEqual(count("fl_ingredient_doc", "ingredient_id_fk=?", ing), 0)

    def test_a_coa_is_its_own_kind(self):
        ing = make_ingredient(self.m)
        form, files, _ = self.doc(ing, kind="coa")
        r = self.m.post(f"/fl/ingredients/{ing}/docs", data={**form, **files},
                        content_type="multipart/form-data", follow_redirects=True)
        self.assertNoErrors(r)
        self.assertEqual(one("select kind from fl_ingredient_doc where ingredient_id_fk=?", ing), "coa")

    def test_no_file_chosen_saves_nothing(self):
        ing = make_ingredient(self.m)
        before = count("fl_ingredient_doc")
        r = self.m.post(f"/fl/ingredients/{ing}/docs", data={"kind": "sds", "note": ""},
                        follow_redirects=True)
        self.assertFlash(r, "file", "error")
        self.assertEqual(count("fl_ingredient_doc"), before)

    def test_an_unknown_kind_is_refused(self):
        ing = make_ingredient(self.m)
        before = count("fl_ingredient_doc")
        r = self.m.post(f"/fl/ingredients/{ing}/docs",
                        data={"kind": "virus", "file": (io.BytesIO(b"x"), "x.pdf", "application/pdf")},
                        content_type="multipart/form-data", follow_redirects=True)
        self.assertFlash(r, "kind", "error")
        self.assertEqual(count("fl_ingredient_doc"), before)

    def test_only_a_writer_touches_documents(self):
        ing = make_ingredient(self.m)
        form, files, _ = self.doc(ing)
        self.m.post(f"/fl/ingredients/{ing}/docs", data={**form, **files},
                    content_type="multipart/form-data", follow_redirects=True)
        doc_id = one("select id from fl_ingredient_doc where ingredient_id_fk=?", ing)
        r = self.o.post(f"/fl/ingredients/{ing}/docs/{doc_id}/delete")
        self.assertEqual(r.status_code, 403, r.status_code)
        self.assertEqual(count("fl_ingredient_doc", "id=?", doc_id), 1)

    def test_documents_are_audited(self):
        ing = make_ingredient(self.m)
        form, files, filename = self.doc(ing)
        self.m.post(f"/fl/ingredients/{ing}/docs", data={**form, **files},
                    content_type="multipart/form-data", follow_redirects=True)
        doc_id = one("select id from fl_ingredient_doc where ingredient_id_fk=?", ing)
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_ingredient_doc' "
                             "and record_id=? and action='create'", doc_id), 1)
        self.m.post(f"/fl/ingredients/{ing}/docs/{doc_id}/delete", follow_redirects=True)
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_ingredient_doc' "
                             "and record_id=? and action='delete'", doc_id), 1)

    def test_a_download_of_a_doc_that_is_not_this_ingredients_is_404(self):
        a = make_ingredient(self.m)
        b = make_ingredient(self.m)
        form, files, _ = self.doc(a)
        self.m.post(f"/fl/ingredients/{a}/docs", data={**form, **files},
                    content_type="multipart/form-data", follow_redirects=True)
        doc_id = one("select id from fl_ingredient_doc where ingredient_id_fk=?", a)
        r = self.m.get(f"/fl/ingredients/{b}/docs/{doc_id}/download")
        self.assertEqual(r.status_code, 404, r.status_code)


class RegulatoryStatusBeforeUse(AppTestCase):
    def test_restricted_and_banned_show_on_the_ingredient_page(self):
        ing = make_ingredient(self.m, regulatory_jurisdiction="TSCA", regulatory_status="banned")
        html = self.get_ok(self.m, f"/fl/ingredients/{ing}")
        self.assertIn("TSCA", html)
        self.assertIn("banned", html)
        # And on the list, before anyone reaches for the material.
        self.assertIn("banned", self.get_ok(self.m, "/fl/ingredients"))


class TheDisabledAppRoutes(unittest.TestCase):
    """With the switch off, none of the new routes answer — but the tables
    and their rows stay. Reuses the probe's disabled report."""

    @classmethod
    def setUpClass(cls):
        import subprocess
        import sys
        import tempfile
        cls.ROOT = Path(__file__).resolve().parents[3]
        cls.folder = tempfile.mkdtemp(prefix="fl02-disabled-")
        env = {k: v for k, v in os.environ.items()
               if k not in ("BIOMANAGER_TEST_DATABASE_URL", "BIOMANAGER_SEED_DEFAULTS")}
        env.update(ROOT=str(cls.ROOT), BIOMANAGER_MODULES="",
                   BIOMANAGER_DATA_DIR=cls.folder,
                   DATABASE_URL=f"sqlite:///{cls.folder}/disabled.db",
                   SECRET_KEY="disabled-test-key", BIOMANAGER_SEED_DEFAULTS="1")
        done = subprocess.run(
            [sys.executable, "-c", (cls.ROOT / "modules" / "fl" / "tests" / "_disabled_probe.py").read_text(encoding="utf-8")],
            env=env, capture_output=True, text=True, timeout=180, cwd=str(cls.ROOT))
        if done.returncode != 0:
            raise AssertionError(done.stderr[-3000:])
        cls.report = json.loads(done.stdout.strip().splitlines()[-1])

    @classmethod
    def tearDownClass(cls):
        import shutil
        shutil.rmtree(cls.folder, True)

    def test_no_ingredient_route_is_registered(self):
        self.assertFalse(any(rule["endpoint"].startswith("fl.ingredients")
                             for rule in self.report["routes"]))

    def test_an_ingredient_page_answers_404(self):
        for path in ("/fl/ingredients", "/fl/ingredients/1", "/fl/ingredients/1/docs"):
            c_status = self.report["paths"].get(path)
            self.assertEqual(c_status, 404, path)

    def test_the_tables_and_data_stay(self):
        self.assertEqual(self.report["ingredient_rows"], 1)
        self.assertEqual(self.report["doc_rows"], 0)
