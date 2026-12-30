# Issue 01: Static Bridge — Serve FormLab dist under /formlab/

## What to build

Two Flask routes in `app/app.py` that serve FormLab's compiled dist from `app/static/formlab/`:
- `GET /formlab/` → reads `index.html`, rewrites `src="/` → `src="`, `href="/` → `href="`, then `<base href="">` → `<base href="/formlab/">`. Returns the modified HTML.
- `GET /formlab/<path:sub>` → `send_from_directory` to the file, or 404.

A "FormLab" section in `NAV_SECTIONS` with one link: `{"key": "formlab", "label": "FormLab", "icon": "flask", "url": "/formlab/", "hint": "Chemistry: samples, batches, formulas, inventory"}`.

`_resolve_nav_item` extended to support items with a direct `url` field (bypassing `url_for`).

## Blocked by

None.

## Status

Done — implemented, tested (5/5 green), and verified.

## Acceptance criteria

- [x] `GET /formlab/` returns 200 with HTML containing `<base href="/formlab/">`
- [x] `GET /formlab/js/init.js` returns 200
- [x] `GET /formlab/css/styles.css` returns 200
- [x] `GET /js/init.js` (root) returns 404 (no conflict)
- [x] `GET /` (BioManager home) returns 200
- [x] Sidebar renders "FormLab" section when logged in
- [x] Test: `tests/test_formlab_bridge.py` — 5/5 pass (index, assets, no-conflict, home, SPA deep link)
