# FormLab migration: copyright and redistribution review

Scope: everything added to `fl-dev` relative to upstream `master` /
`322768f8` for the formlab migration (issues 01–14).

## What was carried over

No formlab JavaScript, CSS, HTML, SQL migration or binary asset was copied
into this repository. The migration is a native implementation written
against the formlab specification in `modules/fl/`, `scripts/` and the
module's tests: Flask routes, SQLAlchemy models, Alembic revisions
`fl_0001`–`fl_0007`, Jinja templates, Python CSV/JSON importer and local
report generator. The 41 templates and 4 touched/added JS files in the diff
are BioManager's own base/notebook/shell integration points (navigation,
`@mention` registration, i18n catalogs), not formlab source.

Verification performed on this checkout:

- `git diff --name-only 322768f8..HEAD` — every new path is under
  `modules/fl/`, `migrations/versions/fl_*`, `tests/`, `scripts/`, `docs/`,
  or a small hook in `app/`, `frontend/`; no `formlab/` directory or vendor
  bundle.
- `grep -rni "copyright (c)|spdx-license|MIT License" modules/fl/` — no
  third-party copyright headers, because no third-party code was pasted.
- `modules/fl/fl_import.py` reads exports produced by formlab, but contains
  no formlab code; it only parses JSON and writes BioManager's own tables
  and `DATA_DIR/fl/` files.

## Redistribution conclusion

BioManager is released under MITNC-1.0 (`LICENSE`, ADR 0012). Because the
ported module is original work authored for this repository and carries no
copied formlab source, there is no third-party copyright notice to retain
and no licence conflict with MITNC-1.0 when redistributing `fl-dev`.
Formlab's own proprietary licence remains relevant only to the user's
authorised access to the original formlab installation and to the exported
data being imported; that data belongs to the lab and is not redistributed
with the code.

If a later change does paste formlab source verbatim (for example a specific
calculation routine), keep its original copyright header in place and record
a compatibility check against MITNC-1.0 — in particular its restriction on
grants to Anthropic, PBC — before any external redistribution.
