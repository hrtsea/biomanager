"""The one switch for second-development modules.

BIOMANAGER_MODULES is a comma-separated list (e.g. ``chem`` or ``chem,other``).
Unset enables every module shipped here; an empty value disables all of them.
Disabling keeps the tables and migrations in place: it only stops the module
from registering its routes, navigation, seeds, audit/sync tables, templates,
translations and frontend blocks. Nothing is deleted.
"""
from __future__ import annotations

import os

ALL_MODULES = ("chem", "fl")

_raw = os.environ.get("BIOMANAGER_MODULES")
ENABLED = frozenset(ALL_MODULES if _raw is None else
                    (name.strip() for name in _raw.split(",") if name.strip()))


def enabled(name: str) -> bool:
    return name in ENABLED
