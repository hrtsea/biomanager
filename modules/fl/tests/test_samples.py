"""Samples and their lineage (issue 06), through the real app over HTTP.

A sample is drawn from a batch or derived from another sample, and its
lineage — the batch, that batch's formula version and the sample chain —
can be walked back up. A sample naming a batch or parent that does not
exist, or a lineage that would loop, is refused before it is written.
"""
from __future__ import annotations

import json
import unittest

from tests.base import *  # noqa: F401,F403
from tests.base import AppTestCase, SessionLocal, one, uniq

from modules.fl.models import FlBatch, FlSample
from .test_formulations import make_formulation
from .test_batches_lots import make_batch, make_ingredient

def make_sample(client, **fields) -> int:
    data = {"sample_number": uniq("S "), **fields}
    r = client.post("/fl/samples/create", data=data)
    assert r.status_code == 302, r.get_data(as_text=True)[:500]
    return one("select max(id) from fl_sample")

class SamplesFromBatches(AppTestCase):
    def test_a_sample_is_drawn_from_a_batch_and_shows_its_lineage(self):
        fid = make_formulation(self.m, name=uniq("BP "), composition=[])
        vid = one("select id from fl_formula_version where formulation_id_fk=? order by version_number limit 1", fid)
        bid = make_batch(self.m, fid, version_id=str(vid))
        sid = make_sample(self.m, batch_id=str(bid), quantity="10", unit="g")
        self.assertEqual(one("select batch_id_fk from fl_sample where id=?", sid), bid)
        html = self.get_ok(self.m, f"/fl/samples/{sid}")
        self.assertIn("Lineage", html)
        self.assertIn("v1", html)

    def test_a_variant_derives_from_its_parent_and_inherits_the_batch(self):
        fid = make_formulation(self.m, name=uniq("BP "), composition=[])
        vid = one("select id from fl_formula_version where formulation_id_fk=? order by version_number limit 1", fid)
        bid = make_batch(self.m, fid, version_id=str(vid))
        parent = make_sample(self.m, batch_id=str(bid))
        child = make_sample(self.m, parent_sample_id=str(parent))
        self.assertEqual(one("select parent_sample_id_fk from fl_sample where id=?", child), parent)
        # The child inherits the batch its parent came from.
        self.assertEqual(one("select batch_id_fk from fl_sample where id=?", child), bid)
        html = self.get_ok(self.m, f"/fl/samples/{child}")
        self.assertIn("Lineage", html)

    def test_a_sample_without_a_source_is_refused(self):
        name = uniq("S ")
        r = self.m.post("/fl/samples/create", data={"sample_number": name},
                        follow_redirects=True)
        self.assertFlash(r, "drawn from a batch or derived", "error")
        self.assertEqual(one("select count(*) from fl_sample where sample_number=?", name), 0)

    def test_a_sample_naming_a_missing_batch_is_refused(self):
        name = uniq("S ")
        r = self.m.post("/fl/samples/create",
                        data={"sample_number": name, "batch_id": "99999"},
                        follow_redirects=True)
        self.assertFlash(r, "not one of the lab's", "error")
        self.assertEqual(one("select count(*) from fl_sample where sample_number=?", name), 0)

    def test_a_sample_naming_a_missing_parent_is_refused(self):
        name = uniq("S ")
        r = self.m.post("/fl/samples/create",
                        data={"sample_number": name, "parent_sample_id": "99999"},
                        follow_redirects=True)
        self.assertFlash(r, "parent sample is not one of the lab's", "error")
        self.assertEqual(one("select count(*) from fl_sample where sample_number=?", name), 0)

    def test_a_lineage_that_loops_is_refused_and_nothing_is_written(self):
        fid = make_formulation(self.m, name=uniq("BP "), composition=[])
        vid = one("select id from fl_formula_version where formulation_id_fk=? order by version_number limit 1", fid)
        bid = make_batch(self.m, fid, version_id=str(vid))
        a = make_sample(self.m, batch_id=str(bid))
        b = make_sample(self.m, parent_sample_id=str(a))
        # b's parent becomes a, which is below b: a loop.
        r = self.m.post(f"/fl/samples/{b}/update",
                        data={"sample_number": "loop", "parent_sample_id": str(b)},
                        follow_redirects=True)
        self.assertFlash(r, "loop in the sample lineage", "error")
        self.assertEqual(one("select parent_sample_id_fk from fl_sample where id=?", b), a)

    def test_a_sample_needs_its_number(self):
        fid = make_formulation(self.m, name=uniq("BP "), composition=[])
        vid = one("select id from fl_formula_version where formulation_id_fk=? order by version_number limit 1", fid)
        bid = make_batch(self.m, fid, version_id=str(vid))
        r = self.m.post("/fl/samples/create", data={"batch_id": str(bid), "sample_number": ""},
                        follow_redirects=True)
        self.assertFlash(r, "sample number", "error")
        self.assertEqual(one("select count(*) from fl_sample where batch_id_fk=?", bid), 0)

    def test_writes_are_audited(self):
        fid = make_formulation(self.m, name=uniq("BP "), composition=[])
        vid = one("select id from fl_formula_version where formulation_id_fk=? order by version_number limit 1", fid)
        bid = make_batch(self.m, fid, version_id=str(vid))
        sid = make_sample(self.m, batch_id=str(bid))
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_sample' and record_id=?", sid), 1)

class DisabledState(unittest.TestCase):
    def test_disabled_app_answers_404_for_samples(self):
        import subprocess
        import sys
        import tempfile
        from pathlib import Path
        root = Path(__file__).resolve().parents[3]
        folder = tempfile.mkdtemp(prefix="fl-disabled-06-")
        env = {k: v for k, v in __import__("os").environ.items()
               if k not in ("BIOMANAGER_TEST_DATABASE_URL", "BIOMANAGER_SEED_DEFAULTS")}
        env.update(ROOT=str(root), BIOMANAGER_MODULES="", BIOMANAGER_DATA_DIR=folder,
                   DATABASE_URL=f"sqlite:///{folder}/db.sqlite", SECRET_KEY="d", BIOMANAGER_SEED_DEFAULTS="1")
        probe = ("import json, sys; sys.path.insert(0, __import__('os').environ['ROOT']);"
                 "from app.app import app;"
                 "c = app.test_client();"
                 "print(json.dumps({'samples': c.get('/fl/samples').status_code}))\n")
        done = subprocess.run([sys.executable, "-c", probe], env=env, capture_output=True,
                              text=True, timeout=180, cwd=str(root))
        self.assertEqual(done.returncode, 0, done.stderr[-2000:])
        report = json.loads(done.stdout.strip().splitlines()[-1])
        self.assertEqual(report["samples"], 404)
        import shutil
        shutil.rmtree(folder, True)

if __name__ == "__main__":
    unittest.main()
