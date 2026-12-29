"""Batches, lots and the stock ledger (issue 05), through the real app over
HTTP.

A batch is tied to the exact version snapshot it was made from, and that
snapshot does not change however the formulation is edited afterwards. A
lot's remaining quantity is the ledger's sum, so the stock and the
movements always agree — and a movement that would take a lot below zero
is refused before it is written.
"""
from __future__ import annotations

import json
import unittest

from tests.base import *  # noqa: F401,F403
from tests.base import AppTestCase, SessionLocal, one, rows, uniq

from modules.fl.models import FlBatch, FlFormulaVersion, FlFormulation, FlLot, FlStockMovement
from .test_formulations import make_ingredient, make_formulation


def make_batch(client, formulation_id, **fields) -> int:
    data = {"formulation_id": str(formulation_id), "batch_number": uniq("B "), **fields}
    r = client.post("/fl/batches/create", data=data)
    assert r.status_code == 302, r.get_data(as_text=True)[:500]
    return one("select max(id) from fl_batch")


def make_lot(client, ingredient_id, **fields) -> int:
    data = {"ingredient_id": str(ingredient_id), "lot_number": uniq("L "),
            "unit": "g", "expiry_date": "2027-06-30", **fields}
    r = client.post("/fl/lots/create", data=data)
    assert r.status_code == 302, r.get_data(as_text=True)[:500]
    return one("select max(id) from fl_lot")


def move(client, lot_id, reason, delta, **fields) -> object:
    return client.post(f"/fl/lots/{lot_id}/move",
                       data={"reason": reason, "delta": str(delta), **fields},
                       follow_redirects=True)


class BatchesFromVersions(AppTestCase):
    def test_a_batch_names_its_snapshot_and_keeps_it(self):
        fid = make_formulation(self.m, name=uniq("BP "), composition=[])
        vid = one("select id from fl_formula_version where formulation_id_fk=? order by version_number limit 1", fid)
        bid = make_batch(self.m, fid, version_id=str(vid))
        self.assertEqual(one("select version_id_fk from fl_batch where id=?", bid), vid)
        html = self.get_ok(self.m, f"/fl/batches/{bid}")
        self.assertIn("v1", html)
        self.assertIn("snapshot", html)

    def test_a_batch_shows_the_snapshot_even_after_the_formulation_changes(self):
        ing = make_ingredient(self.m, name=uniq("Sugar "))
        fid = make_formulation(self.m, name=uniq("BP "), composition=[(f"ingredient:{ing}", 100, "g")])
        vid = one("select id from fl_formula_version where formulation_id_fk=? order by version_number limit 1", fid)
        bid = make_batch(self.m, fid, version_id=str(vid))
        # The formulation changes: the ingredient's amount doubles.
        self.m.post(f"/fl/formulations/{fid}/update", data={
            "name": "changed", "comp_ref": [f"ingredient:{ing}"], "comp_amount": ["200"], "comp_unit": ["g"],
        })
        snap = json.loads(one("select snapshot from fl_formula_version where id=?", vid))
        self.assertAlmostEqual(snap["composition"][0]["amount"], 100.0)
        html = self.get_ok(self.m, f"/fl/batches/{bid}")
        self.assertIn("100", html)

    def test_a_batch_without_a_version_is_refused(self):
        fid = make_formulation(self.m)
        bid = make_batch(self.m, fid)    # version_id missing
        r = self.m.post("/fl/batches/create", data={"formulation_id": str(fid)},
                        follow_redirects=True)
        self.assertEqual(one("select count(*) from fl_batch where formulation_id_fk=? and version_id_fk is null", fid), 0)


class LotsAndTheLedger(AppTestCase):
    def test_a_lot_is_saved_with_its_expiry_and_location(self):
        ing = make_ingredient(self.m)
        lid = make_lot(self.m, ing, location="Cold room 2", expiry_date="2027-06-30")
        self.assertEqual(one("select location from fl_lot where id=?", lid), "Cold room 2")
        html = self.get_ok(self.m, f"/fl/lots/{lid}")
        self.assertIn("Cold room 2", html)

    def test_lots_are_found_by_location(self):
        ing = make_ingredient(self.m)
        lid = make_lot(self.m, ing, location="Cold room 2")
        make_lot(self.m, ing, location="Shelf A")
        html = self.get_ok(self.m, "/fl/lots?location=Cold")
        self.assertIn("Cold room 2", html)
        self.assertNotIn("Shelf A", html)

    def test_the_stock_is_the_sum_of_the_movements(self):
        ing = make_ingredient(self.m)
        lid = make_lot(self.m, ing)
        move(self.m, lid, "receive", 500)
        move(self.m, lid, "use", 120)
        move(self.m, lid, "use", 30)
        self.assertAlmostEqual(one("select delta from fl_stock_movement where lot_id_fk=? order by id limit 1", lid), 500.0)
        self.assertAlmostEqual(one("select delta from fl_stock_movement where lot_id_fk=? and reason='use' order by id limit 1", lid), -120.0)
        holding = sum(d for (d,) in rows("select delta from fl_stock_movement where lot_id_fk=?", lid))
        self.assertAlmostEqual(holding, 350.0)
        html = self.get_ok(self.m, f"/fl/lots/{lid}")
        self.assertIn("350", html)
        self.assertIn("-120", html)

    def test_overdrawing_a_lot_is_refused_and_nothing_is_written(self):
        ing = make_ingredient(self.m)
        lid = make_lot(self.m, ing)
        move(self.m, lid, "receive", 100)
        r = move(self.m, lid, "use", 500)
        self.assertEqual(one("select count(*) from fl_stock_movement where lot_id_fk=?", lid), 1)
        self.assertFlash(r, "below zero", "error")

    def test_a_movement_without_a_valid_reason_is_refused(self):
        ing = make_ingredient(self.m)
        lid = make_lot(self.m, ing)
        move(self.m, lid, "receive", 100)
        move(self.m, lid, "spontaneous", 10)
        self.assertEqual(one("select count(*) from fl_stock_movement where lot_id_fk=?", lid), 1)

    def test_a_lot_needs_its_number(self):
        ing = make_ingredient(self.m)
        r = self.post(self.m, "/fl/lots/create", data={
            "ingredient_id": str(ing), "lot_number": "", "unit": "g"})
        self.assertFlash(r, "lot number", "error")
        self.assertEqual(one("select count(*) from fl_lot where ingredient_id_fk=?", ing), 0)

    def test_a_lot_without_an_expiry_date_cannot_move_stock(self):
        ing = make_ingredient(self.m)
        lid = make_lot(self.m, ing, expiry_date="")
        r = move(self.m, lid, "receive", 100)
        self.assertFlash(r, "lot number and expiry date", "error")
        self.assertEqual(one("select count(*) from fl_stock_movement where lot_id_fk=?", lid), 0)

    def test_writes_are_audited(self):
        ing = make_ingredient(self.m)
        lid = make_lot(self.m, ing)
        move(self.m, lid, "receive", 100)
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_lot' and record_id=?", lid), 1)
        self.assertEqual(one("select count(*) from audit_log where table_name='fl_stock_movement' and record_id in"
                            " (select id from fl_stock_movement where lot_id_fk=?)", lid), 1)

    def test_a_batch_use_links_the_movement_to_the_batch(self):
        ing = make_ingredient(self.m)
        fid = make_formulation(self.m)
        vid = one("select id from fl_formula_version where formulation_id_fk=? order by version_number limit 1", fid)
        bid = make_batch(self.m, fid, version_id=str(vid))
        lid = make_lot(self.m, ing)
        move(self.m, lid, "receive", 100)
        move(self.m, lid, "use", 40, batch_id=str(bid))
        self.assertEqual(one("select batch_id_fk from fl_stock_movement where lot_id_fk=? order by id desc limit 1", lid), bid)
        html = self.get_ok(self.m, f"/fl/batches/{bid}")
        self.assertIn("Movements for this batch", html)

    def test_two_people_write_the_ledger_and_the_sum_still_agrees(self):
        ing = make_ingredient(self.m)
        lid = make_lot(self.m, ing)
        move(self.m, lid, "receive", 1000)
        move(self.a, lid, "use", 250)
        move(self.m, lid, "adjust", 20)
        move(self.a, lid, "discard", 10)
        holding = sum(d for (d,) in rows("select delta from fl_stock_movement where lot_id_fk=?", lid))
        self.assertAlmostEqual(holding, 760.0)
        html = self.get_ok(self.m, f"/fl/lots/{lid}")
        self.assertIn("760", html)


class DisabledState(unittest.TestCase):
    def test_disabled_app_answers_404_for_batches_and_lots(self):
        import subprocess
        import sys
        import tempfile
        from pathlib import Path
        root = Path(__file__).resolve().parents[3]
        folder = tempfile.mkdtemp(prefix="fl-disabled-05-")
        env = {k: v for k, v in __import__("os").environ.items()
               if k not in ("BIOMANAGER_TEST_DATABASE_URL", "BIOMANAGER_SEED_DEFAULTS")}
        env.update(ROOT=str(root), BIOMANAGER_MODULES="", BIOMANAGER_DATA_DIR=folder,
                   DATABASE_URL=f"sqlite:///{folder}/db.sqlite", SECRET_KEY="d", BIOMANAGER_SEED_DEFAULTS="1")
        probe = ("import json, sys; sys.path.insert(0, __import__('os').environ['ROOT']);"
                 "from app.app import app;"
                 "c = app.test_client();"
                 "print(json.dumps({'batches': c.get('/fl/batches').status_code,"
                 "                  'lots': c.get('/fl/lots').status_code,"
                 "                  'index': c.get('/fl/').status_code}))\n")
        done = subprocess.run([sys.executable, "-c", probe], env=env, capture_output=True,
                              text=True, timeout=180, cwd=str(root))
        self.assertEqual(done.returncode, 0, done.stderr[-2000:])
        report = json.loads(done.stdout.strip().splitlines()[-1])
        self.assertEqual(report["batches"], 404)
        self.assertEqual(report["lots"], 404)
        self.assertEqual(report["index"], 404)
        import shutil
        shutil.rmtree(folder, True)


if __name__ == "__main__":
    unittest.main()
