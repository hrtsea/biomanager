var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// TOPBAR OVERFLOW — universal "⋯ More" menu for the action bar
// ------------------------------------------------------------
// Each view fills #topbar-actions with a different set of buttons; on narrow
// screens (and phones especially) they don't all fit. Rather than a blind
// horizontal swipe-scroller, this is a "priority-plus" controller: it measures
// the available width and moves the buttons that don't fit into a single "⋯"
// overflow menu, newest/lowest-priority first. The PRIMARY action (.btn-primary)
// is kept visible as long as possible.
//
// Two per-button hints let a view shape the result without bespoke wiring:
//   • data-of="always"  — force this button into the ⋯ menu regardless of
//                          width (a secondary/rarely-used action that should
//                          never claim a top-level slot).
//   • data-of="first"   — folds before the others (a locked Pro button).
//   • data-of-sep="before" — draw a divider above this item in the menu (marks
//                          a group boundary; ignored if it would be first).
//   • class "btn-danger" — destructive actions are always sorted to the BOTTOM
//                          of the menu, under a divider, so Delete is never
//                          adjacent to the primary and never a stray click.
// Menu order is rebuilt deterministically each pass from a stable per-button
// source index (_flIdx, captured the first time a fresh button set is seen),
// so expand→collapse→expand cycles never scramble the order.
//
// Universal by design — it reacts to whatever buttons a view injects (via a
// MutationObserver on #topbar-actions) and to width changes (ResizeObserver),
// so no per-view wiring is needed beyond the optional hints above.
(function () {
  'use strict';
  if (typeof document === 'undefined') return;

  var LAYING_OUT = false;     // re-entrancy guard for the rAF pass
  var rafPending = false;
  var mo = null;              // MutationObserver (paused during our own DOM writes)

  function actionsEl() { return document.getElementById('topbar-actions'); }

  // Width the actions bar may occupy = topbar inner width − the left group's
  // (title + nav) width − gap. The TITLE is reserved (it stays visible, capped by
  // CSS max-width + ellipsis); buttons that don't fit in what's left overflow into
  // the ⋯ menu. Both the left group and the actions bar are flex-shrink:0, so the
  // left group's measured width is stable across the fit loop.
  function availWidth(actions) {
    var tb = document.getElementById('topbar');
    if (!tb) return actions.clientWidth;
    var left = tb.firstElementChild;        // the title/nav wrapper
    var leftW = (left && left !== actions.parentNode) ? left.getBoundingClientRect().width : 0;
    var cs = getComputedStyle(tb);
    var inner = tb.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    var avail = inner - leftW - 14;         // 14 ≈ flex gap + small buffer
    // The workflow strip (js/workflow-strip.js) wants the TRUE centre of the bar
    // on every page: keep the buttons right of centre + half the strip + a gap,
    // folding one more into ⋯ rather than letting the strip slide.
    try {
      var wf = (typeof window._wfReserve === 'function') ? window._wfReserve() : 0;
      if (wf > 0) avail = Math.min(avail, inner / 2 - wf / 2 - 12);
    } catch (_) {}
    return avail;
  }

  // The "⋯" trigger + its dropdown panel, created once and re-homed into the
  // actions bar whenever a view rebuilds it.
  function ensureWidget(actions) {
    var of = actions.querySelector(':scope > .topbar-of');
    if (of) return of;
    of = document.createElement('div');
    of.className = 'topbar-of';
    var moreActionsLabel = flMsg('ui.topovf.more_actions', null, "More actions");
    of.innerHTML =
      '<button type="button" class="btn btn-secondary topbar-of-btn" aria-haspopup="true" aria-expanded="false" title="' + moreActionsLabel + '" aria-label="' + moreActionsLabel + '">' +
        '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">' +
          '<circle cx="3" cy="8" r="1.5"/><circle cx="8" cy="8" r="1.5"/><circle cx="13" cy="8" r="1.5"/>' +
        '</svg>' +
      '</button>' +
      '<div class="topbar-of-menu" role="menu"></div>';
    actions.appendChild(of);
    var btn = of.querySelector('.topbar-of-btn');
    var menu = of.querySelector('.topbar-of-menu');
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = menu.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    // A click on any moved button should also close the menu.
    menu.addEventListener('click', function () {
      menu.classList.remove('open'); btn.setAttribute('aria-expanded', 'false');
    });
    return of;
  }

  function closeMenu(actions) {
    var of = actions && actions.querySelector(':scope > .topbar-of');
    if (!of) return;
    of.querySelector('.topbar-of-menu').classList.remove('open');
    of.querySelector('.topbar-of-btn').setAttribute('aria-expanded', 'false');
  }

  function layout() {
    var actions = actionsEl();
    if (!actions) return;

    // The Ingredients view manages its own responsive toolbar via CSS (it hides
    // Import/Export and folds them into its own ⋯ menu at ≤768px). Auto-collapsing
    // here on top of that would produce a SECOND, nested ⋯ — so skip this view
    // entirely, restoring any items we'd previously parked and removing our widget.
    if (document.body && document.body.dataset && document.body.dataset.view === 'ingredients') {
      LAYING_OUT = true;
      if (mo) mo.disconnect();
      try {
        var ofI = actions.querySelector(':scope > .topbar-of');
        if (ofI) {
          var menuI = ofI.querySelector('.topbar-of-menu');
          while (menuI && menuI.firstChild) actions.insertBefore(menuI.firstChild, ofI);
          ofI.remove();
        }
      } finally {
        if (mo) mo.observe(actions, { childList: true });
        LAYING_OUT = false;
      }
      return;
    }

    LAYING_OUT = true;
    if (mo) mo.disconnect();    // our DOM writes below must not retrigger us
    // Moving a button (insertBefore below) blurs it: the focused one gets its focus back at the end, or a keyboard
    // user's place in the bar was lost whenever a menu closed (Dec 2026 sweep, Tab and Enter in pickers).
    var hadFocus = document.activeElement;
    try {
      var of = ensureWidget(actions);
      var menu = of.querySelector('.topbar-of-menu');
      // A title we squeezed last time gets its CSS cap back before anything is measured.
      var h1 = document.querySelector('#topbar h1');
      if (h1 && h1.style.maxWidth) h1.style.maxWidth = '';

      // 1. Restore every real button from the menu back into the bar; drop any
      //    dividers we added (they're rebuilt from scratch below).
      var rn;
      while ((rn = menu.firstChild)) {
        if (rn.classList && rn.classList.contains('topbar-of-sep')) menu.removeChild(rn);
        else actions.insertBefore(rn, of);
      }
      Array.prototype.forEach.call(actions.querySelectorAll('.tb-compact'), function (el) { el.classList.remove('tb-compact'); });

      // 2. Establish a STABLE source order. The first time we see a fresh button
      //    set (a view just rebuilt the bar), the current DOM order is authoritative
      //    — stamp each button with its index. On later reflows the buttons already
      //    carry _flIdx, so re-sort the bar back into that order before re-collapsing
      //    (restore above can leave them jumbled after a resize cycle).
      var items = Array.prototype.filter.call(actions.children, function (c) { return c !== of; });
      if (items.some(function (el) { return el._flIdx == null; })) {
        items.forEach(function (el, i) { el._flIdx = i; });
      } else {
        items.sort(function (a, b) { return a._flIdx - b._flIdx; });
        items.forEach(function (el) { actions.insertBefore(el, of); });   // re-append in order, before ⋯
      }

      // 3. Pin the PRIMARY action to the far right: park the ⋯ widget just before
      //    it so overflow collapses to the primary's left and the primary always
      //    stays the right-most control. (No primary → ⋯ last.)
      var primaryEl = null;
      for (var pi = 0; pi < items.length; pi++) {
        if (items[pi].classList.contains('btn-primary')) { primaryEl = items[pi]; break; }
      }
      if (primaryEl) { if (of.nextElementSibling !== primaryEl) actions.insertBefore(of, primaryEl); }
      else if (actions.lastElementChild !== of) actions.appendChild(of);

      // 4. Collect parked buttons. First force-park every data-of="always" item so
      //    the width measurement below reflects their absence — EXCEPT one that has
      //    become the primary action (e.g. an "Arrange" button that flipped to a
      //    primary "✓ Done" in an edit mode). Parking the primary into ⋯ hides the
      //    only way out of the mode, so a primary always stays a top-level slot.
      var parked = [];
      items.forEach(function (el) {
        if (el.dataset && el.dataset.of === 'always' && !el.classList.contains('btn-primary')) {
          parked.push(el); el.remove();
        }
      });

      // 5. Width-collapse: if what's left still overflows, reveal ⋯ and move the
      //    rightmost non-primary, non-always button into the menu until it fits.
      of.style.display = parked.length ? '' : 'none';
      var avail = availWidth(actions);
      if (actions.scrollWidth > avail) {
        of.style.display = '';
        var guard = 0;
        while (actions.scrollWidth > avail && guard++ < 60) {
          var kids = Array.prototype.filter.call(actions.children, function (c) { return c !== of; });
          var pick = null;
          for (var i = kids.length - 1; i >= 0; i--) {
            if (!kids[i].classList.contains('btn-primary')) { pick = kids[i]; break; }
          }
          // A locked teaser folds before a button that works (Free's Discuss kept its place while Edit went into ⋯).
          for (var ti = 0; ti < kids.length; ti++) if (kids[ti].dataset && kids[ti].dataset.of === 'first') { pick = kids[ti]; break; }
          if (!pick) break;   // only the primary remains — stop
          pick.remove();
          parked.push(pick);
        }
      }
      // 5a. A ⋯ holding a single button saves next to nothing (Jun, 30 Nov: Test Analytics' ⋯ had only Ask AI). A button
      //     with a short form (its words in .tb-cta-label, an icon left) stays on the bar in that form instead.
      if (parked.length === 1 && parked[0].querySelector && parked[0].querySelector('.tb-cta-label')
          && !(parked[0].dataset && parked[0].dataset.of === 'always')) {
        var one = parked[0];
        actions.insertBefore(one, of);
        one.classList.add('tb-compact');
        of.style.display = 'none';
        if (actions.scrollWidth <= avail) parked = [];
        else { one.classList.remove('tb-compact'); one.remove(); of.style.display = ''; }
      }
      // 5b. Only the primary is left and it still runs past the edge (a phone): the
      //     title gives up the difference, so the main action is never off-screen.
      if (h1 && actions.scrollWidth > avail) {
        var over = actions.scrollWidth - avail;
        h1.style.maxWidth = Math.max(64, Math.floor(h1.getBoundingClientRect().width - over)) + 'px';
      }

      // 6. Rebuild the menu deterministically: non-danger items in source order,
      //    then a divider, then danger (Delete) items — so destructive actions
      //    always sit at the bottom, apart from everything else.
      if (parked.length) {
        var danger = [], normal = [];
        parked.forEach(function (el) {
          (el.classList.contains('btn-danger') ? danger : normal).push(el);
        });
        normal.sort(function (a, b) { return a._flIdx - b._flIdx; });
        danger.sort(function (a, b) { return a._flIdx - b._flIdx; });
        // data-of-sep="before" → a divider ahead of this item (group boundary,
        // e.g. "next step | output + sharing"). Skipped when it would lead the menu.
        normal.forEach(function (el) {
          if (el.dataset && el.dataset.ofSep === 'before' && menu.childNodes.length) {
            var gsep = document.createElement('div');
            gsep.className = 'topbar-of-sep';
            menu.appendChild(gsep);
          }
          menu.appendChild(el);
        });
        if (danger.length) {
          if (normal.length) {
            var sep = document.createElement('div');
            sep.className = 'topbar-of-sep';
            menu.appendChild(sep);
          }
          danger.forEach(function (el) { menu.appendChild(el); });
        }
        of.style.display = '';
      } else {
        of.style.display = 'none';
      }
    } finally {
      if (hadFocus && hadFocus !== document.body && hadFocus !== document.activeElement && hadFocus.isConnected && actions.contains(hadFocus)) {
        try { hadFocus.focus({ preventScroll: true }); } catch (_) {}
      }
      if (mo) mo.observe(actions, { childList: true });
      LAYING_OUT = false;
    }
  }

  function schedule() {
    if (LAYING_OUT || rafPending) return;
    rafPending = true;
    requestAnimationFrame(function () { rafPending = false; layout(); });
  }

  // Views that mutate a button's class/attributes in place (e.g. flipping an
  // "Arrange" button to a primary "✓ Done") change nothing in #topbar-actions'
  // childList, so the MutationObserver never fires. They call this to request a
  // re-layout after such a change.
  window.flTopbarReflow = schedule;
  window.flTopbarLayoutNow = function () { if (!LAYING_OUT) layout(); };

  function init() {
    var actions = actionsEl();
    if (!actions) { setTimeout(init, 150); return; }

    // Re-flow when a view replaces the action buttons.
    mo = new MutationObserver(function () { if (!LAYING_OUT) schedule(); });
    mo.observe(actions, { childList: true });

    // Re-flow on width changes (window resize, sidebar collapse, etc.).
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(function () { if (!LAYING_OUT) schedule(); });
      ro.observe(actions);
      var tb = document.getElementById('topbar');
      if (tb) ro.observe(tb);
    }
    window.addEventListener('resize', schedule);

    // Outside-click closes the menu.
    document.addEventListener('click', function (e) {
      var a = actionsEl(); if (!a) return;
      var of = a.querySelector(':scope > .topbar-of');
      if (of && !of.contains(e.target)) closeMenu(a);
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeMenu(actionsEl()); });

    layout();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
