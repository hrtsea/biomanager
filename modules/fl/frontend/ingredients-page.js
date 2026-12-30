/* Page wiring for the fl Ingredient UI pilot: view preference lives in the
 * URL, never in localStorage, so there is no second copy of lab state. */
(function () {
  'use strict';
  const data = JSON.parse(document.getElementById('fl-ingredients-data').textContent);
  const params = new URLSearchParams(location.search);
  let view = ['cards', 'group', 'table'].includes(params.get('view')) ? params.get('view') : 'cards';

  function render() {
    document.getElementById('fl-ingredients-root').innerHTML =
      window.FlIngredients.renderIngredients(data, { view, groupField: 'ing_class' });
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

  window.BioActions.register({ flView });
  render();
})();
