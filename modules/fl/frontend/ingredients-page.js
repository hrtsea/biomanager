/* Page wiring for the fl Ingredient UI pilot: view preference lives in the
 * URL and filter chips live in memory, never in localStorage, so there is no
 * second copy of lab state. */
(function () {
  'use strict';
  const ui = window.FlIngredients;
  let data = JSON.parse(document.getElementById('fl-ingredients-data').textContent);
  const params = new URLSearchParams(location.search);
  let view = ['cards', 'group', 'table'].includes(params.get('view')) ? params.get('view') : 'cards';
  let filters = ui.emptyFilters();

  function render() {
    const shown = ui.applyFilters(data, filters);
    document.getElementById('fl-ingredients-filters').innerHTML = ui.filterChipsHtml(data, filters);
    const count = shown.length === data.length ? ''
      : `<p class="text-[12px] text-muted">${shown.length} / ${data.length}</p>`;
    document.getElementById('fl-ingredients-root').innerHTML =
      count + ui.renderIngredients(shown, { view, groupField: 'ing_class' });
    document.querySelectorAll('[data-on-click="flView"]').forEach((btn) => {
      const active = btn.getAttribute('data-arg') === view;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function flView(el) {
    view = el.getAttribute('data-arg');
    const url = new URL(location.href);
    url.searchParams.set('view', view);
    history.replaceState(null, '', url);
    render();
  }

  function flFilter(_arg, _event) {
    const field = this.getAttribute('data-field');
    const val = this.getAttribute('data-val');
    if (['used', 'hasSequence', 'hasTaxon'].includes(field)) {
      filters[field] = val;
    } else {
      const set = filters[field];
      const at = set.indexOf(val);
      if (at < 0) set.push(val); else set.splice(at, 1);
    }
    render();
  }

  function flClearFilters() {
    filters = ui.emptyFilters();
    render();
  }

  window.BioActions.register({ flView, flFilter, flClearFilters });
  render();
  // The first render is the server's; refresh from the module API after load.
  fetch('/api/fl/ingredients', { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : null))
    .then((body) => {
      if (!body || !body.ok) return;
      data = body.ingredients;
      render();
    })
    .catch(() => {});
})();
