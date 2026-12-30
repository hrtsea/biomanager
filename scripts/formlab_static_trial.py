"""Local-only trial: BioManager with BIOMANAGER_CSP=off serving formlab/dist
from app/static/formlab/, with root paths mapped for <base href="/">.

Only intended for local testing, not for production.
Run: python scripts/formlab_static_trial.py
Sets port to 5055 by default; fv_dev_supabase anon key auto-injects.
Overrides DATABASE_URL to a temp sqlite so BioManager boots offline."""
import json
import os
import sys
import tempfile

ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiIsImlzcyI6InN1cGFiYXNlIiwiaWF0IjoxNzk3ODYxMzQ2LCJleHAiOjE5NTU1NDEzNDZ9.ZUKToNHKjNhWk6loPi0qJBTbiQ22FB9eUuPf1X4V8YY"
SEED_DB = '{"url":"http://127.0.0.1:54321","key":"%s"}' % ANON_KEY

TMP = tempfile.mkdtemp(prefix="bm-fl-static-")
os.environ["BIOMANAGER_CSP"] = "off"
os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(TMP, "trial.db")
os.environ["BIOMANAGER_DATA_DIR"] = TMP
os.environ.setdefault("SECRET_KEY", "trial-secret")

BM = r"E:\steven\Documents\zotlab\biomanager"
DIST = os.path.join(BM, "app", "static", "formlab")
sys.path.insert(0, BM)

from flask import abort, send_from_directory  # noqa: E402
from app.app import app  # noqa: E402


@app.route("/formlab/", methods=["GET"])
def formlab_index():
    with open(os.path.join(DIST, "index.html"), encoding="utf-8") as f:
        html = f.read()
    guard = ('<script>if(!localStorage.getItem("fv_dev_supabase"))'
             'localStorage.setItem("fv_dev_supabase",' + json.dumps(SEED_DB) + ');</script>')
    return html.replace("<head>", "<head>" + guard, 1)


@app.route("/<path:rest>", methods=["GET"])
def formlab_catchall(rest):
    rel = rest.rstrip("/") + "/index.html" if rest.endswith("/") else rest
    full = os.path.join(DIST, rel.replace("/", os.sep))
    if os.path.isfile(full):
        return send_from_directory(DIST, rel)
    abort(404)


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5055, debug=False, use_reloader=False)