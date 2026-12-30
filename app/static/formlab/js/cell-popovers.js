// ============================================================
// CELL POPOVERS — table-cell overflow helpers for list views
// ------------------------------------------------------------
// Three small, delegated behaviours that keep table rows short and
// single-line while still exposing the full content on demand:
//
//   1. flFitChips(root) — a measure pass over `.chip-fit` cells (FUNCTION
//      tags, HAZARDS pictograms). Shows as many chips as fit on ONE line,
//      then a "+N" pill. Hovering the pill reveals the rest in a popover.
//   2. Hover popover — `.chip-more` pills and `[data-hoverpop]` cells
//      (e.g. truncated NOTES) show their full content on hover. Read-only.
//   3. Click popover — `.js-cell-pop` triggers (e.g. USED-IN) open an
//      INTERACTIVE popover (formula links) that stays until an outside
//      click / scroll. Replaces the old inline expand-row.
//
// All wiring is delegated on document, so per-row markup stays cheap and
// re-renders need no re-binding — just call flFitChips() after a render.
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  // ---- shared read-only hover popover (created lazily) -------------------
  var hoverPop = null;

  function ensureHover() {
    if (hoverPop) return hoverPop;
    hoverPop = document.createElement('div');
    hoverPop.className = 'fl-cell-pop fl-cell-pop-hover';
    hoverPop.style.display = 'none';
    document.body.appendChild(hoverPop);
    return hoverPop;
  }

  // Place `pop` above `target` (flip below if it would clip the top), and
  // horizontally clamped into the viewport. pop must already be filled +
  // display:block so we can measure it.
  function place(pop, target) {
    var r = target.getBoundingClientRect();
    var pw = pop.offsetWidth, ph = pop.offsetHeight;
    var gap = 8;
    var left = r.left + r.width / 2 - pw / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
    var top = r.top - ph - gap;               // prefer above the cell
    pop.classList.remove('fl-cell-pop-below');
    if (top < 8) { top = r.bottom + gap; pop.classList.add('fl-cell-pop-below'); }
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
  }

  // ---- 1 + 2. chip fit + hover popovers ---------------------------------

  // Collapse every `.chip-fit` in `root` to a single line: hide the chips
  // that overflow and append a "+N" pill. Idempotent — re-run after renders
  // and resizes. Reads from a nowrap/overflow-hidden container (see CSS).
  //
  // BATCHED: all writes, then all reads, in phases. The old version reset, read,
  // appended and re-read cell by cell, so every cell forced its own layout of
  // the whole table — two per cell. On 500 Ingredients rows that pass took
  // 2.5 s (10 s with Hazards filled in), most of the lag switching to Table
  // view; batched it is ~100 ms. Every cell is now measured in the same state
  // (all chips visible), so the result no longer depends on row order: before,
  // each cell that hid chips narrowed the auto-width column for the cells after
  // it, which then hid more than they needed to.
  function flFitChips(root) {
    var scope = (root && root.querySelectorAll) ? root : document;
    var cells = scope.querySelectorAll('.chip-fit');
    var gap = 3, c, k, w;
    // 1. Write: drop each old pill and show every chip.
    var kidsOf = [];
    for (c = 0; c < cells.length; c++) {
      var oldPill = cells[c].querySelector(':scope > .chip-more');
      if (oldPill) oldPill.remove();
      var kids = [];
      for (k = 0; k < cells[c].children.length; k++) kids.push(cells[c].children[k]);
      for (k = 0; k < kids.length; k++) kids[k].style.display = '';
      kidsOf.push(kids);
    }
    // 2. Read (one layout): each cell's room and its chips' widths. 3px margin
    //    keeps the pill off the clip edge.
    var avail = [], widths = [], over = [];
    for (c = 0; c < cells.length; c++) {
      avail[c] = cells[c].clientWidth - 3;
      if (avail[c] <= 0) continue;                             // hidden / not laid out
      var ws = [], total = 0;
      for (w = 0; w < kidsOf[c].length; w++) {
        ws[w] = kidsOf[c][w].offsetWidth;
        total += ws[w] + (w ? gap : 0);
      }
      widths[c] = ws;
      if (total > avail[c]) over.push(c);                      // else all fit
    }
    // 3. Write: a pill on every overflowing cell.
    var pills = [];
    for (var o = 0; o < over.length; o++) {
      var pill = document.createElement('span');
      pill.className = 'chip-more';
      pill.tabIndex = 0;
      cells[over[o]].appendChild(pill);
      pills.push(pill);
    }
    // 4. Read (one layout): the pill widths.
    var pillW = [];
    for (o = 0; o < pills.length; o++) pillW[o] = pills[o].offsetWidth + gap;
    // 5. Write: keep as many leading chips as fit alongside the pill.
    for (o = 0; o < over.length; o++) {
      c = over[o];
      var used = 0, shown = 0;
      for (var s = 0; s < kidsOf[c].length; s++) {
        var add = widths[c][s] + (shown ? gap : 0);
        if (used + add + pillW[o] > avail[c]) break;
        used += add; shown++;
      }
      for (var h = shown; h < kidsOf[c].length; h++) kidsOf[c][h].style.display = 'none';
      var hidden = kidsOf[c].length - shown;
      if (hidden <= 0) { pills[o].remove(); continue; }
      pills[o].textContent = '+' + hidden;
    }
  }

  // Build the hover-popover contents for a "+N" pill: every chip in the
  // parent `.chip-fit` (including the hidden ones), wrapped so they flow.
  function chipMoreHtml(pill) {
    var cell = pill.parentNode;
    var out = '';
    for (var i = 0; i < cell.children.length; i++) {
      var ch = cell.children[i];
      if (ch === pill) continue;
      out += ch.outerHTML.replace(/display:\s*none;?/i, '');
    }
    return '<div class="fl-chip-pop-row">' + out + '</div>';
  }

  var hoverTarget = null;
  function showHover(target, html) {
    var pop = ensureHover();
    pop.innerHTML = html;
    pop.style.display = 'block';
    place(pop, target);
    hoverTarget = target;
  }
  function hideHover() { if (hoverPop) hoverPop.style.display = 'none'; hoverTarget = null; }

  document.addEventListener('mouseover', function (e) {
    var pill = e.target.closest && e.target.closest('.chip-more');
    if (pill) { showHover(pill, chipMoreHtml(pill)); return; }
    var hp = e.target.closest && e.target.closest('[data-hoverpop]');
    if (hp) {
      // Only bother if the cell's text is actually clipped.
      var clip = hp.querySelector('.cell-clip') || hp;
      if (clip.scrollWidth <= clip.clientWidth + 1 && !hp.dataset.hoverpopForce) return;
      var full = hp.getAttribute('data-hoverpop');
      if (full) showHover(hp, '<div class="fl-cell-pop-text">' + full + '</div>');
    }
  });
  document.addEventListener('mouseout', function (e) {
    if (!hoverTarget) return;
    var to = e.relatedTarget;
    if (to && (hoverTarget.contains(to) || (hoverPop && hoverPop.contains(to)))) return;
    hideHover();
  });

  // Hover popovers hide on scroll (position:fixed → they'd otherwise detach) and
  // on Escape.
  window.addEventListener('scroll', hideHover, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hideHover(); });

  // Re-fit on viewport width changes (debounced). Column drag-resize calls
  // flFitChips directly from columns.js.
  var t = null;
  window.addEventListener('resize', function () {
    clearTimeout(t); t = setTimeout(function () { flFitChips(document); }, 120);
  });

  window.flFitChips = flFitChips;
})();
