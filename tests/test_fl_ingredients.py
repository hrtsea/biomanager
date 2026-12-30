"""The formlab Ingredient UI port lives in a switchable module (modules/fl).

The seam is the app's own HTTP surface and its module switch: a signed-in
person sees the page, an anonymous visitor is sent to sign in, and turning
the module off removes its route and navigation without deleting anything.
"""
from __future__ import annotations

import json
import os
import re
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

    def test_records_come_from_fl_ingredient_orm_and_its_api(self):
        from app.db import SessionLocal
        from modules.fl.models import FlIngredient
        with SessionLocal() as session:
            rows = session.query(FlIngredient).all()
        self.assertGreaterEqual(len(rows), 9)
        api = self.m.get("/api/fl/ingredients").get_json()
        self.assertTrue(api["ok"])
        self.assertEqual({i["ing_class"] for i in api["ingredients"]},
                         {row.ingredient_class for row in rows})
        one = self.m.get(f"/api/fl/ingredients/{rows[0].id}").get_json()
        self.assertTrue(one["ok"])
        self.assertEqual(one["ingredient"]["name"], rows[0].name)

    def test_api_refuses_anonymous_and_invalid_saves(self):
        anon = app.test_client()
        self.assertEqual(anon.get("/api/fl/ingredients").status_code, 401)
        bad = self.m.post("/api/fl/ingredients",
                          data=json.dumps({"name": "X", "ing_class": "not-a-class"}),
                          content_type="application/json")
        self.assertEqual(bad.status_code, 400)
        self.assertFalse(bad.get_json()["ok"])

        created = self.m.post("/api/fl/ingredients", data=json.dumps({
            "name": "Test <ing>", "ing_class": "small-molecule", "cas": "1-2-3",
            "pictograms": ["GHS07"], "allergens": ["x"], "extra": {"smiles": "C"}}),
            content_type="application/json")
        self.assertEqual(created.status_code, 201)
        record = created.get_json()["ingredient"]
        self.assertEqual(record["name"], "Test <ing>")
        self.assertEqual(record["pictograms"], ["GHS07"])
        self.assertEqual(record["extra"], {"smiles": "C"})

        updated = self.m.patch(f"/api/fl/ingredients/{record['id']}", data=json.dumps({
            "name": "Renamed", "ing_class": "polymer", "extra": {"mn": 10}}),
            content_type="application/json")
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.get_json()["ingredient"]["name"], "Renamed")
        self.assertEqual(updated.get_json()["ingredient"]["ing_class"], "polymer")

    def test_the_module_translations_do_not_conflict_with_the_app(self):
        fl = json.loads((ROOT / "modules/fl/translations/zh/js-fl.json").read_text(encoding="utf-8"))
        app_zh: dict[str, str] = {}
        for path in sorted((ROOT / "app/translations/zh").glob("*.json")):
            app_zh.update(json.loads(path.read_text(encoding="utf-8")))
        for word, zh in fl.items():
            self.assertEqual(app_zh.get(word, zh), zh, f"conflicting Chinese for {word!r}")

        self.m.post("/language", data={"language": "zh", "next": "/fl/ingredients"})
        self.assertIn("原料", self.m.get("/fl/ingredients").get_data(as_text=True))
        from app import i18n
        with app.test_request_context("/fl/ingredients"), i18n.using("zh"):
            self.assertEqual(i18n.js_catalog().get("Unassigned"), "未分配")

    def test_filter_chips_and_class_panels_cover_the_port(self):
        body = self.m.get("/fl/ingredients").get_data(as_text=True)
        self.assertIn('id="fl-ingredients-filters"', body)
        self.assertNotIn("onclick=", body)

        ui = (ROOT / "modules/fl/frontend/ingredients-ui.js").read_text(encoding="utf-8")
        canonical = {v.strip() for v in re.search(r"ING_CLASS_VALUES = \[(.*?)\];", ui, re.S)
                     .group(1).replace("'", "").split(",") if v.strip()}
        from modules.fl.models import FlIngredient
        from app.db import SessionLocal
        with SessionLocal() as session:
            classes = {row.ingredient_class for row in session.query(FlIngredient).all()}
        self.assertEqual(classes, canonical)

        fl = json.loads((ROOT / "modules/fl/translations/zh/js-fl.json").read_text(encoding="utf-8"))
        app_zh: dict[str, str] = {}
        for path in sorted((ROOT / "app/translations/zh").glob("*.json")):
            app_zh.update(json.loads(path.read_text(encoding="utf-8")))
        words = set(app_zh) | set(fl)
        literals = set(re.findall(r"\btr\('([^']+)'\)", ui))
        literals.update(re.findall(r"_\('([^']+)'\)",
                                   (ROOT / "modules/fl/templates/fl_ingredients.html").read_text(encoding="utf-8")))
        self.assertTrue(literals)
        self.assertEqual(sorted(literals - words), [], "untranslated English literals")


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
        self.assertIn("/api/fl/ingredients", on["routes"])
        self.assertIn("fl", on["nav"])
        off = state("")
        self.assertNotIn("/fl/ingredients", off["routes"])
        self.assertNotIn("/api/fl/ingredients", off["routes"])
        self.assertNotIn("fl", off["nav"])

    @unittest.skipUnless(shutil.which("node"), "needs Node")
    def test_the_ported_ingredient_ui_renders_known_views(self):
        r = subprocess.run(["node", str(ROOT / "tests" / "js" / "fl-ingredients.check.mjs")],
                           capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr or r.stdout)


from app.app import app  # noqa: E402  (after tests.base points the app at a temp database)
