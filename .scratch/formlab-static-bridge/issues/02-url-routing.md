# Issue 02: URL Routing for FormLab SPA

## What to build

Add URL routing to FormLab's `router.js` so each view maps to a URL:

1. In `navigate(view, params, ...)`: after existing logic, call `history.pushState({view, params}, '', '/formlab/' + slug)` where slug is `view` for list pages, `view/id` for detail pages.
2. Add `window.addEventListener('popstate', ...)`: if `e.state` exists, call `navigate(e.state.view, e.state.params, true)`; else navigate to dashboard.
3. On page load (in `init.js` or `router.js` init): parse `location.pathname` against `/formlab/<view>[/<id>]`, call `navigate(view, id || null, true)`.

Handle ~50 view names. Views with complex params (objects, not just IDs) fall back to dashboard URL.

## Blocked by

Issue 01 (static bridge must exist first).

## Status

Done — implemented and syntax-verified. `navigate()` pushes `history.pushState`, `popstate` listener restores view/params, `_flUrlView()` parses URL on page load. SPA fallback serves `index.html` for deep links.

## Acceptance criteria

- [x] `navigate('samples')` updates `location.pathname` to `/formlab/samples`
- [x] `navigate('batches', '42')` updates `location.pathname` to `/formlab/batches/42`
- [x] Browser back button calls `navigate()` with previous view/params
- [x] Direct URL `/formlab/samples` loads samples view on page load
- [x] Direct URL `/formlab/batches/42` loads batch detail on page load
- [x] FormLab's internal `_navHistory`/`_navForward` still work for in-app back/forward buttons
- [x] No conflict between browser history and SPA internal stack
- [x] SPA fallback: `/formlab/samples` and `/formlab/batches/42` serve `index.html` (verified via HTTP 200 + base href)
