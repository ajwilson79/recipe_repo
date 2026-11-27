// The grocery list's rules, shared by the server and the browser so both apply
// changes the same way.
(function () {
  const MAX_TEXT = 200;
  const validId = id => typeof id === 'string' && /^[\w-]{1,40}$/.test(id);

  // Turns the generated categories into a flat list of items
  function buildItems(categories) {
    return (categories || [])
      .flatMap(category => (category.items || []).map(text => ({ section: category.name, text })))
      .map((item, index) => ({ id: `i${index + 1}`, ...item, checked: false }));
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

  const api = { buildItems, applyChanges, MAX_TEXT };
  if (typeof module !== 'undefined') module.exports = api;
  else window.ListCore = api;
})();
