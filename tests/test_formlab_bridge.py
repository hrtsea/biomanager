"""The FormLab static bridge: serving the SPA's dist under /formlab/.

The bridge rewrites index.html's absolute paths to relative and sets
<base href="/formlab/"> so the SPA's assets resolve under the mount point.
It must not shadow BioManager's own static files at root.
"""
from __future__ import annotations

import unittest

from . import base  # noqa: F401  (points the app at a temporary database)
from app.app import app


class TheFormLabBridge(unittest.TestCase):
    def setUp(self):
        self.client = app.test_client()

    def test_formlab_index_returns_200_with_base_href(self):
        resp = self.client.get("/formlab/")
        self.assertEqual(resp.status_code, 200)
        html = resp.get_data(as_text=True)
        self.assertIn('<base href="/formlab/">', html)

    def test_formlab_asset_returns_200(self):
        for path in ("/formlab/js/init.js", "/formlab/css/styles.css",
                     "/formlab/icns-svg/actions/cogwheel.svg"):
            resp = self.client.get(path)
            self.assertEqual(resp.status_code, 200, f"{path} should return 200")

    def test_root_js_serves_formlab_not_biomanager(self):
        """Root /js/ now serves FormLab's JS (dynamically loaded assets),
        not BioManager's. BioManager has no /js/ of its own, so no conflict."""
        resp = self.client.get("/js/init.js")
        self.assertEqual(resp.status_code, 200)
        # The content should be FormLab's init.js, not BioManager's.
        body = resp.get_data(as_text=True)
        self.assertIn("INIT", body)  # FormLab's init.js marker

    def test_spa_deep_link_returns_index(self):
        """Deep links like /formlab/samples serve index.html (SPA fallback)."""
        for path in ("/formlab/samples", "/formlab/batches/42"):
            resp = self.client.get(path)
            self.assertEqual(resp.status_code, 200, f"{path} should serve index.html")
            html = resp.get_data(as_text=True)
            self.assertIn('<base href="/formlab/">', html, f"{path} should have base href")

    def test_biomanager_home_still_works(self):
        resp = self.client.get("/")
        self.assertEqual(resp.status_code, 200)


if __name__ == "__main__":
    unittest.main()
