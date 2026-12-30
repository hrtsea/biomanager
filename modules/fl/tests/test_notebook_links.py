"""Bidirectional links between notebook pages and formlab records (issue 10).

A notebook page @mentions a formulation, batch, sample or test result: the
@ menu finds it, the chip's popover describes it, clicking opens its detail
page, and the detail page lists the notebook pages that mention it, scoped
to the pages the reader may open.
"""
from __future__ import annotations

import json

from tests.base import *  # noqa: F401,F403
from tests.base import AppTestCase, app, client_for, make_user, one, uniq

from .test_formulations import make_formulation
from .test_batches_lots import make_batch
from .test_samples import make_sample
from .test_methods_equipment import make_method
from .test_results import make_result


def new_page(client, body: str) -> int:
    r = client.post("/notebook/api/pages/new",
                    data=json.dumps({"title": uniq("Trial ")}),
                    content_type="application/json")
    assert r.status_code == 200, r.get_data(as_text=True)[:300]
    page = r.get_json()["page_id"]
    assert client.post(f"/notebook/pages/{page}/update", data={"body": body}).status_code == 200
    return page


class NotebookLinks(AppTestCase):
    def setUp(self):
        super().setUp()
        self.name = uniq("Cream ")
        self.fid = make_formulation(self.m, name=self.name, composition=[])
        vid = one("select id from fl_formula_version where formulation_id_fk=? order by version_number limit 1",
                  self.fid)
        self.bid = make_batch(self.m, self.fid, version_id=str(vid))
        self.sid = make_sample(self.m, batch_id=str(self.bid))
        mid = make_method(self.m, spec="5..7")
        self.rid = make_result(self.m, batch_id=str(self.bid), method_id=str(mid),
                               param_name=["pH"], param_value=["6"])
        self.records = [("fl_formulation", self.fid, f"/fl/formulations/{self.fid}"),
                        ("fl_batch", self.bid, f"/fl/batches/{self.bid}"),
                        ("fl_sample", self.sid, f"/fl/samples/{self.sid}"),
                        ("fl_test_result", self.rid, f"/fl/results/{self.rid}")]

    def test_the_menu_offers_formlab_records_by_name_and_number(self):
        html = self.get_ok(self.m, "/notebook")
        types = json.loads(html.split('id="nb-mention-types">', 1)[1].split("</script>", 1)[0])
        for kind, _rid, _path in self.records:
            self.assertIn(kind, [t["key"] for t in types])
        got = self.m.get(f"/notebook/search/fl_formulation?q={self.name.strip()}").get_json()["items"]
        self.assertEqual([i["id"] for i in got], [self.fid])
        got = self.m.get(f"/notebook/search/fl_formulation?q={self.fid}").get_json()["items"]
        self.assertEqual(got[0]["id"], self.fid)
        got = self.m.get("/notebook/search/all", query_string={"q": self.name.strip()}).get_json()["items"]
        self.assertIn({"type": "fl_formulation", "id": self.fid},
                      [{"type": i["type"], "id": i["id"]} for i in got])

    def test_the_popover_describes_it_and_the_chip_opens_its_detail(self):
        for kind, rid, path in self.records:
            got = self.m.get(f"/notebook/lookup/{kind}/{rid}").get_json()
            self.assertTrue(got["ok"], kind)
            self.assertTrue(got["name"], kind)
            self.assertTrue(got["fields"], kind)
            r = self.m.get(f"/notebook/open/{kind}/{rid}")
            self.assertEqual(r.status_code, 302, kind)
            self.assertEqual(r.headers["Location"], path, kind)

    def test_a_detail_page_lists_the_notebook_pages_that_mention_it(self):
        title = uniq("Formulation notes ")
        page = new_page(self.m, f"@{self.records[0][0]} {self.fid} in {title}")
        new_page(self.m, f"@{self.records[0][0]} {self.fid}0 is another one")
        got = self.m.get(f"/notebook/backlinks/{self.records[0][0]}/{self.fid}").get_json()
        self.assertEqual([i["page_id"] for i in got["items"]], [page])
        html = self.get_ok(self.m, f"/fl/formulations/{self.fid}")
        self.assertIn(title, html)
        self.assertIn(f"/notebook?tab={got['items'][0]['tab_id']}&amp;page={page}", html)
        for kind, rid, path in self.records[1:]:
            heading = uniq("Note for ")
            new_page(self.m, f"@{kind} {rid} {heading}")
            self.assertIn(heading, self.get_ok(self.m, path))

    def test_a_deleted_record_gives_a_clear_message_and_no_dead_link(self):
        from app.db import SessionLocal
        from modules.fl.models import FlSample
        gone = self.sid
        new_page(self.m, f"@{self.records[2][0]} {gone} was here")
        with SessionLocal() as s:
            s.delete(s.get(FlSample, gone))
            s.commit()
        self.assertEqual(self.m.get(f"/notebook/lookup/fl_sample/{gone}").status_code, 404)
        r = self.m.get(f"/notebook/open/fl_sample/{gone}", follow_redirects=True)
        self.assertFlash(r, "There is no Sample", "warning")
        self.assertEqual(self.m.get(f"/fl/samples/{gone}").status_code, 404)
        self.assertEqual(len(self.m.get(f"/notebook/backlinks/fl_sample/{gone}").get_json()["items"]), 1)

    def test_private_pages_are_not_leaked_and_signed_out_is_refused(self):
        title = uniq("Private trial ")
        new_page(self.m, f"@{self.records[0][0]} {self.fid} {title}")
        other = client_for(make_user())
        got = other.get(f"/notebook/backlinks/{self.records[0][0]}/{self.fid}").get_json()
        self.assertEqual(got["items"], [])
        self.assertNotIn(title, self.get_ok(other, f"/fl/formulations/{self.fid}"))
        signed_out = app.test_client()
        for path in (f"/notebook/lookup/fl_formulation/{self.fid}",
                     f"/notebook/backlinks/fl_formulation/{self.fid}",
                     f"/notebook/open/fl_formulation/{self.fid}",
                     "/notebook/search/fl_formulation?q=cream"):
            r = signed_out.get(path)
            self.assertEqual(r.status_code, 302, path)
            self.assertIn("/login", r.headers["Location"])
