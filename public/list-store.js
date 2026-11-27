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

  // Asks how big to make each recipe and, when the current list still has things
  // to buy, what to do with it. Resolves { mode, scales }, or null if cancelled.
  // `chosen` is [{ id, title, meals }]; `leftovers` is the number still to buy.
  function askForList(chosen, leftovers) {
    return new Promise(resolve => {
      let answer = null;
      const scales = Object.fromEntries(chosen.map(recipe => [recipe.id, window.Batch.get(recipe.id)]));
      const choices = leftovers
        ? [['add', 'Add to this list'],
          ['keep', `New list, keep ${leftovers} leftover${leftovers === 1 ? '' : 's'}`],
          ['new', 'New list, start fresh']]
        : [['new', 'Make list']];

      const dialog = document.createElement('div');
      dialog.className = 'modal list-choice';
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.innerHTML = `
        <div class="modal-backdrop"></div>
        <div class="modal-content">
          <button class="modal-close" aria-label="Close">&times;</button>
          <h3>Make grocery list</h3>
          <ul class="list-sizes"></ul>
          ${leftovers ? `<p class="list-leftover">Your current list has ${leftovers} item${leftovers === 1 ? '' : 's'} still to buy.</p>` : ''}
          ${choices.map(([value, text], i) => `<button type="button" class="btn ${i ? 'btn-ghost' : 'btn-primary'}" data-choice="${value}">${text}</button>`).join('')}
          <button type="button" class="btn btn-ghost" data-choice="">Cancel</button>
        </div>`;

      for (const recipe of chosen) {
        const row = document.createElement('li');
        const name = document.createElement('span');
        name.className = 'list-size-name';
        name.textContent = recipe.meals > 1 ? `${recipe.title} (${recipe.meals} meals)` : recipe.title;
        row.append(name);
        row.insertAdjacentHTML('beforeend', window.Batch.picker(recipe.id, scales[recipe.id]));
        dialog.querySelector('.list-sizes').append(row);
      }

      dialog.addEventListener('click', (e) => {
        const size = e.target.closest('[data-batch]');
        if (size) {
          scales[size.dataset.recipe] = Number(size.dataset.batch);
          window.Batch.press(size);
          return;
        }
        const button = e.target.closest('[data-choice]');
        if (!button) return;
        if (button.dataset.choice) answer = { mode: button.dataset.choice, scales };
        window.Overlay.back();
      });
      document.body.append(dialog);
      // Resolving once the window has closed lets the page move on safely
      window.Overlay.open({ close: () => { dialog.remove(); resolve(answer); } });
    });
  }

  // Makes a list from recipes and opens it. Resolves false if cancelled.
  // `ids` may repeat a recipe, as a meal plan can. `onBuild` is called once the
  // shopper has made their choices.
  async function createList(ids, onBuild) {
    await sendUnsent();
    const [latest, saved] = await Promise.all([request('GET', '/api/list'), request('GET', '/api/recipes')]);
    // Without knowing what is on the list, making another could throw it away
    if (latest.status !== 200) throw new Error('Could not check your current list.');
    if (saved.status !== 200) throw new Error('Could not load your recipes.');

    const titles = new Map(saved.data.map(recipe => [recipe.id, recipe.title]));
    const chosen = [...new Set(ids)].filter(id => titles.has(id))
      .map(id => ({ id, title: titles.get(id), meals: ids.filter(other => other === id).length }));
    if (!chosen.length) throw new Error('Those recipes are no longer saved.');

    const current = latest.data.list;
    const answer = await askForList(chosen, current ? window.ListCore.needed(current.items).length : 0);
    if (!answer) return false;
    for (const { id } of chosen) window.Batch.set(id, answer.scales[id]);

    // Building the list takes the AI a little while
    onBuild?.();
    const { status, data } = await request('POST', '/api/list', { ids, ...answer, listId: current?.id }, 120000);
    if (status !== 200) throw new Error(data.error || 'Could not make the list.');
    save({ ...empty(), list: data.list });
    window.location.href = '/list.html';
    return true;
  }

  // Wires a "Grocery List" button: shows progress and reports problems
  async function createFromButton(button, ids) {
    const label = button.innerHTML;
    button.disabled = true;
    try {
      const building = () => { button.innerHTML = '<span class="spinner"></span>Building your list…'; };
      if (await createList(ids, building)) return; // leaving the page
    } catch (err) {
      alert(`Could not make the grocery list. ${err.message}`);
    }
    button.disabled = false;
    button.innerHTML = label;
  }

  window.ListStore = { empty, load, save, request, createList, createFromButton };
})();
