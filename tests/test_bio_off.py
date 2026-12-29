"""A lab that switched every bio domain off (the chemistry deployment):
the sidebar hides the five bio entries, their pages refuse members with
the "switched off" message, their /api/v1 endpoints answer 404, and data
written before the switch survives (nothing is deleted). Each with what
still works: the general pages (home, projects, samples, orders) stay open."""
from __future__ import annotations

import re

# tests.base first: it points the app at a throwaway database before app is imported.
from tests.base import AppTestCase, app, client_for, execute, location, make_user, one, uniq
from app import lab  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.models import UserAccount  # noqa: E402
from werkzeug.security import generate_password_hash  # noqa: E402

PASSWORD = "correct horse battery"

BIO_PAGES = [("/colony", "colony"), ("/zebrafish", "zebrafish"), ("/plasmids", "plasmids"),
             ("/calendar", "calendar"), ("/notebook", "notebook")]
BIO_API = [("/mice", "colony"), ("/fish", "zebrafish"), ("/plasmids", "plasmids"),
           ("/notebook/pages/1", "notebook")]
STILL_OPEN = ["/home", "/projects", "/orders", "/utilities"]


def real_user(role="member") -> str:
    username = uniq("u")
    with SessionLocal() as s:
        s.add(UserAccount(username=username, password_hash=generate_password_hash(PASSWORD), role=role))
        s.commit()
    return username


class BioOffCase(AppTestCase):
    """Remembers the feature flags and puts them back afterwards."""
    KEYS = [f"feature:{k}" for k in lab.FEATURES]

    def setUp(self):
        super().setUp()
        from app.inventory_service import get_setting, set_setting
        with SessionLocal() as s:
            self._saved = {k: get_setting(s, k, None) for k in self.KEYS}
            for k in self.KEYS:
                set_setting(s, k, "off")
            s.commit()
        self.member, self.admin = real_user(), real_user(role="admin")
        self.m, self.a = client_for(self.member), client_for(self.admin)

    def tearDown(self):
        from app.inventory_service import set_setting
        from app.models import AppSetting
        with SessionLocal() as s:
            for key, value in self._saved.items():
                row = s.get(AppSetting, key)
                if value is None:
                    if row is not None:
                        s.delete(row)
                else:
                    set_setting(s, key, value)
            s.commit()
        super().tearDown()

    def token(self, client):
        r = client.post("/settings/api-tokens", data={"label": uniq("Script "), "scope": "read", "expires": "90"})
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True)[:300])
        return re.search(r'id="api-token"[^>]*>(bmt_\w+)<', r.get_data(as_text=True)).group(1)

    def test_the_sidebar_hides_every_bio_entry(self):
        html = self.m.get("/home").get_data(as_text=True)
        for path, _key in BIO_PAGES:
            self.assertNotIn(f'href="{path}"', html)
        for path in STILL_OPEN:
            self.assertIn(f'href="{path}"', html)

    def test_a_member_sees_the_switched_off_message_on_a_bio_page(self):
        for path, key in BIO_PAGES:
            r = self.m.get(path, follow_redirects=True)
            self.assertEqual(r.status_code, 200, path)
            self.assertIn(f"is switched off for this lab", r.get_data(as_text=True), path)

    def test_a_write_to_a_switched_off_bio_page_is_refused(self):
        r = self.m.post("/notebook/pages/create", data={"title": "x"},
                        headers={"X-Autosave": "1", "Content-Type": "application/x-www-form-urlencoded"})
        self.assertEqual(r.status_code, 403)
        self.assertIn("switched off", r.get_json()["error"])

    def test_the_api_answers_404_for_a_switched_off_bio_endpoint(self):
        tok = self.token(self.m)
        for path, _key in BIO_API:
            r = self.bare_api(path, tok)
            self.assertEqual(r.status_code, 404, path)

    def test_an_admin_still_reaches_a_switched_off_page_to_look_before_turning_it_back_on(self):
        r = self.a.get("/colony", follow_redirects=True)
        self.assertEqual(r.status_code, 200)
        self.assertIn("switch it on in Settings", r.get_data(as_text=True))

    def test_data_written_before_the_switch_survives(self):
        # Turn the features back on, write a notebook page, switch off again, read as admin.
        with SessionLocal() as s:
            lab.set_feature(s, "notebook", True)
            s.commit()
        # A notebook page lives in a tab owned by the writer (notebook_routes.py:278).
        from app.models import NotebookTab
        with SessionLocal() as s:
            s.add(NotebookTab(owner_username=self.admin, title="keep tab"))
            s.commit()
            tab_id = one("select id from notebook_tabs where owner_username=?", self.admin)
        r = self.a.post("/notebook/pages/create", data={"title": "keep me", "tab_id": tab_id})
        self.assertEqual(r.status_code, 200, r.get_data(as_text=True)[:300])
        with SessionLocal() as s:
            lab.set_feature(s, "notebook", False)
            s.commit()
        page_id = one("select id from notebook_pages where title=?", "keep me")
        r = self.a.get(f"/notebook?page={page_id}")     # the page row stays: nothing is deleted
        self.assertEqual(r.status_code, 302)            # but members are sent away; the admin looks (next line)
        html = self.a.get(f"/notebook?page={page_id}", follow_redirects=True).get_data(as_text=True)
        self.assertIn("switch it on in Settings", html)

    def bare_api(self, path, tok):
        return app.test_client().get(f"/api/v1{path}", headers={"Authorization": f"Bearer {tok}"})
