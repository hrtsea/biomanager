# FormLab Static Bridge with URL Routing

## Problem Statement

BioManager needs to provide access to FormLab (a chemistry-focused SPA) from within its own interface. Users want to navigate from BioManager's sidebar directly into FormLab pages, use FormLab's features, and return to BioManager — all without leaving the browser or manually typing URLs. Additionally, FormLab's SPA currently has no URL routing: every page transition is internal JavaScript state, so the browser's back button doesn't work within FormLab, and specific FormLab pages cannot be linked or bookmarked.

## Solution

Serve FormLab's compiled dist from `app/static/formlab/` under the `/formlab/` path, with automatic HTML path rewriting so the SPA's absolute asset references resolve correctly. Add a "FormLab" section to BioManager's sidebar navigation. Add URL routing to FormLab's SPA so that each view maps to a URL like `/formlab/samples` or `/formlab/batches/123`, enabling browser back/forward, deep linking, and bookmarking. The Android app's WebView (remote mode) can access `/formlab/` since it's same-origin with BioManager.

## User Stories

1. As a BioManager user, I want a "FormLab" entry in the sidebar, so that I can navigate to FormLab without typing a URL.
2. As a BioManager user, I want the FormLab entry to appear as a distinct section (not mixed into Workspace or Databases), so that I can tell at a glance it's a separate application.
3. As a BioManager user, I want clicking the FormLab sidebar item to open FormLab at its dashboard, so that I land on a useful starting page.
4. As a FormLab user, I want browser back button to work within FormLab, so that I can navigate between FormLab pages without losing my place.
5. As a FormLab user, I want each FormLab page to have a unique URL (e.g. `/formlab/samples`, `/formlab/batches/42`), so that I can bookmark or share specific pages.
6. As a BioManager user, I want to return from FormLab to BioManager by pressing browser back, so that I don't need a separate "exit" button.
7. As a FormLab user, I want FormLab's assets (JS, CSS, SVG icons) to load correctly when served under `/formlab/`, so that the SPA renders properly.
8. As a BioManager user, I want FormLab's asset paths not to conflict with BioManager's own static assets, so that both apps work simultaneously.
9. As an Android app user, I want to access FormLab pages through the BioManager Android app (remote mode), so that I can use FormLab on my phone.
10. As a BioManager admin, I want the FormLab bridge to be a simple static file server with no database coupling, so that it doesn't interfere with BioManager's data layer.
11. As a FormLab user, I want `fv_dev_supabase` localStorage to be preserved when navigating between BioManager and FormLab, so that my Supabase connection settings persist.
12. As a BioManager user, I want FormLab's CSP to be compatible with BioManager's CSP settings, so that FormLab's inline scripts and external fetches work.
13. As a FormLab user, I want the URL to update when I navigate between FormLab views, so that the address bar reflects what I'm looking at.
14. As a BioManager user, I want to deep-link directly to a specific FormLab page (e.g. `/formlab/samples`) from an email or bookmark, so that I land on the right page immediately.
15. As a FormLab user, I want FormLab's internal navigation stack (`_navHistory`/`_navForward`) to coexist with browser history, so that both back/forward mechanisms work correctly.

## Implementation Decisions

- **Static file serving**: FormLab's compiled dist is vendored under `app/static/formlab/`. Two Flask routes serve it: `/formlab/` for `index.html` and `/formlab/<path:sub>` for all other assets. No database, no ORM, no migrations — pure static file serving.
- **HTML path rewriting**: `index.html` is read, string-replaced on each request: `src="/` → `src="`, `href="/` → `href="` (making absolute paths relative), then `<base href="">` → `<base href="/formlab/">` (so relative paths resolve under `/formlab/`). The order matters: path rewriting happens first, then base href fix.
- **Sidebar integration**: A new "FormLab" section is added to `NAV_SECTIONS` in `app/app.py`, with a single link using a direct `url` field (`/formlab/`) rather than a Flask endpoint. `_resolve_nav_item` is extended to support items that specify `url` directly, bypassing `url_for`.
- **Icon**: FormLab nav item uses the `flask` Lucide icon, already available in BioManager's icon set.
- **URL routing**: FormLab's `router.js` `navigate()` function will call `history.pushState({view, params}, '', '/formlab/' + slug)` on each navigation. A `popstate` listener will call `navigate()` with the state's view/params. On page load, the URL path is parsed to restore the current view. The slug format is `view` for list pages and `view/id` for detail pages.
- **Navigation stack coexistence**: FormLab's existing `_navHistory`/`_navForward` arrays are kept for in-app back/forward buttons. The browser history and the SPA's internal stack are unified: `popstate` delegates to `navigate()` which updates the internal stack. No dual-stack conflict.
- **CSP**: FormLab requires `BIOMANAGER_CSP=off` for inline scripts. In production, CSP headers need to allow FormLab's script sources. This is a deployment concern, not a code concern.
- **Android**: The Android app's WebView loads BioManager server pages. `/formlab/` is same-origin, so `Server.owns()` returns true and the WebView keeps the page. FormLab's SPA fetches directly from Supabase, bypassing BioManager's backend entirely.

## Testing Decisions

- **External behavior only**: Tests verify that `/formlab/` returns 200 with correct HTML (base href rewritten, asset paths relative), that `/formlab/js/...` and `/formlab/css/...` return 200, and that root-level `/js/...` returns 404 (no conflict with BioManager).
- **No implementation detail tests**: Do not test the string replacement logic directly; test the HTTP responses.
- **Prior art**: `tests/test_bio_off.py` tests feature-gated routes returning 404; the FormLab bridge tests follow the same pattern — request the URL, assert status code and content.
- **URL routing tests**: Verify that `navigate('samples')` updates `location.pathname` to `/formlab/samples`, and that `popstate` with state `{view: 'batches', params: '42'}` calls `navigate('batches', '42')`. These are JS tests in `tests/js/`.

## Out of Scope

- Native module migration (`modules/fl/` with ORM, Alembic migrations, Jinja templates) — tracked separately in `.scratch/formlab-migration/` under ADR 0016.
- FormLab page content extraction/porting into BioManager templates — that's the native migration track.
- iframe embedding of FormLab within BioManager pages — considered and rejected (CSS conflicts, localStorage isolation).
- FormLab's Supabase backend — remains external; BioManager does not proxy FormLab's API calls.
- Offline mode (Android local lab) — FormLab requires network access to Supabase; it cannot run offline.
- FormLab i18n — FormLab has its own i18n system; BioManager's i18n does not apply to FormLab pages.

## Further Notes

- The static bridge is a pragmatic bridge: it lets users access FormLab immediately while the native module migration (ADR 0016) is in progress. Once native modules are ready, the static bridge can be removed.
- FormLab's `router.js` is 1113 lines with ~50 view names. URL routing must handle all of them. The slug format (`view` / `view/id`) covers list and detail pages; some views take complex params (objects, not just IDs) — those will fall back to the dashboard URL.
- `scripts/formlab_static_trial.py` is a local-only trial runner (CSP off, temp SQLite, localStorage seed). It is not part of the production deployment.
- The `<base href="/formlab/">` rewrite is critical: without it, FormLab's relative asset paths would resolve against BioManager's root, causing 404s. The rewrite must happen after the `src="/` → `src="` replacement (otherwise the base href itself gets mangled).
