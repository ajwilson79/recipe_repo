// Keeps the grocery list on this device and talks to the server about it.
// Plain http pages only: avoid browser features that need https.
(function () {
  const KEY = 'grocery';

  // list: the copy shown on this device. pending: changes the server hasn't
  // confirmed. offered: news from another device awaiting a decision - a newer
  // list, or { cleared: id }. keptOver: the id of the news the shopper turned
  // down. pendingClear: a list cleared here that the server doesn't know about.
  // dismissed: the finished list the shopper chose not to clear yet.
  const empty = () => ({ list: null, pending: [], offered: null, keptOver: null, pendingClear: null, dismissed: null });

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

  // Sends anything this device hasn't passed on, so a new list starts from the truth
  async function sendUnsent() {
    const state = load();
    if (state.pendingClear) {
      const { status } = await request('POST', '/api/list/clear', { listId: state.pendingClear });
      // 409: a newer list has been made, so there is nothing left to clear
      if (status !== 200 && status !== 409) throw new Error('Could not save your latest changes.');
      state.pendingClear = null;
      save(state);
    }
    while (state.list && state.pending.length) {
      const changes = state.pending.slice(0, 500);
      const { status } = await request('POST', '/api/list/changes', { listId: state.list.id, changes });
      if (status === 409) return; // that list has been replaced or cleared
      if (status !== 200) throw new Error('Could not save your latest changes.');
      state.pending = state.pending.slice(changes.length);
      save(state);
    }
  }

  // Asks what to do with a list that still has things to buy.
  // Resolves 'add', 'keep', 'new' or null (cancelled).
  function askAboutCurrent(count) {
    return new Promise(resolve => {
      let choice = null;
      const dialog = document.createElement('div');
      dialog.className = 'modal list-choice';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.innerHTML = `
        <div class="modal-backdrop"></div>
        <div class="modal-content">
          <button class="modal-close" aria-label="Close">&times;</button>
          <h3>You have a grocery list</h3>
          <p>${count} item${count === 1 ? ' is' : 's are'} still to buy.</p>
          <button type="button" class="btn btn-primary" data-choice="add">Add to this list</button>
          <button type="button" class="btn btn-ghost" data-choice="keep">New list, keep ${count} leftover${count === 1 ? '' : 's'}</button>
          <button type="button" class="btn btn-ghost" data-choice="new">New list, start fresh</button>
          <button type="button" class="btn btn-ghost" data-choice="">Cancel</button>
        </div>`;
      dialog.addEventListener('click', (e) => {
        const button = e.target.closest('[data-choice]');
        if (!button) return;
        choice = button.dataset.choice || null;
        window.Overlay.back();
      });
      document.body.append(dialog);
      // Resolving once the window has closed lets the page move on safely
      window.Overlay.open({ close: () => { dialog.remove(); resolve(choice); } });
    });
  }

  // Makes a list from recipes and opens it. Resolves false if cancelled.
  async function createList(ids) {
    await sendUnsent();
    const latest = await request('GET', '/api/list');
    // Without knowing what is on the list, making another could throw it away
    if (latest.status !== 200) throw new Error('Could not check your current list.');
    const current = latest.data.list;
    const left = current ? window.ListCore.needed(current.items).length : 0;
    const mode = left ? await askAboutCurrent(left) : 'new';
    if (!mode) return false;

    // Building the list takes the AI a little while
    const { status, data } = await request('POST', '/api/list', { ids, mode, listId: current?.id }, 120000);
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
