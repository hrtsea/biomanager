"""Approval chain and electronic signatures (issue 09), through the real app
over HTTP.

Sensitive records are submitted for sign-off; only an admin may decide and
release, with a typed signature. A pending or rejected record cannot be
released, and a rejected one may be submitted again.
"""
from __future__ import annotations

from tests.base import *  # noqa: F401,F403
from tests.base import AppTestCase, app, one, rows, uniq

from .test_methods_equipment import make_method
from .test_results import make_batch_for, make_result


def make_approval(client, record_type: str, record_id: int, **fields) -> int:
    before = one("select coalesce(max(id), 0) from fl_approval")
    r = client.post("/fl/approvals/create",
                    data={"record_type": record_type, "record_id": str(record_id), **fields})
    assert r.status_code == 302, r.get_data(as_text=True)[:500]
    found = one("select max(id) from fl_approval where id>?", before)
    assert found, "approval was not created"
    return found


class SignOff(AppTestCase):
    def setUp(self):
        super().setUp()
        mid = make_method(self.m, spec="5..7")
        bid = make_batch_for(self.m)
        self.rid = make_result(self.m, batch_id=str(bid), method_id=str(mid),
                               param_name=["pH"], param_value=["6"])

    def test_a_result_is_requested_signed_and_released(self):
        aid = make_approval(self.m, "fl_test_result", self.rid, note="For release")
        self.assertEqual(one("select status from fl_approval where id=?", aid), "pending")
        r = self.a.post(f"/fl/approvals/{aid}/decide",
                        data={"decision": "approve", "signature": "QA Lead"}, follow_redirects=True)
        self.assertFlash(r, "approved", "success")
        self.assertEqual(one("select status from fl_approval where id=?", aid), "approved")
        self.assertEqual(one("select decided_by from fl_approval where id=?", aid), self.admin)
        self.assertEqual(one("select signature from fl_approval where id=?", aid), "QA Lead")
        self.assertTrue(one("select decided_at from fl_approval where id=?", aid))
        r = self.a.post(f"/fl/approvals/{aid}/release", follow_redirects=True)
        self.assertFlash(r, "released", "success")
        self.assertEqual(one("select released from fl_approval where id=?", aid), 1)
        html = self.get_ok(self.m, f"/fl/approvals/{aid}")
        self.assertIn("QA Lead", html)
        self.assertIn("Approval trail", html)
        self.assertIn("approved", self.get_ok(self.m, f"/fl/results/{self.rid}"))

    def test_a_member_cannot_decide_or_release(self):
        aid = make_approval(self.m, "fl_test_result", self.rid)
        self.assertEqual(self.m.post(f"/fl/approvals/{aid}/decide",
                                     data={"decision": "approve", "signature": "forged"}).status_code, 403)
        self.assertEqual(self.m.post(f"/fl/approvals/{aid}/release").status_code, 403)
        self.assertEqual(one("select status from fl_approval where id=?", aid), "pending")
        self.assertEqual(one("select released from fl_approval where id=?", aid), 0)
        self.assertEqual(one("select count(*) from fl_approval where id=?", aid), 1)

    def test_a_decision_needs_a_signature_and_a_legal_choice(self):
        aid = make_approval(self.m, "fl_test_result", self.rid)
        r = self.a.post(f"/fl/approvals/{aid}/decide", data={"decision": "approve"},
                        follow_redirects=True)
        self.assertFlash(r, "signature", "error")
        r = self.a.post(f"/fl/approvals/{aid}/decide",
                        data={"decision": "maybe", "signature": "QA"}, follow_redirects=True)
        self.assertFlash(r, "either approve or reject", "error")
        self.assertEqual(one("select status from fl_approval where id=?", aid), "pending")

    def test_unapproved_and_rejected_records_cannot_be_released_and_rejected_can_resubmit(self):
        aid = make_approval(self.m, "fl_test_result", self.rid)
        r = self.a.post(f"/fl/approvals/{aid}/release", follow_redirects=True)
        self.assertFlash(r, "Only an approved record", "error")
        r = self.a.post(f"/fl/approvals/{aid}/decide",
                        data={"decision": "reject", "signature": "QA Lead"}, follow_redirects=True)
        self.assertFlash(r, "rejected", "success")
        r = self.a.post(f"/fl/approvals/{aid}/release", follow_redirects=True)
        self.assertFlash(r, "Only an approved record", "error")
        self.assertEqual(one("select released from fl_approval where id=?", aid), 0)
        second = make_approval(self.m, "fl_test_result", self.rid)
        self.assertEqual(one("select status from fl_approval where id=?", second), "pending")
        self.assertEqual(rows("select status from fl_approval where record_type='fl_test_result' "
                              "and record_id=? order by id", self.rid), [("rejected",), ("pending",)])

    def test_only_one_active_approval_at_a_time(self):
        aid = make_approval(self.m, "fl_test_result", self.rid)
        r = self.m.post("/fl/approvals/create",
                        data={"record_type": "fl_test_result", "record_id": str(self.rid)},
                        follow_redirects=True)
        self.assertFlash(r, "already has an active approval", "error")
        self.assertEqual(one("select count(*) from fl_approval where record_type='fl_test_result' "
                             "and record_id=?", self.rid), 1)

    def test_an_unknown_record_or_kind_is_refused(self):
        before = one("select coalesce(max(id), 0) from fl_approval")
        r = self.m.post("/fl/approvals/create",
                        data={"record_type": "fl_test_result", "record_id": "999999"},
                        follow_redirects=True)
        self.assertFlash(r, "not one of the lab", "error")
        r = self.m.post("/fl/approvals/create",
                        data={"record_type": "fl_sample", "record_id": "1"},
                        follow_redirects=True)
        self.assertFlash(r, "Only a formulation, batch or test result", "error")
        self.assertEqual(one("select count(*) from fl_approval where id>?", before), 0)

    def test_approval_events_enter_the_unified_audit_log(self):
        aid = make_approval(self.m, "fl_test_result", self.rid)
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_approval' and record_id=?", aid), 1)
        self.a.post(f"/fl/approvals/{aid}/decide",
                    data={"decision": "approve", "signature": "QA Lead"})
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_approval' and record_id=?", aid), 2)
        self.a.post(f"/fl/approvals/{aid}/release")
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_approval' and record_id=?", aid), 3)

    def test_the_module_index_links_to_approvals(self):
        self.assertIn("/fl/approvals", self.get_ok(self.m, "/fl/"))
