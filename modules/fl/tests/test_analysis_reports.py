"""Local DOE, analysis panel and reports (issue 13), through the real app.

The panel's numbers come from the same cost and verdict rules as the record
pages; reports are files under the lab's data directory and are refreshed
only when someone asks for the page or saves a report.
"""
from __future__ import annotations

import csv
import io
import os
import re
from pathlib import Path

from tests.base import *  # noqa: F401,F403
from tests.base import AppTestCase, SessionLocal, app, one, uniq

from modules.fl import fl_analysis, fl_service
from modules.fl.tests.test_batches_lots import make_batch
from modules.fl.tests.test_formulations import make_formulation, make_ingredient
from modules.fl.tests.test_methods_equipment import make_method
from modules.fl.tests.test_results import make_result, make_batch_for
from modules.fl.tests.test_samples import make_sample

ROOT = Path(__file__).resolve().parents[3]


class LocalAnalysis(AppTestCase):
    def test_cost_reading_and_doe_numbers_match_the_record_details(self):
        ing = make_ingredient(self.m, cost_value="10", cost_unit="kg")
        fid = make_formulation(self.m, composition=[(f"ingredient:{ing}", 100, "g")])
        mid = make_method(self.m, spec="5.0 - 7.5")
        bid = make_batch_for_form(self.m, fid)
        sid = make_sample(self.m, batch_id=str(bid))
        make_result(self.m, sample_id=str(sid), method_id=str(mid),
                    param_name=["pH", "pH"], param_value=["6.2", "8.1"])

        with SessionLocal() as s:
            data = fl_analysis.report_data(s)
            self.assertEqual(fl_service.cost_of(s, fid), 1.0)
        costs = [c for c in data["costs"] if c["id"] == fid]
        self.assertEqual(len(costs), 1)
        self.assertEqual(costs[0]["total"], 1.0)
        self.assertEqual(costs[0]["rows"][0]["cost"], 1.0)
        method_name = one("select name from fl_test_method where id=?", mid)
        summary = [r for r in data["readings"] if r["method"] == method_name and r["parameter"] == "pH"]
        self.assertEqual(len(summary), 1)
        self.assertEqual((summary[0]["count"], summary[0]["pass"], summary[0]["fail"]), (2, 1, 1))
        self.assertEqual((summary[0]["min"], summary[0]["max"], summary[0]["mean"]), (6.2, 8.1, 7.15))
        scenario = [s for s in data["scenarios"] if s["formulation"] == costs[0]["name"]]
        self.assertEqual(len(scenario), 1)
        self.assertEqual(scenario[0]["baseline"], 1.0)
        self.assertAlmostEqual(scenario[0]["low_cost"], 0.9)
        self.assertAlmostEqual(scenario[0]["high_cost"], 1.1)

        html = self.get_ok(self.m, "/fl/analysis")
        self.assertIn(costs[0]["name"], html)
        self.assertIn("1.00", html)
        self.assertIn("6.2", html)
        self.assertIn("0.9", html)

    def test_report_is_written_under_data_dir_and_can_be_downloaded(self):
        ing = make_ingredient(self.m, cost_value="20", cost_unit="kg")
        make_formulation(self.m, composition=[(f"ingredient:{ing}", 250, "g")])
        r = self.post(self.m, "/fl/analysis/reports")
        self.assertFlash(r, "Report saved")
        files = fl_analysis.report_files()
        self.assertTrue(files)
        name = files[0]["name"]
        path = fl_analysis.report_folder() / name
        self.assertEqual(path.parent, Path(os.environ["BIOMANAGER_DATA_DIR"]) / "fl-reports")
        self.assertTrue(path.is_file())
        self.assertEqual((fl_analysis.report_folder() / (Path(name).stem + ".json")).is_file(), True)
        rows = [row for row in csv.reader(io.StringIO(path.read_text(encoding="utf-8").lstrip("\ufeff"))) if row]
        self.assertEqual(rows[0], ["Section", "Item", "Detail", "Value", "Unit"])
        self.assertTrue(any(row[0] == "Cost" and "5.000000" in row[3] for row in rows))

        download = self.m.get("/fl/analysis/reports/" + name)
        self.assertEqual(download.status_code, 200)
        self.assertEqual(download.data, path.read_bytes())
        self.assertEqual(self.m.get("/fl/analysis/reports/..%2Fsecret.csv").status_code, 404)
        self.assertEqual(self.m.get("/fl/analysis/reports/not-a-report.csv").status_code, 404)

    def test_refresh_is_manual_and_page_has_no_inline_code_or_external_cdn(self):
        r = self.get_ok(self.m, "/fl/analysis")
        self.assertIn("Content-Security-Policy", self.m.get("/fl/analysis").headers)
        source = (ROOT / "modules" / "fl" / "templates" / "fl_analysis.html").read_text(encoding="utf-8")
        self.assertNotIn("<script", source.lower())
        self.assertIsNone(re.search(r"\son[a-z]+\s*=", source, re.I))
        code = source + (ROOT / "modules" / "fl" / "fl_analysis.py").read_text(encoding="utf-8")
        for banned in ("supabase", "realtime", "cdn.", "paywall", "mcp"):
            self.assertNotIn(banned, code.lower())
        self.assertIn("Refresh", r)
        name = uniq("Manual ")
        self.assertNotIn(name.strip(), self.get_ok(self.m, "/fl/analysis"))
        make_ingredient(self.m, name=name, cost_value="5", cost_unit="kg")
        self.assertIn(name.strip(), self.get_ok(self.m, "/fl/analysis"))

    def test_sign_in_is_required(self):
        for method, path in (("GET", "/fl/analysis"), ("POST", "/fl/analysis/reports"),
                             ("GET", "/fl/analysis/reports/fl-analysis-20260101-000000-000000.csv")):
            r = app.test_client().open(path, method=method)
            self.assertEqual(r.status_code, 302)
            self.assertIn("/login", r.headers["Location"])


def make_batch_for_form(client, formulation_id: int) -> int:
    vid = one("select id from fl_formula_version where formulation_id_fk=? order by version_number limit 1",
              formulation_id)
    return make_batch(client, formulation_id, version_id=str(vid))
