// Keeps the grocery list on this device and talks to the server about it.
// Plain http pages only: avoid browser features that need https.
(function () {
  const KEY = 'grocery';

  // list: the copy shown on this device. pending: changes the server hasn't
  // confirmed. offered: a newer list from elsewhere awaiting a decision.
  // keptOver: the id of a newer list the shopper chose not to switch to.
  const empty = () => ({ list: null, pending: [], offered: null, keptOver: null });

  function load() {
    try {
      const state = JSON.parse(localStorage.getItem(KEY));
      if (state && Array.isArray(state.pending)) return { ...empty(), ...state };
    } catch { /* nothing usable saved */ }
    return empty();
  }

  // False if this browser won't store anything
  function save(state) {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      return true;
    } catch {
      return false;
    }
  }

  // A request that gives up, so a weak signal can't leave the app waiting
  async function request(method, url, body, timeout = 8000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
        cache: 'no-store',
        signal: controller.signal,
      });
      return { status: res.status, data: await res.json() };
    } catch {
      throw new Error('No connection to your recipe server.');
    } finally {
      clearTimeout(timer);
    }
  }

  const unchecked = list => (list ? list.items.filter(item => !item.checked).length : 0);

  // Makes a new list from recipes and opens it. Resolves false if the shopper
  // decides to keep the current one.
  async function createList(ids) {
    const current = await request('GET', '/api/list');
    const local = load().list;
    // This device's copy is newer than the server's for the same list
    const server = current.data.list;
    const left = server && local && server.id === local.id
      ? unchecked(local)
      : Math.max(unchecked(server), unchecked(local));
    if (left > 0 && !confirm(`Replace your current grocery list? ${left} item${left === 1 ? ' is' : 's are'} still unchecked.`)) {
      return false;
    }

    // Building the list takes the AI a little while
    const { status, data } = await request('POST', '/api/list', { ids }, 120000);
    if (status !== 200) throw new Error(data.error || 'Could not make the list.');
    save({ ...empty(), list: data.list });
    window.location.href = '/list.html';
    return true;
  }

  // Wires a "Grocery List" button: shows progress and reports problems
  async function createFromButton(button, ids) {
    const label = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '<span class="spinner"></span>Building your list…';
    try {
      if (await createList(ids)) return; // leaving the page
    } catch (err) {
      alert(`Could not make the grocery list. ${err.message}`);
    }
    button.disabled = false;
    button.innerHTML = label;
  }

  window.ListStore = { empty, load, save, request, createList, createFromButton };
})();
