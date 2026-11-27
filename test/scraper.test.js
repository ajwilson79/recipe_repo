const test = require('node:test');
const assert = require('node:assert/strict');
const { parseIngredient, decodeHtmlEntities } = require('../scraper');

test('parseIngredient splits quantity, unit and name', () => {
  assert.deepEqual(parseIngredient('2 cups flour'), { quantity: '2', unit: 'cups', name: 'flour' });
  assert.deepEqual(parseIngredient('1 1/2 tsp. salt'), { quantity: '1 1/2', unit: 'tsp.', name: 'salt' });
  assert.deepEqual(parseIngredient('½ cup sugar'), { quantity: '½', unit: 'cup', name: 'sugar' });
});

test('parseIngredient leaves missing parts null', () => {
  assert.deepEqual(parseIngredient('3 eggs'), { quantity: '3', unit: null, name: 'eggs' });
  assert.deepEqual(parseIngredient('  salt to taste '), { quantity: null, unit: null, name: 'salt to taste' });
});

test('decodeHtmlEntities decodes named and numeric entities', () => {
  assert.equal(decodeHtmlEntities('Mac &amp; cheese&#39;s &#x2014; 350&deg;'), 'Mac & cheese\'s — 350°');
});

test('decodeHtmlEntities passes empty values through', () => {
  assert.equal(decodeHtmlEntities(null), null);
  assert.equal(decodeHtmlEntities(''), '');
});
