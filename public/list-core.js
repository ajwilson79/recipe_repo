// The grocery list's rules, shared by the server and the browser so both apply
// changes the same way.
//
// An item: { id, section, text, checked, from, staple }
//   from   - the recipes that need it
//   staple - something most kitchens already have
(function () {
  const MAX_TEXT = 200;
  const ADDED_BY_YOU = 'Added by you';
  const validId = id => typeof id === 'string' && /^[\w-]{1,40}$/.test(id);
  const unique = values => [...new Set(values)];

  // Items still to buy; staples don't count, you may well have them
  const needed = items => items.filter(item => !item.checked && !item.staple);

  // A "source line" is one thing the list is built from:
  //   { text, from: [recipe names], itemId? }   itemId: it is already on the list

  // Leftover items as source lines, so they can be merged into a new list
  const asSource = item => ({
    text: item.text,
    from: item.from?.length ? item.from : (item.id.startsWith('a') ? [ADDED_BY_YOU] : []),
  });
  const leftoverSources = items => needed(items).map(asSource);
  const existingSources = items => items.filter(item => !item.checked).map(item => ({ ...asSource(item), itemId: item.id }));

  // Turns the AI's reply into items. Each reply item names the source lines it
  // covers (numbered from 1). A line the reply leaves out becomes its own item,
  // so nothing silently disappears. Items keep `lines` (indexes into sources).
  function readReply(categories, sources) {
    const covered = new Set();
    const items = [];
    const add = (section, text, indexes, staple) => {
      indexes.forEach(i => covered.add(i));
      items.push({
        section,
        text: text.slice(0, MAX_TEXT),
        from: unique(indexes.flatMap(i => sources[i].from)),
        staple,
        lines: indexes,
      });
    };

    for (const category of categories || []) {
      for (const item of category.items || []) {
        const text = String(item.text || '').trim();
        const indexes = unique((item.lines || [])
          .filter(n => Number.isInteger(n) && n >= 1 && n <= sources.length)
          .map(n => n - 1));
        if (text) add(category.name, text, indexes, Boolean(item.staple));
      }
    }
    sources.forEach((source, i) => {
      if (!covered.has(i)) add('Other', source.text, [i], false);
    });
    return items;
  }

  const finish = (item, id) => ({
    id, section: item.section, text: item.text, checked: false, from: item.from, staple: item.staple,
  });

  // A new list's items. `makeId` must return a fresh id each time.
  function buildItems(categories, sources, makeId) {
    return readReply(categories, sources).map(item => finish(item, makeId()));
  }

  // Adds to a list that is being used. `current` is the list as it is now;
  // `sources` is what was sent to the AI: existing unchecked items (with itemId)
  // followed by the new recipes' lines.
  // - An item whose amount is unchanged keeps its id.
  // - A combined item gets a new id, so an earlier check mark can't count a
  //   larger amount as bought.
  // - If an item was checked, edited or removed meanwhile, it is left alone and
  //   the new amounts are listed separately.
  function mergeAddition(current, sources, categories, makeId) {
    const reply = readReply(categories, sources);
    const byId = new Map(current.map(item => [item.id, item]));
    const sentAs = new Map(sources.filter(s => s.itemId).map(s => [s.itemId, s.text]));
    const stillAsSent = id => {
      const item = byId.get(id);
      return Boolean(item) && !item.checked && item.text === sentAs.get(id);
    };
    const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

    // How many reply items draw on each existing item
    const uses = new Map();
    for (const item of reply) {
      for (const i of item.lines) {
        const { itemId } = sources[i];
        if (itemId) uses.set(itemId, (uses.get(itemId) || 0) + 1);
      }
    }

    const replaced = new Set();
    const updated = new Map(); // id -> item kept under the same id
    const added = [];
    const listSeparately = indexes => {
      for (const i of indexes) {
        const source = sources[i];
        added.push({ section: 'Other', text: source.text.slice(0, MAX_TEXT), from: source.from, staple: false });
      }
    };
    const placed = new Set(); // new lines already listed separately

    for (const item of reply) {
      const old = unique(item.lines.map(i => sources[i].itemId).filter(Boolean));
      const fresh = item.lines.filter(i => !sources[i].itemId);

      if (old.length === 0) {
        added.push(item);
      } else if (!old.every(stillAsSent)) {
        const rest = fresh.filter(i => !placed.has(i));
        rest.forEach(i => placed.add(i));
        listSeparately(rest);
      } else if (old.length === 1 && uses.get(old[0]) === 1 && (fresh.length === 0 || same(item.text, byId.get(old[0]).text))) {
        const kept = byId.get(old[0]);
        if (fresh.length) updated.set(kept.id, { ...kept, from: unique([...(kept.from || []), ...item.from]) });
      } else {
        old.forEach(id => replaced.add(id));
        added.push(item);
      }
    }

    return [
      ...current.filter(item => !replaced.has(item.id)).map(item => updated.get(item.id) || item),
      ...added.map(item => finish(item, makeId())),
    ];
  }

  // Applies changes in order and returns the new items. Each change states the
  // result wanted, so applying one twice does no harm. Unknown or malformed
  // changes are ignored.
  //   { type: 'check', id, checked }
  //   { type: 'add', id, text }
  //   { type: 'remove', id }
  function applyChanges(items, changes) {
    let result = items.slice();
    for (const change of changes || []) {
      if (!change || !validId(change.id)) continue;
      if (change.type === 'check') {
        result = result.map(item => (item.id === change.id ? { ...item, checked: Boolean(change.checked) } : item));
      } else if (change.type === 'add') {
        const text = typeof change.text === 'string' ? change.text.trim().slice(0, MAX_TEXT) : '';
        if (text && !result.some(item => item.id === change.id)) {
          result.push({ id: change.id, section: 'Added', text, checked: false });
        }
      } else if (change.type === 'remove') {
        result = result.filter(item => item.id !== change.id);
      }
    }
    return result;
  }

  const api = {
    buildItems, mergeAddition, applyChanges, needed, leftoverSources, existingSources, MAX_TEXT, ADDED_BY_YOU,
  };
  if (typeof module !== 'undefined') module.exports = api;
  else window.ListCore = api;
})();
