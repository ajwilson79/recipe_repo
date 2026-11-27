const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  buildItems, mergeAddition, applyChanges, needed, leftoverSources, existingSources, MAX_TEXT,
} = require('../public/list-core');

// Use a throwaway database
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'list-test-'));
const db = require('../db');

const counter = prefix => { let n = 0; return () => `${prefix}${++n}`; };
const line = (text, ...from) => ({ text, from });
const reply = (...items) => [{ name: 'Produce', items: items.map(([text, lines, staple = false]) => ({ text, lines, staple })) }];
const texts = items => items.map(i => i.text);
const checked = items => items.filter(i => i.checked).map(i => i.id);
const check = (items, id) => applyChanges(items, [{ type: 'check', id, checked: true }]);

const sources = [line('1 onion', 'Stew'), line('2 onions', 'Soup'), line('1 tsp salt', 'Soup'), line('1 egg', 'Stew')];
const items = buildItems(reply(['3 onions', [1, 2]], ['salt', [3], true], ['1 egg', [4]]), sources, counter('i'));

test('buildItems records the recipes behind each item, and staples', () => {
  assert.deepEqual(items[0], {
    id: 'i1', section: 'Produce', text: '3 onions', checked: false, from: ['Stew', 'Soup'], staple: false,
  });
  assert.deepEqual(items.map(i => i.staple), [false, true, false]);
  assert.deepEqual(texts(needed(items)), ['3 onions', '1 egg']);
});

test('a line the AI leaves out is listed on its own; bad numbers are ignored', () => {
  const built = buildItems(reply(['3 onions', [1, 2, 99, 0, -1]], ['  ', [4]]), sources, counter('i'));
  assert.deepEqual(built.map(i => [i.text, i.section, i.from]), [
    ['3 onions', 'Produce', ['Stew', 'Soup']],
    ['1 tsp salt', 'Other', ['Soup']],
    ['1 egg', 'Other', ['Stew']],
  ]);
  assert.deepEqual(texts(buildItems(undefined, sources, counter('i'))), texts(sources));
});

test('leftovers are what is still needed, including your own additions', () => {
  let list = check(items, 'i1');
  list = applyChanges(list, [{ type: 'add', id: 'a9', text: 'foil' }]);
  assert.deepEqual(leftoverSources(list), [line('1 egg', 'Stew'), line('foil', 'Added by you')]);
  // everything unchecked, staples too, takes part when adding to the list
  assert.deepEqual(existingSources(list).map(s => s.itemId), ['i2', 'i3', 'a9']);
});

// Adding "new" lines to a list: the existing unchecked items are sent first
const addTo = (current, newLines, build, snapshot = current) => {
  const all = [...existingSources(snapshot), ...newLines];
  return mergeAddition(current, all, build(all), counter('n'));
};
const base = [
  { id: 'i1', section: 'Produce', text: '2 onions', checked: false, from: ['Stew'], staple: false },
  { id: 'i2', section: 'Dairy', text: '1 egg', checked: false, from: ['Stew'], staple: false },
  { id: 'i3', section: 'Pantry', text: 'foil', checked: true, from: [], staple: false },
];

test('adding keeps unchanged and checked items, and renumbers combined ones', () => {
  const result = addTo(base, [line('1 onion', 'Soup'), line('2 limes', 'Soup')],
    () => reply(['3 onions', [1, 3]], ['1 large egg', [2]], ['2 limes', [4]]));
  assert.deepEqual(result.map(i => [i.id, i.text, i.checked]), [
    ['i2', '1 egg', false],      // unchanged: same item, same words
    ['i3', 'foil', true],        // already bought
    ['n1', '3 onions', false],   // combined: a new id, so old checks don't apply
    ['n2', '2 limes', false],
  ]);
  assert.deepEqual(result[2].from, ['Stew', 'Soup']);
});

test('an item whose amount stays the same keeps its id and gains the recipe', () => {
  const result = addTo(base, [line('eggs', 'Soup')], () => reply(['2 onions', [1]], ['1 egg', [2, 3]]));
  const egg = result.find(i => i.id === 'i2');
  assert.deepEqual([egg.text, egg.from], ['1 egg', ['Stew', 'Soup']]);
  assert.equal(result.length, 3);
});

test('an item checked or removed while the AI worked is left alone', () => {
  const build = () => reply(['3 onions', [1, 3]], ['4 eggs', [2, 4]]);
  const during = check(applyChanges(base, [{ type: 'remove', id: 'i2' }]), 'i1');
  const result = addTo(during, [line('1 onion', 'Soup'), line('3 eggs', 'Soup')], build, base);
  assert.deepEqual(result.map(i => [i.id, i.text, i.checked]), [
    ['i1', '2 onions', true],
    ['i3', 'foil', true],
    ['n1', '1 onion', false],  // only the new amounts
    ['n2', '3 eggs', false],
  ]);
});

test('adding never loses a line, and keeps items added meanwhile', () => {
  const during = applyChanges(base, [{ type: 'add', id: 'a1', text: 'milk' }]);
  const result = addTo(during, [line('2 limes', 'Soup')], () => [], base);
  assert.deepEqual(texts(result), ['2 onions', '1 egg', 'foil', 'milk', '2 limes']);
});

test('an existing item the AI splits in two is replaced by both parts', () => {
  const current = [{ id: 'i1', section: 'Pantry', text: 'salt and pepper', checked: false, from: ['Stew'], staple: true }];
  const result = addTo(current, [], () => reply(['salt', [1], true], ['pepper', [1], true]));
  assert.deepEqual(texts(result), ['salt', 'pepper']);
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

test('clearing is remembered by id and can safely be repeated', () => {
  db.replaceList({ id: 'third', titles: ['Stew'], items });
  assert.equal(db.clearList('older'), false);
  assert.equal(db.clearedListId(), null);

  assert.equal(db.clearList('third'), true);
  assert.equal(db.clearList('third'), true);
  assert.equal(db.getList(), null);
  assert.equal(db.clearedListId(), 'third');
  assert.equal(db.changeList('third', [{ type: 'check', id: 'i1', checked: true }]), null);
  assert.equal(db.updateList('third', list => list), null);

  db.replaceList({ id: 'fourth', titles: [], items });
  assert.equal(db.clearedListId(), null);
  assert.equal(db.clearList('third'), false);
  assert.equal(db.getList().id, 'fourth');
});
