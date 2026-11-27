const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildItems, applyChanges, MAX_TEXT } = require('../public/list-core');

// Use a throwaway database
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'list-test-'));
const db = require('../db');

const items = buildItems([
  { name: 'Produce', items: ['2 onions', '1 lemon'] },
  { name: 'Dairy', items: ['1 egg'] },
]);
const checked = list => list.filter(i => i.checked).map(i => i.id);

test('buildItems numbers every item and keeps its section', () => {
  assert.deepEqual(items.map(i => [i.id, i.section, i.text, i.checked]), [
    ['i1', 'Produce', '2 onions', false], ['i2', 'Produce', '1 lemon', false], ['i3', 'Dairy', '1 egg', false],
  ]);
  assert.deepEqual(buildItems(undefined), []);
});

test('changes check, add and remove items without touching the original', () => {
  const result = applyChanges(items, [
    { type: 'check', id: 'i2', checked: true },
    { type: 'add', id: 'a1', text: '  paper towels  ' },
    { type: 'remove', id: 'i3' },
  ]);
  assert.deepEqual(result.map(i => i.id), ['i1', 'i2', 'a1']);
  assert.deepEqual(checked(result), ['i2']);
  assert.equal(result[2].text, 'paper towels');
  assert.deepEqual(checked(items), []);
  assert.equal(items.length, 3);
});

test('sending the same changes again gives the same list', () => {
  const changes = [
    { type: 'add', id: 'a1', text: 'milk' },
    { type: 'check', id: 'a1', checked: true },
    { type: 'check', id: 'i1', checked: true },
    { type: 'check', id: 'i1', checked: false },
    { type: 'add', id: 'a2', text: 'foil' },
    { type: 'remove', id: 'a2' },
  ];
  const once = applyChanges(items, changes);
  assert.deepEqual(applyChanges(once, changes), once);
});

test('bad changes are ignored and long text is cut', () => {
  const result = applyChanges(items, [
    null, {}, { type: 'explode', id: 'i1' }, { type: 'add', id: 'bad id!', text: 'x' },
    { type: 'add', id: 'a1', text: '   ' }, { type: 'add', id: 'a2', text: 42 },
    { type: 'check', id: 'missing', checked: true },
    { type: 'add', id: 'a3', text: 'y'.repeat(500) },
  ]);
  assert.equal(result.length, 4);
  assert.equal(result[3].text.length, MAX_TEXT);
});

test('the database keeps one list and rejects changes to a replaced one', () => {
  assert.equal(db.getList(), null);
  db.replaceList({ id: 'first', titles: ['Stew'], items });
  const changed = db.changeList('first', [{ type: 'check', id: 'i1', checked: true }]);
  assert.deepEqual(checked(changed.items), ['i1']);
  assert.deepEqual(db.getList(), changed);

  db.replaceList({ id: 'second', titles: ['Soup'], items });
  assert.equal(db.changeList('first', [{ type: 'check', id: 'i2', checked: true }]), null);
  assert.equal(db.getList().id, 'second');
  assert.deepEqual(checked(db.getList().items), []);
});
