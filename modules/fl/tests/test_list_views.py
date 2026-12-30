"""Column configuration, named views and CSV/print export (issue 11), through
the real app over HTTP.

Each member keeps their own column choices and named views; the screen, the
CSV and the printable page all read from the same validated filter and column
state, so what you export is what you see.
"""
from __future__ import annotations

import csv
import io
import re
from pathlib import Path

from tests.base import *  # noqa: F401,F403
from tests.base import AppTestCase, app, client_for, make_user, uniq

from .test_ingredients import make_ingredient

ROOT = Path(__file__).resolve().parents[3]

def headers(html: str) -> list[str]:
    table = re.search(r"<thead>(.*?)</thead>", html, re.S)
    assert table, "the page has no table header"
    return [re.sub(r"<[^>]+>", "", cell).strip()
            for cell in re.findall(r"<th[^>]*>(.*?)</th>", table.group(1), re.S)]

def cells(html: str) -> list[list[str]]:
    body = re.search(r"<tbody>(.*?)</tbody>", html, re.S)
    assert body, "the page has no table body"
    return [[re.sub(r"<[^>]+>", "", cell).strip()
             for cell in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
            for row in re.findall(r"<tr[^>]*>(.*?)</tr>", body.group(1), re.S)]

def view(client, **data):
    return client.post("/fl/views/ingredients", data=data, follow_redirects=True)

class ColumnsAndViews(AppTestCase):
    def setUp(self):
        super().setUp()
        make_ingredient(self.m, name=uniq("ViewRow "))

    def test_hiding_and_reordering_columns_persists(self):
        self.post(self.m, "/fl/views/ingredients", {"action": "columns", "col": ["cas", "name"],
                                                    "pos_cas": "1", "pos_name": "2"})
        self.assertEqual(headers(self.get_ok(self.m, "/fl/ingredients")), ["CAS", "Name"])
        # Still there on a fresh request, and not just this browser session.
        self.assertEqual(headers(client_for(self.member).get("/fl/ingredients").get_data(as_text=True)),
                         ["CAS", "Name"])

    def test_a_named_view_restores_its_columns_and_order(self):
        view(self.m, action="save", name="Audit", cols="name,cas,docs")
        view(self.m, action="columns", col=["ingredient_class"], pos_ingredient_class="1")
        self.assertEqual(headers(self.get_ok(self.m, "/fl/ingredients")), ["Class"])
        view(self.m, action="load", view="Audit")
        self.assertEqual(headers(self.get_ok(self.m, "/fl/ingredients")), ["Name", "CAS", "Documents"])
        view(self.m, action="delete", view="Audit")
        self.assertEqual(headers(self.get_ok(self.m, "/fl/ingredients")), ["Class"])

    def test_views_belong_to_one_person(self):
        view(self.m, action="save", name="Mine", cols="cas")
        self.assertEqual(headers(self.get_ok(self.o, "/fl/ingredients")),
                         headers(self.get_ok(self.a, "/fl/ingredients")))
        other = view(self.o, action="load", view="Mine")
        self.assertFlash(other, "not yours")
        self.assertEqual(headers(self.get_ok(self.o, "/fl/ingredients")),
                         headers(self.get_ok(self.a, "/fl/ingredients")))

    def test_bad_columns_and_filters_are_refused(self):
        before = headers(self.get_ok(self.m, "/fl/ingredients"))
        bad = view(self.m, action="columns", col=["name", "secret"], pos_name="1", pos_secret="2")
        self.assertFlash(bad, "not one this table offers")
        self.assertEqual(headers(self.get_ok(self.m, "/fl/ingredients")), before)
        empty = view(self.m, action="columns")
        self.assertFlash(empty, "at least one column")
        self.assertEqual(headers(self.get_ok(self.m, "/fl/ingredients")), before)
        self.assertEqual(self.m.get("/fl/ingredients?unknown=1").status_code, 400)
        self.assertEqual(self.m.get("/fl/ingredients?class=not-a-class").status_code, 400)
        self.assertEqual(self.m.get("/fl/export/ingredients.csv?unknown=1").status_code, 400)
        self.assertEqual(self.m.get("/fl/print/ingredients?class=not-a-class").status_code, 400)

class ExportsFollowTheView(AppTestCase):
    def test_csv_and_print_use_the_current_columns_and_filters(self):
        tag = uniq("Export")
        keep = tag + " Keep"
        hide = tag + " Hide"
        make_ingredient(self.m, name=keep, ingredient_class="polymer", cas="111-11-1")
        make_ingredient(self.m, name=hide, ingredient_class="small-molecule", cas="222-22-2")
        view(self.m, action="columns", col=["name", "cas"], pos_name="1", pos_cas="2")
        query = f"q={tag}&class=polymer"
        html = self.get_ok(self.m, "/fl/ingredients?" + query)
        shown = cells(html)
        self.assertEqual(headers(html), ["Name", "CAS"])
        self.assertEqual(shown, [[keep, "111-11-1"]])

        r = self.m.get("/fl/export/ingredients.csv?" + query)
        self.assertEqual(r.status_code, 200)
        text = r.get_data(as_text=True)
        self.assertTrue(text.startswith("\ufeff"), "Excel needs the UTF-8 BOM")
        self.assertEqual(list(csv.reader(io.StringIO(text.lstrip("\ufeff")))),
                         [["Name", "CAS"], shown[0]])
        self.assertIn("attachment", r.headers.get("Content-Disposition", ""))

        printed = self.get_ok(self.m, "/fl/print/ingredients?" + query)
        self.assertEqual(headers(printed), ["Name", "CAS"])
        self.assertEqual(cells(printed), [[keep, "111-11-1"]])

    def test_chinese_client_gets_chinese_headers_and_cells(self):
        name = uniq("甘油 ")
        make_ingredient(self.m, name=name, ingredient_class="polymer")
        zh = {"Accept-Language": "zh-CN,zh;q=0.9"}
        r = self.m.get("/fl/export/ingredients.csv?q=" + name.strip(), headers=zh)
        text = r.get_data(as_text=True)
        self.assertIn("\ufeff名称,", text)
        self.assertIn(name.strip(), text)
        printed = self.m.get("/fl/print/ingredients?q=" + name.strip(), headers=zh).get_data(as_text=True)
        self.assertIn("名称", printed)
        self.assertIn(name.strip(), printed)

    def test_views_and_exports_require_sign_in_and_have_no_inline_code(self):
        for method, path in (("POST", "/fl/views/ingredients"),
                             ("GET", "/fl/export/ingredients.csv"),
                             ("GET", "/fl/print/ingredients")):
            r = app.test_client().open(path, method=method)
            self.assertEqual(r.status_code, 302)
            self.assertIn("/login", r.headers["Location"])
        self.assertIn("Content-Security-Policy", self.m.get("/fl/print/ingredients").headers)
        for name in ("fl_list_controls.html", "fl_table.html", "fl_print.html"):
            source = (ROOT / "modules" / "fl" / "templates" / name).read_text(encoding="utf-8")
            self.assertNotIn("<script", source.lower(), name)
            self.assertIsNone(re.search(r"\son[a-z]+\s*=", source, re.I), name)
