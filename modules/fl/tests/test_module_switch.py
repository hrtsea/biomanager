"""The module switch at its boundary: what an enabled and a disabled
formlab look like from the outside.

Through the real app over HTTP, in both states the switch can leave it in:

  enabled   the routes answer, the rail has the FormLab section, the tables
            are there;
  disabled  every formlab route is gone (404, as upstream 3.6.4 answers),
            the rail has no such section, no translation or template of the
            module's is loaded — and the tables and their data stay, so
            enabling it again finds them.
"""
from __future__ import annotations

import importlib
import os
import unittest

from modules import registry as module_registry
from tests.base import *  # noqa: F401,F403
from tests.base import AppTestCase, SessionLocal, app, client_for, make_user, one, uniq

# The app and every registry that read the switch at import time were built
# while it was on (tests/base.py imports app.app with BIOMANAGER_MODULES
# unset). The disabled state is checked in a subprocess (TheDisabledApp):
# importing the app again in this process would change nothing.


class TheEnabledApp(AppTestCase):
    def test_the_first_page_answers_and_counts(self):
        r = self.m.get("/fl/")
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True)[:300])
        html = r.get_data(as_text=True)
        self.assertIn("FormLab", html)

    def test_the_rail_has_the_formlab_section(self):
        html = self.get_ok(self.m, "/home")
        rail = html.split("</aside>")[0]
        self.assertIn("FormLab", rail)

    def test_a_page_you_must_sign_in_for(self):
        c = app.test_client()
        r = c.get("/fl/")
        self.assertEqual(r.status_code, 302)
        self.assertIn("/login", r.headers["Location"])

    def test_the_tables_are_there_and_a_write_is_audited(self):
        from modules.fl.models import FlIngredient
        from sqlalchemy import select
        with SessionLocal() as s:
            s.add(FlIngredient(name=uniq("Glycerol "), owner=self.member))
            s.commit()
            found = s.scalar(select(FlIngredient.id).where(FlIngredient.owner == self.member))
            self.assertTrue(found)
        self.assertEqual(
            one("select count(*) from audit_log where table_name='fl_ingredient' and record_id=?", found), 1)


class TheDisabledApp(unittest.TestCase):
    """The switch off, in a process of its own: a whole app that never
    registered the module."""

    @classmethod
    def setUpClass(cls):
        import subprocess
        import sys
        import tempfile
        from pathlib import Path
        cls.ROOT = Path(__file__).resolve().parents[3]
        cls.folder = tempfile.mkdtemp(prefix="fl-disabled-")
        cls.env = {k: v for k, v in os.environ.items()
                   if k not in ("BIOMANAGER_TEST_DATABASE_URL", "BIOMANAGER_SEED_DEFAULTS")}
        cls.env.update(ROOT=str(cls.ROOT), BIOMANAGER_MODULES="",
                       BIOMANAGER_DATA_DIR=cls.folder,
                       DATABASE_URL=f"sqlite:///{cls.folder}/disabled.db",
                       SECRET_KEY="disabled-test-key", BIOMANAGER_SEED_DEFAULTS="1")
        cls.done = subprocess.run(
            [sys.executable, "-c", (cls.ROOT / "modules" / "fl" / "tests" / "_disabled_probe.py").read_text(encoding="utf-8")],
            env=cls.env, capture_output=True, text=True, timeout=180, cwd=str(cls.ROOT))
        if cls.done.returncode != 0:
            raise AssertionError(cls.done.stderr[-3000:])
        cls.report = __import__("json").loads(cls.done.stdout.strip().splitlines()[-1])

    @classmethod
    def tearDownClass(cls):
        import shutil
        shutil.rmtree(cls.folder, True)

    def test_no_formlab_route_is_registered(self):
        self.assertFalse(any(rule["endpoint"].startswith("fl.") for rule in self.report["routes"]))

    def test_formlab_pages_answer_404_like_upstream(self):
        self.assertEqual(self.report["index_status"], 404)

    def test_the_rail_has_no_formlab_section(self):
        self.assertNotIn("FormLab", self.report["rail"])

    def test_no_module_translation_is_loaded(self):
        self.assertNotIn("还没有配方。", self.report["zh_catalog"])

    def test_the_tables_and_data_stay(self):
        self.assertEqual(self.report["ingredient_rows"], 1)
        self.assertEqual(self.report["ingredient_by_owner"], 1)

    def test_audit_and_sync_do_not_track_the_module(self):
        self.assertNotIn("fl_ingredient", self.report["tracked"])
        self.assertNotIn("fl_ingredient", self.report["synced"])

    def test_no_formlab_notebook_links_are_registered(self):
        self.assertFalse([k for k in self.report["mention_types"] if k.startswith("fl_")])
        self.assertEqual(self.report["fl_search"], 400)
