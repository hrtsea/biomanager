var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// AUDIT LOG — view + per-entity history panel
// ============================================================

const _AUDIT_TYPE_LABELS = {
  ingredient:  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.ace6171ba9", { defaultValue: "Ingredient" }) : ('Ingredient')),
  formulation: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.426fd22bfa", { defaultValue: "Formula" }) : ('Formula')),
  project:     (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.3b71292450", { defaultValue: "Project" }) : ('Project')),
  batch:       (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.e691fb771d", { defaultValue: "Batch" }) : ('Batch')),
  sample:      (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.979a52ede5", { defaultValue: "Sample" }) : ('Sample')),
  template:    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.f62e872b5e", { defaultValue: "Test Panel" }) : ('Test Panel')),
  parameter:   (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.2a8e663e9b", { defaultValue: "Test Method" }) : ('Test Method')),
  equipment:   (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.5fd7fadbdb", { defaultValue: "Equipment" }) : ('Equipment')),
  testResult:  flMsg('ui.audit.type.test_result', null, "Test Report"),
  database:    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.1cc6e91afd", { defaultValue: "Database" }) : ('Database')),
  trash:       (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.9909040be9", { defaultValue: "Trash" }) : ('Trash')),
  // Audited but unlabelled until build 33z (the type filter showed raw keys).
  lot:         (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.a7febe634a", { defaultValue: "Lot" }) : ('Lot')),
  supplier:    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.46c454a7bb", { defaultValue: "Supplier" }) : ('Supplier')),
  procedureTemplate: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.051d0642bb", { defaultValue: "Step Preset" }) : ('Step Preset')),
  // 0192: a Lab default changed (the server's row; its summary says old → new in words).
  settings:    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.011f85191e", { defaultValue: "Lab defaults" }) : ('Lab defaults')),
  // A saved formula version (the server names it by its id: the snapshot has no name field).
  formulaVersion: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.f25c9e532b", { defaultValue: "Formula version" }) : ('Formula version')),
  doeDesign:   (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.6e5c2ec29e", { defaultValue: "DOE design" }) : ('DOE design')),
  attachment:  (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.86d0d3622c", { defaultValue: "Attachment" }) : ('Attachment')),
  note:        (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.c29a96a2e3", { defaultValue: "Notebook entry" }) : ('Notebook entry')),
  stockMovement: flMsg('ui.audit.type.stock_movement', null, "Stock movement"),
  client:      (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.888e260dc2", { defaultValue: "Client" }) : ('Client')),
  member:      (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.b6720927eb", { defaultValue: "Member" }) : ('Member')),
  // Server rows on the workspace itself (sharing, seats, Lab defaults) and on a request (TYPE-1213: they showed raw keys).
  workspace:   (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.950770166e", { defaultValue: "Workspace" }) : ('Workspace')),
  request:     flMsg('ui.audit.type.request', null, "Request"),
  // A shared saved view (VT, 0225) is 'view:<kind>': named by the page it opens, as FL_TALK_VIEW_PAGES says it.
  'view:doe':            (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.0bbc5dabb2", { defaultValue: "DOE Matrix view" }) : ('DOE Matrix view')),
  'view:doe-gen':        (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.646fe7b97a", { defaultValue: "DOE design view" }) : ('DOE design view')),
  'view:compare':        (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.147c92a411", { defaultValue: "Compare view" }) : ('Compare view')),
  'view:stability':      flMsg('ui.audit.type.view_stability', null, "Stability view"),
  'view:test-analytics': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.8e739a00a6", { defaultValue: "Test Analytics view" }) : ('Test Analytics view')),
  'view:find':           (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.e36acb4214", { defaultValue: "Find by Results view" }) : ('Find by Results view')),
};

const _AUDIT_ACTION_BADGES = {
  create:    { label: flMsg('ui.audit.action.created', null, "Created"),   color: 'var(--dk-green-fg, #15803d)', bg: 'var(--dk-green-bg2, #dcfce7)' },
  update:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.1240bb66a3", { defaultValue: "Updated" }) : ('Updated')),   color: 'var(--dk-blue-fg, #1d4ed8)', bg: 'var(--dk-blue-bg2, #dbeafe)' },
  delete:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.a78fe4edd5", { defaultValue: "Deleted" }) : ('Deleted')),   color: 'var(--dk-red-fg, #b91c1c)', bg: 'var(--dk-red-bg2, #fee2e2)' },
  restore:   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.3ef77bd31b", { defaultValue: "Restored" }) : ('Restored')),  color: 'var(--dk-sky-fg, #0e7490)', bg: 'var(--dk-sky-bg2, #cffafe)' },
  purge:     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.12b6892f41", { defaultValue: "Purged" }) : ('Purged')),    color: '#7c2d12', bg: '#fed7aa' },
  'purge-all': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.c1a99c91da", { defaultValue: "Emptied" }) : ('Emptied')), color: '#7c2d12', bg: '#fed7aa' },
  import:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.55de6ca231", { defaultValue: "Imported" }) : ('Imported')),  color: 'var(--dk-violet-fg, #6d28d9)', bg: 'var(--dk-violet-bg2, #ede9fe)' },
  export:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.248593ef09", { defaultValue: "Exported" }) : ('Exported')),  color: 'var(--dk-violet-fg, #6d28d9)', bg: 'var(--dk-violet-bg2, #ede9fe)' },
  // 3C (0180): the server's rows on Team.
  trash:     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.7738822968", { defaultValue: "Trashed" }) : ('Trashed')),   color: 'var(--dk-red-fg, #b91c1c)', bg: 'var(--dk-red-bg2, #fee2e2)' },
  sealed:    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.ffda857149", { defaultValue: "Sealed" }) : ('Sealed')),    color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  // The server's own rows (3A review, SP spec, 3B packages, ES1 signing, EX1 exports): words, not their keys.
  'review-send':     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.057d895795", { defaultValue: "Sent for review" }) : ('Sent for review')), color: 'var(--dk-blue-fg, #1d4ed8)', bg: 'var(--dk-blue-bg2, #dbeafe)' },
  'review-approve':  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.07d48b46a9", { defaultValue: "Approved" }) : ('Approved')),        color: 'var(--dk-green-fg, #15803d)', bg: 'var(--dk-green-bg2, #dcfce7)' },
  'review-override': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.b8ef49ec23", { defaultValue: "Approved (owner)" }) : ('Approved (owner)')), color: 'var(--dk-green-fg, #15803d)', bg: 'var(--dk-green-bg2, #dcfce7)' },
  'review-return':   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.94a56ce277", { defaultValue: "Returned" }) : ('Returned')),        color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg2, #fef3c7)' },
  'review-takeback': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.4d84e492a3", { defaultValue: "Taken back" }) : ('Taken back')),      color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'review-dropped':  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.1efdfbf8ec", { defaultValue: "Approval dropped" }) : ('Approval dropped')), color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg2, #fef3c7)' },
  'spec-changed':    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.3542e14aac", { defaultValue: "Spec changed" }) : ('Spec changed')),    color: 'var(--dk-blue-fg, #1d4ed8)', bg: 'var(--dk-blue-bg2, #dbeafe)' },
  'spec-frozen':     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.5a1a1fdcc6", { defaultValue: "Spec kept" }) : ('Spec kept')),       color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'package-issued':  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.2e52d12393", { defaultValue: "Package issued" }) : ('Package issued')),  color: 'var(--dk-green-fg, #15803d)', bg: 'var(--dk-green-bg2, #dcfce7)' },
  'package-revoked': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.9ea707eb47", { defaultValue: "Package revoked" }) : ('Package revoked')), color: 'var(--dk-red-fg, #b91c1c)', bg: 'var(--dk-red-bg2, #fee2e2)' },
  'sign-locked':     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.f92e8f0f65", { defaultValue: "Signing locked" }) : ('Signing locked')),  color: 'var(--dk-red-fg, #b91c1c)', bg: 'var(--dk-red-bg2, #fee2e2)' },
  // PW1-b (0194): sign-in locked after 5 wrong passwords, and its end (a new password, or the owner).
  'signin-locked':   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.85ed1c8de4", { defaultValue: "Sign-in locked" }) : ('Sign-in locked')),  color: 'var(--dk-red-fg, #b91c1c)', bg: 'var(--dk-red-bg2, #fee2e2)' },
  'signin-unlocked': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.258a7beb65", { defaultValue: "Sign-in unlocked" }) : ('Sign-in unlocked')), color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'export-restricted': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.997be074db", { defaultValue: "Exported (restricted)" }) : ('Exported (restricted)')), color: 'var(--dk-violet-fg, #6d28d9)', bg: 'var(--dk-violet-bg2, #ede9fe)' },
  // 2b (0201): comments and requests, in words like the rest (17 Nov: History showed "comment", "request-update").
  comment:           { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.0018f1e498", { defaultValue: "Comment" }) : ('Comment')),          color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'comment-resolve': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.e1a5cbb65f", { defaultValue: "Resolved" }) : ('Resolved')),         color: 'var(--dk-green-fg, #15803d)', bg: 'var(--dk-green-bg2, #dcfce7)' },
  'comment-reopen':  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.7d94f28a38", { defaultValue: "Reopened" }) : ('Reopened')),         color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg2, #fef3c7)' },
  'comment-retract': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.ca4280d89e", { defaultValue: "Comment unsent" }) : ('Comment unsent')),   color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  request:           { label: flMsg('ui.audit.action.request', null, "Request"),          color: 'var(--dk-blue-fg, #1d4ed8)', bg: 'var(--dk-blue-bg2, #dbeafe)' },
  'request-update':  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.a7beec879c", { defaultValue: "Request updated" }) : ('Request updated')),  color: 'var(--dk-blue-fg, #1d4ed8)', bg: 'var(--dk-blue-bg2, #dbeafe)' },
  copy:              { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.44460eedd0", { defaultValue: "Copied" }) : ('Copied')),          color: 'var(--dk-violet-fg, #6d28d9)', bg: 'var(--dk-violet-bg2, #ede9fe)' },
  // P11-2 (0181): the owner's Part 11 switch and the retention it allows.
  'part11-on':       { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.4a92622b3f", { defaultValue: "Part 11 on" }) : ('Part 11 on')),      color: 'var(--dk-green-fg, #15803d)', bg: 'var(--dk-green-bg2, #dcfce7)' },
  'part11-off':      { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.ad37c06514", { defaultValue: "Part 11 off" }) : ('Part 11 off')),     color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg2, #fef3c7)' },
  'retention-set':   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.8378b30d1a", { defaultValue: "Retention" }) : ('Retention')),       color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'trail-trimmed':   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.27a8a3b5ea", { defaultValue: "Trail trimmed" }) : ('Trail trimmed')),   color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg2, #fef3c7)' },
  // 3C-4 (0183): a check found a break (recorded once per break).
  'trail-broken':    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.016473edc6", { defaultValue: "Trail broken" }) : ('Trail broken')),    color: 'var(--dk-red-fg, #b91c1c)', bg: 'var(--dk-red-bg2, #fee2e2)' },
  // 3C-5 (0185): the auditor seat: invited, joined, its end date moved or reached, a sign-in.
  'auditor-invited': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.1a664ce6ba", { defaultValue: "Auditor invited" }) : ('Auditor invited')), color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'auditor-joined':  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.9db5d7c953", { defaultValue: "Auditor joined" }) : ('Auditor joined')),  color: 'var(--dk-blue-fg, #1d4ed8)', bg: 'var(--dk-blue-bg2, #dbeafe)' },
  'auditor-until':   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.17363fcb11", { defaultValue: "Auditor date" }) : ('Auditor date')),    color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'auditor-ended':   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.38661969c1", { defaultValue: "Auditor ended" }) : ('Auditor ended')),   color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'auditor-refused': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.d285f99d4f", { defaultValue: "Not an auditor" }) : ('Not an auditor')),  color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg2, #fef3c7)' },
  'signin':          { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.c00ad5fb32", { defaultValue: "Signed in" }) : ('Signed in')),       color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  // People (0219, 0220): a role change, IT admin invites (offboarding drill, 29 Nov: the trail showed "role-changed").
  'role-changed':     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.d7683de2c3", { defaultValue: "Role changed" }) : ('Role changed')),     color: 'var(--dk-blue-fg, #1d4ed8)', bg: 'var(--dk-blue-bg2, #dbeafe)' },
  'it-admin-invited': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.3407655339", { defaultValue: "IT admin invited" }) : ('IT admin invited')), color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'it-admin-joined':  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.d8b097d58f", { defaultValue: "IT admin joined" }) : ('IT admin joined')),  color: 'var(--dk-blue-fg, #1d4ed8)', bg: 'var(--dk-blue-bg2, #dbeafe)' },
  'terms-accepted':   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.2252f8d282", { defaultValue: "Terms accepted" }) : ('Terms accepted')),   color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  // 3C part 2 step 5 (0188): an audit pack downloaded.
  // Server rows that showed their raw keys in the Action filter and badge (TYPE-1213).
  'invite-sent':        { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.0728863ad0", { defaultValue: "Invited" }) : ('Invited')), color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'invite-resent':      { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.79c3a6d116", { defaultValue: "Invite resent" }) : ('Invite resent')), color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'invite-cancelled':   { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.5978b72a55", { defaultValue: "Invite canceled" }) : ('Invite canceled')), color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'member-joined':      { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.c33a6bb1f0", { defaultValue: "Joined" }) : ('Joined')), color: 'var(--dk-blue-fg, #1d4ed8)', bg: 'var(--dk-blue-bg2, #dbeafe)' },
  'member-left':        { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.31cb0cf807", { defaultValue: "Left" }) : ('Left')), color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg2, #fef3c7)' },
  'member-removed':     { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.235442c31a", { defaultValue: "Removed" }) : ('Removed')), color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg2, #fef3c7)' },
  'access-ended':       { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.ffd1d2fab6", { defaultValue: "Access ended" }) : ('Access ended')), color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'mfa-reset':          { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.d3403ce5e2", { defaultValue: "Authenticator reset" }) : ('Authenticator reset')), color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg2, #fef3c7)' },
  'seats':              { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.aec6f2f392", { defaultValue: "Subscription" }) : ('Subscription')), color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'settings':           { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.75a2ae7fcc", { defaultValue: "Settings changed" }) : ('Settings changed')), color: 'var(--dk-blue-fg, #1d4ed8)', bg: 'var(--dk-blue-bg2, #dbeafe)' },
  'converted-to-team':  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.84535ab35e", { defaultValue: "Moved to Team" }) : ('Moved to Team')), color: 'var(--dk-blue-fg, #1d4ed8)', bg: 'var(--dk-blue-bg2, #dbeafe)' },
  'reverted-to-pro':    { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.46295e0b2c", { defaultValue: "Back to Pro" }) : ('Back to Pro')), color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg2, #fef3c7)' },
  'mcp-token-created':  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.65be52547f", { defaultValue: "MCP token created" }) : ('MCP token created')), color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' },
  'mcp-token-revoked':  { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.c3d6d6c635", { defaultValue: "MCP token revoked" }) : ('MCP token revoked')), color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg2, #fef3c7)' },
  'shared_view_unshared': { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.d77216cfec", { defaultValue: "View unshared" }) : ('View unshared')), color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg2, #fef3c7)' },
  'wall-crossing':      { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.b801909814", { defaultValue: "Restricted link" }) : ('Restricted link')), color: 'var(--dk-amber-fg, #b45309)', bg: 'var(--dk-amber-bg2, #fef3c7)' },
  'audit-pack':      { label: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.404583a4d7", { defaultValue: "Audit pack" }) : ('Audit pack')),      color: 'var(--dk-violet-fg, #6d28d9)', bg: 'var(--dk-violet-bg2, #ede9fe)' },
};

// Labels for record keys that update entries list in extra.fields (set by
// _changedFieldNames in js/db.js) but that aren't list columns. Anything not
// here falls back to COL_LABELS (js/columns.js), then to the raw key.
const _AUDIT_FIELD_LABELS = {
  coverAttId: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.80713488a2", { defaultValue: "Cover image" }) : ('Cover image')), coverThumb: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.80713488a2", { defaultValue: "Cover image" }) : ('Cover image')),   // 15 Dec: was "Cover att id", "Cover thumb"
  // Fragrance (dogfooding, 24 Nov: "Ifra cert doc id — → mwu089d3uwv86").
  'fragranceDetails.ifraAmendment': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.69969e6109", { defaultValue: "IFRA amendment" }) : ('IFRA amendment')), 'fragranceDetails.ifraCertDocId': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.f513288221", { defaultValue: "IFRA certificate" }) : ('IFRA certificate')),
  'fragranceDetails.ifraCategory': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.4fabd693bc", { defaultValue: "IFRA category on file" }) : ('IFRA category on file')), allergenDeclDocId: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.408218fd9e", { defaultValue: "Allergen declaration" }) : ('Allergen declaration')),
  fragranceAllergens: flMsg('ui.audit.field.fragrance_allergens', null, "Fragrance allergens"), fragranceDetails: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.2c350a7273", { defaultValue: "Fragrance details" }) : ('Fragrance details')), ifraCategory: flMsg('ui.audit.field.ifra_category', null, "IFRA category"), productUse: flMsg('ui.audit.field.product_use', null, "Product use"),
  composition: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.2ad8a34adf", { defaultValue: "Composition" }) : ('Composition')), steps: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.13d02533cd", { defaultValue: "Procedure steps" }) : ('Procedure steps')), customFields: flMsg('ui.audit.field.custom_fields', null, "Custom fields"),
  finishedDensity: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.5836cdbe80", { defaultValue: "Finished density" }) : ('Finished density')), theoreticalParameters: flMsg('ui.audit.field.theoretical_parameters', null, "Theoretical parameters"),
  labelKind: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.2d5f281745", { defaultValue: "Label" }) : ('Label')), label: flMsg('ui.audit.field.nutrition_label', null, "Nutrition label"), 'label.kind': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.78ccbf30d7", { defaultValue: "Panel" }) : ('Panel')),
  projectId: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.3b71292450", { defaultValue: "Project" }) : ('Project')), formulationId: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.426fd22bfa", { defaultValue: "Formula" }) : ('Formula')), batchId: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.e691fb771d", { defaultValue: "Batch" }) : ('Batch')), sampleId: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.979a52ede5", { defaultValue: "Sample" }) : ('Sample')),
  supplierId: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.46c454a7bb", { defaultValue: "Supplier" }) : ('Supplier')), clientId: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.888e260dc2", { defaultValue: "Client" }) : ('Client')), ingredientId: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.ace6171ba9", { defaultValue: "Ingredient" }) : ('Ingredient')), templateId: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.7660415bc3", { defaultValue: "Test panel" }) : ('Test panel')),
  ingredientClass: flMsg('ui.audit.field.class', null, "Class"), chemicalName: flMsg('ui.audit.field.chemical_name', null, "Chemical name"), structureMol: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.f71152e1de", { defaultValue: "Structure" }) : ('Structure')),
  inchiKey: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.9e4c17c1e6", { defaultValue: "InChIKey" }) : ('InChIKey')), inchiKeySource: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.ff3dc9a885", { defaultValue: "InChIKey source" }) : ('InChIKey source')), densityUnit: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.ae2ebd55b4", { defaultValue: "Density unit" }) : ('Density unit')),
  safety: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.9fca77d83b", { defaultValue: "Safety" }) : ('Safety')), aliases: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.cf4041886b", { defaultValue: "Aliases" }) : ('Aliases')), tags: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.720b42bd57", { defaultValue: "Tags" }) : ('Tags')), allergens: flMsg('ui.audit.field.allergens', null, "Allergens"), dietaryFlags: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.2f4aa9b91f", { defaultValue: "Dietary flags" }) : ('Dietary flags')),
  measurements: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.33e7d748da", { defaultValue: "Measurements" }) : ('Measurements')), parameters: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.e2346faa84", { defaultValue: "Parameters" }) : ('Parameters')), sources: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.f2adbf52bc", { defaultValue: "Sources" }) : ('Sources')), attachments: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.b74633fc74", { defaultValue: "Attachments" }) : ('Attachments')),
  fileAttachments: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.b74633fc74", { defaultValue: "Attachments" }) : ('Attachments')), lotNumber: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.0ebf96f2f5", { defaultValue: "Lot number" }) : ('Lot number')), qtyReceived: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.9ce8832498", { defaultValue: "Qty received" }) : ('Qty received')),
  // Lot hold / dispose fields (build 33z; they showed as raw keys).
  holdReason: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.8a789751af", { defaultValue: "Hold reason" }) : ('Hold reason')), holdAt: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.8e2167844f", { defaultValue: "Held since" }) : ('Held since')), holdBeforeDispose: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.fa5178bb51", { defaultValue: "Hold before disposal" }) : ('Hold before disposal')),
  disposedAt: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.84552580fe", { defaultValue: "Disposed on" }) : ('Disposed on')), disposeReason: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.9485c68c47", { defaultValue: "Disposal reason" }) : ('Disposal reason')), disposeNote: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.221bc687e2", { defaultValue: "Disposal note" }) : ('Disposal note')), disposedQty: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.0eebd5ef2e", { defaultValue: "Qty disposed" }) : ('Qty disposed')),
  regulatory: flMsg('ui.audit.field.regulatory_status', null, "Regulatory status"),
  // Lot details (37f; a lot's expiry edit read "expiryDate 2026-07-14 → 2027-05-15T05:00:00.000Z").
  expiryDate: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.0c3823bea1", { defaultValue: "Expiry date" }) : ('Expiry date')), receivedDate: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.cfd35a9d8e", { defaultValue: "Received" }) : ('Received')), unitCost: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.0617e74c69", { defaultValue: "Unit cost" }) : ('Unit cost')), unitCostCcy: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.1f78c0acc2", { defaultValue: "Currency" }) : ('Currency')), purity: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.a39423ce35", { defaultValue: "Purity" }) : ('Purity')),
  coaDocId: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.29484bf6be", { defaultValue: "CoA" }) : ('CoA')), qtyRemaining: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.531fc52d2f", { defaultValue: "Qty remaining" }) : ('Qty remaining')), sourceId: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.4cf91c6cd1", { defaultValue: "Approved source" }) : ('Approved source')),
  // Inside a group of values (3C's History lines: "Pricing: Target price 25 → 18.75"), by group then key.
  pricing: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.305cc6b1ff", { defaultValue: "Pricing" }) : ('Pricing')), targetPrice: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.07da7040e8", { defaultValue: "Target price" }) : ('Target price')), targetMargin: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.91f55f7b57", { defaultValue: "Target margin" }) : ('Target margin')),
  'pricing.basisUnit': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.c0807abc13", { defaultValue: "Per" }) : ('Per')), 'pricing.fill': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.8d90108520", { defaultValue: "Fill per piece" }) : ('Fill per piece')), 'pricing.fill.value': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.8d90108520", { defaultValue: "Fill per piece" }) : ('Fill per piece')), 'pricing.fill.unit': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.0a3f071874", { defaultValue: "Fill unit" }) : ('Fill unit')), 'pricing.currency': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.1f78c0acc2", { defaultValue: "Currency" }) : ('Currency')), cost: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.d379e84e94", { defaultValue: "Cost" }) : ('Cost')), 'cost.value': flMsg('ui.audit.field.price', null, "Price"), 'cost.unit': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.c0807abc13", { defaultValue: "Per" }) : ('Per')),
  'cost.currency': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.1f78c0acc2", { defaultValue: "Currency" }) : ('Currency')), 'cost.source': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.42a2f88999", { defaultValue: "Source" }) : ('Source')),
  // A batch's hold (auditor visit, 29 Nov: "Fg hold: At — → …", "Fg hold: By — → Maria Chen", "Tz offset — → UTC-06:00").
  fgHold: flMsg('ui.audit.field.hold', null, "Hold"), 'fgHold.at': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.8e2167844f", { defaultValue: "Held since" }) : ('Held since')), 'fgHold.by': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.7b62d4fc00", { defaultValue: "Held by" }) : ('Held by')), 'fgHold.reason': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.8a789751af", { defaultValue: "Hold reason" }) : ('Hold reason')),
  'fgHold.releasedAt': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.a7f1a0ba12", { defaultValue: "Released on" }) : ('Released on')), 'fgHold.releasedBy': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.21128e86a7", { defaultValue: "Released by" }) : ('Released by')), 'fgHold.releaseNote': flMsg('ui.audit.field.release_note', null, "Release note"), 'fgHold.log': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.f9dcb05cb3", { defaultValue: "Hold log" }) : ('Hold log')),
  // A count unit's mass (an ingredient's weight per piece, a batch's or sample's mass per unit), 26j.
  unitMass: flMsg('ui.audit.field.mass_per_unit', null, "Mass per unit"),
  notMixedIn: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.b8a2acade4", { defaultValue: "Not mixed in" }) : ('Not mixed in')),
  stockUnit: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.a521c0aa4b", { defaultValue: "Stock unit" }) : ('Stock unit')),
  tzOffset: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.64b87b8ac4", { defaultValue: "Time zone" }) : ('Time zone')), preparedTime: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.daca21548a", { defaultValue: "Prepared time" }) : ('Prepared time')), testTime: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.object.c9c25fc066", { defaultValue: "Test time" }) : ('Test time')),
};

// Fields that hold another record's internal id: the collection to look it up in.
const _AUDIT_REF_COLL = { projectId: 'projects', formulationId: 'formulations', batchId: 'batches', sampleId: 'samples',
  supplierId: 'suppliers', clientId: 'clients', ingredientId: 'ingredients', templateId: 'templates',
  equipmentId: 'equipment', instrumentId: 'equipment', lotId: 'lots' };
function _auditRefName(coll, id) {
  const r = typeof db !== 'undefined' && db && Array.isArray(db[coll]) ? db[coll].find(x => x && x.id === id) : null;
  if (!r) return flMsg('ui.audit.ref_missing', null, "a record no longer here");
  const nm = r.name || r.lotNumber || '';
  return r.uid && nm ? `${r.uid} ${nm}` : (nm || r.uid || flMsg('ui.audit.unnamed', null, "unnamed"));
}
// Values stored as codes, in the words their control shows. null = fall through to the plain value.
const _AUDIT_VALUE_WORDS = {
  labelKind: v => (typeof FL_LABEL_KIND_LABELS !== 'undefined' && FL_LABEL_KIND_LABELS[v || 'auto']) || null,
  'label.kind': v => v === 'supplement' ? flMsg('ui.audit.value.supplement_facts', null, "Supplement Facts") : (v == null || v === '') ? flMsg('ui.audit.value.nutrition_facts', null, "Nutrition Facts") : null,
};
function _auditFieldLabel(key) {
  if (_AUDIT_FIELD_LABELS[key]) return _AUDIT_FIELD_LABELS[key];
  if (typeof COL_LABELS !== 'undefined' && COL_LABELS[key]) return COL_LABELS[key];
  // Anything else in words, not code: "shelfLifeMonths" → "Shelf life months".
  const w = String(key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return w ? w[0].toUpperCase() + w.slice(1) : key;
}

// Human labels for the fields an update entry recorded as changed; [] when the
// entry has none (create/delete rows, legacy entries). Pro pulls `extra` back
// from jsonb, so tolerate a JSON string too.
function _auditChangedFields(entry) {
  const ch = _auditChanges(entry);
  if (ch) return ch.map(c => c.label);
  let extra = entry && entry.extra;
  if (typeof extra === 'string') { try { extra = JSON.parse(extra); } catch (_) { extra = null; } }
  const fields = extra && Array.isArray(extra.fields) ? extra.fields : [];
  return fields.filter(k => typeof k === 'string' && k).map(_auditFieldLabel);
}

// Muted "Changed: …" line under a Summary cell. Long lists are capped on screen
// (full list in the tooltip and in the CSV).
// 3C (0180): a server row on Team carries the fields that changed with their old and new values, {key: [old, new]}.
// An update lists them (a create or a delete holds the whole record, which the record's page shows better). A plain
// value reads "old → new". A group of values (a formula's pricing, an ingredient's cost) lists the values inside it
// that changed, "Pricing: Target price 25 → 18.75" (Jun, 22 Oct), leaving out its bookkeeping (when it was saved, the
// price history). A list, or a group whose changes aren't plain values (composition, measurements), is named only.
const _AUDIT_GROUP_NOISE = new Set(['updatedAt', 'editedAt', 'history', '_savedBy']);
const _AUDIT_COST_KEYS = /^(cost|pricing|costOverrides?|costOverrideCcy|costOverrideNote|unitCost|unitCostCcy|costCurrency|costBasisUnit)(\.|$)/;   // 0267
function _auditChanges(entry) {
  if (!entry || !entry.changes || !['update', 'trash', 'restore'].includes(entry.action)) return null;
  if (entry.entityType === 'settings') return null;   // 0192: the summary already reads "Lab defaults: … old → new" 
  let ch = entry.changes;
  if (typeof ch === 'string') { try { ch = JSON.parse(ch); } catch (_) { return null; } }
  if (!ch || typeof ch !== 'object') return null;
  // A quantity {value, unit} (a mass per unit, a price's fill per piece) reads as one value, "250 g" (26j).
  const qty = v => v != null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 2 && 'value' in v && 'unit' in v;
  const plain = v => v == null || ['string', 'number', 'boolean'].includes(typeof v) || qty(v);
  const same = (a, b) => (qty(a) ? `${a.value} ${a.unit}` : String(a ?? '')) === (qty(b) ? `${b.value} ${b.unit}` : String(b ?? ''));
  const group = v => v != null && typeof v === 'object' && !Array.isArray(v);
  // Long decimals (a margin worked out from a price) to 4 places at most: 59.29799665 → 59.298.
  // A stored time is UTC: a date field (expiryDate, receivedDate, …) shows its local day, any other time its local day
  // and time (37f). A date stored two ways (a plain day, or local midnight in UTC) is the same day, not a change.
  const show = (v, k) => {
    // A coded value in words (Jun, 17 Dec: "Label kind auto → inci", "Label: Kind supplement → —").
    if (k && typeof _AUDIT_VALUE_WORDS !== 'undefined' && _AUDIT_VALUE_WORDS[k]) { const w = _AUDIT_VALUE_WORDS[k](v); if (w != null) return w; }
    if (v == null || v === '') return '—';
    // A link to another record by its internal id reads as that record (Jun, 17 Dec: "Project — → mwi90rsn47um0").
    if (k && typeof _AUDIT_REF_COLL !== 'undefined' && _AUDIT_REF_COLL[k] && typeof v === 'string') return _auditRefName(_AUDIT_REF_COLL[k], v);
    if (qty(v)) return `${v.value} ${v.unit}`;
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) && typeof flLocalDay === 'function') {
      const d = new Date(v);
      if (!isNaN(d)) return /Date$/.test(k || '') ? flLocalDay(d) : `${flLocalDay(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    // A margin reads as the field shows it, one decimal and % (dogfooding 3 Dec: "85.6684 → -306.3003").
    if (typeof v === 'number' && /margin$/i.test(k || '')) return `${+v.toFixed(1)}%`;
    const t = (typeof v === 'number' && !Number.isInteger(v)) ? String(+v.toFixed(4)) : String(v);
    return t.length > 40 ? t.slice(0, 39) + '…' : t;
  };
  // 0267: a Viewer the owner hides cost from sees no price change in a record's history either.
  const _noCost = typeof flCostHidden === 'function' && flCostHidden();
  return Object.keys(ch).filter(k => Array.isArray(ch[k]) && !(_noCost && _AUDIT_COST_KEYS.test(k))).flatMap(k => {
    const [o, n] = ch[k], label = _auditFieldLabel(k);
    // A formula's pull schedule (Pro 46i): two lists, each side read as typed, "Long-term 3, 6, 12 → 3, 6, 12, 24".
    if (k === 'stabilityPulls' && (group(o) || o == null) && (group(n) || n == null)) {
      const txt = (g, side) => { const a = g && Array.isArray(g[side]) ? g[side] : []; return typeof _stabPullsText === 'function' ? _stabPullsText(a) : a.join(', '); };
      const sides = [['long', flMsg('ui.audit.stab.long_term', null, "Long-term")], ['accel', flMsg('ui.audit.stab.accel', null, "35 °C and up")]].map(([side, name]) => {
        const so = txt(o, side), sn = txt(n, side);
        return so === sn ? null : { key: k + '.' + side, label: `${label}: ${name}`, text: `${label}: ${name} ${so || '—'} → ${sn || '—'}` };
      }).filter(Boolean);
      if (sides.length) return sides;
    }
    // An instrument's calibrations (dogfooding, 22 Nov): the row named the list only, "Calibrations", for a failed
    // calibration, a passing one, an edit and a delete alike. Each entry that came, went or changed is said in words.
    if (k === 'calibrations' && (Array.isArray(o) || o == null) && (Array.isArray(n) || n == null)) {
      const word = r => ({ pass: flMsg('ui.audit.cal.pass', null, "Pass"), adjusted: flMsg('ui.audit.cal.adjusted_pass', null, "Adjusted, then pass"), fail: flMsg('ui.audit.cal.fail', null, "Fail") })[String(r || '').toLowerCase()] || (r ? String(r) : flMsg('ui.audit.cal.no_result', null, "no result"));
      const one = c => `${c.date || flMsg('ui.audit.cal.no_date', null, "no date")} ${word(c.result)}`;
      // Everything an auditor asks of a calibration (30 Nov: the row said "2026-11-30 Fail" and no more): who did it,
      // the certificate or failure report, the as-found note, and when it is next due.
      const certName = c => { if (c.certificateRef) return c.certificateRef; if (!c.certificateId || typeof db === 'undefined') return '';
        for (const e of (db.equipment || [])) { const f = (e && e.fileAttachments || []).find(a => a && a.id === c.certificateId); if (f) return f.name || f.title || flMsg('ui.audit.cal.certificate', null, "certificate"); } return flMsg('ui.audit.cal.certificate_on_file', null, "certificate on file"); };
      const full = c => [one(c), c.by ? flMsg('ui.audit.cal.by', { name: c.by }, 'by ' + c.by) : '', certName(c) ? flMsg('ui.audit.cal.certificate_name', { name: certName(c) }, 'certificate ' + certName(c)) : '', c.nextDue ? flMsg('ui.audit.cal.next_due', { date: c.nextDue }, 'next due ' + c.nextDue) : '',
        c.notes ? String(c.notes).replace(/\s+/g, ' ').trim().slice(0, 140) : ''].filter(Boolean).join(' · ');
      const diff = (a, b) => [['date', flMsg('ui.audit.cal.diff_date', null, "date")], ['result', flMsg('ui.audit.cal.diff_result', null, "result")], ['by', flMsg('ui.audit.cal.diff_by', null, "performed by")], ['nextDue', flMsg('ui.audit.cal.next_due_label', null, "next due")], ['notes', flMsg('ui.audit.cal.diff_notes', null, "notes")], ['certificateId', flMsg('ui.audit.cal.certificate', null, "certificate")], ['certificateRef', flMsg('ui.audit.cal.certificate', null, "certificate")]]
        .filter(([k2]) => String(a[k2] == null ? '' : a[k2]) !== String(b[k2] == null ? '' : b[k2])).map(([, l]) => l).filter((x, i2, arr) => arr.indexOf(x) === i2);
      const A = new Map((o || []).filter(c => c && c.id).map(c => [c.id, c])), B = new Map((n || []).filter(c => c && c.id).map(c => [c.id, c]));
      const out = [];
      B.forEach((c, id) => {
        const was = A.get(id);
        if (!was) out.push({ key: k + '.' + id, label, text: flMsg('ui.audit.cal.logged', { detail: full(c) }, `Calibration logged: ${full(c)}`) });
        else if (JSON.stringify(was) !== JSON.stringify(c)) {
          const d = diff(was, c);
          out.push({ key: k + '.' + id, label, text: (one(was) === one(c) ? flMsg('ui.audit.cal.edited', { detail: one(c) }, `Calibration edited: ${one(c)}`) : flMsg('ui.audit.cal.edited', { detail: `${one(was)} → ${one(c)}` }, `Calibration edited: ${one(was)} → ${one(c)}`)) + (d.length ? ' ' + flMsg('ui.audit.cal.changed', { fields: d.join(', ') }, `(changed: ${d.join(', ')})`) : '') });
        }
      });
      A.forEach((c, id) => { if (!B.has(id)) out.push({ key: k + '.' + id, label, text: flMsg('ui.audit.cal.deleted', { detail: full(c) }, `Calibration deleted: ${full(c)}`) }); });
      if (out.length) return out;
    }
    // A calibration review closed or reopened (30 Nov): in words, with its reason.
    if (k === 'calReviews' && (Array.isArray(o) || o == null) && (Array.isArray(n) || n == null)) {
      const had = new Set((o || []).filter(r => r && r.id).map(r => r.id));
      const out = (n || []).filter(r => r && r.id && !had.has(r.id)).map(r => ({ key: k + '.' + r.id, label: flMsg('ui.audit.cal.review', null, "Calibration review"),
        text: r.reopened ? flMsg('ui.audit.cal.review_reopened', null, "Calibration review reopened") : flMsg('ui.audit.cal.review_closed', { reason: String(r.reason || '').slice(0, 160) }, `Calibration review closed: ${String(r.reason || '').slice(0, 160)}`) }));
      if (out.length) return out;
    }
    // A record's files (Jun, 23 Nov): the row said "Documents" or "Attachments" changed and nothing else. Each file
    // that came or went is named, as flFileTrail words it on Free and Pro. A file that left the list for the Trash in
    // the same change says so; the Trash's own bookkeeping keys are not shown beside it.
    if ((k === 'documents' || k === 'fileAttachments') && (Array.isArray(o) || o == null) && (Array.isArray(n) || n == null)) {
      const nm = f => f.filename || f.name || f.fileName || f.url || flMsg('ui.audit.file_fallback', null, "a file");
      const kind = f => (f.docType && typeof DOC_TYPES !== 'undefined' && DOC_TYPES[f.docType]) ? ` (${DOC_TYPES[f.docType].label})` : '';
      const noun = f => k === 'documents' ? flMsg('ui.audit.noun.document', null, "Document") : f.kind === 'link' ? flMsg('ui.audit.noun.link', null, "Link") : flMsg('ui.audit.noun.file', null, "File");
      const trashed = new Set(((Array.isArray(ch._trashedFiles) && Array.isArray(ch._trashedFiles[1])) ? ch._trashedFiles[1] : []).map(f => f && String(f.id)));
      const wasTrashed = new Set(((Array.isArray(ch._trashedFiles) && Array.isArray(ch._trashedFiles[0])) ? ch._trashedFiles[0] : []).map(f => f && String(f.id)));
      const A = new Map((o || []).filter(f => f && f.id != null).map(f => [String(f.id), f])), B = new Map((n || []).filter(f => f && f.id != null).map(f => [String(f.id), f]));
      const out = [];
      B.forEach((f, id) => { if (!A.has(id)) out.push({ key: k + '.' + id, label, text: `${noun(f)} ${wasTrashed.has(id) ? flMsg('ui.audit.file.restored', null, "restored from Trash") : flMsg('ui.audit.file.added', null, "added")}: ${nm(f)}${kind(f)}` }); });
      A.forEach((f, id) => { if (!B.has(id)) out.push({ key: k + '.' + id, label, text: `${noun(f)} ${trashed.has(id) ? flMsg('ui.audit.file.moved_trash', null, "moved to Trash") : flMsg('ui.audit.file.removed', null, "removed")}: ${nm(f)}${kind(f)}` }); });
      if (out.length) return out;
      return [];   // the same files, re-saved (a cloud copy landed): nothing a person did
    }
    // A cover image (Jun, 15 Dec): the row showed the attachment's id and the thumbnail's data URL ("Cover att id — →
    // att-…", "Cover thumb — → data:image/jpeg;base64,…"). One row in words, with the file's name when it is known.
    if (k === 'coverAttId' || k === 'coverThumb') {
      if (k === 'coverThumb' && ch.coverAttId) return [];   // said once, on the id's row
      if (k === 'coverAttId' && (n == null || n === '') && !ch.coverThumb) return [];   // its file left, the picture stays: the file's own row says so
      const files = [].concat(...['fileAttachments', 'documents'].map(f => Array.isArray(ch[f]) && Array.isArray(ch[f][1]) ? ch[f][1] : []));
      const id = k === 'coverAttId' ? n : null;
      const f = id != null && files.find(x => x && String(x.id) === String(id));
      const nm = f ? (f.filename || f.name || f.fileName || '') : '';
      const gone = n == null || n === '', was = o != null && o !== '';
      const text = gone ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.var.28297d7c6e", { defaultValue: "Cover image removed" }) : ('Cover image removed')) : (was ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.var.ba6fd1b042", { defaultValue: "Cover image changed" }) : ('Cover image changed')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.ui.var.a22174a97a", { defaultValue: "Cover image set" }) : ('Cover image set'))) + (nm ? `: ${nm}` : '');
      return [{ key: 'cover', label: flMsg('ui.audit.field.cover_image', null, "Cover image"), text }];
    }
    // A file deleted for good from the Trash: the Trash list shrinks and the purge marks grow, nothing else (24 Nov).
    if (k === '_trashedFiles' && !ch.documents && !ch.fileAttachments && Array.isArray(o) && Array.isArray(n)) {
      const purged = new Set(((Array.isArray(ch._purgedFiles) && Array.isArray(ch._purgedFiles[1])) ? ch._purgedFiles[1] : []).map(p => p && String(p.id)));
      const left = new Set(n.filter(Boolean).map(f => String(f.id)));
      const out = o.filter(f => f && !left.has(String(f.id))).map(f => ({ key: k + '.' + f.id, label: flMsg('ui.audit.type.trash', null, "Trash"),
        text: `${f._scope === 'document' || f.docType ? flMsg('ui.audit.noun.document', null, "Document") : f.kind === 'link' ? flMsg('ui.audit.noun.link', null, "Link") : flMsg('ui.audit.noun.file', null, "File")} ${purged.has(String(f.id)) ? flMsg('ui.audit.file.deleted_for_good', null, "deleted for good") : flMsg('ui.audit.file.left_trash', null, "left the Trash")}: ${f.filename || f.name || f.fileName || flMsg('ui.audit.file_fallback', null, "a file")}` }));
      return out;
    }
    // The rest of a record's underscore keys are its own bookkeeping (Trash, tombstones, purge marks), never a person's
    // change: they read " purged files" before.
    if (k.charAt(0) === '_') return [];
    // A document picked on an ingredient (its IFRA certificate, its allergen declaration): the file's name, not its id.
    const docName = (id) => {
      if (id == null || id === '') return '—';
      const rec = typeof db !== 'undefined' && db && (db.ingredients || []).find(i => i && i.id === entry.entityId);
      const d = rec && [].concat(rec.documents || [], rec._trashedFiles || []).find(x => x && String(x.id) === String(id));
      return d ? (d.filename || d.name || String(id)) : flMsg('ui.audit.doc_missing', null, "a document no longer here");
    };
    if (k === 'allergenDeclDocId' && plain(o) && plain(n)) {
      return String(o ?? '') === String(n ?? '') ? [] : [{ key: k, label, text: `${label} ${docName(o)} → ${docName(n)}` }];
    }
    // The allergens declared: how many, and which came or went.
    if (k === 'fragranceAllergens' && (Array.isArray(o) || o == null) && (Array.isArray(n) || n == null)) {
      const names = a => (a || []).filter(Boolean).map(r => r.substance || r.cas || '?');
      const was = names(o), now = names(n), added = now.filter(x => !was.includes(x)), gone = was.filter(x => !now.includes(x));
      const cnt = a => a == null ? flMsg('ui.audit.allergen.no_declaration', null, "no declaration") : a.length ? flMsg('ui.audit.allergen.declared', { n: a.length }, `${a.length} declared`) : flMsg('ui.audit.allergen.none_declared', null, "declares none");
      const list = (xs) => xs.slice(0, 4).join(', ') + (xs.length > 4 ? ' ' + flMsg('ui.audit.more_count', { n: xs.length - 4 }, `+${xs.length - 4} more`) : '');
      const bits = [];
      if (cnt(o) !== cnt(n)) bits.push(`${cnt(o)} → ${cnt(n)}`);
      if (added.length && o && o.length) bits.push(flMsg('ui.audit.allergen.added', { list: list(added) }, 'added ' + list(added)));
      if (gone.length) bits.push(flMsg('ui.audit.allergen.removed', { list: list(gone) }, 'removed ' + list(gone)));
      if (!bits.length && JSON.stringify(o) !== JSON.stringify(n)) bits.push(flMsg('ui.audit.allergen.percentages', null, "percentages changed"));
      return bits.length ? [{ key: k, label, text: `${label}: ${bits.join('; ')}` }] : [];
    }
    if (k === 'fragranceDetails' && (group(o) || o == null) && (group(n) || n == null)) {
      const a = o || {}, b = n || {}, out = [];
      const lims = g => Array.isArray(g.ifraLimits) ? g.ifraLimits.length : 0;
      if (JSON.stringify(a.ifraLimits || null) !== JSON.stringify(b.ifraLimits || null)) {
        out.push({ key: k + '.ifraLimits', label: flMsg('ui.audit.field.ifra_limits', null, "IFRA limits"), text: flMsg('ui.audit.ifra.limits', { was: lims(a) ? flMsg('ui.audit.ifra.categories', { n: lims(a) }, lims(a) + ' categories') : flMsg('ui.audit.ifra.none', null, "none"), now: lims(b) ? flMsg('ui.audit.ifra.categories', { n: lims(b) }, lims(b) + ' categories') : flMsg('ui.audit.ifra.none', null, "none") }, `IFRA limits: ${lims(a) ? lims(a) + ' categories' : 'none'} → ${lims(b) ? lims(b) + ' categories' : 'none'}`) });
      }
      [['ifraAmendment', flMsg('ui.audit.field.ifra_amendment', null, "IFRA amendment")], ['ifraCategory', flMsg('ui.audit.field.ifra_category_on_file', null, "IFRA category on file")]].forEach(([x, l]) => {
        if (String(a[x] ?? '') !== String(b[x] ?? '')) out.push({ key: k + '.' + x, label: l, text: `${l} ${show(a[x], x)} → ${show(b[x], x)}` });
      });
      if (String(a.ifraCertDocId ?? '') !== String(b.ifraCertDocId ?? '')) {
        out.push({ key: k + '.ifraCertDocId', label: flMsg('ui.audit.field.ifra_certificate', null, "IFRA certificate"), text: flMsg('ui.audit.ifra.certificate', { was: docName(a.ifraCertDocId), now: docName(b.ifraCertDocId) }, `IFRA certificate ${docName(a.ifraCertDocId)} → ${docName(b.ifraCertDocId)}`) });
      }
      return out;
    }
    if (plain(o) && plain(n)) {
      const so = show(o, k), sn = show(n, k);
      return so === sn ? [] : [{ key: k, label, text: flMsg('ui.audit.change_line', { label, was: so, now: sn }, `${label} ${so} → ${sn}`) }];
    }
    if ((group(o) || o == null) && (group(n) || n == null)) {
      const a = o || {}, b = n || {};
      const inner = [...new Set([...Object.keys(a), ...Object.keys(b)])]
        .filter(x => !_AUDIT_GROUP_NOISE.has(x) && plain(a[x]) && plain(b[x]) && !same(a[x], b[x]) && show(a[x], k + '.' + x) !== show(b[x], k + '.' + x));
      if (inner.length) {
        return inner.map(x => {
          const sub = _AUDIT_FIELD_LABELS[k + '.' + x] || _auditFieldLabel(x);
          return { key: k + '.' + x, label: flMsg('ui.audit.group_label', { label, sub }, `${label}: ${sub}`), text: flMsg('ui.audit.group_change', { label, sub, was: show(a[x], k + '.' + x), now: show(b[x], k + '.' + x) }, `${label}: ${sub} ${show(a[x], k + '.' + x)} → ${show(b[x], k + '.' + x)}`) };
        });
      }
    }
    return [{ key: k, label, text: label }];
  });
}

// A review step (sent for review, approved, returned, taken back) also changes the record's status, which the trail
// keeps as its own row ("Updated … Status Under Review → Approved"): both stay in the trail, the CSV and the audit pack.
// On screen (the Audit Log and History) that row folds into its review row, which shows the status line (Jun, 25 Oct):
// same record, same person, within 5 s, and a change to the status alone. Anything else it changed keeps its own row.
const _AUDIT_REVIEW_STEPS = new Set(['review-send', 'review-approve', 'review-override', 'review-return', 'review-takeback']);
function _auditStatusOnly(e) {
  if (!e || e.action !== 'update' || !e.changes) return null;
  let ch = e.changes;
  if (typeof ch === 'string') { try { ch = JSON.parse(ch); } catch (_) { return null; } }
  const keys = ch && typeof ch === 'object' ? Object.keys(ch) : [];
  return keys.length === 1 && keys[0] === 'status' && Array.isArray(ch.status) ? ch.status : null;
}
// Dogfooding, 22 Nov (Auditor review day; Jun: "Yes, fix it"): approving a test report keeps its specs on it (0177: each
// borrowed spec is written onto its measurement so a later panel edit can't flip a signed result). The trail keeps that
// as the approver's own row, "Updated … Measurements", one line above "Approved": it read as if the reviewer had
// changed the results. When that row adds nothing but kept specs (every value, unit, method and note as before), it
// folds into its approval the same way, which then says where the specs came from. The trail, CSV and pack keep both.
//   → the names the specs were kept from ([] when none is named), or null when the row changed anything else.
const _AUDIT_SPEC_KEYS = ['acceptanceCriteria', 'specRaw', 'specFrozen'];
function _auditSpecKeptOnly(e) {
  if (!e || e.action !== 'update' || e.entityType !== 'testResult' || !e.changes) return null;
  let ch = e.changes;
  if (typeof ch === 'string') { try { ch = JSON.parse(ch); } catch (_) { return null; } }
  const keys = ch && typeof ch === 'object' ? Object.keys(ch) : [];
  if (keys.length !== 1 || keys[0] !== 'measurements' || !Array.isArray(ch.measurements)) return null;
  const [o, n] = ch.measurements;
  if (!Array.isArray(o) || !Array.isArray(n) || o.length !== n.length) return null;
  const bare = m => { const c = { ...m }; _AUDIT_SPEC_KEYS.forEach(k => delete c[k]); return JSON.stringify(c, Object.keys(c).sort()); };
  const names = [];
  let kept = 0;
  for (let i = 0; i < n.length; i++) {
    const a = o[i], b = n[i];
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return null;
    if (a.specFrozen) { if (JSON.stringify(a) !== JSON.stringify(b)) return null; continue; }   // kept earlier: untouched now
    if (bare(a) !== bare(b)) return null;                       // a value, unit, method or note changed: a real edit
    if (!b.specFrozen) { if (JSON.stringify(a) !== JSON.stringify(b)) return null; continue; }
    if (a.acceptanceCriteria != null) return null;               // it had its own spec: this replaced it
    kept++;
    // "panel Shampoo QC", "method Appearance": a bare name read as one list of the same kind of thing
    const nm = String(b.specFrozen.name || '').trim(), src = nm && (b.specFrozen.from === 'method' ? flMsg('ui.audit.spec.from_method', { name: nm }, 'method ' + nm) : flMsg('ui.audit.spec.from_panel', { name: nm }, 'panel ' + nm));
    if (src && !names.includes(src)) names.push(src);
  }
  return kept ? names : null;
}
const _AUDIT_APPROVALS = new Set(['review-approve', 'review-override']);
// A record's row that says nothing a person did: its files re-saved as their cloud copy landed, or only the Trash's
// bookkeeping (dogfooding, 24 Nov: a bare "Updated Citrus Fragrance" after each upload). Hidden with the review folds.
const _AUDIT_FILE_KEYS = new Set(['documents', 'fileAttachments', '_trashedFiles', '_delFiles', '_purgedFiles', 'updatedAt', 'editedAt', '_savedBy']);
function _auditSaysNothing(e) {
  if (!e || e.action !== 'update' || !e.changes) return false;
  let ch = e.changes;
  if (typeof ch === 'string') { try { ch = JSON.parse(ch); } catch (_) { return false; } }
  const keys = ch && typeof ch === 'object' ? Object.keys(ch) : [];
  if (!keys.length || !keys.every(k => _AUDIT_FILE_KEYS.has(k))) return false;
  const words = _auditChanges(e);
  return Array.isArray(words) && words.length === 0;
}
function _auditFoldReview(rows) {
  if (typeof _auditSaysNothing === 'function' && rows.some(_auditSaysNothing)) rows = rows.filter(e => !_auditSaysNothing(e));
  const steps = new Map();   // record → its review rows
  rows.forEach(e => { if (_AUDIT_REVIEW_STEPS.has(e.action)) { const k = e.entityType + ':' + e.entityId; (steps.get(k) || steps.set(k, []).get(k)).push(e); } });
  if (!steps.size) return rows;
  const into = new Map(), spec = new Map(), hide = new Set();
  rows.forEach(e => {
    const st = _auditStatusOnly(e), sp = st ? null : _auditSpecKeptOnly(e);
    if (!st && !sp) return;
    const t = Date.parse(e.ts), map = st ? into : spec;
    const r = (steps.get(e.entityType + ':' + e.entityId) || [])
      .find(r => !map.has(r) && (st || _AUDIT_APPROVALS.has(r.action)) && (r.actor || '') === (e.actor || '') && Math.abs(Date.parse(r.ts) - t) < 5000);
    if (r) { map.set(r, st || sp); hide.add(e); }
  });
  return hide.size ? rows.filter(e => !hide.has(e)).map(e => (into.has(e) || spec.has(e)
    ? { ...e, ...(into.has(e) ? { _foldedStatus: into.get(e) } : {}), ...(spec.has(e) ? { _foldedSpec: spec.get(e) } : {}) } : e)) : rows;
}

function _auditChangedFieldsHtml(entry) {
  if (entry && Array.isArray(entry._foldedSpec)) {
    const txt = flMsg('ui.audit.spec.kept', null, "Specs kept as approved") + (entry._foldedSpec.length ? flMsg('ui.audit.spec.from', { names: entry._foldedSpec.join(', ') }, ': from ' + entry._foldedSpec.join(', ')) : '');
    return `<div class="audit-changed" style="font-size:11.5px;color:var(--text-muted);margin-top:2px" title="${flMsg('ui.audit.spec.kept_tip', null, "Each spec this report borrowed is now stored on it. No reading changed.")}">${esc(txt)}</div>`;
  }
  if (entry && Array.isArray(entry._foldedStatus)) {
    const [o, n] = entry._foldedStatus, txt = flMsg('ui.audit.status_change', { was: o == null || o === '' ? '—' : o, now: n == null || n === '' ? '—' : n }, `Status ${o == null || o === '' ? '—' : o} → ${n == null || n === '' ? '—' : n}`);
    return `<div class="audit-changed" style="font-size:11.5px;color:var(--text-muted);margin-top:2px">${esc(txt)}</div>`;
  }
  const ch = _auditChanges(entry);
  if (ch && ch.length) {
    const CAP = 6, texts = ch.map(c => c.text);
    const shown = texts.slice(0, CAP).join(' · ') + (texts.length > CAP ? ' ' + flMsg('ui.audit.more_count', { n: texts.length - CAP }, `+${texts.length - CAP} more`) : '');
    return `<div class="audit-changed" style="font-size:11.5px;color:var(--text-muted);margin-top:2px" title="${esc(texts.join('\n'))}">${esc(shown)}</div>`;
  }
  const labels = _auditChangedFields(entry);
  if (!labels.length) return '';
  const CAP = 8;
  const shown = labels.slice(0, CAP).join(', ') + (labels.length > CAP ? ' ' + flMsg('ui.audit.more_count', { n: labels.length - CAP }, `+${labels.length - CAP} more`) : '');
  return `<div class="audit-changed" style="font-size:11.5px;color:var(--text-muted);margin-top:2px" title="${esc(flMsg('ui.audit.changed_fields', { fields: labels.join(', ') }, 'Changed: ' + labels.join(', ')))}">${esc(flMsg('ui.audit.changed_fields', { fields: shown }, 'Changed: ' + shown))}</div>`;
}

// scope: { label, keys: ['ingredient:<id>', 'lot:<id>', …] } — set by a record's
// "View all activity" / "View history" link (build 34a); shown as a removable
// chip, and it resets like any other filter.
// Notes only = Documents lit (its Notebook notes tile opens this); anything else = Activity (39i, 39j).
function _auditNavSync() {
  const nb = _auditFilter && _auditFilter.entityType === 'note';
  document.getElementById('nav-documents')?.classList.toggle('active', nb);
  document.getElementById('nav-audit')?.classList.toggle('active', !nb);
  const h = document.getElementById('audit-h2');
  if (h) h.textContent = nb ? h.dataset.notes : h.dataset.all;
  const pt = document.getElementById('page-title');
  if (pt && currentView === 'audit') pt.textContent = nb ? flMsg('ui.page.notebook', null, 'Notebook') : flMsg('ui.page.audit_log', null, 'Audit Log');
}
let _auditFilter = { entityType: '', action: '', query: '', actor: '', scope: null };

// Shared filtered + sorted view of db.auditLog — used by the table render AND
// the CSV export, so the export has the same rows in the same order (on screen, a review step's status-only row is
// folded into it, _auditFoldReview; the CSV keeps both).
function _auditFilteredRows() {
  let rows = db.auditLog || [];
  if (_auditFilter.scope) { const k = new Set(_auditFilter.scope.keys || []); rows = rows.filter(e => k.has(e.entityType + ':' + e.entityId)); }
  if (_auditFilter.entityType) rows = rows.filter(e => e.entityType === _auditFilter.entityType);
  if (_auditFilter.action)     rows = rows.filter(e => e.action === _auditFilter.action);
  if (_auditFilter.actor)      rows = rows.filter(e => (e.actor || '') === _auditFilter.actor);
  if (_auditFilter.query) {
    const q = _auditFilter.query.toLowerCase();
    rows = rows.filter(e =>
      (e.summary || '').toLowerCase().includes(q) ||
      (e.entityType === 'stockMovement' && _auditSummaryText(e).toLowerCase().includes(q)) ||
      (e.entityType === 'note' && _auditNoteText(e).toLowerCase().includes(q)) ||   // a note's own words (35u)
      (e.actor || '').toLowerCase().includes(q) ||
      (e.actorName || '').toLowerCase().includes(q) ||
      (e.entityId || '').toLowerCase().includes(q) ||
      _auditChangedFields(e).join(' ').toLowerCase().includes(q)
    );
  }
  if (typeof sortData === 'function') rows = sortData(rows, 'audit', _auditSortAccessor);
  return rows;
}

// The request a row is about: a request row's own id, or the one a comment on it carries (extra.request).
function _auditRequestId(e) {
  if (!e) return '';
  if (e.entityType === 'request') return e.entityId || '';
  return (e.extra && typeof e.extra === 'object' && e.extra.request) || '';
}

function _auditEntityNameLookup(entry) {
  // Try to resolve the linked entity's current display name, falling back to
  // what was captured in the audit row itself.
  // A request not on a record has no type and no id: the server names it by its number (TYPE-1213).
  if (!entry.entityType && _auditRequestId(entry)) return entry.uid || entry.name || flMsg('ui.audit.type.request', null, "Request");
  if (!entry.entityId || !entry.entityType) return '';
  // A shared view is named by its live name, else the name the server kept with the row (TYPE-1213: "—").
  if (/^view:/.test(entry.entityType)) {
    const kind = entry.entityType.slice(5);
    const v = typeof flSharedViews === 'function' ? (flSharedViews(kind) || []).find(x => x && x.id === entry.entityId) : null;
    if (v && v.name) return v.name;
    const m = /^(?:Comment on|Discussion (?:resolved|reopened) on) (.+?)(?::|$)/.exec(entry.summary || '');
    return (m && !/^REQ-\d+$/.test(m[1]) ? m[1] : '') || (!_auditRequestId(entry) && entry.name) || flMsg('ui.audit.shared_view', null, "Shared view");
  }
  if (entry.entityType === 'request') return entry.uid || entry.name || '';
  // A lot is named by its lot number and the ingredient it belongs to (build 34a).
  // A formula version is named by its formula and number: "Nova hand cream Ultra v2" (39d).
  if (entry.entityType === 'formulaVersion') {
    const v = _auditVersionOf(entry);
    if (!v) return '';
    const f = (db.formulations || []).find(x => x.id === v.formulationId);
    return `${f ? (f.name || f.uid) : flMsg('ui.audit.type.formulation', null, "Formula")} v${v.versionNumber}`;
  }
  if (entry.entityType === 'note') return _auditNoteLabel(entry);
  if (entry.entityType === 'lot') {
    const live = (db.lots || []).find(l => l.id === entry.entityId);
    const t = live ? null : (db.trash || []).find(x => x.type === 'lot' && x.item && x.item.id === entry.entityId);
    const lot = live || (t && t.item);
    if (!lot) return '';
    const ing = (db.ingredients || []).find(i => i.id === lot.ingredientId);
    return `${lot.lotNumber || lot.uid || flMsg('ui.audit.lot_fallback', null, "lot")}${ing ? ' · ' + (ing.name || ing.uid) : ''}${live ? '' : ' ' + flMsg('ui.audit.trashed', null, "(trashed)")}`;
  }
  const map = {
    ingredient:  'ingredients',
    formulation: 'formulations',
    project:     'projects',
    batch:       'batches',
    sample:      'samples',
    template:    'templates',
    parameter:   'parameters',
    equipment:   'equipment',
    testResult:  'testResults',
    supplier:    'suppliers',
    client:      'clients',
  };
  const arrName = map[entry.entityType];
  if (!arrName) return '';
  const live = (db[arrName] || []).find(x => x.id === entry.entityId);
  if (live) return live.name || live.uid || '';
  // Check trash
  const trashed = (db.trash || []).find(t => t.type === entry.entityType && t.item.id === entry.entityId);
  if (trashed) return (trashed.item.name || trashed.item.uid || '') + ' ' + flMsg('ui.audit.trashed', null, "(trashed)");
  return '';
}

// "−5 kg Acrylic Latex Binder · lot AC-2405 · Disposed: Wrote off 5 kg …", from the row's new values or the live record.
function _auditMovementLine(e) {
  const ch = e.changes && typeof e.changes === 'object' ? e.changes : {};
  const live = (db.stockMovements || []).find(m => m && m.id === e.entityId) || {};
  const v = k => (Array.isArray(ch[k]) && ch[k][1] != null) ? ch[k][1] : live[k];
  const d = parseFloat(v('delta'));
  if (!isFinite(d)) return '';
  const ing = (db.ingredients || []).find(i => i.id === v('ingredientId'));
  const lot = v('lotId') ? (db.lots || []).find(l => l.id === v('lotId')) : null;
  const why = typeof _movReasonLabel === 'function' ? _movReasonLabel(v('reason')) : String(v('reason') || '');
  const note = String(v('note') || '').trim();
  const qty = `${d < 0 ? '−' : '+'}${+Math.abs(d).toFixed(6)} ${v('unit') || ''}`.trimEnd();
  return [`${qty} ${ing ? (ing.name || ing.uid) : flMsg('ui.audit.stock', null, "stock")}`, lot ? flMsg('ui.audit.lot_ref', { lot: lot.lotNumber || lot.uid }, `lot ${lot.lotNumber || lot.uid}`) : '', [why, note].filter(Boolean).join(': ')]
    .filter(Boolean).join(' · ');
}

// A notebook entry has no name: it is "Note on BATCH-0187" (OOS drill, 29 Nov: the row read "Created mx2l6u1r1kneyq").
function _auditNoteLabel(entry) {
  const n = (db.notebookEntries || []).find(x => x && x.id === entry.entityId);
  if (!n) return '';
  const coll = { batch: 'batches', formulation: 'formulations', sample: 'samples', project: 'projects', testResult: 'testResults',
    ingredient: 'ingredients', equipment: 'equipment', lot: 'lots' }[n.entityType];
  const r = coll ? (db[coll] || []).find(x => x && x.id === n.entityId) : null;
  return flMsg('ui.audit.note_on', { name: r ? (r.uid || r.name || n.entityType) : (n.entityType || flMsg('ui.audit.a_record', null, "a record")) }, 'Note on ' + (r ? (r.uid || r.name || n.entityType) : (n.entityType || 'a record')));
}
// 35u (Jun, 12 Dec): Activity is the workspace's notebook. A note's Created row shows the note itself: its words
// (the search's match marked), #tags and @record links that work, its files, and a retraction if there is one.
// Only notes on this device: a Team wall's notes never reach it, and an entry whose note isn't here keeps its line.
function _auditNoteOf(e) {
  return e && e.entityType === 'note' ? (db.notebookEntries || []).find(x => x && x.id === e.entityId) || null : null;
}
function _auditNoteText(e) {
  const n = _auditNoteOf(e);
  return n && typeof _nbPlainText === 'function' ? _nbPlainText(n) : '';
}
function _auditNoteCellHtml(e) {
  if (!e || e.entityType !== 'note' || e.action !== 'create') return '';
  const n = _auditNoteOf(e);
  if (!n || typeof _nbPlainText !== 'function') return '';
  let text = _nbPlainText(n);
  if (text.length > 280) text = text.slice(0, 277).replace(/\s+\S*$/, '') + '…';
  // Tags and @record links work here too, and the search's match is marked, in the text only (never in a tag's
  // markup or an entity): the escaped text becomes a small tree, then its text nodes are split.
  const tpl = document.createElement('template');
  tpl.innerHTML = typeof _nbTagText === 'function' ? _nbTagText(esc(text)) : esc(text);
  const links = new Map();
  String(n.body || '').replace(/<a [^>]*href="#rec\/([A-Za-z]+)\/([^"\/\s]+)"[^>]*>(@[^<]+)<\/a>/g, (m, t, id, label) => { links.set(label, { t, id: decodeURIComponent(id) }); return m; });
  const q = String(_auditFilter.query || '').trim();
  const parts = [...links.keys()].map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (q) parts.push(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (parts.length) {
    const re = new RegExp('(' + parts.join('|') + ')', 'gi');
    const walker = document.createTreeWalker(tpl.content, 4), texts = [];
    while (walker.nextNode()) texts.push(walker.currentNode);
    texts.forEach(t => {
      const v = t.nodeValue, bits = v.split(re);
      if (bits.length < 2) return;
      const frag = document.createDocumentFragment();
      bits.forEach((b, i) => {
        if (!b) return;
        if (i % 2 === 0) { frag.appendChild(document.createTextNode(b)); return; }
        const L = links.get(b);
        let el;
        if (L) { el = document.createElement('a'); el.href = '#'; el.className = 'nb-rec'; el.dataset.recType = L.t; el.dataset.recId = L.id; el.dataset.returnFlash = ''; el.textContent = b; }
        else { el = document.createElement('mark'); el.textContent = b; }
        frag.appendChild(el);
      });
      t.parentNode.replaceChild(frag, t);
    });
  }
  const html = tpl.innerHTML;
  const r = n.retracted && typeof n.retracted === 'object' ? n.retracted : null;
  const files = (n.attachments || []).filter(a => a && a.id).map(a =>
    `<a href="#" class="nb-file" onclick="event.preventDefault();openNotebookAttachment('${escJsAttr(n.id)}','${escJsAttr(a.id)}',${typeof window.flViewFile === 'function' || (a.type && a.type.startsWith('image/')) ? 'false' : 'true'})">${esc(a.filename || flMsg('ui.audit.file_word', null, "file"))}</a>`).join('');
  const who = r && typeof _nbWho === 'function' ? _nbWho(r.by) : (r ? r.by : '');
  return `<div class="audit-note${r ? ' is-retracted' : ''}">${html || '<span style="color:var(--text-muted)">' + flMsg('ui.audit.files_only', null, "(files only)") + '</span>'}</div>`
    + (files ? `<div class="audit-note-files">${files}</div>` : '')
    + (r ? `<div class="audit-note-retracted">${flMsg('ui.audit.retracted_by', { who: esc(who || '—') }, `Retracted by ${esc(who || '—')}`)}${r.reason ? flMsg('ui.audit.retracted_reason', { reason: esc(r.reason) }, ': ' + esc(r.reason)) : ''}</div>` : '');
}
function _auditVersionOf(entry) {
  return (db.formulaVersions || []).find(x => x.id === entry.entityId) || null;
}
// The summary as the row shows it. The server names a record from its name field; a formula version has none, so its
// rows read "Created mvo8humc83de5" (Jun, 25 Oct): on screen they say which version of which formula. The trail and
// the CSV keep the server's text.
function _auditSummaryText(e) {
  const s = e.summary || '';
  // A stock movement has no name, so the server's row read "Created mwmoflf63np8e", and a search for a write-off's
  // reason found nothing (inventory sim, 18 Nov). On screen and in search it says what moved, by how much, from which
  // lot and why; the trail and the CSV keep the server's text.
  if (e.entityType === 'stockMovement' && e.entityId && s.includes(e.entityId)) {
    const m = _auditMovementLine(e);
    if (m) return s === 'Created ' + e.entityId ? m : s.split(e.entityId).join(m);   // the Created badge already says it
  }
  if (e.entityType === 'note' && e.entityId && s.includes(e.entityId)) {
    const label = _auditNoteLabel(e);
    if (label) return s === 'Created ' + e.entityId ? label : s.split(e.entityId).join(label);
  }
  if (e.entityType === 'formulaVersion' && e.entityId && s.includes(e.entityId)) {
    const label = _auditEntityNameLookup(e);
    if (label) {
      if (/^Created /.test(s)) return flMsg('ui.audit.saved_version', { name: label }, 'Saved version ' + label);
      if (/^Deleted for good: /.test(s)) return flMsg('ui.audit.deleted_version', { name: label }, 'Deleted version ' + label + ' for good');
      return s.split(e.entityId).join(label);
    }
  }
  return s;
}

function _navigateToAuditEntity(entityType, entityId) {
  if (!entityType || !entityId) return;
  // A shared view opens on its page with its discussion; a request opens its card (TYPE-1213).
  if (/^view:/.test(entityType)) { if (typeof flTalkGoTo === 'function') flTalkGoTo(entityType, entityId, ''); return; }
  if (entityType === 'request') { if (typeof flTalkOpenRequest === 'function') flTalkOpenRequest(entityId); return; }
  const routeMap = {
    ingredient:  'ingredient-detail',
    formulation: 'formulation-detail',
    project:     'project-detail',
    batch:       'batch-detail',
    sample:      'sample-detail',
    template:    'templates',           // no detail route, list view
    parameter:   'parameter-detail',
    equipment:   'equipment-detail',
    testResult:  'test-detail',
  };
  // A lot opens its ingredient's Inventory tab, where the lot is listed.
  if (entityType === 'lot') {
    const lot = (db.lots || []).find(l => l.id === entityId);
    if (lot) navigate('ingredient-detail', { id: lot.ingredientId, tab: 'inventory' });
    return;
  }
  // A formula version opens its formula's Versions tab.
  if (entityType === 'formulaVersion') {
    const v = _auditVersionOf({ entityId });
    if (v) { navigate('formulation-detail', v.formulationId); setTimeout(() => { if (typeof switchFormTab === 'function') switchFormTab('versions'); }, 0); }
    return;
  }
  // A note opens the record it is on, at the note (35u).
  if (entityType === 'note') {
    const n = (db.notebookEntries || []).find(x => x && x.id === entityId);
    if (!n || n.entityType === 'note') return;
    _navigateToAuditEntity(n.entityType, n.entityId);
    // The record's page may still be laying out (charts, tabs): look again until the note sits still.
    [300, 900].forEach((ms, i) => setTimeout(() => {
      const el = document.querySelector(`.notebook-entry[data-note-id="${CSS.escape(entityId)}"]`);
      if (!el) return;
      el.scrollIntoView({ block: 'center' });
      if (i === 0) { el.classList.add('nb-flash'); setTimeout(() => el.classList.remove('nb-flash'), 1800); }
    }, ms));
    return;
  }
  if (entityType === 'supplier') { navigate('supplier-detail', entityId); return; }
  if (entityType === 'client') { navigate('client-detail', entityId); return; }
  const route = routeMap[entityType];
  if (!route) return;
  navigate(route, entityId);
}

// target: 'content' (full-page shell — Activity lives in the System nav group) or
// an embedded container id (kept generic for reuse). Page title + topbar actor
// input only exist in the full-page shell, so they're skipped when embedded.
function renderAuditView(target) {
  const _tgt = (target !== undefined) ? target : 'content';
  // Pro: refresh the shared workspace trail from the cloud when the view opens,
  // then re-render. Best-effort (no-op for Free / offline).
  try { (typeof window !== 'undefined' ? window.__pro : null)?.refreshAudit?.(); } catch (_) {}
  if (_tgt === 'content') {
    const _pt = document.getElementById('page-title');
    if (_pt) _pt.textContent = (_auditFilter && _auditFilter.entityType === 'note') ? flMsg('ui.page.notebook', null, 'Notebook') : flMsg('ui.page.audit_log', null, 'Audit Log');
    const _ta = document.getElementById('topbar-actions');
    if (_ta) {
      // Pro: audit entries are attributed to the signed-in account — show the
      // email read-only (it can't be overridden). Free: keep the editable name.
      let _proEmail = null;
      try { if (window.__pro && window.__pro.getCurrentUser) { const u = window.__pro.getCurrentUser(); if (u && u.email) _proEmail = u.email; } } catch (_) {}
      _ta.innerHTML = _proEmail
        ? `<span style="font-size:12px;color:var(--text-muted);margin-right:6px">${flMsg('ui.audit.actor', null, "Actor:")}</span>
           <span style="font-size:12px;font-weight:600" title="${flMsg('ui.audit.actor_attr_title', null, "Audit entries are attributed to your signed-in account")}">${esc(_proEmail)}</span>`
        : `<span style="font-size:12px;color:var(--text-muted);margin-right:8px">${flMsg('ui.audit.actor', null, "Actor:")}</span>
           <input id="audit-actor" value="${esc(localStorage.getItem('formlab_actor') || 'user')}" oninput="setAuditActor(this.value)" style="width:120px;padding:4px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px" title="${flMsg('ui.audit.actor_title', null, "Name attached to every audit entry you create")}" />`;
    }
  }
  const log = db.auditLog || [];
  // In the order people read them, by label, not by key (TYPE-1213: "Test Method" sat between Notebook entry and Step Preset).
  const _byLabel = lab => (x, y) => lab(x).localeCompare(lab(y));
  const types = [...new Set(log.map(e => e.entityType).filter(Boolean))].sort(_byLabel(t => _AUDIT_TYPE_LABELS[t] || t));
  const actions = [...new Set(log.map(e => e.action).filter(Boolean))].sort(_byLabel(a => _AUDIT_ACTION_BADGES[a]?.label || a));
  // The filter names people as the rows do (actorName), not by email (dogfooding 3 Dec: an auditor saw a list of
  // addresses); the value stays the email, so two people with one name still filter apart.
  const actorName = new Map();
  log.forEach(e => { if (e.actor && e.actorName && !actorName.has(e.actor)) actorName.set(e.actor, e.actorName); });
  const actorLabel = a => {
    const n = actorName.get(a);
    if (!n) return a;
    const twin = [...actorName.entries()].some(([k, v]) => k !== a && v === n);
    return twin ? `${n} (${a})` : n;
  };
  const actors = [...new Set(log.map(e => e.actor).filter(Boolean))].sort((x, y) => actorLabel(x).localeCompare(actorLabel(y)));
  const th = (typeof thSort === 'function') ? thSort : (v, c, l) => `<th>${l}</th>`;
  // Retention control — workspace owner only (Pro). Shows the current policy.
  let _ownerRetention = null, _isOwner = false;
  try {
    if (window.__pro && window.__pro.getCurrentUser) {
      const u = window.__pro.getCurrentUser();
      if (u && u.role === 'owner') {
        _isOwner = true;
        _ownerRetention = (window.__pro.getAuditRetention ? window.__pro.getAuditRetention() : null);
      }
    }
  } catch (_) {}
  // P11-2 (0181): a Team workspace keeps its trail while Part 11 controls are on; the owner turns them off to set one.
  let _p11Keeps = false;
  try { const pol = window.__pro?.getMemberPolicy?.(); _p11Keeps = Array.isArray(window.flMyCaps) && !!pol && pol.part11 !== false; } catch (_) {}
  const _retentionCtl = (_isOwner && _p11Keeps) ? `
    <span style="font-size:12px;color:var(--text-muted);margin-left:4px" data-tip="${flMsg('ui.audit.retention.p11_tip', null, "Part 11 controls are on, so the audit trail is kept for as long as the workspace. Turn them off in Settings › Security to set a retention.")}">${flMsg('ui.audit.retention.p11_kept', null, "Kept for as long as the workspace")}</span>` : _isOwner ? `
    <span style="font-size:12px;color:var(--text-muted);margin-left:4px">${flMsg('ui.audit.retention.keep', null, "Keep:")}</span>
    <select onchange="_setAuditRetention(this.value)" title="${flMsg('ui.audit.retention.tip', null, "How long the shared audit trail is retained (owner only)")}" style="padding:6px 10px;border:1px solid var(--border);border-radius:10px;font-size:13px;width:auto;flex:0 0 auto;background:var(--dk-surface, #fff)">
      <option value=""${_ownerRetention==null?' selected':''}>${flMsg('ui.audit.retention.forever', null, "Forever")}</option>
      ${[30,90,180,365].map(d => `<option value="${d}"${_ownerRetention===d?' selected':''}>${flMsg('ui.audit.retention.days', { n: d }, `${d} days`)}</option>`).join('')}
    </select>` : '';
  // Beat the global `select{width:100%}` rule so the filters sit inline.
  const sel = 'padding:6px 10px;border:1px solid var(--border);border-radius:6px;font-size:13px;width:auto;max-width:220px;flex:0 0 auto;background:var(--dk-surface, #fff)';
  document.getElementById(_tgt).innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.html.template.6af3884aef", { defaultValue: "<div class=\"card\" style=\"margin-bottom:16px\"> <div class=\"card-header\"> <h2 id=\"audit-h2\" data-all=\"{{p0}}\" data-notes=\"{{p1}}\">{{p2}}</h2> <div style=\"display:flex;gap:8px;align-items:center\"> <button class=\"btn btn-secondary btn-sm\" onclick=\"exportAuditCsv()\" title=\"{{p3}}\"><img class=\"dl-icon\" src=\"icns-svg/actions/export.svg?v=a571b71cd4\" alt=\"\"> CSV</button> {{p4}} </div> </div> <div style=\"display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 18px;border-bottom:1px solid var(--border)\"> {{p5}} <input id=\"audit-q\" type=\"text\" placeholder=\"{{p6}}\" value=\"{{p7}}\" oninput=\"_auditFilter.query=this.value;_renderAuditRows()\" style=\"{{p8}};width:220px;flex:1 1 220px;max-width:340px\" /> <select id=\"audit-actor\" onchange=\"_auditFilter.actor=this.value;_renderAuditRows()\" style=\"{{p9}}\" title=\"{{p10}}\"> <option value=\"\">{{p11}}</option> {{p12}} </select> <select id=\"audit-type\" onchange=\"_auditFilter.entityType=this.value;_renderAuditRows();_auditNavSync()\" style=\"{{p13}}\"> <option value=\"\">{{p14}}</option> {{p15}} </select> <select id=\"audit-action\" onchange=\"_auditFilter.action=this.value;_renderAuditRows()\" style=\"{{p16}}\"> <option value=\"\">{{p17}}</option> {{p18}} </select> <button id=\"audit-clear\" class=\"btn btn-secondary btn-sm\" onclick=\"_auditClearFilters()\" title=\"{{p19}}\" style=\"{{p20}}\">{{p21}}</button> </div> <div class=\"table-wrap\"> <table id=\"audit-table\" class=\"fl-band\"> <thead><tr> {{p22}}{{p23}}{{p24}}{{p25}}{{p26}}{{p27}} </tr></thead> <tbody id=\"audit-tbody\"></tbody> </table> </div> <div id=\"audit-loadmore\" style=\"text-align:center;padding:8px\"></div> </div> <div style=\"font-size:11px;color:var(--text-muted);margin-top:8px\">{{p28}}</div>", p0: flMsg('ui.activity.all', { n: ('' + log.length) + (log.length >= AUDIT_LOG_MAX ? '+' : '') }, `All Activity (${log.length}${log.length >= AUDIT_LOG_MAX ? '+' : ''})`), p1: flMsg('ui.activity.notes', { n: '' + log.filter(e => e && e.entityType === 'note' && e.action === 'create').length }, `Notes (${log.filter(e => e && e.entityType === 'note' && e.action === 'create').length})`), p2: _auditFilter.entityType === 'note' ? flMsg('ui.activity.notes', { n: '' + log.filter(e => e && e.entityType === 'note' && e.action === 'create').length }, `Notes (${log.filter(e => e && e.entityType === 'note' && e.action === 'create').length})`) : flMsg('ui.activity.all', { n: ('' + log.length) + (log.length >= AUDIT_LOG_MAX ? '+' : '') }, `All Activity (${log.length}${log.length >= AUDIT_LOG_MAX ? '+' : ''})`), p3: flMsg('ui.audit.export_tip', null, "Export the filtered activity to CSV (current filters)"), p4: _retentionCtl, p5: _auditScopeChipHtml(), p6: flMsg('ui.audit.search_placeholder', null, "Search activity…"), p7: esc(_auditFilter.query), p8: sel, p9: sel, p10: flMsg('ui.audit.filter_actor_tip', null, "Filter by who acted"), p11: flMsg('ui.audit.anyone', null, "Anyone"), p12: actors.map(a => `<option value="${esc(a)}"${_auditFilter.actor===a?' selected':''}>${esc(actorLabel(a))}</option>`).join(''), p13: sel, p14: flMsg('ui.audit.all_types', null, "All types"), p15: types.map(t => `<option value="${t}"${_auditFilter.entityType===t?' selected':''}>${esc(_AUDIT_TYPE_LABELS[t] || t)}</option>`).join(''), p16: sel, p17: flMsg('ui.audit.all_actions', null, "All actions"), p18: actions.map(a => `<option value="${a}"${_auditFilter.action===a?' selected':''}>${esc(_AUDIT_ACTION_BADGES[a]?.label || a)}</option>`).join(''), p19: flMsg('ui.audit.clear_tip', null, "Clear all filters"), p20: (_auditFilter.query||_auditFilter.actor||_auditFilter.entityType||_auditFilter.action||_auditFilter.scope)?'':(globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.html.template.d50348e070", { defaultValue: "display:none" }) : ('display:none')), p21: flMsg('ui.common.clear', null, "Clear"), p22: th('audit','ts',flMsg('ui.audit.col.when', null, "When")), p23: th('audit','actor',flMsg('ui.audit.col.actor', null, "Actor")), p24: th('audit','action',flMsg('ui.audit.col.action', null, "Action")), p25: th('audit','entityType',flMsg('ui.audit.col.type', null, "Type")), p26: th('audit','entity',flMsg('ui.audit.col.entity', null, "Entity")), p27: th('audit','summary',flMsg('ui.audit.col.summary', null, "Summary")), p28: flMsg('ui.audit.recent_hint', null, "Showing the most recent entries. Use \"Load older\" or Export CSV to view full history.") }) : (`
    <div class="card" style="margin-bottom:16px">
      <div class="card-header">
        <h2 id="audit-h2" data-all="${flMsg('ui.activity.all', { n: ('' + log.length) + (log.length >= AUDIT_LOG_MAX ? '+' : '') }, `All Activity (${log.length}${log.length >= AUDIT_LOG_MAX ? '+' : ''})`)}" data-notes="${flMsg('ui.activity.notes', { n: '' + log.filter(e => e && e.entityType === 'note' && e.action === 'create').length }, `Notes (${log.filter(e => e && e.entityType === 'note' && e.action === 'create').length})`)}">${_auditFilter.entityType === 'note' ? flMsg('ui.activity.notes', { n: '' + log.filter(e => e && e.entityType === 'note' && e.action === 'create').length }, `Notes (${log.filter(e => e && e.entityType === 'note' && e.action === 'create').length})`) : flMsg('ui.activity.all', { n: ('' + log.length) + (log.length >= AUDIT_LOG_MAX ? '+' : '') }, `All Activity (${log.length}${log.length >= AUDIT_LOG_MAX ? '+' : ''})`)}</h2>
        <div style="display:flex;gap:8px;align-items:center">
          <button class="btn btn-secondary btn-sm" onclick="exportAuditCsv()" title="${flMsg('ui.audit.export_tip', null, "Export the filtered activity to CSV (current filters)")}"><img class="dl-icon" src="icns-svg/actions/export.svg?v=a571b71cd4" alt=""> CSV</button>
          ${_retentionCtl}
        </div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 18px;border-bottom:1px solid var(--border)">
        ${_auditScopeChipHtml()}
        <input id="audit-q" type="text" placeholder="${flMsg('ui.audit.search_placeholder', null, "Search activity…")}" value="${esc(_auditFilter.query)}" oninput="_auditFilter.query=this.value;_renderAuditRows()" style="${sel};width:220px;flex:1 1 220px;max-width:340px" />
        <select id="audit-actor" onchange="_auditFilter.actor=this.value;_renderAuditRows()" style="${sel}" title="${flMsg('ui.audit.filter_actor_tip', null, "Filter by who acted")}">
          <option value="">${flMsg('ui.audit.anyone', null, "Anyone")}</option>
          ${actors.map(a => `<option value="${esc(a)}"${_auditFilter.actor===a?' selected':''}>${esc(actorLabel(a))}</option>`).join('')}
        </select>
        <select id="audit-type" onchange="_auditFilter.entityType=this.value;_renderAuditRows();_auditNavSync()" style="${sel}">
          <option value="">${flMsg('ui.audit.all_types', null, "All types")}</option>
          ${types.map(t => `<option value="${t}"${_auditFilter.entityType===t?' selected':''}>${esc(_AUDIT_TYPE_LABELS[t] || t)}</option>`).join('')}
        </select>
        <select id="audit-action" onchange="_auditFilter.action=this.value;_renderAuditRows()" style="${sel}">
          <option value="">${flMsg('ui.audit.all_actions', null, "All actions")}</option>
          ${actions.map(a => `<option value="${a}"${_auditFilter.action===a?' selected':''}>${esc(_AUDIT_ACTION_BADGES[a]?.label || a)}</option>`).join('')}
        </select>
        <button id="audit-clear" class="btn btn-secondary btn-sm" onclick="_auditClearFilters()" title="${flMsg('ui.audit.clear_tip', null, "Clear all filters")}" style="${(_auditFilter.query||_auditFilter.actor||_auditFilter.entityType||_auditFilter.action||_auditFilter.scope)?'':'display:none'}">${flMsg('ui.common.clear', null, "Clear")}</button>
      </div>
      <div class="table-wrap">
        <table id="audit-table" class="fl-band">
          <thead><tr>
            ${th('audit','ts',flMsg('ui.audit.col.when', null, "When"))}${th('audit','actor',flMsg('ui.audit.col.actor', null, "Actor"))}${th('audit','action',flMsg('ui.audit.col.action', null, "Action"))}${th('audit','entityType',flMsg('ui.audit.col.type', null, "Type"))}${th('audit','entity',flMsg('ui.audit.col.entity', null, "Entity"))}${th('audit','summary',flMsg('ui.audit.col.summary', null, "Summary"))}
          </tr></thead>
          <tbody id="audit-tbody"></tbody>
        </table>
      </div>
      <div id="audit-loadmore" style="text-align:center;padding:8px"></div>
    </div>
    <div style="font-size:11px;color:var(--text-muted);margin-top:8px">${flMsg('ui.audit.recent_hint', null, "Showing the most recent entries. Use \"Load older\" or Export CSV to view full history.")}</div>
  `));
  _renderAuditRows();
  if (typeof applyColConfig === 'function') {
    requestAnimationFrame(() => applyColConfig('audit-table', 'audit'));
  }
}

// Sort accessor for the audit table.
function _auditSortAccessor(e, col) {
  if (col === 'ts')         return e.ts || '';
  if (col === 'actor')      return e.actor || '';
  if (col === 'action')     return e.action || '';
  if (col === 'entityType') return _AUDIT_TYPE_LABELS[e.entityType] || e.entityType || '';
  if (col === 'entity')     return _auditEntityNameLookup(e) || '';
  if (col === 'summary')    return e.summary || '';
  return '';
}

function _renderAuditRows() {
  const tbody = document.getElementById('audit-tbody');
  if (!tbody) return;
  _renderAuditLoadMore();
  const cb = document.getElementById('audit-clear');
  if (cb) cb.style.display = (_auditFilter.query || _auditFilter.actor || _auditFilter.entityType || _auditFilter.action || _auditFilter.scope) ? '' : 'none';
  let rows = _auditFoldReview(_auditFilteredRows());   // on screen only: the CSV keeps every row
  if (!rows.length) {
    tbody.innerHTML = `<tr class="empty-row"><td colspan="6" style="text-align:center;padding:24px;color:var(--text-muted)">${flMsg('ui.audit.no_match', null, "No matching activity.")}</td></tr>`;
    return;
  }
  tbody.innerHTML = rows.map(e => {
    const badge = _AUDIT_ACTION_BADGES[e.action] || { label: e.action, color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' };
    const typeLabel = _AUDIT_TYPE_LABELS[e.entityType] || e.entityType || (_auditRequestId(e) ? flMsg('ui.audit.type.request', null, "Request") : '—');
    const name = _auditEntityNameLookup(e);
    // A request not on a record links to the request (TYPE-1213).
    const [navT, navId] = e.entityType && e.entityId ? [e.entityType, e.entityId] : (_auditRequestId(e) ? ['request', _auditRequestId(e)] : ['', '']);
    const entityLink = name && navT && navId
      ? `<a style="color:var(--primary);cursor:pointer" onclick="_navigateToAuditEntity('${escJsAttr(navT)}','${escJsAttr(navId)}')">${esc(name)}</a>`
      : esc(name || '—');
    // data-row-id: Back from the record opened here flashes this row, as in every list (38x).
    return `<tr${e.id != null ? ` data-row-id="${esc(String(e.id))}"` : ''}>
      <td style="white-space:nowrap;font-size:12px;color:var(--text-muted)" title="${esc(e.ts)}">${shortDateTime(e.ts)}</td>
      <td style="font-size:12.5px"${e.actorName ? ` title="${esc(e.actor || '')}"` : ''}>${esc((e.actor === 'user' && !e.actorName ? flMsg('ui.audit.you', null, "You") : (e.actorName || e.actor || '—')))}</td>
      <td><span class="audit-badge" style="background:${badge.bg};color:${badge.color}">${badge.label}</span></td>
      <td style="font-size:12.5px">${esc(typeLabel)}</td>
      <td>${entityLink}</td>
      <td style="font-size:12.5px;color:var(--text)">${_auditNoteCellHtml(e) || (esc(flArrowText(_auditSummaryText(e))) + _auditChangedFieldsHtml(e))}</td>
    </tr>`;
  }).join('');
}

// "Load older" control — Pro only, shown when the cloud has entries older than
// what's loaded. Pulls the next page into db.auditLog (memory) and re-renders.
function _renderAuditLoadMore() {
  const el = document.getElementById('audit-loadmore');
  if (!el) return;
  let hasMore = false;
  try { hasMore = !!(window.__pro && window.__pro.auditHasMore && window.__pro.auditHasMore()); } catch (_) {}
  el.innerHTML = hasMore
    ? `<button id="audit-more-btn" class="btn btn-secondary btn-sm" onclick="_auditLoadMore(this)">${flMsg('ui.audit.load_older', null, "Load older entries")}</button>`
    : '';
}

function _auditLoadMore(btn) {
  if (!window.__pro || !window.__pro.loadMoreAudit) return;
  if (btn) { btn.disabled = true; btn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.text.assigned.592f627873", { defaultValue: "Loading…" }) : ('Loading…')); }
  // loadMoreAudit merges older rows SILENTLY (no generic reRender — that would
  // re-pull the recent page and evict them), so re-render the table here.
  Promise.resolve(window.__pro.loadMoreAudit()).catch(() => {}).then(() => {
    _renderAuditRows();   // rebuilds tbody (now incl. older rows) + the load-more control
  });
}

// Download the currently filtered + sorted activity as a CSV.
function exportAuditCsv() {
  // An auditor takes the trail out without the Bulk export ability, as with the audit pack (3C-5b): it is what they are
  // there for (Jun, dogfooding 3 Dec). The export still goes in the trail. Everyone else: what members can take out (0114).
  const auditor = typeof flIsAuditorCaps === 'function' && flIsAuditorCaps(window.flMyCaps);
  if (!auditor && typeof flExportAllowed === 'function' && !flExportAllowed('bulk', flMsg('ui.audit.export_what', null, "a CSV of the activity log"))) return;
  if (auditor && typeof _audit === 'function') { try { _audit('export', 'workspace', null, flMsg('ui.audit.exported_auditor', null, "Exported a CSV of the activity log (auditor)")); } catch (_) {} }
  const rows = _auditFilteredRows();
  if (!rows.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.views.audit.message.toast.a399c95899", { defaultValue: "No activity to export." }) : ('No activity to export.'))); return; }
  const cell = (typeof csvCell === 'function') ? csvCell : (v => v == null ? '' : String(v));
  const header = [flMsg('ui.audit.col.when', null, "When"), flMsg('ui.audit.col.actor', null, "Actor"), flMsg('ui.audit.col.action', null, "Action"), flMsg('ui.audit.col.type', null, "Type"), flMsg('ui.audit.col.entity', null, "Entity"), flMsg('ui.audit.col.entity_id', null, "EntityId"), flMsg('ui.audit.col.summary', null, "Summary"), flMsg('ui.audit.col.changed_fields', null, "Changed fields")];
  const lines = [header.join(',')];
  rows.forEach(e => {
    lines.push([
      cell(e.ts),
      cell(e.actor),
      cell(_AUDIT_ACTION_BADGES[e.action]?.label || e.action),
      cell(_AUDIT_TYPE_LABELS[e.entityType] || e.entityType),
      cell(_auditEntityNameLookup(e)),
      cell(e.entityId),
      cell(flArrowText(e.summary)),
      cell(_auditChangedFields(e).join('; ')),
    ].join(','));
  });
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `formlab-activity-${flTodayIso()}.csv`;
  a.click();
  setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (_) {} }, 1000);
  if (typeof toast === 'function') toast(flMsg('ui.audit.exported', { n: rows.length }, `Exported ${rows.length} ${rows.length === 1 ? 'entry' : 'entries'} to CSV.`));
}

// Reset all filters and re-render the rows (control values cleared in place).
function _auditScopeChipHtml() {
  const sc = _auditFilter.scope;
  if (!sc) return '';
  return `<span class="fl-zoom-chip" id="audit-scope-chip"><span>${flMsg('ui.audit.showing', null, "Showing")} <strong>${esc(sc.label || flMsg('ui.audit.this_record', null, "this record"))}</strong>${sc.sub ? ' ' + esc(sc.sub) : ''}</span><button class="btn btn-secondary btn-sm" onclick="_auditClearScope()" aria-label="${flMsg('ui.audit.show_all_activity', null, "Show all activity")}">✕</button></span>`;
}
function _auditClearScope() {
  _auditFilter.scope = null;
  renderAuditView();
}
// Open the Audit Log on one record (plus related ones), other filters cleared.
function _auditOpenScoped(label, keys, sub) {
  _auditFilter = { entityType: '', action: '', query: '', actor: '', scope: { label, keys, sub: sub || '' } };
  navigate('audit');
}
function _auditClearFilters() {
  _auditFilter = { entityType: '', action: '', query: '', actor: '', scope: null };
  ['audit-q', 'audit-actor', 'audit-type', 'audit-action'].forEach(id => {
    const el = document.getElementById(id); if (el) el.value = '';
  });
  _renderAuditRows();
  _auditNavSync();
}

// Owner-only: set how long the shared audit trail is retained. Delegates to the
// Pro layer (RPC + immediate purge + re-pull, which re-renders the view).
function _setAuditRetention(v) {
  try { window.__pro?.setAuditRetention?.(v === '' ? null : parseInt(v, 10)); } catch (_) {}
}

// Compact inline history panel — call from entity detail views to show
// the last N audit entries scoped to that entity.
// opts.related: [{ entityType, ids }] — records whose activity belongs on this
// page too (an ingredient's lots: hold, dispose, restore…). opts.hostId: the
// element this renders into, which makes "Show all" expand in place instead of
// leaving the first 10 as a dead end (build 33z).
const _entityHistOpts = {};
function _entityHistNoteText(n) {
  const t = String((n && n.body) || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  return t.length > 160 ? t.slice(0, 157) + '…' : (t || flMsg('ui.audit.attachment_fallback', null, "attachment"));
}
function _entityHistEntries(entityType, entityId, related) {
  const rel = (related || []).map(r => ({ t: r.entityType, ids: new Set(r.ids || []) }));
  // Notebook notes logged on this record belong in its History (complaint sim, 21 Nov: the complaint and its
  // closure were on the batch's Overview but not in History, and their trail rows read "Created <id>").
  const notes = new Map((db.notebookEntries || []).filter(n => n && n.entityType === entityType && n.entityId === entityId).map(n => [n.id, n]));
  return (db.auditLog || []).filter(e => (e.entityType === entityType && e.entityId === entityId)
    || (e.entityType === 'note' && notes.has(e.entityId))
    || rel.some(r => r.t === e.entityType && r.ids.has(e.entityId)))
    .map(e => (e.entityType === 'note' && notes.has(e.entityId) && e.action === 'create')
      ? Object.assign({}, e, { summary: flMsg('ui.audit.note_summary', { text: _entityHistNoteText(notes.get(e.entityId)) }, 'Note: ' + _entityHistNoteText(notes.get(e.entityId))) }) : e);
}
// The Audit Log, filtered to what this History panel shows.
function _entityHistViewAll(key) {
  const o = _entityHistOpts[key];
  if (!o) { navigate('audit'); return; }
  const keys = [o.entityType + ':' + o.entityId];
  let n = 0, kinds = new Set();
  (o.related || []).forEach(r => (r.ids || []).forEach(id => { keys.push(r.entityType + ':' + id); n++; kinds.add(r.entityType); }));
  const kindLabel = kinds.size === 1 ? (_AUDIT_TYPE_LABELS[[...kinds][0]] || [...kinds][0]).toLowerCase() : flMsg('ui.audit.related_record', null, "related record");
  const label = o.label || _auditEntityNameLookup({ entityType: o.entityType, entityId: o.entityId }) || (_AUDIT_TYPE_LABELS[o.entityType] || flMsg('ui.audit.this_record', null, "this record"));
  _auditOpenScoped(label, keys, n ? (n === 1 ? flMsg('ui.audit.and_its_one', { n, kind: kindLabel }, `and its ${n} ${kindLabel}`) : flMsg('ui.audit.and_its_many', { n, kind: kindLabel }, `and its ${n} ${kindLabel}s`)) : '');
}
function _entityHistShowAll(hostId) {
  const o = _entityHistOpts[hostId], host = document.getElementById(hostId);
  if (!o || !host) return;
  host.innerHTML = renderEntityHistoryHtml(o.entityType, o.entityId, { ...o, limit: Infinity });
}
// Sortable and resizable like the other lists (Jun, 22 Oct): one sort and one set of column widths for every History
// table ('recordHistory'), newest first until someone sorts. A sort redraws each History table on the page in place,
// keeping its own "Show all".
const FL_HIST_VIEW = 'recordHistory';
const _FL_HIST_COLS = [['when', flMsg('ui.audit.col.when', null, "When")], ['action', flMsg('ui.audit.col.action', null, "Action")], ['actor', flMsg('ui.audit.col.actor', null, "Actor")], ['summary', flMsg('ui.audit.col.summary', null, "Summary")]];
function _entityHistSortVal(e, col) {
  switch (col) {
    case 'when': { const t = Date.parse(e.ts); return isNaN(t) ? 0 : t; }
    case 'action': return (_AUDIT_ACTION_BADGES[e.action] || {}).label || e.action || '';
    case 'actor': return e.actor === 'user' && !e.actorName ? flMsg('ui.audit.you', null, "You") : (e.actorName || e.actor || '');
    case 'summary': return e.summary || '';
    default: return '';
  }
}
function _entityHistRedrawAll() {
  Object.values(_entityHistOpts).forEach(o => {
    const host = o.hostId && document.getElementById(o.hostId);
    if (host) host.innerHTML = renderEntityHistoryHtml(o.entityType, o.entityId, o);
  });
}
// Saved widths and the drag handles, once the tables are on the page (both are safe to repeat).
function _entityHistWire() {
  document.querySelectorAll('table.fl-hist-table').forEach(t => {
    try { if (typeof _renderColWidths === 'function') _renderColWidths(t, FL_HIST_VIEW); } catch (_) {}
    try { if (typeof enableColResize === 'function') enableColResize(t, FL_HIST_VIEW); } catch (_) {}
  });
}
// A row's Summary. On the record's own page "Updated Brookfield Viscometer" on every row says nothing the page doesn't:
// the change itself ("Calibration logged: 2026-11-30 Fail", "Status In service → Out of service") is the line, in the
// text colour (30 Nov layout check). Rows about related records, and creates, keep the name.
function _entityHistSummaryHtml(e, entityType, entityId, kind) {
  const sum = flArrowText(_auditSummaryText(e)), det = _auditChangedFieldsHtml(e);
  const own = e.entityType === entityType && String(e.entityId) === String(entityId);
  // A stated reason is the change in words ("Shipment: 1 kg to Client B · …"): it leads, the fields go under it
  // (dogfooding 30 Nov: Ava's History read "Stock ledger" for a shipment whose trail row carried the whole sentence).
  const rsn = own ? (/\s·\sReason:\s([\s\S]+)$/.exec(sum) || [])[1] : '';
  if (rsn) return kind + esc(rsn) + det;
  if (own && det && /^Updated\s/.test(sum)) return kind + det.replace('font-size:11.5px;color:var(--text-muted);margin-top:2px', 'color:var(--text)');
  return kind + esc(sum) + det;
}
function renderEntityHistoryHtml(entityType, entityId, opts = {}) {
  const limit = opts.limit || 10;
  const regKey = opts.hostId || (entityType + ':' + entityId);
  // The table's id: saved widths are applied through a style keyed on it (columns.js _renderColWidths), so without
  // one a drag saved the width and nothing changed on screen (dogfooding, 27 Nov: every History tab and card).
  const tableId = 'hist-tbl-' + String(regKey).replace(/[^A-Za-z0-9_-]/g, '-');
  _entityHistOpts[regKey] = { entityType, entityId, related: opts.related, hostId: opts.hostId, label: opts.label, limit };
  if (typeof _SORT_RENDER_MAP !== 'undefined' && !_SORT_RENDER_MAP[FL_HIST_VIEW]) _SORT_RENDER_MAP[FL_HIST_VIEW] = _entityHistRedrawAll;
  const found = _entityHistEntries(entityType, entityId, opts.related);
  const all = _auditFoldReview(typeof sortData === 'function' ? sortData(found, FL_HIST_VIEW, _entityHistSortVal) : found);
  const entries = all.slice(0, limit);
  // In a History tab the tab already says "History (n)": the card carries no title there, only at a page's foot
  // (opts.card). The empty state is the same card (30 Nov layout check: a small-caps "HISTORY" box).
  const head = opts.card ? `<h2>${flMsg('ui.audit.history', null, "History")}${all.length ? ` <span style="font-weight:400;color:var(--text-muted);font-size:13px">(${all.length})</span>` : ''}</h2>` : '<span></span>';
  // A cloud workspace's trail arrives with the next sync (dogfood 15 Dec: "on this device" right after a Team save).
  const _cloudHist = typeof hasFeature === 'function' && hasFeature('cloud.sync') && !(typeof flIsLocalMode === 'function' && flIsLocalMode());
  if (!entries.length) {
    return `<div class="card" style="margin-bottom:16px">
      ${opts.card ? `<div class="card-header">${head}</div>` : ''}
      <div class="card-body" style="font-size:13px;color:var(--text-muted)">${_cloudHist ? flMsg('ui.audit.no_changes_sync', null, "No changes yet. A save shows here once it syncs.") : flMsg('ui.audit.no_changes_device', null, "No changes recorded on this device yet.")}</div>
    </div>`;
  }
  const rows = entries.map(e => {
    const badge = _AUDIT_ACTION_BADGES[e.action] || { label: e.action, color: 'var(--dk-text-3, #475569)', bg: 'var(--dk-raised, #f1f5f9)' };
    const kind = e.entityType !== entityType ? `<span class="audit-kind">${esc(_AUDIT_TYPE_LABELS[e.entityType] || e.entityType)}</span> ` : '';
    return `<tr>
      <td data-col="when" style="white-space:nowrap;font-size:12px;color:var(--text-muted)" title="${esc(e.ts)}">${shortDateTime(e.ts)}</td>
      <td data-col="action"><span class="audit-badge" style="background:${badge.bg};color:${badge.color}">${badge.label}</span></td>
      <td data-col="actor" style="font-size:12.5px"${e.actorName ? ` title="${esc(e.actor || '')}"` : ''}>${esc((e.actor === 'user' && !e.actorName ? flMsg('ui.audit.you', null, "You") : (e.actorName || e.actor || '—')))}</td>
      <td data-col="summary" style="font-size:12.5px">${_entityHistSummaryHtml(e, entityType, entityId, kind)}</td>
    </tr>`;
  }).join('');
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(_entityHistWire);   // widths + drag handles once drawn
  const more = all.length - entries.length;
  const moreRow = (more > 0 && opts.hostId)
    ? `<div style="padding:8px 12px;border-top:1px solid var(--border)"><button type="button" class="btn btn-secondary btn-sm" onclick="_entityHistShowAll('${escJsAttr(opts.hostId)}')">${flMsg('ui.audit.show_all', { n: all.length }, `Show all ${all.length}`)}</button></div>`
    : '';
  return `<div class="card" style="margin-bottom:16px">
    <div class="card-header">
      ${head}
      <a class="fl-print-hide" style="color:var(--primary);cursor:pointer;font-size:12px" data-return-flash data-row-id="${esc('hist-' + regKey)}" onclick="_entityHistViewAll('${escJsAttr(regKey)}')" title="${flMsg('ui.audit.open_filtered_tip', null, "Open the Audit Log filtered to this record")}">${flMsg('ui.audit.view_in_audit_log', null, "View in Audit Log")} <span class="fl-ar fl-ar-e"></span></a>
    </div>
    <div class="table-wrap">
      <table class="fl-band fl-hist-table" id="${esc(tableId)}">
        <thead><tr>${_FL_HIST_COLS.map(([k, l]) => typeof thSort === 'function' ? thSort(FL_HIST_VIEW, k, l) : `<th data-col="${k}">${l}</th>`).join('')}</tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    ${moreRow}
  </div>`;
}

// ---- History on every record (Jun, 22 Oct: "fold history into its own tab") --------------------------------------
// A record page with tabs has a History tab, last (formula, batch, project, equipment, test method); one without has
// the History card at its foot (sample, test report, test panel, step preset, supplier, client). One renderer, the 25
// newest first, "Show all" in place. On Team (3C) each change carries its old and new values.
function flHistoryCount(entityType, entityId, related) {
  return _auditFoldReview(_entityHistEntries(entityType, entityId, related)).length;   // as the panel shows them
}
function flHistoryPanelHtml(entityType, entityId, opts = {}) {
  const host = opts.hostId || ('rec-history-' + entityType);
  return `<div id="${host}" class="fl-history" data-hist-type="${esc(entityType)}" data-hist-id="${esc(String(entityId))}"${opts.card ? ' data-hist-card="1"' : ''}${opts.card ? ' style="margin-top:16px"' : ''}>${renderEntityHistoryHtml(entityType, entityId, { limit: 25, ...opts, hostId: host })}</div>`;
}
// A new trail entry (a comment, a request, an approval, someone else's edit) used to redraw the whole record page,
// a flash after every one of them (Jun, 3 Nov). The History panel and the History (n) tab label update in place
// instead. false: this page has no History panel (the caller redraws as before).
function flHistoryRefreshInPlace() {
  const hosts = [...document.querySelectorAll('.fl-history[data-hist-type]')];
  if (!hosts.length) return false;
  hosts.forEach(h => {
    const type = h.dataset.histType, id = h.dataset.histId;
    h.innerHTML = renderEntityHistoryHtml(type, id, { limit: 25, card: h.dataset.histCard === '1', hostId: h.id });
    document.querySelectorAll('.tabs .tab').forEach(t => { if (/^History( \(\d+\))?$/.test(t.textContent.trim())) t.textContent = flHistoryTabLabel(type, id); });
  });
  // The "Created by … · Last updated by …" line on the same page reads the same rows.
  document.querySelectorAll('[data-audit-foot]').forEach(el => {
    const [type, id] = String(el.getAttribute('data-audit-foot')).split('|');
    const js = el.getAttribute('data-audit-foot-js');
    const html = renderEntityAuditFooterHtml(type, id, js ? { historyJs: js } : {});
    if (html) el.outerHTML = html;
  });
  // And the formula's release line, when someone else issued, replaced or revoked a package meanwhile.
  try { if (typeof flPackageReleaseRefresh === 'function') flPackageReleaseRefresh(); } catch (_) {}
  return true;
}
// The label of a History tab: "History (4)", like every counted tab (flTabCount), counting what this device holds.
function flHistoryTabLabel(entityType, entityId, related) {
  // No count at nothing (dogfooding, 23 Nov): the device holds the recent trail only, so "(0)" on a record from last
  // month said it had no history. The full one is a click away (View in Audit Log).
  const n = flHistoryCount(entityType, entityId, related);
  return flMsg('ui.audit.history', null, "History") + (n ? flTabCount(n) : '');
}

// Compact "Created by X · Last updated by Y (N edits)" caption — used
// at the bottom of any entity detail page's meta card. Generic over
// entityType so every detail view shares one helper rather than each
// reimplementing the audit-log query. Returns '' when the entity has
// no audit entries (legacy / imported data) so callers can drop it in
// unconditionally.
//
// Usage:
//   ${renderEntityAuditFooterHtml('testResult', t.id)}
//   ${renderEntityAuditFooterHtml('sample',     s.id)}
//   ${renderEntityAuditFooterHtml('formulation',f.id)}
//   ${renderEntityAuditFooterHtml('batch',      b.id)}
// Dogfooding, 22 Nov (formula review cycle): Maria only returned and approved DOE-009, yet its page read "Last updated
// by Maria Chen (2 edits)", and went on saying so after Kai's edits. Two causes. A review step's own status row is an
// 'update' in the trail, so it counted as an edit: those rows are folded away first, as the History panel does
// (_auditFoldReview). And the caption was drawn once: new trail rows refreshed the History panel in place but not
// this line (flHistoryRefreshInPlace now redraws it too).
function renderEntityAuditFooterHtml(entityType, entityId, opts = {}) {
  const _ms = e => { const t = Date.parse(e && e.ts); return isNaN(t) ? 0 : t; };
  const log = _auditFoldReview((db.auditLog || []).filter(e => e.entityType === entityType && e.entityId === entityId))
    .slice().sort((x, y) => _ms(y) - _ms(x));   // newest first, whatever order the device holds them in
  if (!log.length) return '';
  // Only a real create row says who made it (dogfooding, 23 Nov: a formula from October, whose one trail row on this
  // device was today's "Package issued", read "Created by Dan Liu on Nov 23"). The device holds the recent trail only.
  const createEntry = log.find(e => e.action === 'create') || null;
  const updates     = log.filter(e => e.action === 'update');
  const latestEdit  = updates[0];

  const parts = [];
  // Free with no account logs the placeholder actor 'user': "Created by user" read like a bug (dogfood 11 Dec). No name then.
  const _who = e => { const n = e.actorName || e.actor || ''; return (!n || (n === 'user' && !e.actorName)) ? '' : n; };
  if (createEntry) {
    const w = _who(createEntry);
    parts.push(w
      ? `<span title="${flMsg('ui.audit.foot.created_tip', null, "Initial creation")}">${flMsg('ui.audit.foot.created_by', { who: `<strong>${esc(w)}</strong>`, date: shortDateTime(createEntry.ts) }, `Created by <strong>${esc(w)}</strong> on ${shortDateTime(createEntry.ts)}`)}</span>`
      : `<span title="${flMsg('ui.audit.foot.created_tip', null, "Initial creation")}">${flMsg('ui.audit.foot.created', { date: shortDateTime(createEntry.ts) }, `Created on ${shortDateTime(createEntry.ts)}`)}</span>`);
  }
  if (latestEdit && latestEdit.id !== createEntry?.id) {
    const editCount = updates.length, w = _who(latestEdit);
    parts.push(`<span title="${flMsg('ui.audit.foot.edit_tip', null, "Most recent edit")}">${w
      ? flMsg('ui.audit.foot.updated_by', { who: `<strong>${esc(w)}</strong>`, date: shortDateTime(latestEdit.ts) }, `Last updated by <strong>${esc(w)}</strong> on ${shortDateTime(latestEdit.ts)}`)
      : flMsg('ui.audit.foot.updated', { date: shortDateTime(latestEdit.ts) }, `Last updated on ${shortDateTime(latestEdit.ts)}`)}${editCount > 1 ? ` <span style="color:var(--dk-faint, #94a3b8)">${flMsg('ui.audit.foot.edits', { n: editCount }, `(${editCount} edits)`)}</span>` : ''}</span>`);
  }
  return `<div data-audit-foot="${esc(entityType)}|${esc(String(entityId))}"${opts.historyJs ? ` data-audit-foot-js="${esc(opts.historyJs)}"` : ''} style="margin-top:12px;padding-top:10px;border-top:1px solid var(--dk-line-soft, #f1f5f9);display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;font-size:11.5px;color:var(--dk-muted, #64748b)">
    ${parts.join('<span style="color:var(--dk-dim, #cbd5e1)">·</span>')}
    ${opts.historyJs
      ? `<a onclick="${esc(opts.historyJs)}" style="color:var(--primary);cursor:pointer;margin-left:auto;font-size:11.5px" title="${flMsg('ui.audit.foot.history_tip', null, "Every change to this record: who, when, and what changed")}">${flMsg('ui.audit.foot.history_link', null, "History →")}</a>`
      : `<a onclick="_auditOpenScoped(${esc(JSON.stringify(_auditEntityNameLookup({ entityType, entityId }) || (_AUDIT_TYPE_LABELS[entityType] || flMsg('ui.audit.this_record', null, "this record"))))}, ${esc(JSON.stringify([entityType + ':' + entityId]))})" style="color:var(--primary);cursor:pointer;margin-left:auto;font-size:11.5px" title="${flMsg('ui.audit.open_filtered_tip', null, "Open the Audit Log filtered to this record")}">${flMsg('ui.audit.foot.view_history', null, "View history →")}</a>`}
  </div>`;
}
