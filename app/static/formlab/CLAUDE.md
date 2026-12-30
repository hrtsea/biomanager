# FormLab — Claude Instructions

## Git workflow

**Always pull before touching any file.**
Two computers push to this repo (checked out at a different absolute path on each
machine), so from the repo root run:

```
git pull --rebase origin main
```

Then make changes, stamp cache if `index.html` was touched, commit, and push.

### Every push checklist

1. `git pull --rebase origin main` — catch up first
2. Make edits
3. `bash scripts/stamp-cache.sh` — required whenever `index.html` changes
4. Bump version in `VERSION.md` **and** `#app-version` in `index.html`
5. Commit with a clear message
6. `git push origin main` — if rejected, `git pull --rebase origin main` then push again
7. End response with **`vX.Y.Z · \`<short-sha>\``**

### Hooks (one-time, per machine)

```
git config core.hooksPath scripts/hooks
```

`core.hooksPath` is local config, not committed — **run this once on each
machine**. It enables `scripts/hooks/pre-push` (the version guard above) and
`scripts/hooks/pre-commit`, which regenerates the docs
viewer bundle (`docs/_viewer/*`) whenever a commit touches `docs/*.md` and
stages it alongside. Without it the bundle silently drifts and new docs stay
invisible in `docs/index.html`. Verify with `git config core.hooksPath`.

## Version scheme (`VERSION.md`)

`vERA.MAJOR.PROJECT (build <d1><d2><letter>)` — e.g. `v1.16.17 (build 25w)`.
The build is the day-to-day counter and is **per project**, not a single number
across everything: letter a..z per push, past z bumps d2, d2 past 9 bumps d1.

**Never turn it by hand** — the odometer is what goes wrong:

```
scripts/next-version.sh --write                # next push
scripts/next-version.sh --advance 360 --write # skip forward N pushes
scripts/next-version.sh --project 18 --write  # start project 18 at 11a
```

ERA, MAJOR and PROJECT are set deliberately. `scripts/hooks/pre-push` refuses a
push that moves one unless a commit **subject** carries `[major]`, `[minor]` or
`[project]` — the rule had been written here since 2026-06-08 and the version
still ran 1.16 to 1.19 in two days before anything checked. Keep `#app-version`
in `index.html` in sync with the `Current:` line (`--write` does both). Full
scheme, and the project register, in `VERSION.md`.

## Deploy build (comments stripped)

Cloudflare Pages deploys `dist/`, made by `node scripts/build-dist.mjs` (the app) or
`node scripts/build-dist.mjs team|admin|kiosk`. It copies the site and strips code
comments from JS, CSS and HTML (esbuild, whitespace only: nothing renamed). Source
keeps every comment; write them as before. A file esbuild can't parse ships as is
and the build names it. CI runs all four builds. Preview the deployed form with the
`formlab-dist` launch config (`serve.py dist`).

## Migrations

- Applied by hand in the SQL Editor (`supabase/migrations/HOW_TO_APPLY.md`).
- From 0112 on, every migration ends with its ledger line: run
  `node scripts/migration-status.mjs --stamp <file>` once the file is final.
- A new table or function also needs an entry in `docs/team/scope-inventory.json`.
- Both are enforced by tests (`test/migration-status.test.js`, `test/scope-inventory.test.js`).

## Secrets

- Only the Supabase **publishable/anon key** goes in client JS — never the secret key.
- Never commit `.env` or credential files.

## Branches

- All work goes on `main`. Never touch `preview`.

## Tooltips

Quiet by default. A tooltip must add information; it never restates what is on
screen. The engine (`js/utils.js`, `addsNothing`) enforces this at hover time,
so a tooltip that breaks the rules simply never shows. Don't write it.

- **A button with a text label gets no tooltip.** Not on toggles (Formula /
  Batch / Sample, Rows / Columns), not on top-bar, sidebar or header buttons.
  If the label isn't clear, fix the label.
- It still shows when the button **can't be pressed** (disabled, `aria-disabled`,
  `.viz-plot-chip-na`: the tip says why), for a **Pro** note, and with
  `data-tip-keep` (rare; ask first).
- **Icon-only buttons** show a tip only if it says more than the icon does:
  "Scan a barcode" yes; "Close", "More actions", "Collapse sidebar" no.
- **Record links and clickable values**: only news ("Due 2026-11-01"), never
  "Open X" or "Click to …".
- **Names, values, form fields**: a tip may say what the thing is ("Prepared"
  on a date). A tip equal to the text shows only when the text is cut off.
- **No tooltip on sliders** (use `aria-label`).
- **Short**: one or two sentences, under 150 characters. No reasons, no lectures.
- Use `data-tip` only for an explanation someone stops for (0.4 s); a plain
  `title` waits about a second.

Pinned by `test/quiet-tooltips-12v.test.js`.

## Nitpicks

**Before any UI work** (app, kiosk, site, films), read `docs/ui-design/DESIGN.md` (the target spec) and
`docs/ui-design/NITPICKS.md` (how to look), and run DESIGN §12 "Before you ship" on what you built.

Dan names a spot, the `nitpick` skill inspects it (`.claude/skills/nitpick/SKILL.md`).
Every catch Dan makes that we missed goes in the Log of `docs/ui-design/NITPICKS.md`, so both computers learn it.
