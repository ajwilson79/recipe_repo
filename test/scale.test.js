const test = require('node:test');
const assert = require('node:assert/strict');
const { scaleQuantity, scaleIngredient, scaleIngredients, label } = require('../public/scale');
const { parseIngredient } = require('../scraper');

const half = q => scaleQuantity(q, 0.5);
const double = q => scaleQuantity(q, 2);
const shown = i => [i.quantity, i.unit, i.name].filter(Boolean).join(' ');

test('whole numbers, decimals and fractions', () => {
  assert.deepEqual(['2', '1', '32', '14.5', '.5'].map(half), ['1', '½', '16', '7 ¼', '¼']);
  assert.deepEqual(['1/4', '3/4', '1/3', '⅓', '½', '¾'].map(double), ['½', '1 ½', '⅔', '⅔', '1', '1 ½']);
  assert.deepEqual(['1/4', '¾', '1/3', '1/8'].map(half), ['⅛', '⅜', '⅙', '1/16']);
});

test('mixed numbers, however they are written', () => {
  for (const q of ['1 1/2', '1-1/2', '1½', '1 ½', '1 1⁄2']) {
    assert.deepEqual([half(q), double(q)], ['¾', '3'], q);
  }
  assert.equal(half('4 1/2'), '2 ¼');
});

test('both ends of a range', () => {
  assert.deepEqual(['8-10', '2-3', '12-16', '6 to 8', '1/4 – 1/2'].map(double), ['16-20', '4-6', '24-32', '12 to 16', '½ – 1']);
  assert.equal(half('8 - 10'), '4 - 5');
});

test('brackets and words are left alone', () => {
  assert.equal(double('1 (14 ounce)'), '2 (14 ounce)');
  assert.equal(double('a pinch'), 'a pinch');
});

test('only the amount of a line changes', () => {
  const line = { quantity: '2', unit: 'teaspoons', name: 'fresh thyme (from 1/4 bunch)' };
  assert.equal(shown(scaleIngredient(line, 2)), '4 teaspoons fresh thyme (from 1/4 bunch)');
  assert.equal(shown(scaleIngredient({ quantity: '1', unit: null, name: '(3 to 4 pound) chicken' }, 2)), '2 (3 to 4 pound) chicken');
});

test('a range split by the line reader is scaled whole', () => {
  const cases = {
    '6 to 8 slices prosciutto': '12 to 16 slices prosciutto',
    '1/4 – 1/2 teaspoon pepper flakes': '½ – 1 teaspoon pepper flakes',
    '8 - 10 red potatoes': '16 - 20 red potatoes',
    '1 ½ pounds tomatoes': '3 pounds tomatoes',
  };
  for (const [from, to] of Object.entries(cases)) assert.equal(shown(scaleIngredient(parseIngredient(from), 2)), to, from);
});

test('a size of 1, or no amount, changes nothing', () => {
  const list = [{ quantity: '1 ½', unit: 'cups', name: 'milk' }, { quantity: null, unit: null, name: 'salt, to taste' }];
  assert.deepEqual(scaleIngredients(list, 1), list);
  assert.deepEqual(scaleIngredients(list, 2)[1], list[1]);
  assert.equal(list[0].quantity, '1 ½'); // the saved recipe is untouched
});

test('labels', () => {
  assert.deepEqual([0.5, 1, 2].map(label), ['½×', '1×', '2×']);
});
