# FormLab domains live in one native, switchable module

The laboratory needs nested formulations, ingredient compliance, batch and
stock ledgers, sample lineage, test methods and readings, approvals, and
historical formlab data — all inside BioManager's one-database-per-lab model,
without breaking sync with upstream BioManager 3.6.4.

Rather than porting formlab's browser SPA (its `localStorage` document,
IndexedDB attachments, Supabase SDK and 162 global scripts), the port is a
native `modules/fl` Flask Blueprint with its own `fl_` SQLAlchemy tables and
`fl_XXXX` Alembic chain starting at `0065_box_also_holds`. One switch,
`BIOMANAGER_MODULES` in `modules/registry.py`, gates routes, navigation,
templates, translations, audit/sync tracking and notebook blocks together.
Turning it off leaves every table and file in place and returns the app to
the upstream baseline.

The rules already in BioManager are reused rather than copied: sign-in and
roles (`app/access.py`, `app/web.py`), audit (`app/audit.py`), local files
under `DATA_DIR/fl/`, CSV safety (`app/sheet_export.py`), i18n and the CSP.
The single JSON document is replaced by normalized master/child tables with
`source_uid` on every row for one-time import idempotency, plus immutable
version snapshots. History arrives through an offline administrator-only
importer (`scripts/import_formlab.py`) that writes a read-only backup and
reconciles row counts and checksums in one transaction. Analysis and reports
read the same tables and write their files under `DATA_DIR/fl-reports/`,
inside the lab's existing backup scope; no Realtime, cloud AI, MCP or paywall.

## Consequences

- All formlab features follow BioManager's session, role, audit, CSP and i18n
  rules; disabling the module removes every entry point without deleting data.
- `fl_` names are kept separate from upstream words (Cage, Purpose, Breeder,
  Lot, Sample, Project, View) so upstream sync never collides with them.
- The import is one-way: formlab's browser storage is never a second truth
  source after migration, and no Supabase or `tenant_id` scaffolding exists.
- Published `fl_0001`–`fl_0007` revisions are never rewritten; new schema
  changes append `fl_0008` and onward so the migration chain keeps one head.
