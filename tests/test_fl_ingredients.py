"""The formlab Ingredient UI port lives in a switchable module (modules/fl).

The seam is the app's own HTTP surface and its module switch: a signed-in
person sees the page, an anonymous visitor is sent to sign in, and turning
the module off removes its route and navigation without deleting anything.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

from tests.base import AppTestCase

ROOT = Path(__file__).resolve().parent.parent


class TheIngredientUiModule(AppTestCase):
    def test_a_signed_in_lab_member_sees_the_ingredient_library(self):
        r = self.m.get("/fl/ingredients")
        self.assertEqual(r.status_code, 200)
        body = r.get_data(as_text=True)
        self.assertIn("Ingredients", body)
        self.assertIn("Glycerin", body)
        self.assertIn('script-src \'self\' \'nonce-', r.headers["Content-Security-Policy"])
        self.assertNotIn("onclick=", body)

    def test_an_anonymous_visitor_is_sent_to_sign_in(self):
        r = app.test_client().get("/fl/ingredients")
        self.assertEqual(r.status_code, 302)
        self.assertIn("/login", r.headers["Location"])

    def test_the_switch_turns_the_module_on_and_off(self):
        def state(modules):
            env = dict(os.environ)
            if modules is None:
                env.pop("BIOMANAGER_MODULES", None)
            else:
                env["BIOMANAGER_MODULES"] = modules
            code = ("import json; from app.app import app, NAV_SECTIONS; "
                    "print(json.dumps({'routes': [r.rule for r in app.url_map.iter_rules()], "
                    "'nav': [l['key'] for s in NAV_SECTIONS for l in s['links']]}))")
            r = subprocess.run([sys.executable, "-c", code], cwd=ROOT, env=env,
                               capture_output=True, text=True, timeout=60)
            self.assertEqual(r.returncode, 0, r.stderr)
            return json.loads(r.stdout)

        on = state(None)
        self.assertIn("/fl/ingredients", on["routes"])
        self.assertIn("fl", on["nav"])
        off = state("")
        self.assertNotIn("/fl/ingredients", off["routes"])
        self.assertNotIn("fl", off["nav"])

    @unittest.skipUnless(shutil.which("node"), "needs Node")
    def test_the_ported_ingredient_ui_renders_known_views(self):
        r = subprocess.run(["node", str(ROOT / "tests" / "js" / "fl-ingredients.check.mjs")],
                           capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr or r.stdout)


from app.app import app  # noqa: E402  (after tests.base points the app at a temp database)
