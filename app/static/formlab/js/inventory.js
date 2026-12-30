// ============================================================
// INVENTORY — light stock management on top of Ingredient
// ------------------------------------------------------------
// Tier 1: stockOnHand / stockUnit / reorderThreshold fields on
//   Ingredient + append-only db.stockMovements log + Adjust
//   Stock modal + low-stock badge on list + Movements history
//   card on detail.
// Tier 2: on batch save the composition is walked, each
//   ingredient's contribution converted to its stockUnit via the
//   cost engine, deducted from stockOnHand, and one movement per
//   ingredient logged with batchId so the history can click
//   through. Edits adjust the delta; deletes reverse it.
//
// Schema (Ingredient): stockOnHand: number|null, stockUnit: str,
//                      reorderThreshold: number|null
// Schema (Stock movement, db.stockMovements[]): see db.js
//   recordStockMovement().
//
// Why a separate file: the feature spans ingredients.js (list +
// detail), batches.js (save hook), and modals.js (modal helper).
// Keeping the entry points here avoids bloating any one view file
// and makes the Tier 3 lot-tracking extension easier to add later.
// ============================================================

// Low-stock predicate — the ONE rule for the Inventory page (Low stock tile,
// Status grouping, Reorder list), the sidebar badge, the Dashboard and the
// ingredient's stock card (18p — Jun, 2026-10-07). True when the ingredient is
// tracked (has an on-hand quantity) and either has run out (0 on hand, with or
// without a Reorder at) or is at / below its Reorder at. The badge used to
// require a Reorder at above 0, so an empty ingredient with none set showed on
// the page but not in the badge.
function _isLowStock(ing) {
  if (!ing || ing.stockOnHand == null || ing.stockOnHand === '') return false;
  const onHand = Number(ing.stockOnHand);
  if (!isFinite(onHand)) return false;
  // Run out, or below zero (Jun, 2026-10-18): a batch can start on stock that isn't there, after a
  // warning, and the ingredient then reads negative. That counted only when a Reorder at was set,
  // so Water (DI) at −1.232 kg showed as fine.
  if (onHand <= 0) return true;
  const reorder = (ing.reorderThreshold != null && ing.reorderThreshold !== '') ? Number(ing.reorderThreshold) : NaN;
  return isFinite(reorder) && onHand <= reorder;
}

// True iff the ingredient is being tracked at all (has a non-null
// stockOnHand OR ever had a stock movement).
function _isInventoryTracked(ing) {
  if (!ing) return false;
  if (ing.stockOnHand != null && ing.stockOnHand !== '') return true;
  return Array.isArray(db.stockMovements) &&
    db.stockMovements.some(m => m.ingredientId === ing.id);
}

// Plausibility ceiling for a typed quantity, shared by every stock input
// (Receive lot, Adjust stock, Adjust lot). The number is not arbitrary: the
// ledger settles every running total to 6 decimals, and float64 only keeps that
// exactly below ~1e9, so a bigger entry silently eats the balance it lands on
// and no later correction can recover it. recordStockMovement holds the same
// line at the data layer; this is the version that explains itself at the
// moment of typing. Returns '' when fine, else the message to toast.
function _stockQtyTooBig(qty, unit) {
  const max = (typeof STOCK_QTY_MAX !== 'undefined') ? STOCK_QTY_MAX : 1e9;
  if (!isFinite(qty) || Math.abs(qty) <= max) return '';
  return `That is more than ${max.toLocaleString()} ${unit || 'units'}. Stock is tracked to 6 decimals, which stops being exact above that, so the entry would corrupt the running balance. Check the number.`;
}

// The whole inventory subsystem (stock + lots + movements + batch auto-decrement)
// is Pro as of 2026-09-02. Free gets a full teaser-lock; data is retained and
// reappears on upgrade. See docs/INVENTORY_PRO_GATING_PLAN.md.
function _inventoryFeatureOn() {
  return typeof hasFeature !== 'function' || hasFeature('inventory');
}

// What the Free user already has that Pro's inventory would work on (11 Dec). PURE: reads only the
// db-like object it is given (window db in the app), no network. Counts:
//   ingredients      — ingredient records
//   priced           — ingredients with a price on file (ing.cost.value), which Pro uses to value stock
//   batches          — batch records
//   batchIngredients — distinct ingredients those batches' formulas use, sub-formulas flattened, the way
//                      computeBatchConsumption draws them in Pro
function _inventoryWallFacts(d) {
  const ings = (d && Array.isArray(d.ingredients)) ? d.ingredients.filter(i => i && i.id) : [];
  const forms = (d && Array.isArray(d.formulations)) ? d.formulations.filter(f => f && f.id) : [];
  const batches = (d && Array.isArray(d.batches)) ? d.batches.filter(b => b && b.id) : [];
  const ingIds = new Set(ings.map(i => i.id));
  const fById = new Map(forms.map(f => [f.id, f]));
  const priced = ings.filter(i => i.cost && i.cost.value != null && i.cost.value !== '' && isFinite(parseFloat(i.cost.value))).length;
  const used = new Set();
  const walk = (f, seen) => {
    if (!f || seen.has(f.id)) return;
    seen.add(f.id);
    (f.composition || []).forEach(r => {
      if (!r) return;
      if (r.ingredientId) { if (ingIds.has(r.ingredientId)) used.add(r.ingredientId); return; }
      const sub = r.formulationId || r.subFormulationId;
      if (sub) walk(fById.get(sub), seen);
    });
  };
  batches.forEach(b => walk(fById.get(b.formulationId), new Set()));
  return { ingredients: ings.length, priced, batches: batches.length, batchIngredients: used.size };
}

// PURE. The concrete lines for the teaser card, from _inventoryWallFacts. Only what Pro's inventory does:
// stock, lots and expiry per ingredient; batches draw their ingredients from stock; stock valued at the
// ingredient's price. [] when there is nothing of the user's to point at (the generic card shows).
function _inventoryWallLines(facts) {
  const n = (k, one, many) => k + ' ' + (k === 1 ? one : many);
  const out = [];
  if (!facts || !(facts.ingredients > 0)) return out;
  out.push(`Track stock, lots and expiry for your ${n(facts.ingredients, 'ingredient', 'ingredients')}.`);
  if (facts.batches > 0 && facts.batchIngredients > 0) {
    out.push(facts.batches === 1
      ? `Your batch draws its ${n(facts.batchIngredients, 'ingredient', 'ingredients')} from stock.`
      : `Your ${facts.batches} batches draw their ${n(facts.batchIngredients, 'ingredient', 'ingredients')} from stock.`);
  }
  if (facts.priced > 0) {
    out.push(facts.priced === facts.ingredients
      ? 'See what your stock is worth.'
      : `See what your stock is worth (${facts.priced} of ${facts.ingredients} priced).`);
  }
  return out;
}

// Teaser-lock card shown in place of the stock / lots / movements cards for Free. With the user's own
// data it names what Pro would do with it (11 Dec); an empty workspace keeps the generic card.
function _inventoryProLockHtml() {
  let lines = [];
  try { lines = _inventoryWallLines(_inventoryWallFacts(typeof db !== 'undefined' ? db : null)); } catch (_) { lines = []; }
  const _e = typeof esc === 'function' ? esc : (x => String(x));
  const body = lines.length
    ? `<ul style="margin:10px auto 6px;max-width:360px;padding-left:18px;text-align:left;font-size:12.5px;color:var(--text,#0f172a);line-height:1.55">${lines.map(l => `<li style="margin:3px 0">${_e(l)}</li>`).join('')}</ul>
      <div style="margin:0 auto 14px;max-width:360px;font-size:12px;color:var(--text-muted,#64748b);line-height:1.5">Supplier and catalog # stay free.</div>`
    : `<div style="margin:8px auto 14px;max-width:340px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.55">
        Track stock levels and reorder points, receive and trace lots, and auto-decrement stock when you make a batch. Your sourcing details (supplier, catalog #) stay free.
      </div>`;
  return `
    <div class="card" style="margin-bottom:16px"><div class="card-body" style="text-align:center;padding:22px 18px">
      <div style="font-size:24px;line-height:1"><span class="fl-pro" aria-hidden="true"></span></div>
      <div style="margin-top:8px;font-weight:700;font-size:14px;color:var(--dk-blue-fg, #2563eb)">Inventory is a Pro feature</div>
      ${body}
      <button class="btn btn-primary btn-sm" onclick="proUpsell('inventory')">What's in Pro?</button>
    </div></div>`;
}

// Small inline badge for the list view + Stock column cell text.
function _stockBadgeHtml(ing) {
  if (!_isInventoryTracked(ing)) {
    return `<span style="color:var(--dk-dim, #cbd5e1)" title="No stock tracked yet. Open the ingredient and click Adjust Stock to start.">—</span>`;
  }
  const v = parseFloat(ing.stockOnHand);
  const u = ing.stockUnit || '';
  const formatted = isFinite(v) ? (+(v.toFixed(3))).toString() : '?';
  const low = _isLowStock(ing);
  const style = low
    ? 'background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b);padding:2px 7px;border-radius:10px;font-weight:600;font-size:11px'
    : 'color:var(--text)';
  const tip = !low ? 'Stock on hand'
    : v < 0 ? 'Below zero: more was used than recorded as received. Check its stock history, or adjust the stock.'
    : v === 0 ? 'Run out.'
    : `Low stock: at or below the reorder threshold of ${ing.reorderThreshold} ${u}.`;
  return `<span style="${style}" title="${esc(tip)}">${low ? '⚠ ' : ''}${esc(formatted)} ${esc(u)}</span>`;
}

// Reorder-threshold cell content (separate column, hidden by default).
function _reorderThresholdCellHtml(ing) {
  const v = parseFloat(ing.reorderThreshold);
  if (!isFinite(v) || v <= 0) return `<span style="color:var(--dk-dim, #cbd5e1)">—</span>`;
  return `<span style="color:var(--text-muted)">${esc((+v.toFixed(3)).toString())} ${esc(ing.stockUnit || '')}</span>`;
}

// ====== Adjust Stock modal ====================================
function openAdjustStockModal(ingId) {
  if (!_inventoryFeatureOn()) { if (typeof proUpsell === 'function') proUpsell('inventory'); return; }
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  if (!ing) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.9c79a16baf", { defaultValue: "Ingredient not found." }) : ('Ingredient not found.'))); return; }
  const curStock = parseFloat(ing.stockOnHand);
  const curStockStr = isFinite(curStock) ? String(+curStock.toFixed(4)) : '—';
  // Guess a sensible default unit: existing stockUnit > most common
  // composition unit > 'g'.
  const defaultUnit = ing.stockUnit
    || _guessIngredientUnit(ing.id, true)
    || (ing.state === 'Liquid' ? 'mL' : 'g');
  // B3: lock while stock is counted in the unit (rule: _ingStockUnitLocked, 29r). Was: stockUnit set OR any movement
  // logged), lock the unit. Mixing units mid-ledger silently corrupts
  // stockOnHand because the running sum is unit-blind. To "change"
  // units, user has to delete all movements first.
  // One rule with the ingredient form (js/views/ingredients-form.js, 5 Dec).
  const unitLocked = typeof _ingStockUnitLocked === 'function' ? _ingStockUnitLocked(ing) : !!ing.stockUnit;
  const unitOpts = typeof flUnitOptionsHtml === 'function' ? flUnitOptionsHtml(_INVENTORY_COMMON_UNITS, defaultUnit) : [..._INVENTORY_COMMON_UNITS].map(u =>
    `<option value="${esc(u)}"${u === defaultUnit ? ' selected' : ''}>${esc(u)}</option>`
  ).join('');
  // The unit sits to the right of the amount (build 32v): a half-width
  // column just to hold "g" was mostly empty space.
  const unitField = unitLocked
    ? `<input id="stock-unit" type="hidden" value="${esc(defaultUnit)}" /><span class="fl-qty-unit-lock" data-tip="Fixed while this ingredient has stock, lots or movements, so every quantity adds up in one unit."><strong>${esc(defaultUnit)}</strong> ⊘</span>`
    : `<select id="stock-unit" class="fl-unit-select fl-qty-unit" onchange="_stockPreviewUnit(this.value)">${unitOpts}</select>`;
  // Tier 3 (Pro): if this ingredient has lots with stock left, let a Consume
  // draw from a specific lot so the lot's balance + traceability stay accurate.
  const activeLots = (_lotsFeatureOn() && typeof getLotsForIngredient === 'function')
    ? getLotsForIngredient(ing.id).filter(l => (parseFloat(l.qtyRemaining) || 0) > 0 && (!l.status || l.status === 'active'))
        .sort((a, b) => (a.receivedDate || '').localeCompare(b.receivedDate || ''))
    : [];
  const lotPickField = activeLots.length
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.9cc817aaae", { defaultValue: "<div class=\"form-group span-2\" id=\"stock-lot-row\" style=\"display:none\"> <label>Consume from lot</label> <select id=\"stock-lot\" onchange=\"_stockPreview()\"><option value=\"\">Automatic: loose stock first, then lots</option>{{p0}}</select> </div>", p0: activeLots.map(l =>
          `<option value="${esc(l.id)}">${esc(l.lotNumber || l.uid)} · ${esc(String(+(parseFloat(l.qtyRemaining) || 0).toFixed(3)))} ${esc(l.unit || '')} left${l.expiryDate ? ' · exp ' + esc(flLocalDay(l.expiryDate)) : ''}</option>`).join('') }) : (`<div class="form-group span-2" id="stock-lot-row" style="display:none">
        <label>Consume from lot</label>
        <select id="stock-lot" onchange="_stockPreview()"><option value="">Automatic: loose stock first, then lots</option>${activeLots.map(l =>
          `<option value="${esc(l.id)}">${esc(l.lotNumber || l.uid)} · ${esc(String(+(parseFloat(l.qtyRemaining) || 0).toFixed(3)))} ${esc(l.unit || '')} left${l.expiryDate ? ' · exp ' + esc(flLocalDay(l.expiryDate)) : ''}</option>`).join('')}</select>
      </div>`))
    : '';
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.8f3f54c12d", { defaultValue: "Adjust Stock — {{p0}}", p0: ing.name || ing.uid }) : ('Adjust Stock — ' + (ing.name || ing.uid))), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.8fc6f7e785", { defaultValue: "<div style=\"font-size:12.5px;color:var(--text-muted);margin-bottom:10px;line-height:1.5\"> Current on hand: <strong style=\"color:var(--text)\">{{p0}} {{p1}}</strong> {{p2}} </div> <div class=\"form-grid\"> <div class=\"form-group span-2\"> <label>Action</label> <input type=\"hidden\" id=\"stock-mode\" value=\"receive\" /> <span class=\"asm-toggle-group stock-mode-seg\" role=\"group\" aria-label=\"Action\"> {{p3}} </span> {{p4}} </div> <div class=\"form-group\"> <label id=\"stock-qty-label\">Amount to add</label> <div class=\"fl-qty-row\"> <input id=\"stock-qty\" type=\"number\" step=\"any\" min=\"0\" placeholder=\"e.g. 500\" style=\"text-align:right\" oninput=\"_stockPreview()\" /> {{p5}} </div> <div id=\"stock-after\" style=\"font-size:11.5px;color:var(--text-muted);margin-top:3px;min-height:15px\"></div> </div> <div class=\"form-group\"> <label>Reorder threshold <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(blank = no alert)</span></label> <input id=\"stock-threshold\" type=\"number\" step=\"any\" min=\"0\" value=\"{{p6}}\" placeholder=\"—\"{{p7}} /> </div> {{p8}} <div class=\"form-group span-2\"> <label>Note</label> <input id=\"stock-note\" placeholder=\"Physical count, spillage, used outside TTLab…\" /> </div> </div>", p0: esc(curStockStr), p1: esc(ing.stockUnit || defaultUnit), p2: (parseFloat(ing.reorderThreshold) > 0) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.3245de6d3d", { defaultValue: "· reorder at {{p0}} {{p1}}", p0: esc(String(ing.reorderThreshold)), p1: esc(ing.stockUnit || defaultUnit) }) : (` · reorder at ${esc(String(ing.reorderThreshold))} ${esc(ing.stockUnit || defaultUnit)}`)) : '', p3: [
            ['receive', '+ Receive', 'Add stock: an incoming delivery you don\u2019t track by lot, a donation…'],
            ['consume', '− Consume', 'Remove stock: used outside TTLab, spilled, expired…'],
            ['set',     '= Set on hand', 'Set on hand to a counted value (after a physical count).'],
          ].map(([k, lbl, tip]) =>
            `<button type="button" class="asm-toggle${k === 'receive' ? ' on' : ''}" data-mode="${k}" aria-pressed="${k === 'receive'}" onclick="_stockSetMode('${k}')" data-tip="${esc(tip)}">${lbl}</button>`).join(''), p4: _lotsFeatureOn() ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.8ed94a877c", { defaultValue: "<div id=\"stock-lot-hint\" style=\"font-size:11.5px;color:var(--text-muted);margin-top:4px\">A delivery with a lot #? <a href=\"#\" onclick=\"event.preventDefault();closeModal();openReceiveLotModal('{{p0}}')\">Receive lot</a> records its supplier, cost and expiry.</div>", p0: ing.id }) : (`<div id="stock-lot-hint" style="font-size:11.5px;color:var(--text-muted);margin-top:4px">A delivery with a lot #? <a href="#" onclick="event.preventDefault();closeModal();openReceiveLotModal('${ing.id}')">Receive lot</a> records its supplier, cost and expiry.</div>`)) : '', p5: unitField, p6: esc(ing.reorderThreshold ?? ''), p7: _invCanEditLibrary() ? '' : ' disabled data-tip="The reorder threshold is an ingredient setting: people who edit the library set it."', p8: lotPickField }) : (`
    <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:10px;line-height:1.5">
      Current on hand: <strong style="color:var(--text)">${esc(curStockStr)} ${esc(ing.stockUnit || defaultUnit)}</strong>
      ${(parseFloat(ing.reorderThreshold) > 0) ? ` · reorder at ${esc(String(ing.reorderThreshold))} ${esc(ing.stockUnit || defaultUnit)}` : ''}
    </div>
    <div class="form-grid">
      <div class="form-group span-2">
        <label>Action</label>
        <input type="hidden" id="stock-mode" value="receive" />
        <span class="asm-toggle-group stock-mode-seg" role="group" aria-label="Action">
          ${[
            ['receive', '+ Receive', 'Add stock: an incoming delivery you don\u2019t track by lot, a donation…'],
            ['consume', '− Consume', 'Remove stock: used outside TTLab, spilled, expired…'],
            ['set',     '= Set on hand', 'Set on hand to a counted value (after a physical count).'],
          ].map(([k, lbl, tip]) =>
            `<button type="button" class="asm-toggle${k === 'receive' ? ' on' : ''}" data-mode="${k}" aria-pressed="${k === 'receive'}" onclick="_stockSetMode('${k}')" data-tip="${esc(tip)}">${lbl}</button>`).join('')}
        </span>
        ${_lotsFeatureOn() ? `<div id="stock-lot-hint" style="font-size:11.5px;color:var(--text-muted);margin-top:4px">A delivery with a lot #? <a href="#" onclick="event.preventDefault();closeModal();openReceiveLotModal('${ing.id}')">Receive lot</a> records its supplier, cost and expiry.</div>` : ''}
      </div>
      <div class="form-group">
        <label id="stock-qty-label">Amount to add</label>
        <div class="fl-qty-row">
          <input id="stock-qty" type="number" step="any" min="0" placeholder="e.g. 500" style="text-align:right" oninput="_stockPreview()" />
          ${unitField}
        </div>
        <div id="stock-after" style="font-size:11.5px;color:var(--text-muted);margin-top:3px;min-height:15px"></div>
      </div>
      <div class="form-group">
        <label>Reorder threshold <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(blank = no alert)</span></label>
        <input id="stock-threshold" type="number" step="any" min="0" value="${esc(ing.reorderThreshold ?? '')}" placeholder="—"${_invCanEditLibrary() ? '' : ' disabled data-tip="The reorder threshold is an ingredient setting: people who edit the library set it."'} />
      </div>
      ${lotPickField}
      <div class="form-group span-2">
        <label>Note</label>
        <input id="stock-note" placeholder="Physical count, spillage, used outside TTLab…" />
      </div>
    </div>
  `)), () => {
    const mode = v('stock-mode') || 'receive';
    const qtyRaw = v('stock-qty');
    const qty  = parseFloat(qtyRaw);
    // Blank amount = settings-only save (e.g. just changing the reorder
    // threshold). Only validate when the user actually entered something —
    // a typo or negative number should still be caught.
    const hasQty = qtyRaw !== '' && qtyRaw != null;
    if (hasQty && (!isFinite(qty) || qty < 0)) {
      flRefuse('Enter a positive amount, or leave it blank to update settings only.', 'stock-qty');
      return false;
    }
    const _tooBig = hasQty ? _stockQtyTooBig(qty, v('stock-unit') || ing.stockUnit) : '';
    if (_tooBig) { flRefuse(_tooBig, 'stock-qty'); return false; }
    const unit = v('stock-unit') || '';
    const note = v('stock-note') || '';
    const thrRaw = v('stock-threshold');
    const thr = thrRaw === '' ? null : parseFloat(thrRaw);
    // A negative reorder threshold would never trigger low-stock; treat it
    // as a typo and block the save so the user knows their alert isn't wired.
    if (thr != null && Number.isFinite(thr) && thr < 0) {
      flRefuse('Reorder threshold can’t be negative.', 'stock-threshold');
      return false;
    }
    // Changed only when it really differs: an empty box against no threshold on file is NOT a change
    // (null !== NaN made every adjustment on such an ingredient rewrite it, found by the role sweep,
    // Jun 14 Oct: a Technician saw a refusal; everyone else an extra ingredient write per adjustment).
    const curThr = parseFloat(ing.reorderThreshold);
    const thrChanged = !_invCanEditLibrary() ? false
      : (Number.isFinite(curThr) ? (thr === null || thr !== curThr) : (thr !== null && Number.isFinite(thr)));
    // Nothing to do? Don't silently no-op — tell the user so they don't
    // wonder whether the click registered.
    if (!hasQty && !thrChanged) {
      flRefuse('Nothing to save — enter an amount or change the reorder threshold.');
      return false;
    }
    if (hasQty) {
      if (mode === 'set') {
        setStockOnHand(ing.id, qty, unit, note);
      } else {
        const delta = mode === 'receive' ? qty : -qty;
        // Lot pick only applies to a Consume (drawing from a specific lot).
        const lotId = (mode === 'consume') ? (v('stock-lot') || null) : null;
        if (lotId) {
          // Don't let a lot-specific consume exceed that lot's remaining —
          // it would clamp the lot at 0 while stockOnHand dropped the full
          // amount, diverging Σlots from the aggregate.
          const lot = (typeof getLot === 'function') ? getLot(lotId) : (db.lots || []).find(l => l.id === lotId);
          const lotRem = lot ? (parseFloat(lot.qtyRemaining) || 0) : 0;
          if (qty > lotRem + 1e-9) {
            flRefuse(`That lot only has ${+lotRem.toFixed(3)} ${unit} left. Reduce the amount or leave the lot unset.`, 'stock-qty');
            return false;
          }
        }
        if (mode === 'consume' && !lotId && typeof _consumePlanAuto === 'function') {
          const parts = _consumePlanAuto(ing, qty, unit);
          parts.forEach(x => recordStockMovement({ ingredientId: ing.id, delta: -x.q, unit, reason: mode, note, lotId: x.lotId }));
          if (parts.some(x => x.lotId) && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.2d3a37ce80", { defaultValue: "Used {{p0}}.", p0: _consumePlanText(ing, parts, unit) }) : ('Used ' + _consumePlanText(ing, parts, unit) + '.')));
        } else recordStockMovement({ ingredientId: ing.id, delta, unit, reason: mode, note, lotId });
      }
    }
    // Reorder threshold updates land on the ingredient regardless of
    // movement type (it's a setting, not a movement).
    if (thrChanged) {
      updateIngredient(ing.id, { reorderThreshold: thrRaw === '' ? null : thr });
    }
    if (typeof renderIngredientDetail === 'function' && currentView === 'ingredient-detail') {
      renderIngredientDetail(ing.id);
    } else if (currentView === 'inventory' && typeof renderInventory === 'function') {
      renderInventory();
    } else if (typeof renderIngredients === 'function') {
      renderIngredients();
    }
  });
  // Stash what the live "After:" line needs, then start in Amount.
  const _am = document.getElementById('stock-after');
  if (_am) { _am.dataset.cur = isFinite(curStock) ? String(curStock) : ''; _am.dataset.unit = ing.stockUnit || defaultUnit; _am.dataset.ing = ing.id; }
  _stockPreview();
  document.getElementById('stock-qty')?.focus();
}

// Common stock-unit suggestions — covers mass + volume + counts. The
// modal's <select> defaults to one of these based on the ingredient's
// existing usage; user can also type something custom (otherSelectHtml
// pattern not used here because the unit list is short).
const _INVENTORY_COMMON_UNITS = ['g', 'kg', 'mg', 'lb', 'oz', 'mL', 'L', 'gal', 'each', 'piece', 'box', 'bag'];

// Pick a sensible default unit for first-time stock entry: the most-used
// unit across this ingredient's composition rows. Falls back to ''.

// Adjust stock (build 32u): the Action segmented control. Swaps the Amount
// label, shows the lot picker only for Consume (it never applied to the
// others), hides the "Receive lot" pointer outside Receive, and refreshes the
// live "After:" line.

// First-time tracking: the unit is still a choice, so the After line follows it.
function _stockPreviewUnit(u) {
  const el = document.getElementById('stock-after');
  if (el) el.dataset.unit = u || '';
  _stockPreview();
}
function _stockSetMode(mode) {
  const hid = document.getElementById('stock-mode');
  if (hid) hid.value = mode;
  document.querySelectorAll('.stock-mode-seg .asm-toggle').forEach(b => {
    const on = b.dataset.mode === mode;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const lbl = document.getElementById('stock-qty-label');
  if (lbl) lbl.textContent = mode === 'consume' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.0b1ccf0721", { defaultValue: "Amount to remove" }) : ('Amount to remove')) : mode === 'set' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.b876cdf31c", { defaultValue: "Counted on hand" }) : ('Counted on hand')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.88e657af8f", { defaultValue: "Amount to add" }) : ('Amount to add'));
  const lotRow = document.getElementById('stock-lot-row');
  if (lotRow) lotRow.style.display = mode === 'consume' ? '' : 'none';
  const hint = document.getElementById('stock-lot-hint');
  if (hint) hint.style.display = mode === 'receive' ? '' : 'none';
  _stockPreview();
}

// Stock that is in no lot: on hand minus what the lots hold (held lots count; disposed ones are already written off).
// Negative when the books disagree (more in lots than on hand).
function _looseStock(ing, unit) {
  const lots = ((typeof getLotsForIngredient === 'function') ? getLotsForIngredient(ing.id) : []).filter(l => l && l.status !== 'disposed' && (!unit || l.unit === unit));
  if (!lots.length) return null;   // no lots: all of it is loose, nothing to say
  const inLots = lots.reduce((n, l) => n + (parseFloat(l.qtyRemaining) || 0), 0);
  const onHand = parseFloat(ing.stockOnHand);
  return +((isFinite(onHand) ? onHand : 0) - inLots).toFixed(6);
}
function _looseStockNote(ing) {
  const q = _looseStock(ing, ing.stockUnit || '');
  if (q == null || Math.abs(q) < 1e-9) return '';
  const n = (+Math.abs(q).toFixed(3)).toString(), u = esc(ing.stockUnit || '');
  return q > 0
    ? `<div class="fl-loose-note" style="font-size:11px;color:var(--text-muted);white-space:nowrap">${n} ${u} not in a lot</div>`
    : `<div class="fl-loose-note" style="font-size:11px;font-weight:500;color:var(--dk-red-fg, #991b1b)" data-tip="The lots hold more than is on hand. A stock count (Set on hand, or Adjust on the lot) brings them back in step.">Lots hold ${n} ${u} more than on hand</div>`;
}
// A consume with no lot chosen (Jun, 19 Nov): it used to lower on hand only, so once the loose stock was gone the lots
// kept a balance on hand no longer had (on hand 50 kg, lot 52 kg). It takes loose stock first, then the lots in the
// lab's order (FEFO / FIFO), like a batch does; whatever no usable lot can cover stays unlotted, as before.
function _consumePlanAuto(ing, qty, unit) {
  const parts = [];
  let left = +(+qty).toFixed(6);
  const loose = _looseStock(ing, unit);
  if (loose == null) return [{ lotId: null, q: left }];
  const u = Math.min(left, Math.max(0, loose));
  if (u > 1e-9) { parts.push({ lotId: null, q: +u.toFixed(6) }); left = +(left - u).toFixed(6); }
  if (left > 1e-9 && typeof planLotDraw === 'function') {
    const p = planLotDraw(left, unit, getLotsForIngredient(ing.id), (typeof _lotStrategy === 'function') ? _lotStrategy() : 'fefo');
    if (p.use) { p.allocations.forEach(a => parts.push({ lotId: a.lotId, q: a.draw })); left = +(+p.shortfall).toFixed(6); }
  }
  if (left > 1e-9) { const first = parts.find(x => !x.lotId); if (first) first.q = +(first.q + left).toFixed(6); else parts.unshift({ lotId: null, q: left }); }
  return parts;
}
function _consumePlanText(ing, parts, unit) {
  const f = n => (+(+n).toFixed(3)).toString();
  return parts.map(x => { const l = x.lotId && (typeof getLot === 'function') ? getLot(x.lotId) : null; return `${f(x.q)} ${unit} ${l ? 'from lot ' + (l.lotNumber || l.uid) : 'not from a lot'}`; }).join(', ');
}
function _stockPreview() {
  const el = document.getElementById('stock-after');
  if (!el) return;
  const raw = (document.getElementById('stock-qty') || {}).value;
  const qty = parseFloat(raw);
  const cur = parseFloat(el.dataset.cur);
  const unit = el.dataset.unit || '';
  if (raw === '' || raw == null || !isFinite(qty)) {
    el.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.fadf58ee48", { defaultValue: "Leave blank to change only the reorder threshold." }) : ('Leave blank to change only the reorder threshold.'));
    el.style.color = 'var(--text-muted)';
    return;
  }
  const mode = (document.getElementById('stock-mode') || {}).value || 'receive';
  const base = isFinite(cur) ? cur : 0;
  const after = mode === 'set' ? qty : mode === 'consume' ? base - qty : base + qty;
  const fmt = n => String(+n.toFixed(4));
  el.textContent = after < 0
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.17346e6841", { defaultValue: "After: {{p0}} {{p1}}, below zero. Check the amount.", p0: fmt(after), p1: unit }) : (`After: ${fmt(after)} ${unit}, below zero. Check the amount.`))
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.08d110ad92", { defaultValue: "After: {{p0}} {{p1}} on hand{{p2}}", p0: fmt(after), p1: unit, p2: isFinite(cur) ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.3d0ba9b527", { defaultValue: "(now {{p0}})", p0: fmt(cur) }) : (` (now ${fmt(cur)})`)) : '' }) : (`After: ${fmt(after)} ${unit} on hand${isFinite(cur) ? ` (now ${fmt(cur)})` : ''}`));
  if (mode === 'consume' && after >= 0 && qty > 0 && !((document.getElementById('stock-lot') || {}).value) && el.dataset.ing) {
    const ing = (db.ingredients || []).find(i => i.id === el.dataset.ing);
    const parts = ing ? _consumePlanAuto(ing, qty, unit) : [];
    if (parts.some(x => x.lotId)) el.textContent += ' · ' + _consumePlanText(ing, parts, unit);
  }
  el.style.color = after < 0 ? 'var(--danger)' : 'var(--text-muted)';
}
function _guessIngredientUnit(ingredientId, stockOnly) {
  const counts = new Map();
  (db.formulations || []).forEach(f => {
    (f.composition || []).forEach(c => {
      if (c.ingredientId !== ingredientId) return;
      const u = (c.unit || '').trim();
      // stockOnly (the Adjust stock / Receive lot forms): only real stock units
      // count. Most rows are wt% / vol%, which picked "wt%" as the stock unit
      // ("Unit cost (per wt%)") while the dropdown, which has no such option,
      // showed g (build 32v). The batch auto-deduct caller keeps the raw guess:
      // there a % unit means "not derivable, log manually", never grams.
      if (!u || (stockOnly && !_INVENTORY_COMMON_UNITS.includes(u))) return;
      counts.set(u, (counts.get(u) || 0) + 1);
    });
  });
  if (!counts.size) return '';
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

// ====== Detail-page cards =====================================

// Stock card — current on hand, threshold, Adjust button.
// Team roles (2A-3; Jun, 14 Oct): a role that moves stock but doesn't edit the shared library (a
// Technician) can't open Edit Inventory (it edits the ingredient's own stock settings), so its two stock
// actions, Adjust stock and Receive lot, show without it. Everyone else, and all of Pro (no capability
// list), sees the tab exactly as before.
function _invStockOnlyRole() {
  const c = (typeof window !== 'undefined') ? window.flMyCaps : null;
  return Array.isArray(c) && c.includes('inventory.move') && !c.includes('library.edit');
}

// …and such a role can't change the ingredient's list cost either (that is the ingredient record, the
// shared library): the Receive-lot form's "also update the ingredient's cost" box stays away for it,
// rather than ticking itself and ending in a refusal after the lot was received (Jun, 14 Oct). Pro has
// no capability list: unchanged.
function _invCanEditLibrary() {
  const c = (typeof window !== 'undefined') ? window.flMyCaps : null;
  return !Array.isArray(c) || c.includes('library.edit');
}

// ====== Ingredient Inventory tab: readable quantities in one display unit (25g) ======
// Jun, 2026-10-15 (production data): "decimals make the view busy … allow numbers to show in
// different units … anything else". Every quantity on the tab (lots, Used in, Stock, movements)
// now goes through _ingQty: the Inventory list's rounding (~4 useful digits, exact value on
// hover, _invNum) in ONE display unit for the whole tab, chosen in the "Show in" menu or by
// clicking any quantity (it steps to the next unit). Remembered per ingredient on this device.
// Display only: stored numbers, the ledger and every edit field stay in the stock unit.
const _ING_INV_UNIT_KEY = 'formlab_ing_inv_unit';
function _ingInvUnitMap() { try { return JSON.parse(localStorage.getItem(_ING_INV_UNIT_KEY) || '{}') || {}; } catch (_) { return {}; } }
function _ingInvUnits(ing) {
  const base = (ing && ing.stockUnit) || '';
  const all = (base && typeof _invOhUnitList === 'function') ? _invOhUnitList(base) : [];
  // mg / µL only for something already stocked that small: clicking past lb landed on mg.
  return all.filter(u => !['mg', 'µL', 'uL'].includes(u) || u === base);
}
function _ingInvUnit(ing) {
  const base = (ing && ing.stockUnit) || '';
  const pref = _ingInvUnitMap()[ing && ing.id];
  return (pref && _ingInvUnits(ing).includes(pref)) ? pref : base;
}
function _ingInvSetUnit(ingId, unit) {
  const m = _ingInvUnitMap();
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  if (!unit || (ing && unit === ing.stockUnit)) delete m[ingId]; else m[ingId] = unit;
  try { localStorage.setItem(_ING_INV_UNIT_KEY, JSON.stringify(m)); } catch (_) {}
  if (typeof renderIngredientDetail === 'function' && typeof currentView !== 'undefined' && currentView === 'ingredient-detail') renderIngredientDetail(ingId);
}
function _ingInvCycleUnit(ingId) {
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  const list = _ingInvUnits(ing);
  if (list.length < 2) return;
  _ingInvSetUnit(ingId, list[(list.indexOf(_ingInvUnit(ing)) + 1) % list.length]);
}
// A quantity on the tab: v in `from` (default the stock unit), shown in the tab's unit.
// opts.sign → a leading + on positives; opts.plain → no click-to-cycle wrapper.
function _ingQty(ing, v, from, opts) {
  opts = opts || {};
  const n = parseFloat(v);
  if (!isFinite(n)) return '<span style="color:var(--text-muted)">—</span>';
  const src = from || (ing && ing.stockUnit) || '';
  const to = _ingInvUnit(ing) || src;
  let shown = n, unit = src;
  if (to && to !== src && typeof _invOhConvert === 'function') {
    const c = _invOhConvert(n, src, to);
    if (c != null && isFinite(c)) { shown = c; unit = to; }
  }
  const dec = (typeof _invQtyDecimals === 'function') ? _invQtyDecimals(shown) : 3;
  const txt = (opts.sign && shown > 0 ? '+' : '') + (+shown.toFixed(dec)).toLocaleString(undefined, { maximumFractionDigits: dec });
  const exact = (+shown.toFixed(6)).toString() + (unit ? ' ' + unit : '');
  const unitHtml = unit ? ` <span translate="no" style="color:var(--text-muted);font-size:.9em;font-weight:400">${esc(typeof flUnitN === 'function' ? flUnitN(+shown.toFixed(dec), unit) : unit)}</span>` : '';   // 24 jars (6 Dec)
  if (opts.plain || _ingInvUnits(ing).length < 2) return `<span title="${esc(exact)}">${esc(txt)}</span>${unitHtml}`;
  return `<span class="ing-qty" onclick="event.stopPropagation();_ingInvCycleUnit('${escJsAttr(ing.id)}')" title="${esc(exact)} · click to change unit">${esc(txt)}${unitHtml}</span>`;
}
// The "Show in" menu (in the Lots header, or the Stock header when there are no lots).
function _ingInvUnitPicker(ing) {
  const list = _ingInvUnits(ing);
  if (list.length < 2) return '';
  const cur = _ingInvUnit(ing);
  return `<label class="ing-inv-unit" title="Show every quantity on this tab in this unit (display only; stock is kept in ${esc(ing.stockUnit)})">Show in
    <select onchange="_ingInvSetUnit('${escJsAttr(ing.id)}', this.value)">${list.map(u => `<option value="${esc(u)}"${u === cur ? ' selected' : ''}>${esc(u)}${u === ing.stockUnit ? ' (stock unit)' : ''}</option>`).join('')}</select></label>`;
}
// Plain-English movement reasons (the stored code stays the badge's tooltip and sort key).
const _MOV_REASON_LABEL = {
  receive: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.6a8303d8e2", { defaultValue: "Received" }) : ('Received')), consume: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.4151d926f2", { defaultValue: "Used" }) : ('Used')), set: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.2868efcd12", { defaultValue: "Stock count" }) : ('Stock count')), correction: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.f0f1aa16be", { defaultValue: "Correction" }) : ('Correction')),
  batch: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.703b8c6a9a", { defaultValue: "Used in batch" }) : ('Used in batch')), 'batch-adjust': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.b25fcf6072", { defaultValue: "Batch adjusted" }) : ('Batch adjusted')), 'batch-reverse': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.966935fef8", { defaultValue: "Returned (batch undone)" }) : ('Returned (batch undone)')), 'batch-restore': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.a16b5038af", { defaultValue: "Batch restored" }) : ('Batch restored')),
  'batch-add': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.cc8da8aaf2", { defaultValue: "Added to batch" }) : ('Added to batch')), 'batch-add-reverse': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.b586d4503a", { defaultValue: "Addition returned" }) : ('Addition returned')), 'batch-add-restore': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.f938a9c04e", { defaultValue: "Addition restored" }) : ('Addition restored')),
  sample: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.89e4938631", { defaultValue: "Used in sample" }) : ('Used in sample')), 'sample-reverse': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.a5a629a977", { defaultValue: "Returned (sample undone)" }) : ('Returned (sample undone)')), 'sample-restore': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.f92645ed8e", { defaultValue: "Sample restored" }) : ('Sample restored')),
  'lot-delete': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.614876b040", { defaultValue: "Lot deleted" }) : ('Lot deleted')), 'lot-delete-reverse': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.9818a3faae", { defaultValue: "Lot restored" }) : ('Lot restored')), dispose: (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.8d365c79a1", { defaultValue: "Disposed" }) : ('Disposed')), 'dispose-reverse': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.edbed849f1", { defaultValue: "Disposal undone" }) : ('Disposal undone')),
  // SM1 (0159): what a restricted project's batches and samples used, rolled up by the server for people
  // outside it (one per lot and stretch between stock counts), so their stock on hand is right without the recipe.
  'restricted-use': (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.object.e8eb9ba1be", { defaultValue: "Used in restricted work" }) : ('Used in restricted work')),
};
// Who made a movement, by name: on a shared workspace m.actor is the account's email (inventory sim, 18 Nov: the
// By column read "synctest-sandbox+team-leo@exam…"). The row's saver, else the trail's name for that email.
function _movActorName(m) {
  const a = String((m && m.actor) || '');
  if (!a.includes('@')) return a;
  const sb = m._savedBy;
  if (sb && sb.name && String(sb.email || '').toLowerCase() === a.toLowerCase()) return sb.name;
  const hit = (db.auditLog || []).find(e => e && e.actorName && String(e.actor || '').toLowerCase() === a.toLowerCase());
  return hit ? hit.actorName : a;
}
function _movReasonLabel(r) { return _MOV_REASON_LABEL[r] || String(r || '').replace(/-/g, ' '); }
// On hand after each movement, by the same fold the balances use since 24n (base + ledger in
// (at, id) order, a stock count sets it). Without a base (before 24n's first pass), worked back
// from today's on-hand. A movement in another unit, or one before a base anchor, gets none.
function _movBalances(ing, moves) {
  const out = new Map();
  const unit = ing.stockUnit || '';
  const asc = (typeof _stockSort === 'function') ? _stockSort(moves) : moves.slice().sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
  const base = parseFloat(ing.stockBase);
  if (isFinite(base)) {
    const fk = ing.stockBaseFrom && typeof _stockKey === 'function' ? _stockKey(ing.stockBaseFrom) : null;
    let bal = base;
    for (const m of asc) {
      if (fk !== null && _stockKey(m) <= fk) continue;
      if (m.unit && unit && m.unit !== unit) return out;
      const set = parseFloat(m.setTo);
      bal = isFinite(set) ? +set.toFixed(6) : +(bal + (parseFloat(m.delta) || 0)).toFixed(6);
      out.set(m.id, bal);
    }
    return out;
  }
  let bal = parseFloat(ing.stockOnHand);
  if (!isFinite(bal)) return out;
  for (let i = asc.length - 1; i >= 0; i--) {
    const m = asc[i];
    if (m.unit && unit && m.unit !== unit) break;
    out.set(m.id, +bal.toFixed(6));
    if (isFinite(parseFloat(m.setTo))) break;   // a count: what came before isn't recoverable from here
    bal -= (parseFloat(m.delta) || 0);
  }
  return out;
}

function inventoryStockCardHtml(ing, editing = true) {
  if (!ing) return '';
  const tracked = _isInventoryTracked(ing);
  const v = parseFloat(ing.stockOnHand);
  const stockHtml = tracked
    ? (_isLowStock(ing)
        ? `<span style="background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b);padding:3px 10px;border-radius:12px;font-weight:600"><span class="fl-warn" aria-hidden="true"></span> ${_ingQty(ing, v)}</span>`
        : `<strong>${_ingQty(ing, v)}</strong>`)
    : `<span style="color:var(--text-muted);font-style:italic">Not tracked yet</span>`;
  const thrV = parseFloat(ing.reorderThreshold);
  const thrHtml = isFinite(thrV) && thrV > 0
    ? `<strong>${_ingQty(ing, thrV)}</strong>`
    : `<span style="color:var(--text-muted);font-style:italic">no alert</span>`;
  const _hasLots = (db.lots || []).some(l => l && l.ingredientId === ing.id);
  return `<div class="card" id="ing-stock-card" data-editing="${editing ? '1' : '0'}" style="margin-top:16px">
    <div class="card-header" style="display:flex;justify-content:space-between;align-items:center">
      <h2>Stock</h2>
      <div style="display:flex;gap:8px;align-items:center">${_hasLots ? '' : _ingInvUnitPicker(ing)}
      ${(editing || _invStockOnlyRole()) ? `<button class="btn btn-secondary btn-sm" onclick="openAdjustStockModal('${ing.id}')" title="Manual adjustment — a physical count, or stock you don't track by lot. Prefer Receive lot above for incoming material.">⊕ Adjust stock</button>` : ''}</div>
    </div>
    <div class="card-body">
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px">
        <div style="padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
          <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600">On hand</div>
          <div style="font-size:16px;margin-top:3px;color:var(--text)">${stockHtml}</div>${typeof _heldQtyNote === 'function' ? _heldQtyNote(ing, ing.stockUnit || '', ing.stockOnHand) : ''}${tracked ? _looseStockNote(ing) : ''}
        </div>
        <div style="padding:10px 12px;background:var(--dk-subtle, #f8fafc);border:1px solid var(--border);border-radius:6px">
          <div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600">Reorder at</div>
          ${(editing && _invCanEditLibrary()) ? _invReorderEditorHtml(ing, thrV, tracked) : `<div style="font-size:16px;margin-top:3px;color:var(--text)">${thrHtml}</div>${editing ? '<div style="font-size:11px;color:var(--text-muted);margin-top:4px">The reorder threshold is an ingredient setting. A lab manager or formulator sets it.</div>' : ''}`}
        </div>
      </div>
      ${tracked ? '' : `<div style="margin-top:10px;font-size:12px;color:var(--text-muted);line-height:1.5">Tracking is off. ${(editing || _invStockOnlyRole()) ? '' : '<strong>Edit Inventory</strong>, then '}<strong>Receive lot</strong> (above) records your first lot with its supplier, cost and expiry; <strong>Adjust stock</strong> here is for a manual count. Either turns tracking on, sets the unit, and starts auto-decrementing on batch creation.</div>`}
    </div>
  </div>`;
}

// Inline "Reorder at" editor for the Stock card in edit mode. The Inventory tab is
// an action tab, so the value commits on Enter / blur (no Save/Cancel). The unit
// is the ingredient's stock unit — the threshold is compared against on-hand in
// that unit — so it's shown as a label; untracked ingredients (no unit yet) get a
// disabled field until tracking sets one.
function _invReorderEditorHtml(ing, thrV, tracked) {
  const unit = ing.stockUnit || '';
  const has = isFinite(thrV) && thrV > 0;
  if (!tracked || !unit) {
    return `<div style="font-size:12px;margin-top:4px;color:var(--text-muted);line-height:1.5">Set after tracking starts — the first Receive lot / Adjust stock fixes the unit the alert is compared in.</div>`;
  }
  return `<div style="display:flex;align-items:center;gap:6px;margin-top:4px;flex-wrap:wrap">
      <input id="inv-reorder-${esc(ing.id)}" type="number" step="any" min="0" value="${has ? esc((+thrV.toFixed(3)).toString()) : ''}" placeholder="none"
        style="width:110px;text-align:right;padding:5px 8px;border:1px solid var(--border);border-radius:6px;font-size:14px;font-weight:600"
        onkeydown="if(event.key==='Enter'){event.preventDefault();this.blur();}" onblur="_invReorderCommit('${escJsAttr(ing.id)}', this.value)" title="Low-stock alert when on hand is at or below this. Commits on Enter / when you leave the field." />
      <span translate="no" style="font-size:12px;color:var(--text-muted)">${esc(unit)}</span>
      ${has ? `<button type="button" class="btn btn-secondary btn-sm btn-mini" style="padding:2px 8px;font-size:11px" onclick="_invReorderCommit('${escJsAttr(ing.id)}', '')" title="Remove the low-stock alert">Clear</button>` : ''}
    </div>
    <div style="font-size:11px;color:var(--text-muted);margin-top:4px">Low-stock alert at or below this · shows on Inventory, the dashboard and the sidebar badge</div>`;
}
function _invReorderCommit(ingId, raw) {
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  if (!ing) return;
  const cur = parseFloat(ing.reorderThreshold);
  const curVal = (isFinite(cur) && cur > 0) ? cur : null;
  const str = String(raw == null ? '' : raw).trim();
  const next = str === '' ? null : parseFloat(str);
  if (str !== '' && (!isFinite(next) || next < 0)) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.6c3366705f", { defaultValue: "Enter a number (0 or more), or leave it blank for no alert." }) : ('Enter a number (0 or more), or leave it blank for no alert.'))); return; }
  const nextVal = (next != null && next > 0) ? next : null;
  if (nextVal === curVal) return;   // no change (blur without editing)
  if (typeof updateIngredient === 'function') updateIngredient(ingId, { reorderThreshold: nextVal == null ? null : nextVal });
  toast(nextVal == null ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.4b73418265", { defaultValue: "Low-stock alert removed." }) : ('Low-stock alert removed.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.fee40d4783", { defaultValue: "Reorder at {{p0}} {{p1}} — low-stock alert set.", p0: +nextVal.toFixed(3), p1: ing.stockUnit || '' }) : (`Reorder at ${+nextVal.toFixed(3)} ${ing.stockUnit || ''} — low-stock alert set.`)));
  // Repaint ONLY the Stock card. The commit fires on blur, and a blur caused by
  // pressing "✓ Done" happens between mousedown and mouseup — a full page
  // re-render here replaced the Done button mid-click and swallowed it (so it
  // took two clicks). The card swap leaves the tab strip's Done button alone.
  const card = document.getElementById('ing-stock-card');
  const fresh = (db.ingredients || []).find(i => i.id === ingId);
  if (card && fresh && typeof inventoryStockCardHtml === 'function') {
    const tmp = document.createElement('div');
    tmp.innerHTML = inventoryStockCardHtml(fresh, card.dataset.editing === '1');
    card.replaceWith(tmp.firstElementChild);
  } else if (typeof renderIngredientDetail === 'function' && currentView === 'ingredient-detail') renderIngredientDetail(ingId);
  if (typeof _refreshNavCounts === 'function') _refreshNavCounts();
}

// Movements history card — shows last N entries, click-through to the
// linked batch when relevant. Empty card stays hidden.
// ===== Stock movements card =====================================
// UX (Option B from the design discussion):
//   • Whole-card collapse chevron in the header — persisted globally
//     via formlab_stock_movements_collapsed (one key for every
//     ingredient, since users typically either use stock tracking or
//     don't; per-ingredient state would be over-engineering and
//     localStorage clutter).
//   • Default expanded view shows the 10 most-recent movements — the
//     daily-use case ("did the last batch deduct?"). Past 10, a
//     "Show all N" button swaps to "Show 10" — ephemeral, per page
//     load, so navigation away resets to the compact default.
//   • Empty state (no movements) returns '' as before — the card
//     just doesn't render.
const _STOCK_MOV_DEFAULT_LIMIT = 10;
let _stockMovExpanded = {};  // ephemeral: ingredient.id <span class="fl-ar fl-ar-e"></span> true if showing all
function _stockMovToggleCard() {
  const key = (typeof LS_KEYS !== 'undefined' && LS_KEYS.stockMovementsCollapsed) || 'formlab_stock_movements_collapsed';
  const cur = localStorage.getItem(key) === '1';
  if (cur) localStorage.removeItem(key);
  else localStorage.setItem(key, '1');
  // The card lives on the ingredient detail page — re-render that view.
  if (typeof renderIngredientDetail === 'function' && typeof _currentParams !== 'undefined' && _currentParams) {
    renderIngredientDetail(_currentParams);
  }
}
function _stockMovToggleShowAll(ingId) {
  _stockMovExpanded[ingId] = !_stockMovExpanded[ingId];
  if (typeof renderIngredientDetail === 'function') {
    renderIngredientDetail(ingId);
  }
}

const _ingMovSort = {};   // per ingredient.id: { col: 'when'|'reason'|'delta', dir }
function inventoryMovementsCardHtml(ing) {
  if (!ing) return '';
  const moves = (db.stockMovements || []).filter(m => m.ingredientId === ing.id).slice();
  if (!moves.length) return '';
  const _movSort = _ingMovSort[ing.id] || { col: 'when', dir: -1 };
  moves.sort((a, b) => {
    let r = 0;
    if (_movSort.col === 'reason') r = String(a.reason || '').localeCompare(String(b.reason || ''));
    else if (_movSort.col === 'delta') r = (parseFloat(a.delta) || 0) - (parseFloat(b.delta) || 0);
    else r = String(a.at || '').localeCompare(String(b.at || ''));
    if (r === 0) r = String(a.at || '').localeCompare(String(b.at || ''));
    return r * _movSort.dir;
  });

  const lsKey = (typeof LS_KEYS !== 'undefined' && LS_KEYS.stockMovementsCollapsed) || 'formlab_stock_movements_collapsed';
  const collapsed = localStorage.getItem(lsKey) === '1';
  if (collapsed) {
    // Compact one-line card with a Show button — matches the existing
    // _testDashboardCollapsed pattern (single row, summary text, action
    // button on the right).
    return `<div class="card" id="ing-mov-card" style="margin-top:16px;padding:10px 16px;display:flex;align-items:center;justify-content:space-between">
      <span style="font-size:12.5px;color:var(--dk-muted, #64748b)"><span class="fl-tri fl-tri-right"></span> Stock movements — <strong>${moves.length}</strong> entr${moves.length === 1 ? 'y' : 'ies'} hidden</span>
      <button class="btn btn-secondary btn-sm btn-mini" onclick="_stockMovToggleCard()" style="padding:3px 10px"><span class="fl-tri fl-tri-down"></span> Show</button>
    </div>`;
  }

  const reasonStyle = {
    receive:         'background:var(--dk-green-bg2, #dcfce7);color:var(--dk-green-fg, #15803d)',
    consume:         'background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b)',
    set:             'background:var(--dk-blue-bg2, #dbeafe);color:var(--dk-blue-fg, #1d4ed8)',
    batch:           'background:var(--dk-orange-bg2, #ffedd5);color:var(--dk-orange-fg, #9a3412)',
    'batch-reverse': 'background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569)',
    // Write-off of a deleted lot's remaining balance: material leaving stock,
    // so it reads in the consume family rather than the neutral reverse one.
    'lot-delete':    'background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b)',
    // Disposal (expired / damaged …): a write-off, same family as lot-delete.
    dispose:         'background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b)',
    'dispose-reverse':'background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569)',
    // A deleted lot's write-off undone by restoring it (35u).
    'lot-delete-reverse':'background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569)',
    'batch-adjust':  'background:var(--dk-yellow-bg2, #fef9c3);color:var(--dk-amber-fg, #854d0e)',
    'batch-restore': 'background:var(--dk-green-bg2, #dcfce7);color:var(--dk-green-fg, #15803d)',
    // Sample reasons — same palette family as their batch siblings but
    // shifted to a violet-ish hue so the movements card can be scanned
    // for "what kind of consumption event was this" at a glance.
    sample:          'background:var(--dk-violet-bg2, #ede9fe);color:var(--dk-violet-fg, #5b21b6)',
    'sample-reverse':'background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569)',
    'sample-restore':'background:var(--dk-violet-bg2, #ede9fe);color:var(--dk-violet-fg, #5b21b6)',
    correction:      'background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569)',
    'restricted-use':'background:var(--dk-orange-bg2, #ffedd5);color:var(--dk-orange-fg, #9a3412)',
  };
  // Show 10 by default; the "Show all" toggle is ephemeral per ingredient.
  const showAll = !!_stockMovExpanded[ing.id];
  const limit = showAll ? moves.length : _STOCK_MOV_DEFAULT_LIMIT;
  const hidden = Math.max(0, moves.length - limit);
  const _bal = _movBalances(ing, moves);
  const rows = moves.slice(0, limit).map(m => {
    // Source link column: prefer batch link, fall back to sample link
    // (mini-prep consumption flow). The column header was renamed
    // "Source" below to reflect both possibilities.
    const sourceLink = m.rollup
      ? '<span style="color:var(--text-muted)" title="Batches and samples of a restricted project you aren\u2019t on: only the total shows">' + flLockHtml('Batches and samples of a restricted project you aren\u2019t on: only the total shows', true) + 'A restricted project</span>'
      : m.batchId
      ? (() => {
          const b = (db.batches || []).find(x => x.id === m.batchId);
          return b
            ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('batch-detail','${b.id}')">${esc(b.uid || b.name || 'batch')}</a>${flRecordLockHtml(_projectOfRecord(b))}`
            : `<span style="color:var(--text-muted)">${_invGoneLabel('batch', m.batchId)}</span>`;
        })()
      : m.sampleId
        ? (() => {
            const s = (db.samples || []).find(x => x.id === m.sampleId);
            return s
              ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('sample-detail','${s.id}')">${esc(s.uid || s.name || 'sample')}</a>${flRecordLockHtml(_projectOfRecord(s))}`
              : `<span style="color:var(--text-muted)">${_invGoneLabel('sample', m.sampleId)}</span>`;
          })()
        : '';
    return `<tr>
      <td style="padding:6px 10px;font-size:11.5px;color:var(--text-muted);white-space:nowrap">${esc(flLocalDay(m.at))}</td>
      <td style="padding:6px 10px"><span class="badge" style="${reasonStyle[m.reason] || reasonStyle.correction};font-size:10.5px" title="${esc(m.reason || '')}">${esc(_movReasonLabel(m.reason))}</span></td>
      <td style="padding:6px 10px;font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap;color:${m.delta > 0 ? 'var(--dk-green-fg, #15803d)' : 'var(--dk-red-fg, #991b1b)'}">${_ingQty(ing, m.delta, m.unit, { sign: true })}</td>
      <td style="padding:6px 10px;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--text-muted)">${_bal.has(m.id) ? _ingQty(ing, _bal.get(m.id)) : '—'}</td>
      <td style="padding:6px 10px;font-size:12px">${sourceLink}</td>
      <td style="padding:6px 10px;font-size:12px;color:var(--text-muted)" title="${esc(m.note || '')}">${esc(flArrowText(String(m.note || '').replace(/\s*·?\s*movement-id:[\w-]+\s*·?/g, ' · ').replace(/^\s*·\s*|\s*·\s*$/g, '').trim()))}</td>
      <td style="padding:6px 10px;font-size:11.5px;color:var(--text-muted);white-space:nowrap"${_movActorName(m) !== (m.actor || '') ? ` title="${esc(m.actor || '')}"` : ''}>${esc(_movActorName(m))}</td>
    </tr>`;
  }).join('');
  // Footer toggle: "Show all N" when collapsed, "Show 10" when expanded.
  // Only renders when there's actually something hidden OR something to
  // re-collapse (i.e. expanded past the default).
  const footerToggle = (hidden > 0 || showAll)
    ? `<div style="padding:8px 14px;border-top:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;font-size:11.5px;color:var(--text-muted)">
        <span>${showAll ? `Showing all ${moves.length}` : `Showing ${limit} most recent of ${moves.length}`}</span>
        <button class="btn btn-secondary btn-sm btn-mini" onclick="_stockMovToggleShowAll('${ing.id}')" style="padding:3px 10px">${showAll ? `<span class="fl-tri fl-tri-up"></span> Show ${_STOCK_MOV_DEFAULT_LIMIT}` : `<span class="fl-tri fl-tri-down"></span> Show all ${moves.length}`}</button>
      </div>`
    : '';

  const _movArrow = c => _movSort.col === c ? (_movSort.dir > 0 ? ' ▲' : ' ▼') : '';
  const _movTh = (t) => `<th style="text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);font-weight:600">${t}</th>`;
  const _movSTh = (col, t, tip) => `<th style="text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);font-weight:600;cursor:pointer;user-select:none"${tip ? ` title="${esc(tip)}"` : ''} onclick="event.stopPropagation();_ingMovSortClick('${ing.id}','${col}')">${t}${_movArrow(col)}</th>`;
  return `<div class="card" id="ing-mov-card" style="margin-top:16px">
    <div class="card-header" style="display:flex;align-items:center;justify-content:space-between">
      <h2 style="display:flex;align-items:center;gap:6px;cursor:pointer;user-select:none" onclick="_stockMovToggleCard()" title="Click to collapse this card">
        <span style="font-size:12px;color:var(--text-muted);font-weight:400"><span class="fl-tri fl-tri-down"></span></span>
        Stock movements
        <span style="font-size:12px;color:var(--text-muted);font-weight:400">${moves.length}</span>
      </h2>
    </div>
    <div class="card-body" style="padding:0">
      <table style="width:100%;border-collapse:collapse">
        <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)">
          ${_movSTh('when', 'When')}${_movSTh('reason', 'Reason')}${_movSTh('delta', 'Change')}${_movTh('<span title="On hand right after this movement">Balance</span>')}${_movTh('<span title="The batch or sample that drove this movement (the Lots card’s Source column is the supplier)">Reference</span>')}${_movTh('Note')}${_movTh('By')}
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      ${footerToggle}
    </div>
  </div>`;
}

// Sort the ingredient Stock movements card. Re-renders just the card (outerHTML
// swap) so page scroll + the card's expand state hold.
function _ingMovSortClick(ingId, col) {
  const cur = _ingMovSort[ingId] || { col: 'when', dir: -1 };
  if (cur.col === col) cur.dir = -cur.dir;
  else { cur.col = col; cur.dir = (col === 'reason') ? 1 : -1; }
  _ingMovSort[ingId] = cur;
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  const card = document.getElementById('ing-mov-card');
  if (ing && card) card.outerHTML = inventoryMovementsCardHtml(ing);
}

// ====== Tier 3 — lots (Pro: capture + traceability) ============
// Gating: the whole lots feature is Pro (hasFeature('inventory.lots')). The
// card still renders read-only if a downgraded user already has lots, so their
// data is never hidden — but Receive/Delete actions require Pro.
function _lotsFeatureOn() {
  return typeof hasFeature !== 'function' || hasFeature('inventory.lots');
}

// Expiry/depleted badge for a lot row, using the pure lotStatus() helper.
function _lotBadgeHtml(lot) {
  if (typeof lotStatus !== 'function') return '';
  const s = lotStatus(lot, Date.now());
  // Disposed = end of life (written off, kept on record): outranks everything.
  if (lot.status === 'disposed') return `<span class="badge" style="background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569);font-size:10px;border:1px solid var(--dk-line, #cbd5e1)" title="Disposed ${esc(_lotLocalDay(lot.disposedAt))}${lot.disposeReason ? ' · ' + esc(lot.disposeReason) : ''}${lot.disposeNote ? ': ' + esc(lot.disposeNote) : ''}">disposed${lot.disposeReason ? ' · ' + esc(lot.disposeReason.toLowerCase()) : ''}</span>`;
  // A hold/quarantine/rejection is a QA state — surface it above depletion/expiry.
  // No PRO pill on a status badge: that pill means "locked, upgrade", and only
  // Pro users can see lots at all, so it read as a stray "PRO On hold".
  if (lot.status === 'hold') return `<span class="badge" style="background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #92400e);font-size:10px;border:1px solid var(--dk-amber-line, #fcd34d)" title="On hold, blocked from consumption${lot.holdReason ? ': ' + esc(lot.holdReason) : ''}">On hold</span>`;
  if (lot.status === 'quarantine' || lot.status === 'rejected') return `<span class="badge" style="background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b);font-size:10px">${esc(lot.status)}</span>`;
  if (s.depleted) return `<span class="badge" style="background:var(--dk-raised, #f1f5f9);color:var(--dk-text-3, #475569);font-size:10px">depleted</span>`;
  if (lot.status && lot.status !== 'active') return `<span class="badge" style="background:var(--dk-yellow-bg2, #fef9c3);color:var(--dk-amber-fg, #854d0e);font-size:10px">${esc(lot.status)}</span>`;
  if (s.expired) return `<span class="badge" style="background:var(--dk-red-bg2, #fee2e2);color:var(--dk-red-fg, #991b1b);font-size:10px" title="Expired ${esc(lot.expiryDate || '')}">expired</span>`;
  if (s.expiringSoon) return `<span class="badge" style="background:var(--dk-orange-bg2, #ffedd5);color:var(--dk-orange-fg, #9a3412);font-size:10px" title="Expires ${esc(lot.expiryDate || '')}">expires in ${s.daysToExpiry}d</span>`;
  return '';
}

// Lots card on the ingredient detail — one row per lot with remaining/received,
// received date, expiry badge, supplier, and a per-lot "Used in" forward trace.
const _ingLotSort = {};   // per ingredient.id: { col, dir }
function inventoryLotsCardHtml(ing, editing = true) {
  if (!ing) return '';
  const lots = (typeof getLotsForIngredient === 'function' ? getLotsForIngredient(ing.id) : (db.lots || []).filter(l => l.ingredientId === ing.id)).slice();
  const featureOn = _lotsFeatureOn();
  // Hide entirely for Free users who have no lots — no clutter, no teaser noise.
  if (!featureOn && !lots.length) return '';

  // In view mode too, like Hold / Release / + Sample (dogfood 15 Dec: receiving a delivery is a daily step; the role
  // gate in the dialog still applies). The Free teaser stays behind Edit Inventory.
  const receiveBtn = !(editing || _invStockOnlyRole() || featureOn)
    ? ''
    : (featureOn
      ? `<button class="btn btn-primary btn-sm" onclick="openReceiveLotModal('${ing.id}')" title="Record a received lot — supplier, cost, expiry, CoA — the traceable way to add stock">⊕ Receive lot</button>`
      : `<button class="btn btn-secondary btn-sm" onclick="proUpsell('inventory.lots')" title="Lot tracking is a Pro feature"><span class="fl-pro" aria-hidden="true"></span> Receive lot</button>`);

  if (!lots.length) {
    return `<div class="card" style="margin-top:16px">
      <div class="card-header" style="display:flex;justify-content:space-between;align-items:center">
        <h2>Lots</h2>
        ${receiveBtn}
      </div>
      <div class="card-body"><div style="font-size:12px;color:var(--text-muted);line-height:1.5">No lots yet. ${(receiveBtn || (Array.isArray(window.flMyCaps) && !window.flMyCaps.includes('inventory.move'))) ? '' : '<strong>Edit Inventory</strong>, then '}<strong>Receive lot</strong> records a supplier/internal lot with its own remaining balance, so you can answer “which lot did I use in that batch?”.</div></div>
    </div>`;
  }

  const totalRemaining = (typeof lotOnHand === 'function') ? lotOnHand(lots) : null;
  // Lot costing (Phase 3 Slice 4): per-lot remaining value + total, in display ccy.
  const _lotCcy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  // Sortable: default newest received first. Value sorts on the display-ccy value.
  const _lotSort = _ingLotSort[ing.id] || { col: 'received', dir: -1 };
  const _numOr = v => (v == null || !isFinite(v)) ? -Infinity : v;
  lots.sort((a, b) => {
    let r = 0;
    switch (_lotSort.col) {
      case 'lot': r = String(a.lotNumber || a.uid || '').localeCompare(String(b.lotNumber || b.uid || '')); break;
      case 'remaining': r = _numOr(parseFloat(a.qtyRemaining)) - _numOr(parseFloat(b.qtyRemaining)); break;
      case 'expiry': r = (Date.parse(a.expiryDate) || Infinity) - (Date.parse(b.expiryDate) || Infinity); break;
      case 'purity': r = _numOr(parseFloat(a.purity)) - _numOr(parseFloat(b.purity)); break;
      case 'supplier': r = String(a.supplier || '').localeCompare(String(b.supplier || '')); break;
      case 'value': r = _numOr(_lotValueInDisplayCcy(a, _lotCcy)) - _numOr(_lotValueInDisplayCcy(b, _lotCcy)); break;
      default: r = (Date.parse(a.receivedDate) || 0) - (Date.parse(b.receivedDate) || 0);
    }
    if (r === 0) r = (Date.parse(a.receivedDate) || 0) - (Date.parse(b.receivedDate) || 0);
    return r * _lotSort.dir;
  });
  const _lotAnyCost = !(typeof flCostHidden === 'function' && flCostHidden()) && lots.some(l => l.unitCost != null && isFinite(parseFloat(l.unitCost)));   // 0267
  const _lotTotalValue = lots.reduce((s, l) => { const v = _lotValueInDisplayCcy(l, _lotCcy); return v != null ? s + v : s; }, 0);
  const _fmtMoney = (amt, ccy) => (typeof formatMoney === 'function') ? formatMoney(amt, ccy) : (ccy + ' ' + (+amt).toFixed(2));
  const rows = lots.map(lot => {
    const consumers = (typeof consumersOfLot === 'function') ? consumersOfLot(db.stockMovements || [], lot.id) : [];
    const writtenOff = (consumers.find(c => c.kind === 'disposed') || {}).qty || 0;
    const rowId = 'ilot-' + lot.id;
    // "(qty)" = how much of THIS lot that batch/sample drew, in the tab's unit.
    const drew = (q) => `<span title="Drawn from this lot" style="color:var(--text-muted)">(${_ingQty(ing, q, lot.unit, { plain: true })})</span>`;
    // Used in, compact (25g): a count and total, the three largest draws, the rest behind
    // "+N more", deleted batches / samples folded into one entry. It was a run-on list of
    // every draw with six decimals.
    const live = [], gone = { n: 0, qty: 0 }, other = [];
    consumers.forEach(c => {
      if (c.kind === 'batch' || c.kind === 'sample') {
        const rec = (c.kind === 'batch' ? db.batches : db.samples || []).find(x => x.id === c.id);
        if (!rec) { gone.n++; gone.qty += (+c.qty || 0); return; }
        const open = c.kind === 'batch' ? `_ingLotOpenStock('${ing.id}','${rowId}','${rec.id}')` : `_ingLotOpenSample('${ing.id}','${rowId}','${rec.id}')`;
        live.push({ qty: +c.qty || 0, kind: c.kind, html: `<a style="color:var(--primary);cursor:pointer" onclick="${open}" title="Open this ${c.kind}${c.kind === 'batch' ? "'s Stock tab" : ''}">${esc(rec.uid || rec.name || c.kind)}</a>${flRecordLockHtml(_projectOfRecord(rec))} ${drew(c.qty)}` });
      } else if (c.kind === 'disposed') {
        // Partial write-offs on a live lot can be put back (build 33q).
        other.push(featureOn && editing && lot.status !== 'disposed'
          ? `<a style="color:var(--dk-red-fg, #991b1b);cursor:pointer" onclick="restoreWriteOffUI('${lot.id}','${ing.id}')" title="Written off (disposed), not used. Click to restore some or all of it">disposed</a> ${drew(c.qty)}`
          : `<span style="color:var(--dk-red-fg, #991b1b)" title="Written off (disposed), not used">disposed</span> ${drew(c.qty)}`);
      } else if (c.kind === 'restricted') {
        other.push(`<span style="color:var(--text-muted)" title="Batches and samples of a restricted project you aren\u2019t on: only the total shows">${flLockHtml('Batches and samples of a restricted project you aren\u2019t on: only the total shows', true)}restricted work</span> ${drew(c.qty)}`);
      } else other.push(`other ${drew(c.qty)}`);
    });
    live.sort((a, b) => b.qty - a.qty);
    const nB = live.filter(x => x.kind === 'batch').length, nS = live.length - nB;
    const usedTot = live.reduce((t, x) => t + x.qty, 0);
    const sumBits = [nB ? `${nB} batch${nB === 1 ? '' : 'es'}` : '', nS ? `${nS} sample${nS === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
    const top = live.slice(0, 3).map(x => x.html), rest = live.slice(3).map(x => x.html);
    const usedIn = (live.length || gone.n || other.length) ? `<div class="lot-usedin">
        ${live.length ? `<div class="lot-usedin-sum">${sumBits} · ${_ingQty(ing, usedTot, lot.unit, { plain: true })}</div>` : ''}
        ${top.join(', ')}${rest.length ? `<span class="lot-usedin-rest" hidden>, ${rest.join(', ')}</span> <a class="lot-usedin-more" onclick="event.stopPropagation();const r=this.previousElementSibling;r.hidden=!r.hidden;this.textContent=r.hidden?'+${rest.length} more':'show less'">+${rest.length} more</a>` : ''}
        ${gone.n ? `<div class="lot-usedin-gone">${gone.n} deleted batch${gone.n === 1 ? '' : 'es'} / sample${gone.n === 1 ? '' : 's'} · ${_ingQty(ing, gone.qty, lot.unit, { plain: true })}</div>` : ''}
        ${other.length ? `<div>${other.join(', ')}</div>` : ''}
      </div>` : '';
    const rem = +(parseFloat(lot.qtyRemaining) || 0).toFixed(4);
    const recd = +(parseFloat(lot.qtyReceived) || 0).toFixed(4);
    // CoA chip — a lot links its Certificate of Analysis via coaDocId (the doc
    // lives on the ingredient). Show a clickable chip when linked so you can
    // open the CoA straight from the lot row.
    const coaDoc = lot.coaDocId ? (ing.documents || []).find(d => d.id === lot.coaDocId) : null;
    // Linked CoA in Trash (36g): say so, with the way back, instead of no chip.
    const coaTrashed = !coaDoc && typeof lotTrashedCoa === 'function' ? lotTrashedCoa(lot, ing) : null;
    const coaChip = coaTrashed
      ? `<span style="font-size:10px;color:var(--text-muted)" title="${esc(coaTrashed.filename || 'CoA')} is in Trash">CoA (in Trash)${(typeof _flCanRestore !== 'function' || _flCanRestore()) ? ` · <a style="color:var(--primary);cursor:pointer" onclick="event.stopPropagation();_lotRestoreCoa('${ing.id}','${escJsAttr(coaTrashed.id)}')">Restore</a>` : ''}</span>`
      : coaDoc
      ? `<a onclick="_lotOpenCoa('${ing.id}','${coaDoc.id}')" title="Open CoA: ${esc(coaDoc.filename || 'document')}" style="cursor:pointer;display:inline-flex;align-items:center;gap:3px;font-size:10px;font-weight:600;letter-spacing:.03em;color:var(--primary);background:var(--primary-soft,rgba(37,99,235,.08));border-radius:4px;padding:1px 6px;margin-left:6px;vertical-align:middle;line-height:1.5;text-decoration:none">CoA</a>`
      : '';
    // "Trace" (recall / forward-trace report) is available in read AND edit mode
    // — you shouldn't have to enter edit mode to run a recall. Adjust/delete stay
    // edit-only. All Pro (the card itself is gated).
    const traceBtn = featureOn
      ? `<button class="btn btn-secondary btn-sm btn-mini" onclick="openReportModal('lot','${lot.id}')" title="Generate a Recall / trace report (printable PDF) — where this lot's material went" style="padding:2px 8px"><img class="svg-icon" src="icns-svg/actions/report.svg?v=2a4ccf44a0" alt=""> Trace</button>`
      : '';
    // A lot is a physical container — print a barcode/QR label for it. Scanning
    // opens this ingredient's Inventory tab and flashes the lot row. Read-mode too.
    const labelBtn = featureOn
      ? `<button class="btn btn-secondary btn-sm btn-mini btn-icon" onclick="openLabelPrintModal('lot',['${lot.id}'])" title="Print a barcode / QR label for this lot" style="padding:2px 8px">${typeof ICON !== 'undefined' ? ICON.barcode : 'Label'}</button>`
      : '';
    const held = lot.status === 'hold';
    const disposed = lot.status === 'disposed';
    const holdBtn = (featureOn && !disposed)   // 20 Nov: no longer behind Edit Inventory (a QC hold is a daily step; the role gate still applies)
      ? (held
        ? `<button class="btn btn-secondary btn-sm btn-mini" onclick="releaseLotUI('${lot.id}','${ing.id}')" title="Release this lot back to available stock" style="padding:2px 8px">Release</button>`
        : `<button class="btn btn-secondary btn-sm btn-mini" onclick="holdLotUI('${lot.id}','${ing.id}')" title="Put this lot on hold — blocks it from being auto-consumed by new batches/samples (QC / recall). Existing usage is unaffected." style="padding:2px 8px">Hold</button>`)
      : '';
    // Dispose (write-off, lot kept on record) sits between Hold and Adjust; a
    // disposed lot offers only Restore (and Delete, to trash the record).
    const disposeBtn = (featureOn && editing)
      ? (disposed
        ? `<button class="btn btn-secondary btn-sm btn-mini" onclick="restoreDisposedLotUI('${lot.id}','${ing.id}')" title="Undo the disposal: put the written-off quantity back in stock" style="padding:2px 8px">Restore</button>`
        : `<button class="btn btn-secondary btn-sm btn-mini" onclick="disposeLotUI('${lot.id}','${ing.id}')" title="Dispose of this lot (expired, damaged, contaminated…): writes off what's left, keeps the lot on record" style="padding:2px 8px">Dispose</button>`
          // A live lot with partial write-offs gets Restore too (build 33t), so
          // the undo isn't only behind the "disposed" link in Used in.
          + (writtenOff > 0 ? `<button class="btn btn-secondary btn-sm btn-mini" onclick="restoreWriteOffUI('${lot.id}','${ing.id}')" title="Put back some or all of the ${esc(String(+(+writtenOff).toFixed(4)))} ${esc(lot.unit || '')} written off" style="padding:2px 8px">Restore</button>` : ''))
      : '';
    // A held lot whose QC failed: Dispose is the likely next step, so it shows without Edit Inventory (21 Nov).
    const failDisposeBtn = (featureOn && !editing && held && _lotQcFailed(lot.id).length)
      ? `<button class="btn btn-secondary btn-sm btn-mini" onclick="disposeLotUI('${lot.id}','${ing.id}')" title="Its QC is out of spec: write off what's left, the lot stays on record" style="padding:2px 8px">Dispose</button>`
      : '';
    const editBtns = (featureOn && editing)
      ? `${disposeBtn}${disposed ? '' : `<button class="btn btn-secondary btn-sm btn-mini" onclick="openLotAdjustModal('${lot.id}','${ing.id}')" title="Adjust quantity or edit details" style="padding:2px 8px">Adjust</button>`}
         <button class="btn btn-secondary btn-sm btn-mini" onclick="deleteLotUI('${lot.id}','${ing.id}')" title="Delete lot (to trash)" style="padding:2px 8px">Delete</button>`
      : '';
    // Incoming QC (20 Nov): a sample taken from this lot, tested like any other sample.
    const qcBtn = (featureOn && !disposed && typeof openSampleModal === 'function')
      ? `<button class="btn btn-secondary btn-sm btn-mini" onclick="openSampleModal(null,null,null,{lotId:'${lot.id}',ingredientId:'${ing.id}'})" title="Take a sample of this lot for incoming QC. Its test reports show here." style="padding:2px 8px">+ Sample</button>`
      : '';
    const rowActions = (traceBtn || labelBtn || editBtns || holdBtn || qcBtn)
      ? `<div style="display:flex;gap:4px;justify-content:flex-end">${labelBtn}${traceBtn}${qcBtn}${holdBtn}${failDisposeBtn}${editBtns}</div>`
      : '';
    // Select box for bulk label printing. Only rendered when labels are available
    // at all (Pro), so the column can't appear as a dead control on Free.
    const chkCell = featureOn
      ? `<td style="padding:6px 4px 6px 10px;width:26px"><input type="checkbox" class="lot-chk" value="${esc(lot.id)}" onchange="_lotChkSync()" title="Select for bulk label printing" style="width:14px;height:14px;accent-color:var(--primary);cursor:pointer" /></td>`
      : '';
    return `<tr data-row-id="${rowId}" style="border-bottom:1px solid var(--border)">
      ${chkCell}
      <td style="padding:6px 10px;font-weight:600"><span style="white-space:nowrap">${esc(lot.lotNumber || lot.uid)}</span> ${_lotBadgeHtml(lot)}${coaChip}${_lotQcHtml(lot)}${lot.location && typeof flLocLinkHtml === 'function' ? `<div style="font-size:11.5px;font-weight:400;margin-top:2px">${flLocLinkHtml(lot.location)}</div>` : ''}</td>
      <td style="padding:6px 10px;font-variant-numeric:tabular-nums;white-space:nowrap"><strong>${_ingQty(ing, rem, lot.unit)}</strong> <span style="color:var(--text-muted)">of ${_ingQty(ing, recd, lot.unit, { plain: true })}</span>${recd > 0 ? (() => { const f = Math.max(0, Math.min(1, rem / recd)); return `<div class="lot-fill${f < .2 ? ' is-low' : ''}" title="${Math.round(f * 100)}% left"><span style="width:${(f * 100).toFixed(1)}%"></span></div>`; })() : ''}</td>
      <td style="padding:6px 10px;font-size:11.5px;color:var(--text-muted);white-space:nowrap">${esc(flLocalDay(lot.receivedDate))}</td>
      <td style="padding:6px 10px;font-size:11.5px;color:var(--text-muted);white-space:nowrap">${esc(flLocalDay(lot.expiryDate) || '—')}</td>
      <td style="padding:6px 10px;font-size:12px;color:var(--text-muted);font-variant-numeric:tabular-nums;white-space:nowrap">${(lot.purity != null && isFinite(parseFloat(lot.purity))) ? esc(String(+parseFloat(lot.purity)) + '%') : '<span style="color:var(--text-muted)">—</span>'}</td>
      <td style="padding:6px 10px;font-size:12px;color:var(--text-muted)">${(() => {
        const s = (typeof resolveLotSource === 'function') ? resolveLotSource(lot, ing) : null;
        if (s) return (typeof sourceLabelHtml === 'function' ? sourceLabelHtml(s) : esc(s.supplier)) || '—';
        return lot.supplier ? (typeof supplierLinkHtml === 'function' ? supplierLinkHtml(lot.supplier, lot.supplierId) : esc(lot.supplier)) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
      })()}</td>
      <td class="fl-cost" style="padding:6px 10px;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap">${(() => {
        const val = _lotValueInDisplayCcy(lot, _lotCcy);
        if (val == null) return '<span style="color:var(--text-muted)">—</span>';
        const uc = parseFloat(lot.unitCost);
        return `<strong>${esc(_fmtMoney(val, _lotCcy))}</strong>${isFinite(uc) ? `<div style="font-size:10.5px;color:var(--text-muted)">${esc(_fmtMoney(uc, lot.unitCostCcy || _lotCcy))}/${esc(lot.unit || '')}</div>` : ''}`;
      })()}</td>
      <td style="padding:6px 10px;font-size:12px;min-width:190px">${usedIn || '<span style="color:var(--text-muted)">—</span>'}</td>
      <td style="padding:6px 10px;text-align:right;white-space:nowrap">${rowActions}</td>
    </tr>`;
  }).join('');

  const th = (t, tip) => `<th style="text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);font-weight:600"${tip ? ` title="${esc(tip)}"` : ''}>${t}</th>`;
  const _lotArrow = c => _lotSort.col === c ? (_lotSort.dir > 0 ? ' ▲' : ' ▼') : '';
  const sth = (col, t, tip) => `<th style="text-align:left;padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);font-weight:600;cursor:pointer;user-select:none"${tip ? ` title="${esc(tip)}"` : ''} onclick="_ingLotSortClick('${ing.id}','${col}')">${t}${_lotArrow(col)}</th>`;
  // Workspace-level auto-consume strategy: how batch/sample consumption draws
  // from these lots. Shown wherever lots live; edits the shared db.lotStrategy.
  const _strat = (typeof _lotStrategy === 'function') ? _lotStrategy() : 'fefo';
  // Bulk labels. Receiving a shipment lands several lots at once, and the per-row
  // button made that N trips through the print dialog. Acts on the checked rows,
  // or on every lot shown when nothing is checked — the button text says which.
  const labelsBtn = featureOn
    ? `<button class="btn btn-secondary btn-sm btn-mini" id="lot-labels-btn" onclick="invPrintLotLabels()"
        title="Print barcode / QR labels for the selected lots (or every lot shown when none are selected)"
        style="padding:3px 9px">${typeof ICON !== 'undefined' ? ICON.barcode : ''} Labels (all ${lots.length})</button>`
    : '';
  const stratSel = (featureOn && editing)
    ? `<select onchange="setLotStrategy(this.value)" title="How batches and samples draw from lots. FEFO: first to expire. FIFO: first received. Off: total stock only." style="width:auto;padding:3px 8px;border:1px solid var(--border);border-radius:6px;font-size:12px;color:var(--text)">
        <option value="fefo"${_strat === 'fefo' ? ' selected' : ''}>Auto-consume: FEFO</option>
        <option value="fifo"${_strat === 'fifo' ? ' selected' : ''}>Auto-consume: FIFO</option>
        <option value="off"${_strat === 'off' ? ' selected' : ''}>Auto-consume: Off</option>
      </select>`
    : '';
  return `<div class="card" id="ing-lots-card" style="margin-top:16px">
    <div class="card-header" style="display:flex;justify-content:space-between;align-items:center">
      <h2 style="display:flex;align-items:center;gap:8px">Lots <span style="font-size:12px;color:var(--text-muted);font-weight:400">${lots.length}</span>${totalRemaining != null ? `<span style="font-size:12px;color:var(--text-muted);font-weight:400">· ${_ingQty(ing, totalRemaining, ing.stockUnit || lots[0].unit, { plain: true })} ${(typeof _heldQty === 'function' && _heldQty(ing, ing.stockUnit || lots[0].unit) > 0) ? `usable</span><span style="font-size:12px;color:var(--dk-amber-fg, #b45309);font-weight:400">· ${_ingQty(ing, _heldQty(ing, ing.stockUnit || lots[0].unit), ing.stockUnit || lots[0].unit, { plain: true })} on hold</span>` : 'in lots</span>'}` : ''}${_lotAnyCost ? `<span style="font-size:12px;color:var(--text-muted);font-weight:400">· ${esc(_fmtMoney(_lotTotalValue, _lotCcy))} value</span>` : ''}</h2>
      <div style="display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;align-items:center">${_ingInvUnitPicker(ing)}${stratSel}${labelsBtn}${receiveBtn}</div>
    </div>
    <div class="card-body" style="padding:0;overflow-x:auto">
      <table style="width:100%;min-width:860px;border-collapse:collapse">
        <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)">
          ${featureOn ? `<th style="padding:7px 4px 7px 10px;width:26px"><input type="checkbox" id="lot-chk-all" onchange="_lotChkAll(this.checked)" title="Select all lots shown" style="width:14px;height:14px;accent-color:var(--primary);cursor:pointer" /></th>` : ''}
          ${sth('lot', 'Lot')}${sth('remaining', 'Remaining', 'Remaining / received')}${sth('received', 'Received')}${sth('expiry', 'Expiry')}${sth('purity', 'Purity', 'Assay / % active for this received batch (from its CoA)')}${sth('supplier', 'Source', 'The approved supplier / manufacturer this lot came from')}${sth('value', 'Value', 'Remaining × unit cost, in your display currency').replace('<th ', '<th class="fl-cost" ')}${th('Used in', 'Batches / samples that drew from this lot')}${th('')}
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  </div>`;
}

// ── Bulk lot label printing ────────────────────────────────────────────────
// Scoped to #ing-lots-card, so these keep working if a second lots table ever
// renders elsewhere on the page.
function _lotChkBoxes() {
  return [...document.querySelectorAll('#ing-lots-card .lot-chk')];
}
// Reflect the selection in the header checkbox (including the indeterminate
// middle state) and in the button, so the user can see what Print will act on
// before they open the dialog.
function _lotChkSync() {
  const boxes = _lotChkBoxes();
  const sel = boxes.filter(b => b.checked).length;
  const all = document.getElementById('lot-chk-all');
  if (all) { all.checked = sel > 0 && sel === boxes.length; all.indeterminate = sel > 0 && sel < boxes.length; }
  const btn = document.getElementById('lot-labels-btn');
  if (btn) {
    const icon = (typeof ICON !== 'undefined' ? ICON.barcode : '');
    btn.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.b6f6dc99d4", { defaultValue: "{{p0}} Labels ({{p1}})", p0: icon, p1: sel ? sel : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.d1e7c65f5d", { defaultValue: "all {{p0}}", p0: boxes.length }) : ('all ' + boxes.length)) }) : (`${icon} Labels (${sel ? sel : 'all ' + boxes.length})`));
  }
}
function _lotChkAll(on) {
  _lotChkBoxes().forEach(b => { b.checked = !!on; });
  _lotChkSync();
}
function invPrintLotLabels() {
  const boxes = _lotChkBoxes();
  const sel = boxes.filter(b => b.checked).map(b => b.value);
  const ids = sel.length ? sel : boxes.map(b => b.value);
  if (!ids.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.0329f76490", { defaultValue: "No lots to label." }) : ('No lots to label.'))); return; }
  if (typeof openLabelPrintModal === 'function') openLabelPrintModal('lot', ids);
}

// Open a consumer (batch → its Stock tab; sample → detail) from a lot's "Used in"
// cell, remembering which lot row to flash when the user comes back to the
// ingredient (renderIngredientDetail replays it). Amber flash = "here's where you
// were," distinct from the blue new-row flash.
let _ingReturnFlash = null;
// A movement's batch or sample that isn't on this device: in Trash it was deleted; otherwise it
// belongs to a restricted project this person can't see (Team walls), and nothing more is said.
function _invGoneLabel(type, id) {
  const trashed = (db.trash || []).some(e => e && ((e.type === type && e.item && e.item.id === id) || (e.children || []).some(c => c && c.type === type && c.item && c.item.id === id)));
  return trashed ? `(${type} deleted)` : `(${type} not available)`;
}
function _ingLotOpenStock(ingId, rowId, batchId) {
  _ingReturnFlash = { ingId, rowId };
  if (typeof _openBatchStock === 'function') _openBatchStock(batchId);
  else if (typeof navigate === 'function') navigate('batch-detail', batchId);
}
function _ingLotOpenSample(ingId, rowId, sampleId) {
  _ingReturnFlash = { ingId, rowId };
  if (typeof navigate === 'function') navigate('sample-detail', sampleId);
}
// Called at the end of renderIngredientDetail: if we returned to the ingredient we
// left from, flash the lot row (amber) once.
function _ingConsumeReturnFlash(ingId) {
  if (!_ingReturnFlash || _ingReturnFlash.ingId !== ingId) return;
  const rowId = _ingReturnFlash.rowId;
  _ingReturnFlash = null;
  if (typeof flashNewRow === 'function' && typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => flashNewRow(rowId, 'fl-row-flash-amber'));
  }
}

// Sort the ingredient Lots card: same column toggles direction, a new column
// starts ascending for text (lot/supplier) else descending. Re-renders just the
// card (outerHTML swap) so the rest of the page holds.
function _ingLotSortClick(ingId, col) {
  const cur = _ingLotSort[ingId] || { col: 'received', dir: -1 };
  if (cur.col === col) cur.dir = -cur.dir;
  else { cur.col = col; cur.dir = (col === 'lot' || col === 'supplier') ? 1 : -1; }
  _ingLotSort[ingId] = cur;
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  const card = document.getElementById('ing-lots-card');
  if (ing && card) card.outerHTML = inventoryLotsCardHtml(ing, !!(typeof _ingTabEditing !== 'undefined' && _ingTabEditing && _ingTabEditing.inventory));
}

// Receive-a-lot modal. Optionally link a CoA document and auto-fill its lot #/
// received/expiry. Calls receiveLot() (creates the lot + a +qty receive movement
// carrying lotId, so stockOnHand and the lot's balance both update).
// Currency <option>s for a lot's unit-cost picker (mirrors the ingredient cost
// currency list). `selected` marks the current/default currency.
function _lotCcyOptions(selected) {
  const list = (typeof COST_CURRENCIES !== 'undefined' && Array.isArray(COST_CURRENCIES)) ? COST_CURRENCIES : [{ code: 'USD' }];
  return list.map(c => `<option value="${c.code}"${c.code === selected ? ' selected' : ''}>${c.code}</option>`).join('');
}

// Receive-lot: reveal the free-text one-off Supplier field only when "Other /
// not listed" is chosen in the approved-source picker (else the source supplies it).
// What a typed supplier name on the Receive-lot form resolves to, in order:
// an approved source of THIS ingredient (by supplier or manufacturer name), else
// a supplier record (Inventory › Suppliers), else nothing (a new record on save).
function _lotTypedSupplierMatch(ing, name) {
  const nz = v => (typeof _supNorm === 'function') ? _supNorm(v) : String(v || '').trim().toLowerCase();
  const k = nz(name);
  if (!k) return null;
  const src = (typeof ingSources === 'function') ? ingSources(ing).find(s => s && (nz(s.supplier) === k || nz(s.manufacturer) === k)) : null;
  if (src) return { source: src };
  const rec = (typeof supplierByName === 'function') ? supplierByName(name) : null;
  return rec ? { record: rec } : null;
}
function _lotSupplierHint(ingId) {
  const el = document.getElementById('lot-supplier'), out = document.getElementById('lot-supplier-hint');
  if (!el || !out) return;
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  const nm = (el.value || '').trim();
  if (!nm || !ing) { out.innerHTML = ''; return; }
  const m = _lotTypedSupplierMatch(ing, nm);
  if (m && m.source) { out.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.033b2fd37f", { defaultValue: "<span style=\"color:var(--dk-green-fg, #15803d)\">✓ Matches approved source <strong>{{p0}}</strong> ({{p1}}) — the lot will link to it</span>", p0: esc((typeof sourceLabel === 'function' ? sourceLabel(m.source) : m.source.supplier) || ''), p1: esc(m.source.status || 'qualified') }) : (`<span style="color:var(--dk-green-fg, #15803d)">✓ Matches approved source <strong>${esc((typeof sourceLabel === 'function' ? sourceLabel(m.source) : m.source.supplier) || '')}</strong> (${esc(m.source.status || 'qualified')}) — the lot will link to it</span>`)); return; }
  // Supplier record exact match, "did you mean", or new (shared, build 33d).
  out.innerHTML = (typeof _inventoryFeatureOn !== 'function' || _inventoryFeatureOn()) && typeof supplierNameHintHtml === 'function'
    ? supplierNameHintHtml(nm, 'lot-supplier', { newText: '＋ New supplier, added on save. Not an approved source yet.' })
    : '';
}
// Lot purity must be a real % (build 33f): blank is fine (falls back to the
// ingredient's nominal); 0 or below, or above 100, is refused.
function _lotPurityError(raw) {
  if (raw == null || String(raw).trim() === '') return '';
  const p = parseFloat(raw);
  return (!isFinite(p) || p <= 0 || p > 100) ? 'Purity must be more than 0 and at most 100%.' : '';
}
// Live assay-vs-nominal note under the Receive-lot purity field.
function _lotPurityHint(ingId) {
  const el = document.getElementById('lot-purity'), out = document.getElementById('lot-purity-hint');
  if (!el || !out) return;
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  const lp = parseFloat(el.value), nom = ing ? parseFloat(ing.purity) : NaN;
  if (!isFinite(lp) || !(lp > 0)) { out.innerHTML = ''; return; }
  // No nominal: while this lot is the next one drawn, its purity grosses up every weigh-out (effectivePurity). Say by
  // how much: a 68.5% entered on "SLES (70%)", whose amounts already mean the solution, added 46% (supplier-swap sim).
  if (!(isFinite(nom) && nom > 0 && nom < 100)) {
    if (!(lp < 100)) { out.innerHTML = ''; return; }
    // One decimal under 10% (dogfood 17 Dec, round 10: a 99.7% lot read "grossed up by 0%").
    const _u = (100 / lp - 1) * 100, up = _u < 10 ? (Math.round(_u * 10) / 10) : Math.round(_u);
    out.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.5bf5fe9eb0", { defaultValue: "<span style=\"color:var(--dk-amber-fg, #b45309)\">No nominal purity on this ingredient: while this lot is drawn first, weigh-outs are grossed up by {{p0}}% (100 ÷ {{p1}}). If the formula amounts already mean the material as supplied, leave Purity blank.</span>", p0: up, p1: esc(String(lp)) }) : (`<span style="color:var(--dk-amber-fg, #b45309)">No nominal purity on this ingredient: while this lot is drawn first, weigh-outs are grossed up by ${up}% (100 ÷ ${esc(String(lp))}). If the formula amounts already mean the material as supplied, leave Purity blank.</span>`));
    return;
  }
  const thr = (typeof PURITY_DEVIATION_WARN !== 'undefined') ? PURITY_DEVIATION_WARN : 1;
  const dev = lp - nom;
  if (Math.abs(dev) < thr) { out.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.8881962fa2", { defaultValue: "<span style=\"color:var(--dk-green-fg, #15803d)\">✓ Within {{p0}}% of the nominal {{p1}}%</span>", p0: thr, p1: +nom }) : (`<span style="color:var(--dk-green-fg, #15803d)">✓ Within ${thr}% of the nominal ${+nom}%</span>`)); return; }
  const f = nom / lp;
  out.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.2afc9c6332", { defaultValue: "<span style=\"color:var(--dk-amber-fg, #b45309)\">⚠ {{p0}}% vs nominal {{p1}}% — weigh-outs use the nominal; batches drawing this lot need {{p2}}{{p3}}% by weight to hit spec (the weigh-out sheet will flag it)</span>", p0: +lp, p1: +nom, p2: f > 1 ? '+' : '', p3: ((f - 1) * 100).toFixed(1) }) : (`<span style="color:var(--dk-amber-fg, #b45309)">⚠ ${+lp}% vs nominal ${+nom}% — weigh-outs use the nominal; batches drawing this lot need ${f > 1 ? '+' : ''}${((f - 1) * 100).toFixed(1)}% by weight to hit spec (the weigh-out sheet will flag it)</span>`));
}
function _lotSourceChange() {
  const sel = document.getElementById('lot-source');
  const row = document.getElementById('lot-supplier-row');
  if (!sel || !row) return;
  const isOther = !sel.value;
  row.hidden = !isOther;
  row.style.display = isOther ? '' : 'none';
  const warn = document.getElementById('lot-source-warn');
  if (warn) warn.style.display = (sel.selectedOptions[0] || {}).dataset?.status === 'disqualified' ? '' : 'none';
  if (sel.dataset.ing) _lotReceiveCostSync(sel.dataset.ing);   // a trial source changes the cost default
}

// Convert a lot's remaining value (its own currency) to the display currency.
// Returns null when the lot has no unit cost or conversion is unavailable.
function _lotValueInDisplayCcy(lot, displayCcy) {
  if (typeof flCostHidden === 'function' && flCostHidden()) return null;   // 0267
  const own = (typeof lotRemainingValue === 'function') ? lotRemainingValue(lot) : null;
  if (own == null) return null;
  const ccy = lot.unitCostCcy || 'USD';
  if (ccy === displayCcy) return own;
  return (typeof convertCurrencySync === 'function') ? convertCurrencySync(own, ccy, displayCcy) : own;
}

// The lot's QC samples, each with how its test reports stand (Pass / Out of spec / no report yet).
function _lotQcSamples(lotId) { return (db.samples || []).filter(x => x && x.lotId === lotId); }
// Supplier-lot sim (21 Nov): the QC samples of a lot whose report is out of spec. Release warns on them, and the
// lot's row offers Dispose beside Release without Edit Inventory.
function _lotQcFailed(lotId) {
  return _lotQcSamples(lotId).filter(x => (db.testResults || []).some(t => t && t.sampleId === x.id
    && typeof _testRollupStatus === 'function' && _testRollupStatus(t.measurements, t.templateId, t) === 'fail'));
}
// Replacement-lot sim (21 Nov): where a lot's incoming QC stands, in one place. The release dialog, the dashboard's
// "lots on hold" line and the lot report all read it. word: '' (no QC sample), 'none' (sampled, no report yet),
// 'open' (some reports in), 'pass', 'fail'. On Team: the reports no reviewer approved, and the ones this person recorded.
function flLotQcState(lotId) {
  const ss = _lotQcSamples(lotId), tests = [], words = [];
  ss.forEach(x => {
    const ts = (db.testResults || []).filter(t => t && t.sampleId === x.id);
    const st = ts.map(t => (typeof _testRollupStatus === 'function') ? _testRollupStatus(t.measurements, t.templateId, t) : '');
    words.push(!ts.length ? 'none' : st.includes('fail') ? 'fail' : st.every(v => v === 'pass') ? 'pass' : 'open');
    ts.forEach(t => tests.push(t));
  });
  const word = !ss.length ? '' : words.includes('fail') ? 'fail' : words.every(w => w === 'pass') ? 'pass' : words.every(w => w === 'none') ? 'none' : 'open';
  const reviewOn = typeof flReviewOn === 'function' && flReviewOn();
  const me = reviewOn && typeof _flRvMe === 'function' ? _flRvMe() : null;
  return { word, samples: ss, tests, reviewOn,
    unapproved: reviewOn ? tests.filter(t => flReviewState(t) !== 'approved') : [],
    mine: me ? tests.filter(t => t._made && (t._made.by === me || t._made.lastBy === me)) : [] };
}
// A few words for a list line: "QC passed, not approved".
function flLotQcShort(lotId) {
  const q = flLotQcState(lotId);
  return q.word === 'fail' ? 'QC out of spec' : q.word === 'none' ? 'QC sample not tested' : q.word === 'open' ? 'QC in progress'
    : q.word !== 'pass' ? '' : !q.reviewOn ? 'QC passed' : q.unapproved.length ? 'QC passed, not approved' : 'QC passed and approved';
}
// A lot's holds and releases, oldest first, read from the trail (the lot itself keeps only the standing hold):
// [{ at, who, what: 'hold' | 'release', note }]. The server's line reads "Updated X · Reason: Put on hold: why",
// this device's "Put lot "X" on hold · reason: "why"".
function flLotHoldHistory(lotId) {
  const out = [];
  (db.auditLog || []).forEach(e => {
    if (!e || e.entityType !== 'lot' || e.entityId !== lotId) return;
    const ch = e.changes || {}, st = Array.isArray(ch.status) ? ch.status : null, sum = String(e.summary || '');
    let what = st ? (st[1] === 'hold' ? 'hold' : st[0] === 'hold' && st[1] === 'active' ? 'release' : '') : '';
    if (!what) what = /^Put lot .* on hold|Reason: Put on hold/.test(sum) ? 'hold' : /^Released lot |Reason: Released from hold/.test(sum) ? 'release' : '';
    if (!what) return;
    let note = (sum.match(/Reason: (?:Put on hold|Released from hold)(?:: (.*))?$/) || [])[1]
      || (sum.match(/· (?:reason|note): "([^"]*)"/) || [])[1] || '';
    if (!note && what === 'hold' && Array.isArray(ch.holdReason)) note = ch.holdReason[1] || '';
    out.push({ at: e.ts || e.at || '', who: e.actorName || e.actor || '', what, note: String(note).replace(/ · signed by .*$/, '').trim(),
      signed: / · signed by /.test(sum) });
  });
  return out.sort((x, y) => String(x.at).localeCompare(String(y.at)));
}
function _lotQcHtml(lot) {
  const ss = _lotQcSamples(lot.id); if (!ss.length) return '';
  return `<div style="margin-top:3px;display:flex;gap:4px;flex-wrap:wrap">${ss.map(x => {
    const ts = (db.testResults || []).filter(t => t.sampleId === x.id);
    const st = ts.map(t => (typeof _testRollupStatus === 'function') ? _testRollupStatus(t.measurements, t.templateId, t) : '');
    const word = !ts.length ? 'no report yet' : st.includes('fail') ? 'out of spec' : st.every(v => v === 'pass') ? 'pass' : 'tested';
    const col = word === 'out of spec' ? 'var(--danger)' : word === 'pass' ? 'var(--success)' : 'var(--text-muted)';
    return `<a onclick="navigate('sample-detail','${x.id}')" style="cursor:pointer;font-size:11px;font-weight:500;white-space:nowrap" title="QC sample of this lot" translate="no">${esc(x.uid || 'sample')}<span style="color:${col}"> · ${word}</span></a>`;
  }).join('')}</div>`;
}
// Lots of an ingredient received in the last 90 days whose incoming QC is out of spec: Receive lot then starts on
// hold (replacement-lot sim, 21 Nov: three failures in a row and the fourth lot's hold box sat unticked).
function _ingRecentQcFails(ingId) {
  const since = Date.now() - 90 * 86400000;
  return (db.lots || []).filter(l => l && l.ingredientId === ingId && !l._trashed && !l.deletedAt
    && new Date(l.receivedDate || l.createdAt || 0).getTime() >= since && _lotQcFailed(l.id).length);
}
let _lotRcvForce = false;   // "Save anyway" confirmed for this Receive-lot form
function openReceiveLotModal(ingId, preDocId) {
  _lotRcvForce = false;
  if (!_lotsFeatureOn()) { if (typeof proUpsell === 'function') proUpsell('inventory.lots'); return; }
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  if (!ing) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.9c79a16baf", { defaultValue: "Ingredient not found." }) : ('Ingredient not found.'))); return; }
  // Onboarding sim, 20 Nov: an ingredient priced per kg opened Receive lot in g. Its price unit comes before the guess by state.
  const _costUnit = ing.cost && _INVENTORY_COMMON_UNITS.includes(ing.cost.unit) ? ing.cost.unit : '';
  const defaultUnit = ing.stockUnit || _guessIngredientUnit(ing.id, true) || _costUnit || (ing.state === 'Liquid' ? 'mL' : 'g');
  // One rule with the ingredient form (js/views/ingredients-form.js, 5 Dec).
  const unitLocked = typeof _ingStockUnitLocked === 'function' ? _ingStockUnitLocked(ing) : !!ing.stockUnit;
  const unitOpts = typeof flUnitOptionsHtml === 'function' ? flUnitOptionsHtml(_INVENTORY_COMMON_UNITS, defaultUnit) : [..._INVENTORY_COMMON_UNITS].map(u => `<option value="${esc(u)}"${u === defaultUnit ? ' selected' : ''}>${esc(u)}</option>`).join('');
  const unitField = unitLocked
    ? `<input id="lot-unit" type="hidden" value="${esc(defaultUnit)}" /><span class="fl-qty-unit-lock" data-tip="Fixed while this ingredient has stock, lots or movements, so every quantity adds up in one unit."><strong>${esc(defaultUnit)}</strong> ⊘</span>`
    : `<select id="lot-unit" class="fl-unit-select fl-qty-unit" onchange="_lotUnitChanged('${ing.id}')">${unitOpts}</select>`;
  const coaDocs = (typeof ingDocuments === 'function') ? ingDocuments(ing, 'COA') : ((ing.documents || []).filter(d => d.docType === 'COA'));
  const coaOpts = coaDocs.map(d => `<option value="${esc(d.id)}"${d.id === preDocId ? ' selected' : ''} data-lot="${esc(d.lotNumber || '')}" data-rcv="${esc(d.receivedDate || '')}" data-exp="${esc(d.expiryDate || '')}">${esc(d.filename || d.lotNumber || d.id)}</option>`).join('');
  const today = flTodayIso();
  const coaField = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.e8e362c8eb", { defaultValue: "<div class=\"form-group span-2\"> <label>CoA{{p0}}</label> <select id=\"lot-coa\" onchange=\"_lotCoaAutofill()\"><option value=\"\">— none —</option>{{p1}}</select> <div style=\"font-size:11px;color:var(--text-muted);margin-top:3px\">Link an existing CoA or upload a new PDF. It attaches to the ingredient's documents, stamped with this lot #{{p2}}.</div> </div>", p0: flQuietLinksHtml([{ text: 'Upload', onclick: `_lotReceiveUploadCoa('${ing.id}')`, title: 'Upload a CoA PDF and link it to this lot' }]), p1: coaOpts, p2: coaDocs.length ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.eb4b69f279", { defaultValue: "(choosing one back-fills lot # / dates)" }) : (' (choosing one back-fills lot # / dates)')) }) : (`<div class="form-group span-2">
        <label>CoA${flQuietLinksHtml([{ text: 'Upload', onclick: `_lotReceiveUploadCoa('${ing.id}')`, title: 'Upload a CoA PDF and link it to this lot' }])}</label>
        <select id="lot-coa" onchange="_lotCoaAutofill()"><option value="">— none —</option>${coaOpts}</select>
        <div style="font-size:11px;color:var(--text-muted);margin-top:3px">Link an existing CoA or upload a new PDF. It attaches to the ingredient's documents, stamped with this lot #${coaDocs.length ? '' : ' (choosing one back-fills lot # / dates)'}.</div>
      </div>`));

  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.768087f2b4", { defaultValue: "Receive lot — {{p0}}", p0: ing.name || ing.uid }) : ('Receive lot — ' + (ing.name || ing.uid))), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.81e850ebb5", { defaultValue: "<div class=\"form-grid\"> <div class=\"form-group\"> <label>Lot #</label> <input id=\"lot-number\" placeholder=\"e.g. 250423-A\" /> </div> {{p0}} <div class=\"form-group\"> <label>Quantity received *</label> <div class=\"fl-qty-row\"> <input id=\"lot-qty\" type=\"number\" step=\"any\" min=\"0\" placeholder=\"e.g. 500\" style=\"text-align:right\" data-ing=\"{{p1}}\" /> {{p2}} </div> </div> <div class=\"form-group\"> <label>Unit cost <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(per <span id=\"lot-unitcost-unit\">{{p3}}</span>)</span></label> <div style=\"display:flex;gap:6px\"> <input id=\"lot-unitcost\" type=\"number\" step=\"any\" min=\"0\" oninput=\"this.dataset.prefill='';_lotReceiveCostSync('{{p4}}')\" value=\"{{p5}}\" data-prefill=\"{{p6}}\" placeholder=\"e.g. 12.50\" style=\"text-align:right;flex:1\" /> <select id=\"lot-unitcost-ccy\" class=\"fl-unit-select\" style=\"width:auto\" onchange=\"_lotReceiveCostSync('{{p7}}')\">{{p8}}</select> </div> </div> <div class=\"form-group span-2\" id=\"lot-updcost-row\" hidden style=\"margin-top:-4px;display:none\"> <label style=\"display:flex;align-items:flex-start;gap:9px;cursor:pointer;padding:10px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg-subtle,rgba(0,0,0,0.02))\"> <input type=\"checkbox\" id=\"lot-update-cost\" onchange=\"this._touched=true\" style=\"width:15px;height:15px;margin:2px 0 0 0;flex:0 0 auto\" /> <span id=\"lot-updcost-hint\" style=\"font-size:12.5px;line-height:1.45;color:var(--text)\"></span> </label> </div> <div class=\"form-group\"> <label>Received date</label> <input id=\"lot-received\" type=\"date\" value=\"{{p9}}\" /> </div> <div class=\"form-group\"> <label>Expiry date{{p10}}</label> <input id=\"lot-expiry\" type=\"date\" /> </div> <div class=\"form-group\"> <label>Purity <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(% active)</span></label> <input id=\"lot-purity\" type=\"number\" step=\"any\" min=\"0\" max=\"100\" placeholder=\"{{p11}}\" style=\"text-align:right\" oninput=\"_lotPurityHint('{{p12}}')\" /> <div id=\"lot-purity-hint\" class=\"fl-hint-empty-gone\" style=\"font-size:11px;color:var(--text-muted);margin-top:3px\"></div> </div> <div class=\"form-group fl-grid-full\"> <label style=\"display:flex;align-items:center;gap:8px;text-transform:none;letter-spacing:0;font-weight:500;cursor:pointer\"> <input type=\"checkbox\" id=\"lot-rcv-hold\" {{p13}}style=\"width:15px;height:15px;accent-color:var(--primary)\" /> Receive on hold, until incoming QC releases it</label> {{p14}} </div> <div class=\"form-group\"> <label>Location</label> <input id=\"lot-location\" list=\"lot-location-list\" autocomplete=\"off\" placeholder=\"e.g. Fridge #2\" />{{p15}} </div> <div class=\"form-group\"> <label>Note</label> <input id=\"lot-note\" placeholder=\"PO #, condition on receipt, …\" /> </div> {{p16}} </div>", p0: (() => {
        const _rs = (typeof ingSources === 'function') ? ingSources(ing) : [];
        const _sub = 'font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0';
        if (!_rs.length) {
          return `<div class="form-group">
            <label>Supplier</label>
            <input id="lot-supplier" list="lot-sup-names" autocomplete="off" value="${esc(ing.supplier || '')}" placeholder="${esc(ing.supplier || 'Supplier')}" oninput="_lotSupplierHint('${ing.id}')" />${typeof supplierNameDatalistHtml === 'function' ? supplierNameDatalistHtml('lot-sup-names') : ''}
            <div id="lot-supplier-hint" style="font-size:11px;color:var(--text-muted);margin-top:3px;min-height:14px"></div>
          </div>`;
        }
        // Pre-select the primary, but never a disqualified source when another
        // exists; trial / disqualified sources say so in the list (33e).
        const _usable = _rs.filter(s => s.status !== 'disqualified');
        const _pid = (((_usable.find(s => s.primary) || _usable[0]) || _rs.find(s => s.primary) || _rs[0]) || {}).id || '';
        const _opts = _rs.map(s => `<option value="${esc(s.id)}" data-status="${esc(s.status || 'qualified')}"${s.id === _pid ? ' selected' : ''}>${esc((typeof sourceLabel === 'function' ? sourceLabel(s) : s.supplier) || s.supplier || '(unnamed source)')}${s.primary ? ' · primary' : ''}${s.status === 'trial' ? ' · trial' : s.status === 'disqualified' ? ' · DISQUALIFIED' : ''}</option>`).join('');
        return `<div class="form-group">
            <label>Source <span style="${_sub}">(approved supplier / manufacturer)</span></label>
            <select id="lot-source" data-ing="${esc(ing.id)}" onchange="_lotSourceChange()">${_opts}<option value="">— Other / not listed —</option></select>
            <div id="lot-source-warn" style="font-size:11px;color:var(--danger);margin-top:3px;${(_rs.find(s => s.id === _pid) || {}).status === 'disqualified' ? '' : 'display:none'}">⚠ This source is disqualified. Receiving from it will flag the lot.</div>
          </div>
          <div class="form-group" id="lot-supplier-row" hidden style="display:none">
            <label>Supplier <span style="${_sub}">(one-off, not an approved source)</span></label>
            <input id="lot-supplier" list="lot-sup-names" autocomplete="off" value="" placeholder="Supplier for this lot only" oninput="_lotSupplierHint('${ing.id}')" />${typeof supplierNameDatalistHtml === 'function' ? supplierNameDatalistHtml('lot-sup-names') : ''}
            <div id="lot-supplier-hint" style="font-size:11px;color:var(--text-muted);margin-top:3px;min-height:14px"></div>
          </div>`;
      })(), p1: esc(ing.id), p2: unitField, p3: esc(defaultUnit), p4: ing.id, p5: esc(_lotPrefillCost(ing, defaultUnit)), p6: _lotPrefillCost(ing, defaultUnit) !== '' ? '1' : '', p7: ing.id, p8: _lotCcyOptions((ing.cost && ing.cost.currency) || (typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : 'USD')), p9: today, p10: flDateQuickHtml('lot-expiry', { from: 'lot-received', fromLabel: 'received date', add: [[6, 'm'], [1, 'y'], [2, 'y']] }), p11: esc(ing.purity != null ? String(ing.purity) : 'e.g. 85'), p12: ing.id, p13: _ingRecentQcFails(ing.id).length ? 'checked ' : '', p14: _ingRecentQcFails(ing.id).length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.371e3003fb", { defaultValue: "<div id=\"lot-rcv-hold-why\" style=\"font-size:11.5px;color:var(--dk-amber-fg, #92400e);margin-top:3px\">Ticked because {{p0}} of this ingredient failed incoming QC: <span translate=\"no\">{{p1}}</span>.</div>", p0: _ingRecentQcFails(ing.id).length === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.0d0dd852c3", { defaultValue: "a recent lot" }) : ('a recent lot')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.2de904a0e3", { defaultValue: "{{p0}} recent lots", p0: _ingRecentQcFails(ing.id).length }) : (_ingRecentQcFails(ing.id).length + ' recent lots')), p1: _ingRecentQcFails(ing.id).slice(0, 3).map(l => esc(l.lotNumber || l.uid || '')).join(', ') }) : (`<div id="lot-rcv-hold-why" style="font-size:11.5px;color:var(--dk-amber-fg, #92400e);margin-top:3px">Ticked because ${_ingRecentQcFails(ing.id).length === 1 ? 'a recent lot' : _ingRecentQcFails(ing.id).length + ' recent lots'} of this ingredient failed incoming QC: <span translate="no">${_ingRecentQcFails(ing.id).slice(0, 3).map(l => esc(l.lotNumber || l.uid || '')).join(', ')}</span>.</div>`)) : '', p15: typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('lot-location-list', 'batches.location lots.location samples.storageLocation') : '', p16: coaField }) : (`
    <div class="form-grid">
      <div class="form-group">
        <label>Lot #</label>
        <input id="lot-number" placeholder="e.g. 250423-A" />
      </div>
      ${(() => {
        const _rs = (typeof ingSources === 'function') ? ingSources(ing) : [];
        const _sub = 'font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0';
        if (!_rs.length) {
          return `<div class="form-group">
            <label>Supplier</label>
            <input id="lot-supplier" list="lot-sup-names" autocomplete="off" value="${esc(ing.supplier || '')}" placeholder="${esc(ing.supplier || 'Supplier')}" oninput="_lotSupplierHint('${ing.id}')" />${typeof supplierNameDatalistHtml === 'function' ? supplierNameDatalistHtml('lot-sup-names') : ''}
            <div id="lot-supplier-hint" style="font-size:11px;color:var(--text-muted);margin-top:3px;min-height:14px"></div>
          </div>`;
        }
        // Pre-select the primary, but never a disqualified source when another
        // exists; trial / disqualified sources say so in the list (33e).
        const _usable = _rs.filter(s => s.status !== 'disqualified');
        const _pid = (((_usable.find(s => s.primary) || _usable[0]) || _rs.find(s => s.primary) || _rs[0]) || {}).id || '';
        const _opts = _rs.map(s => `<option value="${esc(s.id)}" data-status="${esc(s.status || 'qualified')}"${s.id === _pid ? ' selected' : ''}>${esc((typeof sourceLabel === 'function' ? sourceLabel(s) : s.supplier) || s.supplier || '(unnamed source)')}${s.primary ? ' · primary' : ''}${s.status === 'trial' ? ' · trial' : s.status === 'disqualified' ? ' · DISQUALIFIED' : ''}</option>`).join('');
        return `<div class="form-group">
            <label>Source <span style="${_sub}">(approved supplier / manufacturer)</span></label>
            <select id="lot-source" data-ing="${esc(ing.id)}" onchange="_lotSourceChange()">${_opts}<option value="">— Other / not listed —</option></select>
            <div id="lot-source-warn" style="font-size:11px;color:var(--danger);margin-top:3px;${(_rs.find(s => s.id === _pid) || {}).status === 'disqualified' ? '' : 'display:none'}">⚠ This source is disqualified. Receiving from it will flag the lot.</div>
          </div>
          <div class="form-group" id="lot-supplier-row" hidden style="display:none">
            <label>Supplier <span style="${_sub}">(one-off, not an approved source)</span></label>
            <input id="lot-supplier" list="lot-sup-names" autocomplete="off" value="" placeholder="Supplier for this lot only" oninput="_lotSupplierHint('${ing.id}')" />${typeof supplierNameDatalistHtml === 'function' ? supplierNameDatalistHtml('lot-sup-names') : ''}
            <div id="lot-supplier-hint" style="font-size:11px;color:var(--text-muted);margin-top:3px;min-height:14px"></div>
          </div>`;
      })()}
      <div class="form-group">
        <label>Quantity received *</label>
        <div class="fl-qty-row">
          <input id="lot-qty" type="number" step="any" min="0" placeholder="e.g. 500" style="text-align:right" data-ing="${esc(ing.id)}" />
          ${unitField}
        </div>
      </div>
      <div class="form-group">
        <label>Unit cost <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(per <span id="lot-unitcost-unit">${esc(defaultUnit)}</span>)</span></label>
        <div style="display:flex;gap:6px">
          <input id="lot-unitcost" type="number" step="any" min="0" oninput="this.dataset.prefill='';_lotReceiveCostSync('${ing.id}')" value="${esc(_lotPrefillCost(ing, defaultUnit))}" data-prefill="${_lotPrefillCost(ing, defaultUnit) !== '' ? '1' : ''}" placeholder="e.g. 12.50" style="text-align:right;flex:1" />
          <select id="lot-unitcost-ccy" class="fl-unit-select" style="width:auto" onchange="_lotReceiveCostSync('${ing.id}')">${_lotCcyOptions((ing.cost && ing.cost.currency) || (typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : 'USD'))}</select>
        </div>
      </div>
      <div class="form-group span-2" id="lot-updcost-row" hidden style="margin-top:-4px;display:none">
        <label style="display:flex;align-items:flex-start;gap:9px;cursor:pointer;padding:10px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg-subtle,rgba(0,0,0,0.02))">
          <input type="checkbox" id="lot-update-cost" onchange="this._touched=true" style="width:15px;height:15px;margin:2px 0 0 0;flex:0 0 auto" />
          <span id="lot-updcost-hint" style="font-size:12.5px;line-height:1.45;color:var(--text)"></span>
        </label>
      </div>
      <div class="form-group">
        <label>Received date</label>
        <input id="lot-received" type="date" value="${today}" />
      </div>
      <div class="form-group">
        <label>Expiry date${flDateQuickHtml('lot-expiry', { from: 'lot-received', fromLabel: 'received date', add: [[6, 'm'], [1, 'y'], [2, 'y']] })}</label>
        <input id="lot-expiry" type="date" />
      </div>
      <div class="form-group">
        <label>Purity <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(% active)</span></label>
        <input id="lot-purity" type="number" step="any" min="0" max="100" placeholder="${esc(ing.purity != null ? String(ing.purity) : 'e.g. 85')}" style="text-align:right" oninput="_lotPurityHint('${ing.id}')" />
        <div id="lot-purity-hint" class="fl-hint-empty-gone" style="font-size:11px;color:var(--text-muted);margin-top:3px"></div>
      </div>
      <div class="form-group fl-grid-full">
        <label style="display:flex;align-items:center;gap:8px;text-transform:none;letter-spacing:0;font-weight:500;cursor:pointer">
          <input type="checkbox" id="lot-rcv-hold" ${_ingRecentQcFails(ing.id).length ? 'checked ' : ''}style="width:15px;height:15px;accent-color:var(--primary)" /> Receive on hold, until incoming QC releases it</label>
        ${_ingRecentQcFails(ing.id).length ? `<div id="lot-rcv-hold-why" style="font-size:11.5px;color:var(--dk-amber-fg, #92400e);margin-top:3px">Ticked because ${_ingRecentQcFails(ing.id).length === 1 ? 'a recent lot' : _ingRecentQcFails(ing.id).length + ' recent lots'} of this ingredient failed incoming QC: <span translate="no">${_ingRecentQcFails(ing.id).slice(0, 3).map(l => esc(l.lotNumber || l.uid || '')).join(', ')}</span>.</div>` : ''}
      </div>
      <div class="form-group">
        <label>Location</label>
        <input id="lot-location" list="lot-location-list" autocomplete="off" placeholder="e.g. Fridge #2" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('lot-location-list', 'batches.location lots.location samples.storageLocation') : ''}
      </div>
      <div class="form-group">
        <label>Note</label>
        <input id="lot-note" placeholder="PO #, condition on receipt, …" />
      </div>
      ${coaField}
    </div>
  `)), () => {
    const lotNumber = v('lot-number') || '';
    const qty = parseFloat(v('lot-qty'));
    if (!isFinite(qty) || qty <= 0) { flRefuse('Enter the quantity received.', 'lot-qty'); return false; }
    const unit = v('lot-unit') || defaultUnit;
    const _tooBig = _stockQtyTooBig(qty, unit);
    if (_tooBig) { flRefuse(_tooBig, 'lot-qty'); return false; }
    const receivedDate = v('lot-received') || today;
    // Sanity checks (build 33f). Hard: purity must be a real % (0 would divide
    // the weigh-out correction by zero), expiry can't precede receipt. Soft
    // (one "Save anyway?"): already expired, or a lot # this ingredient has.
    const _pErr = _lotPurityError(v('lot-purity'));
    if (_pErr) { flRefuse(_pErr, 'lot-purity'); return false; }
    const _exp = v('lot-expiry') || '';
    if (_exp && _exp < receivedDate) { flRefuse('Expiry date is before the received date.', 'lot-expiry'); return false; }
    if (!_lotRcvForce) {
      const warns = [];
      if (_exp && _exp < flTodayIso()) warns.push(`This lot expired on ${esc(_exp)}.`);
      const _dupLot = lotNumber ? (db.lots || []).find(l => l.ingredientId === ing.id && !l._trashed && !l.deletedAt && String(l.lotNumber || '').trim().toLowerCase() === lotNumber.trim().toLowerCase()) : null;
      if (_dupLot) warns.push(`Lot ${esc(lotNumber)} already exists for this ingredient (${+(parseFloat(_dupLot.qtyRemaining) || 0).toFixed(4)} / ${+(parseFloat(_dupLot.qtyReceived) || 0).toFixed(4)} ${esc(_dupLot.unit || '')} left). If more of that lot arrived, use its Adjust › + Receive into instead.`);
      if (warns.length) {
        confirmDataAction({ title: 'Save anyway?', message: warns.join(' ') + ' Save as a new lot anyway?', confirmLabel: 'Save anyway', danger: true, onConfirm: () => { _lotRcvForce = true; submitModal(); } });
        return false;
      }
    }
    // Approved source (if the picker is present) drives the lot's supplier string;
    // otherwise fall back to the free-text one-off supplier.
    const _srcSel = document.getElementById('lot-source');
    let _srcId = _srcSel ? _srcSel.value : '';
    let _srcObj = (_srcId && typeof sourceById === 'function') ? sourceById(ing, _srcId) : null;
    let _supplierStr = _srcObj ? (_srcObj.supplier || _srcObj.manufacturer || '') : (v('lot-supplier') || '').trim();
    let _supplierRecId = _srcObj ? (_srcObj.supplierId || null) : null;
    if (!_srcObj && _supplierStr) {
      // Typed name (Other / no-sources case): dedupe against this ingredient's
      // approved sources first — "DSM" typed instead of picked still links the lot
      // to the DSM source — then against the supplier records (canonical spelling).
      const m = (typeof _lotTypedSupplierMatch === 'function') ? _lotTypedSupplierMatch(ing, _supplierStr) : null;
      if (m && m.source) { _srcObj = m.source; _srcId = m.source.id; _supplierStr = m.source.supplier || m.source.manufacturer || _supplierStr; _supplierRecId = m.source.supplierId || null; }
      else if (typeof supplierEntityFor === 'function') {
        // A role that can't edit the shared library (a Technician) only LOOKS UP the supplier: a known
        // name links the lot, a new one stays as text on it for a lab manager to add later. Never a
        // supplier create (or kind change) it would be refused (Jun, 14 Oct). Everyone else: find-or-create.
        const e = _invCanEditLibrary() ? supplierEntityFor(_supplierStr, 'supplier', 'lot receipt')
                                       : (typeof supplierByName === 'function' ? supplierByName(_supplierStr) : null);
        if (e) { _supplierRecId = e.id; if (e.name) _supplierStr = e.name; }
      }
    }
    const lot = receiveLot({
      ingredientId: ing.id,
      lotNumber,
      qtyReceived: qty,
      unit,
      receivedDate: receivedDate || undefined,   // a plain calendar day (37f); it was local midnight in UTC, a day early east of Greenwich
      supplier: _supplierStr,
      sourceId: _srcId || null,
      supplierId: _supplierRecId || ((_srcObj && _srcObj.supplierId) || null),
      expiryDate: v('lot-expiry') || null,
      purity: v('lot-purity'),
      unitCost: v('lot-unitcost'),
      unitCostCcy: (document.getElementById('lot-unitcost-ccy') || {}).value || undefined,
      coaDocId: v('lot-coa') || null,
      location: (typeof flLocNorm === 'function' ? flLocNorm(v('lot-location')) : String(v('lot-location') || '').trim()) || null,
      note: v('lot-note') || '',
    });
    if (!lot) { return false; }   // gated (viewer) or invalid — write-gate already toasted
    let _rcvHeld = false;
    // Straight onto hold (20 Nov): one step at the dock, not Receive, then Edit Inventory, then Hold.
    if ((document.getElementById('lot-rcv-hold') || {}).checked && typeof setLotHold === 'function') {
      if (typeof _lotTrailWhy === 'function') _lotTrailWhy(lot.id, 'Put on hold: Incoming QC');
      const held = _rcvHeld = !!setLotHold(lot.id, { status: 'hold', holdReason: 'Incoming QC', holdAt: (typeof now === 'function') ? now() : new Date().toISOString() },
        { summary: `Received lot "${lot.lotNumber || lot.uid}" on hold · reason: "Incoming QC"` });
      if (!held && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.b8b7dbc9da", { defaultValue: "The lot was received, but not put on hold: your role can’t hold lots. Ask QA to hold it." }) : ('The lot was received, but not put on hold: your role can’t hold lots. Ask QA to hold it.')), 'info', { duration: 9000 });
    }
    // Optionally propagate the lot's price to the ingredient's list cost (used for
    // recipe/formula costing). Pre-checked when no cost is on file or the price
    // differs; old value goes to the price-change history (drives alerts).
    let costUpdated = false;
    const ucVal = parseFloat(v('lot-unitcost'));
    if (_invCanEditLibrary() && (document.getElementById('lot-update-cost') || {}).checked && isFinite(ucVal) && ucVal > 0) {
      const prev = ing.cost;
      const newCost = { value: ucVal, currency: (document.getElementById('lot-unitcost-ccy') || {}).value || 'USD', unit, source: 'lot', updatedAt: (typeof now === 'function') ? now() : new Date().toISOString() };
      const prevHistory = (prev && prev.history) || [];
      const changed = !prev || prev.value !== newCost.value || prev.currency !== newCost.currency || prev.unit !== newCost.unit;
      if (prev && changed) { const { history: _h, ...prevSnap } = prev; newCost.history = [prevSnap, ...prevHistory].slice(0, 50); }
      else { newCost.history = prevHistory; }
      if (typeof updateIngredient === 'function') { updateIngredient(ing.id, { cost: newCost }); costUpdated = true; }
    }
    toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.79249d49a6", { defaultValue: "Received {{p0}} {{p1}} as lot {{p2}}{{p3}}.{{p4}}", p0: qty, p1: typeof flUnitN === 'function' ? flUnitN(qty, unit) : unit, p2: lotNumber || lot.uid, p3: _rcvHeld ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.1d70110aa4", { defaultValue: ", on hold until QC releases it" }) : (', on hold until QC releases it')) : '', p4: costUpdated ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.e232cc5ed3", { defaultValue: "Ingredient cost updated." }) : (' Ingredient cost updated.')) : '' }) : (`Received ${qty} ${typeof flUnitN === 'function' ? flUnitN(qty, unit) : unit} as lot ${lotNumber || lot.uid}${_rcvHeld ? ', on hold until QC releases it' : ''}.${costUpdated ? ' Ingredient cost updated.' : ''}`)));
    // Assay vs nominal: weigh-outs gross up on the NOMINAL (design basis), so a
    // lot that assays away from it is worth a heads-up at receipt.
    try {
      const nom = parseFloat(ing.purity), lp = parseFloat(lot.purity);
      if (isFinite(nom) && nom > 0 && nom < 100 && isFinite(lp) && lp > 0 && Math.abs(lp - nom) >= (typeof PURITY_DEVIATION_WARN !== 'undefined' ? PURITY_DEVIATION_WARN : 1)) {
        const f = nom / lp;
        setTimeout(() => toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.e0b34c1e45", { defaultValue: "⚠ Lot assays {{p0}}% vs nominal {{p1}}%. Weigh-outs use the nominal; batches drawing this lot need {{p2}}{{p3}}% by weight to hit spec — the weigh-out sheet will flag it.", p0: +lp, p1: +nom, p2: f > 1 ? '+' : '', p3: ((f - 1) * 100).toFixed(1) }) : (`⚠ Lot assays ${+lp}% vs nominal ${+nom}%. Weigh-outs use the nominal; batches drawing this lot need ${f > 1 ? '+' : ''}${((f - 1) * 100).toFixed(1)}% by weight to hit spec — the weigh-out sheet will flag it.`))), 900);
      }
    } catch (_) {}
    if (typeof renderIngredientDetail === 'function' && currentView === 'ingredient-detail') renderIngredientDetail(ing.id);
    else if (currentView === 'inventory' && typeof renderInventory === 'function') renderInventory();
  });
  // One-click from a CoA: preselect that doc and copy its lot #/received/expiry
  // into the (still-empty) fields, leaving the user to enter only the quantity.
  if (preDocId) { try { _lotCoaAutofill(); } catch (_) {} }
  requestAnimationFrame(() => { try { _lotReceiveCostSync(ing.id); } catch (_) {} });
  // A pre-filled one-off supplier gets its match hint straight away (33d).
  if (document.getElementById('lot-supplier')?.value) _lotSupplierHint(ing.id);
  // Start in Lot #, or in Quantity when a CoA already filled the lot # + dates.
  document.getElementById(preDocId ? 'lot-qty' : 'lot-number')?.focus();
}

// Live-updates the "also update ingredient cost" checkbox in the receive modal as
// the user types a unit cost: shows the row only when a price is entered, previews
// current→new, and pre-checks when no cost is on file or the price differs (per-kg,
// currency-normalized). A manual toggle (_touched) freezes the auto pre-check.
// Unit selector changed on the Receive lot form: the unit cost is "per <that
// unit>", so the label follows it and the cost-propagation hint recomputes.
function _lotUnitChanged(ingId) {
  const u = (document.getElementById('lot-unit') || {}).value || '';
  const lbl = document.getElementById('lot-unitcost-unit');
  if (lbl) lbl.textContent = u;
  // A price we prefilled (not typed) is per the OLD unit — re-derive it for the
  // new one (mass↔volume through the density), or clear it when that's impossible.
  const c = document.getElementById('lot-unitcost');
  if (c && c.dataset.prefill === '1') {
    const ing = (db.ingredients || []).find(i => i.id === ingId);
    c.value = ing ? _lotPrefillCost(ing, u) : '';
  }
  _lotReceiveCostSync(ingId);
}
// The ingredient's list price expressed per `unit`, as a number string for the
// Receive-lot price box; '' when there is no price or it can't be converted.
function _lotPrefillCost(ing, unit) {
  if (!ing || !ing.cost || ing.cost.value == null || ing.cost.value === '' || !unit) return '';
  const v = (typeof costPerUnitInOwnCurrency === 'function') ? costPerUnitInOwnCurrency(ing.cost, unit, ing.density, ing.densityUnit, ing.unitMass) : null;
  if (v == null || !isFinite(v) || v <= 0) return '';
  return String(+v.toPrecision(6));
}
function _lotReceiveCostSync(ingId) {
  const row = document.getElementById('lot-updcost-row');
  const cb = document.getElementById('lot-update-cost');
  const hintEl = document.getElementById('lot-updcost-hint');
  if (!row || !cb || !hintEl) return;
  const val = parseFloat((document.getElementById('lot-unitcost') || {}).value);
  // Toggle via style.display, not just the `hidden` attribute: this row is a
  // .form-group (needed for span-2 full width), and .form-group{display:flex}
  // overrides [hidden]{display:none}, so the attribute alone leaves an empty
  // checkbox leaking through.
  if (!isFinite(val) || val <= 0 || !_invCanEditLibrary()) { row.hidden = true; row.style.display = 'none'; cb.checked = false; return; }
  row.hidden = false; row.style.display = '';
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  const unit = (document.getElementById('lot-unit') || {}).value || (ing && ing.stockUnit) || '';
  const ccy = (document.getElementById('lot-unitcost-ccy') || {}).value || 'USD';
  const money = (a, c) => (typeof formatMoney === 'function') ? formatMoney(a, c) : (c + ' ' + (+a).toFixed(2));
  const cur = ing && ing.cost;
  if (!cur || cur.value == null || cur.value === '') {
    hintEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.2712f5bddb", { defaultValue: "Set the ingredient's cost to <strong>{{p0}}/{{p1}}</strong> <span style=\"color:var(--text-muted)\">— no cost on file yet</span>", p0: money(val, ccy), p1: esc(unit) }) : (`Set the ingredient's cost to <strong>${money(val, ccy)}/${esc(unit)}</strong> <span style="color:var(--text-muted)">— no cost on file yet</span>`));
    if (!cb._touched) cb.checked = true;
    return;
  }
  // Decide "differs" on a currency-normalized per-kg basis so a re-buy at the same
  // real price doesn't pre-check; fall back to a raw compare when unpriceable by mass.
  let differs = true;
  const curPerKg = (typeof costPerKgInOwnCurrency === 'function') ? costPerKgInOwnCurrency(cur, ing.density, ing.densityUnit, ing.unitMass) : null;
  const newPerKg = (typeof costPerKgInOwnCurrency === 'function') ? costPerKgInOwnCurrency({ value: val, unit, currency: ccy }, ing.density, ing.densityUnit, ing.unitMass) : null;
  if (curPerKg != null && newPerKg != null) {
    const curInCcy = (cur.currency && cur.currency !== ccy && typeof convertCurrencySync === 'function') ? convertCurrencySync(curPerKg, cur.currency, ccy) : curPerKg;
    differs = (curInCcy > 0) ? Math.abs(newPerKg - curInCcy) / curInCcy > 0.01 : true;
  } else {
    differs = !(val === parseFloat(cur.value) && (cur.unit || '') === unit && (cur.currency || 'USD') === ccy);
  }
  if (!differs) {
    // Same price: nothing to change, so it starts unticked (build 33g). It used
    // to tick anyway, so every receipt rewrote the ingredient's cost.
    hintEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.47326aa2d8", { defaultValue: "Also update the ingredient's cost <span style=\"color:var(--text-muted)\">(same price as on file, {{p0}}/{{p1}}; tick to record this lot as the latest price source)</span>", p0: money(cur.value, cur.currency || 'USD'), p1: esc(cur.unit || '') }) : (`Also update the ingredient's cost <span style="color:var(--text-muted)">(same price as on file, ${money(cur.value, cur.currency || 'USD')}/${esc(cur.unit || '')}; tick to record this lot as the latest price source)</span>`));
    if (!cb._touched) cb.checked = false;
    return;
  }
  // A lot from a source on trial starts unticked: its price would re-cost every formula before the source is
  // qualified (supplier-swap sim, 19 Nov: a trial drum's $2.10/kg replaced the production cost).
  const srcOpt = ((document.getElementById('lot-source') || {}).selectedOptions || [])[0];
  const trial = !!(srcOpt && srcOpt.dataset && srcOpt.dataset.status === 'trial');
  hintEl.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.c1dbec11fd", { defaultValue: "Also update the ingredient's cost <span style=\"color:var(--text-muted)\">(now {{p0}}/{{p1}} → {{p2}}/{{p3}}{{p4}})</span>", p0: money(cur.value, cur.currency || 'USD'), p1: esc(cur.unit || ''), p2: money(val, ccy), p3: esc(unit), p4: trial ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.227a9eb1cd", { defaultValue: "; this source is on trial, so formulas keep the current cost unless you tick" }) : ('; this source is on trial, so formulas keep the current cost unless you tick')) : '' }) : (`Also update the ingredient's cost <span style="color:var(--text-muted)">(now ${money(cur.value, cur.currency || 'USD')}/${esc(cur.unit || '')} → ${money(val, ccy)}/${esc(unit)}${trial ? '; this source is on trial, so formulas keep the current cost unless you tick' : ''})</span>`));
  if (!cb._touched) cb.checked = !trial;   // every priced lot refreshes the ingredient's cost unless the user unticks (or it's a trial)
}

// CoA-link autofill: copy the selected document's lot/received/expiry into the
// form fields (only when the field is empty, so it never clobbers user input).
function _lotCoaAutofill() {
  const sel = document.getElementById('lot-coa');
  if (!sel) return;
  const opt = sel.options[sel.selectedIndex];
  if (!opt || !opt.value) return;
  const setIfEmpty = (id, val) => { const el = document.getElementById(id); if (el && !el.value && val) el.value = val; };
  setIfEmpty('lot-number', opt.getAttribute('data-lot'));
  setIfEmpty('lot-received', opt.getAttribute('data-rcv'));
  setIfEmpty('lot-expiry', opt.getAttribute('data-exp'));
}

// Upload a CoA PDF straight from the Receive-lot modal. It goes through the
// SAME document store as the Documents tab (docAttach → ing.documents[] +
// _docPersistIngredient → _persistAndSync), so the record + its blob register
// and cloud-sync for Pro users exactly like any other document — no parallel
// per-lot store. We stamp the new CoA with this lot's #/dates (best-effort,
// like extraction does) and select it so submit links it via coaDocId.
// prefix: which form's fields to read and fill ('lot' Receive, 'lotadj' Adjust: a CoA that arrived after the lot did).
function _lotReceiveUploadCoa(ingId, prefix) {
  const p = prefix || 'lot';
  if (typeof docAttach !== 'function') { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.34095c7973", { defaultValue: "Document upload is unavailable." }) : ('Document upload is unavailable.'))); return; }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/pdf';
  input.onchange = async e => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    await _lotAttachCoa(ingId, file, p);
  };
  input.click();
}
async function _lotAttachCoa(ingId, file, p) {
    const res = await docAttach(ingId, 'COA', file);
    if (!res || res.error) { if (typeof toast === 'function') toast((res && res.error) || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.8aed6b3729", { defaultValue: "Could not attach CoA." }) : ('Could not attach CoA.'))); return; }
    const ing = (db.ingredients || []).find(i => i.id === ingId);
    const doc = (ing && res.docId) ? (ing.documents || []).find(d => d.id === res.docId) : null;
    if (doc) {
      // Stamp the CoA with this lot's identity so it's lot-scoped in the
      // library (mirrors doc-extract's lotNumber stamping). Only fill blanks.
      const lotNo = (document.getElementById(p + '-number') || {}).value;
      const rcv = (document.getElementById(p + '-received') || {}).value;
      const exp = (document.getElementById(p + '-expiry') || {}).value;
      let stamped = false;
      if (lotNo && !doc.lotNumber) { doc.lotNumber = String(lotNo).slice(0, 40); stamped = true; }
      if (rcv && !doc.receivedDate) { doc.receivedDate = rcv; stamped = true; }
      if (exp && !doc.expiryDate) { doc.expiryDate = exp; stamped = true; }
      // Persist the stamp through the cloud-sync path too (docAttach already
      // synced the upload; this re-syncs the added metadata).
      if (stamped && typeof _docPersistIngredient === 'function') _docPersistIngredient(ing);
      // Add + select the new option so it links on submit.
      const sel = document.getElementById(p + '-coa');
      if (sel) {
        const o = document.createElement('option');
        o.value = doc.id;
        o.textContent = doc.filename || doc.lotNumber || doc.id;
        o.setAttribute('data-lot', doc.lotNumber || '');
        o.setAttribute('data-rcv', doc.receivedDate || '');
        o.setAttribute('data-exp', doc.expiryDate || '');
        sel.appendChild(o);
        sel.value = doc.id;
      }
    }
    if (typeof toast === 'function') toast(p === 'lotadj' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.f8e84c1c95", { defaultValue: "CoA uploaded. Save to link it to this lot." }) : ('CoA uploaded. Save to link it to this lot.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.a3f6c73f22", { defaultValue: "CoA uploaded and linked to this lot." }) : ('CoA uploaded and linked to this lot.')));
}

// Open a lot's linked CoA (from the Lots card chip). The doc lives on the
// ingredient; resolve + open via the shared blob opener.
function _lotOpenCoa(ingId, docId) {
  const ing = (db.ingredients || []).find(i => i.id === ingId);
  const doc = ing && (ing.documents || []).find(d => d.id === docId);
  if (!doc) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.4b82497267", { defaultValue: "CoA not found — it may have been removed." }) : ('CoA not found — it may have been removed.'))); return; }
  if (typeof openDocBlob === 'function') openDocBlob(doc, doc.filename, false, { rec: ing, type: 'ingredient' });
  else if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.916bcedb17", { defaultValue: "Document viewer is unavailable." }) : ('Document viewer is unavailable.')));
}

// Per-lot Adjust & Edit modal. Quantity changes go through recordStockMovement
// (carrying lotId) so the ledger stays the single source of truth for both the
// lot's qtyRemaining AND the ingredient's stockOnHand — they can't drift. The
// metadata fields (lot #, expiry, supplier) are edited via updateLot.
//   + Receive into  → positive delta (more of this lot arrived / receiving fix)
//   − Consume from  → negative delta (capped at remaining)
//   = Set remaining → records the signed delta (target − current) as a
//                     'correction' so the running ledger stays linear.
function _lotRestoreCoa(ingId, docId) {
  if (typeof restoreTrashedFileById === 'function' && restoreTrashedFileById(`file~ingredient~${ingId}~${docId}`)) {
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.b41aeeb23a", { defaultValue: "CoA restored" }) : ('CoA restored')));
    try { navigate(currentView, typeof _currentParams !== 'undefined' ? _currentParams : null, true); } catch (_) {}
  }
}
function openLotAdjustModal(lotId, ingId) {
  if (!_lotsFeatureOn()) { if (typeof proUpsell === 'function') proUpsell('inventory.lots'); return; }
  const lot = (typeof getLot === 'function') ? getLot(lotId) : (db.lots || []).find(l => l.id === lotId);
  if (!lot) { toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.38cdbc4e95", { defaultValue: "Lot not found." }) : ('Lot not found.'))); return; }
  const ing = (db.ingredients || []).find(i => i.id === (ingId || lot.ingredientId));
  const unit = lot.unit || (ing && ing.stockUnit) || '';
  const rem = +(parseFloat(lot.qtyRemaining) || 0).toFixed(4);
  // The currency the form shows: the lot's own, else a default (which isn't the lot's until someone saves a cost).
  const shownCcy = lot.unitCostCcy || (ing && ing.cost && ing.cost.currency) || (typeof getDisplayCurrency === 'function' ? getDisplayCurrency() : 'USD');
  const expVal = flLocalDay(lot.expiryDate);
  const rcvVal = flLocalDay(lot.receivedDate);
  const coaDocs = (ing && typeof ingDocuments === 'function') ? ingDocuments(ing, 'COA') : (((ing && ing.documents) || []).filter(d => d.docType === 'COA'));
  const coaOpts = coaDocs.map(d => `<option value="${esc(d.id)}"${d.id === lot.coaDocId ? ' selected' : ''}>${esc(d.filename || d.lotNumber || d.id)}${d.lotNumber ? ` (lot ${esc(d.lotNumber)})` : ''}</option>`).join('');
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.dd5033f104", { defaultValue: "Adjust lot — {{p0}}", p0: lot.lotNumber || lot.uid }) : ('Adjust lot — ' + (lot.lotNumber || lot.uid))), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.1c133e32a0", { defaultValue: "<div style=\"font-size:12.5px;color:var(--text-muted);margin-bottom:10px;line-height:1.5\"> Remaining now: <strong style=\"color:var(--text)\">{{p0}} {{p1}}</strong> · received {{p2}} {{p3}} </div> <div class=\"form-grid\"> <div class=\"form-group span-2\"> <label>Quantity change</label> <input type=\"hidden\" id=\"lotadj-mode\" value=\"receive\" /> <span class=\"asm-toggle-group stock-mode-seg\" role=\"group\" aria-label=\"Quantity change\"> {{p4}} </span> </div> <div class=\"form-group span-2\"> <label id=\"lotadj-qty-label\">Amount received into this lot</label> <div class=\"fl-qty-row\" style=\"max-width:320px\"> <input id=\"lotadj-qty\" type=\"number\" step=\"any\" min=\"0\" placeholder=\"e.g. 50\" style=\"text-align:right\" oninput=\"_lotAdjPreview()\" data-ing=\"{{p5}}\" data-unit=\"{{p6}}\" /> <span class=\"fl-qty-unit-lock\" data-tip=\"A lot keeps the unit it was received in.\"><strong>{{p7}}</strong></span> </div> <div id=\"lotadj-after\" data-rem=\"{{p8}}\" data-rcv=\"{{p9}}\" data-unit=\"{{p10}}\" style=\"font-size:11.5px;color:var(--text-muted);margin-top:3px;min-height:15px\">Leave blank to edit only the lot details below.</div> </div> <div class=\"form-group span-2\"> <label>Note <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(on the quantity change)</span></label> <input id=\"lotadj-note\" placeholder=\"Reason for the change…\" /> </div> <div class=\"form-group span-2\"><hr style=\"border:none;border-top:1px solid var(--border);margin:2px 0\" /><div style=\"font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600\">Lot details</div></div> <div class=\"form-group\"> <label>Lot #</label> <input id=\"lotadj-number\" value=\"{{p11}}\" /> </div> <div class=\"form-group\"> <label>Supplier</label> <input id=\"lotadj-supplier\" list=\"lotadj-sup-names\" autocomplete=\"off\" value=\"{{p12}}\" data-orig=\"{{p13}}\" data-ing=\"{{p14}}\" oninput=\"_lotAdjSupplierHint(this, this.dataset.orig)\" />{{p15}} <div id=\"lotadj-supplier-hint\" style=\"font-size:11px;color:var(--text-muted);margin-top:3px\"></div> </div> <div class=\"form-group\"> <label>Purity <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(% active)</span></label> <input id=\"lotadj-purity\" type=\"number\" step=\"any\" min=\"0\" max=\"100\" value=\"{{p16}}\" style=\"text-align:right\" /> </div> <div class=\"form-group\"> <label>Expiry date{{p17}}</label> <input id=\"lotadj-expiry\" type=\"date\" value=\"{{p18}}\" /> </div> <div class=\"form-group\"> <label>Received date</label> <input id=\"lotadj-received\" type=\"date\" value=\"{{p19}}\" /> </div> <div class=\"form-group\"> <label>CoA <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(linked document)</span>{{p20}}</label> <select id=\"lotadj-coa\"><option value=\"\">— none —</option>{{p21}}{{p22}}</select> </div> <div class=\"form-group\"> <label>Unit cost <span style=\"font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0\">(per {{p23}})</span></label> <div style=\"display:flex;gap:6px\"> <input id=\"lotadj-unitcost\" type=\"number\" step=\"any\" min=\"0\" value=\"{{p24}}\" style=\"text-align:right;flex:1\" /> <select id=\"lotadj-unitcost-ccy\" class=\"fl-unit-select\" style=\"width:auto\">{{p25}}</select> </div> </div> <div class=\"form-group\"> <label>Location</label> <input id=\"lotadj-location\" list=\"lotadj-location-list\" autocomplete=\"off\" value=\"{{p26}}\" placeholder=\"e.g. Fridge #2\" />{{p27}} </div> </div>", p0: esc(String(rem)), p1: esc(unit), p2: esc(String(+(parseFloat(lot.qtyReceived) || 0).toFixed(4))), p3: esc(unit), p4: [
            ['receive', '+ Receive into', 'More of this lot arrived, or the receiving amount was too low: raises both remaining and received.'],
            ['consume', '− Consume from', 'Material used / wasted from this specific lot.'],
            ['set',     '= Set remaining', 'Correct the remaining balance after a count (up to the received amount).'],
          ].map(([k, lbl, tip]) =>
            `<button type="button" class="asm-toggle${k === 'receive' ? ' on' : ''}" data-mode="${k}" aria-pressed="${k === 'receive'}" onclick="_lotAdjSetMode('${k}')" data-tip="${esc(tip)}">${lbl}</button>`).join(''), p5: esc(lot.ingredientId || ''), p6: esc(unit), p7: esc(unit), p8: esc(String(rem)), p9: esc(String(+(parseFloat(lot.qtyReceived) || 0).toFixed(4))), p10: esc(unit), p11: esc(lot.lotNumber || ''), p12: esc(lot.supplier || ''), p13: esc(lot.supplier || ''), p14: esc(lot.ingredientId || ''), p15: typeof supplierNameDatalistHtml === 'function' ? supplierNameDatalistHtml('lotadj-sup-names') : '', p16: esc(lot.purity != null ? String(lot.purity) : ''), p17: flDateQuickHtml('lotadj-expiry', { from: 'lotadj-received', fromLabel: 'received date', add: [[6, 'm'], [1, 'y'], [2, 'y']] }), p18: esc(expVal), p19: esc(rcvVal), p20: flQuietLinksHtml([{ text: 'Upload', onclick: `_lotReceiveUploadCoa('${escJsAttr(lot.ingredientId)}','lotadj')`, title: 'Upload a CoA PDF for this lot' }]), p21: coaOpts, p22: (() => {
          // A linked CoA in Trash stays selected, so saving keeps the link and a
          // restore reconnects it (36g; the list held live documents only, so a
          // save cleared it for good).
          const tr = (typeof lotTrashedCoa === 'function') ? lotTrashedCoa(lot, ing) : null;
          return tr ? `<option value="${esc(tr.id)}" selected>${esc(tr.filename || tr.id)} (in Trash)</option>` : '';
        })(), p23: esc(unit), p24: esc(lot.unitCost != null ? String(lot.unitCost) : ''), p25: _lotCcyOptions(shownCcy), p26: esc(lot.location || ''), p27: typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('lotadj-location-list', 'batches.location lots.location samples.storageLocation') : '' }) : (`
    <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:10px;line-height:1.5">
      Remaining now: <strong style="color:var(--text)">${esc(String(rem))} ${esc(unit)}</strong>
      · received ${esc(String(+(parseFloat(lot.qtyReceived) || 0).toFixed(4)))} ${esc(unit)}
    </div>
    <div class="form-grid">
      <div class="form-group span-2">
        <label>Quantity change</label>
        <input type="hidden" id="lotadj-mode" value="receive" />
        <span class="asm-toggle-group stock-mode-seg" role="group" aria-label="Quantity change">
          ${[
            ['receive', '+ Receive into', 'More of this lot arrived, or the receiving amount was too low: raises both remaining and received.'],
            ['consume', '− Consume from', 'Material used / wasted from this specific lot.'],
            ['set',     '= Set remaining', 'Correct the remaining balance after a count (up to the received amount).'],
          ].map(([k, lbl, tip]) =>
            `<button type="button" class="asm-toggle${k === 'receive' ? ' on' : ''}" data-mode="${k}" aria-pressed="${k === 'receive'}" onclick="_lotAdjSetMode('${k}')" data-tip="${esc(tip)}">${lbl}</button>`).join('')}
        </span>
      </div>
      <div class="form-group span-2">
        <label id="lotadj-qty-label">Amount received into this lot</label>
        <div class="fl-qty-row" style="max-width:320px">
          <input id="lotadj-qty" type="number" step="any" min="0" placeholder="e.g. 50" style="text-align:right" oninput="_lotAdjPreview()" data-ing="${esc(lot.ingredientId || '')}" data-unit="${esc(unit)}" />
          <span class="fl-qty-unit-lock" data-tip="A lot keeps the unit it was received in."><strong>${esc(unit)}</strong></span>
        </div>
        <div id="lotadj-after" data-rem="${esc(String(rem))}" data-rcv="${esc(String(+(parseFloat(lot.qtyReceived) || 0).toFixed(4)))}" data-unit="${esc(unit)}" style="font-size:11.5px;color:var(--text-muted);margin-top:3px;min-height:15px">Leave blank to edit only the lot details below.</div>
      </div>
      <div class="form-group span-2">
        <label>Note <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(on the quantity change)</span></label>
        <input id="lotadj-note" placeholder="Reason for the change…" />
      </div>
      <div class="form-group span-2"><hr style="border:none;border-top:1px solid var(--border);margin:2px 0" /><div style="font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.4px;font-weight:600">Lot details</div></div>
      <div class="form-group">
        <label>Lot #</label>
        <input id="lotadj-number" value="${esc(lot.lotNumber || '')}" />
      </div>
      <div class="form-group">
        <label>Supplier</label>
        <input id="lotadj-supplier" list="lotadj-sup-names" autocomplete="off" value="${esc(lot.supplier || '')}" data-orig="${esc(lot.supplier || '')}" data-ing="${esc(lot.ingredientId || '')}" oninput="_lotAdjSupplierHint(this, this.dataset.orig)" />${typeof supplierNameDatalistHtml === 'function' ? supplierNameDatalistHtml('lotadj-sup-names') : ''}
        <div id="lotadj-supplier-hint" style="font-size:11px;color:var(--text-muted);margin-top:3px"></div>
      </div>
      <div class="form-group">
        <label>Purity <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(% active)</span></label>
        <input id="lotadj-purity" type="number" step="any" min="0" max="100" value="${esc(lot.purity != null ? String(lot.purity) : '')}" style="text-align:right" />
      </div>
      <div class="form-group">
        <label>Expiry date${flDateQuickHtml('lotadj-expiry', { from: 'lotadj-received', fromLabel: 'received date', add: [[6, 'm'], [1, 'y'], [2, 'y']] })}</label>
        <input id="lotadj-expiry" type="date" value="${esc(expVal)}" />
      </div>
      <div class="form-group">
        <label>Received date</label>
        <input id="lotadj-received" type="date" value="${esc(rcvVal)}" />
      </div>
      <div class="form-group">
        <label>CoA <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(linked document)</span>${flQuietLinksHtml([{ text: 'Upload', onclick: `_lotReceiveUploadCoa('${escJsAttr(lot.ingredientId)}','lotadj')`, title: 'Upload a CoA PDF for this lot' }])}</label>
        <select id="lotadj-coa"><option value="">— none —</option>${coaOpts}${(() => {
          // A linked CoA in Trash stays selected, so saving keeps the link and a
          // restore reconnects it (36g; the list held live documents only, so a
          // save cleared it for good).
          const tr = (typeof lotTrashedCoa === 'function') ? lotTrashedCoa(lot, ing) : null;
          return tr ? `<option value="${esc(tr.id)}" selected>${esc(tr.filename || tr.id)} (in Trash)</option>` : '';
        })()}</select>
      </div>
      <div class="form-group">
        <label>Unit cost <span style="font-weight:400;color:var(--text-muted);text-transform:none;letter-spacing:0">(per ${esc(unit)})</span></label>
        <div style="display:flex;gap:6px">
          <input id="lotadj-unitcost" type="number" step="any" min="0" value="${esc(lot.unitCost != null ? String(lot.unitCost) : '')}" style="text-align:right;flex:1" />
          <select id="lotadj-unitcost-ccy" class="fl-unit-select" style="width:auto">${_lotCcyOptions(shownCcy)}</select>
        </div>
      </div>
      <div class="form-group">
        <label>Location</label>
        <input id="lotadj-location" list="lotadj-location-list" autocomplete="off" value="${esc(lot.location || '')}" placeholder="e.g. Fridge #2" />${typeof flUsedValuesListHtml === 'function' ? flUsedValuesListHtml('lotadj-location-list', 'batches.location lots.location samples.storageLocation') : ''}
      </div>
    </div>
  `)), () => {
    const mode = v('lotadj-mode') || 'receive';
    const qtyRaw = v('lotadj-qty');
    const hasQty = qtyRaw !== '' && qtyRaw != null;
    const qty = parseFloat(qtyRaw);
    if (hasQty && (!isFinite(qty) || qty < 0)) { flRefuse('Enter a positive amount, or leave it blank.', 'lotadj-qty'); return false; }
    const _tooBig = hasQty ? _stockQtyTooBig(qty, unit) : '';
    if (_tooBig) { flRefuse(_tooBig, 'lotadj-qty'); return false; }
    const note = v('lotadj-note') || '';

    // Detail edits (compare against current; only write if changed).
    const newNumber = v('lotadj-number') || '';
    const newSupplier = v('lotadj-supplier') || '';
    const expRaw = v('lotadj-expiry');
    const newExpiry = expRaw || null;   // plain calendar days (37f)
    const _pErr = _lotPurityError(v('lotadj-purity'));
    if (_pErr) { flRefuse(_pErr, 'lotadj-purity'); return false; }
    const purRaw = v('lotadj-purity');
    const newPurity = (purRaw !== '' && purRaw != null && isFinite(parseFloat(purRaw))) ? parseFloat(purRaw) : null;
    const curPurity = (lot.purity != null && isFinite(parseFloat(lot.purity))) ? parseFloat(lot.purity) : null;
    const ucRaw = v('lotadj-unitcost');
    const newUnitCost = (ucRaw !== '' && ucRaw != null && isFinite(parseFloat(ucRaw))) ? parseFloat(ucRaw) : null;
    const curUnitCost = (lot.unitCost != null && isFinite(parseFloat(lot.unitCost))) ? parseFloat(lot.unitCost) : null;
    const newCcy = (document.getElementById('lotadj-unitcost-ccy') || {}).value || lot.unitCostCcy;
    // Picked another currency, or saved a cost in the shown one on a lot that had none.
    const ccyChanged = newUnitCost != null && newCcy !== (lot.unitCostCcy || null) && (newCcy !== shownCcy || newUnitCost !== curUnitCost);
    const rcvRaw = v('lotadj-received');
    const newReceived = rcvRaw || flLocalDay(lot.receivedDate) || null;
    const newCoa = v('lotadj-coa') || null;
    if (newExpiry && newReceived && newExpiry < newReceived) { flRefuse('Expiry date is before the received date.', 'lotadj-expiry'); return false; }
    const detailChanged = newNumber !== (lot.lotNumber || '')
      || newSupplier !== (lot.supplier || '')
      || (newReceived || '') !== flLocalDay(lot.receivedDate)
      || newCoa !== (lot.coaDocId || null)
      || (newExpiry || '') !== flLocalDay(lot.expiryDate)
      || newPurity !== curPurity
      || newUnitCost !== curUnitCost
      || ccyChanged;
    // A new place is a move (34r): kept on the lot's location log, like Inventory › Locations' Move.
    const _locNorm = (x) => (typeof flLocNorm === 'function' ? flLocNorm(x) : String(x || '').trim());
    const newLocation = _locNorm(v('lotadj-location'));
    const locChanged = newLocation !== _locNorm(lot.location);

    if (!hasQty && !detailChanged && !locChanged) { flRefuse('Nothing to save — change an amount or a detail.'); return false; }

    if (hasQty) {
      let delta;
      const rcvd = +(parseFloat(lot.qtyReceived) || 0).toFixed(6);
      if (mode === 'set') {
        // Remaining can't exceed what the lot came in as (build 33c): more
        // material is a "+ Receive into", which raises received too.
        if (rcvd > 0 && qty > rcvd + 1e-9) { flRefuse(`Remaining can't be more than the ${rcvd} ${unit} received. If more arrived, use "+ Receive into".`, 'lotadj-qty'); return false; }
        delta = +(qty - rem).toFixed(6);
      } else if (mode === 'consume') {
        if (qty > rem + 1e-9) { flRefuse(`This lot only has ${rem} ${unit} left.`, 'lotadj-qty'); return false; }
        delta = -qty;
      } else {
        delta = qty;   // receive into
      }
      if (delta !== 0) {
        recordStockMovement({
          ingredientId: lot.ingredientId, delta, unit,
          reason: mode === 'set' ? 'correction' : mode, lotId: lot.id,
          // "= Set remaining" is absolute: hand the target over so the lot lands
          // on the typed number instead of on rem + delta, which a ruined
          // qtyRemaining would absorb.
          ...(mode === 'set' ? { lotSetTo: qty } : {}),
          note: note || (mode === 'set' ? `Lot set to ${qty} ${unit}` : ''),
        });
        // More of this lot arrived (or its receipt was short): the lot really
        // came in larger, so received rises with remaining. It used to raise
        // only remaining, leaving e.g. "75 / 50 kg" (build 33c).
        if (mode === 'receive' && delta > 0) {
          const _l = (db.lots || []).find(l => l.id === lot.id);
          if (_l) { _l.qtyReceived = +((parseFloat(_l.qtyReceived) || 0) + delta).toFixed(6); _l.updatedAt = now(); saveDB(); _proHook('lot', 'update', _l); }
        }
      }
    }
    if (detailChanged) {
      // Only what changed, so the record's history says what really happened (Jun, 23 Oct: an expiry edit also
      // listed the received date, rewritten in another form, and a currency the form had filled in).
      const patch = {};
      if (newNumber !== (lot.lotNumber || '')) patch.lotNumber = newNumber;
      if (newSupplier !== (lot.supplier || '')) patch.supplier = newSupplier;
      if ((newExpiry || '') !== flLocalDay(lot.expiryDate)) patch.expiryDate = newExpiry;
      if ((newReceived || '') !== flLocalDay(lot.receivedDate)) patch.receivedDate = newReceived;
      if (newPurity !== curPurity) patch.purity = newPurity;
      if (newUnitCost !== curUnitCost) patch.unitCost = newUnitCost;
      if (ccyChanged) patch.unitCostCcy = newCcy;
      if (newCoa !== (lot.coaDocId || null)) patch.coaDocId = newCoa;
      // Linking a CoA that carries no lot # yet → stamp it with this lot's number
      // (same as the receive-time upload does), so the document library agrees.
      if (newCoa && newCoa !== (lot.coaDocId || null) && newNumber) {
        const _ing2 = (db.ingredients || []).find(i => i.id === lot.ingredientId);
        const _doc = ((_ing2 && _ing2.documents) || []).find(d => d.id === newCoa);
        if (_doc && !_doc.lotNumber) {
          _doc.lotNumber = String(newNumber).slice(0, 40);
          if (typeof _docPersistIngredient === 'function') _docPersistIngredient(_ing2);   // same persist path as the receive-time stamp
          else if (typeof updateIngredient === 'function') updateIngredient(_ing2.id, { documents: _ing2.documents });
        }
      }
      // Supplier name changed → re-point the supplier entity (Phase 2a) and drop a
      // now-contradicting approved-source link, so the lot shows under the vendor
      // that was typed, not the one it was received against.
      if ((newSupplier || '') !== (lot.supplier || '')) {
        const _ing = (db.ingredients || []).find(i => i.id === lot.ingredientId);
        // Same resolution as Receive lot (build 33h): a name that matches one of
        // this ingredient's approved sources links the lot to THAT source (it used
        // to only drop the old link, leaving the lot unlinked); otherwise it
        // attaches to the supplier record and any stale source link is dropped.
        const _m = (newSupplier && _ing && typeof _lotTypedSupplierMatch === 'function') ? _lotTypedSupplierMatch(_ing, newSupplier) : null;
        if (_m && _m.source) {
          patch.sourceId = _m.source.id;
          patch.supplier = _m.source.supplier || _m.source.manufacturer || newSupplier;
          patch.supplierId = _m.source.supplierId || null;
        } else {
          patch.supplierId = (newSupplier && typeof supplierEntityFor === 'function') ? ((supplierEntityFor(newSupplier, 'supplier', 'lot edit') || {}).id || null) : null;
          if (lot.sourceId) patch.sourceId = null;
        }
      }
      updateLot(lot.id, patch);
    }
    if (locChanged) {
      if (typeof flLocMoveItems === 'function') flLocMoveItems([{ kind: 'lot', id: lot.id }], newLocation);
      else updateLot(lot.id, { location: newLocation || null });
    }
    if (typeof renderIngredientDetail === 'function' && currentView === 'ingredient-detail') {
      renderIngredientDetail(ingId || lot.ingredientId);
    }
    // Opened from Documents → "Lots in stock without CoA": refresh the tiles + list.
    if (typeof renderDocumentsLibrary === 'function' && currentView === 'documents') renderDocumentsLibrary();
  });
  document.getElementById('lotadj-qty')?.focus();
}

// Delete a lot, optionally taking its remaining balance back out of the
// ingredient's on-hand total.
//
// The delete used to be receipt-blind: the lot went to Trash, its receive
// movement stayed, and the quantity it had added stayed on the ingredient with
// no affordance anywhere to remove it. The dialog said so in a sentence, which
// is not the same as offering a way out — "I received that by mistake" is the
// common reason to delete a lot, and it left phantom stock that only a
// hand-computed absolute set could clear. Now the reversal is a pre-ticked
// option in the same dialog (untick it when the material really is still
// there, e.g. it was re-labelled into another lot). Same shape as batch delete,
// which has always paired itself with 'batch-reverse'.

// Lot adjust › Supplier (build 33d): this field used to have no hint at all,
// and a changed name silently created a new supplier record on save.
function _lotAdjSupplierHint(inp, original) {
  const out = document.getElementById('lotadj-supplier-hint');
  if (!out || !inp) return;
  const nm = String(inp.value || '').trim();
  if (!nm || nm === String(original || '').trim() || typeof supplierNameHintHtml !== 'function') { out.innerHTML = ''; return; }
  const ing = (db.ingredients || []).find(i => i.id === inp.dataset.ing);
  const m = (ing && typeof _lotTypedSupplierMatch === 'function') ? _lotTypedSupplierMatch(ing, nm) : null;
  out.innerHTML = (m && m.source)
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.abfd99ee30", { defaultValue: "<span style=\"color:var(--dk-green-fg, #15803d)\">✓ Matches approved source <strong>{{p0}}</strong> ({{p1}}): the lot will link to it</span>", p0: esc((typeof sourceLabel === 'function' ? sourceLabel(m.source) : m.source.supplier) || ''), p1: esc(m.source.status || 'qualified') }) : (`<span style="color:var(--dk-green-fg, #15803d)">✓ Matches approved source <strong>${esc((typeof sourceLabel === 'function' ? sourceLabel(m.source) : m.source.supplier) || '')}</strong> (${esc(m.source.status || 'qualified')}): the lot will link to it</span>`))
    : supplierNameHintHtml(nm, 'lotadj-supplier');
}

// Lot adjust (build 33c): segmented Quantity change + live After line, same
// pattern as Adjust stock (_stockSetMode / _stockPreview).
function _lotAdjSetMode(mode) {
  const hid = document.getElementById('lotadj-mode');
  if (hid) hid.value = mode;
  document.querySelectorAll('#modal-backdrop .stock-mode-seg .asm-toggle').forEach(b => {
    const on = b.dataset.mode === mode;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const lbl = document.getElementById('lotadj-qty-label');
  if (lbl) lbl.textContent = mode === 'consume' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.0b1ccf0721", { defaultValue: "Amount to remove" }) : ('Amount to remove')) : mode === 'set' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.e212ac511b", { defaultValue: "Counted remaining" }) : ('Counted remaining')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.3aed97259c", { defaultValue: "Amount received into this lot" }) : ('Amount received into this lot'));
  _lotAdjPreview();
}
function _lotAdjPreview() {
  const el = document.getElementById('lotadj-after');
  if (!el) return;
  const raw = (document.getElementById('lotadj-qty') || {}).value;
  const qty = parseFloat(raw);
  const rem = parseFloat(el.dataset.rem) || 0, rcv = parseFloat(el.dataset.rcv) || 0, unit = el.dataset.unit || '';
  const fmt = n => String(+n.toFixed(4));
  if (raw === '' || raw == null || !isFinite(qty)) { el.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.8e8dcf5537", { defaultValue: "Leave blank to edit only the lot details below." }) : ('Leave blank to edit only the lot details below.')); el.style.color = 'var(--text-muted)'; return; }
  const mode = (document.getElementById('lotadj-mode') || {}).value || 'receive';
  let msg, bad = false;
  if (mode === 'receive') msg = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.a0cadec798", { defaultValue: "After: {{p0}} / {{p1}} {{p2}} (remaining / received; now {{p3}} / {{p4}})", p0: fmt(rem + qty), p1: fmt(rcv + qty), p2: unit, p3: fmt(rem), p4: fmt(rcv) }) : (`After: ${fmt(rem + qty)} / ${fmt(rcv + qty)} ${unit} (remaining / received; now ${fmt(rem)} / ${fmt(rcv)})`));
  else if (mode === 'consume') { bad = qty > rem + 1e-9; msg = bad ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.4213de7a93", { defaultValue: "Only {{p0}} {{p1}} left in this lot.", p0: fmt(rem), p1: unit }) : (`Only ${fmt(rem)} ${unit} left in this lot.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.58b954cb53", { defaultValue: "After: {{p0}} / {{p1}} {{p2}} (remaining / received)", p0: fmt(rem - qty), p1: fmt(rcv), p2: unit }) : (`After: ${fmt(rem - qty)} / ${fmt(rcv)} ${unit} (remaining / received)`)); }
  else { bad = rcv > 0 && qty > rcv + 1e-9; msg = bad ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.94fa05a5a7", { defaultValue: "More than the {{p0}} {{p1}} received. If more arrived, use \"+ Receive into\".", p0: fmt(rcv), p1: unit }) : (`More than the ${fmt(rcv)} ${unit} received. If more arrived, use "+ Receive into".`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.b1988595a8", { defaultValue: "After: {{p0}} / {{p1}} {{p2}} (remaining / received; now {{p3}})", p0: fmt(qty), p1: fmt(rcv), p2: unit, p3: fmt(rem) }) : (`After: ${fmt(qty)} / ${fmt(rcv)} ${unit} (remaining / received; now ${fmt(rem)})`)); }
  el.textContent = msg;
  el.style.color = bad ? 'var(--danger)' : 'var(--text-muted)';
}

// One-time data repair (build 33c): "+ Receive into" used to raise only a lot's
// remaining, so some lots read remaining > received (e.g. 75 / 50 kg). Received
// becomes the total of everything received into the lot (its 'receive'
// movements), and at least the remaining. Only lots in that impossible state
// change; each fix is audited and synced. Idempotent: runs on every load and
// finds nothing once repaired.
function repairLotsReceivedBelowRemaining() {
  if (!Array.isArray(db.lots) || !db.lots.length) return 0;
  const recvByLot = {};
  (db.stockMovements || []).forEach(m => {
    if (m && m.lotId && m.reason === 'receive' && parseFloat(m.delta) > 0) recvByLot[m.lotId] = (recvByLot[m.lotId] || 0) + parseFloat(m.delta);
  });
  let n = 0;
  db.lots.forEach(l => {
    const rem = parseFloat(l.qtyRemaining), rcv = parseFloat(l.qtyReceived) || 0;
    if (!isFinite(rem) || rem <= rcv + 1e-9) return;
    const fixed = +Math.max(rcv, recvByLot[l.id] || 0, rem).toFixed(6);
    l.qtyReceived = fixed;
    l.updatedAt = now();
    if (typeof _audit === 'function') _audit('update', 'lot', l.id, `Repaired lot "${l.lotNumber || l.uid}": received ${+rcv.toFixed(4)} → ${+fixed.toFixed(4)} ${l.unit || ''} (was below the ${+rem.toFixed(4)} remaining)`, { fields: ['qtyReceived'], system: true });   // automatic: not a person's edit (editedAt)
    if (typeof _proHook === 'function') _proHook('lot', 'update', l);
    n++;
  });
  if (n) saveDB();
  return n;
}
function deleteLotUI(lotId, ingId) {
  if (!_inventoryFeatureOn()) { if (typeof proUpsell === 'function') proUpsell('inventory'); return; }
  const lot = (typeof getLot === 'function') ? getLot(lotId) : (db.lots || []).find(l => l.id === lotId);
  if (!lot) return;
  // 6 dp like the ledger: rounding to 3 read a 0.0004 kg remainder as empty
  // and left it on hand after the lot was gone (build 33u).
  const rem = +(parseFloat(lot.qtyRemaining) || 0).toFixed(6);
  const unit = lot.unit || '';
  const ing = (db.ingredients || []).find(i => i.id === (ingId || lot.ingredientId));
  const ohRaw = parseFloat(ing && ing.stockOnHand);
  const onHand = isFinite(ohRaw) ? ohRaw : 0;
  // Never push on hand below zero: the lot's own balance can exceed what the
  // ingredient still claims (an earlier absolute set, a legacy ledger), and a
  // write-off is not a reason to invent negative stock.
  const take = +Math.min(rem, Math.max(0, onHand)).toFixed(6);
  const label = lot.lotNumber || lot.uid;
  // confirmDataAction renders message/optionLabel as HTML: escape what the user
  // typed (a lot number with "<" broke the dialog, or injected markup for every
  // member of a shared workspace).
  const L = esc(label), U = esc(unit);
  // Batches / samples that drew from it lose their link: Lots used and the
  // recall trace show "(lot deleted)" until it's restored from Trash.
  const used = (typeof consumersOfLot === 'function') ? consumersOfLot(db.stockMovements || [], lot.id) : [];
  const nB = used.filter(c => c.kind === 'batch').length, nS = used.filter(c => c.kind === 'sample').length;
  const usedIn = [nB ? `${nB} batch${nB === 1 ? '' : 'es'}` : '', nS ? `${nS} sample${nS === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
  const offerDispose = !!usedIn && lot.status !== 'disposed';
  const traceNote = usedIn
    ? `\n\n<strong>Used in ${usedIn}.</strong> Their Lots used and recall trace will show “(lot deleted)” until you restore it from Trash.${offerDispose ? ' If the lot is finished or unusable, <strong>Dispose instead</strong> keeps it on record.' : ''}`
    : '';
  confirmDataAction({
    title: `Delete lot “${L}”?`,
    message: (rem > 0
      ? `It has ${rem} ${U} remaining. You can recover this in Trash. Its past movements stay in the ledger, and restoring it puts back anything taken out of stock here.`
      : `Nothing is left in it, so on-hand stock is unaffected. You can recover this in Trash. Its past movements stay in the ledger.`) + traceNote,
    optionLabel: rem > 0
      ? `Also take ${take} ${U} back out of on-hand stock${take < rem ? ` (all that is left of the ${+onHand.toFixed(6)} ${U} on hand)` : ''}, leaving ${+(onHand - take).toFixed(6)} ${U}. Untick if the material is still on the shelf under another lot.`
      : null,
    confirmLabel: 'Delete lot', danger: true,
    // Used and not yet disposed: offer the on-record way out (build 33v).
    secondaryLabel: offerDispose ? 'Dispose instead' : null,
    onSecondary: offerDispose ? () => disposeLotUI(lotId, ingId || lot.ingredientId) : null,
    onConfirm: (alsoRemove) => {
      // Record BEFORE the delete: the movement needs its lot to still exist, and
      // zeroing the lot's balance on the way out means restoring it from Trash
      // can't resurrect stock the ingredient no longer counts.
      if (alsoRemove && rem > 0 && typeof recordStockMovement === 'function') {
        recordStockMovement({
          ingredientId: lot.ingredientId, delta: -take, unit, reason: 'lot-delete', lotId: lot.id, lotSetTo: 0,
          note: take < rem
            ? `Lot ${label} deleted with ${rem} ${unit} left; removed the ${take} ${unit} still on hand`
            : `Removed the remaining ${take} ${unit} of deleted lot ${label}`,
        });
      }
      deleteLot(lotId);
      if (typeof renderIngredientDetail === 'function' && currentView === 'ingredient-detail') renderIngredientDetail(ingId);
    },
  });
}

// ---- Dispose a lot (expired / damaged / contaminated / out of spec) ----
// The right end of a lot's life, distinct from DELETE (which trashes the record)
// and from CONSUME (which counts as usage and skews the runout forecast):
//  - logs a 'dispose' stock movement for what's still on hand — a WRITE-OFF,
//    not usage (_INV_USAGE_REASONS doesn't include it), so days-of-stock stays
//    honest; the note carries the reason;
//  - keeps the lot on record, status 'disposed' + reason/date/qty, so batches
//    that used it still trace to it; it's excluded from consumption
//    (_lotIsUsable), from expiry alerts (0 left) and from lot balances;
//  - reversible: Restore puts the quantity back with a 'dispose-reverse' entry.
// 'Returned to supplier' (dogfooding 26 Nov): a delivery that fails incoming QC usually goes back, not in the bin.
const LOT_DISPOSE_REASONS = ['Expired', 'Damaged', 'Contaminated', 'Out of spec', 'Returned to supplier', 'Other'];
function _lotDispose(lot, reason, note) {
  if (!lot) return 0;
  const ing = (db.ingredients || []).find(i => i.id === lot.ingredientId);
  const rem = +(parseFloat(lot.qtyRemaining) || 0).toFixed(6);
  const ohRaw = parseFloat(ing && ing.stockOnHand);
  const onHand = isFinite(ohRaw) ? ohRaw : 0;
  // Same guard as delete: a write-off never invents negative stock.
  const take = +Math.min(rem, Math.max(0, onHand)).toFixed(6);
  const label = lot.lotNumber || lot.uid;
  const why = `${reason}${note ? ': ' + note : ''}`;
  if (take > 0 && typeof recordStockMovement === 'function') {
    recordStockMovement({ ingredientId: lot.ingredientId, delta: -take, unit: lot.unit || '', reason: 'dispose', lotId: lot.id, lotSetTo: 0,
      note: `Disposed lot ${label} (${why})` });
  }
  const stamp = (typeof now === 'function') ? now() : new Date().toISOString();
  // A held lot remembers its hold, so Restore puts it back ON HOLD rather than
  // silently making recalled / QC-held material usable again (build 33o).
  const hold = lot.status === 'hold' ? { reason: lot.holdReason || '', at: lot.holdAt || null } : null;
  if (typeof _lotTrailWhy === 'function') _lotTrailWhy(lot.id, `Disposed (${why})`);
  if (typeof updateLot === 'function') updateLot(lot.id, { status: 'disposed', qtyRemaining: 0, disposedAt: stamp,
    disposeReason: reason, disposeNote: note || '', disposedQty: take, disposedBy: (typeof flMyName === 'function' && flMyName()) || '', holdReason: '', holdAt: null, holdBeforeDispose: hold },
    { summary: `Disposed lot "${label}" · reason: ${why}${take > 0 ? ` · ${take} ${lot.unit || ''}`.trimEnd() + ' written off' : ''}` });
  return take;
}
function disposeLotUI(lotId, ingId) {
  if (!_inventoryFeatureOn()) { if (typeof proUpsell === 'function') proUpsell('inventory'); return; }
  const lot = (typeof getLot === 'function') ? getLot(lotId) : (db.lots || []).find(l => l.id === lotId);
  if (!lot || typeof showModal !== 'function') return;
  const rem = +(parseFloat(lot.qtyRemaining) || 0).toFixed(3);
  const st = (typeof lotStatus === 'function') ? lotStatus(lot, Date.now()) : {};
  // A lot whose QC failed starts on Out of spec (dogfooding 26 Nov).
  const pre = st.expired ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.0c796efee5", { defaultValue: "Expired" }) : ('Expired')) : (typeof flLotQcState === 'function' && flLotQcState(lot.id).word === 'fail') ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.d6a77c992f", { defaultValue: "Out of spec" }) : ('Out of spec')) : '';
  const _lotLbl = esc(lot.lotNumber || lot.uid), _u = esc(lot.unit || '');
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.5782f90ddf", { defaultValue: "Dispose lot" }) : ('Dispose lot')),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.5f46695746", { defaultValue: "<div style=\"margin-bottom:10px\"> <input type=\"hidden\" id=\"lot-dispose-mode\" value=\"all\" /> <span class=\"asm-toggle-group stock-mode-seg\" role=\"group\" aria-label=\"Write off\"> <button type=\"button\" class=\"asm-toggle on\" data-mode=\"all\" aria-pressed=\"true\" onclick=\"_lotDisposeSetMode('all')\">All ({{p0}} {{p1}})</button> <button type=\"button\" class=\"asm-toggle\" data-mode=\"part\" aria-pressed=\"false\" onclick=\"_lotDisposeSetMode('part')\">Part of it</button> </span> </div> <p id=\"lot-dispose-intro-all\" style=\"margin:0 0 10px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5\">Removes the remaining <strong>{{p2}} {{p3}}</strong> of lot <strong>{{p4}}</strong> from stock as a write-off (not usage, so the runout forecast is unaffected) and marks the lot <strong>Disposed</strong>. It stays on record for traceability; <strong>Restore</strong> undoes it.</p> <div id=\"lot-dispose-part\" style=\"display:none;margin:0 0 10px\"> <p style=\"margin:0 0 8px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5\">Writes off part of lot <strong>{{p5}}</strong> (not usage, so the runout forecast is unaffected). The lot stays active with the rest.</p> <label for=\"lot-dispose-qty\" style=\"display:block;font-size:12px;font-weight:600;margin-bottom:4px\">Amount to write off</label> <div class=\"fl-qty-row\" style=\"max-width:260px\"> <input id=\"lot-dispose-qty\" type=\"number\" step=\"any\" min=\"0\" placeholder=\"e.g. 10\" style=\"text-align:right\" oninput=\"_lotDisposePartPreview({{p6}}, '{{p7}}')\" /> <span class=\"fl-qty-unit-lock\" data-tip=\"A lot keeps the unit it was received in.\"><strong>{{p8}}</strong></span> </div> <div id=\"lot-dispose-after\" style=\"font-size:11.5px;color:var(--text-muted);margin-top:3px;min-height:15px\"></div> </div> <div class=\"lot-dispose-grid\"> <label for=\"lot-dispose-reason\">Reason</label> <label for=\"lot-dispose-note\">Note</label> <select id=\"lot-dispose-reason\">{{p9}}{{p10}}</select> <input id=\"lot-dispose-note\" type=\"text\" maxlength=\"200\" placeholder=\"e.g. Sent to hazardous-waste pickup 2026-09-24\" /> </div>", p0: esc(String(rem)), p1: _u, p2: esc(String(rem)), p3: _u, p4: _lotLbl, p5: _lotLbl, p6: esc(String(rem)), p7: escJsAttr(lot.unit || ''), p8: _u, p9: pre ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.467f04f83c", { defaultValue: "<option value=\"\" selected disabled>Choose a reason…</option>" }) : ('<option value="" selected disabled>Choose a reason…</option>')), p10: LOT_DISPOSE_REASONS.map(r => `<option${r === pre ? ' selected' : ''}>${r}</option>`).join('') }) : (`<div style="margin-bottom:10px">
       <input type="hidden" id="lot-dispose-mode" value="all" />
       <span class="asm-toggle-group stock-mode-seg" role="group" aria-label="Write off">
         <button type="button" class="asm-toggle on" data-mode="all" aria-pressed="true" onclick="_lotDisposeSetMode('all')">All (${esc(String(rem))} ${_u})</button>
         <button type="button" class="asm-toggle" data-mode="part" aria-pressed="false" onclick="_lotDisposeSetMode('part')">Part of it</button>
       </span>
     </div>
     <p id="lot-dispose-intro-all" style="margin:0 0 10px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5">Removes the remaining <strong>${esc(String(rem))} ${_u}</strong> of lot <strong>${_lotLbl}</strong> from stock as a write-off (not usage, so the runout forecast is unaffected) and marks the lot <strong>Disposed</strong>. It stays on record for traceability; <strong>Restore</strong> undoes it.</p>
     <div id="lot-dispose-part" style="display:none;margin:0 0 10px">
       <p style="margin:0 0 8px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5">Writes off part of lot <strong>${_lotLbl}</strong> (not usage, so the runout forecast is unaffected). The lot stays active with the rest.</p>
       <label for="lot-dispose-qty" style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">Amount to write off</label>
       <div class="fl-qty-row" style="max-width:260px">
         <input id="lot-dispose-qty" type="number" step="any" min="0" placeholder="e.g. 10" style="text-align:right" oninput="_lotDisposePartPreview(${esc(String(rem))}, '${escJsAttr(lot.unit || '')}')" />
         <span class="fl-qty-unit-lock" data-tip="A lot keeps the unit it was received in."><strong>${_u}</strong></span>
       </div>
       <div id="lot-dispose-after" style="font-size:11.5px;color:var(--text-muted);margin-top:3px;min-height:15px"></div>
     </div>
     <div class="lot-dispose-grid">
       <label for="lot-dispose-reason">Reason</label>
       <label for="lot-dispose-note">Note</label>
       <select id="lot-dispose-reason">${pre ? '' : '<option value="" selected disabled>Choose a reason…</option>'}${LOT_DISPOSE_REASONS.map(r => `<option${r === pre ? ' selected' : ''}>${r}</option>`).join('')}</select>
       <input id="lot-dispose-note" type="text" maxlength="200" placeholder="e.g. Sent to hazardous-waste pickup 2026-09-24" />
     </div>`)),
    () => {
      const reason = ((document.getElementById('lot-dispose-reason') || {}).value || '');
      // Only an expired lot gets a pre-filled reason; otherwise it must be picked.
      if (!reason) { flRefuse('Choose a reason for the disposal.', 'lot-dispose-reason'); return false; }
      const note = ((document.getElementById('lot-dispose-note') || {}).value || '').trim();
      if ((document.getElementById('lot-dispose-mode') || {}).value === 'part') {
        const q = parseFloat((document.getElementById('lot-dispose-qty') || {}).value);
        if (!isFinite(q) || q <= 0) { flRefuse('Enter the amount to write off.', 'lot-dispose-qty'); return false; }
        if (q >= rem - 1e-9) { flRefuse(`That's the whole lot (${rem} ${lot.unit || ''}). Choose "All" to dispose of it.`, 'lot-dispose-qty'); return false; }
        const took = _lotWriteOffPart(getLot(lotId), q, reason, note);
        if (!took) return false;
        const left = +((parseFloat((getLot(lotId) || {}).qtyRemaining) || 0).toFixed(4));
        if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.29280814a8", { defaultValue: "✓ Wrote off {{p0}} {{p1}} ({{p2}}). The lot stays active with {{p3}} {{p4}}.", p0: +took.toFixed(4), p1: lot.unit || '', p2: reason.toLowerCase(), p3: left, p4: lot.unit || '' }) : (`✓ Wrote off ${+took.toFixed(4)} ${lot.unit || ''} (${reason.toLowerCase()}). The lot stays active with ${left} ${lot.unit || ''}.`)));
        if (typeof renderIngredientDetail === 'function' && currentView === 'ingredient-detail') renderIngredientDetail(ingId);
        return;
      }
      const _hadQty = (parseFloat((getLot(lotId) || {}).qtyRemaining) || 0) > 0;
      _lotDispose(getLot(lotId), reason, note);
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.151a882ba1", { defaultValue: "✓ Lot disposed ({{p0}}): written off, still on record.", p0: reason.toLowerCase() }) : (`✓ Lot disposed (${reason.toLowerCase()}): written off, still on record.`)));
      if (_hadQty) _plannedShortToast(lot.ingredientId);   // an empty lot takes nothing from anyone
      if (typeof renderIngredientDetail === 'function' && currentView === 'ingredient-detail') renderIngredientDetail(ingId);
    }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.5782f90ddf", { defaultValue: "Dispose lot" }) : ('Dispose lot')));
  _lotDisposeDangerBtn();
  document.getElementById(pre ? 'lot-dispose-note' : 'lot-dispose-reason')?.focus();
}
// Partial write-off (build 33j): part of a lot is damaged / contaminated / out
// of spec. Same 'dispose' movement as a full disposal, so it's a WRITE-OFF (not
// usage: the runout forecast stays honest), tied to the lot; the lot stays
// active. Never takes more than is on hand (same guard as _lotDispose). Undo =
// Adjust › "= Set remaining" (a correction; Receive into would raise received).
function _lotWriteOffPart(lot, qty, reason, note) {
  if (!lot || !(qty > 0)) return 0;
  const ing = (db.ingredients || []).find(i => i.id === lot.ingredientId);
  const rem = +(parseFloat(lot.qtyRemaining) || 0).toFixed(6);
  const ohRaw = parseFloat(ing && ing.stockOnHand);
  const onHand = isFinite(ohRaw) ? ohRaw : 0;
  const take = +Math.min(qty, rem, Math.max(0, onHand)).toFixed(6);
  if (!(take > 0) || typeof recordStockMovement !== 'function') { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.2a02ca2042", { defaultValue: "Nothing on hand to write off." }) : ('Nothing on hand to write off.'))); return 0; }
  const why = `${reason}${note ? ': ' + note : ''}`;
  if (typeof _lotTrailWhy === 'function') _lotTrailWhy(lot.id, `Wrote off ${take} ${lot.unit || ''}`.trimEnd() + ` (${why})`);
  const m = recordStockMovement({ ingredientId: lot.ingredientId, delta: -take, unit: lot.unit || '', reason: 'dispose', lotId: lot.id,
    note: `Wrote off ${take} ${lot.unit || ''} of lot ${lot.lotNumber || lot.uid} (${why})` });
  return m ? take : 0;
}
function _lotDisposeSetMode(mode) {
  const hid = document.getElementById('lot-dispose-mode');
  if (hid) hid.value = mode;
  document.querySelectorAll('#modal-backdrop .stock-mode-seg .asm-toggle').forEach(b => {
    const on = b.dataset.mode === mode;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const part = mode === 'part';
  const a = document.getElementById('lot-dispose-intro-all'), p = document.getElementById('lot-dispose-part');
  if (a) a.style.display = part ? 'none' : '';
  if (p) p.style.display = part ? '' : 'none';
  const btn = document.querySelector('#modal-backdrop .modal-footer .btn-danger, #modal-backdrop .modal-footer .btn-primary');
  if (btn) btn.textContent = part ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.8e5ff8e286", { defaultValue: "Write off" }) : ('Write off')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.5782f90ddf", { defaultValue: "Dispose lot" }) : ('Dispose lot'));
  if (part) document.getElementById('lot-dispose-qty')?.focus();
}
function _lotDisposePartPreview(rem, unit) {
  const el = document.getElementById('lot-dispose-after');
  if (!el) return;
  const q = parseFloat((document.getElementById('lot-dispose-qty') || {}).value);
  if (!isFinite(q) || q <= 0) { el.textContent = ''; el.style.color = 'var(--text-muted)'; return; }
  const bad = q >= rem - 1e-9;
  el.textContent = bad ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.6741f2c54c", { defaultValue: "That's the whole lot. Choose \"All\" to dispose of it." }) : (`That's the whole lot. Choose "All" to dispose of it.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.c56f904bf5", { defaultValue: "After: {{p0}} {{p1}} left in the lot (now {{p2}})", p0: +(rem - q).toFixed(4), p1: unit, p2: rem }) : (`After: ${+(rem - q).toFixed(4)} ${unit} left in the lot (now ${rem})`));
  el.style.color = bad ? 'var(--danger)' : 'var(--text-muted)';
}
// A write-off confirms with the red button, like the app's other destructive
// confirmations (build 33i); showModal renders its submit as btn-primary.
function _lotDisposeDangerBtn() {
  const b = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
  if (b) { b.classList.remove('btn-primary'); b.classList.add('btn-danger'); }
}
// Restore asks first (build 33p): it shows when and why the lot was disposed,
// how much goes back, whether it returns on hold or available, warns when the
// lot has expired, and offers to restore earlier partial write-offs too (33q).
function restoreDisposedLotUI(lotId, ingId) {
  if (!_inventoryFeatureOn()) { if (typeof proUpsell === 'function') proUpsell('inventory'); return; }
  const lot = (typeof getLot === 'function') ? getLot(lotId) : (db.lots || []).find(l => l.id === lotId);
  if (!lot || lot.status !== 'disposed' || typeof showModal !== 'function') return;
  const label = lot.lotNumber || lot.uid;
  const unit = lot.unit || '';
  const muted = 'color:var(--text-muted,#64748b)';
  const q = +(parseFloat(lot.disposedQty) || 0).toFixed(6);
  const hold = lot.holdBeforeDispose && typeof lot.holdBeforeDispose === 'object' ? lot.holdBeforeDispose : null;
  const day = _lotLocalDay(lot.disposedAt);
  const why = [lot.disposeReason, lot.disposeNote].filter(Boolean).join(': ');
  const partial = _lotPartialWrittenOff(lot);
  const st = (typeof lotStatus === 'function') ? lotStatus(lot, Date.now()) : {};
  const expDay = flLocalDay(lot.expiryDate);
  const expWarn = st.expired
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.7910df0263", { defaultValue: "<div id=\"lot-restore-exp\" style=\"margin:0 0 10px;padding:8px 10px;border-radius:10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e);font-size:12.5px;line-height:1.5\"><strong>Expired {{p0}}.</strong> Restoring puts expired material back in stock{{p1}}.</div>", p0: esc(expDay), p1: hold ? '' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.db6412be35", { defaultValue: ", available to new batches and samples" }) : (', available to new batches and samples')) }) : (`<div id="lot-restore-exp" style="margin:0 0 10px;padding:8px 10px;border-radius:10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e);font-size:12.5px;line-height:1.5"><strong>Expired ${esc(expDay)}.</strong> Restoring puts expired material back in stock${hold ? '' : ', available to new batches and samples'}.</div>`))
    : '';
  const lands = hold
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.b98201af5f", { defaultValue: "It returns <strong>on hold</strong>, as it was when disposed{{p0}}.", p0: hold.reason ? ` (${esc(hold.reason)})` : '' }) : (`It returns <strong>on hold</strong>, as it was when disposed${hold.reason ? ` (${esc(hold.reason)})` : ''}.`))
    : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.da058888f5", { defaultValue: "It becomes available to new batches and samples again (FEFO/FIFO)." }) : ('It becomes available to new batches and samples again (FEFO/FIFO).'));
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.34b40f14a8", { defaultValue: "Restore disposed lot" }) : ('Restore disposed lot')),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.78a107d7d0", { defaultValue: "<div style=\"margin:0 0 10px;padding:8px 10px;border:1px solid var(--border);border-radius:10px;font-size:12.5px;line-height:1.6\"> Lot <strong>{{p0}}</strong> was disposed{{p1}}.<br> <span style=\"{{p2}}\">Reason:</span> {{p3}} </div> {{p4}} <p style=\"margin:0 0 10px;font-size:12.5px;line-height:1.5\">{{p5}} {{p6}}</p> {{p7}} <label for=\"lot-restore-note\" style=\"display:block;font-size:12px;font-weight:600;margin-bottom:4px\">Restore note <span style=\"font-weight:400;color:var(--text-muted)\">(kept in the audit trail)</span></label> <input id=\"lot-restore-note\" type=\"text\" maxlength=\"200\" placeholder=\"e.g. Disposed by mistake\" style=\"width:100%;height:38px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box\" />", p0: esc(label), p1: day ? ' ' + esc(day) : '', p2: muted, p3: why ? esc(why) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.e517f25413", { defaultValue: "<span style=\"{{p0}}\">none given</span>", p0: muted }) : (`<span style="${muted}">none given</span>`)), p4: expWarn, p5: q > 0 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.7b47fea7a0", { defaultValue: "<strong>{{p0}} {{p1}}</strong> goes back into stock.", p0: esc(String(q)), p1: esc(unit) }) : (`<strong>${esc(String(q))} ${esc(unit)}</strong> goes back into stock.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.458f749cc0", { defaultValue: "Nothing was written off (the lot was empty), so stock doesn't change." }) : ('Nothing was written off (the lot was empty), so stock doesn\'t change.')), p6: lands, p7: partial > 0 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.38e5dc825e", { defaultValue: "<label id=\"lot-restore-partial\" style=\"display:flex;gap:8px;align-items:flex-start;margin:0 0 10px;font-size:12.5px;line-height:1.5;cursor:pointer\"><input id=\"lot-restore-partial-chk\" type=\"checkbox\" style=\"width:14px;height:14px;margin-top:3px;accent-color:var(--primary)\" /><span>Also restore earlier partial write-offs ({{p0}} {{p1}})<br><span style=\"{{p2}}\">Left unticked, they stay written off.</span></span></label>", p0: esc(String(partial)), p1: esc(unit), p2: muted }) : (`<label id="lot-restore-partial" style="display:flex;gap:8px;align-items:flex-start;margin:0 0 10px;font-size:12.5px;line-height:1.5;cursor:pointer"><input id="lot-restore-partial-chk" type="checkbox" style="width:14px;height:14px;margin-top:3px;accent-color:var(--primary)" /><span>Also restore earlier partial write-offs (${esc(String(partial))} ${esc(unit)})<br><span style="${muted}">Left unticked, they stay written off.</span></span></label>`)) : '' }) : (`<div style="margin:0 0 10px;padding:8px 10px;border:1px solid var(--border);border-radius:10px;font-size:12.5px;line-height:1.6">
       Lot <strong>${esc(label)}</strong> was disposed${day ? ' ' + esc(day) : ''}.<br>
       <span style="${muted}">Reason:</span> ${why ? esc(why) : `<span style="${muted}">none given</span>`}
     </div>
     ${expWarn}
     <p style="margin:0 0 10px;font-size:12.5px;line-height:1.5">${q > 0 ? `<strong>${esc(String(q))} ${esc(unit)}</strong> goes back into stock.` : 'Nothing was written off (the lot was empty), so stock doesn\'t change.'} ${lands}</p>
     ${partial > 0 ? `<label id="lot-restore-partial" style="display:flex;gap:8px;align-items:flex-start;margin:0 0 10px;font-size:12.5px;line-height:1.5;cursor:pointer"><input id="lot-restore-partial-chk" type="checkbox" style="width:14px;height:14px;margin-top:3px;accent-color:var(--primary)" /><span>Also restore earlier partial write-offs (${esc(String(partial))} ${esc(unit)})<br><span style="${muted}">Left unticked, they stay written off.</span></span></label>` : ''}
     <label for="lot-restore-note" style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">Restore note <span style="font-weight:400;color:var(--text-muted)">(kept in the audit trail)</span></label>
     <input id="lot-restore-note" type="text" maxlength="200" placeholder="e.g. Disposed by mistake" style="width:100%;height:38px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box" />`)),
    () => {
      const note = ((document.getElementById('lot-restore-note') || {}).value || '').replace(/\s+/g, ' ').trim();
      const back = _lotRestore(lot, note);
      const alsoPart = partial > 0 && !!document.getElementById('lot-restore-partial-chk')?.checked;
      const extra = alsoPart ? _lotRestoreWriteOff(lot, partial, note) : 0;
      const total = +(q + extra).toFixed(6);
      if (typeof toast === 'function') toast(back === 'hold'
        ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.2cf6592ed3", { defaultValue: "✓ Lot restored{{p0}}, back on hold, as it was before disposal.", p0: total > 0 ? ` (${`${total} ${unit}`.trimEnd()})` : '' }) : (`✓ Lot restored${total > 0 ? ` (${`${total} ${unit}`.trimEnd()})` : ''}, back on hold, as it was before disposal.`))
        : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.1ebe5b7f3e", { defaultValue: "✓ Lot restored{{p0}}.", p0: total > 0 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.08e915f8f4", { defaultValue: "{{p0}} back in stock", p0: ` — ${total} ${unit}`.trimEnd() }) : (` — ${total} ${unit}`.trimEnd() + ' back in stock')) : '' }) : (`✓ Lot restored${total > 0 ? ` — ${total} ${unit}`.trimEnd() + ' back in stock' : ''}.`)));
      if (typeof renderIngredientDetail === 'function' && currentView === 'ingredient-detail') renderIngredientDetail(ingId);
    }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.cf7bf43c49", { defaultValue: "Restore" }) : ('Restore')));
  document.getElementById('lot-restore-note')?.focus();
}
// Net partial write-offs on a lot: everything written off minus the final
// disposal (which Restore undoes). 0 when there were none.
function _lotPartialWrittenOff(lot) {
  if (typeof consumersOfLot !== 'function') return 0;
  const d = consumersOfLot(db.stockMovements || [], lot.id).find(c => c.kind === 'disposed');
  const net = d ? d.qty : 0;
  const final = lot.status === 'disposed' ? (parseFloat(lot.disposedQty) || 0) : 0;
  return Math.max(0, +(net - final).toFixed(6));
}

// How much of a lot's partial write-offs can go back: all of them, but never
// past what the lot received (remaining ≤ received, build 33c).
function _lotWriteOffRoom(lot) {
  const partial = _lotPartialWrittenOff(lot);
  const recd = parseFloat(lot.qtyReceived);
  const rem = parseFloat(lot.qtyRemaining) || 0;
  const room = (isFinite(recd) && recd > 0) ? Math.max(0, +(recd - rem).toFixed(6)) : Infinity;
  return { partial, room, max: +Math.min(partial, room).toFixed(6) };
}
// Undo partial write-offs: a 'dispose-reverse' movement (the trace nets it
// against the write-offs, so "disposed (x)" shrinks) plus an audit line that
// says what happened. Returns the amount put back.
function _lotRestoreWriteOff(lot, qty, note) {
  lot = ((typeof getLot === 'function') && getLot(lot.id)) || lot;
  const { max } = _lotWriteOffRoom(lot);
  const put = +Math.min(parseFloat(qty) || 0, max).toFixed(6);
  if (!(put > 0) || typeof recordStockMovement !== 'function') return 0;
  const label = lot.lotNumber || lot.uid;
  const amt = `${put} ${lot.unit || ''}`.trimEnd();
  if (typeof _lotTrailWhy === 'function') _lotTrailWhy(lot.id, `Restored ${amt} written off${note ? ': ' + note : ''}`);
  const m = recordStockMovement({ ingredientId: lot.ingredientId, delta: put, unit: lot.unit || '', reason: 'dispose-reverse', lotId: lot.id,
    note: `Restored ${amt} written off from lot ${label}${note ? ` (${note})` : ''}` }, { silent: true });
  if (!m) return 0;
  if (typeof _audit === 'function') _audit('update', 'lot', lot.id, `Restored ${amt} written off from lot "${label}" · back in stock${note ? ` · note: "${note}"` : ''}`);
  // sync-exempt: this save only persists the audit line locally (it mirrors to
  // the workspace via onAudit); recordStockMovement already hooked the movement,
  // the lot and the ingredient.
  if (typeof saveDB === 'function') saveDB();
  return put;
}
function restoreWriteOffUI(lotId, ingId) {
  if (!_inventoryFeatureOn()) { if (typeof proUpsell === 'function') proUpsell('inventory'); return; }
  const lot = (typeof getLot === 'function') ? getLot(lotId) : (db.lots || []).find(l => l.id === lotId);
  if (!lot || lot.status === 'disposed' || typeof showModal !== 'function') return;
  const { partial, room, max } = _lotWriteOffRoom(lot);
  if (!(partial > 0)) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.1df52bcc8c", { defaultValue: "Nothing written off on this lot." }) : ('Nothing written off on this lot.'))); return; }
  const label = esc(lot.lotNumber || lot.uid);
  const u = esc(lot.unit || '');
  const muted = 'color:var(--text-muted,#64748b)';
  // The write-offs themselves (newest first), so you can see what you're undoing.
  const offs = (db.stockMovements || []).filter(m => m && m.lotId === lot.id && m.reason === 'dispose' && parseFloat(m.delta) < 0)
    .sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))).slice(0, 5)
    .map(m => {
      const why = String(m.note || '').replace(/^Wrote off [^(]*\((.*)\)$/, '$1');
      return `<li>${esc(_lotLocalDay(m.at) || '—')} · ${esc(String(+(-parseFloat(m.delta)).toFixed(6)))} ${u}${why && why !== m.note ? ` · <span style="${muted}">${esc(why)}</span>` : ''}</li>`;
    }).join('');
  const capNote = room < partial
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.aa4cdc9216", { defaultValue: "<div style=\"font-size:11.5px;{{p0}};margin-top:3px\">Up to {{p1}} {{p2}}: a lot can't hold more than it received ({{p3}} {{p4}}).</div>", p0: muted, p1: esc(String(max)), p2: u, p3: esc(String(+parseFloat(lot.qtyReceived).toFixed(6))), p4: u }) : (`<div style="font-size:11.5px;${muted};margin-top:3px">Up to ${esc(String(max))} ${u}: a lot can't hold more than it received (${esc(String(+parseFloat(lot.qtyReceived).toFixed(6)))} ${u}).</div>`))
    : '';
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.8a71d92bf6", { defaultValue: "Restore written-off amount" }) : ('Restore written-off amount')),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.e050df6c9a", { defaultValue: "<p style=\"margin:0 0 8px;font-size:12.5px;line-height:1.5\">Lot <strong>{{p0}}</strong> has <strong>{{p1}} {{p2}}</strong> written off. Restoring puts it back in stock and takes it off the lot's \"disposed\" total.</p> {{p3}} <label for=\"lot-rwo-qty\" style=\"display:block;font-size:12px;font-weight:600;margin-bottom:4px\">Amount to restore</label> <div class=\"fl-qty-row\" style=\"max-width:260px\"> <input id=\"lot-rwo-qty\" type=\"number\" step=\"any\" min=\"0\" value=\"{{p4}}\" style=\"text-align:right\" /> <span class=\"fl-qty-unit-lock\" data-tip=\"A lot keeps the unit it was received in.\"><strong>{{p5}}</strong></span> </div> {{p6}} <label for=\"lot-rwo-note\" style=\"display:block;font-size:12px;font-weight:600;margin:10px 0 4px\">Restore note <span style=\"font-weight:400;color:var(--text-muted)\">(kept in the audit trail)</span></label> <input id=\"lot-rwo-note\" type=\"text\" maxlength=\"200\" placeholder=\"e.g. Written off by mistake\" style=\"width:100%;height:38px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box\" />", p0: label, p1: esc(String(partial)), p2: u, p3: offs ? `<ul style="margin:0 0 10px;padding-left:18px;font-size:12px;line-height:1.6">${offs}</ul>` : '', p4: esc(String(max)), p5: u, p6: capNote }) : (`<p style="margin:0 0 8px;font-size:12.5px;line-height:1.5">Lot <strong>${label}</strong> has <strong>${esc(String(partial))} ${u}</strong> written off. Restoring puts it back in stock and takes it off the lot's "disposed" total.</p>
     ${offs ? `<ul style="margin:0 0 10px;padding-left:18px;font-size:12px;line-height:1.6">${offs}</ul>` : ''}
     <label for="lot-rwo-qty" style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">Amount to restore</label>
     <div class="fl-qty-row" style="max-width:260px">
       <input id="lot-rwo-qty" type="number" step="any" min="0" value="${esc(String(max))}" style="text-align:right" />
       <span class="fl-qty-unit-lock" data-tip="A lot keeps the unit it was received in."><strong>${u}</strong></span>
     </div>
     ${capNote}
     <label for="lot-rwo-note" style="display:block;font-size:12px;font-weight:600;margin:10px 0 4px">Restore note <span style="font-weight:400;color:var(--text-muted)">(kept in the audit trail)</span></label>
     <input id="lot-rwo-note" type="text" maxlength="200" placeholder="e.g. Written off by mistake" style="width:100%;height:38px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box" />`)),
    () => {
      const qty = parseFloat((document.getElementById('lot-rwo-qty') || {}).value);
      if (!(qty > 0)) { flRefuse('Enter an amount to restore.', 'lot-rwo-qty'); return false; }
      if (qty > max + 1e-9) { flRefuse(`At most ${max} ${lot.unit || ''} can be restored.`, 'lot-rwo-qty'); return false; }
      const note = ((document.getElementById('lot-rwo-note') || {}).value || '').replace(/\s+/g, ' ').trim();
      const put = _lotRestoreWriteOff(lot, qty, note);
      if (!put) return false;
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.5ddec643e1", { defaultValue: "✓ Restored {{p0}} to lot {{p1}}.", p0: `${put} ${lot.unit || ''}`.trimEnd(), p1: lot.lotNumber || lot.uid }) : (`✓ Restored ${`${put} ${lot.unit || ''}`.trimEnd()} to lot ${lot.lotNumber || lot.uid}.`)));
      if (typeof renderIngredientDetail === 'function' && currentView === 'ingredient-detail') renderIngredientDetail(ingId);
    }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.cf7bf43c49", { defaultValue: "Restore" }) : ('Restore')));
  const f = document.getElementById('lot-rwo-qty');
  if (f) { f.focus(); f.select(); }
}
// Puts a disposed lot's written-off quantity back and returns the status it
// lands in: 'hold' when it was held when disposed (the hold's reason and date
// come back too), else 'active'. The audit line keeps what the disposal was,
// since those fields are cleared from the lot.
function _lotRestore(lot, note) {
  const q = +(parseFloat(lot.disposedQty) || 0).toFixed(6);
  const label = lot.lotNumber || lot.uid;
  if (q > 0 && typeof recordStockMovement === 'function') {
    recordStockMovement({ ingredientId: lot.ingredientId, delta: q, unit: lot.unit || '', reason: 'dispose-reverse', lotId: lot.id, lotSetTo: q,
      note: `Restored disposed lot ${label}` });
  }
  const hold = lot.holdBeforeDispose && typeof lot.holdBeforeDispose === 'object' ? lot.holdBeforeDispose : null;
  const day = _lotLocalDay(lot.disposedAt);
  const why = [lot.disposeReason, lot.disposeNote].filter(Boolean).join(': ');
  const was = [day, why].filter(Boolean).join(', ');
  const status = hold ? 'hold' : 'active';
  if (typeof _lotTrailWhy === 'function') _lotTrailWhy(lot.id, `Restored from disposal${hold ? ', back on hold' : ''}${note ? ': ' + note : ''}`);
  if (typeof updateLot === 'function') updateLot(lot.id, {
    status, disposedAt: null, disposeReason: '', disposeNote: '', disposedQty: 0, holdBeforeDispose: null,
    ...(hold ? { holdReason: hold.reason || '', holdAt: hold.at || null } : {}),
  }, { summary: `Restored disposed lot "${label}"${was ? ` (disposed ${was})` : ''}${q > 0 ? ` · ${q} ${lot.unit || ''}`.trimEnd() + ' back in stock' : ''}${hold ? ' · back on hold' : ''}${note ? ` · note: "${note}"` : ''}` });
  return status;
}
// A stored ISO timestamp as the user's local calendar day ('' when missing).
function _lotLocalDay(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || isNaN(d)) return '';
  return (typeof flTodayIso === 'function') ? flTodayIso(d) : String(iso).slice(0, 10);
}

// Expired lots that still hold material (and aren't already disposed) — what
// the Inventory page's "Dispose expired" action offers to clear.
function _lotsExpiredWithStock() {
  const nowMs = Date.now();
  return (db.lots || []).filter(l => l && !l._trashed && !l.deletedAt && l.status !== 'disposed'
    && (parseFloat(l.qtyRemaining) || 0) > 0 && typeof lotStatus === 'function' && lotStatus(l, nowMs).expired);
}
function openDisposeExpiredModal() {
  if (!_inventoryFeatureOn()) { if (typeof proUpsell === 'function') proUpsell('inventory'); return; }
  const lots = _lotsExpiredWithStock().sort((a, b) => String(a.expiryDate || '').localeCompare(String(b.expiryDate || '')));
  if (!lots.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.cc62eab079", { defaultValue: "No expired lots with stock left." }) : ('No expired lots with stock left.'))); return; }
  const ingName = id => { const i = (db.ingredients || []).find(x => x.id === id); return i ? (i.name || i.uid) : '(unknown)'; };
  // What each lot writes off at its own price, and the total (dogfooding 11 Dec, month-end: 24 kg, but not the $36).
  const _ccy = (typeof getDisplayCurrency === 'function' && getDisplayCurrency()) || 'USD';
  const _val = l => (typeof _lotValueInDisplayCcy === 'function') ? _lotValueInDisplayCcy(l, _ccy) : null;
  const _money = v => (typeof formatMoney === 'function') ? formatMoney(v, _ccy) : '$' + (+v).toFixed(2);
  const rows = lots.map(l => `<label style="display:grid;grid-template-columns:18px 1fr auto auto auto;gap:10px;align-items:center;padding:5px 8px;border-bottom:1px solid var(--border);font-size:12.5px;cursor:pointer">
      <input type="checkbox" class="lot-dispose-chk" value="${esc(l.id)}" data-val="${_val(l) != null ? _val(l) : ''}" checked onchange="_lotDisposeTotal()" style="width:14px;height:14px;accent-color:var(--primary)" />
      <span><strong>${esc(ingName(l.ingredientId))}</strong> <span style="color:var(--text-muted)">· ${esc(l.lotNumber || l.uid)}</span></span>
      <span style="font-variant-numeric:tabular-nums">${esc(String(+(parseFloat(l.qtyRemaining) || 0).toFixed(3)))} ${esc(l.unit || '')}</span>
      <span style="font-variant-numeric:tabular-nums;color:var(--text-muted)">${_val(l) != null ? esc(_money(_val(l))) : 'no price'}</span>
      <span style="color:var(--dk-red-fg, #991b1b);font-size:11.5px;white-space:nowrap">expired ${esc(flLocalDay(l.expiryDate))}</span>
    </label>`).join('');
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.154d613e21", { defaultValue: "Dispose expired lots" }) : ('Dispose expired lots')),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.236106537a", { defaultValue: "<p style=\"margin:0 0 10px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5\">Writes off what's left of each ticked lot (not usage, so the runout forecast is unaffected) and marks it <strong>Disposed</strong>, reason <strong>Expired</strong>. Untick any you're retesting or keeping; each can be restored from its ingredient's Inventory tab.</p> <div style=\"max-height:320px;overflow:auto;border:1px solid var(--border);border-radius:8px\">{{p0}}</div> <div id=\"lot-dispose-total\" style=\"margin-top:6px;font-size:12.5px;text-align:right\"></div> <label style=\"display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:600;margin-top:10px\">Note <span style=\"font-weight:400;color:var(--text-muted)\">(optional, added to each)</span> <input id=\"lot-dispose-bulk-note\" type=\"text\" maxlength=\"200\" placeholder=\"e.g. Quarterly expired-stock cleanout\" style=\"padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px\" /></label>", p0: rows }) : (`<p style="margin:0 0 10px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5">Writes off what's left of each ticked lot (not usage, so the runout forecast is unaffected) and marks it <strong>Disposed</strong>, reason <strong>Expired</strong>. Untick any you're retesting or keeping; each can be restored from its ingredient's Inventory tab.</p>
     <div style="max-height:320px;overflow:auto;border:1px solid var(--border);border-radius:8px">${rows}</div>
     <div id="lot-dispose-total" style="margin-top:6px;font-size:12.5px;text-align:right"></div>
     <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:600;margin-top:10px">Note <span style="font-weight:400;color:var(--text-muted)">(optional, added to each)</span>
       <input id="lot-dispose-bulk-note" type="text" maxlength="200" placeholder="e.g. Quarterly expired-stock cleanout" style="padding:6px 8px;border:1px solid var(--border);border-radius:10px;font-size:13px" /></label>`)),
    () => {
      const ids = [...document.querySelectorAll('.lot-dispose-chk:checked')].map(c => c.value);
      if (!ids.length) { flRefuse('Tick at least one lot.'); return false; }
      const note = ((document.getElementById('lot-dispose-bulk-note') || {}).value || '').trim();
      const tot = _lotDisposeTotal();
      ids.forEach(id => _lotDispose(getLot(id), 'Expired', note));
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.45354ca503", { defaultValue: "✓ Disposed {{p0}} expired lot{{p1}}{{p2}}, still on record.", p0: ids.length, p1: ids.length === 1 ? '' : 's', p2: tot.text ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.ad8c1674b7", { defaultValue: ", {{p0}} written off", p0: tot.text }) : (', ' + tot.text + ' written off')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.d4bab1ada9", { defaultValue: ": written off" }) : (': written off')) }) : (`✓ Disposed ${ids.length} expired lot${ids.length === 1 ? '' : 's'}${tot.text ? ', ' + tot.text + ' written off' : ': written off'}, still on record.`)));
      if (typeof renderInventory === 'function' && currentView === 'inventory') renderInventory();
      else if (typeof renderMaterials === 'function' && currentView === 'materials') renderMaterials();
    }, true, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.b2eeb72c8c", { defaultValue: "Dispose" }) : ('Dispose')));
  _lotDisposeDangerBtn();
  _lotDisposeTotal();
}
// The ticked lots' value at their own prices: "$36.00 at the prices paid" (+ "N without a price"). {sum, text}.
function _lotDisposeTotal() {
  const ccy = (typeof getDisplayCurrency === 'function' && getDisplayCurrency()) || 'USD';
  const ticked = [...document.querySelectorAll('.lot-dispose-chk:checked')];
  let sum = 0, priced = 0;
  ticked.forEach(c => { const v = parseFloat(c.dataset.val); if (isFinite(v)) { sum += v; priced++; } });
  const unpriced = ticked.length - priced;
  const money = (typeof formatMoney === 'function') ? formatMoney(sum, ccy) : '$' + sum.toFixed(2);
  const text = priced ? `${money}${unpriced ? ` (${unpriced} without a price)` : ''}` : '';
  const el = document.getElementById('lot-dispose-total');
  if (el) el.innerHTML = ticked.length ? (priced ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.aaf5f9d31b", { defaultValue: "Written off: <strong>{{p0}}</strong> at the prices paid{{p1}}", p0: esc(money), p1: unpriced ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.ef06046360", { defaultValue: ", {{p0}} lot{{p1}} without a price", p0: unpriced, p1: unpriced === 1 ? '' : 's' }) : (`, ${unpriced} lot${unpriced === 1 ? '' : 's'} without a price`)) : '' }) : (`Written off: <strong>${esc(money)}</strong> at the prices paid${unpriced ? `, ${unpriced} lot${unpriced === 1 ? '' : 's'} without a price` : ''}`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.e2d555076c", { defaultValue: "No price on the ticked lots" }) : ('No price on the ticked lots'))) : '';
  return { sum: +sum.toFixed(2), text };
}

// Lots whose ingredient is gone (dogfooding 7 Dec: 17 stray demo lots in a cookie
// workspace pointed at ingredients that never existed there). A lot only opens
// from its ingredient's Inventory tab, so these had no way in: Needs Attention
// listed them as "(unknown)" and linked to the Ingredients list. This lists them
// and moves the ticked ones to Trash (restorable; no stock movement, as there is
// no ingredient whose on-hand they count toward).
function flOrphanLots() {
  const ids = new Set((db.ingredients || []).map(i => i && i.id));
  return (db.lots || []).filter(l => l && !l._trashed && !l.deletedAt && !ids.has(l.ingredientId));
}
function openOrphanLotsModal() {
  if (!_inventoryFeatureOn()) { if (typeof proUpsell === 'function') proUpsell('inventory'); return; }
  const lots = flOrphanLots().sort((a, b) => String(a.lotNumber || a.uid || '').localeCompare(String(b.lotNumber || b.uid || '')));
  if (!lots.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.e31814b1de", { defaultValue: "Every lot belongs to an ingredient." }) : ('Every lot belongs to an ingredient.'))); return; }
  const rows = lots.map(l => `<label style="display:grid;grid-template-columns:18px 1fr auto auto;gap:10px;align-items:center;padding:5px 8px;border-bottom:1px solid var(--border);font-size:12.5px;cursor:pointer">
      <input type="checkbox" class="lot-orphan-chk" value="${esc(l.id)}" checked style="width:14px;height:14px;accent-color:var(--primary)" />
      <span><strong translate="no">${esc(l.lotNumber || l.uid || '')}</strong> <span style="color:var(--text-muted)">· ${esc(l.uid || '')}${l.supplier ? ' · ' + esc(l.supplier) : ''}</span></span>
      <span style="font-variant-numeric:tabular-nums">${esc(String(+(parseFloat(l.qtyRemaining) || 0).toFixed(3)))} ${esc(l.unit || '')}</span>
      <span style="color:var(--text-muted);font-size:11.5px;white-space:nowrap">${l.expiryDate ? 'expires ' + esc(flLocalDay(l.expiryDate)) : 'no expiry'}</span>
    </label>`).join('');
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.88272edf09", { defaultValue: "Lots with no ingredient" }) : ('Lots with no ingredient')),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.7ec9035300", { defaultValue: "<p style=\"margin:0 0 10px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5\">These lots point to an ingredient that is not in this workspace, so they can't be opened or used. Ticked lots move to <strong>Trash</strong>, where you can restore them.</p> <div style=\"max-height:320px;overflow:auto;border:1px solid var(--border);border-radius:8px\">{{p0}}</div>", p0: rows }) : (`<p style="margin:0 0 10px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5">These lots point to an ingredient that is not in this workspace, so they can't be opened or used. Ticked lots move to <strong>Trash</strong>, where you can restore them.</p>
     <div style="max-height:320px;overflow:auto;border:1px solid var(--border);border-radius:8px">${rows}</div>`)),
    () => {
      const ids = [...document.querySelectorAll('.lot-orphan-chk:checked')].map(c => c.value);
      if (!ids.length) { flRefuse('Tick at least one lot.'); return false; }
      ids.forEach(id => deleteLot(id));
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.55ba309074", { defaultValue: "✓ Moved {{p0}} lot{{p1}} to Trash.", p0: ids.length, p1: ids.length === 1 ? '' : 's' }) : (`✓ Moved ${ids.length} lot${ids.length === 1 ? '' : 's'} to Trash.`)));
      if (typeof renderDashboard === 'function' && currentView === 'dashboard') renderDashboard();
      else if (typeof renderInventory === 'function' && currentView === 'inventory') renderInventory();
    }, true, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.b071bf80f7", { defaultValue: "Move to Trash" }) : ('Move to Trash')));
}

// Put a lot on hold (QC / recall): status='hold' blocks it from auto-consumption
// (planLotDraw/allocate skip it via _lotIsUsable) — existing usage is untouched.
// Reversible via releaseLotUI. Pro (whole lots feature is Pro).
// The Team trail (0180) writes a lot's change itself, from its fields: a hold's or a release's note, a write-off's
// reason, never stored on the lot, would be lost there (inventory sim, 18 Nov). The reason channel (0184) carries it
// with that one save, so the server's line reads "Updated AC-2405 · Reason: Released from hold: QA approved".
function _lotTrailWhy(lotId, why) {
  try { if (lotId && why && window.__pro && typeof window.__pro.setReason === 'function') window.__pro.setReason('lot', lotId, why); } catch (_) {}
}
// A lot whose incoming QC failed: the hold's reason, said for it (dogfooding 26 Nov: Hold lot on the failing report
// opened an empty reason, and Leo typed what the report already said). '' when its QC did not fail.
function _lotQcHoldWhy(lotId) {
  const q = typeof flLotQcState === 'function' ? flLotQcState(lotId) : null;
  if (!q || q.word !== 'fail' || typeof _evalPassFail !== 'function') return '';
  const bad = [], uids = [];
  (q.tests || []).forEach(t => {
    const ms = (t.measurements || []).filter(m => _evalPassFail(m, t.templateId) === 'fail');
    if (!ms.length) return;
    if (t.uid) uids.push(t.uid);
    ms.forEach(m => bad.push(`${m.parameter} ${m.value}${m.unit ? ' ' + m.unit : ''}`));
  });
  if (!bad.length) return 'Incoming QC out of spec';
  return `Incoming QC out of spec: ${bad.slice(0, 3).join(', ')}${uids.length ? ` (${uids.slice(0, 3).join(', ')})` : ''}`.slice(0, 200);
}
// What a lot hold does to the batches made with it (recall sim, 27 Nov; Jun: "should chain hold impact already shipped
// batch?"). A hold only stops what hasn't shipped, so they split three ways:
//   hold    — stock on hand (or not counted yet) and not held: offered, ticked
//   held    — already on hold (another lot, a complaint): its reason gains this lot, so it names every lot (Jun)
//   shipped — what already left, with the last shipment's date: a recall, not a hold
// A batch partly shipped sits in hold (or held) and in shipped. Failed / cancelled ones made nothing. A Planned batch
// that already drew from the lot is offered too, marked planned: once made it would ship (Jun, 28 Nov: Ethanol lot
// 20260910 offered none of its two planned batches).
function _lotHoldPlan(lotId) {
  const used = (typeof consumersOfLot === 'function') ? consumersOfLot(db.stockMovements || [], lotId) : [];
  const out = { hold: [], held: [], shipped: [] };
  const _live = b => b && !b._trashed && !b.deletedAt && !/^(cancel+ed|failed)$/i.test(String(b.status || '').trim());
  const direct = used.filter(c => c.kind === 'batch').map(c => (db.batches || []).find(b => b && b.id === c.id)).filter(_live);
  // The lot's material also sits in what was made FROM those batches: a rework or let-down (parentBatchId), and a batch
  // that took one as an intermediate ("From batch", 44a). Dogfood 17 Dec, round 8: holding the TiO2 lot offered the
  // mill base (0 kg left, all in the paint) and never the paint. Each names the batch it came through (via).
  const via = new Map(), seen = new Set(direct.map(b => b.id));
  for (let q = direct, n = 0; q.length && n < 10; n++) {
    const next = [];
    q.forEach(p => (db.batches || []).filter(x => _live(x) && !seen.has(x.id) && (x.parentBatchId === p.id
      || (x.actualComposition || []).some(c => c && c.fromBatchId === p.id && c.formulationId)
      || (typeof flBlendTook === 'function' && flBlendTook(x, p.id)))).forEach(x => {
      seen.add(x.id); via.set(x.id, p); next.push(x);
    }));
    q = next;
  }
  [...direct, ...[...via.keys()].map(id => (db.batches || []).find(b => b.id === id))]
    .sort((x, y) => String(x.uid || '').localeCompare(String(y.uid || '')))
    .forEach(b => {
      const s = typeof _batchStockSummary === 'function' ? _batchStockSummary(b) : { remaining: null, shipped: 0, unit: b.unit || '' };
      const unit = s.unit || b.unit || '';
      if (s.shipped > 0.0005) {
        const days = (Array.isArray(b.stockLedger) ? b.stockLedger : []).filter(e => e && e.kind === 'shipment').map(e => (typeof flLocalDay === 'function' ? flLocalDay(e.ts || e.at) : String(e.ts || e.at || ''))).filter(Boolean).sort();
        out.shipped.push({ b, qty: +(+s.shipped).toFixed(3), unit, last: days[days.length - 1] || '' });
      }
      const planned = /^planned$/i.test(String(b.status || '').trim());
      const v = via.get(b.id) || null;
      if (b.fgHold && b.fgHold.at && !b.fgHold.releasedAt) out.held.push({ b, via: v });
      else if (planned) out.hold.push({ b, onHand: null, unit, planned: true, via: v });
      else if (s.remaining == null || s.remaining > 0.0005) out.hold.push({ b, onHand: s.remaining == null ? null : +(+s.remaining).toFixed(3), unit, via: v });
    });
  return out;
}
// A list of names that may run long (a lot in 16 batches): the first few, then "+N more" that shows the rest in place.
// preventDefault: the list can sit inside a <label>, where a click would also flip its checkbox.
function _flMoreList(items, sep, first) {
  const n = first || 5;
  if (items.length <= n + 1) return items.join(sep);
  return items.slice(0, n).join(sep) + `<span hidden>${sep}${items.slice(n).join(sep)}</span> <a class="fl-more-link" role="button" style="cursor:pointer;color:var(--primary);white-space:nowrap" onclick="event.preventDefault();event.stopPropagation();this.previousElementSibling.hidden=false;this.remove()">+${items.length - n} more</a>`;
}
function holdLotUI(lotId, ingId) {
  if (!_inventoryFeatureOn()) { if (typeof proUpsell === 'function') proUpsell('inventory'); return; }
  const lot = (typeof getLot === 'function') ? getLot(lotId) : (db.lots || []).find(l => l.id === lotId);
  if (!lot || typeof showModal !== 'function') return;
  const lotNo = lot.lotNumber || lot.uid || 'this lot';
  const plan = typeof setBatchHold === 'function' ? _lotHoldPlan(lotId) : { hold: [], held: [], shipped: [] };
  const uidOf = b => esc(b.uid || b.id);
  // An expired lot is held for its date, not for its quality: what was made with it before then is fine, so the batch
  // boxes start unticked and the reason says the date (expiry sweep, 7 Dec: holding ACX-5521 ticked 12 batches and
  // added the expiry to a complaint hold on BATCH-0016).
  const expired = typeof _lotExpiredOn === 'function' && typeof _lotToday === 'function' && _lotExpiredOn(lot, _lotToday());
  const tick = expired ? '' : ' checked';
  const amt = (q, u) => `${esc((+q).toString())}${u ? ' ' + esc(u) : ''}`;
  const box = (tone, html) => `<div style="margin-top:10px;padding:8px 10px;border-radius:10px;font-size:12.5px;line-height:1.55;${tone === 'amber'
    ? 'background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e)'
    : 'border:1px solid var(--border)'}">${html}</div>`;
  const madeHtml = (plan.hold.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.04e4adf4db", { defaultValue: "<label style=\"display:flex;gap:8px;align-items:flex-start;margin-top:12px;font-size:12.5px;line-height:1.5;cursor:pointer\"><input id=\"lot-hold-batches\" type=\"checkbox\"{{p0}} style=\"flex:none;width:auto;height:auto;margin:3px 0 0\" /> <span>Also hold the {{p1}} made with it that could still ship: <span translate=\"no\">{{p2}}</span> <span style=\"color:var(--text-muted)\">(no shipment until released)</span></span></label>", p0: tick, p1: plan.hold.length === 1 ? 'batch' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.ebcbbf9c38", { defaultValue: "{{p0}} batches", p0: plan.hold.length }) : (plan.hold.length + ' batches')), p2: _flMoreList(plan.hold.map(h => uidOf(h.b) + (h.via ? ` via ${uidOf(h.via)}` : '') + (h.planned ? ' (planned)' : h.onHand != null ? ` (${amt(h.onHand, h.unit)} on hand)` : '')), ', ') }) : (`<label style="display:flex;gap:8px;align-items:flex-start;margin-top:12px;font-size:12.5px;line-height:1.5;cursor:pointer"><input id="lot-hold-batches" type="checkbox"${tick} style="flex:none;width:auto;height:auto;margin:3px 0 0" />
       <span>Also hold the ${plan.hold.length === 1 ? 'batch' : plan.hold.length + ' batches'} made with it that could still ship: <span translate="no">${_flMoreList(plan.hold.map(h => uidOf(h.b) + (h.via ? ` via ${uidOf(h.via)}` : '') + (h.planned ? ' (planned)' : h.onHand != null ? ` (${amt(h.onHand, h.unit)} on hand)` : '')), ', ')}</span> <span style="color:var(--text-muted)">(no shipment until released)</span></span></label>`)) : '')
    + (plan.held.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.b5e6cce942", { defaultValue: "<label style=\"display:flex;gap:8px;align-items:flex-start;margin-top:10px;font-size:12.5px;line-height:1.5;cursor:pointer\"><input id=\"lot-hold-name\" type=\"checkbox\"{{p0}} style=\"flex:none;width:auto;height:auto;margin:3px 0 0\" /> <span>Name lot <span translate=\"no\">{{p1}}</span> in the hold reason of {{p2}} already on hold: <span translate=\"no\">{{p3}}</span></span></label>", p0: tick, p1: esc(lotNo), p2: plan.held.length === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.c0828d0104", { defaultValue: "the batch" }) : ('the batch')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.5f67573f52", { defaultValue: "the batches" }) : ('the batches')), p3: _flMoreList(plan.held.map(h => uidOf(h.b)), ', ') }) : (`<label style="display:flex;gap:8px;align-items:flex-start;margin-top:10px;font-size:12.5px;line-height:1.5;cursor:pointer"><input id="lot-hold-name" type="checkbox"${tick} style="flex:none;width:auto;height:auto;margin:3px 0 0" />
       <span>Name lot <span translate="no">${esc(lotNo)}</span> in the hold reason of ${plan.held.length === 1 ? 'the batch' : 'the batches'} already on hold: <span translate="no">${_flMoreList(plan.held.map(h => uidOf(h.b)), ', ')}</span></span></label>`)) : '')
    + (plan.shipped.length ? box('amber', `<strong>Already shipped.</strong> A hold can't stop what has left: <span translate="no">${_flMoreList(plan.shipped.map(x => `${uidOf(x.b)}: ${amt(x.qty, x.unit)}${x.last ? ', last ' + esc(x.last) : ''}`), '; ')}</span>. Each batch's <strong>Trace</strong> on its Stock tab shows where it went.`) : '');
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.d197148267", { defaultValue: "Put lot on hold" }) : ('Put lot on hold')),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.539af4be44", { defaultValue: "<p style=\"margin:0 0 10px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5\">Blocks lot <strong>{{p0}}</strong> from being auto-consumed by new batches and samples (FEFO/FIFO skip it). Material already consumed is unaffected — run <strong>Trace</strong> to see where it went.</p> <label for=\"lot-hold-reason\" style=\"display:block;font-size:12px;font-weight:600;margin-bottom:4px\">Reason <span style=\"font-weight:400;color:var(--text-muted)\">(shown when hovering the lot's On hold badge)</span></label> <input id=\"lot-hold-reason\" type=\"text\" maxlength=\"200\" value=\"{{p1}}\" placeholder=\"e.g. QC hold, supplier recall notice 2026-09\" style=\"width:100%;height:38px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box\" />{{p2}}", p0: esc(lot.lotNumber || lot.uid), p1: esc(lot.holdReason || _lotQcHoldWhy(lot.id) || (expired ? 'Expired ' + flLocalDay(lot.expiryDate) : '')), p2: madeHtml }) : (`<p style="margin:0 0 10px;font-size:12.5px;color:var(--text-muted,#64748b);line-height:1.5">Blocks lot <strong>${esc(lot.lotNumber || lot.uid)}</strong> from being auto-consumed by new batches and samples (FEFO/FIFO skip it). Material already consumed is unaffected — run <strong>Trace</strong> to see where it went.</p>
     <label for="lot-hold-reason" style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">Reason <span style="font-weight:400;color:var(--text-muted)">(shown when hovering the lot's On hold badge)</span></label>
     <input id="lot-hold-reason" type="text" maxlength="200" value="${esc(lot.holdReason || _lotQcHoldWhy(lot.id) || (expired ? 'Expired ' + flLocalDay(lot.expiryDate) : ''))}" placeholder="e.g. QC hold, supplier recall notice 2026-09" style="width:100%;height:38px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box" />${madeHtml}`)),
    () => {
      const reason = ((document.getElementById('lot-hold-reason') || {}).value || '').trim();
      const alsoBatches = plan.hold.length && !!(document.getElementById('lot-hold-batches') || {}).checked;
      if (typeof _lotTrailWhy === 'function') _lotTrailWhy(lotId, `Put on hold${reason ? ': ' + reason : ''}`);
      const save = typeof setLotHold === 'function' ? setLotHold : updateLot;   // LR1: QA holds through lot.release
      const done = (typeof save === 'function') ? save(lotId, { status: 'hold', holdReason: reason, holdAt: (typeof now === 'function') ? now() : new Date().toISOString() },
        { summary: `Put lot "${lot.lotNumber || lot.uid}" on hold${reason ? ` · reason: "${reason}"` : ''}` }) : null;
      if (!done) return;   // refused (the role's toast says why): no success line
      let held = 0, named = 0;
      const lotWhy = `lot ${lotNo}${reason ? ' (on hold: ' + reason + ')' : ' (on hold)'}`;
      if (alsoBatches) {
        const why = `Made with ${lotWhy}`.slice(0, 200);
        const at = (typeof now === 'function') ? now() : new Date().toISOString(), by = (typeof flMyName === 'function' && flMyName()) || '';
        plan.hold.forEach(h => { if (setBatchHold(h.b.id, { reason: why, at, by, lots: [lotId] }, `Put on hold: ${why}`)) held++; });   // lots: what releasing frees it (28 Nov)
      }
      // A batch already on hold keeps its hold (date, who) and its reason gains this lot, unless it names it already or
      // the box is unticked.
      const nameHeld = plan.held.length && !!(document.getElementById('lot-hold-name') || {}).checked;
      if (nameHeld) plan.held.forEach(h => {
        const was = String((h.b.fgHold && h.b.fgHold.reason) || '');
        if (was.includes(lotNo)) return;
        const r = (was ? `${was}; also made with ${lotWhy}` : `Made with ${lotWhy}`).slice(0, 200);
        // A hold the lot dialog made (lots set) gains this lot; one put on by hand keeps no list, so no lot release frees it.
        const lots = Array.isArray(h.b.fgHold.lots) ? [...new Set([...h.b.fgHold.lots, lotId])] : undefined;
        if (setBatchHold(h.b.id, { ...h.b.fgHold, reason: r, ...(lots ? { lots } : {}) }, `Hold reason: also made with lot ${lotNo}`)) named++;
      });
      const parts = [held ? `${held === 1 ? '1 batch' : held + ' batches'} held` : '', named ? `${named === 1 ? '1 held batch names' : named + ' held batches name'} it` : '',
        plan.shipped.length ? `${plan.shipped.length === 1 ? '1 batch has' : plan.shipped.length + ' batches have'} shipped: trace ${plan.shipped.length === 1 ? 'it' : 'them'}` : ''].filter(Boolean);
      if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.1cf5583725", { defaultValue: "✓ Lot on hold{{p0}}. New batches and samples skip the lot.", p0: parts.length ? '; ' + parts.join(', ') : '' }) : (`✓ Lot on hold${parts.length ? '; ' + parts.join(', ') : ''}. New batches and samples skip the lot.`)), parts.length ? 'success' : undefined, parts.length ? { duration: 9000 } : undefined);
      if ((parseFloat(lot.qtyRemaining) || 0) > 0) _plannedShortToast(lot.ingredientId);   // an empty lot takes nothing from anyone
      if (typeof renderIngredientDetail === 'function' && currentView === 'ingredient-detail') renderIngredientDetail(ingId);
      else if (currentView === 'test-detail' && typeof renderTestDetail === 'function' && window._trDetailId) renderTestDetail(window._trDetailId);   // Hold lot on a QC report (26 Nov)
    }, false, null, (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.e28e3b1a61", { defaultValue: "Put on hold" }) : ('Put on hold')));
  document.getElementById('lot-hold-reason')?.focus();
}
// Release asks first (build 33n): a hold is usually a QC gate, and one misclick
// used to put the lot straight back into auto-consumption. The confirm shows
// why and how long it was held, warns when the lot has expired or expires soon,
// and takes a release note (may be blank) that goes into the audit line.
// LR2 (0255): on Team with signatures on, the release is an e-signature (password, and a fresh authenticator code where
// the workspace requires one), made by the server (fl_lot_release); a plain save that releases is refused there.
function _lotReleaseSigns() {
  try { return Array.isArray(window.flMyCaps) && typeof _flRvSignOn === 'function' && _flRvSignOn() && !!(window.__pro && typeof window.__pro.releaseLot === 'function'); }
  catch (_) { return false; }
}
// What the QC says, in the release dialog. It warned only on a failure; a pass, a report no reviewer approved, a
// sample nobody tested and a result the releaser recorded themself all read the same: nothing (replacement-lot sim).
function _lotReleaseQcNote(lot) {
  const q = flLotQcState(lot.id);
  if (q.word === 'fail') return '';   // the red warning below says it
  const box = (tone, html) => `<div id="lot-release-qc" data-qc="${q.word || 'nosample'}" style="margin:0 0 10px;padding:8px 10px;border-radius:10px;font-size:12.5px;line-height:1.5;${tone === 'ok'
    ? 'background:var(--dk-green-bg2, #dcfce7);border:1px solid var(--dk-green-line, #bbf7d0);color:var(--dk-green-fg, #15803d)'
    : 'background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e)'}">${html}</div>`;
  const ids = list => `<span translate="no">${list.map(x => esc(x.uid || '')).filter(Boolean).join(', ')}</span>`;
  if (!q.word) return /qc|quality|test/i.test(String(lot.holdReason || '')) ? box('warn', '<strong>No QC sample</strong> has been taken from this lot.') : '';
  if (q.word === 'none') return box('warn', `<strong>Not tested yet:</strong> ${ids(q.samples)} has no test report.`);
  if (q.word === 'open') return box('warn', `<strong>Incoming QC is not finished:</strong> ${ids(q.samples)}.`);
  const more = [];
  if (q.unapproved.length) {
    // One click from here (dogfooding 30 Nov: Leo was told the report wasn't approved, and had to go and find Send for review).
    const toSend = q.unapproved.filter(t => t && t.id && typeof flReviewState === 'function' && flReviewState(t) !== 'sent');
    const can = toSend.length && typeof flReviewAct === 'function' && Array.isArray(window.flMyCaps) && window.flMyCaps.includes('result.enter');
    const sent = q.unapproved.length - toSend.length;
    more.push(`${ids(q.unapproved)} ${q.unapproved.length === 1 ? 'has' : 'have'} not been approved by a reviewer.${sent && !toSend.length ? ' Sent for review.' : ''}${can
      ? ` <a class="lot-qc-send" style="cursor:pointer;font-weight:600;color:inherit;text-decoration:underline;white-space:nowrap" onclick="_lotQcSendForReview(this,'${toSend.map(t => escJsAttr(t.id)).join(',')}')">Send ${toSend.length === 1 ? 'it' : 'them'} for review</a>` : ''}`);
  }
  if (q.mine.length) more.push('You recorded this result yourself.');
  return box(more.length ? 'warn' : 'ok', `<strong>Incoming QC passed</strong> (${ids(q.tests)}${q.reviewOn && !q.unapproved.length ? ', approved' : ''}).${more.length ? ' ' + more.join(' ') : ''}`);
}
async function _lotQcSendForReview(el, idsCsv) {
  if (!el || el.dataset.busy) return;
  el.dataset.busy = '1'; el.style.opacity = '.6';
  let ok = 0;
  for (const id of String(idsCsv || '').split(',').filter(Boolean)) { try { await flReviewAct('testResult', id, 'send'); ok++; } catch (_) {} }
  const span = document.createElement('span'); span.style.fontWeight = '600';
  span.textContent = ok ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.e45b4b1258", { defaultValue: "Sent for review." }) : ('Sent for review.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.5fdbffc6c8", { defaultValue: "Could not send it. Open the report and try again." }) : ('Could not send it. Open the report and try again.'));
  el.replaceWith(span);
}
// Batches that were waiting on an ingredient: planned and short of it, or started without their stock.
function flBatchesWaitingOn(ingId) {
  const out = [];
  (db.batches || []).forEach(b => {
    if (!b || b._trashed || b.deletedAt) return;
    try {
      if (batchStockDeferred(b) && flBatchShortfalls(b).some(x => x.ing.id === ingId)) out.push({ b, why: 'planned' });
      else if (batchOwesStock(b) && computeBatchAdjustment(b).some(r => r.ing && r.ing.id === ingId && r.delta < -1e-9)) out.push({ b, why: 'owes' });
    } catch (_) {}
  });
  return out;
}
function _lotReleasedToast(waiting, newExp, nBatches) {
  if (typeof toast !== 'function') return;
  const head = (newExp ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.e6db0d966b", { defaultValue: "✓ Lot released, expires {{p0}}.", p0: newExp }) : (`✓ Lot released, expires ${newExp}.`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.4d84558d52", { defaultValue: "✓ Lot released. Batches and samples can draw from it again." }) : ('✓ Lot released. Batches and samples can draw from it again.')))
    + (nBatches ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.3bbfa91d53", { defaultValue: "{{p0}} released with it.", p0: nBatches === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.b57169b2c9", { defaultValue: "1 batch" }) : ('1 batch')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.ebcbbf9c38", { defaultValue: "{{p0}} batches", p0: nBatches }) : (nBatches + ' batches')) }) : (` ${nBatches === 1 ? '1 batch' : nBatches + ' batches'} released with it.`)) : '');
  if (!waiting || !waiting.length) { toast(head); return; }
  const names = waiting.slice(0, 3).map(w => `${w.b.uid || 'batch'} (${w.why === 'planned' ? 'planned' : 'stock not taken'}${w.b.preparedBy ? ', ' + w.b.preparedBy : ''})`).join(', ');
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.8e1084a31e", { defaultValue: "{{p0}} Waiting on this ingredient: {{p1}}{{p2}}.", p0: head, p1: names, p2: waiting.length > 3 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.1deea2ca50", { defaultValue: ", and more" }) : (', and more')) : '' }) : (`${head} Waiting on this ingredient: ${names}${waiting.length > 3 ? ', and more' : ''}.`)), 'success', { duration: 10000 });
}
function _lotReleaseQcWarn(lot) {
  const bad = _lotQcFailed(lot.id); if (!bad.length) return _lotReleaseQcNote(lot);
  return `<div id="lot-release-qc" style="margin:0 0 10px;padding:8px 10px;border-radius:10px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);color:var(--dk-red-fg, #991b1b);font-size:12.5px;line-height:1.5"><strong>Incoming QC is out of spec</strong> (<span translate="no">${bad.map(x => esc(x.uid || 'sample')).join(', ')}</span>). Releasing makes this lot usable in batches. To write it off, use <strong>Dispose</strong>.</div>`;
}
// Releasing a lot frees the batches held only for it (Jun, 28 Nov). A batch qualifies when its hold came from the lot
// dialog (fgHold.lots; before that, a reason in the lot dialog's own words, "Made with lot X…") and nothing else stands:
// another lot on its hold or among its draws still on hold or disposed out of spec, or its latest test report out of
// spec. A hold put on by hand in other words is never offered.
//   free  — released with the lot (ticked)
//   stays — held for something else, said why
function _lotReleasePlan(lotId) {
  const lot = (db.lots || []).find(l => l && l.id === lotId);
  const out = { free: [], stays: [] };
  if (!lot) return out;
  const lotNo = String(lot.lotNumber || lot.uid || '');
  const byNo = no => (db.lots || []).find(l => l && !l._trashed && String(l.lotNumber || l.uid || '') === no);
  const bad = l => l && l.id !== lotId && (l.status === 'hold' || (l.status === 'disposed' && /spec|contaminat|recall/i.test(l.disposeReason || '')));
  (db.batches || []).forEach(b => {
    if (!b || b._trashed || b.deletedAt || !(b.fgHold && b.fgHold.at && !b.fgHold.releasedAt)) return;
    const h = b.fgHold, reason = String(h.reason || '');
    let lots = null;
    if (Array.isArray(h.lots)) { if (!h.lots.includes(lotId)) return; lots = h.lots.map(id => (db.lots || []).find(l => l && l.id === id)).filter(Boolean); }
    else {
      // Before 28 Nov: only the lot dialog's words count ("Made with lot X (on hold…)", "…; also made with lot Y…").
      if (!/^Made with lot /.test(reason)) return;
      const named = [...reason.matchAll(/[Mm]ade with lot (.+?)(?= \(on hold|;|$)/g)].map(m => m[1]);
      if (!named.includes(lotNo)) return;
      if (reason.replace(/(^|; also )[Mm]ade with lot .+?(?: \(on hold[^)]*\))?(?=;|$)/g, '').trim()) return;   // words of someone's own
      lots = named.map(byNo).filter(Boolean);
    }
    const why = [];
    lots.filter(bad).forEach(l => why.push(`lot ${l.lotNumber || l.uid} ${l.status === 'hold' ? 'still on hold' : 'disposed'}`));
    try {
      (typeof lotsUsedInBatch === 'function' ? lotsUsedInBatch(db.stockMovements || [], b.id) : [])
        .map(u => (db.lots || []).find(l => l && l.id === u.lotId)).filter(bad)
        .forEach(l => { const w = `lot ${l.lotNumber || l.uid} ${l.status === 'hold' ? 'still on hold' : 'disposed'}`; if (!why.includes(w)) why.push(w); });
    } catch (_) {}
    try { if (typeof flBatchAlerts === 'function' && flBatchAlerts(b).some(a => a.k === 'test')) why.push('latest test out of spec'); } catch (_) {}
    (why.length ? out.stays : out.free).push({ b, why });
  });
  const byUid = (x, y) => String(x.b.uid || '').localeCompare(String(y.b.uid || ''));
  out.free.sort(byUid); out.stays.sort(byUid);
  return out;
}
function _lotReleasePlanHtml(plan) {
  const uidOf = b => esc(b.uid || b.id);
  return (plan.free.length ? `<label style="display:flex;gap:8px;align-items:flex-start;margin:0 0 10px;font-size:12.5px;line-height:1.5;cursor:pointer"><input id="lot-release-batches" type="checkbox" checked style="flex:none;width:auto;height:auto;margin:3px 0 0" />
       <span>Also release the ${plan.free.length === 1 ? 'batch' : plan.free.length + ' batches'} held only for this lot: <span translate="no">${_flMoreList(plan.free.map(f => uidOf(f.b)), ', ')}</span></span></label>` : '')
    + (plan.stays.length ? `<div style="margin:0 0 10px;padding:8px 10px;border:1px solid var(--border);border-radius:10px;font-size:12.5px;line-height:1.55">Stays on hold: <span translate="no">${_flMoreList(plan.stays.map(x => `${uidOf(x.b)} (${esc(x.why.join(', '))})`), '; ')}</span>.</div>` : '');
}
// The tick box is read before the release (the signed path closes the dialog first); the batches are released only
// after the lot's release went through. Each freed batch's history says it went with the lot, and who signed.
function _lotReleaseBatchesPrep(plan) {
  const box = document.getElementById('lot-release-batches');
  return (plan && plan.free.length && box && box.checked) ? plan.free.slice() : [];
}
function _lotReleaseBatchesGo(free, lot, signer) {
  if (!free.length || typeof setBatchHold !== 'function') return 0;
  const lotNo = lot.lotNumber || lot.uid;
  let n = 0;
  free.forEach(f => { if (setBatchHold(f.b.id, null, `Released with lot ${lotNo}${signer ? ' (signed by ' + signer + ')' : ''}`)) n++; });
  return n;
}
// A lot from a source the ingredient doesn't list as qualified (supplier drill, 29 Nov: the first Kronos lot released
// with no word that Kronos wasn't an approved source). Said, not refused: a qualification lot is released on purpose.
function _lotReleaseSourceWarn(lot) {
  try {
    const ing = (db.ingredients || []).find(i => i && i.id === lot.ingredientId);
    if (!ing || typeof resolveLotSource !== 'function') return '';
    const src = resolveLotSource(lot, ing);
    const who = esc(String(lot.supplier || (src && src.supplier) || 'its supplier'));
    const st = src ? (typeof _srcStatus === 'function' ? _srcStatus(src.status) : src.status) : null;
    if (st === 'qualified') return '';
    const what = !src ? `${who} is not an approved source for ${esc(ing.name || 'this ingredient')}`
      : st === 'disqualified' ? `${who} is a <strong>disqualified</strong> source for ${esc(ing.name || 'this ingredient')}`
      : `${who} is on trial as a source for ${esc(ing.name || 'this ingredient')}`;
    return `<div id="lot-release-src" style="margin:0 0 10px;padding:8px 10px;border-radius:10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e);font-size:12.5px;line-height:1.5">${what}. Release it as a qualification lot on purpose, or add the source under the ingredient's Approved sources first.</div>`;
  } catch (_) { return ''; }
}
async function releaseLotUI(lotId, ingId, err) {
  if (!_inventoryFeatureOn()) { if (typeof proUpsell === 'function') proUpsell('inventory'); return; }
  const lot = (typeof getLot === 'function') ? getLot(lotId) : (db.lots || []).find(l => l.id === lotId);
  if (!lot || typeof showModal !== 'function') return;
  const signs = _lotReleaseSigns();
  if (signs && err == null && window.flMfaSignReady && !(await window.flMfaSignReady())) return;
  const label = lot.lotNumber || lot.uid;
  const muted = 'color:var(--text-muted,#64748b)';
  const held = lot.holdAt ? new Date(lot.holdAt) : null;
  const heldOk = held && !isNaN(held);
  const heldDays = heldOk ? Math.max(0, Math.floor((Date.now() - held.getTime()) / 86400000)) : null;
  const heldFor = heldDays == null ? '' : heldDays === 0 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.7e6111f6a0", { defaultValue: "since today" }) : ('since today')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.87471619df", { defaultValue: "for {{p0}} day{{p1}} (since {{p2}})", p0: heldDays, p1: heldDays === 1 ? '' : 's', p2: _lotReleaseDay(held) }) : (`for ${heldDays} day${heldDays === 1 ? '' : 's'} (since ${_lotReleaseDay(held)})`));
  const st = (typeof lotStatus === 'function') ? lotStatus(lot, Date.now()) : {};
  const expDay = flLocalDay(lot.expiryDate);
  const expWarn = st.expired
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.5c1885aca7", { defaultValue: "<div id=\"lot-release-exp\" style=\"margin:0 0 10px;padding:8px 10px;border-radius:10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e);font-size:12.5px;line-height:1.5\"><strong>Expired {{p0}}.</strong> Retest passed? Set a new expiry below. To write it off, use <strong>Dispose</strong>.</div>", p0: esc(expDay) }) : (`<div id="lot-release-exp" style="margin:0 0 10px;padding:8px 10px;border-radius:10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e);font-size:12.5px;line-height:1.5"><strong>Expired ${esc(expDay)}.</strong> Retest passed? Set a new expiry below. To write it off, use <strong>Dispose</strong>.</div>`))
    : st.expiringSoon
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.96e1f3b985", { defaultValue: "<div id=\"lot-release-exp\" style=\"margin:0 0 10px;font-size:12.5px;color:var(--dk-amber-fg, #92400e)\">Expires {{p0}} ({{p1}}).</div>", p0: st.daysToExpiry === 0 ? 'today' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.6969d9a01d", { defaultValue: "in {{p0}} day{{p1}}", p0: st.daysToExpiry, p1: st.daysToExpiry === 1 ? '' : 's' }) : (`in ${st.daysToExpiry} day${st.daysToExpiry === 1 ? '' : 's'}`)), p1: esc(expDay) }) : (`<div id="lot-release-exp" style="margin:0 0 10px;font-size:12.5px;color:var(--dk-amber-fg, #92400e)">Expires ${st.daysToExpiry === 0 ? 'today' : `in ${st.daysToExpiry} day${st.daysToExpiry === 1 ? '' : 's'}`} (${esc(expDay)}).</div>`))
      : '';
  const relPlan = _lotReleasePlan(lotId);
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.d02989c6a1", { defaultValue: "Release lot from hold" }) : ('Release lot from hold')),
    (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.27a98a258d", { defaultValue: "<div style=\"margin:0 0 10px;padding:8px 10px;border:1px solid var(--border);border-radius:10px;font-size:12.5px;line-height:1.6\"> Lot <strong>{{p0}}</strong> has been on hold{{p1}}.<br> <span style=\"{{p2}}\">Reason:</span> {{p3}} </div> {{p4}} {{p5}} {{p6}} {{p7}} {{p8}} <p style=\"margin:0 0 10px;font-size:12.5px;{{p9}};line-height:1.5\">New batches and samples can draw from it again (FEFO/FIFO).</p> <label for=\"lot-release-note\" style=\"display:block;font-size:12px;font-weight:600;margin-bottom:4px\">Release note <span style=\"font-weight:400;color:var(--text-muted)\">(kept in the audit trail)</span></label> <input id=\"lot-release-note\" type=\"text\" maxlength=\"200\" placeholder=\"e.g. Retest passed, CoA OK\" style=\"width:100%;height:38px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box\" /> <label for=\"lot-release-exp-date\" style=\"display:block;font-size:12px;font-weight:600;margin:12px 0 4px\">New expiry date <span style=\"font-weight:400;color:var(--text-muted)\">(optional{{p10}})</span>{{p11}}</label> <input id=\"lot-release-exp-date\" type=\"date\" value=\"\" style=\"height:38px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px\" /> {{p12}}", p0: esc(label), p1: heldFor ? ' ' + esc(heldFor) : '', p2: muted, p3: lot.holdReason ? esc(lot.holdReason) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.e517f25413", { defaultValue: "<span style=\"{{p0}}\">none given</span>", p0: muted }) : (`<span style="${muted}">none given</span>`)), p4: expWarn, p5: _lotReleaseSourceWarn(lot), p6: _lotReleaseQcWarn(lot), p7: _lotHeldDrawsHtml(lot), p8: _lotReleasePlanHtml(relPlan), p9: muted, p10: expDay ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.4ae01c5e12", { defaultValue: ", now {{p0}}", p0: esc(expDay) }) : (', now ' + esc(expDay))) : '', p11: typeof flDateQuickHtml === 'function' ? flDateQuickHtml('lot-release-exp-date', { add: [[3, 'm'], [6, 'm'], [1, 'y']] }) : '', p12: signs ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.f48f0b0fee", { defaultValue: "<p style=\"margin:14px 0 6px;font-size:12.5px;line-height:1.5\">Meaning: <strong>Released</strong>. Your signature, the lot as you see it and the server's time are kept with the release.</p>{{p0}}", p0: _flRvSignFields(err) }) : (`<p style="margin:14px 0 6px;font-size:12.5px;line-height:1.5">Meaning: <strong>Released</strong>. Your signature, the lot as you see it and the server's time are kept with the release.</p>${_flRvSignFields(err)}`)) : '' }) : (`<div style="margin:0 0 10px;padding:8px 10px;border:1px solid var(--border);border-radius:10px;font-size:12.5px;line-height:1.6">
       Lot <strong>${esc(label)}</strong> has been on hold${heldFor ? ' ' + esc(heldFor) : ''}.<br>
       <span style="${muted}">Reason:</span> ${lot.holdReason ? esc(lot.holdReason) : `<span style="${muted}">none given</span>`}
     </div>
     ${expWarn}
     ${_lotReleaseSourceWarn(lot)}
     ${_lotReleaseQcWarn(lot)}
     ${_lotHeldDrawsHtml(lot)}
     ${_lotReleasePlanHtml(relPlan)}
     <p style="margin:0 0 10px;font-size:12.5px;${muted};line-height:1.5">New batches and samples can draw from it again (FEFO/FIFO).</p>
     <label for="lot-release-note" style="display:block;font-size:12px;font-weight:600;margin-bottom:4px">Release note <span style="font-weight:400;color:var(--text-muted)">(kept in the audit trail)</span></label>
     <input id="lot-release-note" type="text" maxlength="200" placeholder="e.g. Retest passed, CoA OK" style="width:100%;height:38px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px;box-sizing:border-box" />
     <label for="lot-release-exp-date" style="display:block;font-size:12px;font-weight:600;margin:12px 0 4px">New expiry date <span style="font-weight:400;color:var(--text-muted)">(optional${expDay ? ', now ' + esc(expDay) : ''})</span>${typeof flDateQuickHtml === 'function' ? flDateQuickHtml('lot-release-exp-date', { add: [[3, 'm'], [6, 'm'], [1, 'y']] }) : ''}</label>
     <input id="lot-release-exp-date" type="date" value="" style="height:38px;padding:0 12px;border:1px solid var(--border);border-radius:10px;font-size:14px" />
     ${signs ? `<p style="margin:14px 0 6px;font-size:12.5px;line-height:1.5">Meaning: <strong>Released</strong>. Your signature, the lot as you see it and the server's time are kept with the release.</p>${_flRvSignFields(err)}` : ''}`)),
    () => {
      if (signs) { _lotReleaseSign(lot, ingId, relPlan); return false; }
      const note = ((document.getElementById('lot-release-note') || {}).value || '').replace(/\s+/g, ' ').trim();
      const newExp = ((document.getElementById('lot-release-exp-date') || {}).value || '').trim();
      let waiting = []; try { waiting = flBatchesWaitingOn(lot.ingredientId); } catch (_) {}
      const freed = _lotReleaseBatchesPrep(relPlan);
      if (!_lotRelease(lot, note, /^\d{4}-\d{2}-\d{2}$/.test(newExp) ? newExp : null)) return;   // refused: no success line
      const nB = _lotReleaseBatchesGo(freed, lot);
      _lotReleasedToast(waiting, /^\d{4}-\d{2}-\d{2}$/.test(newExp) ? newExp : '', nB);
      if (typeof renderIngredientDetail === 'function' && currentView === 'ingredient-detail') renderIngredientDetail(ingId);
    }, false, null, signs ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.f475349c81", { defaultValue: "Sign and release" }) : ('Sign and release')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.f46489caa2", { defaultValue: "Release" }) : ('Release')));
  document.getElementById('lot-release-note')?.focus();
  if (signs && typeof _flRvEnterSubmits === 'function') _flRvEnterSubmits();
}
// The signed release: the note, the new expiry and the password go to the server together; a signing problem is said
// in the dialog (wrong password, locked, name needed), anything else closes it with a toast.
async function _lotReleaseSign(lot, ingId, relPlan) {
  const freed = _lotReleaseBatchesPrep(relPlan || { free: [] });
  const note = ((document.getElementById('lot-release-note') || {}).value || '').replace(/\s+/g, ' ').trim();
  const newExp = ((document.getElementById('lot-release-exp-date') || {}).value || '').trim();
  const v = await _flRvSignRead(); if (!v) return;
  const d = await window.__pro.releaseLot({ id: lot.id, seen: lot.updatedAt || null, note, expiry: /^\d{4}-\d{2}-\d{2}$/.test(newExp) ? newExp : null, password: v.pw });
  if (d && d.ok) {
    if (typeof closeModal === 'function') closeModal();
    const nB = _lotReleaseBatchesGo(freed, lot, d.signing ? d.signer : '');
    const also = nB ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.3bbfa91d53", { defaultValue: "{{p0}} released with it.", p0: nB === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.b57169b2c9", { defaultValue: "1 batch" }) : ('1 batch')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.ebcbbf9c38", { defaultValue: "{{p0}} batches", p0: nB }) : (nB + ' batches')) }) : (` ${nB === 1 ? '1 batch' : nB + ' batches'} released with it.`)) : '';
    toast(d.signing ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.8363d61ae8", { defaultValue: "✓ Lot released, signed by {{p0}}.{{p1}}", p0: d.signer, p1: also }) : (`✓ Lot released, signed by ${d.signer}.${also}`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.6fb09350f4", { defaultValue: "✓ Lot released. Batches and samples can draw from it again.{{p0}}", p0: also }) : (`✓ Lot released. Batches and samples can draw from it again.${also}`)));
    if (typeof renderIngredientDetail === 'function' && currentView === 'ingredient-detail') renderIngredientDetail(ingId);
    return;
  }
  const e = d && d.error;
  if (e === 'code-needed') { if (window.flMfaFreshCode && await window.flMfaFreshCode()) return _lotReleaseSign(lot, ingId); _flRvSignProblem('Signing here needs a code from your authenticator app.'); return; }
  if (e === 'bad-password') { _flRvSignProblem(`Wrong password. ${d.left} ${d.left === 1 ? 'try' : 'tries'} left before signing locks for 30 minutes.`); return; }
  if (e === 'sign-needed') { _flRvSignProblem('Type your password to sign.'); return; }
  if (e === 'name-needed') { _flRvSignProblem('Type your full name: it is printed with your signature.'); return; }
  if (e === 'sign-locked') { _flRvSignProblem('Signing is locked for 30 minutes after 5 wrong passwords.', true); return; }
  if (e === 'password-expired') { _flRvSignProblem('Your password has expired: change it, then sign.'); return; }
  if (typeof closeModal === 'function') closeModal();
  toast(e === 'changed' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.c6cd4f13fe", { defaultValue: "Someone changed this lot meanwhile. Open it again to release it." }) : ('Someone changed this lot meanwhile. Open it again to release it.'))
    : e === 'not-held' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.9570d7120f", { defaultValue: "This lot is not on hold any more." }) : ('This lot is not on hold any more.'))
    : e === 'forbidden' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.c57b24814b", { defaultValue: "Your role can’t release lots. Ask QA or a lab manager." }) : ('Your role can\u2019t release lots. Ask QA or a lab manager.'))
    : e === 'offline' ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.f04e3a288a", { defaultValue: "Releasing needs a live connection to your workspace." }) : ('Releasing needs a live connection to your workspace.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.3faae38f2d", { defaultValue: "That didn’t go through. Try again." }) : ('That didn\u2019t go through. Try again.')));
}
function _lotReleaseDay(d) {
  return (typeof flTodayIso === 'function') ? flTodayIso(d) : d.toISOString().slice(0, 10);
}
// The reason is cleared from the lot, so the audit line keeps it (and when the
// hold began, plus the release note); holdAt is cleared so a released lot
// carries no stale stamp. A retest that passed can move the expiry in the same
// step (49q): one History line has the new date and the note that explains it.
function _lotRelease(lot, note, newExpiry) {
  const held = lot.holdAt ? new Date(lot.holdAt) : null;
  const since = (held && !isNaN(held)) ? _lotReleaseDay(held) : '';
  const was = [lot.holdReason ? `"${lot.holdReason}"` : '', since ? `since ${since}` : ''].filter(Boolean).join(', ');
  const oldExp = newExpiry ? flLocalDay(lot.expiryDate) : '';
  const moveExp = !!(newExpiry && newExpiry !== oldExp);
  if (typeof _lotTrailWhy === 'function') _lotTrailWhy(lot.id, `Released from hold${note ? ': ' + note : ''}${moveExp ? ` · expiry ${oldExp || 'none'} → ${newExpiry}` : ''}`);
  const save = typeof setLotHold === 'function' ? setLotHold : updateLot;   // LR1: QA releases through lot.release
  return (typeof save === 'function') ? save(lot.id, { status: 'active', holdReason: '', holdAt: null, ...(moveExp ? { expiryDate: newExpiry } : {}) },
    { summary: `Released lot "${lot.lotNumber || lot.uid}" from hold${was ? ` (held ${was})` : ''}${moveExp ? ` · expiry ${oldExp || 'none'} → ${newExpiry}` : ''}${note ? ` · note: "${note}"` : ''}` }) : null;
}

// Batch-detail "Lots used" — backward trace: which lots a batch drew from.
// Renders nothing unless the batch actually consumed from lots.
// Sortable (25i, Jun: "should we make the lot used table in stock sortable?"), like the
// movements table above it. Consumed sorts by mass (lb and kg rows compare), Unit cost by cost
// per kg (a $/lb and a $/kg lot compare), unpriced / unconvertible rows last either way. The
// default keeps the order the lots were drawn in. Per batch, for the page's life.
const _lotsUsedSort = {};
function _lotsUsedSortClick(batchId, col) {
  const cur = _lotsUsedSort[batchId];
  _lotsUsedSort[batchId] = (cur && cur.col === col) ? { col, dir: -cur.dir } : { col, dir: (col === 'ingredient' || col === 'expires') ? 1 : -1 };
  const card = document.getElementById('batch-lots-used-' + batchId);
  if (card) card.outerHTML = batchLotsUsedHtml(batchId);
}
function batchLotsUsedHtml(batchId) {
  if (typeof lotsUsedInBatch !== 'function') return '';
  const used = lotsUsedInBatch(db.stockMovements || [], batchId);
  // Draws with no lot (3 Dec, Jun: a wick taken from stock with no lot "seems to be in Other materials ... without
  // mentioning the material"): one named row each, net of refunds, at list price. A batch whose only draws had no lot
  // shows the card too.
  const _noLot = Object.create(null);
  (db.stockMovements || []).forEach(m => {
    if (!m || m.batchId !== batchId || m.lotId) return;
    const d = parseFloat(m.delta); if (!isFinite(d) || d === 0) return;
    const ing = (db.ingredients || []).find(i => i.id === m.ingredientId);
    const unit = m.unit || (ing && ing.stockUnit) || '';
    const k = m.ingredientId + '|' + unit;
    (_noLot[k] = _noLot[k] || { ing, unit, qty: 0 }).qty += -d;
  });
  const noLot = Object.values(_noLot).filter(x => x.ing && x.qty > 1e-9);
  if (!used.length && !noLot.length) return '';
  const ccy = (typeof getDisplayCurrency === 'function') ? getDisplayCurrency() : 'USD';
  const money = (amt) => (typeof formatMoney === 'function') ? formatMoney(amt, ccy) : (ccy + ' ' + (+amt).toFixed(2));
  const sort = _lotsUsedSort[batchId] || null;
  const arrow = (col) => (sort && sort.col === col) ? (typeof sortIndicatorHtml === 'function' ? sortIndicatorHtml(sort.dir > 0 ? 'asc' : 'desc') : (sort.dir > 0 ? ' ▲' : ' ▼')) : '';
  const th = (t, align, col) => `<th style="text-align:${align || 'left'};padding:7px 10px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--text-muted);font-weight:600${col ? ';cursor:pointer;user-select:none;white-space:nowrap' : ''}"${col ? ` onclick="_lotsUsedSortClick('${escJsAttr(batchId)}','${col}')" title="Sort by ${t.replace(/<[^>]+>/g, '').toLowerCase()}"` : ''}>${t}${col ? arrow(col) : ''}</th>`;
  let lotSubtotal = 0, anyCost = false;
  // Expires (49r): each lot's expiry, amber when it comes before the batch's best-by.
  const bb0 = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  const bestBy = (bb0 && typeof batchBestByISO === 'function') ? batchBestByISO(bb0) : null;
  const expOf = lot => { const d = lot && lot.expiryDate && typeof flLocalDay === 'function' ? flLocalDay(lot.expiryDate) : ''; return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : ''; };
  // A lot received without a price is costed at the ingredient's list price, as the batch COGS
  // already does (_batchActualCOGS). The row says so (25j, Jun: "why there are two empty lines in
  // Lots used where consumed has number but no unit cost?"): it showed "—" while its cost sat in
  // "Other materials (not lot-tracked)", which these lots are not.
  const costOf = (lot, ing, qty) => {
    const l = (lot && typeof _drawCostAtLot === 'function') ? _drawCostAtLot(lot, qty, lot.unit, ing, ccy) : null;
    if (l != null && isFinite(l)) return { line: l, list: false };
    const ll = (lot && ing && typeof _drawCostAtList === 'function') ? _drawCostAtList(ing, qty, lot.unit, ccy) : null;
    return (ll != null && isFinite(ll)) ? { line: ll, list: true } : { line: null, list: false };
  };
  const items = used.map((u, i) => {
    const lot = (db.lots || []).find(l => l.id === u.lotId);
    const ing = lot ? (db.ingredients || []).find(i2 => i2.id === lot.ingredientId) : null;
    const kg = (lot && typeof _ingQtyKg === 'function') ? _ingQtyKg(u.qty, lot.unit, ing) : null;
    const line = costOf(lot, ing, u.qty).line;
    return { u, i, name: ((ing && (ing.name || ing.uid)) || '') + ' ' + ((lot && (lot.lotNumber || lot.uid)) || ''),
      kg, exp: expOf(lot) || null, line: (line != null && isFinite(line)) ? line : null, perKg: (line != null && isFinite(line) && kg) ? line / kg : null };
  });
  if (sort) {
    const key = { ingredient: x => x.name.toLowerCase(), expires: x => x.exp, consumed: x => x.kg, unit: x => x.perKg, line: x => x.line }[sort.col];
    items.sort((a, b) => {
      const x = key(a), y = key(b);
      if (x == null || y == null) return (x == null) - (y == null) || a.i - b.i;   // missing last
      return (typeof x === 'string' ? x.localeCompare(y) : x - y) * sort.dir || a.i - b.i;
    });
  }
  const rows = items.map(({ u }) => {
    const lot = (db.lots || []).find(l => l.id === u.lotId);
    const ing = lot ? (db.ingredients || []).find(i => i.id === lot.ingredientId) : null;
    const lotLabel = lot
      // Reached from a LOT, so land on Inventory where that lot is listed.
      ? (ing ? `<a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail',${idParams(ing.id, 'inventory')})">${esc(ing.name || ing.uid)}</a> · ` : '') + esc(lot.lotNumber || lot.uid)
      : flMissingRefHtml('lot', u.lotId, `<span style="color:var(--text-muted)">(lot deleted)</span>`);   // in Trash: named, with Restore (35u)
    // HL1: drawn while the lot was on hold (an override, or a device that hadn't seen the hold: 0259).
    const heldM = (db.stockMovements || []).find(m => m && m.batchId === batchId && m.lotId === u.lotId && (parseFloat(m.delta) || 0) < 0 && (m.heldUse || m.lotHeld));
    // The lot's state now (28 Nov): on hold, or disposed out of spec, is why a recall reaches this batch.
    const nowChip = !lot ? '' : lot.status === 'hold'
      ? ` <span class="fl-bw-tag fl-hold-tag" data-tip="${esc((lot.holdReason ? lot.holdReason + ' · ' : '') + (lot.holdAt ? 'since ' + (flLocalDay(lot.holdAt) || '') : 'on hold'))}">On hold</span>`
      : (lot.status === 'disposed' && /spec|contaminat|recall/i.test(lot.disposeReason || ''))
        ? ` <span class="fl-bw-tag fl-disposed-tag" data-tip="${esc('Disposed: ' + (lot.disposeReason || ''))}">Disposed</span>` : '';
    const heldChip = heldM ? ` <span class="badge" data-tip="${esc(heldM.heldUse ? 'Override: ' + (heldM.heldUse.reason || '') : 'No override: that device hadn\u2019t seen the hold')}" style="background:var(--dk-amber-bg2, #fef3c7);color:var(--dk-amber-fg, #92400e);font-size:10px;border:1px solid var(--dk-amber-line, #fcd34d)">Used on hold</span>` : '';
    const uc = lot ? parseFloat(lot.unitCost) : NaN;
    const c = costOf(lot, ing, u.qty), line = c.line;
    if (line != null && isFinite(line)) { lotSubtotal += line; anyCost = true; }
    const q = Math.abs(parseFloat(u.qty));
    const listTip = 'No price on this lot: counted at the ingredient’s list price. Record the lot’s cost (Adjust on the ingredient’s Inventory tab) for its actual cost.';
    const ucStr = isFinite(uc) ? `${money(uc)}<span style="color:var(--text-muted)">/${esc(lot.unit || '')}</span>`
      : (c.list && q > 0) ? `<span style="color:var(--text-muted)" title="${esc(listTip)}">${money(line / q)}/${esc(lot.unit || '')} <span class="lot-list-tag">list</span></span>`
      : '<span style="color:var(--dk-dim, #cbd5e1)" title="No price on this lot and no list price on the ingredient">—</span>';
    const lineStr = (line != null && isFinite(line)) ? (c.list ? `<span style="color:var(--text-muted)" title="${esc(listTip)}">${money(line)}</span>` : `<strong>${money(line)}</strong>`) : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>';
    const exp = expOf(lot), early = !!(exp && bestBy && exp < bestBy);
    // Drawn after it expired (11 Dec): says so, ahead of the best-by check.
    const late = exp && lot && typeof flBatchExpiredDraws === 'function' && bb0 ? flBatchExpiredDraws(bb0).find(x => x.lot.id === lot.id) : null;
    const expStr = !exp ? '<span style="color:var(--dk-dim, #cbd5e1)" title="No expiry date on this lot">—</span>'
      : late ? `<span class="fl-lot-used-expired" style="color:var(--dk-amber-fg, #b45309);font-weight:600">⚠ ${esc(exp)} <span style="font-weight:400">· expired when drawn ${esc(late.day)}</span></span>`
      : early ? `<span style="color:var(--dk-amber-fg, #b45309);font-weight:600" title="Before this batch's best-by (${esc(bestBy)})">⚠ ${esc(exp)}</span>`
      : esc(exp);
    return `<tr>
      <td style="padding:6px 10px;font-size:12.5px">${lotLabel}${nowChip}${heldChip}</td>
      <td style="padding:6px 10px;font-variant-numeric:tabular-nums;font-size:12px;white-space:nowrap">${expStr}</td>
      <td style="padding:6px 10px;font-variant-numeric:tabular-nums;text-align:right">${typeof _invNum === 'function' ? _invNum(u.qty, (lot && lot.unit) || '') : esc(String(u.qty)) + ' ' + esc((lot && lot.unit) || '')}</td>
      <td class="fl-cost" style="padding:6px 10px;font-variant-numeric:tabular-nums;text-align:right;font-size:12px">${ucStr}</td>
      <td class="fl-cost" style="padding:6px 10px;font-variant-numeric:tabular-nums;text-align:right">${lineStr}</td>
    </tr>`;
  }).join('') + noLot.map(x => {
    const q = +x.qty.toFixed(6);
    const line = (typeof _drawCostAtList === 'function') ? _drawCostAtList(x.ing, q, x.unit, ccy) : null;
    const priced = line != null && isFinite(line);
    if (priced) { lotSubtotal += line; anyCost = true; }
    const tip = 'Taken from stock with no lot: counted at the ingredient’s list price.';
    return `<tr>
      <td style="padding:6px 10px;font-size:12.5px"><a style="color:var(--primary);cursor:pointer" onclick="navigate('ingredient-detail',${idParams(x.ing.id, 'inventory')})">${esc(x.ing.name || x.ing.uid)}</a> · <span style="color:var(--text-muted)">no lot</span></td>
      <td style="padding:6px 10px;font-size:12px"><span style="color:var(--dk-dim, #cbd5e1)">—</span></td>
      <td style="padding:6px 10px;font-variant-numeric:tabular-nums;text-align:right">${typeof _invNum === 'function' ? _invNum(q, x.unit) : esc(String(q)) + ' ' + esc(x.unit)}</td>
      <td class="fl-cost" style="padding:6px 10px;font-variant-numeric:tabular-nums;text-align:right;font-size:12px">${priced && q > 0 ? `<span style="color:var(--text-muted)" title="${esc(tip)}">${money(line / q)}/${esc(x.unit)} <span class="lot-list-tag">list</span></span>` : '<span style="color:var(--dk-dim, #cbd5e1)" title="No list price on the ingredient">—</span>'}</td>
      <td class="fl-cost" style="padding:6px 10px;font-variant-numeric:tabular-nums;text-align:right">${priced ? `<span style="color:var(--text-muted)" title="${esc(tip)}">${money(line)}</span>` : '<span style="color:var(--dk-dim, #cbd5e1)">—</span>'}</td>
    </tr>`;
  }).join('');

  // Reconcile to the batch COGS: lot lines above + any list-cost draws that weren't
  // lot-linked = the total on the Stock tab ("produced"). Shown only when priced.
  let footer = '';
  const b = (typeof getBatch === 'function') ? getBatch(batchId) : (db.batches || []).find(x => x.id === batchId);
  const cogs = (b && typeof _batchActualCOGS === 'function') ? _batchActualCOGS(b, ccy) : null;
  // The COGS footer only when the Stock tab values the batch from what it drew (a priced lot): a batch whose only
  // draw was an unlotted wick is valued from the recipe, and a lone "$2.88" would read as its cost.
  if (anyCost && cogs && cogs.hasLotCost && !(typeof flCostHidden === 'function' && flCostHidden())) {   // 0267: no COGS footer for a Viewer with cost hidden
    const other = (cogs && cogs.cogs != null) ? +(cogs.cogs - lotSubtotal).toFixed(2) : 0;
    const otherRow = (Math.abs(other) >= 0.01)
      ? `<tr><td style="padding:6px 10px;font-size:12px;color:var(--text-muted)" colspan="4">Other materials <span style="font-size:11px">(not lot-tracked — at list cost)</span></td><td style="padding:6px 10px;text-align:right;font-variant-numeric:tabular-nums;color:var(--text-muted)">${money(other)}</td></tr>`
      : '';
    const total = (cogs && cogs.cogs != null) ? cogs.cogs : lotSubtotal;
    footer = `<tfoot style="border-top:2px solid var(--border)">
      ${otherRow}
      <tr><td style="padding:8px 10px;font-weight:700" colspan="4">Batch COGS${!(b && b.parentBatchId) ? ' <span style="font-size:11px;color:var(--text-muted);font-weight:400">· matches “produced” on the Stock tab</span>' : ''}</td><td style="padding:8px 10px;text-align:right;font-variant-numeric:tabular-nums;font-weight:700">${money(total)}</td></tr>
    </tfoot>`;
  }

  return `<div class="card" id="batch-lots-used-${esc(batchId)}" style="margin-top:16px">
    <div class="card-header"><h2 style="display:flex;align-items:center;gap:8px">Lots used <span style="font-size:12px;color:var(--text-muted);font-weight:400">${used.length + noLot.length}</span></h2></div>
    <div class="card-body" style="padding:0">
      <table class="lots-used-table" style="width:100%;border-collapse:collapse">
        <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:1px solid var(--border)">
          ${th('Ingredient · lot', '', 'ingredient')}${th('Expires', '', 'expires')}${th('Consumed', 'right', 'consumed')}${th('Unit cost', 'right', 'unit').replace('<th ', '<th class="fl-cost" ')}${th('Line cost', 'right', 'line').replace('<th ', '<th class="fl-cost" ')}
        </tr></thead>
        <tbody>${rows}</tbody>
        ${footer}
      </table>
    </div>
  </div>`;
}

// ====== Tier 2 — batch consumption =============================
// Compute every ingredient's consumption for a batch: walks the formula's
// composition (flattening sub-formulas), converts each row's wt%/vol%/
// absolute amount to the ingredient's stockUnit via the cost engine.
// Returns [{ ing, delta, unit, ok, reason? }]. `delta` is NEGATIVE (a
// consumption). Rows where conversion fails carry ok:false + reason for
// the confirm step to surface.
// ====== Tier 3 / Phase 3 — lot auto-consume (FIFO/FEFO) =============
// When an ingredient has usable lots, batch/sample consumption draws from
// specific lots by the workspace strategy instead of only decrementing the
// aggregate stockOnHand — lighting up lot↔batch traceability. Ingredients with
// no lots (or lots in a different unit) keep the exact aggregate behavior.

// Workspace consumption strategy: 'fefo' (default — first-to-expire, minimizes
// waste) | 'fifo' | 'off' (no auto lot-draw). Workspace-level, rides the settings
// blob so it follows the workspace across devices for Pro (pushSettings/pullSettings).
function _lotStrategy() {
  const v = (typeof db !== 'undefined' && db && db.lotStrategy) || 'fefo';
  return (v === 'fifo' || v === 'off') ? v : 'fefo';
}
function setLotStrategy(v) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  if (v !== 'fefo' && v !== 'fifo' && v !== 'off') return;
  if (typeof db === 'undefined' || !db) return;
  db.lotStrategy = v;
  if (typeof saveDB === 'function') saveDB();
  // sync-exempt: lotStrategy isn't a per-record entity — it syncs via the
  // workspace_settings blob through window.__pro.onSettingsChanged() below
  // (same channel as customUnits, see addCustomUnit).
  try {
    if (typeof window !== 'undefined' && window.__pro && typeof window.__pro.onSettingsChanged === 'function') {
      window.__pro.onSettingsChanged();
    }
  } catch (_) {}
}

// Plan the lot draw for one consumption row against the CURRENT lots + strategy.
// Thin runtime wrapper over the pure planLotDraw() (js/inventory-lots.js) that
// gathers this ingredient's lots and the workspace strategy. Returns the same
// { use, allocations, shortfall } shape; use=false → aggregate (lot-less) path.
// The stock confirmation's "Skip expired lots" on a row (Jun, 7 Dec: drawing an expired lot is a warning and allowed,
// with "an option to skip or not when draw"). Kept in lotPins like a chosen lot: the lab's rule over the lots in date.
const LOT_SKIP_EXPIRED = '~skip-expired';
function _planRowLotDraw(ing, absQty, unit, pinLotId) {
  if (typeof planLotDraw !== 'function') return { use: false, allocations: [], shortfall: 0 };
  if (typeof _lotsFeatureOn === 'function' && !_lotsFeatureOn()) return { use: false, allocations: [], shortfall: 0 };
  const lots = (typeof getLotsForIngredient === 'function') ? getLotsForIngredient(ing.id) : [];
  if (pinLotId === '~skip-expired') {   // LOT_SKIP_EXPIRED
    const day = _lotToday();
    return planLotDraw(absQty, unit, lots.filter(l => !_lotExpiredOn(l, day)), _lotStrategy());
  }
  // LP1 (19 Nov): a pinned lot is drawn first (a supplier trial draws the trial drum); what it can't cover comes from
  // the other lots by the lab's rule. An unusable or empty pin is ignored.
  const pin = pinLotId ? lots.find(l => l && l.id === pinLotId && l.unit === unit && (typeof _lotIsUsable !== 'function' || _lotIsUsable(l))
    && (parseFloat(l.qtyRemaining) || 0) > 0) : null;
  if (!pin) return planLotDraw(absQty, unit, lots, _lotStrategy());
  const take = +Math.min(absQty, parseFloat(pin.qtyRemaining) || 0).toFixed(6);
  const rest = +(absQty - take).toFixed(6);
  const more = rest > 1e-9 ? planLotDraw(rest, unit, lots.filter(l => l.id !== pin.id), _lotStrategy()) : { use: false, allocations: [], shortfall: 0 };
  return { use: true, pinned: pin.id, allocations: [{ lotId: pin.id, draw: take }].concat(more.use ? more.allocations : []),
           shortfall: rest > 1e-9 ? (more.use ? more.shortfall : rest) : 0 };
}
// "Lot NW-2611 · 200 kg · Northwind Surfactants · 68.5%" (plain text; the option escapes it).
function _lotPinLabel(l) {
  const exp = typeof _lotExpiredOn === 'function' && typeof _lotToday === 'function' && _lotExpiredOn(l, _lotToday()) ? 'expired ' + flLocalDay(l.expiryDate) : '';
  return ['Lot ' + (l.lotNumber || l.uid), (+(+l.qtyRemaining).toFixed(3)) + ' ' + (l.unit || ''), l.supplier || '', l.purity ? l.purity + '%' : '', exp]
    .filter(Boolean).join(' · ');
}
// The usable lots a row could pin (same unit, something left), for the stock-confirm picker.
function _lotPinChoices(ing, unit) {
  const lots = (typeof getLotsForIngredient === 'function') ? getLotsForIngredient(ing.id) : [];
  return lots.filter(l => l && l.unit === unit && (parseFloat(l.qtyRemaining) || 0) > 0 && (typeof _lotIsUsable !== 'function' || _lotIsUsable(l)));
}

// HL1 (19 Nov, Jun: "if A puts material X's only lot on hold and B goes ahead and makes a batch"): a draw that only a
// held lot can cover used to come off stock unlotted, quietly: the held lot kept its full balance, the batch named no lot,
// and release later changed nothing. Now the stock dialog blocks it. QA or a lab manager (result.approve), or anyone where
// there are no roles, may use the held lot with a reason; the draw is then recorded against that lot (it is the material
// that went in) and carries the reason (heldUse), so the batch's trace and the lot's release both show it.
const _HELD_STATUSES = new Set(['hold', 'quarantine']);
function _heldLotsFor(ing, unit) {
  const lots = (typeof getLotsForIngredient === 'function') ? getLotsForIngredient(ing.id) : [];
  return lots.filter(l => l && l.unit === unit && _HELD_STATUSES.has(l.status) && (parseFloat(l.qtyRemaining) || 0) > 0);
}
// The part of a draw only held material can cover: what the rest of stock (usable lots and unlotted stock) can't.
function _heldShare(ing, unit, absQty) {
  const none = { qty: 0, lots: [] };
  if (!ing || !(absQty > 0)) return none;
  if (typeof _lotsFeatureOn === 'function' && !_lotsFeatureOn()) return none;
  if (typeof _lotStrategy === 'function' && _lotStrategy() === 'off') return none;
  const lots = _heldLotsFor(ing, unit);
  if (!lots.length) return none;
  const heldQty = lots.reduce((n, l) => n + (parseFloat(l.qtyRemaining) || 0), 0);
  const onHand = parseFloat(ing.stockOnHand);
  // The rest of stock is at least what the usable lots hold: when the on-hand figure has drifted below its lots
  // (dogfooding, 25 Nov: lots 78.22, on hand 77.97), the line read "20 kg from AC-2180 · 6.25 kg short" for a 26 kg draw.
  const usable = ((typeof getLotsForIngredient === 'function') ? getLotsForIngredient(ing.id) : [])
    .filter(l => l && l.unit === unit && !_HELD_STATUSES.has(l.status) && (typeof _lotIsUsable !== 'function' || _lotIsUsable(l)))
    .reduce((n, l) => n + Math.max(0, parseFloat(l.qtyRemaining) || 0), 0);
  const free = Math.max(isFinite(onHand) ? Math.max(0, onHand - heldQty) : 0, usable);
  const qty = +Math.min(heldQty, Math.max(0, absQty - free)).toFixed(6);
  return qty > 1e-9 ? { qty, lots } : none;
}
// "3.5 kg on hold", under a balance that counts it (the stock dialogs' Now, the ingredient's On hand, the Lots header).
function _heldQty(ing, unit) {
  return +_heldLotsFor(ing, unit).reduce((n, l) => n + (parseFloat(l.qtyRemaining) || 0), 0).toFixed(6);
}
// now: the balance shown above it, in the same unit; the note then also says what is usable (DF-1215b L2: "Now 98.12 kg"
// read as all available, with 48.96 kg of it on hold).
function _heldQtyNote(ing, unit, now) {
  const q = ing ? _heldQty(ing, unit) : 0;
  if (!(q > 0)) return '';
  // Rounded and counted like the balance above it: "152 pieces on hold", "92.9 kg on hold" (dogfooding, 7 Dec:
  // "152 piece", "92.904 kg").
  const dec = typeof _invQtyDecimals === 'function' ? _invQtyDecimals(q) : 3, shown = +q.toFixed(dec);
  const u = typeof flUnitN === 'function' ? flUnitN(shown, unit || '') : (unit || '');
  const nowN = parseFloat(now);
  const usable = isFinite(nowN) ? Math.max(0, nowN - q) : null;
  const usableTxt = usable != null ? ` · ${esc((+usable.toFixed(dec)).toLocaleString(undefined, { maximumFractionDigits: dec }))} ${esc(typeof flUnitN === 'function' ? flUnitN(+usable.toFixed(dec), unit || '') : (unit || ''))} usable` : '';
  return `<div class="fl-held-note" style="font-size:11px;font-weight:500;color:var(--dk-amber-fg, #b45309);white-space:nowrap">${esc(shown.toLocaleString(undefined, { maximumFractionDigits: dec }))} ${esc(u)} on hold${usableTxt}</div>`;
}
function _heldCanOverride() {
  // The people who approve results (QA, lab managers) approve using held material. lot.release is too wide for it:
  // every role that moves stock holds it (0252), so a technician could override a recall (drill, 19 Nov).
  try { return Array.isArray(window.flMyCaps) ? window.flMyCaps.includes('result.approve') : true; } catch (_) { return true; }
}
// Set only while a confirmed stock dialog runs its save: { ings: Set of ingredient ids, reason }.
let _heldOk = null;
// The draws of one dialog that need held material, one line per ingredient and unit.
function _heldHits(rows) {
  const by = new Map();
  (rows || []).forEach(r => {
    const d = parseFloat(r && r.delta) || 0;
    if (!r || !r.ing || d >= 0) return;
    const k = r.ing.id + '|' + r.unit;
    const t = by.get(k) || { ing: r.ing, unit: r.unit, qty: 0 };
    t.qty += -d; by.set(k, t);
  });
  return [...by.values()].map(t => Object.assign(t, { share: _heldShare(t.ing, t.unit, t.qty) })).filter(t => t.share.qty > 0);
}
// Put the block into the open stock dialog: its save is refused until the held lot is released, or, for someone who
// may, until "Use the held lot" is ticked with a reason. Returns how many ingredients need held material.
function _heldGateMount(rows, entity, alt) {
  _heldOk = null;
  const hits = _heldHits(rows);
  const body = document.querySelector('#modal-backdrop .modal-body');
  if (!hits.length || !body) return 0;
  const can = _heldCanOverride();
  const fmt = n => (+(+n).toFixed(3)).toString();
  const lotTxt = l => `lot <strong>${esc(l.lotNumber || l.uid)}</strong>${l.status === 'quarantine' ? ' (quarantined' : ' (on hold'}${l.holdReason ? ': ' + esc(l.holdReason) : ''})`;
  const items = hits.map(h => `<li><strong>${esc(h.ing.name || h.ing.uid)}</strong>: ${fmt(h.share.qty)} ${esc(h.unit)} can only come from ${h.share.lots.map(lotTxt).join(', ')}.</li>`).join('');
  const box = document.createElement('div');
  box.id = 'fl-held-gate';
  box.style.cssText = 'margin-top:10px;padding:10px 12px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);border-radius:6px;font-size:12.5px;color:var(--dk-red-fg, #991b1b);line-height:1.5';
  box.innerHTML = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.59da9a020e", { defaultValue: "<strong>Held material.</strong> This {{p0}} needs stock that is on hold: <ul style=\"margin:6px 0 8px 18px;padding:0\">{{p1}}</ul> {{p2}}", p0: esc(entity || 'batch'), p1: items, p2: can
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.ab8b3b1cf3", { defaultValue: "<label style=\"display:flex;gap:6px;align-items:center;font-weight:600;cursor:pointer\"><input type=\"checkbox\" id=\"fl-held-ok\" style=\"width:14px;height:14px\"> Use the held lot anyway</label> <input id=\"fl-held-why\" type=\"text\" maxlength=\"200\" placeholder=\"Reason, kept in the audit trail (e.g. QA approved use, retest pending)\" style=\"margin-top:6px;width:100%;height:34px;padding:0 10px;border:1px solid var(--dk-red-line, #fecaca);border-radius:8px;font-size:13px;box-sizing:border-box\">" }) : (`<label style="display:flex;gap:6px;align-items:center;font-weight:600;cursor:pointer"><input type="checkbox" id="fl-held-ok" style="width:14px;height:14px"> Use the held lot anyway</label>
         <input id="fl-held-why" type="text" maxlength="200" placeholder="Reason, kept in the audit trail (e.g. QA approved use, retest pending)" style="margin-top:6px;width:100%;height:34px;padding:0 10px;border:1px solid var(--dk-red-line, #fecaca);border-radius:8px;font-size:13px;box-sizing:border-box">`))
      : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.1c3f88b3fc", { defaultValue: "Ask QA or a lab manager to release the lot, or to make this {{p0}} with an override. {{p1}}", p0: esc(entity || 'batch'), p1: alt || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.html.template.eb63ef8b76", { defaultValue: "To keep this {{p0}} without taking stock, cancel and save it as Planned.", p0: esc(entity || 'batch') }) : (`To keep this ${esc(entity || 'batch')} without taking stock, cancel and save it as Planned.`)) }) : (`Ask QA or a lab manager to release the lot, or to make this ${esc(entity || 'batch')} with an override. ${alt || `To keep this ${esc(entity || 'batch')} without taking stock, cancel and save it as Planned.`}`)) }) : (`<strong>Held material.</strong> This ${esc(entity || 'batch')} needs stock that is on hold:
    <ul style="margin:6px 0 8px 18px;padding:0">${items}</ul>
    ${can
      ? `<label style="display:flex;gap:6px;align-items:center;font-weight:600;cursor:pointer"><input type="checkbox" id="fl-held-ok" style="width:14px;height:14px"> Use the held lot anyway</label>
         <input id="fl-held-why" type="text" maxlength="200" placeholder="Reason, kept in the audit trail (e.g. QA approved use, retest pending)" style="margin-top:6px;width:100%;height:34px;padding:0 10px;border:1px solid var(--dk-red-line, #fecaca);border-radius:8px;font-size:13px;box-sizing:border-box">`
      : `Ask QA or a lab manager to release the lot, or to make this ${esc(entity || 'batch')} with an override. ${alt || `To keep this ${esc(entity || 'batch')} without taking stock, cancel and save it as Planned.`}`}`));
  body.appendChild(box);
  const btn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
  const ready = () => {
    const ok = document.getElementById('fl-held-ok'), why = document.getElementById('fl-held-why');
    return !!(ok && ok.checked && why && why.value.trim());
  };
  const paint = () => { if (btn) { btn.disabled = !ready(); btn.style.opacity = btn.disabled ? '.45' : ''; btn.style.cursor = btn.disabled ? 'not-allowed' : ''; btn.title = btn.disabled ? (can ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.attr.title.08b188333d", { defaultValue: "Tick \"Use the held lot anyway\" and give a reason." }) : ('Tick "Use the held lot anyway" and give a reason.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.attr.title.96cf96790e", { defaultValue: "Held material: release the lot first." }) : ('Held material: release the lot first.'))) : ''; } };
  box.addEventListener('input', paint); box.addEventListener('change', paint);
  paint();
  const inner = _modalCallback;
  const ings = new Set(hits.map(h => h.ing.id));
  _modalCallback = function () {
    if (!ready()) { box.classList.remove('fl-flash'); void box.offsetWidth; box.classList.add('fl-flash'); return false; }
    _heldOk = { ings, reason: document.getElementById('fl-held-why').value.replace(/\s+/g, ' ').trim() };
    try { return inner ? inner() : undefined; } finally { _heldOk = null; }
  };
  return hits.length;
}
// With the override on, the part of a draw the rest of stock can't cover, from the held lots (FEFO/FIFO among them).
function _heldOkDraw(row, short) {
  if (!_heldOk || !row || !row.ing || !_heldOk.ings.has(row.ing.id) || !(short > 1e-9)) return [];
  const share = _heldShare(row.ing, row.unit, Math.abs(parseFloat(row.delta) || 0));
  const want = +Math.min(share.qty, short).toFixed(6);
  if (!(want > 1e-9) || typeof planLotDraw !== 'function') return [];
  const asActive = share.lots.map(l => Object.assign({}, l, { status: 'active' }));
  const p = planLotDraw(want, row.unit, asActive, _lotStrategy());
  return p.use ? p.allocations.map(a => Object.assign({ held: true }, a)) : [];
}
// The draws taken from a lot while it was on hold (this hold): with an override (heldUse), or stamped by the server
// because the device hadn't seen the hold yet (lotHeld, 0259).
function _lotHeldDraws(lot) {
  if (!lot) return [];
  const since = lot.holdAt || '';
  // Not a QC sample of this very lot: sampling a held lot is how it gets released (QA, 20 Nov; the server stamps every
  // draw from a held lot, 0259).
  const qc = m => m.reason === 'sample' && m.sampleId && (/^Sampled for /.test(m.note || '')   // _sampleLotDeduct's note: holds for a sample since deleted too
    || (db.samples || []).some(x => x && x.id === m.sampleId && x.lotId === lot.id));
  // Not a draw since given back (dogfooding 25 Nov: a batch made with an override, then deleted, was still listed, as
  // "a stock movement"). A reversal's note names what it reversed (movement-id:<id>); a restore from Trash names the
  // reversal it undoes (undoes <id>), and the draw counts again unless that restore was reversed in its turn.
  const all = (db.stockMovements || []).filter(m => m && m.lotId === lot.id);
  const revOf = new Map(), restoreOf = new Map();
  all.forEach(m => {
    const r = /movement-id:([\w-]+)/.exec(m.note || ''); if (r && (parseFloat(m.delta) || 0) > 0) revOf.set(r[1], m);
    const u = /undoes ([\w-]+)/.exec(m.note || ''); if (u) restoreOf.set(u[1], m);
  });
  const live = (m, n) => { const rev = revOf.get(m.id); if (!rev) return true; const back = restoreOf.get(rev.id); return !!back && n < 8 && live(back, n + 1); };
  // A write-off is not a use: the server stamps the disposal of a held lot like any draw (0259), and a lot disposed on
  // hold, then restored, listed its own disposal as "no override".
  return all.filter(m => (parseFloat(m.delta) || 0) < 0 && m.reason !== 'dispose' && !qc(m) && live(m, 0) && (
    (m.heldUse && (!since || String(m.at || '') >= since)) ||
    (m.lotHeld && (!since || String(m.lotHeld.at || m.at || '') >= since))));
}
function _lotHeldDrawsHtml(lot) {
  const list = _lotHeldDraws(lot);
  if (!list.length) return '';
  const fmt = n => (+Math.abs(+n).toFixed(3)).toString();
  const li = list.map(m => {
    const b = m.batchId ? (db.batches || []).find(x => x && x.id === m.batchId) : null;
    const sm = !b && m.sampleId ? (db.samples || []).find(x => x && x.id === m.sampleId) : null;
    const rec = b ? (b.uid || 'a batch') : sm ? (sm.uid || 'a sample') : 'a stock movement';
    const who = typeof _movActorName === 'function' ? _movActorName(m) : (m.actor || '');
    const why = m.heldUse ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.b2a6371530", { defaultValue: "override: “{{p0}}”", p0: esc(m.heldUse.reason || '') }) : (`override: “${esc(m.heldUse.reason || '')}”`)) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.5c6addccd3", { defaultValue: "no override (that device hadn’t seen the hold)" }) : ('no override (that device hadn’t seen the hold)'));
    return `<li><strong>${esc(rec)}</strong> · ${fmt(m.delta)} ${esc(m.unit || '')}${who ? ' · ' + esc(who) : ''} · ${why}</li>`;
  }).join('');
  return `<div id="lot-held-draws" style="margin:0 0 10px;padding:8px 10px;border-radius:10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e);font-size:12.5px;line-height:1.5">
    <strong>Used while on hold:</strong><ul style="margin:4px 0 4px 18px;padding:0">${li}</ul>Releasing doesn’t change these draws; they stay on the lot’s record.</div>`;
}

function _moveBase(row, opts) {
  return {
    ingredientId: row.ing.id, unit: row.unit, reason: opts.reason,
    batchId: opts.batchId || null, sampleId: opts.sampleId || null, note: opts.note || '',
  };
}

// Apply one okRow's inventory change. row.delta NEGATIVE = a draw (consumption),
// POSITIVE = a refund (a batch edit that scales down / drops an ingredient).
// - Draw: split across usable same-unit lots by strategy (per-lot movements
//   carrying lotId) + a lot-less remainder for any shortfall.
// - Refund: return to THIS scope's own lot draws newest-first (lotRefundPlan) +
//   a lot-less remainder for any excess.
// Either way stockOnHand decrements/increments the full amount and lot balances
// stay in step. No usable lots → today's single ingredient-level movement.
// opts: { reason, batchId, sampleId, note }.
function _consumeWithLots(row, opts) {
  opts = opts || {};
  const base = _moveBase(row, opts);
  // opts.idBase (24m): name each movement after it, so the same take from another device lands
  // on the same records (_batchTakeIdBase). Absent → fresh ids, as before.
  const idFor = (part) => opts.idBase ? { id: opts.idBase + ':' + part } : {};
  const delta = parseFloat(row.delta) || 0;
  const mvOpts = { silent: true, ...(row.confirmedNeg || opts.force ? { force: true } : {}) };   // L1
  if (Math.abs(delta) < 1e-9) return { usedLots: false, allocations: [], shortfall: 0 };  // no-op guard
  if (delta > 0) return _refundToLots(row, opts, base);   // Phase 3 Slice 2: refund direction
  let pinLotId = row.pinLotId;
  if (pinLotId === undefined && opts.batchId) { const b = (db.batches || []).find(x => x && x.id === opts.batchId); pinLotId = b && b.lotPins ? b.lotPins[row.ing.id] : null; }
  if (pinLotId === undefined && opts.sampleId) { const sm = (db.samples || []).find(x => x && x.id === opts.sampleId); pinLotId = sm && sm.lotPins ? sm.lotPins[row.ing.id] : null; }
  const plan = _planRowLotDraw(row.ing, Math.abs(delta), row.unit, pinLotId);
  // HL1: what usable lots can't cover comes from a held lot only with the dialog's override (_heldOk).
  const held = _heldOkDraw(row, plan.use ? plan.shortfall : Math.abs(delta));
  if (!plan.use && !held.length) {
    if (typeof recordStockMovement === 'function') recordStockMovement({ ...base, ...idFor('all'), delta }, mvOpts);
    return { usedLots: false, allocations: [], shortfall: 0 };
  }
  const allocs = plan.use ? plan.allocations : [];
  let short = plan.use ? plan.shortfall : Math.abs(delta);
  allocs.forEach(a => {
    if (typeof recordStockMovement === 'function') {
      recordStockMovement({ ...base, ...idFor(a.lotId), delta: -a.draw, lotId: a.lotId }, mvOpts);
    }
  });
  held.forEach(a => {
    short = +(short - a.draw).toFixed(6);
    const lot = (typeof getLot === 'function') ? getLot(a.lotId) : null;
    const reason = _heldOk ? _heldOk.reason : '';
    if (lot && typeof _lotTrailWhy === 'function') _lotTrailWhy(lot.id, `Used while on hold: ${reason}`);
    if (typeof recordStockMovement === 'function') {
      recordStockMovement({ ...base, ...idFor(a.lotId), delta: -a.draw, lotId: a.lotId,
        note: (base.note ? base.note + ' · ' : '') + `held lot used: ${reason}`,
        heldUse: { reason, status: lot ? lot.status : 'hold' } }, mvOpts);
    }
    if (lot && typeof _audit === 'function') {
      _audit('update', 'lot', lot.id, `Used lot "${lot.lotNumber || lot.uid}" while on hold: ${+a.draw.toFixed(3)} ${row.unit}${opts.batchId ? ' for a batch' : opts.sampleId ? ' for a sample' : ''} · reason: "${reason}"`);
    }
  });
  if (short > 1e-9 && typeof recordStockMovement === 'function') {
    recordStockMovement({ ...base, ...idFor('short'), delta: -short }, mvOpts);
  }
  return { usedLots: true, allocations: allocs.concat(held), shortfall: short > 1e-9 ? short : 0 };
}

// Refund `row.delta` (positive) back to inventory, returning material to the
// lots this batch/sample drew from (newest draw first, capped per lot) so lot
// balances stay in step with stockOnHand — otherwise a scale-down refund would
// bump aggregate stock while leaving lots depleted. Any excess beyond what was
// lot-drawn (or when the feature is off / nothing was scoped) is a single
// lot-less positive movement, exactly as before Phase 3.
function _refundToLots(row, opts, base) {
  base = base || _moveBase(row, opts);
  const idFor = (part) => (opts && opts.idBase) ? { id: opts.idBase + ':r:' + part } : {};
  const qty = Math.abs(parseFloat(row.delta) || 0);
  const featureOn = (typeof _lotsFeatureOn !== 'function' || _lotsFeatureOn());
  const plan = (featureOn && typeof lotRefundPlan === 'function')
    ? lotRefundPlan(qty, db.stockMovements || [], row.ing.id, { batchId: opts.batchId || null, sampleId: opts.sampleId || null })
    : { use: false, returns: [], remainder: qty };
  if (plan.use) {
    plan.returns.forEach(r => {
      if (typeof recordStockMovement === 'function') recordStockMovement({ ...base, ...idFor(r.lotId), delta: +r.ret, lotId: r.lotId }, { silent: true });
    });
  }
  const remainder = plan.use ? plan.remainder : qty;
  if (remainder > 1e-9 && typeof recordStockMovement === 'function') {
    recordStockMovement({ ...base, ...idFor('rest'), delta: +remainder }, { silent: true });
  }
  return { usedLots: !!plan.use, returns: plan.use ? plan.returns : [] };
}

// Small preview line for the consume-confirm modal: "FEFO: L-0007 40 kg · L-0009
// 10 kg" (+ any unlotted shortfall), so the user sees which lots will be pulled
// before confirming. Returns '' when the row won't draw from lots.
// Lots of this ingredient (in this unit) that still hold material but can't be drawn:
// on hold, in quarantine, rejected or disposed (_lotIsUsable). Named in the consume
// confirmations so a draw that bypasses them is never silent (Tuesday guide session for
// Jun, 2026-10-13: with every lot on hold the batch saved and came off stock unlotted with
// no word). It warns, not blocks: a hold is a QC decision record, not a lock.
const _LOT_BLOCK_WORD = { hold: 'on hold', quarantine: 'in quarantine', rejected: 'rejected', disposed: 'disposed' };
function _blockedLotsNote(ing, unit) {
  if (typeof _lotsFeatureOn === 'function' && !_lotsFeatureOn()) return '';
  if (_lotStrategy() === 'off' || typeof getLotsForIngredient !== 'function') return '';
  const blocked = getLotsForIngredient(ing.id).filter(l => l && l.unit === unit && (parseFloat(l.qtyRemaining) || 0) > 1e-9
    && typeof _lotIsUsable === 'function' && !_lotIsUsable(l));
  if (!blocked.length) return '';
  const shown = blocked.slice(0, 3).map(l => `${esc(l.lotNumber || l.uid || 'lot')} ${esc(_LOT_BLOCK_WORD[l.status] || l.status)}`);
  return shown.join(', ') + (blocked.length > 3 ? ` +${blocked.length - 3} more` : '');
}
function _lotDrawSubline(row) {
  const draw = Math.abs(parseFloat(row.delta) || 0);
  const plan = (parseFloat(row.delta) || 0) < 0
    ? _planRowLotDraw(row.ing, draw, row.unit, row.pinLotId)
    : { use: false };
  if (!plan.use || !plan.allocations.length) {
    // Nothing usable to draw from: say so when lots exist but are all blocked.
    const note = (parseFloat(row.delta) || 0) < 0 && row.ing ? _blockedLotsNote(row.ing, row.unit) : '';
    // HL1: the held-material box below says what happens to a draw only a held lot can cover.
    if (note && typeof _heldShare === 'function' && _heldShare(row.ing, row.unit, draw).qty > 0) {
      return `<div style="font-size:11px;margin-top:2px;color:var(--dk-red-fg, #991b1b)">No usable lot (${note})</div>`;
    }
    if (!note && row.pinLotId === '~skip-expired' && (parseFloat(row.delta) || 0) < 0) {
      return `<div style="font-size:11px;margin-top:2px;color:var(--dk-amber-fg, #b45309)">No lot in date: ${esc((+draw.toFixed(3)).toString())} ${esc(row.unit)} comes off stock unlotted</div>`;
    }
    return note
      ? `<div style="font-size:11px;margin-top:2px;color:var(--dk-amber-fg, #b45309)">No usable lot (${note}): ${esc((+draw.toFixed(3)).toString())} ${esc(row.unit)} comes off stock unlotted</div>`
      : '';
  }
  const _today = typeof _lotToday === 'function' ? _lotToday() : '';
  const parts = plan.allocations.map(a => {
    const lot = (typeof getLot === 'function') ? getLot(a.lotId) : null;
    const label = lot ? (lot.lotNumber || lot.uid) : 'lot';
    const expired = lot && typeof _lotExpiredOn === 'function' && _lotExpiredOn(lot, _today)
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.00ac1b2e1d", { defaultValue: "<span style=\"color:var(--dk-amber-fg, #b45309);font-weight:600\">expired {{p0}}</span>", p0: esc(flLocalDay(lot.expiryDate)) }) : (` <span style="color:var(--dk-amber-fg, #b45309);font-weight:600">expired ${esc(flLocalDay(lot.expiryDate))}</span>`)) : '';
    return `${esc(label)} ${esc((+a.draw.toFixed(3)).toString())} ${esc(row.unit)}${expired}`;
  });
  const blockedNote = plan.shortfall > 1e-9 ? _blockedLotsNote(row.ing, row.unit) : '';
  const heldPart = plan.shortfall > 1e-9 && typeof _heldShare === 'function' ? _heldShare(row.ing, row.unit, draw).qty : 0;
  // The part no lot covers says what it is (DF-1216 S3: "+47.596 kg unlotted" read like a fault; it was stock received
  // without a lot, and a recall trace can't name it).
  const short = plan.shortfall > 1e-9
    ? (heldPart > 0
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.3d29487027", { defaultValue: "<span style=\"color:var(--dk-red-fg, #991b1b)\">· {{p0}} {{p1}} short{{p2}}</span>", p0: esc((+heldPart.toFixed(3)).toString()), p1: esc(row.unit), p2: blockedNote ? ` (${blockedNote})` : '' }) : (` <span style="color:var(--dk-red-fg, #991b1b)">· ${esc((+heldPart.toFixed(3)).toString())} ${esc(row.unit)} short${blockedNote ? ` (${blockedNote})` : ''}</span>`))
      : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.d56efea844", { defaultValue: "<span style=\"color:var(--dk-amber-fg, #b45309)\">· +{{p0}} {{p1}} unlotted{{p2}}</span>", p0: esc((+plan.shortfall.toFixed(3)).toString()), p1: esc(row.unit), p2: blockedNote ? ` (${blockedNote})` : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.434c5693db", { defaultValue: "(stock in no lot, so a trace can’t name it)" }) : (' (stock in no lot, so a trace can’t name it)')) }) : (` <span style="color:var(--dk-amber-fg, #b45309)">· +${esc((+plan.shortfall.toFixed(3)).toString())} ${esc(row.unit)} unlotted${blockedNote ? ` (${blockedNote})` : ' (stock in no lot, so a trace can’t name it)'}</span>`)))
    : '';
  return `<div style="font-size:11px;color:var(--text-muted);margin-top:2px">${plan.pinned ? 'Chosen lot' : esc(_lotStrategy().toUpperCase())}: ${parts.join(' · ')}${short}</div>`;
}

// The weigh-out's own correction to a batch's draw (BUG-001, Jun 1 Nov). The sheet grosses an impure ingredient up for
// its purity (58.82 g of an 85% active for 50 g of active) and takes the difference out of the q.s. balance row, but the
// draw went by the recipe's nominal amounts, so stock fell short for every impure active and long for the balance. Per
// ingredient, the extra kg (or less) the weigh-out prescribes over the recipe on the formula's top-level rows; a
// sub-formula row is drawn through its own leaves as before. Empty when no row is grossed up.
function _batchWeighoutAdjKg(f, qty, unit, pins) {
  const adj = new Map();
  if (typeof scaleCompositionToBatch !== 'function' || typeof correctAmountForPurity !== 'function') return adj;
  const scaled = scaleCompositionToBatch(f, qty, unit);
  if (!scaled) return adj;
  const rows = (f.composition || []).map(c => {
    const raw = scaled.byRow.get(c), pc = correctAmountForPurity(c, raw, pins);
    return { comp: c, raw, amount: pc.amount, purity: pc.purity, activeAmount: pc.activeAmount };
  });
  if (!rows.some(r => r.purity != null)) return adj;   // nothing grossed up: the recipe is the weigh-out
  // The same q.s. target the weigh-out holds (_batchPlannedWeighout).
  const qsTarget = (scaled.density && scaled.density.source === 'finished' && scaled.partsSum != null) ? scaled.partsSum : qty;
  if (typeof applyQsBalance === 'function') applyQsBalance(rows, qsTarget);
  rows.forEach(r => {
    if (!r.comp.ingredientId || r.raw == null || !isFinite(r.raw) || r.amount == null || !isFinite(r.amount)) return;
    const diff = r.amount - r.raw;
    if (Math.abs(diff) < 1e-12) return;
    const ing = (db.ingredients || []).find(i => i.id === r.comp.ingredientId);
    // A volume row is the pure ingredient's volume: its own density makes it a mass; without one the recipe stands.
    const d = unit in VOL_TO_L && ing ? _densityToKgPerL(ing.density, ing.densityUnit) : null;
    const kg = unit in MASS_TO_KG ? diff * MASS_TO_KG[unit] : d ? diff * VOL_TO_L[unit] * d : null;
    if (kg != null) adj.set(r.comp.ingredientId, (adj.get(r.comp.ingredientId) || 0) + kg);
  });
  return adj;
}

function computeBatchConsumption(batch) {
  // Inventory is Pro: a Free batch is a clean no-op on stock (no rows to consume,
  // so the consume-confirm prompt is skipped and stockOnHand is never touched).
  if (!_inventoryFeatureOn()) return [];
  if (!batch || !batch.targetQuantity) return [];
  if (Array.isArray(batch.sourceBlend) && batch.sourceBlend.length) return [];   // a blend's raw materials were drawn at its parents
  const f = (typeof flBatchFormula === 'function' ? flBatchFormula(batch) : db.formulations.find(x => x.id === batch.formulationId));
  if (!f) return [];
  const batchQty = parseFloat(batch.targetQuantity);
  const batchUnit = batch.unit || 'kg';
  if (!isFinite(batchQty) || batchQty <= 0) return [];

  // Convert the batch quantity to a mass basis (kg). For volume batches
  // we need the formula's rolled-up density to convert L → kg; if that's
  // not available, we mark every row as unresolvable rather than guessing.
  let batchKg = null;
  if (batchUnit in MASS_TO_KG) {
    batchKg = batchQty * MASS_TO_KG[batchUnit];
  } else if (batchUnit in VOL_TO_L) {
    // Rolled-up formula density in kg/L. The actual helper is
    // _rolledUpDensity (defined in js/nesting.js) — earlier code here
    // referenced a non-existent rolledUpFormulationDensity, so the
    // typeof check always failed and every volume batch's rows were
    // marked "no density or non-convertible unit" even when density
    // WAS set on the ingredients. One-letter rename fixes it.
    const fDens = (typeof _rolledUpDensity === 'function')
      ? _rolledUpDensity(f) : null;  // kg/L
    if (fDens) batchKg = (batchQty * VOL_TO_L[batchUnit]) * fDens;
  } else if (typeof _batchUnitMassKg === 'function' && _batchUnitMassKg(batch) != null) {
    batchKg = batchQty * _batchUnitMassKg(batch);   // 12 candles × 226.8 g (2 Dec)
  }

  // Flatten sub-formulas so every leaf ingredient gets one wt-fraction
  // entry (_weight is mass fraction of the leaf in the rolled-up
  // formula). Sum same-ingredient leaves so a single inventory delta
  // covers all of them.
  let leaves = [];
  if (typeof _flattenComposition === 'function') {
    const fl = _flattenComposition(f);
    leaves = (fl.rows || []).filter(r => r.ingredientId);
  } else {
    leaves = (f.composition || []).filter(c => c.ingredientId).map(c => ({
      ingredientId: c.ingredientId, _weight: null, amount: c.amount, unit: c.unit,
    }));
  }
  const perIng = new Map();
  leaves.forEach(r => {
    const cur = perIng.get(r.ingredientId) || { weight: 0 };
    if (typeof r._weight === 'number' && isFinite(r._weight)) cur.weight += r._weight;
    perIng.set(r.ingredientId, cur);
  });

  // Draw what the weigh-out prescribes, not the recipe's nominal amounts (BUG-001).
  // A count batch weighs out in its mass per unit's unit (12 candles → 2721.6 g), as _batchPlannedWeighout does.
  const _cnt = !(batchUnit in MASS_TO_KG) && !(batchUnit in VOL_TO_L) && batch.unitMass && batch.unitMass.unit in MASS_TO_KG;
  const woAdj = batchKg == null ? new Map() : _batchWeighoutAdjKg(f, _cnt ? batchQty * parseFloat(batch.unitMass.value) : batchQty,
    _cnt ? batch.unitMass.unit : batchUnit, batch.lotPins || null);
  const out = [];
  const _aside = typeof flCountedAside === 'function' ? flCountedAside(f.composition || []) : new Set();   // drawn below
  // A counted row (1 wick) whose ingredient has no weight per piece can't be flattened, so it would vanish from the
  // draw without a word. Name it, as for any other row that can't convert (2 Dec).
  (f.composition || []).forEach(c => {
    if (!c || !c.ingredientId || _aside.has(c) || perIng.has(c.ingredientId) || typeof flIsPieceUnit !== 'function' || !flIsPieceUnit(c.unit) || flPieceRowKg(c) != null) return;
    const ing = (db.ingredients || []).find(i => i.id === c.ingredientId);
    if (!ing || (!_isInventoryTracked(ing) && !ing.stockUnit) || !(parseFloat(c.amount) > 0)) return;
    out.push({ ing, delta: 0, unit: ing.stockUnit || c.unit, ok: false, reason: `Set a weight per piece on ${ing.name || ing.uid} to deduct it` });
  });
  for (const [ingId, info] of perIng) {
    const ing = (db.ingredients || []).find(i => i.id === ingId);
    if (!ing) continue;
    if (!_isInventoryTracked(ing) && !ing.stockUnit) continue;
    const stockUnit = ing.stockUnit || _guessIngredientUnit(ingId) || 'g';
    if (batchKg == null) {
      out.push({ ing, delta: 0, unit: stockUnit, ok: false,
        reason: `Volume batch needs formula density to convert` });
      continue;
    }
    if (!isFinite(info.weight) || info.weight <= 0) {
      out.push({ ing, delta: 0, unit: stockUnit, ok: false,
        reason: `Wt-fraction unresolved (check that all rows have units)` });
      continue;
    }
    // Mass of this ingredient in the batch (kg), as weighed out.
    const leafKg = Math.max(0, batchKg * info.weight + (woAdj.get(ingId) || 0));
    // Convert kg → stockUnit. Mass→mass is trivial; mass→volume needs density.
    let stockValue = null;
    if (stockUnit in MASS_TO_KG) {
      stockValue = leafKg / MASS_TO_KG[stockUnit];
    } else if (stockUnit in VOL_TO_L) {
      const d = _densityToKgPerL(ing.density, ing.densityUnit);
      if (d) stockValue = (leafKg / d) / VOL_TO_L[stockUnit];
    } else if (typeof flIsPieceUnit === 'function' && flIsPieceUnit(stockUnit) && flPieceMassKg(ing.unitMass)) {
      stockValue = flPieceCount(leafKg / flPieceMassKg(ing.unitMass));   // wicks stocked in pieces, by weight per piece (2 Dec)
    }
    if (stockValue == null) {
      // Two reasons stockValue can be null at this point:
      //   • stockUnit is a volume unit but the ingredient has no
      //     density → adding density fixes it
      //   • stockUnit is a count / length / custom unit not derivable
      //     from a mass/volume batch (e.g. 'each', 'units') → density
      //     wouldn't help; user logs manually
      const reason = (stockUnit in VOL_TO_L)
        ? `Need density on ${ing.name || ing.uid} to convert kg → ${stockUnit}`
        : (typeof flIsPieceUnit === 'function' && flIsPieceUnit(stockUnit))
          ? `Set a weight per piece on ${ing.name || ing.uid} to deduct it in ${stockUnit}`
          : `Stock unit "${stockUnit}" isn't derivable from a mass/volume batch — log manually after save`;
      out.push({ ing, delta: 0, unit: stockUnit, ok: false, reason });
      continue;
    }
    // Round the final delta to clean up IEEE 754 dust from the
    // intermediate fraction math (e.g. weight 0.39999...997 × 1000 g
    // batch → -399.99999...994 instead of -400). 6 decimal places is
    // well finer than any practical stock unit (a microgram in kg
    // terms, a microlitre in L terms) — anything below that is
    // calculation noise, not signal. Using +toFixed(n) returns a
    // number with trailing zeros stripped. Applied here at the
    // boundary so the dust never enters db.stockMovements; upstream
    // math (cost, properties, scale-to-batch) is unaffected.
    out.push({ ing, delta: -(+stockValue.toFixed(6)), unit: stockUnit, ok: true });
  }
  // Parts counted per piece beside a % recipe (1 wick per candle, flCountedAside) are outside the flattened mix: draw
  // their count × the pieces the batch makes (12 candles: 12 wicks), in pieces or through the weight per piece (3 Dec).
  // The same inside sub-formulas (a gift set of two candles draws two wicks a set; flNestedCounted, 12-04).
  const _nested = (batchKg > 0 && typeof flNestedCounted === 'function') ? flNestedCounted(f, batchKg) : { draws: [], unresolved: [] };
  _nested.unresolved.forEach(u => out.push({ ing: { id: 'sub:' + u.formulationId, name: u.name }, delta: 0, unit: 'piece', ok: false, reason: `Set a fill on ${u.name} to count its parts per piece` }));
  if (_aside.size || _nested.draws.length) {
    const isCount = !(batchUnit in MASS_TO_KG) && !(batchUnit in VOL_TO_L) && typeof _batchUnitMassKg === 'function' && _batchUnitMassKg(batch) != null;
    const units = _aside.size ? flProductUnits(f, batchKg, isCount ? batchQty : null) : 1;
    const todo = [..._aside].map(c => ({ c, pieces: parseFloat(c.amount) * units })).concat(_nested.draws.map(d => ({ c: d.row, pieces: d.pieces })));
    todo.forEach(({ c, pieces }) => {
      const ing = (db.ingredients || []).find(i => i.id === c.ingredientId);
      if (!ing || (!_isInventoryTracked(ing) && !ing.stockUnit)) return;
      const stockUnit = ing.stockUnit || c.unit;
      const oneKg = flPieceMassKg(ing.unitMass);
      let v = null;
      if (flIsPieceUnit(stockUnit)) v = flPieceCount(pieces);
      else if (stockUnit in MASS_TO_KG && oneKg) v = pieces * oneKg / MASS_TO_KG[stockUnit];
      if (v == null || !isFinite(v)) { out.push({ ing, delta: 0, unit: stockUnit, ok: false, reason: `Set a weight per piece on ${ing.name || ing.uid} to deduct it in ${stockUnit}` }); return; }
      const had = out.find(r => r.ing === ing && r.ok && r.unit === stockUnit);
      if (had) had.delta = -(+(-had.delta + v).toFixed(6));
      else out.push({ ing, delta: -(+v.toFixed(6)), unit: stockUnit, ok: true });
    });
  }
  return out;
}

// Confirm-then-apply consumption for a batch or sample. Shows a modal
// listing the per-ingredient decrements; on confirm, hands the okRows
// to the caller via onProceed(okRows). The caller is responsible for
// actually recording the stock movements with the real entity.id —
// this lets the caller decide whether the entity even exists yet (the
// create-on-confirm flow in batches.js / samples.js builds a preview,
// runs this against it, and only calls createBatch / createSample
// after the user confirms; cancel means no entity was ever created,
// no movements recorded, no audit clutter). onCancel fires when the
// user clicks Cancel / ✕ Close / backdrop — wired through to
// showModal's onCancel hook.
//
// `kind` is 'batch' (default — back-compat) or 'sample'. It only
// affects the modal copy + primary action label; the math, schema,
// and onProceed contract are identical.
// LP1: the open stock-confirm dialog (its batch and current rows), so a lot picked in it redraws the rows in place.
let _lotPinCtx = null;
function _flLotPinPick(sel) {
  const ctx = _lotPinCtx; if (!ctx || !sel) return;
  const ingId = sel.dataset.ing, v = sel.value || '';
  const pins = Object.assign({}, ctx.batch.lotPins || {});
  if (v) pins[ingId] = v; else delete pins[ingId];
  ctx.batch.lotPins = Object.keys(pins).length ? pins : undefined;
  ctx.refresh();
}
function _flLotSkipExpired(cb) {
  const ctx = _lotPinCtx; if (!ctx || !cb) return;
  const pins = Object.assign({}, ctx.batch.lotPins || {});
  if (cb.checked) pins[cb.dataset.ing] = LOT_SKIP_EXPIRED; else delete pins[cb.dataset.ing];
  ctx.batch.lotPins = Object.keys(pins).length ? pins : undefined;
  ctx.refresh();
}
function confirmBatchConsumption(batch, onProceed, onCancel, kind) {
  kind = kind || 'batch';
  const _isSample = kind === 'sample';
  // LP1 (19 Nov): each row may pin a lot (the picker below); the choice lives on the batch (lotPins), so the draw,
  // the weigh-out's purity and later edits all follow it.
  const _withPins = (list) => list.map(r => Object.assign(r, { pinLotId: (batch.lotPins || {})[r.ing.id] || null }));
  const rows = _withPins(computeBatchConsumption(batch));
  const trackedRows = rows.filter(r => _isInventoryTracked(r.ing));
  if (!trackedRows.length) {
    // Nothing tracked — skip the modal entirely.
    if (onProceed) onProceed([]);
    return;
  }
  const okRows  = trackedRows.filter(r => r.ok);
  const errRows = trackedRows.filter(r => !r.ok);
  const negStock = okRows.filter(r => {
    const cur = parseFloat(r.ing.stockOnHand);
    return isFinite(cur) && (cur + r.delta) < 0;
  });
  const _pinHtml = (r) => {
    if (!((parseFloat(r.delta) || 0) < 0)) return '';
    const ch = _lotPinChoices(r.ing, r.unit);
    const skip = r.pinLotId === LOT_SKIP_EXPIRED, day = _lotToday();
    const skipHtml = (skip || ch.some(l => _lotExpiredOn(l, day)))
      ? `<label style="display:inline-flex;gap:5px;align-items:center;margin:3px 0 0;font-size:11.5px;color:var(--text-muted);cursor:pointer"><input type="checkbox" class="fl-lot-skipexp" data-ing="${esc(r.ing.id)}"${skip ? ' checked' : ''} onchange="_flLotSkipExpired(this)" style="width:auto;height:auto;margin:0" /> Skip expired lots</label>` : '';
    if (skip) return `<div>${skipHtml}</div>`;
    if (ch.length < 2 && !r.pinLotId) return skipHtml ? `<div>${skipHtml}</div>` : '';
    const opt = (v, l) => `<option value="${esc(v)}"${(r.pinLotId || '') === v ? ' selected' : ''}>${esc(l)}</option>`;
    return `${skipHtml ? `<div>${skipHtml}</div>` : ''}<div style="margin-top:3px"><select class="fl-lot-pin" data-ing="${esc(r.ing.id)}" onchange="_flLotPinPick(this)" aria-label="Lot to draw from" style="font-size:11.5px;padding:2px 6px;height:auto;width:auto;max-width:100%">
      ${opt('', 'Lot: ' + _lotStrategy().toUpperCase() + ' (auto)')}${ch.map(l => opt(l.id, _lotPinLabel(l))).join('')}</select></div>`;
  };
  const _rowsHtml = (okList) => okList.map(r => {
    const cur = parseFloat(r.ing.stockOnHand);
    const remaining = isFinite(cur) ? (cur + r.delta) : null;
    const overshoot = remaining != null && remaining < 0;
    const un = q => esc(typeof flUnitN === 'function' ? flUnitN(+(+q).toFixed(3), r.unit) : r.unit);   // "24 pieces" (7 Dec)
    return `<tr style="border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
      <td style="padding:6px 10px;font-size:12.5px;color:var(--text)">${esc(r.ing.name || r.ing.uid)}${_lotDrawSubline(r)}${_pinHtml(r)}</td>
      <td style="padding:6px 10px;font-size:12.5px;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--dk-red-fg, #991b1b)">${esc((+(r.delta).toFixed(3)).toString())} ${un(r.delta)}</td>
      <td style="padding:6px 10px;font-size:12px;color:var(--text-muted);font-variant-numeric:tabular-nums;white-space:nowrap">${isFinite(cur) ? esc((+cur.toFixed(3)).toString()) + ' ' + un(cur) : '—'}${_heldQtyNote(r.ing, r.unit, cur)}</td>
      <td style="padding:6px 10px;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;${overshoot ? 'color:var(--dk-red-fg, #dc2626);font-weight:600' : 'color:var(--text-muted)'}">${remaining != null ? esc((+remaining.toFixed(3)).toString()) + ' ' + un(remaining) + (overshoot ? ' ⚠' : '') : '—'}</td>
    </tr>`;
  }).join('');
  const rowHtml = _rowsHtml(okRows);
  _lotPinCtx = { batch, okRows, refresh() {
    const fresh = _withPins(computeBatchConsumption(batch)).filter(r => _isInventoryTracked(r.ing) && r.ok);
    this.okRows = fresh;
    const tb = document.getElementById('fl-consume-rows');
    if (tb) tb.innerHTML = _rowsHtml(fresh);
  } };
  const errHtml = errRows.length
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.1a37154bc7", { defaultValue: "<div style=\"margin-top:10px;padding:8px 12px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #78350f)\"> <strong>{{p0}}</strong> row{{p1}} couldn't be auto-deducted (no density or non-convertible unit). Adjust manually after save if needed: <ul style=\"margin:6px 0 0 18px;padding:0\">{{p2}}</ul> </div>", p0: errRows.length, p1: errRows.length === 1 ? '' : 's', p2: errRows.map(r => `<li>${esc(r.ing.name)} — ${esc(r.reason || '')}</li>`).join('') }) : (`<div style="margin-top:10px;padding:8px 12px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #78350f)">
        <strong>${errRows.length}</strong> row${errRows.length === 1 ? '' : 's'} couldn't be auto-deducted (no density or non-convertible unit). Adjust manually after save if needed:
        <ul style="margin:6px 0 0 18px;padding:0">${errRows.map(r => `<li>${esc(r.ing.name)} — ${esc(r.reason || '')}</li>`).join('')}</ul>
      </div>`))
    : '';
  const negHtml = negStock.length
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.4af183f68f", { defaultValue: "<div style=\"margin-top:10px;padding:8px 12px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);border-radius:6px;font-size:12px;color:var(--dk-red-fg, #991b1b)\"> <strong>{{p0}}</strong> ingredient{{p1}} will go negative. Proceed only if you'll receive new stock before consuming the deficit.{{p2}} </div>", p0: negStock.length, p1: negStock.length === 1 ? '' : 's', p2: _negWhyHtml(negStock) }) : (`<div style="margin-top:10px;padding:8px 12px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);border-radius:6px;font-size:12px;color:var(--dk-red-fg, #991b1b)">
        <strong>${negStock.length}</strong> ingredient${negStock.length === 1 ? '' : 's'} will go negative. Proceed only if you'll receive new stock before consuming the deficit.${_negWhyHtml(negStock)}
      </div>`))
    : '';
  const _entity = _isSample ? 'sample' : 'batch';
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.8beeb76333", { defaultValue: "Confirm stock consumption" }) : ('Confirm stock consumption')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.4c8afe547c", { defaultValue: "<div style=\"font-size:13px;color:var(--text);margin-bottom:10px;line-height:1.5\"> Saving this {{p0}} will consume the following stock. Movements are logged and click through to the {{p1}} from each ingredient's Stock movements card. <strong>Cancel here discards the {{p2}} entirely</strong> — nothing is saved unless you confirm. </div> <table style=\"width:100%;border-collapse:collapse\"> <thead><tr style=\"background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)\"> <th style=\"text-align:left;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em\">Ingredient</th> <th style=\"text-align:right;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em\">Delta</th> <th style=\"text-align:left;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em\">Now</th> <th style=\"text-align:left;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em\">After</th> </tr></thead> <tbody id=\"fl-consume-rows\">{{p3}}</tbody> </table> {{p4}}{{p5}}", p0: _entity, p1: _entity, p2: _entity, p3: rowHtml || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.d6f3d12042", { defaultValue: "<tr><td colspan=\"4\" style=\"padding:14px;text-align:center;color:var(--text-muted)\">Nothing to deduct (all rows skipped).</td></tr>" }) : (`<tr><td colspan="4" style="padding:14px;text-align:center;color:var(--text-muted)">Nothing to deduct (all rows skipped).</td></tr>`)), p4: negHtml, p5: errHtml }) : (`
    <div style="font-size:13px;color:var(--text);margin-bottom:10px;line-height:1.5">
      Saving this ${_entity} will consume the following stock. Movements are logged and click through to the ${_entity} from each ingredient's Stock movements card. <strong>Cancel here discards the ${_entity} entirely</strong> — nothing is saved unless you confirm.
    </div>
    <table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)">
        <th style="text-align:left;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">Ingredient</th>
        <th style="text-align:right;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">Delta</th>
        <th style="text-align:left;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">Now</th>
        <th style="text-align:left;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">After</th>
      </tr></thead>
      <tbody id="fl-consume-rows">${rowHtml || `<tr><td colspan="4" style="padding:14px;text-align:center;color:var(--text-muted)">Nothing to deduct (all rows skipped).</td></tr>`}</tbody>
    </table>
    ${negHtml}${errHtml}
  `)), () => {
    // Caller handles createBatch + recordStockMovement + audit. We pass
    // okRows so the caller can attach the real batch.id to each movement.
    const ctx = _lotPinCtx; _lotPinCtx = null;
    const rows = ctx && ctx.batch === batch ? ctx.okRows : okRows;
    // The dialog showed "After −5.11 kg" and said it will go negative; Confirm is the yes to that (DF-1215b L1: the
    // save then skipped the movement, so the batch used water the ledger never lost).
    (rows || []).forEach(r => { if (r) r.confirmedNeg = true; });
    if (onProceed) onProceed(rows);
  }, /*wide*/ 'mid', /*onCancel*/ () => { _lotPinCtx = null; if (onCancel) onCancel(); });
  // Replace the modal's primary action label with something more descriptive.
  requestAnimationFrame(() => {
    const saveBtn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
    if (saveBtn && saveBtn.textContent.trim() === 'Save') saveBtn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.700824c68a", { defaultValue: "↓ Confirm & save {{p0}}", p0: _entity }) : (`↓ Confirm & save ${_entity}`));
  });
  _heldGateMount(okRows, _entity);   // HL1
}


// ====== Tier 3 — batch edit delta + status reversal =================
// Sum every logged movement for a batchId, grouped by ingredientId.
// Includes 'batch' (original consumption), 'batch-adjust' (edit
// deltas), AND 'batch-reverse' (cancellation refunds) so the resulting
// totals reflect the current net inventory effect of this batch.
// Returns Map<ingId, { totalDelta, unit }>. Unit follows the latest
// movement we saw for that ingredient — assumed consistent within a
// batch's history because computeBatchConsumption emits in
// ingredient.stockUnit which doesn't change mid-life.
function _sumBatchMovements(batchId) {
  const out = new Map();
  (db.stockMovements || []).forEach(m => {
    if (m.batchId !== batchId) return;
    if (!m.ingredientId) return;
    // Manual material additions ("spikes" — a catalyst / colorant / q.s.
    // carrier consumed into a batch that isn't in the formula) live in
    // their own reason family and are deliberately ORTHOGONAL to the
    // formula-vs-logged reconciliation. If they were summed here, the
    // adjustment engine would see them as "logged but not in target" and
    // emit a refund row the next time the batch's target quantity is
    // edited — silently reversing a real material draw. They net to zero
    // on their own (add + add-reverse/add-restore), so skipping the whole
    // family keeps reconciliation about formula ingredients only.
    if (m.reason === 'batch-add' || m.reason === 'batch-add-reverse' || m.reason === 'batch-add-restore') return;
    const cur = out.get(m.ingredientId) || { totalDelta: 0, unit: m.unit };
    cur.totalDelta += (parseFloat(m.delta) || 0);
    cur.unit = m.unit || cur.unit;
    out.set(m.ingredientId, cur);
  });
  return out;
}

// Compute the inventory delta needed to bring this batch's logged
// stock in line with its CURRENT targetQuantity / unit / formula.
// Same row shape as computeBatchConsumption ({ ing, delta, unit, ok,
// reason? }), but delta is the INCREMENTAL change vs. what's already
// logged — confirming applies it on top, not as a fresh full
// deduction.
//
//   Scale up (1 kg → 2 kg):
//     target  = −1200 g pigment   (computeBatchConsumption at 2 kg)
//     logged  =  −600 g pigment   (sum of every movement)
//     delta   =  −600 g pigment   (more to deduct)
//
//   Scale down (1 kg → 0.5 kg):
//     target  =  −300 g pigment
//     logged  =  −600 g pigment
//     delta   =  +300 g pigment   (refund)
//
//   Formula change removes an ingredient:
//     target  =   0   (ingredient not in new flatten)
//     logged  = −500
//     delta   = +500  (full refund)
//
// Rows where |delta| < 1e-9 are skipped — pure metadata edits that
// change nothing material produce no rows and the caller's
// confirmBatchAdjustment then skips opening the modal.
function computeBatchAdjustment(batch) {
  if (!_inventoryFeatureOn()) return [];   // Free: never touch stock (incl. a downgraded user's retained movements)
  if (!batch || !batch.id) return [];
  const targetRows = computeBatchConsumption(batch);
  const logged = _sumBatchMovements(batch.id);
  const handled = new Set();
  const out = [];
  // Same 6-decimal rounding pattern as computeBatchConsumption — keeps
  // float dust out of recorded movements when target - loggedAmt
  // straddles a precision boundary (e.g. -400.000000 − -399.999999 =
  // -0.000001 dust, well below the 1e-9 skip threshold but still
  // appears in the modal as a phantom row otherwise).
  const _clean = n => +n.toFixed(6);
  targetRows.forEach(r => {
    if (!r.ing) return;
    handled.add(r.ing.id);
    if (!r.ok) { out.push(r); return; }
    const loggedAmt = (logged.get(r.ing.id)?.totalDelta) || 0;
    const delta = _clean(r.delta - loggedAmt);
    if (Math.abs(delta) < 1e-9) return;
    out.push({ ing: r.ing, delta, unit: r.unit, ok: true });
  });
  // Refund rows: ingredients logged against this batch but not in the
  // current target consumption (formula was changed, an ingredient was
  // removed, etc.). Their full logged contribution gets refunded.
  for (const [ingId, loggedRow] of logged) {
    if (handled.has(ingId)) continue;
    if (Math.abs(loggedRow.totalDelta) < 1e-9) continue;
    const ing = (db.ingredients || []).find(i => i.id === ingId);
    if (!ing) continue;
    out.push({ ing, delta: _clean(-loggedRow.totalDelta), unit: loggedRow.unit, ok: true });
  }
  return out;
}

// ====== Stock is taken when a batch starts (build 23h) ======
// Jun, 2026-10-12: "take stock when it leaves Planned". A batch draws its formula's
// stock when it moves from Planned to In Progress or Completed, for whatever it has
// not taken yet (computeBatchAdjustment: target − logged). A batch created as In
// Progress or Completed confirms its draw at creation, so it owes nothing later. One
// created as Planned (20 Nov: the Batch form too, not only "Make batches", a duplicate,
// or a re-plan after a cancellation) owes its stock and is offered it here. While a batch is
// Planned and has taken nothing, editing its quantity moves no stock either.
// The AI's update_batch already followed this rule (_AI_BATCH_CONSUMING, gemini.js).
const BATCH_STARTED_STATUSES = ['In Progress', 'Completed'];
function batchLeavesPlanned(prevStatus, nextStatus) {
  return (prevStatus || 'Planned') === 'Planned' && BATCH_STARTED_STATUSES.includes(nextStatus);
}
// Nothing of its formula taken (net of reversals and refunds).
function _batchTookNothing(b) {
  if (!b || !b.id) return true;
  for (const [, r] of _sumBatchMovements(b.id)) if (Math.abs(r.totalDelta) > 1e-9) return false;
  return true;
}
// Planned and nothing taken yet: its stock waits for the start.
// Supplier-lot sim (21 Nov): Dan learned his batch was short only when he started it, and the dialog gave a bare
// minus. Why an ingredient is short: stock on hold, or a lot disposed in the last 30 days.
function _shortWhy(ing, unit) {
  if (!ing) return '';
  const out = [];
  const held = (typeof _heldQty === 'function') ? _heldQty(ing, unit) : 0;
  if (held > 0) out.push(`${+held.toFixed(3)} ${unit || ''}`.trim() + ' on hold');
  const cut = Date.now() - 30 * 86400000;
  (db.lots || []).filter(l => l && l.ingredientId === ing.id && l.status === 'disposed' && l.disposedAt && new Date(l.disposedAt).getTime() >= cut)
    .forEach(l => out.push(`lot ${l.lotNumber || l.uid} disposed ${flLocalDay(l.disposedAt)}${l.disposeReason ? ', ' + String(l.disposeReason).toLowerCase() : ''}`));
  return out.join('; ');
}
// The batch's ingredients that carry no stock (computeBatchConsumption leaves them out, so the dialog said nothing).
function _batchUntrackedNames(b) {
  const f = b && (typeof flBatchFormula === 'function' ? flBatchFormula(b) : (db.formulations || []).find(x => x.id === b.formulationId));
  if (!f) return [];
  let ids = [];
  try { ids = (typeof _flattenComposition === 'function') ? (_flattenComposition(f).rows || []).map(r => r.ingredientId) : (f.composition || []).map(c => c.ingredientId); } catch (_) { return []; }
  const out = [];
  [...new Set(ids.filter(Boolean))].forEach(id => {
    const ing = (db.ingredients || []).find(i => i.id === id);
    if (ing && !_isInventoryTracked(ing)) out.push(ing.name || ing.uid || id);
  });
  return out;
}
function _negWhyHtml(list) {
  const rows = (list || []).map(x => ({ n: x.ing && (x.ing.name || x.ing.uid), w: _shortWhy(x.ing, x.unit) })).filter(x => x.w);
  return rows.length ? `<div class="fl-neg-why" style="margin-top:4px">${rows.map(x => `<div>${esc(x.n)}: ${esc(x.w)}</div>`).join('')}</div>` : '';
}
// What a batch would take against what is usable today (on hand less held lots), for batches that have taken nothing.
function flBatchShortfalls(b) {
  if (!b || !_inventoryFeatureOn() || typeof computeBatchAdjustment !== 'function') return [];
  let rows = []; try { rows = computeBatchAdjustment(b) || []; } catch (_) { return []; }
  return rows.filter(r => r && r.ok && r.ing && r.delta < -1e-9 && _isInventoryTracked(r.ing)).map(r => {
    const cur = parseFloat(r.ing.stockOnHand);
    const usable = Math.max(0, (isFinite(cur) ? cur : 0) - ((typeof _heldQty === 'function') ? _heldQty(r.ing, r.unit) : 0));
    return { ing: r.ing, unit: r.unit, need: -r.delta, usable, short: -r.delta - usable };
  }).filter(x => x.short > 1e-6);
}
function flBatchShortText(b) {
  const f = n => (+(+n).toFixed(3)).toString();
  return flBatchShortfalls(b).map(x => `${x.ing.name || x.ing.uid} needs ${f(x.need)} ${x.unit}, ${f(x.usable)} ${x.unit} usable`).join('; ');
}
function flBatchShortNoteHtml(b) {
  if (!batchStockDeferred(b)) return '';
  const list = flBatchShortfalls(b); if (!list.length) return '';
  const f = n => (+(+n).toFixed(3)).toString();
  return `<div class="fl-batch-short" style="margin-bottom:12px;padding:8px 12px;border-radius:10px;background:var(--dk-amber-bg, #fffbeb);border:1px solid var(--dk-amber-line, #fcd34d);color:var(--dk-amber-fg, #92400e);font-size:12.5px;line-height:1.55"><strong>Short for this batch today.</strong>${list.map(x => {
    const w = _shortWhy(x.ing, x.unit);
    return `<div><a onclick="navigate('ingredient-detail','${escJsAttr(x.ing.id)}')" style="cursor:pointer;color:inherit;text-decoration:underline">${esc(x.ing.name || x.ing.uid)}</a>: needs ${f(x.need)} ${esc(x.unit)}, ${f(x.usable)} ${esc(x.unit)} usable${w ? ` (${esc(w)})` : ''}</div>`;
  }).join('')}</div>`;
}
// Planned batches that an ingredient can no longer cover: said to whoever disposes or holds its lot.
function flPlannedShortFor(ingId) {
  return (db.batches || []).filter(b => b && batchStockDeferred(b) && flBatchShortfalls(b).some(x => x.ing.id === ingId));
}
function _plannedShortToast(ingId) {
  let list = []; try { list = flPlannedShortFor(ingId); } catch (_) { return; }
  if (!list.length || typeof toast !== 'function') return;
  const names = list.slice(0, 3).map(b => (b.uid || 'batch') + (b.preparedBy ? ` (${b.preparedBy})` : '')).join(', ');
  toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.54f9f78bcb", { defaultValue: "{{p0}} planned batch{{p1}} now short of this ingredient: {{p2}}{{p3}}.", p0: list.length, p1: list.length === 1 ? ' is' : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.4d28a6d92d", { defaultValue: "es are" }) : ('es are')), p2: names, p3: list.length > 3 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.1deea2ca50", { defaultValue: ", and more" }) : (', and more')) : '' }) : (`${list.length} planned batch${list.length === 1 ? ' is' : 'es are'} now short of this ingredient: ${names}${list.length > 3 ? ', and more' : ''}.`)), 'info', { duration: 9000 });
}
function batchStockDeferred(b) {
  return !!b && (b.status || 'Planned') === 'Planned' && _batchTookNothing(b);
}
// A started batch whose stock was declined ("Not now") and is still owed (build 23i).
// Jun: "if making a Batch, edit to Completed, then choose Not Now, is there another chance
// to take stock?" — yes: the batch page shows a note with Take stock now, and the Batches
// list a Stock filter. Only batches someone actually declined carry b.stockPending, so old
// batches and demo data (made before stock tracking, with no movements) never show as owing.
function batchOwesStock(b) {
  if (!b || !b.stockPending || b.parentBatchId || !BATCH_STARTED_STATUSES.includes(b.status) || !_inventoryFeatureOn()) return false;
  return computeBatchAdjustment(b).some(r => r.ok && r.ing && r.delta < -1e-9 && _isInventoryTracked(r.ing));
}
function batchTakeOwedStock(ids, after) {
  if (typeof flViewOnlyBlocked === 'function' && flViewOnlyBlocked()) return;
  const list = (Array.isArray(ids) ? ids : [ids]).filter(id => batchOwesStock(getBatch(id)));
  if (!list.length) { if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.f5042f0a85", { defaultValue: "Nothing is owed: these batches have taken their stock." }) : ('Nothing is owed: these batches have taken their stock.'))); return; }
  confirmBatchesStartStock(list, {
    title: list.length === 1 ? 'Take stock for this batch now?' : `Take stock for ${list.length} batches now?`,
    lead: list.length === 1 ? 'This batch has started but its ingredients were not taken out of stock. Lots are drawn in your usual order (FIFO / FEFO).'
      : `These <strong>${list.length}</strong> batches have started but their ingredients were not taken out of stock. Lots are drawn in your usual order (FIFO / FEFO).`,
    onDone: after,
  });
}
// Two devices starting the same batch both took its stock (24m; a known limit since 23h). Each
// computed "owed" from its own copy, drew it, and synced: the ledger then held two takes while
// on-hand, a last-writer-wins field on the ingredient, showed one. The take's movement ids are
// now derived from the batch, the round (how many movements the batch already has: the same on
// two devices that start from the same synced state) and the ingredient, so the second device
// writes the same records, sync keeps one, and on-hand and ledger agree. A later, separate
// take (a second round after a partial one) gets new ids because the round has moved on.
function _batchTakeIdBase(batchId, ingId, unit) {
  const round = (db.stockMovements || []).filter(m => m && m.batchId === batchId).length;
  const s = `bst|${batchId}|${round}|${ingId}|${unit || ''}`;
  let h1 = 5381, h2 = 52711;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = (h1 * 33) ^ c; h2 = (h2 * 31) ^ c; }
  return 'bst' + (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}
// One confirmation for one or many batches: totals per ingredient, then each batch's
// own rows drawn through the lot engine (_consumeWithLots), reason 'batch' for a first
// draw, 'batch-adjust' on top of an earlier one. opts: { title, lead, okLabel, onDone }.
// Declining keeps the batches as they are and takes nothing.
function confirmBatchesStartStock(batchIds, opts) {
  opts = opts || {};
  const done = () => { if (typeof opts.onDone === 'function') opts.onDone(); };
  if (!_inventoryFeatureOn() || typeof getBatch !== 'function') { done(); return; }
  const per = [];
  const untracked = new Set();   // 21 Nov: rows the dialog used to leave out without a word
  (batchIds || []).forEach(id => {
    const b = getBatch(id);
    if (!b) return;
    const all = computeBatchAdjustment(b).filter(r => r.ing);
    _batchUntrackedNames(b).forEach(n => untracked.add(n));
    const rows = all.filter(r => _isInventoryTracked(r.ing));
    const okRows = rows.filter(r => r.ok && Math.abs(r.delta) > 1e-9);
    const errRows = rows.filter(r => !r.ok);
    // Draw what was weighed (Jun, 17 Dec, round 9: "Draw the actual"): a batch whose as-prepared rows are logged before
    // it starts takes those amounts, not the planned ones. The planned draw stays the 'batch' movement (so edits to the
    // batch keep reconciling against the recipe) and the difference rides on top as the weigh-out's own 'batch-add'
    // movement, the same one "Adjust stock to the weigh-out" records.
    const extra = new Map();
    if (_batchTookNothing(b) && Array.isArray(b.actualComposition) && b.actualComposition.length && typeof _batchWeighedPerIngredient === 'function') {
      for (const [ingId, w] of _batchWeighedPerIngredient(b)) {
        const r = okRows.find(x => x.ing.id === ingId);
        if (!r || !w.ok || !isFinite(w.amount)) continue;
        const d = -w.amount - r.delta;
        if (Math.abs(d) > Math.max(1e-6, 1e-4 * Math.abs(r.delta))) extra.set(ingId, +d.toFixed(6));
      }
    }
    if (okRows.length || errRows.length) per.push({ b, okRows, errRows, first: _batchTookNothing(b), extra });
  });
  const withRows = per.filter(p => p.okRows.length);
  const errN = per.reduce((n, p) => n + p.errRows.length, 0);
  if (!withRows.length) {
    if (errN && typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.0b015ac611", { defaultValue: "{{p0}} ingredient row{{p1}} couldn't be taken from stock automatically (no density or a unit that doesn't convert). Adjust them on the ingredient.", p0: errN, p1: errN === 1 ? '' : 's' }) : (`${errN} ingredient row${errN === 1 ? '' : 's'} couldn't be taken from stock automatically (no density or a unit that doesn't convert). Adjust them on the ingredient.`)));
    done(); return;
  }
  // Totals per ingredient (same ingredient, same stock unit across batches).
  const tot = new Map();
  withRows.forEach(p => p.okRows.forEach(r => {
    const k = r.ing.id + '|' + r.unit;
    const t = tot.get(k) || { ing: r.ing, unit: r.unit, delta: 0, n: 0 };
    t.delta += r.delta + ((p.extra && p.extra.get(r.ing.id)) || 0); t.n++; tot.set(k, t);
  }));
  const fmt = (n) => Number.isFinite(n) ? (+n.toFixed(3)).toString() : '—';
  const totals = [...tot.values()].sort((a, b) => String(a.ing.name || '').localeCompare(String(b.ing.name || '')));
  const neg = totals.filter(t => { const cur = parseFloat(t.ing.stockOnHand); return isFinite(cur) && cur + t.delta < 0; });
  const rowHtml = totals.map(t => {
    const cur = parseFloat(t.ing.stockOnHand);
    const after = isFinite(cur) ? cur + t.delta : null;
    const over = after != null && after < 0;
    return `<tr style="border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
      <td style="padding:6px 10px;font-size:12.5px;color:var(--text)">${esc(t.ing.name || t.ing.uid)}${withRows.length > 1 ? ` <span style="color:var(--text-muted);font-size:11.5px">· ${t.n} batch${t.n === 1 ? '' : 'es'}</span>` : ''}${_lotDrawSubline({ ing: t.ing, delta: t.delta, unit: t.unit })}</td>
      <td style="padding:6px 10px;font-size:12.5px;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;color:${t.delta > 0 ? 'var(--dk-green-fg, #15803d)' : 'var(--dk-red-fg, #991b1b)'};font-weight:600">${t.delta > 0 ? '+' : ''}${fmt(t.delta)} ${esc(t.unit)}</td>
      <td style="padding:6px 10px;font-size:12px;color:var(--text-muted);font-variant-numeric:tabular-nums;white-space:nowrap">${isFinite(cur) ? fmt(cur) + ' ' + esc(t.unit) : '—'}</td>
      <td style="padding:6px 10px;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;${over ? 'color:var(--dk-red-fg, #dc2626);font-weight:600' : 'color:var(--text-muted)'}">${after != null ? fmt(after) + ' ' + esc(t.unit) + (over ? ' ⚠' : '') : '—'}</td>
    </tr>`;
  }).join('');
  const nB = withRows.length;
  const who = nB === 1 ? `batch <strong>${esc(withRows[0].b.uid || '')}</strong>` : `<strong>${nB}</strong> batches`;
  const lead = opts.lead || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.5533cd5015", { defaultValue: "Starting {{p0}} takes its ingredients out of stock. Lots are drawn in your usual order (FIFO / FEFO).", p0: who }) : (`Starting ${who} takes its ingredients out of stock. Lots are drawn in your usual order (FIFO / FEFO).`));
  const th = (t, right) => `<th style="text-align:${right ? 'right' : 'left'};padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">${t}</th>`;
  showModal(opts.title || (nB === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.5a3ac2e60e", { defaultValue: "Take stock for this batch?" }) : ('Take stock for this batch?')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.4da5f8fa4d", { defaultValue: "Take stock for {{p0}} batches?", p0: nB }) : (`Take stock for ${nB} batches?`))), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.6be74848db", { defaultValue: "<div style=\"font-size:13px;color:var(--text);margin-bottom:10px;line-height:1.5\">{{p0}} <strong>Not now</strong> leaves stock as it is.</div> <table style=\"width:100%;border-collapse:collapse\"> <thead><tr style=\"background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)\">{{p1}}{{p2}}{{p3}}{{p4}}</tr></thead> <tbody>{{p5}}</tbody> </table> {{p6}} {{p7}} {{p8}}", p0: lead, p1: th('Ingredient'), p2: th('Change', true), p3: th('Now'), p4: th('After'), p5: rowHtml, p6: neg.length ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.b151d4ec7a", { defaultValue: "<div style=\"margin-top:10px;padding:8px 12px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);border-radius:6px;font-size:12px;color:var(--dk-red-fg, #991b1b)\"><strong>{{p0}}</strong> ingredient{{p1}} will go negative.{{p2}}</div>", p0: neg.length, p1: neg.length === 1 ? '' : 's', p2: _negWhyHtml(neg) }) : (`<div style="margin-top:10px;padding:8px 12px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);border-radius:6px;font-size:12px;color:var(--dk-red-fg, #991b1b)"><strong>${neg.length}</strong> ingredient${neg.length === 1 ? '' : 's'} will go negative.${_negWhyHtml(neg)}</div>`)) : '', p7: untracked.size ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.88be354d78", { defaultValue: "<div class=\"fl-consume-untracked\" style=\"margin-top:10px;font-size:12px;color:var(--text-muted);line-height:1.5\">Not stock-tracked, so nothing is taken: {{p0}}{{p1}}.</div>", p0: esc([...untracked].slice(0, 6).join(', ')), p1: untracked.size > 6 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.05c75c47c1", { defaultValue: ", and {{p0}} more", p0: untracked.size - 6 }) : (`, and ${untracked.size - 6} more`)) : '' }) : (`<div class="fl-consume-untracked" style="margin-top:10px;font-size:12px;color:var(--text-muted);line-height:1.5">Not stock-tracked, so nothing is taken: ${esc([...untracked].slice(0, 6).join(', '))}${untracked.size > 6 ? `, and ${untracked.size - 6} more` : ''}.</div>`)) : '', p8: errN ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.65c7049a89", { defaultValue: "<div style=\"margin-top:10px;padding:8px 12px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #78350f)\"><strong>{{p0}}</strong> row{{p1}} couldn't be taken automatically (no density or a unit that doesn't convert). Adjust them on the ingredient.</div>", p0: errN, p1: errN === 1 ? '' : 's' }) : (`<div style="margin-top:10px;padding:8px 12px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #78350f)"><strong>${errN}</strong> row${errN === 1 ? '' : 's'} couldn't be taken automatically (no density or a unit that doesn't convert). Adjust them on the ingredient.</div>`)) : '' }) : (`
    <div style="font-size:13px;color:var(--text);margin-bottom:10px;line-height:1.5">${lead} <strong>Not now</strong> leaves stock as it is.</div>
    <table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)">${th('Ingredient')}${th('Change', true)}${th('Now')}${th('After')}</tr></thead>
      <tbody>${rowHtml}</tbody>
    </table>
    ${neg.length ? `<div style="margin-top:10px;padding:8px 12px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);border-radius:6px;font-size:12px;color:var(--dk-red-fg, #991b1b)"><strong>${neg.length}</strong> ingredient${neg.length === 1 ? '' : 's'} will go negative.${_negWhyHtml(neg)}</div>` : ''}
    ${untracked.size ? `<div class="fl-consume-untracked" style="margin-top:10px;font-size:12px;color:var(--text-muted);line-height:1.5">Not stock-tracked, so nothing is taken: ${esc([...untracked].slice(0, 6).join(', '))}${untracked.size > 6 ? `, and ${untracked.size - 6} more` : ''}.</div>` : ''}
    ${errN ? `<div style="margin-top:10px;padding:8px 12px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #78350f)"><strong>${errN}</strong> row${errN === 1 ? '' : 's'} couldn't be taken automatically (no density or a unit that doesn't convert). Adjust them on the ingredient.</div>` : ''}
  `)), () => {
    withRows.forEach(p => {
      const note = `Taken when batch ${p.b.uid || p.b.id} started`;
      const reason = p.first ? 'batch' : 'batch-adjust';
      // Ids fixed for the whole batch BEFORE any is written: each write moves the round on.
      const bases = p.okRows.map(r => _batchTakeIdBase(p.b.id, r.ing.id, r.unit));
      p.okRows.forEach((r, ri) => {
        if (typeof _consumeWithLots === 'function') _consumeWithLots(r, { reason, batchId: p.b.id, note, idBase: bases[ri] });
        else recordStockMovement({ id: bases[ri] + ':all', ingredientId: r.ing.id, delta: r.delta, unit: r.unit, reason, batchId: p.b.id, note }, { silent: true });
      });
      if (typeof _audit === 'function') _audit('update', 'batch', p.b.id, `Stock taken on start: ${p.okRows.length} ingredient${p.okRows.length === 1 ? '' : 's'}`);
      // Then the weigh-out's difference, as "Adjust stock to the weigh-out" would.
      const wo = p.extra && p.extra.size && typeof computeBatchWeighoutStock === 'function' ? computeBatchWeighoutStock(getBatch(p.b.id)) : null;
      ((wo && wo.rows) || []).forEach(x => {
        const wnote = `Weigh-out of batch ${p.b.uid || p.b.id}`;
        if (typeof _consumeWithLots === 'function') _consumeWithLots(x, { reason: 'batch-add', batchId: p.b.id, note: wnote });
        else recordStockMovement({ ingredientId: x.ing.id, delta: x.delta, unit: x.unit, reason: 'batch-add', batchId: p.b.id, note: wnote }, { silent: true });
      });
    });
    // What was actually taken: the ledger refuses a draw below zero, or past its precision
    // limit, one movement at a time (recordStockMovement), so a short ingredient can leave a
    // batch only partly taken. Re-read what each still owes: a started batch that still owes
    // keeps its mark, so its page offers the rest once stock arrives (QA sweep, 23q).
    let short = 0;
    withRows.forEach(p => {
      const cur = getBatch(p.b.id); if (!cur) return;
      const owes = computeBatchAdjustment(cur).some(r => r.ok && r.ing && r.delta < -1e-9 && _isInventoryTracked(r.ing));
      if (owes) short++;
      const want = owes && BATCH_STARTED_STATUSES.includes(cur.status);
      if (!!cur.stockPending !== want && typeof updateBatch === 'function') updateBatch(cur.id, { stockPending: want });
    });
    if (typeof toast === 'function') toast(short
      ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.dc53192e9d", { defaultValue: "Stock taken, but {{p0}} short of some ingredients: {{p1}} the rest once stock arrives.", p0: short === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.051682724c", { defaultValue: "one batch is" }) : ('one batch is')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.7413ed1c9e", { defaultValue: "{{p0}} batches are", p0: short }) : (short + ' batches are')), p1: short === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.0b53e522b0", { defaultValue: "its page offers" }) : ('its page offers')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.4b221e9eb8", { defaultValue: "their pages offer" }) : ('their pages offer')) }) : (`Stock taken, but ${short === 1 ? 'one batch is' : short + ' batches are'} short of some ingredients: ${short === 1 ? 'its page offers' : 'their pages offer'} the rest once stock arrives.`))
      : (nB === 1 ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.493aa0edeb", { defaultValue: "Stock taken for the batch." }) : ('Stock taken for the batch.')) : (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.f5e48dac1d", { defaultValue: "Stock taken for {{p0}} batches.", p0: nB }) : (`Stock taken for ${nB} batches.`))));
    done();
  }, true, () => {
    // Declined: a started batch keeps a mark, so its page (and the Batches list's Stock
    // filter) can offer it again. A Planned one needs none: it is offered when it starts.
    withRows.forEach(p => {
      const cur = getBatch(p.b.id);
      if (cur && !cur.stockPending && BATCH_STARTED_STATUSES.includes(cur.status) && typeof updateBatch === 'function') updateBatch(cur.id, { stockPending: true });
    });
    if (typeof toast === 'function') toast((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.message.toast.b5158ef5d4", { defaultValue: "Stock not taken. The batch page offers it again (Batches → Filter → Stock)." }) : ('Stock not taken. The batch page offers it again (Batches → Filter → Stock).')));
    done();
  }, opts.okLabel || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.b4abb394b6", { defaultValue: "Take from stock" }) : ('Take from stock')));
  // showModal builds the dialog synchronously, so relabel now: a frame callback never runs
  // in a background tab, which left "Cancel" there (QA sweep, 23q).
  const no = [...document.querySelectorAll('#modal-backdrop .modal-footer .btn')].find(b => b.textContent.trim() === 'Cancel');
  if (no) no.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.f33ab26251", { defaultValue: "Not now" }) : ('Not now'));
  _heldGateMount([].concat(...withRows.map(p => p.okRows)), 'batch', '<strong>Not now</strong> starts without taking stock; the batch page offers it again once the lot is released.');   // HL1
}

// Confirm-then-apply delta consumption. Mirrors confirmBatchConsumption
// but the modal title + copy say "adjustment" and rows show net change.
// onProceed(okRows) lets the caller record movements with reason
// 'batch-adjust' and the real batch.id (passed in batch param). The
// batch has already been updateBatch'd by the time this fires —
// onCancel signals "user declined the stock adjustment," NOT "discard
// the edit"; the caller toasts a hint so the user knows inventory may
// drift if they meant the material reality to change.
function confirmBatchAdjustment(batch, onProceed, onCancel) {
  const rows = computeBatchAdjustment(batch);
  const trackedRows = rows.filter(r => _isInventoryTracked(r.ing));
  if (!trackedRows.length) { if (onProceed) onProceed([]); return; }
  const okRows  = trackedRows.filter(r => r.ok && Math.abs(r.delta) > 1e-9);
  const errRows = trackedRows.filter(r => !r.ok);
  if (!okRows.length && !errRows.length) { if (onProceed) onProceed([]); return; }
  const negStock = okRows.filter(r => {
    const cur = parseFloat(r.ing.stockOnHand);
    return isFinite(cur) && (cur + r.delta) < 0;
  });
  const fmt = (n) => Number.isFinite(n) ? (+n.toFixed(3)).toString() : '—';
  const rowHtml = okRows.map(r => {
    const cur = parseFloat(r.ing.stockOnHand);
    const remaining = isFinite(cur) ? (cur + r.delta) : null;
    const overshoot = remaining != null && remaining < 0;
    const sign = r.delta > 0 ? '+' : '';
    return `<tr style="border-bottom:1px solid var(--dk-line-soft, #f1f5f9)">
      <td style="padding:6px 10px;font-size:12.5px;color:var(--text)">${esc(r.ing.name || r.ing.uid)}${_lotDrawSubline(r)}</td>
      <td style="padding:6px 10px;font-size:12.5px;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;color:${r.delta > 0 ? 'var(--dk-green-fg, #15803d)' : 'var(--dk-red-fg, #991b1b)'};font-weight:600">${sign}${fmt(r.delta)} ${esc(r.unit)}</td>
      <td style="padding:6px 10px;font-size:12px;color:var(--text-muted);font-variant-numeric:tabular-nums;white-space:nowrap">${isFinite(cur) ? fmt(cur) + ' ' + esc(r.unit) : '—'}</td>
      <td style="padding:6px 10px;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap;${overshoot ? 'color:var(--dk-red-fg, #dc2626);font-weight:600' : 'color:var(--text-muted)'}">${remaining != null ? fmt(remaining) + ' ' + esc(r.unit) + (overshoot ? ' ⚠' : '') : '—'}</td>
    </tr>`;
  }).join('');
  const errHtml = errRows.length
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.0b216a8e73", { defaultValue: "<div style=\"margin-top:10px;padding:8px 12px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #78350f)\"> <strong>{{p0}}</strong> row{{p1}} couldn't be auto-deducted (no density or non-convertible unit). Adjust manually after save if needed. </div>", p0: errRows.length, p1: errRows.length === 1 ? '' : 's' }) : (`<div style="margin-top:10px;padding:8px 12px;background:var(--dk-yellow-bg2, #fef9c3);border:1px solid var(--dk-amber-line, #fde68a);border-radius:6px;font-size:12px;color:var(--dk-amber-fg, #78350f)">
        <strong>${errRows.length}</strong> row${errRows.length === 1 ? '' : 's'} couldn't be auto-deducted (no density or non-convertible unit). Adjust manually after save if needed.
      </div>`)) : '';
  const negHtml = negStock.length
    ? (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.ui.var.f55afb3c5d", { defaultValue: "<div style=\"margin-top:10px;padding:8px 12px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);border-radius:6px;font-size:12px;color:var(--dk-red-fg, #991b1b)\"> <strong>{{p0}}</strong> ingredient{{p1}} will go negative.{{p2}} </div>", p0: negStock.length, p1: negStock.length === 1 ? '' : 's', p2: _negWhyHtml(negStock) }) : (`<div style="margin-top:10px;padding:8px 12px;background:var(--dk-red-bg2, #fee2e2);border:1px solid var(--dk-red-line, #fecaca);border-radius:6px;font-size:12px;color:var(--dk-red-fg, #991b1b)">
        <strong>${negStock.length}</strong> ingredient${negStock.length === 1 ? '' : 's'} will go negative.${_negWhyHtml(negStock)}
      </div>`)) : '';
  showModal((globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.a08d2f3eda", { defaultValue: "Adjust stock for batch edit" }) : ('Adjust stock for batch edit')), (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.ca4569d232", { defaultValue: "<div style=\"font-size:13px;color:var(--text);margin-bottom:10px;line-height:1.5\"> You changed this batch's quantity, unit, or formula. The deltas below bring inventory in line with the new target. <strong>Cancel here keeps your edits but doesn't change stock</strong> — useful if you'd already accounted for the material elsewhere. </div> <table style=\"width:100%;border-collapse:collapse\"> <thead><tr style=\"background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)\"> <th style=\"text-align:left;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em\">Ingredient</th> <th style=\"text-align:right;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em\">Delta</th> <th style=\"text-align:left;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em\">Now</th> <th style=\"text-align:left;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em\">After</th> </tr></thead> <tbody>{{p0}}</tbody> </table> {{p1}}{{p2}}", p0: rowHtml || (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.dialog.modal.9a097e66e5", { defaultValue: "<tr><td colspan=\"4\" style=\"padding:14px;text-align:center;color:var(--text-muted)\">No actionable change.</td></tr>" }) : (`<tr><td colspan="4" style="padding:14px;text-align:center;color:var(--text-muted)">No actionable change.</td></tr>`)), p1: negHtml, p2: errHtml }) : (`
    <div style="font-size:13px;color:var(--text);margin-bottom:10px;line-height:1.5">
      You changed this batch's quantity, unit, or formula. The deltas below bring inventory in line with the new target. <strong>Cancel here keeps your edits but doesn't change stock</strong> — useful if you'd already accounted for the material elsewhere.
    </div>
    <table style="width:100%;border-collapse:collapse">
      <thead><tr style="background:var(--dk-subtle, #f8fafc);border-bottom:2px solid var(--border)">
        <th style="text-align:left;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">Ingredient</th>
        <th style="text-align:right;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">Delta</th>
        <th style="text-align:left;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">Now</th>
        <th style="text-align:left;padding:6px 10px;font-size:11px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em">After</th>
      </tr></thead>
      <tbody>${rowHtml || `<tr><td colspan="4" style="padding:14px;text-align:center;color:var(--text-muted)">No actionable change.</td></tr>`}</tbody>
    </table>
    ${negHtml}${errHtml}
  `)), () => {
    (okRows || []).forEach(r => { if (r) r.confirmedNeg = true; });   // L1: as confirmBatchConsumption
    if (onProceed) onProceed(okRows);
  }, /*wide*/ true, /*onCancel*/ onCancel);
  requestAnimationFrame(() => {
    const saveBtn = document.querySelector('#modal-backdrop .modal-footer .btn-primary');
    if (saveBtn && saveBtn.textContent.trim() === 'Save') saveBtn.textContent = (globalThis.FL_I18N && globalThis.FL_I18N.t ? globalThis.FL_I18N.t("js.inventory.text.assigned.a78156f0bf", { defaultValue: "↓ Apply adjustment" }) : ('↓ Apply adjustment'));
  });
  _heldGateMount(okRows, 'batch', '<strong>Cancel</strong> keeps the edit without adjusting stock.');   // HL1
}
