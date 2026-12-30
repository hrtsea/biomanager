var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// The picture in Settings › Appearance: one captured Dashboard (sample data, no handlers), shown with the app's own
// styles.css, so it looks as the app does. js/views/appearance.js puts it in a frame and draws its three charts.
// To refresh it: open a Dashboard with the Showcase library and copy #app without its on* attributes.
const FL_APPEARANCE_SCREEN = `<div id="app">
<!-- Sidebar -->
<div id="sidebar">
<div id="sidebar-resizer"></div>
<div class="logo" translate="no">
<span class="logo-mark" aria-hidden="true">
<img src="/icns-svg/formlab-logos/favicon-blue.svg?v=6944d4976d" alt="" width="26" height="26" style="display:block">
</span>
<div class="logo-textwrap">
<div class="logo-text">TT<span>Lab</span><span class="logo-pro"><span>Pro</span></span><span class="logo-free"><span>Free</span></span></div>
<!-- Bumped every push (see CLAUDE.md). js/pwa.js polls this marker: a
MAJOR/MINOR change shows the "new version" banner, a BUG-FIX-only
bump lands silently on the user's next reload. To force the banner
for one release (a correctness fix that must be taken immediately),
add to <head>:  <meta name="fl-update-priority" content="required">
and remove it on the next push. -->
<div class="logo-version" id="app-version">v1.16.20 (build 45d)</div>
<a class="logo-site" id="app-site" target="_blank" rel="noopener">localhost:60000</a>
</div>
</div>
<nav>
<div class="nav-section" data-section="Overview" role="button" tabindex="0" aria-expanded="true">${flMsg('ui.dash.group.0', null, "Overview")}</div>
<div class="nav-item active" id="nav-dashboard">
<span class="icon"><img src="/icns-svg/menu-bar/house.svg?v=894fdd9145" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.page.dashboard', null, "Dashboard")}
</div>
<div class="nav-item" id="nav-projects">
<span class="icon"><img src="/icns-svg/workspace-files/folder.svg?v=3418e5e5a4" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.stat.projects', null, "Projects")}<span class="nav-count" data-count-key="projects">9</span>
</div>
<div class="nav-item" id="nav-inventory">
<span class="icon"><img src="/icns-svg/menu-bar/inventory.svg?v=73696fc8a6" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.link.inventory', null, "Inventory")}<span class="nav-count" data-count-key="inventory" aria-label="Pro">12</span>
</div>
<div class="nav-section" data-section="Library" role="button" tabindex="0" aria-expanded="true">${flMsg('ui.appscr.nav_library', null, "Library")}</div>
<div class="nav-item" id="nav-ingredients">
<span class="icon"><img src="/icns-svg/menu-bar/ingredients.svg?v=fd92e9fb15" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.stat.ingredients', null, "Ingredients")}<span class="nav-count" data-count-key="ingredients">85</span>
</div>
<div class="nav-item" id="nav-formulations">
<span class="icon"><img src="/icns-svg/menu-bar/formulas.svg?v=43baf9c27f" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.stat.formulas', null, "Formulas")}<span class="nav-count" data-count-key="formulations">24</span>
</div>
<div class="nav-item" id="nav-procedure-templates">
<span class="icon"><img src="/icns-svg/menu-bar/step-presets.svg?v=829dbf71ca" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.map.procedure_templates.name', null, "Step Presets")}<span class="nav-count" data-count-key="procedureTemplates" style="display: none;"></span>
</div>
<div class="nav-item" id="nav-templates">
<span class="icon"><img src="/icns-svg/menu-bar/test-panels.svg?v=03c4da87bc" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.stat.test_panels', null, "Test Panels")}<span class="nav-count" data-count-key="templates">9</span>
</div>
<div class="nav-item" id="nav-parameters">
<span class="icon"><img src="/icns-svg/menu-bar/test-methods.svg?v=3c68e50c27" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.map.parameters.name', null, "Test Methods")}<span class="nav-count" data-count-key="parameters">31</span>
</div>
<div class="nav-item" id="nav-equipment">
<span class="icon"><img src="/icns-svg/menu-bar/equipment.svg?v=075c0cbf03" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.map.equipment.name', null, "Equipment")}<span class="nav-count" data-count-key="equipment">41</span>
</div>
<div class="nav-item" id="nav-documents">
<span class="icon"><img src="/icns-svg/menu-bar/file.svg?v=8f35aeef55" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.link.documents', null, "Documents")}<span class="nav-count" data-count-key="documents">19</span>
</div>
<div class="nav-section" data-section="Lab" role="button" tabindex="0" aria-expanded="true">${flMsg('ui.dash.map.tier.lab', null, "Lab")}</div>
<div class="nav-item" id="nav-batches">
<span class="icon"><img src="/icns-svg/menu-bar/batches.svg?v=75566534c3" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.stat.batches', null, "Batches")}<span class="nav-count" data-count-key="batches">27</span>
</div>
<div class="nav-item" id="nav-samples">
<span class="icon"><img src="/icns-svg/menu-bar/samples.svg?v=1159df3feb" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.stat.samples', null, "Samples")}<span class="nav-count" data-count-key="samples">26</span>
</div>
<div class="nav-item" id="nav-testing">
<span class="icon"><img src="/icns-svg/menu-bar/test-reports.svg?v=c10516d302" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.stat.test_reports', null, "Test Reports")}<span class="nav-count" data-count-key="testResults">68</span>
</div>
<div class="nav-section" data-section="Analyze" role="button" tabindex="0" aria-expanded="true">${flMsg('ui.workflow.analyze', null, "Analyze")}</div>
<div class="nav-item" id="nav-doe-matrix">
<span class="icon"><img src="/icns-svg/menu-bar/doe-matrix.svg?v=582941cd3e" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span><span> <span translate="no">DOE</span> ${flMsg('ui.appscr.nav_matrix', null, "Matrix")}
</span></div>
<div class="nav-item" id="nav-find-results">
<span class="icon"><img src="/icns-svg/menu-bar/search.svg?v=a511dc8d72" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.map.find_results.name', null, "Find by Results")}
</div>
<div class="nav-item" id="nav-test-compare">
<span class="icon"><img src="/icns-svg/menu-bar/compare.svg?v=ee214f72c7" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.dash.map.test_compare.name', null, "Compare Results")}
</div>
<div class="nav-item" id="nav-stability">
<span class="icon"><img src="/icns-svg/menu-bar/sine-wave.svg?v=6b4bf12c00" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.test.stability_trends', null, "Stability &amp; Trends")}
</div>
<div class="nav-item" id="nav-test-analytics">
<span class="icon"><img src="/icns-svg/menu-bar/bar-graph.svg?v=6af1b5797f" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.page.test_analytics', null, "Test Analytics")}
</div>
<div class="nav-section" data-section="System" role="button" tabindex="0" aria-expanded="true">${flMsg('ui.appscr.nav_system', null, "System")}</div>
<div class="nav-item" id="nav-workflows">
<span class="icon"><img src="/icns-svg/menu-bar/workflows.svg?v=e0c990dc42" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.page.workflows', null, "Workflows")}
</div>
<div class="nav-item" id="nav-audit">
<span class="icon"><img src="/icns-svg/actions/history.svg?v=8fa9c7d365" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.tour.more.activity.title', null, "Activity")}
</div>
<div class="nav-item" id="nav-trash">
<span class="icon">⌫</span> ${flMsg('ui.page.trash', null, "Trash")}<span class="nav-count" data-count-key="trash" style="display: none;"></span>
</div>
<!-- Feedback is back in the SYSTEM list (Jun, 2026-10-05: four footer
items, not five). Help stays in the footer, which never scrolls. -->
<div class="nav-item" id="nav-support">
<span class="icon"><img src="/icns-svg/menu-bar/mail.svg?v=571b0e2cad" alt="" style="filter:brightness(0)invert(1);opacity:0.85"></span> ${flMsg('ui.tour.more.feedback.title', null, "Feedback")}
</div>
</nav>
<div class="sidebar-footer">
<div class="sidebar-account-wrap">
<div class="sidebar-account-popup" id="account-popup" role="menu" aria-hidden="true">
<div class="sidebar-account-popup-header">
<span>${flMsg('ui.appscr.accounts_more', null, "Accounts &amp; More")}</span>
<!-- (3) Sync lives here now, and ONLY while it is doing something.
An idle "Synced" row is a permanent label for a non-event; a
spinner that appears when work starts and leaves when it ends
is the actual signal. Shown by js/pro/index.js toggling
.syncing on this element. -->
<span class="spa-sync" id="account-sync" aria-live="polite"></span>
</div>
<div class="sidebar-account-popup-sub" translate="no">${flMsg('ui.appscr.local_only', null, "Local-only · no account")}</div>
<!-- Collapsed-only: at 48px the footer had four separate targets stacked
in a column and no room to label any of them. AI and Scan fold in
here instead, as their own group above Settings — the popup is the
space the collapsed rail doesn't have. Shown only by
\`#sidebar.collapsed\` (see styles.css); the footer buttons are the
expanded-mode home for these two and stay put there. -->
<button class="sidebar-account-popup-action spa-collapsed-only" id="account-ai-btn">
<span class="spa-ico">✦</span> ${flMsg('ui.ai.title', null, "AI Assistant")}
</button>
<button class="sidebar-account-popup-action spa-collapsed-only" id="account-scan-btn">
<span class="spa-ico"><svg viewBox="0 0 16 16" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="1" y="3" width="1" height="10"></rect><rect x="3" y="3" width="2" height="10"></rect><rect x="6" y="3" width="1" height="10"></rect><rect x="8" y="3" width="2" height="10"></rect><rect x="11" y="3" width="1" height="10"></rect><rect x="13" y="3" width="2" height="10"></rect></svg></span> ${flMsg('ui.appscr.scan_barcode', null, "Scan barcode")}
</button>
<button class="sidebar-account-popup-action spa-collapsed-only" id="account-help-btn">
<span class="spa-ico"><svg viewBox="0 0 64 64" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M 32.000114,3.9997559 A 28,28 0 0 0 3.9997559,32.000114 28,28 0 0 0 32.000114,59.999955 28,28 0 0 0 59.999955,32.000114 28,28 0 0 0 32.000114,3.9997559 Z m 0,4.0002726 A 24,24 0 0 1 56.000199,32.000114 24,24 0 0 1 32.000114,56.000199 24,24 0 0 1 8.0000285,32.000114 24,24 0 0 1 32.000114,8.0000285 Z"></path><path d="m 42.000012,22.994087 q 0,2.319528 -0.828403,4.142015 -0.828402,1.798817 -2.177516,3.195268 -1.325444,1.349113 -3.053256,2.532545 -1.727811,1.183433 -3.668641,2.29586 v 5.325447 h -4.236689 v -7.218939 q 1.538463,-0.875741 3.313612,-1.917161 1.798817,-1.041421 2.934912,-2.10651 1.372782,-1.23077 2.130179,-2.532546 0.757397,-1.325445 0.757397,-3.360949 0,-2.674558 -1.822486,-3.976333 -1.798818,-1.325445 -4.662725,-1.325445 -2.556214,0 -4.852073,0.804734 -2.272191,0.804734 -3.597636,1.633137 h -0.236686 v -4.828405 q 1.656806,-0.639053 4.189351,-1.136095 2.556215,-0.520711 4.828405,-0.520711 5.088761,0 8.023674,2.485209 2.958581,2.46154 2.958581,6.508879 z m -9.349118,26.958595 h -4.828405 v -4.994085 h 4.828405 z"></path></svg></span> ${flMsg('ui.appscr.help_tips', null, "Help &amp; tips")}
</button>
<div class="spa-divider spa-collapsed-only" role="separator"></div>
<button class="sidebar-account-popup-action" id="account-settings-btn">
<span class="spa-ico"><img src="/icns-svg/actions/cogwheel.svg?v=647f3cf745" alt=""></span> ${flMsg('ui.common.settings', null, "Settings")}
</button>
<!-- Free-only upgrade CTA. Hidden for Pro via \`body.signed-in #account-upgrade-btn\`
(the signed-in class is set from the fv_tier=pro cookie in the head bootstrap,
so core view code never branches on tier itself). Goes to the Pro sign-up /
checkout page (/pro/) — the store is open. -->
<button class="sidebar-account-popup-action" id="account-upgrade-btn">
<span class="spa-ico">✦</span> ${flMsg('ui.appscr.upgrade_pro', null, "Upgrade to Pro")}
</button>
<!-- 0270: the self-serve Team trial. js/team-trial.js shows it only when it applies (flTeamTrialMenu). -->
<button class="sidebar-account-popup-action" id="account-team-trial-btn" style="">
<span class="spa-ico">✦</span> ${flMsg('ui.tt.try_free_short', null, "Try Team free")}
</button>
<!-- Pro-only account switcher — navigates to the full /signin chooser PAGE
(not the in-app popup). Hidden on Free via CSS; revealed by
\`body.signed-in #account-switch-btn\`. -->
<button class="sidebar-account-popup-action" id="account-switch-btn" style="display:none">
<span class="spa-ico"><img src="/icns-svg/profile/person-in-circle.svg?v=2c003b1e08" alt=""></span> ${flMsg('ui.appscr.switch_account', null, "Switch account")}
</button>
<button class="sidebar-account-popup-action" id="account-action-btn">
<span class="spa-ico"><img src="/icns-svg/profile/person-in-circle.svg?v=2c003b1e08" alt=""></span> ${flMsg('ui.appscr.sign_in', null, "Sign In")}
</button>
</div>
<button class="sidebar-account" id="account-btn" aria-label="${flMsg('ui.appscr.account_aria', null, "Account (TTLab Free)")}">
<svg class="sidebar-account-avatar" viewBox="-21.3 -21.3 106.7 106.7" width="28" height="28" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
<path style="fill:currentColor" d="M 32.000114,0.99993896 A 31,31 0 0 0 0.99993896,32.000114 31,31 0 0 0 32.000114,62.999772 31,31 0 0 0 62.999772,32.000114 31,31 0 0 0 32.000114,0.99993896 Z m 0,5.00021164 A 26,26 0 0 1 58.000077,32.000114 26,26 0 0 1 32.000114,58.000077 26,26 0 0 1 6.0001506,32.000114 26,26 0 0 1 32.000114,6.0001506 Z"></path>
<circle style="fill:currentColor" cx="32.25" cy="23" r="11"></circle>
<path style="fill:currentColor" d="M 32.250228,40.000142 A 20,14 0 0 0 12.446785,52.041785 28,28 0 0 0 32.000114,59.999955 28,28 0 0 0 51.962203,51.634058 20,14 0 0 0 32.250228,40.000142 Z"></path>
</svg>
</button>
</div>
<button class="sidebar-scan" id="sidebar-scan-btn" aria-label="${flMsg('ui.appscr.scan_barcode_aria', null, "Scan a barcode")}">
<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
<rect x="1" y="3" width="1" height="10"></rect>
<rect x="3" y="3" width="2" height="10"></rect>
<rect x="6" y="3" width="1" height="10"></rect>
<rect x="8" y="3" width="2" height="10"></rect>
<rect x="11" y="3" width="1" height="10"></rect>
<rect x="13" y="3" width="2" height="10"></rect>
</svg>
</button>
<button class="sidebar-ai" aria-label="${flMsg('ui.ai.title', null, "AI Assistant")}">✦</button>
<!-- Help and Feedback sit in the footer, not the SYSTEM list, so they
stay in view at any window height (the nav scrolls; this row
doesn't). The collapsed rail folds them into the account popup. -->
<button class="sidebar-help" id="nav-help" aria-label="${flMsg('ui.appscr.help_tips', null, "Help &amp; tips")}"><svg viewBox="0 0 64 64" width="17" height="17" fill="currentColor" aria-hidden="true"><path d="M 32.000114,3.9997559 A 28,28 0 0 0 3.9997559,32.000114 28,28 0 0 0 32.000114,59.999955 28,28 0 0 0 59.999955,32.000114 28,28 0 0 0 32.000114,3.9997559 Z m 0,4.0002726 A 24,24 0 0 1 56.000199,32.000114 24,24 0 0 1 32.000114,56.000199 24,24 0 0 1 8.0000285,32.000114 24,24 0 0 1 32.000114,8.0000285 Z"></path><path d="m 42.000012,22.994087 q 0,2.319528 -0.828403,4.142015 -0.828402,1.798817 -2.177516,3.195268 -1.325444,1.349113 -3.053256,2.532545 -1.727811,1.183433 -3.668641,2.29586 v 5.325447 h -4.236689 v -7.218939 q 1.538463,-0.875741 3.313612,-1.917161 1.798817,-1.041421 2.934912,-2.10651 1.372782,-1.23077 2.130179,-2.532546 0.757397,-1.325445 0.757397,-3.360949 0,-2.674558 -1.822486,-3.976333 -1.798818,-1.325445 -4.662725,-1.325445 -2.556214,0 -4.852073,0.804734 -2.272191,0.804734 -3.597636,1.633137 h -0.236686 v -4.828405 q 1.656806,-0.639053 4.189351,-1.136095 2.556215,-0.520711 4.828405,-0.520711 5.088761,0 8.023674,2.485209 2.958581,2.46154 2.958581,6.508879 z m -9.349118,26.958595 h -4.828405 v -4.994085 h 4.828405 z"></path></svg></button>
<button class="sidebar-toggle" aria-label="${flMsg('ui.appscr.toggle_sidebar', null, "Toggle sidebar")}">‹</button>
</div>
</div>
<!-- Mobile sidebar backdrop (visible only when drawer is open on narrow viewports) -->
<div id="sidebar-backdrop"></div>
<!-- Main -->
<div id="main">
<div id="topbar">
<div class="tb-lead">
<!-- One frame holds both nav controls and the title, with forward on the
right of the title so the two triangles bracket what they move.
The mobile menu button lives INSIDE it too: floating mode gives the
bar no fill, so outside the frame it sat on the bare background and
all but vanished over a dark photo. -->
<div class="tb-frame">
<button id="mobile-menu-btn" aria-label="${flMsg('ui.appscr.open_menu', null, "Open menu")}">☰</button>
<button id="back-btn" class="tb-navbtn" aria-label="${flMsg('ui.appscr.go_back', null, "Go back")}" disabled=""><span class="fl-tri fl-tri-left"></span></button>
<h1 id="page-title">${flMsg('ui.dash.page.dashboard', null, "Dashboard")}</h1>
<button id="fwd-btn" class="tb-navbtn" aria-label="${flMsg('ui.appscr.go_forward', null, "Go forward")}" disabled=""><span class="fl-tri fl-tri-right"></span></button>
</div>
<!-- Team reviews (3A): what waits for you, on every page (js/review.js). -->
<button id="fl-review-pill" class="fl-review-topbar" type="button" hidden=""></button>
</div>
<nav id="topbar-wf" class="topbar-wf" aria-label="${flMsg('ui.workflow.aria', null, "Formulation workflow")}" style="transform: translateX(53px);"><a class="wf-step">${flMsg('ui.workflow.ingredients', null, "Ingredients")}</a><span class="wf-sep" aria-hidden="true">›</span><a class="wf-step">${flMsg('ui.workflow.formulas', null, "Formulas")}</a><span class="wf-sep" aria-hidden="true">›</span><a class="wf-step">${flMsg('ui.workflow.batches', null, "Batches")}</a><span class="wf-sep" aria-hidden="true">›</span><a class="wf-step">${flMsg('ui.workflow.samples', null, "Samples")}</a><span class="wf-sep" aria-hidden="true">›</span><a class="wf-step">${flMsg('ui.workflow.tests', null, "Tests")}</a><span class="wf-sep" aria-hidden="true">›</span><a class="wf-step">${flMsg('ui.workflow.analyze', null, "Analyze")}</a></nav><div class="actions" id="topbar-actions">
<button class="btn btn-secondary btn-print"><img class="print-icon" src="icns-svg/actions/printer.svg?v=c22bc95dcb" alt=""> ${flMsg('ui.dash.topbar.print_pdf', null, "Print PDF")}</button><button class="btn btn-secondary desktop-only" id="dash-preset-btn"><span class="dash-layout-glyph" aria-hidden="true"><span></span><span></span><span></span><span></span></span> ${flMsg('ui.dash.topbar.layout', null, "Layout")}</button><button class="btn btn-secondary fl-viewer-ok" id="dash-arrange-btn"><img class="svg-icon" src="icns-svg/actions/edit.svg?v=a518740d86" alt="" aria-hidden="true"> ${flMsg('ui.proj.arrange', null, "Arrange")}</button><div class="topbar-of" style="display: none;"><button type="button" class="btn btn-secondary topbar-of-btn" aria-haspopup="true" aria-expanded="false" aria-label="${flMsg('ui.proj.more_actions', null, "More actions")}"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><circle cx="3" cy="8" r="1.5"></circle><circle cx="8" cy="8" r="1.5"></circle><circle cx="13" cy="8" r="1.5"></circle></svg></button><div class="topbar-of-menu" role="menu"></div></div></div>
</div>
<div id="content">
<div style="margin-bottom:14px"><div class="fl-kpi-fold" data-kpi-fold="dashboard">
<button type="button" class="fl-kpi-fold-h" aria-expanded="true" aria-label="${flMsg('ui.appscr.fold_overview', null, "Fold the overview")}">
<span class="fl-kpi-fold-caret" aria-hidden="true"><span class="fl-tri fl-tri-down"></span></span>
<span class="fl-kpi-fold-title">${flMsg('ui.dash.group.0', null, "Overview")}</span>
<span class="fl-kpi-fold-sum"><span class="fl-kpi-sum-item">${flMsg('ui.appscr.kpi_projects', null, "9 projects")}</span><span class="fl-kpi-sum-sep" aria-hidden="true">·</span><span class="fl-kpi-sum-item">${flMsg('ui.appscr.kpi_ingredients', null, "85 ingredients")}</span><span class="fl-kpi-sum-sep" aria-hidden="true">·</span><span class="fl-kpi-sum-item">${flMsg('ui.appscr.kpi_formulas', null, "24 formulas")}</span><span class="fl-kpi-sum-sep" aria-hidden="true">·</span><span class="fl-kpi-sum-item">${flMsg('ui.appscr.kpi_batches', null, "27 batches")}</span><span class="fl-kpi-sum-sep" aria-hidden="true">·</span><span class="fl-kpi-sum-item">${flMsg('ui.appscr.kpi_samples', null, "26 samples")}</span><span class="fl-kpi-sum-sep" aria-hidden="true">·</span><span class="fl-kpi-sum-item">${flMsg('ui.appscr.kpi_test_reports', null, "68 test reports")}</span><span class="fl-kpi-sum-sep" aria-hidden="true">·</span><span class="fl-kpi-sum-item">${flMsg('ui.appscr.kpi_test_panels', null, "9 test panels")}</span></span>
</button>
<div class="fl-kpi-fold-body">
<div class="dash-header-block" data-hblock="stats" style="margin-bottom:20px">
<button class="dash-header-close">×</button>
<div class="stat-grid">
<div class="stat-card green"><div class="label">${flMsg('ui.dash.stat.projects', null, "Projects")}</div><div class="value" translate="no">9</div></div>
<div class="stat-card blue"><div class="label">${flMsg('ui.dash.stat.ingredients', null, "Ingredients")}</div><div class="value" translate="no">85</div></div>
<div class="stat-card blue"><div class="label">${flMsg('ui.dash.stat.formulas', null, "Formulas")}</div><div class="value" translate="no">24</div></div>
<div class="stat-card amber"><div class="label">${flMsg('ui.dash.stat.batches', null, "Batches")}</div><div class="value" translate="no">27</div></div>
<div class="stat-card amber"><div class="label">${flMsg('ui.dash.stat.samples', null, "Samples")}</div><div class="value" translate="no">26</div></div>
<div class="stat-card blue"><div class="label">${flMsg('ui.dash.stat.test_reports', null, "Test Reports")}</div><div class="value" translate="no">68</div></div>
<div class="stat-card"><div class="label">${flMsg('ui.dash.stat.test_panels', null, "Test Panels")}</div><div class="value" translate="no">9</div></div>
</div>
</div>
</div>
</div></div>
<div id="dash-grid" class="dash-grid dash-starter" data-cols="3">
<div class="dash-panel" data-pid="recent-forms" data-span="2" data-rowspan="1" style="grid-column:span 2;grid-row:span 1">
<div class="card" style="height:100%;display:flex;flex-direction:column">
<div class="card-header" style="flex-shrink:0">
<div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0">
<span class="dash-drag-handle">⠿</span>
<h2 style="font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${flMsg('ui.dash.panel.recent_forms', null, "Recent Formulas")}</h2>
</div>
<div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
<button class="btn btn-primary fl-viewer-ok btn-sm">${flMsg('ui.dash.link.view_all', null, "View All")}</button>
</div>
</div>
<div class="dash-panel-body" style="flex:1;min-height:0;overflow:auto;padding:0">
<div class="table-wrap"><table>
<thead><tr><th>${flMsg('ui.col.name', null, "Name")}</th><th>${flMsg('ui.col.version', null, "Version")}</th><th>${flMsg('ui.col.status', null, "Status")}</th></tr></thead>
<tbody>
<tr>
<td><a style="color:var(--primary);cursor:pointer" data-formula-popover-id="form-matte-white" translate="no">Interior Matte White — Premium</a></td>
<td translate="no">1.0</td>
<td><span class="badge badge-green">${flMsg('ui.test.approved', null, "Approved")}</span></td>
</tr><tr>
<td><a style="color:var(--primary);cursor:pointer" data-formula-popover-id="form-matte-econ" translate="no">Interior Matte White — Value</a></td>
<td translate="no">1.0</td>
<td><span class="badge badge-green">${flMsg('ui.test.approved', null, "Approved")}</span></td>
</tr><tr>
<td><a style="color:var(--primary);cursor:pointer" data-formula-popover-id="form-mill-base" translate="no">White Mill Base (grind)</a></td>
<td translate="no">1.0</td>
<td><span class="badge badge-green">${flMsg('ui.test.approved', null, "Approved")}</span></td>
</tr><tr>
<td><a style="color:var(--primary);cursor:pointer" data-formula-popover-id="form-matte-sage" translate="no">Interior Matte — Sage</a></td>
<td translate="no">1.0</td>
<td><span class="badge badge-green">${flMsg('ui.test.approved', null, "Approved")}</span></td>
</tr><tr>
<td><a style="color:var(--primary);cursor:pointer" data-formula-popover-id="form-bright-serum" translate="no">Brightening Serum 5% — Niacinamide + Peptide</a></td>
<td translate="no">1.0</td>
<td><span class="badge badge-green">${flMsg('ui.test.approved', null, "Approved")}</span></td>
</tr>
</tbody>
</table></div>
</div>
</div>
<button class="dash-close">×</button>
<div class="dash-resize-handle"></div>
</div><div class="dash-panel" data-pid="form-status" data-span="1" data-rowspan="1" style="grid-column:span 1;grid-row:span 1">
<div class="card" style="height:100%;display:flex;flex-direction:column">
<div class="card-header" style="flex-shrink:0">
<div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0">
<span class="dash-drag-handle">⠿</span>
<h2 style="font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${flMsg('ui.dash.panel.form_status', null, "Formula Status")}</h2>
</div>
<div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
</div>
</div>
<div class="dash-panel-body" style="flex:1;min-height:0;overflow:hidden;padding:12px 16px">
<div class="fl-chart-box" style="position:relative;width:100%;height:100%;min-height:0"><div class="ap-donut" data-d="20,4"></div></div>
</div>
</div>
<button class="dash-close">×</button>
<div class="dash-resize-handle"></div>
</div><div class="dash-panel" data-pid="needs-attention" data-span="2" data-rowspan="2" style="grid-column:span 2;grid-row:span 2">
<div class="card" style="height:100%;display:flex;flex-direction:column">
<div class="card-header" style="flex-shrink:0">
<div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0">
<span class="dash-drag-handle">⠿</span>
<h2 style="font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${flMsg('ui.dash.panel.needs_attention', null, "Needs Attention")}</h2>
</div>
<div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
<span class="dash-att-level" role="group" aria-label="${flMsg('ui.dash.att.level_aria', null, "Attention level")}"><button type="button" data-level="critical" class="fl-viewer-ok">${flMsg('ui.dash.att.level.critical', null, "Critical")}</button><button type="button" data-level="important" class="fl-viewer-ok on">${flMsg('ui.dash.att.level.important', null, "Important")}</button><button type="button" data-level="all" class="fl-viewer-ok">${flMsg('ui.dash.att.level.all', null, "All")}</button></span>
</div>
</div>
<div class="dash-panel-body" style="flex:1;min-height:0;overflow:auto;padding:0">
<div class="dash-attention"><div class="dash-att-row is-high" data-att-key="stability-watch" data-return-fallback=".dash-att-row[data-att-key=&quot;stability-watch&quot;]">
<div class="dash-att-head">
<span class="dash-att-count" style="color:var(--dk-red-fg, #dc2626)">15</span>
<span class="dash-att-label">${flMsg('ui.dash.sig.stab_risk_many', null, "stability studies at risk")}</span>
<span class="dash-att-tools">
<button type="button" class="dash-att-seen fl-viewer-ok">${flMsg('ui.dash.att.seen_btn', null, "Seen")}</button>
<a class="dash-att-jump" data-return-flash="" data-row-id="att-stability-watch" aria-label="${flMsg('ui.appscr.att_open_stability', null, "Open the 3 pH studies in Stability")}">→</a>
</span>
</div>
<div class="dash-att-items"><a class="dash-att-chip" data-return-flash="" data-row-id="att-stability-watch--0" translate="no">Brightening Serum 5% — Niacinamide + Peptide · 50 °C · pH</a><a class="dash-att-chip" data-return-flash="" data-row-id="att-stability-watch--1" translate="no">Brightening Serum 5% — Niacinamide + Peptide · 50 °C · Niacinamide assay</a><a class="dash-att-chip" data-return-flash="" data-row-id="att-stability-watch--2" translate="no">Vanilla Protein Shake — RTD · pH</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-stability-watch--3" translate="no">Interior Matte White — Value · Scrub resistance</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-stability-watch--4" translate="no">Interior Matte White — Value · Gloss (60°)</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-stability-watch--5" translate="no">Brightening Serum 5% — Niacinamide + Peptide · 40 °C · pH</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-stability-watch--6" translate="no">Interior Matte White — Premium · Viscosity (KU)</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-stability-watch--7" translate="no">Vanilla Protein Shake — RTD · Viscosity</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-stability-watch--8" translate="no">Brightening Serum 5% — Niacinamide + Peptide · 50 °C · Viscosity</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-stability-watch--9" translate="no">Brightening Serum 5% — Niacinamide + Peptide · 40 °C · Niacinamide assay</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-stability-watch--10" translate="no">IR Tablet 250 mg — Standard · Dissolution (30 min)</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-stability-watch--11" translate="no">Daily Clarifying Shampoo · pH</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-stability-watch--12" translate="no">Daily Clarifying Shampoo · Foam height (cylinder)</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-stability-watch--13" translate="no">Vanilla Protein Shake — RTD · Aerobic plate count</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-stability-watch--14" translate="no">Vanilla Protein Shake — RTD · Protein assay</a><button type="button" class="dash-att-more" data-more="${flMsg('ui.appscr.more_12', null, "+12 more")}">${flMsg('ui.appscr.more_12', null, "+12 more")}</button></div>
</div><div class="dash-att-row is-high" data-att-key="out-of-spec" data-return-fallback=".dash-att-row[data-att-key=&quot;out-of-spec&quot;]">
<div class="dash-att-head">
<span class="dash-att-count" style="color:var(--dk-red-fg, #dc2626)">11</span>
<span class="dash-att-label">${flMsg('ui.dash.sig.reading_oos_many', null, "readings out of spec")}</span>
<span class="dash-att-tools">
<button type="button" class="dash-att-seen fl-viewer-ok">${flMsg('ui.dash.att.seen_btn', null, "Seen")}</button>
<a class="dash-att-jump" data-return-flash="" data-row-id="att-out-of-spec" aria-label="${flMsg('ui.appscr.att_open_readings', null, "Open the reports holding these readings in Test Reports")}">→</a>
</span>
</div>
<div class="dash-att-items"><a class="dash-att-chip" data-return-flash="" data-row-id="att-out-of-spec-tr-paint-e-rep-1" translate="no">Interior Matte White — Value · Scrub resistance</a><a class="dash-att-chip" data-return-flash="" data-row-id="att-out-of-spec-tr-serum-50-3" translate="no">Brightening Serum 5% — Niacinamide + Peptide · pH</a><a class="dash-att-chip" data-return-flash="" data-row-id="att-out-of-spec-tr-serum-50-3-2" translate="no">Brightening Serum 5% — Niacinamide + Peptide · Niacinamide assay</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-out-of-spec-tr-shake-3" translate="no">Vanilla Protein Shake — RTD · Sensory (vanilla)</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-out-of-spec-tr-shake-3-4" translate="no">Vanilla Protein Shake — RTD · pH</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-out-of-spec-tr-epoxy-kit-90" translate="no">Floor Coat 2K — index 90 · Shore D hardness</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-out-of-spec-tr-epoxy-kit-90-6" translate="no">Floor Coat 2K — index 90 · Glass transition (Tg, DSC)</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-out-of-spec-tr-epoxy-kit-90-7" translate="no">Floor Coat 2K — index 90 · Taber abrasion (CS-17)</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-out-of-spec-tr-epoxy-kit-110" translate="no">Floor Coat 2K — index 110 · Shore D hardness</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-out-of-spec-tr-epoxy-kit-110-9" translate="no">Floor Coat 2K — index 110 · Glass transition (Tg, DSC)</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-out-of-spec-tr-epoxy-kit-110-10" translate="no">Floor Coat 2K — index 110 · Taber abrasion (CS-17)</a><button type="button" class="dash-att-more" data-more="${flMsg('ui.appscr.more_8', null, "+8 more")}">${flMsg('ui.appscr.more_8', null, "+8 more")}</button></div>
</div><div class="dash-att-row is-med" data-att-key="near-limit" data-return-fallback=".dash-att-row[data-att-key=&quot;near-limit&quot;]">
<div class="dash-att-head">
<span class="dash-att-count" style="color:var(--dk-amber-fg, #d97706)">15</span>
<span class="dash-att-label">${flMsg('ui.dash.sig.reading_near_many', null, "readings near a spec limit")}</span>
<span class="dash-att-tools">
<button type="button" class="dash-att-seen fl-viewer-ok">${flMsg('ui.dash.att.seen_btn', null, "Seen")}</button>
<a class="dash-att-jump" data-return-flash="" data-row-id="att-near-limit" aria-label="${flMsg('ui.appscr.att_open_readings', null, "Open the reports holding these readings in Test Reports")}">→</a>
</span>
</div>
<div class="dash-att-items"><a class="dash-att-chip" data-return-flash="" data-row-id="att-near-limit-tr-paint-w-4" translate="no">Interior Matte White — Premium · Viscosity (KU)</a><a class="dash-att-chip" data-return-flash="" data-row-id="att-near-limit-tr-paint-w-4-1" translate="no">Interior Matte White — Premium · Contrast ratio</a><a class="dash-att-chip" data-return-flash="" data-row-id="att-near-limit-tr-paint-e-rep-1" translate="no">Interior Matte White — Value · Density</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-near-limit-tr-paint-e-rep-1-3" translate="no">Interior Matte White — Value · Contrast ratio</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-near-limit-tr-paint-s-rep-1" translate="no">Interior Matte — Sage · Contrast ratio</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-near-limit-tr-serum-40-4" translate="no">Brightening Serum 5% — Niacinamide + Peptide · pH</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-near-limit-tr-shake-3" translate="no">Vanilla Protein Shake — RTD · Viscosity</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-near-limit-tr-cln-apc-1" translate="no">All-Purpose Cleaner — Citrus · Active matter</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-near-limit-tr-epoxy-kit-95" translate="no">Floor Coat 2K — index 95 · Shore D hardness</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-near-limit-tr-epoxy-kit-95-9" translate="no">Floor Coat 2K — index 95 · Glass transition (Tg, DSC)</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-near-limit-tr-epoxy-kit-100" translate="no">Floor Coat 2K — index 100 · Shore D hardness</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-near-limit-tr-epoxy-kit-100-11" translate="no">Floor Coat 2K — index 100 · Glass transition (Tg, DSC)</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-near-limit-tr-epoxy-kit-105" translate="no">Floor Coat 2K — index 105 · Shore D hardness</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-near-limit-tr-epoxy-kit-105-13" translate="no">Floor Coat 2K — index 105 · Glass transition (Tg, DSC)</a><a class="dash-att-chip dash-att-extra" data-return-flash="" data-row-id="att-near-limit-tr-epoxy-kit-110" translate="no">Floor Coat 2K — index 110 · Pot life (100 g, 23 °C)</a><button type="button" class="dash-att-more" data-more="${flMsg('ui.appscr.more_12', null, "+12 more")}">${flMsg('ui.appscr.more_12', null, "+12 more")}</button></div>
</div><div class="dash-att-row is-med" data-att-key="stale-samples" data-return-fallback=".dash-att-row[data-att-key=&quot;stale-samples&quot;]">
<div class="dash-att-head">
<span class="dash-att-count" style="color:var(--dk-amber-fg, #d97706)">1</span>
<span class="dash-att-label">${flMsg('ui.dash.sig.sample_overdue_one', null, "sample overdue for testing")}</span>
<span class="dash-att-tools">
<button type="button" class="dash-att-seen fl-viewer-ok">${flMsg('ui.dash.att.seen_btn', null, "Seen")}</button>
<a class="dash-att-jump" data-return-flash="" data-row-id="att-stale-samples" aria-label="${flMsg('ui.appscr.att_open_sample', null, "Open it in Samples")}">→</a>
</span>
</div>
<div class="dash-att-items"><a class="dash-att-chip" data-return-flash="" data-row-id="att-stale-samples-samp-hc-ref-std" translate="no">SAMP-SC-0025 · 215d</a></div>
</div></div>
</div>
</div>
<button class="dash-close">×</button>
<div class="dash-resize-handle"></div>
</div><div class="dash-panel" data-pid="design-space" data-span="1" data-rowspan="1" style="grid-column:span 1;grid-row:span 1" id="ap-chart-panel">
<div class="card" style="height:100%;display:flex;flex-direction:column">
<div class="card-header" style="flex-shrink:0">
<div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0">
<span class="dash-drag-handle">⠿</span>
<h2 style="font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${flMsg('ui.appscr.viscosity_by_batch', null, "Viscosity by batch")}</h2>
</div>
<div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
</div>
</div>
<div class="dash-panel-body" style="flex:1;min-height:0;overflow:auto;padding:0"><div id="ap-chart" style="padding:6px 18px 16px;height:100%"></div></div>
</div>
<button class="dash-close">×</button>
<div class="dash-resize-handle"></div>
</div><div class="dash-panel" data-pid="batch-status" data-span="1" data-rowspan="1" style="grid-column:span 1;grid-row:span 1">
<div class="card" style="height:100%;display:flex;flex-direction:column">
<div class="card-header" style="flex-shrink:0">
<div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0">
<span class="dash-drag-handle">⠿</span>
<h2 style="font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${flMsg('ui.dash.panel.batch_status', null, "Batch Status")}</h2>
</div>
<div style="display:flex;align-items:center;gap:6px;flex-shrink:0">
</div>
</div>
<div class="dash-panel-body" style="flex:1;min-height:0;overflow:hidden;padding:12px 16px">
<div class="fl-chart-box" style="position:relative;width:100%;height:100%;min-height:0"><div class="ap-donut" data-d="21,6"></div></div>
</div>
</div>
<button class="dash-close">×</button>
<div class="dash-resize-handle"></div>
</div>
</div>
<button class="dash-add-tile">
<span class="dash-add-plus">+</span>
<span class="dash-add-label">${flMsg('ui.proj.add_panel', null, "Add Panel")}</span>
</button>
</div>
</div>
</div>`;
