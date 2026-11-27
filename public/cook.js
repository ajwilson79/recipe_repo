// Cooking mode: tap an ingredient or step to cross it off. Remembered on this
// device for a day, so a locked phone or a reload doesn't lose your place.
(function () {
  const KEEP_MS = 24 * 60 * 60 * 1000;
  const key = recipeId => `cook:${recipeId}`;
  const ITEMS = '.ingredients-list li, .instructions-list li';

  function load(recipeId) {
    try {
      const saved = JSON.parse(localStorage.getItem(key(recipeId)));
      if (saved && Date.now() - saved.at < KEEP_MS) return new Set(saved.ticks);
    } catch { /* nothing usable saved */ }
    return new Set();
  }

  function save(recipeId, ticks) {
    try {
      if (ticks.size) localStorage.setItem(key(recipeId), JSON.stringify({ at: Date.now(), ticks: [...ticks] }));
      else localStorage.removeItem(key(recipeId));
    } catch { /* still works until the page closes */ }
  }

  // Identifies a line by its words, not its quantity, which changes with the batch size
  const nameOf = item => `${item.parentElement.className}:${item.lastElementChild?.textContent ?? item.textContent}`;

  // Call after drawing a recipe inside `container`
  function apply(container, recipeId) {
    const items = [...container.querySelectorAll(ITEMS)];
    if (!items.length) return;
    const ticks = load(recipeId);

    const clear = Object.assign(document.createElement('button'), {
      type: 'button', className: 'btn btn-ghost btn-sm cook-clear', textContent: 'Clear crossed-off items',
    });
    const hint = Object.assign(document.createElement('p'), {
      className: 'cook-hint', textContent: 'Tap an ingredient or step to cross it off.',
    });
    (container.querySelector('.recipe-body-columns') || container.querySelector('.ingredients-list').previousElementSibling)
      .before(hint, clear);

    const show = () => {
      for (const item of items) {
        const done = ticks.has(nameOf(item));
        item.classList.toggle('ticked', done);
        item.setAttribute('aria-pressed', String(done));
      }
      clear.hidden = ticks.size === 0;
    };
    const toggle = (item) => {
      const name = nameOf(item);
      if (!ticks.delete(name)) ticks.add(name);
      save(recipeId, ticks);
      show();
    };

    for (const item of items) {
      item.tabIndex = 0;
      item.setAttribute('role', 'button');
      item.addEventListener('click', () => toggle(item));
      item.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle(item);
        }
      });
    }
    clear.addEventListener('click', () => {
      ticks.clear();
      save(recipeId, ticks);
      show();
    });
    show();
  }

  window.CookTicks = { apply };
})();
