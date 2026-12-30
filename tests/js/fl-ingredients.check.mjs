// Run by tests/test_fl_ingredients.py: the formlab Ingredient UI ported into
// modules/fl/frontend. Pure rendering, checked in Node against known answers.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, '../..');
globalThis.BioHtml = require(path.join(root, 'app/static/html.js'));
vm.runInThisContext(
  fs.readFileSync(path.join(root, 'modules/fl/frontend/ingredient-classes.js'), 'utf8')
  + '\nglobalThis._ING_CLASS_THEME = _ING_CLASS_THEME;'
);
const ui = require(path.join(root, 'modules/fl/frontend/ingredients-ui.js'));

const INGREDIENTS = [
  { id: 1, name: 'Glycerin', cas: '56-81-5', ing_class: 'small-molecule',
    grade: 'USP', function: 'Humectant', supplier: 'Acme', pictograms: ['GHS07'],
    allergens: [], extra: { smiles: 'OCC(O)CO' } },
  { id: 2, name: 'Aloe <extract>', cas: '', ing_class: 'extract',
    grade: 'Cosmetic', function: 'Soothing', supplier: 'Botanica', pictograms: [],
    allergens: ['fragrance'], extra: { source_type: 'leaf', botanical_name: 'Aloe barbadensis' } },
  { id: 3, name: 'Iron oxide red', cas: '1309-37-1', ing_class: 'pigment',
    grade: 'CI 77491', function: 'Colorant', supplier: 'Pigment Co', pictograms: [],
    allergens: [], extra: { hex: '#b91c1c', ci: '77491' } },
];

// Nine canonical classes from formlab/js/views/ingredients.js:7.
assert.deepEqual(ui.ING_CLASS_VALUES, [
  'small-molecule', 'surfactant', 'polymer', 'extract',
  'fragrance', 'pigment', 'sequence', 'mixture', 'packaging',
]);

// The verbatim theme map has eight panels, with the pigment accent unchanged.
assert.equal(Object.keys(globalThis._ING_CLASS_THEME).length, 8);
assert.equal(globalThis._ING_CLASS_THEME.pigment.accent, 'var(--dk-pink-fg, #be185d)');

// Cards escape names, carry the class theme and show the CAS number.
const cards = ui.renderIngredients(INGREDIENTS, { view: 'cards' });
assert.ok(cards.includes('Aloe &lt;extract&gt;'), 'ingredient names are escaped');
assert.ok(!cards.includes('Aloe <extract>'), 'raw markup must not reach the page');
assert.ok(cards.includes('var(--dk-pink-fg, #be185d)'), 'the pigment panel uses its class accent');
assert.ok(cards.includes('56-81-5'), 'the CAS number is shown');

// Group view groups by class and reports the group count.
const grouped = ui.renderIngredients(INGREDIENTS, { view: 'group', groupField: 'ing_class' });
assert.ok(grouped.includes('pigment'), 'pigment is a group heading');
assert.ok(grouped.includes('small-molecule'), 'small-molecule is a group heading');
assert.ok(grouped.includes('3'), 'the group count is shown');

// Table view has a header plus one row per ingredient.
const table = ui.renderIngredients(INGREDIENTS, { view: 'table' });
assert.equal((table.match(/<tr/g) || []).length, 4);

// The two pilot class panels, and nothing for an unimplemented class.
assert.ok(ui.classPanelHtml('extract', INGREDIENTS[1]).includes('Aloe barbadensis'));
assert.ok(ui.classPanelHtml('small-molecule', INGREDIENTS[0]).includes('OCC(O)CO'));
assert.equal(ui.classPanelHtml('polymer', INGREDIENTS[0]), '');
