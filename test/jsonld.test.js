const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePage, decodeHtmlEntities } = require('../scraper');

const recipeFrom = data =>
  parsePage(`<script type="application/ld+json">${JSON.stringify(data)}</script>`).structuredRecipe;

const recipe = extra => ({ '@type': 'Recipe', name: 'Stew', recipeIngredient: ['2 cups stock'], ...extra });
const step = text => ({ '@type': 'HowToStep', text });

test('reads the steps inside instruction sections', () => {
  const result = recipeFrom(recipe({
    recipeInstructions: [
      { '@type': 'HowToSection', name: 'Prep', itemListElement: [step('Chop.'), step('Brown.')] },
      { '@type': 'HowToSection', name: 'Cook', itemListElement: [step('Simmer.')] },
    ],
  }));
  assert.deepEqual(result.instructions, ['Chop.', 'Brown.', 'Simmer.']);
});

test('accepts instructions as a single string', () => {
  const result = recipeFrom(recipe({ recipeInstructions: 'Chop.\nSimmer.\n' }));
  assert.deepEqual(result.instructions, ['Chop.', 'Simmer.']);
});

test('finds a recipe in a top-level list or an @graph', () => {
  assert.equal(recipeFrom([{ '@type': 'WebPage' }, recipe()]).title, 'Stew');
  assert.equal(recipeFrom({ '@graph': [{ '@type': 'WebPage' }, recipe()] }).title, 'Stew');
});

test('decodes characters outside the basic plane and keeps invalid numbers', () => {
  assert.equal(decodeHtmlEntities('&#127859; &#x1F35C;'), '🍳 🍜');
  assert.equal(decodeHtmlEntities('&#99999999;'), '&#99999999;');
});
