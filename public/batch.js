// The batch size chosen for each recipe (½×, 1× or 2×), remembered on this
// device for a week, and the buttons that choose it.
(function () {
  const KEY = 'batch';
  const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
  const { FACTORS, label, scaleIngredients } = window.Scale;

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY));
      if (saved && typeof saved === 'object') return saved;
    } catch { /* nothing usable saved */ }
    return {};
  }

  function get(recipeId) {
    const saved = load()[recipeId];
    return saved && FACTORS.includes(saved.factor) && Date.now() - saved.at < KEEP_MS ? saved.factor : 1;
  }

  function set(recipeId, factor) {
    const saved = load();
    if (factor === 1) delete saved[recipeId];
    else saved[recipeId] = { factor, at: Date.now() };
    try {
      localStorage.setItem(KEY, JSON.stringify(saved));
    } catch { /* the choice just isn't remembered */ }
  }

  const picker = (recipeId, factor) => `
    <span class="batch-picker" role="group" aria-label="Batch size">${FACTORS.map(f => `
      <button type="button" class="batch-btn" data-batch="${f}" data-recipe="${Number(recipeId)}" aria-pressed="${f === factor}">${label(f)}</button>`).join('')}
    </span>`;

  // Marks `button` as the chosen size among its neighbours
  function press(button) {
    for (const other of button.parentElement.children) other.setAttribute('aria-pressed', String(other === button));
  }

  // The chooser shown above a recipe's ingredients
  function row(recipe) {
    const factor = get(recipe.id);
    const serves = recipe.servings
      ? `<span class="batch-serves">Serves ${window.Scale.format(recipe.servings * factor)}</span>` : '';
    const note = factor === 1 ? ''
      : '<p class="batch-note">Ingredient amounts are scaled. Notes in brackets, steps, pan sizes and times are as written.</p>';
    return `
      <div class="batch-row"><span class="batch-label">Batch</span>${picker(recipe.id, factor)}${serves}</div>
      ${note}`;
  }

  const ingredientsOf = recipe => scaleIngredients(recipe.ingredients, get(recipe.id));

  // Redraws a recipe when its size buttons are pressed inside `container`
  function watch(container, redraw) {
    container.addEventListener('click', (e) => {
      const button = e.target.closest('.batch-row .batch-btn');
      if (!button) return;
      set(button.dataset.recipe, Number(button.dataset.batch));
      redraw();
      container.querySelector('.batch-btn[aria-pressed="true"]')?.focus({ preventScroll: true });
    });
  }

  window.Batch = { get, set, picker, press, row, ingredientsOf, watch };
})();
