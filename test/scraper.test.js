const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePage, pageText, parseIngredient, decodeHtmlEntities } = require('../scraper');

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

const textOf = body => pageText(parsePage(`<html><body>${body}</body></html>`, 'https://example.com/').$);
const recipe = 'Ingredients 6 tablespoons mayonnaise 2 tablespoons cider vinegar Directions Mix everything.';

test('a small "content" box does not hide the recipe', () => {
  const text = textOf(`<div class="nav-content">Recipes Shop</div><div class="blank">${recipe}</div>`);
  assert.match(text, /6 tablespoons mayonnaise/);
});

test('a long page is narrowed to the first part with real text, and cut to length', () => {
  const filler = 'Elsewhere on the site. '.repeat(500);
  const text = textOf(`<div class="menu-content">Menu</div><article>${recipe.repeat(10)}</article><div>${filler}</div>`);
  assert.match(text, /^Ingredients/);
  assert.doesNotMatch(text, /Elsewhere/);

  const long = textOf(`<div>${filler}</div>`);
  assert.equal(long.length, 8003);
});

test('menus, scripts and footers are left out', () => {
  assert.equal(textOf('<nav>Home</nav><script>var a;</script><p>Toast</p><footer>Legal</footer>'), 'Toast');
});
