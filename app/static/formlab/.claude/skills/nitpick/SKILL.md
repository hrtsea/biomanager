---
name: nitpick
description: Inspect a spot in FormLab the way Dan does — a view, a popup, a dialog, a component he names — and report every detail that's off (arrows, tints, faint lines, gaps, text styles, dark mode, wording, second-open bugs). Use when Dan says "nitpick", "spot check", "look closely at", "check the details of", or points at a part of the app and asks what's wrong with it. Also use to log a new catch Dan makes so the other computer learns it.
---

# Nitpick a spot in FormLab

The checks are in `docs/ui-design/NITPICKS.md`; the rules of record in `docs/ui-design/DESIGN.md`. Read both first, every time: the other computer may have added catches since.

## 1. Pin the spot

Dan names it ("the Views menu on Formulas", "Settings › Theme", "the Trash page"). If it's unclear, ask once which view and which control. Stay inside the spot; mention anything outside it in one line at the end, not as findings.

## 2. Open it for real

- `git pull --rebase --autostash origin main` first.
- Preview with the `formlab` launch config (built-in browser, `preview_start {name: "formlab"}`). Navigate with `navigate('<view>')` in the page.
- Look in **light, dark and translucent** (Preferences › Theme). Floating position too if the spot is near the edges.
- Desktop width, then 375px if the spot exists on mobile.

## 3. Look the way Dan looks

Go through every section of NITPICKS.md that applies. Measure, don't eyeball:

- **Zoom** screenshots on the spot (`computer` zoom on a small region). Faint lines, tints and 1–3px gaps only show zoomed.
- **Sample pixels / computed styles** with `javascript_tool`: `getComputedStyle` for color, background, font-size, font-weight, border, radius, padding, gap, box-shadow; `getBoundingClientRect` for gaps and alignment; `elementFromPoint` for what's really on top.
- **Use it twice.** Open/close/open every popup and ⓘ; do it again after navigating away and back; do it on a second view. Time the open (0.3s).
- **Compare siblings.** Same role → same computed style. List the two values side by side when they differ.
- **Read every word** on the spot against §7 Words.

## 4. Report

Format from NITPICKS.md "How to report": one line per catch, `file` (selector) on its own line, the measured value, the fix. Broken behavior first. No praise. Then ask which to fix; don't fix unasked unless Dan said "fix" in the request.

## 5. Learn from Dan (this is the training)

Log **every** catch Dan says, the moment he says it, without being asked, then give him feedback on it: agree or push back, say why in a line or two, and name the fix you'd pick. A catch on any FormLab or FormVix surface counts (app, site, films, docs, replies).

When Dan points out something you missed, or corrects a finding:

1. Add a line at the top of the **Log** in `docs/ui-design/NITPICKS.md`: date · spot · his words · the check (§).
2. If no existing check covers it, add one terse rule line to the right section (Dan's doc style: rule lines, no prose).
3. If it's a rule for how the app should be, not just how to look, it belongs in DESIGN.md too: say so and ask.
4. Commit it with the fix (or alone: `docs: nitpick log`). Both computers read it from the repo, so this is how the other one learns.

A finding Dan rejects ("that's intentional") also goes in the log, marked `not a catch`, so neither computer flags it again.
