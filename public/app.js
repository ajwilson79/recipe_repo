// State
let recipes = [];
const selected = new Map(); // id -> title; includes recipes hidden by search or filters
let activeCategory = '';
let pendingRecipe = null;
let pendingCategories = [];
let currentRecipe = null;   // full recipe currently open in modal
let currentServings = null; // user-adjusted serving count
let lastGroceryData = null; // last generated grocery list, used for sharing

// DOM refs
const importForm = document.getElementById('importForm');
const urlInput = document.getElementById('urlInput');
const importBtn = document.getElementById('importBtn');
const importStatus = document.getElementById('importStatus');
const reviewPanel = document.getElementById('reviewPanel');
const reviewThumb = document.getElementById('reviewThumb');
const reviewTitle = document.getElementById('reviewTitle');
const reviewSummary = document.getElementById('reviewSummary');
const reviewIngredients = document.getElementById('reviewIngredients');
const reviewChips = document.getElementById('reviewChips');
const reviewExisting = document.getElementById('reviewExisting');
const reviewCustomInput = document.getElementById('reviewCustomInput');
const reviewCustomAdd = document.getElementById('reviewCustomAdd');
const reviewSave = document.getElementById('reviewSave');
const reviewCancel = document.getElementById('reviewCancel');
const recipeGrid = document.getElementById('recipeGrid');
const emptyState = document.getElementById('emptyState');
const noResults = document.getElementById('noResults');
const searchInput = document.getElementById('searchInput');
const searchClear = document.getElementById('searchClear');
const sortSelect = document.getElementById('sortSelect');
const searchMeta = document.getElementById('searchMeta');
const categoryFilter = document.getElementById('categoryFilter');
const groceryBtn = document.getElementById('groceryBtn');
const clearSelectionBtn = document.getElementById('clearSelectionBtn');
const selectedCount = document.getElementById('selectedCount');
const photoImportBtn = document.getElementById('photoImportBtn');
const photoInput = document.getElementById('photoInput');
const selectionHint = document.getElementById('selectionHint');
const modal = document.getElementById('modal');
const modalBody = document.getElementById('modalBody');
const modalClose = document.getElementById('modalClose');
const groceryModal = document.getElementById('groceryModal');
const groceryModalBody = document.getElementById('groceryModalBody');
const groceryModalClose = document.getElementById('groceryModalClose');

// --- API helpers ---
async function api(method, path, body) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(path, opts);
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(`Server error (${res.status} ${res.statusText})`);
  }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function escHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function highlight(text, query) {
  if (!query || !text) return escHtml(text || '');
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return escHtml(text).replace(new RegExp(`(${escaped})`, 'gi'), '<mark>$1</mark>');
}

// --- Serving-size scaling utilities ---
const UNICODE_FRACS = { '¼':0.25,'½':0.5,'¾':0.75,'⅓':1/3,'⅔':2/3,'⅛':0.125,'⅜':0.375,'⅝':0.625,'⅞':0.875,'⅕':0.2,'⅖':0.4,'⅗':0.6,'⅘':0.8 };
const FRAC_TABLE = [[0.125,'⅛'],[0.25,'¼'],[1/3,'⅓'],[0.375,'⅜'],[0.5,'½'],[0.625,'⅝'],[2/3,'⅔'],[0.75,'¾'],[0.875,'⅞']];

function parseQty(str) {
  if (!str) return null;
  let s = str.trim();
  for (const [ch, val] of Object.entries(UNICODE_FRACS)) s = s.replace(ch, ` ${val} `);
  s = s.trim();
  const mixed = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) return parseInt(mixed[1]) + parseInt(mixed[2]) / parseInt(mixed[3]);
  const frac = s.match(/^(\d+)\/(\d+)$/);
  if (frac) return parseInt(frac[1]) / parseInt(frac[2]);
  const num = parseFloat(s);
  return isNaN(num) ? null : num;
}

function formatQty(num) {
  if (num == null || isNaN(num)) return null;
  const whole = Math.floor(num);
  const dec = num - whole;
  if (dec < 0.05) return whole > 0 ? String(whole) : '0';
  let best = null, bestDiff = Infinity;
  for (const [d, f] of FRAC_TABLE) {
    const diff = Math.abs(dec - d);
    if (diff < bestDiff) { bestDiff = diff; best = f; }
  }
  if (bestDiff < 0.07) return whole > 0 ? `${whole} ${best}` : best;
  return String(Math.round(num * 100) / 100);
}

function scaleIngredients(ingredients, from, to) {
  if (!from || !to || from === to) return ingredients;
  const factor = to / from;
  return ingredients.map(ing => {
    const qty = parseQty(ing.quantity);
    if (qty === null) return ing;
    return { ...ing, quantity: formatQty(qty * factor) };
  });
}

// --- Category filter bar ---
async function loadCategoryFilter() {
  const cats = await api('GET', '/api/categories');
  renderCategoryFilter(cats);
}

function renderCategoryFilter(cats) {
  categoryFilter.innerHTML = '';
  if (cats.length === 0) return;
  const all = makeFilterChip('All', activeCategory === '');
  all.addEventListener('click', () => { activeCategory = ''; renderCategoryFilter(cats); loadRecipes(); });
  categoryFilter.appendChild(all);
  for (const cat of cats) {
    const chip = makeFilterChip(cat, activeCategory === cat);
    chip.addEventListener('click', () => {
      activeCategory = activeCategory === cat ? '' : cat;
      renderCategoryFilter(cats);
      loadRecipes();
    });
    categoryFilter.appendChild(chip);
  }
}

function makeFilterChip(label, active) {
  const btn = document.createElement('button');
  btn.className = 'filter-chip' + (active ? ' filter-chip-active' : '');
  btn.textContent = label;
  return btn;
}

// --- Render grid ---
function renderGrid() {
  const query = searchInput.value.trim();
  recipeGrid.innerHTML = '';

  if (recipes.length === 0 && !query && !activeCategory) {
    emptyState.style.display = 'block';
    noResults.style.display = 'none';
    searchMeta.style.display = 'none';
    return;
  }
  emptyState.style.display = 'none';
  if (recipes.length === 0) {
    noResults.style.display = 'block';
    searchMeta.style.display = 'none';
    return;
  }
  noResults.style.display = 'none';

  if (query || activeCategory) {
    searchMeta.style.display = 'block';
    const parts = [];
    if (query) parts.push(`"${query}"`);
    if (activeCategory) parts.push(activeCategory);
    searchMeta.textContent = `${recipes.length} result${recipes.length === 1 ? '' : 's'}${parts.length ? ' for ' + parts.join(' · ') : ''}`;
  } else {
    searchMeta.style.display = 'none';
  }

  for (const recipe of recipes) {
    const card = document.createElement('div');
    card.className = 'recipe-card';
    card.dataset.id = recipe.id;
    const isChecked = selected.has(recipe.id);
    const cats = JSON.parse(recipe.categories || '[]');
    const catChips = cats.map(c => `<span class="card-category-chip">${escHtml(c)}</span>`).join('');
    const cookBadge = recipe.cook_count > 0
      ? `<span class="card-cook-badge" title="Made ${recipe.cook_count} time${recipe.cook_count !== 1 ? 's' : ''}">✓ ${recipe.cook_count}</span>`
      : '';

    card.innerHTML = `
      <input type="checkbox" class="card-checkbox" data-id="${recipe.id}" ${isChecked ? 'checked' : ''} title="Select for grocery list" />
      ${cookBadge}
      <div class="card-thumb-wrap">
        ${recipe.thumbnail
          ? `<img class="card-thumb" src="${escHtml(recipe.thumbnail)}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" /><div class="card-thumb-placeholder" style="display:none">&#127859;</div>`
          : `<div class="card-thumb-placeholder">&#127859;</div>`}
      </div>
      <button class="card-delete-hover" data-id="${recipe.id}" title="Delete recipe" aria-label="Delete recipe">✕</button>
      <div class="card-body">
        <div class="card-title">${highlight(recipe.title, query)}</div>
        ${recipe.summary ? `<div class="card-summary">${highlight(recipe.summary, query)}</div>` : ''}
        ${catChips ? `<div class="card-categories">${catChips}</div>` : ''}
      </div>
    `;

    card.addEventListener('click', (e) => {
      if (e.target.classList.contains('card-checkbox') || e.target.classList.contains('card-delete-hover') || e.target.classList.contains('card-category-chip')) return;
      openRecipeModal(recipe.id);
    });

    card.querySelectorAll('.card-category-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        activeCategory = chip.textContent;
        loadCategoryFilter();
        loadRecipes();
      });
    });

    recipeGrid.appendChild(card);
  }
}

function updateGroceryBtn() {
  const any = selected.size > 0;
  selectedCount.textContent = selected.size;
  groceryBtn.disabled = !any;
  clearSelectionBtn.disabled = !any;
  document.getElementById('selectionBar').classList.toggle('visible', any);
  selectionHint.style.display = (!any && recipes.length > 0) ? '' : 'none';
}

clearSelectionBtn.addEventListener('click', () => {
  selected.clear();
  renderGrid();
  updateGroceryBtn();
});

// --- Load recipes ---
async function loadRecipes() {
  const q = searchInput.value.trim();
  const sort = sortSelect.value;
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (sort !== 'newest') params.set('sort', sort);
  if (activeCategory) params.set('category', activeCategory);
  const qs = params.toString();
  recipes = await api('GET', `/api/recipes${qs ? '?' + qs : ''}`);
  // Keep every selection, picking up any title that has been edited
  for (const r of recipes) if (selected.has(r.id)) selected.set(r.id, r.title);
  renderGrid();
  updateGroceryBtn();
}

// --- Search wiring ---
let searchDebounce;
searchInput.addEventListener('input', () => {
  searchClear.style.display = searchInput.value ? 'block' : 'none';
  clearTimeout(searchDebounce);
  searchDebounce = setTimeout(loadRecipes, 300);
});

searchClear.addEventListener('click', () => {
  searchInput.value = '';
  searchClear.style.display = 'none';
  loadRecipes();
});

sortSelect.addEventListener('change', loadRecipes);

// --- Photo import ---
photoImportBtn.addEventListener('click', () => photoInput.click());

photoInput.addEventListener('change', async () => {
  const file = photoInput.files[0];
  if (!file) return;
  photoInput.value = '';

  if (file.size > 5 * 1024 * 1024) {
    setStatus('error', 'Image must be under 5 MB.');
    return;
  }

  setStatus('loading', '<span class="spinner"></span>Reading recipe from photo…');
  importBtn.disabled = true;
  photoImportBtn.disabled = true;
  reviewPanel.style.display = 'none';

  try {
    const imageData = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]); // strip data URL prefix
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });

    const { recipe, existingCategories } = await api('POST', '/api/recipes/preview-image', {
      imageData,
      mediaType: file.type,
    });

    pendingRecipe = recipe;
    pendingCategories = [...(recipe.categories || [])];
    showReviewPanel(recipe, existingCategories);
    setStatus('', '');
  } catch (err) {
    setStatus('error', err.message);
  } finally {
    importBtn.disabled = false;
    photoImportBtn.disabled = false;
  }
});

// --- Two-step import ---
importForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = urlInput.value.trim();
  if (!url) return;
  setStatus('loading', '<span class="spinner"></span>Fetching and extracting recipe…');
  importBtn.disabled = true;
  reviewPanel.style.display = 'none';
  try {
    const { recipe, existingCategories } = await api('POST', '/api/recipes/preview', { url });
    pendingRecipe = recipe;
    pendingCategories = [...(recipe.categories || [])];
    showReviewPanel(recipe, existingCategories);
    setStatus('', '');
  } catch (err) {
    setStatus('error', err.message);
    importBtn.disabled = false;
  }
});

function showReviewPanel(recipe, existingCategories) {
  reviewTitle.value = recipe.title;
  reviewSummary.value = recipe.summary || '';

  reviewIngredients.innerHTML = '';
  for (const ing of (recipe.ingredients || [])) {
    const li = document.createElement('li');
    const qty = [ing.quantity, ing.unit].filter(Boolean).join(' ');
    li.innerHTML = `<span class="review-ing-qty">${escHtml(qty)}</span><span>${escHtml(ing.name)}</span>`;
    reviewIngredients.appendChild(li);
  }

  if (recipe.thumbnail) {
    reviewThumb.src = recipe.thumbnail;
    reviewThumb.style.display = 'block';
  } else {
    reviewThumb.style.display = 'none';
  }

  renderReviewChips();

  reviewExisting.innerHTML = '';
  const suggestions = existingCategories.filter(c => !pendingCategories.includes(c));
  if (suggestions.length === 0) {
    reviewExisting.parentElement.style.display = 'none';
  } else {
    reviewExisting.parentElement.style.display = '';
    for (const cat of suggestions) {
      const chip = document.createElement('span');
      chip.className = 'chip chip-add';
      chip.textContent = '+ ' + cat;
      chip.addEventListener('click', () => {
        if (!pendingCategories.includes(cat)) {
          pendingCategories.push(cat);
          renderReviewChips();
          chip.remove();
          if (reviewExisting.children.length === 0) reviewExisting.parentElement.style.display = 'none';
        }
      });
      reviewExisting.appendChild(chip);
    }
  }

  reviewCustomInput.value = '';
  reviewPanel.style.display = 'block';
}

function renderReviewChips() {
  reviewChips.innerHTML = '';
  for (const cat of pendingCategories) {
    const chip = document.createElement('span');
    chip.className = 'chip chip-selected';
    chip.innerHTML = `${escHtml(cat)} <button class="chip-remove" aria-label="Remove">&times;</button>`;
    chip.querySelector('.chip-remove').addEventListener('click', () => {
      pendingCategories = pendingCategories.filter(c => c !== cat);
      renderReviewChips();
    });
    reviewChips.appendChild(chip);
  }
}

reviewCustomAdd.addEventListener('click', addCustomCategory);
reviewCustomInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomCategory(); } });

function addCustomCategory() {
  const val = reviewCustomInput.value.trim();
  if (!val || pendingCategories.includes(val)) return;
  pendingCategories.push(val);
  renderReviewChips();
  reviewCustomInput.value = '';
}

reviewSave.addEventListener('click', async () => {
  if (!pendingRecipe) return;
  pendingRecipe.title = reviewTitle.value.trim() || pendingRecipe.title;
  pendingRecipe.summary = reviewSummary.value.trim();
  reviewSave.disabled = true;
  setStatus('loading', '<span class="spinner"></span>Saving recipe…');
  try {
    await api('POST', '/api/recipes/import', { recipe: pendingRecipe, categories: pendingCategories });
    setStatus('success', 'Recipe saved!');
    urlInput.value = '';
    pendingRecipe = null;
    reviewPanel.style.display = 'none';
    importBtn.disabled = false;
    await loadCategoryFilter();
    await loadRecipes();
  } catch (err) {
    setStatus('error', err.message);
  } finally {
    reviewSave.disabled = false;
  }
});

reviewCancel.addEventListener('click', () => {
  pendingRecipe = null;
  reviewPanel.style.display = 'none';
  importBtn.disabled = false;
  setStatus('', '');
});

function setStatus(type, html) {
  importStatus.className = 'status-message ' + type;
  importStatus.innerHTML = html;
}

// --- Checkbox & delete delegation ---
recipeGrid.addEventListener('change', (e) => {
  if (!e.target.classList.contains('card-checkbox')) return;
  const id = Number(e.target.dataset.id);
  if (e.target.checked) selected.set(id, recipes.find(r => r.id === id).title);
  else selected.delete(id);
  updateGroceryBtn();
});

recipeGrid.addEventListener('click', async (e) => {
  if (!e.target.classList.contains('card-delete-hover')) return;
  const id = Number(e.target.dataset.id);
  if (!confirm('Delete this recipe?')) return;
  try {
    await api('DELETE', `/api/recipes/${id}`);
    selected.delete(id);
    await loadCategoryFilter();
    await loadRecipes();
  } catch (err) {
    alert('Failed to delete: ' + err.message);
  }
});

// --- Recipe detail modal ---
async function openRecipeModal(id) {
  modalBody.innerHTML = '<div style="text-align:center;padding:2rem"><span class="spinner"></span> Loading…</div>';
  modal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
  try {
    const r = await api('GET', `/api/recipes/${id}`);
    currentRecipe = r;
    currentServings = r.servings || null;
    renderRecipeView();
  } catch (err) {
    modalBody.innerHTML = `<p style="color:var(--danger)">${escHtml(err.message)}</p>`;
  }
}

function renderRecipeView() {
  modalBody.innerHTML = buildRecipeDetailHTML(currentRecipe, currentServings);
}

function buildRecipeDetailHTML(r, displayServings) {
  const thumb = r.thumbnail ? `<img class="recipe-detail-thumb" src="${escHtml(r.thumbnail)}" alt="" onerror="this.style.display='none'" />` : '';
  const source = r.source_url ? `<div class="recipe-source">Source: <a href="${escHtml(r.source_url)}" target="_blank" rel="noopener">${escHtml(r.source_url)}</a></div>` : '';
  const summary = r.summary ? `<div class="recipe-summary">${escHtml(r.summary)}</div>` : '';
  const catChips = (r.categories || []).map(c =>
    `<span class="chip chip-detail" data-cat="${escHtml(c)}">${escHtml(c)}</span>`
  ).join('');
  const catsSection = catChips ? `<div class="recipe-categories">${catChips}</div>` : '';

  // Serving scaler
  const baseServings = r.servings || null;
  const showServings = displayServings || baseServings;
  const servingScaler = showServings ? `
    <div class="serving-scaler">
      <span class="serving-label">Serves</span>
      <button class="serving-btn" data-action="dec">−</button>
      <span class="serving-count" id="servingCount">${showServings}</span>
      <button class="serving-btn" data-action="inc">+</button>
      ${baseServings && displayServings !== baseServings ? `<span class="serving-reset" data-action="reset">(reset to ${baseServings})</span>` : ''}
    </div>` : '';

  // Nutrition strip (or estimate button if absent)
  let nutritionStrip = '';
  if (r.nutrition) {
    const n = r.nutrition;
    const parts = [
      n.calories ? `<span><strong>${escHtml(n.calories)}</strong> cal</span>` : '',
      n.protein  ? `<span><strong>${escHtml(n.protein)}</strong> protein</span>` : '',
      n.carbs    ? `<span><strong>${escHtml(n.carbs)}</strong> carbs</span>` : '',
      n.fat      ? `<span><strong>${escHtml(n.fat)}</strong> fat</span>` : '',
      n.fiber    ? `<span><strong>${escHtml(n.fiber)}</strong> fiber</span>` : '',
      n.sugar    ? `<span><strong>${escHtml(n.sugar)}</strong> sugar</span>` : '',
      n.sodium   ? `<span><strong>${escHtml(n.sodium)}</strong> sodium</span>` : '',
    ].filter(Boolean);
    if (parts.length) {
      nutritionStrip = `<div class="nutrition-strip"><span class="nutrition-label">Per serving</span>${parts.join('')}</div>`;
    }
  } else {
    nutritionStrip = `<div class="nutrition-estimate-row"><button class="btn btn-ghost btn-sm nutrition-estimate-btn" data-id="${r.id}">Estimate nutrition with AI</button></div>`;
  }

  // Scale ingredients if needed
  const displayIngredients = (baseServings && displayServings && displayServings !== baseServings)
    ? scaleIngredients(r.ingredients, baseServings, displayServings)
    : r.ingredients;

  const ingredients = displayIngredients.map(ing => {
    const qty = [ing.quantity, ing.unit].filter(Boolean).join(' ');
    return `<li><span class="ing-qty">${escHtml(qty)}</span><span>${escHtml(ing.name)}</span></li>`;
  }).join('');

  const instructions = r.instructions.map(step => `<li>${escHtml(step)}</li>`).join('');

  // Cook log
  const lastCookedStr = r.last_cooked ? new Date(r.last_cooked).toLocaleDateString() : null;
  const cookLogHTML = `
    <div class="cook-log">
      <button class="btn btn-ghost btn-sm cook-made-btn" data-id="${r.id}">&#10003; Made it!</button>
      ${r.cook_count > 0 ? `<span class="cook-count">Made ${r.cook_count} time${r.cook_count !== 1 ? 's' : ''}${lastCookedStr ? ` · Last: ${lastCookedStr}` : ''}</span>` : ''}
    </div>`;

  // Notes
  const notesHTML = `
    <div class="recipe-notes-section">
      <div class="recipe-notes-label">Your notes</div>
      <textarea class="recipe-notes-input" id="recipeNotesInput" rows="3" placeholder="Add personal notes, tweaks, ratings…">${escHtml(r.notes || '')}</textarea>
      <button class="btn btn-ghost btn-sm recipe-notes-save" data-id="${r.id}">Save notes</button>
    </div>`;

  return `
    <div class="recipe-detail">
      <div class="recipe-detail-header">
        ${thumb}
        <div class="recipe-detail-title-row">
          <h2>${escHtml(r.title)}</h2>
          <div class="recipe-detail-actions">
            <button class="btn btn-ghost btn-sm find-photo-btn" data-id="${r.id}">${r.thumbnail ? 'Change photo' : '📷 Find a photo'}</button>
            <button class="btn btn-ghost btn-sm recipe-edit-btn" data-id="${r.id}">Edit</button>
          </div>
        </div>
      </div>
      ${source}
      ${catsSection}
      ${summary}
      ${servingScaler}
      ${nutritionStrip}
      <div class="recipe-body-columns">
        <div class="recipe-col-ingredients">
          <h3>Ingredients</h3>
          <ul class="ingredients-list" id="ingredientsList">${ingredients}</ul>
        </div>
        <div class="recipe-col-instructions">
          <h3>Instructions</h3>
          <ol class="instructions-list">${instructions}</ol>
        </div>
      </div>
      ${cookLogHTML}
      ${notesHTML}
    </div>`;
}

function buildRecipeEditHTML(r) {
  const ingredientLines = (r.ingredients || []).map(i =>
    [i.quantity, i.unit, i.name].filter(Boolean).join(' ')
  ).join('\n');
  const instructionLines = (r.instructions || []).join('\n');
  const catChips = (r.categories || []).map(c =>
    `<span class="chip chip-selected edit-cat-chip">${escHtml(c)} <button class="chip-remove" data-cat="${escHtml(c)}">&times;</button></span>`
  ).join('');

  return `
    <div class="recipe-edit-form" id="recipeEditForm" data-id="${r.id}">
      <h2 style="margin-bottom:1.25rem">Edit Recipe</h2>

      <div class="edit-field">
        <label class="edit-label">Title</label>
        <input class="edit-input" id="editTitle" type="text" value="${escHtml(r.title)}" />
      </div>

      <div class="edit-field">
        <label class="edit-label">Summary</label>
        <textarea class="edit-textarea" id="editSummary" rows="3">${escHtml(r.summary || '')}</textarea>
      </div>

      <div class="edit-field edit-field-row">
        <div>
          <label class="edit-label">Servings</label>
          <input class="edit-input edit-input-sm" id="editServings" type="number" min="1" value="${r.servings || ''}" placeholder="—" />
        </div>
      </div>

      <div class="edit-field">
        <label class="edit-label">Nutrition <span class="edit-hint">per serving — leave blank to omit</span></label>
        <div class="nutrition-edit-grid">
          <div class="nutrition-edit-cell">
            <label class="nutrition-edit-label">Calories</label>
            <input class="edit-input" id="editNutCalories" type="text" value="${escHtml(r.nutrition?.calories || '')}" placeholder="e.g. 320 kcal" />
          </div>
          <div class="nutrition-edit-cell">
            <label class="nutrition-edit-label">Protein</label>
            <input class="edit-input" id="editNutProtein" type="text" value="${escHtml(r.nutrition?.protein || '')}" placeholder="e.g. 12g" />
          </div>
          <div class="nutrition-edit-cell">
            <label class="nutrition-edit-label">Carbs</label>
            <input class="edit-input" id="editNutCarbs" type="text" value="${escHtml(r.nutrition?.carbs || '')}" placeholder="e.g. 45g" />
          </div>
          <div class="nutrition-edit-cell">
            <label class="nutrition-edit-label">Fat</label>
            <input class="edit-input" id="editNutFat" type="text" value="${escHtml(r.nutrition?.fat || '')}" placeholder="e.g. 8g" />
          </div>
          <div class="nutrition-edit-cell">
            <label class="nutrition-edit-label">Fiber</label>
            <input class="edit-input" id="editNutFiber" type="text" value="${escHtml(r.nutrition?.fiber || '')}" placeholder="e.g. 3g" />
          </div>
          <div class="nutrition-edit-cell">
            <label class="nutrition-edit-label">Sugar</label>
            <input class="edit-input" id="editNutSugar" type="text" value="${escHtml(r.nutrition?.sugar || '')}" placeholder="e.g. 5g" />
          </div>
          <div class="nutrition-edit-cell">
            <label class="nutrition-edit-label">Sodium</label>
            <input class="edit-input" id="editNutSodium" type="text" value="${escHtml(r.nutrition?.sodium || '')}" placeholder="e.g. 480mg" />
          </div>
        </div>
      </div>

      <div class="edit-field">
        <label class="edit-label">Ingredients <span class="edit-hint">one per line: "2 cups flour"</span></label>
        <textarea class="edit-textarea edit-textarea-mono" id="editIngredients" rows="8">${escHtml(ingredientLines)}</textarea>
      </div>

      <div class="edit-field">
        <label class="edit-label">Instructions <span class="edit-hint">one step per line</span></label>
        <textarea class="edit-textarea edit-textarea-mono" id="editInstructions" rows="8">${escHtml(instructionLines)}</textarea>
      </div>

      <div class="edit-field">
        <label class="edit-label">Categories</label>
        <div class="chip-group" id="editCatChips">${catChips}</div>
        <div class="edit-cat-add">
          <input class="edit-input" id="editCatInput" type="text" placeholder="Add category…" />
          <button class="btn btn-ghost btn-sm" id="editCatAddBtn">Add</button>
        </div>
      </div>

      <div class="edit-field">
        <label class="edit-label">Notes</label>
        <textarea class="edit-textarea" id="editNotes" rows="3">${escHtml(r.notes || '')}</textarea>
      </div>

      <div class="edit-actions">
        <button class="btn btn-primary" id="editSaveBtn">Save Changes</button>
        <button class="btn btn-ghost" id="editCancelBtn">Cancel</button>
        <span class="edit-status" id="editStatus"></span>
      </div>
    </div>`;
}

// --- Modal event delegation ---
modalBody.addEventListener('click', async (e) => {
  // Category chip filter (view mode)
  const detailChip = e.target.closest('.chip-detail');
  if (detailChip) {
    activeCategory = detailChip.dataset.cat;
    closeModal();
    loadCategoryFilter();
    loadRecipes();
    return;
  }

  // Serving scaler
  const servingBtn = e.target.closest('[data-action]');
  if (servingBtn && currentRecipe) {
    const action = servingBtn.dataset.action;
    const base = currentRecipe.servings;
    if (action === 'inc') currentServings = (currentServings || base || 4) + 1;
    if (action === 'dec') currentServings = Math.max(1, (currentServings || base || 4) - 1);
    if (action === 'reset') currentServings = base;
    renderRecipeView();
    return;
  }

  // Find / change photo
  if (e.target.closest('.find-photo-btn')) {
    renderImagePicker(Number(e.target.closest('.find-photo-btn').dataset.id));
    return;
  }

  // Edit button
  if (e.target.closest('.recipe-edit-btn')) {
    modalBody.innerHTML = buildRecipeEditHTML(currentRecipe);
    bindEditFormEvents();
    return;
  }

  // Made it button
  if (e.target.closest('.cook-made-btn')) {
    const id = Number(e.target.closest('.cook-made-btn').dataset.id);
    try {
      currentRecipe = await api('POST', `/api/recipes/${id}/cook`);
      renderRecipeView();
      loadRecipes();
    } catch (err) {
      alert('Could not log cook: ' + err.message);
    }
    return;
  }

  // Estimate nutrition
  if (e.target.closest('.nutrition-estimate-btn')) {
    const btn = e.target.closest('.nutrition-estimate-btn');
    const id = Number(btn.dataset.id);
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span>Estimating…';
    try {
      currentRecipe = await api('POST', `/api/recipes/${id}/estimate-nutrition`);
      renderRecipeView();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Estimate nutrition with AI';
      alert('Could not estimate nutrition: ' + err.message);
    }
    return;
  }

  // Save notes
  if (e.target.closest('.recipe-notes-save')) {
    const id = Number(e.target.closest('.recipe-notes-save').dataset.id);
    const notes = document.getElementById('recipeNotesInput')?.value ?? '';
    try {
      const { recipe } = await api('PUT', `/api/recipes/${id}`, {
        ...currentRecipe,
        notes,
        categories: currentRecipe.categories,
      });
      currentRecipe = recipe;
      const btn = e.target.closest('.recipe-notes-save');
      btn.textContent = 'Saved!';
      setTimeout(() => { btn.textContent = 'Save notes'; }, 2000);
    } catch (err) {
      alert('Could not save notes: ' + err.message);
    }
    return;
  }
});

function bindEditFormEvents() {
  // Remove category chip
  document.getElementById('editCatChips')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip-remove');
    if (btn) btn.closest('.edit-cat-chip').remove();
  });

  // Add category
  const addCatBtn = document.getElementById('editCatAddBtn');
  const catInput = document.getElementById('editCatInput');
  const addCat = () => {
    const val = catInput.value.trim();
    if (!val) return;
    const chips = document.getElementById('editCatChips');
    const exists = [...chips.querySelectorAll('.edit-cat-chip')].some(c => c.textContent.replace('×','').trim() === val);
    if (!exists) {
      const span = document.createElement('span');
      span.className = 'chip chip-selected edit-cat-chip';
      span.innerHTML = `${escHtml(val)} <button class="chip-remove" data-cat="${escHtml(val)}">&times;</button>`;
      chips.appendChild(span);
    }
    catInput.value = '';
  };
  addCatBtn?.addEventListener('click', addCat);
  catInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addCat(); } });

  // Cancel
  document.getElementById('editCancelBtn')?.addEventListener('click', () => {
    renderRecipeView();
  });

  // Save
  document.getElementById('editSaveBtn')?.addEventListener('click', async () => {
    const id = Number(document.getElementById('recipeEditForm').dataset.id);
    const title = document.getElementById('editTitle').value.trim();
    const summary = document.getElementById('editSummary').value.trim();
    const servings = parseInt(document.getElementById('editServings').value) || null;
    const ingredientLines = document.getElementById('editIngredients').value.split('\n').map(s => s.trim()).filter(Boolean);
    const instructions = document.getElementById('editInstructions').value.split('\n').map(s => s.trim()).filter(Boolean);
    const notes = document.getElementById('editNotes').value.trim();
    const categories = [...document.querySelectorAll('#editCatChips .edit-cat-chip')].map(c =>
      c.textContent.replace('×','').trim()
    );

    const nutFields = {
      calories: document.getElementById('editNutCalories')?.value.trim() || null,
      protein:  document.getElementById('editNutProtein')?.value.trim() || null,
      carbs:    document.getElementById('editNutCarbs')?.value.trim() || null,
      fat:      document.getElementById('editNutFat')?.value.trim() || null,
      fiber:    document.getElementById('editNutFiber')?.value.trim() || null,
      sugar:    document.getElementById('editNutSugar')?.value.trim() || null,
      sodium:   document.getElementById('editNutSodium')?.value.trim() || null,
    };
    const nutrition = Object.values(nutFields).some(v => v) ? nutFields : null;

    const statusEl = document.getElementById('editStatus');
    const saveBtn = document.getElementById('editSaveBtn');
    saveBtn.disabled = true;
    statusEl.textContent = 'Saving…';

    try {
      const { recipe } = await api('PUT', `/api/recipes/${id}`, {
        title, summary, servings, notes, categories,
        ingredients: ingredientLines, // server parses these strings
        instructions,
        nutrition,
      });
      currentRecipe = recipe;
      currentServings = currentRecipe.servings || null;
      renderRecipeView();
      loadRecipes();
      loadCategoryFilter();
    } catch (err) {
      statusEl.textContent = 'Error: ' + err.message;
      saveBtn.disabled = false;
    }
  });
}

// --- Image picker ---
const IMAGE_PICKER_UPLOAD_HTML = `
  <div class="image-picker-upload-row">
    <span class="image-picker-section-label" style="margin:0">Upload from device</span>
    <button class="btn btn-ghost btn-sm" id="imagePickerUploadBtn">&#128247; Choose file</button>
    <input type="file" id="imagePickerFileInput" accept="image/jpeg,image/png,image/webp,image/gif" style="display:none" />
  </div>`;

function wireImagePickerUpload(id) {
  const uploadBtn = document.getElementById('imagePickerUploadBtn');
  const fileInput = document.getElementById('imagePickerFileInput');
  if (!uploadBtn || !fileInput) return;

  uploadBtn.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { alert('Image must be under 5 MB.'); return; }

    uploadBtn.disabled = true;
    uploadBtn.innerHTML = '<span class="spinner"></span>';

    try {
      const imageData = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      currentRecipe = await api('POST', `/api/recipes/${id}/upload-thumbnail`, { imageData, mediaType: file.type });
      renderRecipeView();
      loadRecipes();
    } catch (err) {
      uploadBtn.disabled = false;
      uploadBtn.textContent = '📷 Choose file';
      alert('Upload failed: ' + err.message);
    }
  });
}

async function renderImagePicker(id) {
  modalBody.innerHTML = `
    <div class="image-picker">
      <div class="image-picker-header">
        <button class="btn btn-ghost btn-sm" id="imagePickerBack">← Back</button>
        <h3>Choose a photo</h3>
      </div>
      ${IMAGE_PICKER_UPLOAD_HTML}
      <div class="image-picker-loading"><span class="spinner"></span> Searching the web and stock photos…</div>
    </div>`;
  document.getElementById('imagePickerBack').addEventListener('click', renderRecipeView);
  wireImagePickerUpload(id);

  try {
    const { images } = await api('POST', `/api/recipes/${id}/find-images`);
    const webImages = images.filter(i => i.source === 'web');
    const stockImages = images.filter(i => i.source === 'stock');

    const renderSection = (items, label) => {
      if (!items.length) return '';
      const grid = items.map(({ url }) => `
        <button class="image-picker-item" data-url="${escHtml(url)}" title="Use this photo">
          <img src="${escHtml(url)}" alt="" loading="lazy" onerror="this.closest('.image-picker-item').style.display='none'" />
        </button>`).join('');
      return `<p class="image-picker-section-label">${label}</p><div class="image-picker-grid">${grid}</div>`;
    };

    const resultsHTML = images.length
      ? `<p class="image-picker-sub">Click a photo to use it as the recipe thumbnail.</p>
         ${renderSection(webImages, 'From the web')}
         ${renderSection(stockImages, 'Stock photos')}`
      : `<p class="image-picker-empty">No photos found online — try uploading one above.</p>`;

    modalBody.innerHTML = `
      <div class="image-picker">
        <div class="image-picker-header">
          <button class="btn btn-ghost btn-sm" id="imagePickerBack">← Back</button>
          <h3>Choose a photo</h3>
        </div>
        ${IMAGE_PICKER_UPLOAD_HTML}
        ${resultsHTML}
      </div>`;

    document.getElementById('imagePickerBack').addEventListener('click', renderRecipeView);
    wireImagePickerUpload(id);

    modalBody.querySelectorAll('.image-picker-item').forEach(btn => {
      btn.addEventListener('click', async () => {
        modalBody.querySelectorAll('.image-picker-item').forEach(b => b.classList.remove('image-picker-item-selected'));
        btn.classList.add('image-picker-item-selected');
        try {
          currentRecipe = await api('PATCH', `/api/recipes/${id}/thumbnail`, { thumbnail: btn.dataset.url });
          renderRecipeView();
          loadRecipes();
        } catch (err) {
          btn.classList.remove('image-picker-item-selected');
          alert('Could not set thumbnail: ' + err.message);
        }
      });
    });
  } catch (err) {
    modalBody.innerHTML = `
      <div class="image-picker">
        <div class="image-picker-header">
          <button class="btn btn-ghost btn-sm" id="imagePickerBack">← Back</button>
          <h3>Choose a photo</h3>
        </div>
        ${IMAGE_PICKER_UPLOAD_HTML}
        <p style="color:var(--danger);text-align:center;padding:2rem">${escHtml(err.message)}</p>
      </div>`;
    document.getElementById('imagePickerBack').addEventListener('click', renderRecipeView);
    wireImagePickerUpload(id);
  }
}

function closeModal() {
  modal.style.display = 'none';
  document.body.style.overflow = '';
  currentRecipe = null;
  currentServings = null;
}

modalClose.addEventListener('click', closeModal);
modal.querySelector('.modal-backdrop').addEventListener('click', closeModal);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeModal(); closeGroceryModal(); } });

// --- Grocery list ---
groceryBtn.addEventListener('click', async () => {
  if (selected.size === 0) return;
  groceryModalBody.innerHTML = '<div style="text-align:center;padding:3rem"><span class="spinner"></span> Generating grocery list with JeTeR…</div>';
  groceryModal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
  const ids = [...selected.keys()];
  const titles = [...selected.values()];
  try {
    const result = await api('POST', '/api/grocery-list', { ids });
    lastGroceryData = { ...result, titles };
    groceryModalBody.innerHTML = buildGroceryHTML(lastGroceryData);
  } catch (err) {
    groceryModalBody.innerHTML = `<p style="color:var(--danger)">${escHtml(err.message)}</p>`;
  }
});

function buildGroceryHTML(data) {
  const selectedTitles = data.titles.map(escHtml).join(', ');
  const categoriesHTML = data.categories.map(cat => `
    <div class="grocery-category">
      <h3>${escHtml(cat.name)}</h3>
      <ul>${cat.items.map(item => `
        <li class="grocery-item">
          <label class="grocery-toggle">
            <input type="checkbox" />
            <span class="grocery-slider"></span>
          </label>
          <span class="grocery-item-text">${escHtml(item)}</span>
        </li>`).join('')}</ul>
    </div>`).join('');
  const shareBtn = navigator.share
    ? `<button class="btn btn-ghost" id="groceryShareBtn">&#128228; Share List</button>`
    : '';
  return `
    <div class="grocery-header">
      <h2>Grocery List</h2>
      <p>Recipes: ${selectedTitles}</p>
    </div>
    <div class="grocery-actions">
      <button class="btn btn-ghost grocery-print-btn" onclick="window.print()">Print List</button>
      ${shareBtn}
    </div>
    <div class="grocery-columns">${categoriesHTML}</div>`;
}

function buildShareText(data) {
  const titles = data.titles.join(', ');
  const body = data.categories
    .map(cat => `${cat.name.toUpperCase()}\n${cat.items.map(i => `• ${i}`).join('\n')}`)
    .join('\n\n');
  return `🛒 Grocery List\nFor: ${titles}\n\n${body}`;
}

groceryModalBody.addEventListener('change', (e) => {
  if (e.target.closest('.grocery-toggle')) {
    e.target.closest('.grocery-item').classList.toggle('checked', e.target.checked);
  }
});

groceryModalBody.addEventListener('click', async (e) => {
  if (e.target.closest('#groceryShareBtn') && lastGroceryData) {
    try {
      await navigator.share({ title: 'Grocery List', text: buildShareText(lastGroceryData) });
    } catch (err) {
      if (err.name !== 'AbortError') console.error('Share failed:', err);
    }
  }
});

function closeGroceryModal() {
  groceryModal.style.display = 'none';
  document.body.style.overflow = '';
}

groceryModalClose.addEventListener('click', closeGroceryModal);
groceryModal.querySelector('.modal-backdrop').addEventListener('click', closeGroceryModal);

// --- Init ---
loadCategoryFilter();
loadRecipes();
