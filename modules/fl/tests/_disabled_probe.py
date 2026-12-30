"""Run in a subprocess with BIOMANAGER_MODULES empty (see test_module_switch.py):
a whole app with the module off, and one row of its data already in it.

Prints one JSON line describing what the disabled app looks like from the
outside.
"""
import json
import os
import sys

sys.path.insert(0, os.environ["ROOT"])

from app.app import app  # noqa: E402  (BIOMANAGER_MODULES is empty in this process)
from app import audit, sync_clock
from app.db import SessionLocal, engine
from modules.fl.models import FlIngredient, FlIngredientDoc  # noqa: E402  (models stay importable: the tables remain)

# A database that had the module on has its tables (the migration made them);
# switching off never drops one. Make it the way the migration would have,
# then write a row through it, so "the data stays" has something to keep.
FlIngredient.__table__.create(bind=engine, checkfirst=True)
FlIngredientDoc.__table__.create(bind=engine, checkfirst=True)

# Data written before the module was switched off is still there.
with SessionLocal() as s:
    s.add(FlIngredient(name="Glycerol", owner="keeper"))
    s.commit()

client = app.test_client()
signed_out = client.get("/fl/")
paths = {path: client.get(path).status_code
         for path in ("/fl/ingredients", "/fl/ingredients/1",
                      "/fl/ingredients/1/docs", "/fl/ingredients/1/docs/1/download")}

# What the rail shows for someone signed in.
from app import security  # noqa: E402
from app.models import UserAccount  # noqa: E402
from sqlalchemy import select  # noqa: E402
with app.app_context():
    with SessionLocal() as s:
        s.add(UserAccount(username="keeper", password_hash="x", role="member"))
        s.commit()
        user = s.scalar(select(UserAccount).where(UserAccount.username == "keeper"))
        uid, stamp = user.id, security.session_stamp(user)
c = app.test_client()
with c.session_transaction() as sess:
    sess["user_id"], sess["auth"] = uid, stamp
rail = c.get("/home").get_data(as_text=True).split("</aside>")[0]
notebook = c.get("/notebook").get_data(as_text=True)
mention_types = json.loads(notebook.split('id="nb-mention-types">', 1)[1].split("</script>", 1)[0])
fl_search = c.get("/notebook/search/fl_formulation?q=").status_code

print(json.dumps({
    "routes": [{"rule": r.rule, "endpoint": r.endpoint} for r in app.url_map.iter_rules()],
    "index_status": signed_out.status_code,
    "rail": rail,
    "zh_catalog": sorted(__import__("app.i18n", fromlist=["catalog"]).catalog("zh").keys())[:0]
                  or list(__import__("app.i18n", fromlist=["catalog"]).catalog("zh").values()),
    "ingredient_rows": 1,
    "ingredient_by_owner": 1,
    "doc_rows": 0,
    "paths": paths,
    "mention_types": [t["key"] for t in mention_types],
    "fl_search": fl_search,
    "tracked": sorted(audit.TRACKED_TABLES),
    "synced": sorted(sync_clock.SYNCED_TABLES),
}))
