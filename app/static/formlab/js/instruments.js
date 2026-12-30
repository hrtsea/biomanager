var flMsg = typeof flMsg === 'function' ? flMsg : function flMsg(key, vars, fallback) {
  if (!key) return fallback || '';
  try {
    const rt = typeof window !== 'undefined' ? window.FL_I18N : null;
    if (rt && typeof rt.flMsg === 'function') return rt.flMsg(key, vars, fallback);
  } catch (_) { /* fall through */ }
  return fallback || '';
};
// ============================================================
// INSTRUMENTS — shared editor + display for Test Panels and
// Step Presets
// ------------------------------------------------------------
// Tier 1 of the equipment-tracking feature. Stores a structured
// `instruments` array on the parent record (Test Panel /
// procedureTemplate). Each entry has:
//   { id, name, model, role, notes }
//
// Photos: NOT a field here. Users attach photos via the parent
// record's existing Attachments section (named like "Viscometer
// setup.jpg"). Keeps the schema slim and reuses the IDB-backed
// attachments store instead of inflating localStorage with
// base64-encoded thumbnails.
//
// Tier 2 (deferred): promote to a first-class Equipment entity
// with its own list/detail page, calibration tracking,
// maintenance log, and cross-references. When that lands, the
// migration path is: each instrument's `name` becomes an
// Equipment record, and the inline string is replaced with an
// Equipment id reference. See project memory.
//
// Shared between:
//   - Test Panel modal (openTemplateModal) + detail page
//   - Step Preset modal (openProcedureTemplateModal) + detail
// ============================================================

// One row of inputs inside the editor. Reads as four fields per
// row; the remove (✕) button stays on the right.
function instrumentRowHtml(inst, i) {
  inst = inst || {};
  const linked = !!inst.equipmentId;
  const inTrash = linked && !!(_eqLinkTarget(inst.equipmentId) || {})._inTrash;
  return `<div class="instr-row" data-i="${i}" data-id="${esc(inst.id || '')}" data-equipment-id="${esc(inst.equipmentId || '')}" style="display:grid;grid-template-columns:1.4fr 1.2fr 1.1fr 1.7fr 28px;gap:6px;margin-bottom:6px;align-items:start">
    <input class="instr-name${linked ? ' fl-eq-linked' : ''}" list="equipment-suggestions" value="${esc(inst.name || '')}" onchange="_instrPickEquipment(this)" placeholder="${flMsg('ui.inst.ph_name', null, "Name (e.g. Brookfield DV-II+)")}" title="${linked ? (inTrash ? flMsg('ui.inst.linked_trash', null, "🔗 Linked to an Equipment record in Trash") : flMsg('ui.inst.linked', null, "🔗 Linked to an Equipment record")) : flMsg('ui.inst.name_hint', null, "Type a name. If it matches an Equipment record it links automatically; new names are added to the Equipment library on save.")}" style="padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:12.5px" />
    <input class="instr-model" value="${esc(inst.model || '')}" placeholder="${flMsg('ui.inst.ph_model', null, "Model / serial")}" style="padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:12.5px" />
    <input class="instr-role" list="instr-role-list" value="${esc(inst.role || '')}" placeholder="${flMsg('ui.inst.ph_role', null, "Role (mixer, viscometer…)")}" style="padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:12.5px" />
    <input class="instr-notes" value="${esc(inst.notes || '')}" placeholder="${flMsg('ui.inst.ph_notes', null, "Notes (calibration, settings)")}" style="padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:12.5px" />
    <button type="button" onclick="this.closest('.instr-row').remove()" style="background:none;border:none;cursor:pointer;color:var(--danger);font-size:15px;padding:2px 4px;line-height:1" title="${flMsg('ui.inst.remove', null, "Remove")}"><span class="fl-cross" aria-hidden="true"></span></button>
  </div>`;
}

// A stored equipment link is KEPT while its record is in Trash (build 35w):
// every save path used to accept only a live id, so saving a form that named
// trashed equipment either minted a same-name duplicate (find-or-create) or
// dropped the link, and restoring no longer reconnected it. Returns the live
// record, else the Trash snapshot (with _inTrash), else null.
function _eqLinkTarget(id) {
  if (!id || typeof db === 'undefined' || !db) return null;
  const live = (db.equipment || []).find(e => e && e.id === id);
  if (live) return live;
  const t = (typeof flTrashEntryFor === 'function') ? flTrashEntryFor('equipment', id) : null;
  return t ? Object.assign({}, t.item, { _inTrash: true, _trashId: t.trashId }) : null;
}

// Link an instrument row to an Equipment record when its name matches one
// (case-insensitive). Stores equipmentId on the row + prefills the blank
// Model cell from the record. A non-match clears the link (free-text; the
// reader will find-or-create on save).
function _instrPickEquipment(inp) {
  const row = inp.closest('.instr-row');
  if (!row) return;
  const name = (inp.value || '').trim().toLowerCase();
  // Keep a link to equipment in Trash while the name still matches it.
  const prev = _eqLinkTarget(row.dataset.equipmentId || '');
  const match = (prev && prev._inTrash && name && (prev.name || '').trim().toLowerCase() === name) ? prev
    : (name ? (db.equipment || []).find(e => (e.name || '').trim().toLowerCase() === name) : null);
  row.dataset.equipmentId = match ? match.id : '';
  inp.classList.toggle('fl-eq-linked', !!match);
  inp.title = match ? flMsg('ui.inst.linked_equipment', { name: match.uid || match.name }, "🔗 Linked to Equipment {{name}}")
    : flMsg('ui.inst.name_hint', null, "Type a name. If it matches an Equipment record it links automatically; new names are added to the Equipment library on save.");
  const modelEl = row.querySelector('.instr-model');
  if (match && modelEl && !modelEl.value.trim() && match.model) modelEl.value = match.model;
}

// Drop the editor section into any modal. Caller passes the
// existing instruments array (may be empty) and a containerId
// that lets the Add button find the rows wrapper.
function instrumentsEditorHtml(currentInstruments, containerId) {
  containerId = containerId || 'instruments-rows';
  const rows = (currentInstruments || []).map((x, i) => instrumentRowHtml(x, i)).join('');
  const datalist = ((typeof equipmentDatalistHtml === 'function') ? equipmentDatalistHtml('equipment-suggestions') : '')
    + ((typeof flUsedValuesListHtml === 'function') ? flUsedValuesListHtml('instr-role-list', 'templates.instruments[].role procedureTemplates.instruments[].role') : '');
  return `${datalist}<hr class="section-divider" />
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;gap:8px;flex-wrap:wrap">
      <span class="section-title">${flMsg('ui.inst.title', null, "Instruments / Equipment")}</span>
      <span style="display:flex;gap:6px">
        <button type="button" class="eq-pick-trigger btn btn-secondary btn-sm" onclick="eqOpenInstrumentPicker(this,'${containerId}')" title="${flMsg('ui.inst.pick_title', null, "Pick from your Equipment library (search, categories, recents), fills in name + model and links the record")}"><span class="fl-gear" aria-hidden="true"></span> ${flMsg('ui.inst.pick_from_library', null, "Pick from library")}</button>
        <button type="button" class="btn btn-secondary btn-sm" onclick="addInstrumentRowTo('${containerId}')" title="${flMsg('ui.inst.blank_row_title', null, "Add a blank row to type in manually")}">+ ${flMsg('ui.inst.blank_row', null, "Blank row")}</button>
      </span>
    </div>
    <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:8px;line-height:1.5">
      ${flMsg('ui.inst.helper', null, "Log equipment and settings using <strong>library records</strong> or <strong>manual rows</strong>. Attach setup photos after saving.")}
    </div>
    <div id="${containerId}">${rows}</div>`;
}

// Open the rich equipment picker (callback mode) for an instruments editor. A
// pick adds a prefilled instrument row (name + model + equipmentId); role/notes
// stay for the user to fill. Already-referenced equipment shows as selected and
// is skipped on re-pick so a typed row isn't clobbered.
function eqOpenInstrumentPicker(trigger, containerId) {
  if (typeof eqOpenPicker !== 'function') { addInstrumentRowTo(containerId); return; }
  eqOpenPicker(trigger, {
    isSelected: (e) => {
      const wrap = document.getElementById(containerId);
      return !!(wrap && wrap.querySelector(`.instr-row[data-equipment-id="${e.id}"]`));
    },
    onPick: (e) => _instrAddRowFromEquipment(containerId, e),
  });
}

function _instrAddRowFromEquipment(containerId, e) {
  const wrap = document.getElementById(containerId);
  if (!wrap || !e) return;
  if (wrap.querySelector(`.instr-row[data-equipment-id="${e.id}"]`)) return;   // already added
  const inst = {
    id: (typeof uid === 'function' ? uid() : `instr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
    name: e.name || '', model: e.model || '', role: '', notes: '', equipmentId: e.id,
  };
  wrap.insertAdjacentHTML('beforeend', instrumentRowHtml(inst, wrap.children.length));
}

// Open the rich equipment picker (single-select mode) to fill a single
// equipmentPickerInputHtml field (e.g. the Test Method "Equipment / Instruments"
// field). Picking sets the input value + links the record, then closes the
// popover; the user can append settings text after (spindle, RPM, …).
function eqOpenSingleEquipmentPicker(trigger, inputId) {
  if (typeof eqOpenPicker !== 'function') return;
  eqOpenPicker(trigger, {
    single: true,
    isSelected: (e) => {
      const inp = document.getElementById(inputId);
      return !!inp && (inp.dataset.equipmentId || '') === e.id;
    },
    onPick: (e) => {
      const inp = document.getElementById(inputId);
      if (!inp) return;
      inp.value = e.name || '';
      inp.dataset.equipmentId = e.id || '';
      if (typeof _eqPickerLink === 'function') _eqPickerLink(inp);
    },
  });
}

// Append a blank row. Wired by the "+ Add Instrument" button.
function addInstrumentRowTo(containerId) {
  const wrap = document.getElementById(containerId);
  if (!wrap) return;
  const next = wrap.children.length;
  wrap.insertAdjacentHTML('beforeend', instrumentRowHtml({}, next));
  // Focus the new row's name input for fast multi-add.
  wrap.lastElementChild.querySelector('.instr-name')?.focus();
}

// Read the editor's current state. Skips fully-empty rows so
// half-typed entries don't get persisted as ghost records.
function readInstrumentsFromContainer(containerId) {
  const wrap = document.getElementById(containerId);
  if (!wrap) return [];
  const out = [];
  wrap.querySelectorAll('.instr-row').forEach(row => {
    const name  = row.querySelector('.instr-name')?.value.trim()  || '';
    const model = row.querySelector('.instr-model')?.value.trim() || '';
    const role  = row.querySelector('.instr-role')?.value.trim()  || '';
    const notes = row.querySelector('.instr-notes')?.value.trim() || '';
    if (!name && !model && !role && !notes) return;   // skip empty rows
    const entry = {
      id: row.dataset.id || (typeof uid === 'function' ? uid() : `instr-${Date.now()}-${Math.random().toString(36).slice(2,7)}`),
      name, model, role, notes,
    };
    // Resolve the Equipment link so the registry stays complete: the row's
    // stored equipmentId wins, else find-or-create by name+model. Keeps the
    // name/model snapshot inline either way (role/notes are usage-specific).
    const eid = _instrResolveEquipmentId(row.dataset.equipmentId || '', name, model);
    if (eid) entry.equipmentId = eid;
    out.push(entry);
  });
  return out;
}

// Find-or-create the Equipment record this instrument row points at. Order:
//   1. a stored equipmentId that still exists, live or in Trash (35w)
//   2. an existing record matching name (case-insensitive; model preferred)
//   3. mint a new Equipment record from name + model
// Returns '' when there's no name or the db helpers aren't loaded.
function _instrResolveEquipmentId(storedId, name, model) {
  if (typeof db === 'undefined' || !Array.isArray(db.equipment)) return storedId || '';
  if (storedId && _eqLinkTarget(storedId)) return storedId;
  const nm = (name || '').trim().toLowerCase();
  if (!nm) return '';
  const md = (model || '').trim().toLowerCase();
  const exact = db.equipment.find(e => (e.name || '').trim().toLowerCase() === nm && (e.model || '').trim().toLowerCase() === md);
  const byName = exact || db.equipment.find(e => (e.name || '').trim().toLowerCase() === nm);
  if (byName) return byName.id;
  if (typeof createEquipment !== 'function') return '';
  const created = createEquipment({ name: name.trim(), model: (model || '').trim() });
  return created ? created.id : '';
}

// ============================================================
// SINGLE-FIELD EQUIPMENT PICKER
// ------------------------------------------------------------
// For places that take ONE equipment string (a procedure step's
// `equipment`, a batch's `equipmentUsed`, a Test Method's `equipment`)
// rather than a list of instruments. Uses the same auto-link-by-name
// pattern as the row-based instruments editor, but as a single input
// the caller drops into a form-group.
//
// Caller pattern:
//   ${equipmentDatalistHtml('equipment-suggestions')}
//   ${equipmentPickerInputHtml('st-eq', s?.equipment, s?.equipmentId)}
//   ...then on save: const { name, equipmentId } = equipmentPickerRead('st-eq');
//
// Display sites should swap to equipmentRefHtml(name, equipmentId) so a
// linked equipment becomes a clickable link to its detail page; legacy
// free-text entries (equipmentId empty) keep working as plain text.
// ============================================================

function equipmentPickerInputHtml(inputId, currentName, currentEquipmentId, placeholder, opts) {
  // opts.noDatalist — omit the native <datalist> typeahead. Used where a richer
  // selector (eqOpenSingleEquipmentPicker) is the selection path and the field
  // is just for the picked name + free-text settings, so the native dropdown
  // (which also mispositions inside the app's modal) would be redundant.
  const useList = !(opts && opts.noDatalist);
  // Resolve the link state at render time: if the caller didn't pass an
  // explicit equipmentId BUT the name matches an existing record, treat
  // it as linked. This lets legacy free-text entries (saved before the
  // entity wiring) show the link-highlight + tooltip immediately, without
  // waiting for the user to re-type the value.
  let eid = currentEquipmentId || '';
  if (!eid && currentName && typeof db !== 'undefined' && Array.isArray(db.equipment)) {
    const nm = String(currentName).trim().toLowerCase();
    if (nm) {
      const match = db.equipment.find(e => (e.name || '').trim().toLowerCase() === nm);
      if (match) eid = match.id;
    }
  }
  const linked = !!eid;
  const inTrash = linked && !!(_eqLinkTarget(eid) || {})._inTrash;
  const ph = placeholder || flMsg('ui.inst.ph_example', null, "Mixer, Oven, Homogenizer…");
  const listAttr = useList ? ' list="equipment-suggestions"' : '';
  const hint = useList
    ? flMsg('ui.inst.hint_typing', null, "Start typing — an exact name match auto-links to your Equipment library; unmatched text stays as free text.")
    : flMsg('ui.inst.hint_pick', null, "Use “Pick from library” to link a record; add settings (spindle, RPM…) after the name and the link is kept. Free text stays unlinked — no new record is created.");
  return `<input id="${inputId}"${listAttr} value="${esc(currentName || '')}" data-equipment-id="${esc(eid)}" onchange="_eqPickerLink(this)" oninput="_eqPickerLink(this)" placeholder="${esc(ph)}" title="${linked ? (inTrash ? flMsg('ui.inst.linked_trash_restore', null, "🔗 Linked to an Equipment record in Trash (restore it from Trash to open it)") : flMsg('ui.inst.linked', null, "🔗 Linked to an Equipment record")) : hint}"${linked ? ' class="fl-eq-linked"' : ''} />`;
}

// Resolve the current picker value to { name, equipmentId } at save time.
// Uses the shared find-or-create logic so a fresh free-text name lands
// in the Equipment library on first save (matching the instruments editor).
function equipmentPickerRead(inputId, opts) {
  const inp = document.getElementById(inputId);
  if (!inp) return { name: '', equipmentId: '' };
  const name = (inp.value || '').trim();
  if (!name) return { name: '', equipmentId: '' };
  const storedId = inp.dataset.equipmentId || '';
  // opts.noCreate — link ONLY via a valid stored id (Pick from library / sticky
  // match) or an exact existing-name match; never mint a record from free text.
  // Used by fields that double as equipment + free-text settings (Test Methods),
  // where a typed "name, spindle, RPM" string should NOT become a new record.
  if (opts && opts.noCreate) {
    let eid = '';
    if (storedId && _eqLinkTarget(storedId)) eid = storedId;
    else { const m = (db.equipment || []).find(e => (e.name || '').trim().toLowerCase() === name.toLowerCase()); if (m) eid = m.id; }
    return { name, equipmentId: eid };
  }
  const eid = _instrResolveEquipmentId(storedId, name, '');
  return { name, equipmentId: eid };
}

// Live link-state update for the single-field picker. Mirrors the row-based
// _instrPickEquipment but targets the input itself (no enclosing row).
function _eqPickerLink(inp) {
  const lower = (inp.value || '').trim().toLowerCase();
  const eq = db.equipment || [];
  let match = null;
  // STICKY: keep an existing link if the text still STARTS WITH the linked
  // record's name — so appending settings ("Brookfield DV2T, spindle S62, 20
  // RPM") doesn't drop the link (and won't mint a junk record on save).
  // An exact name always wins, and so does another record whose name is a LONGER start of the text: typing
  // "Brookfield Viscometer (bench 2)" over a link to "Brookfield Viscometer" used to keep the old link, so a retest
  // on bench 2 was saved against the out-of-service unit and read In doubt (dogfooding, 1 Dec).
  const nm = e => (e && e.name || '').trim().toLowerCase();
  const exact = lower ? eq.find(e => nm(e) === lower) : null;
  const prevId = inp.dataset.equipmentId || '';
  if (exact) match = exact;
  else if (prevId) {
    const prev = _eqLinkTarget(prevId);   // live, or in Trash (the link survives an edit)
    if (prev && prev.name && lower.startsWith(nm(prev))) {
      const longer = eq.filter(e => e && e.id !== prev.id && nm(e).length > nm(prev).length && lower.startsWith(nm(e)))
        .sort((a, b) => nm(b).length - nm(a).length)[0];
      match = longer || prev;
    }
  }
  inp.dataset.equipmentId = match ? match.id : '';
  // Linked state = a small link icon inside the field's right end (build 32z).
  // It used to be a 3px blue left border, which on the 10px-rounded field read
  // as a stray blue sliver rather than "linked".
  inp.classList.toggle('fl-eq-linked', !!match);
  inp.title = match ? (flMsg('ui.inst.linked_equipment', { name: match.uid || match.name }, "🔗 Linked to Equipment {{name}}") + (match._inTrash ? ' ' + flMsg('ui.inst.in_trash', null, "(in Trash)") : ''))
    : flMsg('ui.inst.hint_free', null, "Use “Pick from library” to link a record; free text stays unlinked (no new record is created).");
  // Single chokepoint for link-state changes — typing AND "Pick from library"
  // both land here — so anything showing the resolved record (e.g. the test
  // report's linked-equipment chip) can just listen instead of polling.
  try { inp.dispatchEvent(new CustomEvent('fl-eq-link', { bubbles: true, detail: { equipmentId: inp.dataset.equipmentId || '' } })); } catch (_) {}
}

// The instrument's status as a small pill, only when there is a problem (Jun, 30 Nov: "if test method and panel detail
// view has instrument, should we show instrument's current status pill if available?" → shown when something is wrong,
// so a green "OK" on every instrument doesn't become noise). Out of service / Retired from the record's status; else the
// calibration chip when it failed, is overdue, never done, or due within 30 days (Pro calibration). '' otherwise.
function flEquipProblemPillHtml(e) {
  if (!e) return '';
  const st = String(e.status || 'In service');
  if (st === 'Out of service' || st === 'Retired') {
    const tone = st === 'Retired' ? 'background:var(--dk-raised, #f1f5f9);color:var(--dk-muted, #64748b)' : 'background:var(--dk-red-bg, #fee2e2);color:var(--dk-red-fg, #b91c1c)';
    return `<span class="badge fl-eq-problem" style="${tone};font-size:11px;white-space:nowrap" title="${esc(e.name || e.uid || 'This instrument')} is ${esc(st)}">${esc(st)}</span>`;
  }
  if (typeof eqCalOn === 'function' && !eqCalOn()) return '';
  const cs = typeof eqCalStatus === 'function' ? eqCalStatus(e) : null;
  if (!cs || !['failed', 'overdue', 'never', 'soon'].includes(cs.state) || typeof eqCalChipHtml !== 'function') return '';
  return eqCalChipHtml(cs, true).replace('class="badge eq-cal-chip"', 'class="badge eq-cal-chip fl-eq-problem"').replace(';font-size:11px"', ';font-size:11px;white-space:nowrap"');
}
// The live Equipment record an entry points at (by id, else an exact name match, as equipmentRefHtml resolves it).
function flEquipResolve(name, equipmentId) {
  if (typeof db === 'undefined' || !Array.isArray(db.equipment)) return null;
  if (equipmentId) return (typeof getEquipment === 'function' ? getEquipment(equipmentId) : db.equipment.find(e => e && e.id === equipmentId)) || null;
  const n = String(name || '').trim().toLowerCase();
  return n ? (db.equipment.find(e => e && String(e.name || '').trim().toLowerCase() === n) || null) : null;
}

// Render an equipment reference at display time. When the entry is linked
// to a live Equipment record (id present AND the record still exists), the
// name becomes a clickable link to its detail page. Otherwise it's plain
// text. The ⚙︎ glyph is prepended; pass `withGlyph: false` in opts to suppress.
function equipmentRefHtml(name, equipmentId, opts) {
  const n = (name || '').trim();
  if (!n) return '';
  const withGlyph = !opts || opts.withGlyph !== false;
  const glyph = withGlyph ? '<span class="fl-gear" aria-hidden="true"></span> ' : '';
  let eid = equipmentId || '';
  let live = (eid && typeof getEquipment === 'function') ? getEquipment(eid) : null;
  // LEGACY free text (no stored id): resolve by an EXACT whole-value name match —
  // the same rule _equipUsage's fieldMatch uses to COUNT usage. Without this the
  // two surfaces disagree (Equipment lists a record under "used by", but that
  // record renders its equipment as dead plain text). Exact-match only, so an
  // "equipment + settings" string ("Brookfield DV2T, spindle S62, 20 RPM")
  // correctly stays unlinked. No data migration needed.
  if (!live && !eid && typeof db !== 'undefined' && Array.isArray(db.equipment)) {
    const lower = n.toLowerCase();
    const m = db.equipment.find(e => (e.name || '').trim().toLowerCase() === lower);
    if (m) { eid = m.id; live = m; }
  }
  // Linked to a record in Trash (35w): say so and offer the way back, like
  // every other reference to a deleted record (flMissingRefHtml). The stored
  // name is kept (it may carry settings: "Brookfield DV2T, spindle S62").
  if (!live && eid) {
    const t = (typeof flTrashEntryFor === 'function') ? flTrashEntryFor('equipment', eid) : null;
    if (t) return `${glyph}<span translate="no" style="color:var(--text-muted)" title="${flMsg('ui.inst.equip_in_trash_title', null, "This equipment is in Trash")}">${esc(n)}</span> <span style="color:var(--text-muted)">${flMsg('ui.inst.in_trash', null, "(in Trash)")}</span>` +
      ((typeof _flCanRestore !== 'function' || _flCanRestore()) ? ` · <a style="color:var(--primary);cursor:pointer" onclick="event.stopPropagation();flRestoreRef('${escJsAttr(t.trashId)}')">${flMsg('ui.inst.restore', null, "Restore")}</a>` : '');
  }
  if (live) {
    // translate="no" on the equipment NAME (an identifier); the gear glyph is decorative.
    // opts.status: the problem-only status pill after the name (Test Method / Test Panel pages, 30 Nov).
    const pill = opts && opts.status ? flEquipProblemPillHtml(live) : '';
    return `${glyph}<a translate="no" style="color:var(--primary);cursor:pointer;text-decoration:none" onclick="event.stopPropagation();navigate('equipment-detail','${eid}')" title="${flMsg('ui.inst.open_linked_title', { name: esc(n), uid: esc(live.uid || '') }, "Open {{name}} (linked to Equipment {{uid}})")}">${esc(n)}</a>${pill ? ' ' + pill : ''}`;
  }
  return `${glyph}<span translate="no">${esc(n)}</span>`;
}

// Read-only card for the detail page. Returns empty string when
// the record has no instruments — caller can interpolate
// unconditionally without checking length.
function instrumentsCardHtml(instruments) {
  if (!instruments || !instruments.length) return '';
  return `<div class="card" style="margin-top:16px">
    <div class="card-header"><h2>${flMsg('ui.inst.title', null, "Instruments / Equipment")} <span style="font-size:12px;color:var(--text-muted);font-weight:400;margin-left:6px">${instruments.length}</span></h2></div>
    <div class="card-body">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px">
        ${instruments.map(inst => {
          const linkedExists = inst.equipmentId && typeof getEquipment === 'function' && getEquipment(inst.equipmentId);
          const pill = linkedExists ? flEquipProblemPillHtml(linkedExists) : '';
          const unnamed = flMsg('ui.inst.unnamed', null, "(unnamed)");
          const nameHtml = linkedExists
            ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('equipment-detail','${inst.equipmentId}')">${esc(inst.name || unnamed)}</a>${pill ? ' ' + pill : ''}`
            : (inst.equipmentId && typeof flTrashEntryFor === 'function' && flTrashEntryFor('equipment', inst.equipmentId))
              ? equipmentRefHtml(inst.name || unnamed, inst.equipmentId, { withGlyph: false })
              : esc(inst.name || unnamed);
          return `
          <div style="border:1px solid var(--border);border-radius:6px;padding:10px 12px;background:var(--dk-subtle, #f8fafc)">
            <div style="font-weight:600;font-size:13.5px;color:var(--text)">${nameHtml}</div>
            ${inst.role  ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px"><strong style="font-weight:600">${flMsg('ui.inst.role_label', null, "Role:")}</strong> ${esc(inst.role)}</div>` : ''}
            ${inst.model ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;font-family:monospace">${esc(inst.model)}</div>` : ''}
            ${inst.notes ? `<div style="font-size:12px;color:var(--text);margin-top:6px;line-height:1.45;white-space:pre-wrap">${esc(inst.notes)}</div>` : ''}
          </div>
        `; }).join('')}
      </div>
    </div>
  </div>`;
}
