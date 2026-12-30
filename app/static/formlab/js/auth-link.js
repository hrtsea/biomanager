// The links in our sign-in emails open here (auth/index.html): localhost:60000/auth/?reset=<code>, not a supabase.co address.
// The code is used only when the person presses the button, so a mail scanner that opens the link can't spend it.
// Then the page goes on exactly as Supabase's own link did: the same page, the same #access_token=… / #message=… / #error=….
// Where it goes comes from the kind of link, never from the address, so a made-up link can't send anyone elsewhere.
(function (root) {
  var KINDS = {
    confirm: { type: 'signup', to: '/welcome/', title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.c6c9e6fb14", { defaultValue: "Confirm your email" }) : ('Confirm your email')), text: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.5f56f6d530", { defaultValue: "Confirm your email to activate your account." }) : ('Confirm your email to activate your account.')), go: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.b564c95ab0", { defaultValue: "Confirm email" }) : ('Confirm email')), again: [(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.7d82f238c1", { defaultValue: "Start again" }) : ('Start again')), '/pro/'] },
    signin: { type: 'magiclink', to: '/welcome/', title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.c6c9e6fb14", { defaultValue: "Confirm your email" }) : ('Confirm your email')), text: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.3ca9ebcbe9", { defaultValue: "Confirm your email to finish setting up." }) : ('Confirm your email to finish setting up.')), go: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.b564c95ab0", { defaultValue: "Confirm email" }) : ('Confirm email')), again: [(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.7d82f238c1", { defaultValue: "Start again" }) : ('Start again')), '/pro/'] },
    reset: { type: 'recovery', to: '/signin/', title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.2828cabad8", { defaultValue: "Reset your password" }) : ('Reset your password')), text: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.037e4a0692", { defaultValue: "Continue to choose a new password." }) : ('Continue to choose a new password.')), go: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.7be6867a4f", { defaultValue: "Continue" }) : ('Continue')), again: [(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.e58a703fde", { defaultValue: "Send a new link" }) : ('Send a new link')), '/signin/?reset=1'] },
    invite: { type: 'invite', to: '/', title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.f9ec7b5998", { defaultValue: "Join TTLab" }) : ('Join TTLab')), text: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.201b3ad9b7", { defaultValue: "Accept the invite to set up your account." }) : ('Accept the invite to set up your account.')), go: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.09647faf61", { defaultValue: "Accept invite" }) : ('Accept invite')), again: [(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.752405efd6", { defaultValue: "Go to sign in" }) : ('Go to sign in')), '/signin/'] },
    change: { type: 'email_change', to: '/signin/?email_change=1', title: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.5cf51358ac", { defaultValue: "Confirm your email change" }) : ('Confirm your email change')), text: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.99c18ab33d", { defaultValue: "It changes once both addresses confirm." }) : ('It changes once both addresses confirm.')), go: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.274045adff", { defaultValue: "Confirm the change" }) : ('Confirm the change')), again: [(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.88eb208335", { defaultValue: "Go to TTLab" }) : ('Go to TTLab')), '/'] },
  };

  // ?reset=<code> → { kind, code }; null when it isn't one of ours.
  function read(search) {
    var q = new URLSearchParams(search);
    for (var k in KINDS) { var c = q.get(k); if (c && /^[\w-]{20,200}$/.test(c)) return { kind: k, code: c }; }
    return null;
  }

  // Where to go with Supabase's answer. null: the code was used or expired.
  function next(kind, status, body) {
    var K = KINDS[kind], b = body || {}, h = new URLSearchParams();
    if (status >= 200 && status < 300 && b.access_token) {
      ['access_token', 'expires_at', 'expires_in', 'refresh_token', 'token_type'].forEach(function (f) { if (b[f] != null) h.set(f, b[f]); });
      h.set('type', K.type);
      return K.to + '#' + h;
    }
    // The first of the two email-change links: confirmed, no sign-in yet.
    if (status >= 200 && status < 300 && kind === 'change') { h.set('message', b.msg || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.js.text.c045ed7173", { defaultValue: "Confirmation link accepted" }) : ('Confirmation link accepted'))); return K.to + '#' + h; }
    return null;
  }

  root.flAuthLink = { KINDS: KINDS, read: read, next: next };
  if (!root.document || !root.document.getElementById('t')) return;

  var $ = function (id) { return document.getElementById(id); }, T = $('t'), M = $('m'), B = $('b'), A = $('a');
  var link = read(location.search), K = link && KINDS[link.kind];
  function expired() {
    T.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.text.assigned.682dede66e", { defaultValue: "Link expired" }) : ('Link expired'));
    M.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.text.assigned.92c87ad567", { defaultValue: "It was already used, or it’s too old.{{p0}}", p0: link && link.kind === 'change' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.text.assigned.cc2c641e5c", { defaultValue: "Start the change again in Settings › Security." }) : (' Start the change again in Settings › Security.')) : link && link.kind === 'invite' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.text.assigned.914d9c7425", { defaultValue: "Ask for a new invite." }) : (' Ask for a new invite.')) : '' }) : ('It was already used, or it’s too old.' + (link && link.kind === 'change' ? ' Start the change again in Settings › Security.' : link && link.kind === 'invite' ? ' Ask for a new invite.' : '')));
    var again = K ? K.again : [(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.object.752405efd6", { defaultValue: "Go to sign in" }) : ('Go to sign in')), '/signin/'];
    B.hidden = true; A.hidden = false; A.textContent = again[0]; A.href = again[1];
  }
  if (!link) { expired(); return; }
  T.textContent = K.title; M.textContent = K.text; B.textContent = K.go; B.hidden = false;
  document.title = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.attr.title.6262e5aaaf", { defaultValue: "{{p0}} - TTLab", p0: K.title }) : (K.title + ' - TTLab'));

  B.addEventListener('click', function () {
    B.disabled = true;
    var retry = function (why) { B.disabled = false; M.textContent = why; };
    var stop = new AbortController(), timer = setTimeout(function () { stop.abort(); }, 20000);
    fetch(root.FL_DB.url + '/auth/v1/verify', { method: 'POST', signal: stop.signal, headers: { 'Content-Type': 'application/json', apikey: root.FL_DB.key },
      body: JSON.stringify({ type: K.type, token_hash: link.code }) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (body) {
          if (r.status === 429) return retry((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.call.bf6af85240", { defaultValue: "Too many tries. Wait a minute and try again." }) : ('Too many tries. Wait a minute and try again.')));
          if (r.status >= 500) return retry((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.call.6f0c7a0f28", { defaultValue: "That didn’t go through. Try again in a moment." }) : ('That didn’t go through. Try again in a moment.')));
          var to = next(link.kind, r.status, body);
          if (to) location.replace(to); else expired();
        });
      })
      .catch(function () { retry((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.auth-link.ui.call.47189f5523", { defaultValue: "That didn’t go through. Check your connection and try again." }) : ('That didn’t go through. Check your connection and try again.'))); })
      .finally(function () { clearTimeout(timer); });
  });
})(typeof window !== 'undefined' ? window : globalThis);
