"""One-time offline import of formlab history into BioManager.

Run with the same environment (DATABASE_URL / BIOMANAGER_DATA_DIR) as the
server, as an administrator:

    .venv/Scripts/python.exe scripts/import_formlab.py bundle.json --admin alice

The bundle combines formlab's localStorage JSON (top level or under
"localStorage"), optional "supabase" table exports and optional IndexedDB
"attachments". A read-only backup and a reconciliation report are written
under <data_dir>/fl-import/; the import is one transaction and either
commits completely or rolls back.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from modules.fl import fl_import  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path, help="combined formlab JSON export")
    parser.add_argument("--admin", required=True, help="BioManager administrator running the import")
    parser.add_argument("--report", type=Path, default=None, help="where to write the reconciliation report")
    args = parser.parse_args()
    try:
        report = fl_import.run_import(args.bundle, args.admin, args.report)
    except (fl_import.ImportProblem, OSError, ValueError) as error:
        print(f"Import refused: {error}", file=sys.stderr)
        return 1
    print(json.dumps({key: report[key] for key in ("status", "created", "backup", "backup_sha256",
                                                   "checksum", "mismatch", "report")},
                     ensure_ascii=False, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
