"""Nested formulations, cycle detection, version snapshots and cost rollup
(issue 03), through the real app over HTTP and the service layer.

The maths follows BioManager's own formulation block: grams, moles,
equivalents and weight share; cost rolls up through sub-formulations.
"""
from __future__ import annotations

import json
import unittest

from tests.base import *  # noqa: F401,F403
from tests.base import AppTestCase, SessionLocal, one, rows, uniq

from modules.fl import fl_service
from modules.fl.models import FlComposition, FlFormulaVersion, FlFormulation, FlIngredient


def make_ingredient(client, **fields) -> int:
    name = fields.pop("name", uniq("Ing "))
    r = client.post("/fl/ingredients/create", data={"name": name, **fields})
    assert r.status_code == 302, r.get_data(as_text=True)[:400]
    return one("select max(id) from fl_ingredient where name=?", name.strip())


def make_formulation(client, name=None, composition=None, **fields) -> int:
    """Create a formulation through the form; composition is a list of
    (ref, amount, unit) tuples."""
    name = (name or uniq("Form ")).strip()
    data = {"name": name, **fields}
    data["comp_ref"] = [c[0] for c in (composition or [])]
    data["comp_amount"] = [str(c[1]) for c in (composition or [])]
    data["comp_unit"] = [c[2] if len(c) > 2 else "g" for c in (composition or [])]
    r = client.post("/fl/formulations/create", data=data)
    assert r.status_code == 302, r.get_data(as_text=True)[:500]
    return one("select max(id) from fl_formulation where name=?", name)


class TheFormulationPages(AppTestCase):
    def test_a_formulation_is_created_and_listed(self):
        name = uniq("Serum ")
        fid = make_formulation(self.m, name=name)
        html = self.get_ok(self.m, "/fl/formulations")
        self.assertIn(name.strip(), html)
        self.assertEqual(one("select name from fl_formulation where id=?", fid), name.strip())

    def test_the_detail_page_shows_the_composition_and_cost(self):
        ing = make_ingredient(self.m, cost_value="10", cost_unit="kg")
        fid = make_formulation(self.m, composition=[(f"ingredient:{ing}", 100, "g")])
        html = self.get_ok(self.m, f"/fl/formulations/{fid}")
        self.assertIn("Composition", html)
        self.assertIn("Total cost", html)
        # 100 g at 10 per kg = 1.0
        self.assertIn("1.00", html)

    def test_every_save_leaves_a_version_snapshot(self):
        fid = make_formulation(self.m)
        self.assertEqual(one("select count(*) from fl_formula_version where formulation_id_fk=?", fid), 1)
        r = self.post(self.m, f"/fl/formulations/{fid}/update", data={"name": uniq("Renamed "), "comp_ref": [], "comp_amount": [], "comp_unit": []})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(one("select count(*) from fl_formula_version where formulation_id_fk=?", fid), 2)
        v1 = one("select snapshot from fl_formula_version where formulation_id_fk=? order by version_number", fid)
        snap = json.loads(v1)
        self.assertIn("composition", snap)
        self.assertIn("cost", snap)

    def test_a_version_page_shows_the_snapshot_read_only(self):
        fid = make_formulation(self.m)
        vid = one("select id from fl_formula_version where formulation_id_fk=? order by version_number limit 1", fid)
        html = self.get_ok(self.m, f"/fl/formulations/{fid}/versions/{vid}")
        self.assertIn("Immutable version snapshot", html)


class NestedAndCycles(AppTestCase):
    def test_a_sub_formulation_is_refused_when_it_would_close_a_loop(self):
        parent = make_formulation(self.m, name=uniq("Parent "))
        child = make_formulation(self.m, name=uniq("Child "), composition=[(f"formulation:{parent}", 10, "g")])
        r = self.post(self.m, f"/fl/formulations/{parent}/update", data={
            "name": uniq("Parent "), "comp_ref": [f"formulation:{child}"],
            "comp_amount": ["5"], "comp_unit": ["g"],
        })
        self.assertTrue(any("loop" in t.lower() or "循环" in t or "cannot contain" in t.lower() for t in [r.get_data(as_text=True)]))
        self.assertEqual(one("select count(*) from fl_composition where formulation_id_fk=? and sub_formulation_id_fk=?", parent, child), 0)

    def test_a_formulation_cannot_contain_itself(self):
        fid = make_formulation(self.m, name=uniq("Self "))
        r = self.post(self.m, f"/fl/formulations/{fid}/update", data={
            "name": uniq("Self "), "comp_ref": [f"formulation:{fid}"],
            "comp_amount": ["5"], "comp_unit": ["g"],
        })
        self.assertEqual(one("select count(*) from fl_composition where formulation_id_fk=? and sub_formulation_id_fk=?", fid, fid), 0)

    def test_nested_cost_rolls_up_through_the_sub_formulation(self):
        ing = make_ingredient(self.m, cost_value="100", cost_unit="kg")
        sub = make_formulation(self.m, name=uniq("Sub "), composition=[(f"ingredient:{ing}", 500, "g")])
        # sub total: 500 g at 100/kg = 50
        self.assertAlmostEqual(fl_service.cost_of(self._session(), sub), 50.0)
        parent = make_formulation(self.m, name=uniq("Parent "), composition=[(f"formulation:{sub}", 250, "g")])
        # 250 g of a 500 g batch = half of 50 = 25
        self.assertAlmostEqual(fl_service.cost_of(self._session(), parent), 25.0)

    def _session(self):
        return SessionLocal()


class TheMaths(AppTestCase):
    def test_moles_and_equivalents_follow_the_formulation_block(self):
        a = make_ingredient(self.m, name=uniq("A "), mw="100", purity="100")
        b = make_ingredient(self.m, name=uniq("B "), mw="200", purity="100")
        fid = make_formulation(self.m, composition=[(f"ingredient:{a}", 10, "g"), (f"ingredient:{b}", 20, "g")])
        with SessionLocal() as s:
            calc = fl_service.composition_calc(s, fid)
        # 10 g / 100 = 0.1 mol; 20 g / 200 = 0.1 mol → 1.0 eq each
        self.assertAlmostEqual(calc[0]["mol"], 0.1, places=6)
        self.assertAlmostEqual(calc[1]["mol"], 0.1, places=6)
        self.assertAlmostEqual(calc[0]["eq"], 1.0, places=6)
        self.assertAlmostEqual(calc[1]["eq"], 1.0, places=6)
        self.assertAlmostEqual(calc[0]["wt"], 100.0 / 3.0, places=4)
        self.assertAlmostEqual(calc[1]["wt"], 200.0 / 3.0, places=4)


if __name__ == "__main__":
    unittest.main()
