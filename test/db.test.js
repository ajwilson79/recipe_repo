const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Use a throwaway database
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'recipes-test-'));
const db = require('../db');

test('the recipe list includes ingredients for ingredient matching', () => {
  db.insertRecipe({ title: 'Toast', summary: '', ingredients: [{ name: 'bread' }], instructions: ['Toast it.'] });
  const [listed] = db.getAllRecipes();
  assert.deepEqual(JSON.parse(listed.ingredients), [{ name: 'bread' }]);
});
