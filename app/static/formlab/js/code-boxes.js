var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// Six digit boxes for a one-time code: the sign-in page and the in-app code prompt (same as the platform console).
// Typing moves on, a paste or autofill spreads across the boxes, and the sixth digit calls onDone.
(function () {
  function html() {
    let boxes = '';
    for (let i = 0; i < 6; i++) {
      boxes += '<input type="text" inputmode="numeric" aria-label="' + flMsg('ui.cb.digit', { p0: i + 1 }, "Digit {{p0}}") + '" autocomplete="' + (i === 0 ? 'one-time-code' : 'off') + '">';
    }
    return '<div class="fl-code-boxes" role="group" aria-label="' + flMsg('ui.cb.group_aria', null, "6-digit code") + '">' + boxes + '</div>';
  }

  function wire(root, onDone) {
    const inputs = Array.from(root.querySelectorAll('.fl-code-boxes input'));
    const value = () => inputs.map((el) => el.value).join('');
    const fill = (from, text) => {
      const digits = String(text).replace(/\D/g, '').slice(0, 6 - from).split('');
      digits.forEach((d, n) => { inputs[from + n].value = d; });
      inputs[Math.min(from + digits.length, 5)].focus();
      if (digits.length && /^\d{6}$/.test(value())) onDone(value());
    };
    inputs.forEach((el, i) => {
      el.addEventListener('input', () => {
        const typed = el.value;
        el.value = '';
        if (typed) fill(i, typed);   // autofill puts all six in the first box
      });
      el.addEventListener('focus', () => el.select());   // typing replaces what's there
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Backspace' && !el.value && i > 0) { e.preventDefault(); inputs[i - 1].value = ''; inputs[i - 1].focus(); }
        if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); inputs[i - 1].focus(); }
        if (e.key === 'ArrowRight' && i < 5) { e.preventDefault(); inputs[i + 1].focus(); }
      });
      el.addEventListener('paste', (e) => {
        e.preventDefault();
        fill(i, (e.clipboardData || window.clipboardData).getData('text'));
      });
    });
    setTimeout(() => inputs[0].focus(), 40);
    return { value, focus: () => inputs[0].focus() };
  }

  window.flCodeBoxes = { html, wire };
})();
