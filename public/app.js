// State
let recipes = [];
let selectedIds = new Set();
let activeCategory = '';
let pendingRecipe = null;      // recipe data from preview, waiting for user confirmation
let pendingCategories = [];    // categories user has selected in the review panel

// DOM refs
const importForm = document.getElementById('importForm');
const urlInput = document.getElementById('urlInput');
const importBtn = document.getElementById('importBtn');
const importStatus = document.getElementById('importStatus');
const reviewPanel = document.getElementById('reviewPanel');
const reviewThumb = document.getElementById('reviewThumb');
const reviewTitle = document.getElementById('reviewTitle');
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
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

// --- Highlight search terms ---
function highlight(text, query) {
  if (!query || !text) return escHtml(text || '');
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return escHtml(text).replace(new RegExp(`(${escaped})`, 'gi'), '<mark>$1</mark>');
}

function escHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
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

    const isChecked = selectedIds.has(recipe.id);
    const cats = JSON.parse(recipe.categories || '[]');
    const catChips = cats.map(c => `<span class="card-category-chip">${escHtml(c)}</span>`).join('');

    card.innerHTML = `
      <input type="checkbox" class="card-checkbox" data-id="${recipe.id}" ${isChecked ? 'checked' : ''} title="Select for grocery list" />
      <div class="card-thumb-wrap">
        ${recipe.thumbnail
          ? `<img class="card-thumb" src="${escHtml(recipe.thumbnail)}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" /><div class="card-thumb-placeholder" style="display:none">&#127859;</div>`
          : `<div class="card-thumb-placeholder">&#127859;</div>`
        }
      </div>
      <div class="card-body">
        <div class="card-title">${highlight(recipe.title, query)}</div>
        ${recipe.summary ? `<div class="card-summary">${highlight(recipe.summary, query)}</div>` : ''}
        ${catChips ? `<div class="card-categories">${catChips}</div>` : ''}
      </div>
      <div class="card-actions">
        <button class="delete-btn" data-id="${recipe.id}" title="Delete recipe">Delete</button>
      </div>
    `;

    card.addEventListener('click', (e) => {
      if (e.target.classList.contains('card-checkbox') || e.target.classList.contains('delete-btn') || e.target.classList.contains('card-category-chip')) return;
      openRecipeModal(recipe.id);
    });

    // Clicking a category chip on the card filters by that category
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
  selectedCount.textContent = selectedIds.size;
  groceryBtn.disabled = selectedIds.size === 0;
  clearSelectionBtn.disabled = selectedIds.size === 0;
}

clearSelectionBtn.addEventListener('click', () => {
  selectedIds.clear();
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
  selectedIds = new Set([...selectedIds].filter(id => recipes.some(r => r.id === id)));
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
  reviewTitle.textContent = recipe.title;

  if (recipe.thumbnail) {
    reviewThumb.src = recipe.thumbnail;
    reviewThumb.style.display = 'block';
  } else {
    reviewThumb.style.display = 'none';
  }

  renderReviewChips();

  // Show existing categories that aren't already selected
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
  if (e.target.checked) selectedIds.add(id);
  else selectedIds.delete(id);
  updateGroceryBtn();
});

recipeGrid.addEventListener('click', async (e) => {
  if (!e.target.classList.contains('delete-btn')) return;
  const id = Number(e.target.dataset.id);
  if (!confirm('Delete this recipe?')) return;
  try {
    await api('DELETE', `/api/recipes/${id}`);
    selectedIds.delete(id);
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
    modalBody.innerHTML = buildRecipeDetailHTML(r);
  } catch (err) {
    modalBody.innerHTML = `<p style="color:var(--danger)">${escHtml(err.message)}</p>`;
  }
}

function buildRecipeDetailHTML(r) {
  const thumb = r.thumbnail ? `<img class="recipe-detail-thumb" src="${escHtml(r.thumbnail)}" alt="" onerror="this.style.display='none'" />` : '';
  const source = r.source_url ? `<div class="recipe-source">Source: <a href="${escHtml(r.source_url)}" target="_blank" rel="noopener">${escHtml(r.source_url)}</a></div>` : '';
  const summary = r.summary ? `<div class="recipe-summary">${escHtml(r.summary)}</div>` : '';

  const catChips = (r.categories || []).map(c =>
    `<span class="chip chip-detail" data-cat="${escHtml(c)}">${escHtml(c)}</span>`
  ).join('');
  const catsSection = catChips ? `<div class="recipe-categories">${catChips}</div>` : '';

  const ingredients = r.ingredients.map(ing => {
    const qty = [ing.quantity, ing.unit].filter(Boolean).join(' ');
    return `<li><span class="ing-qty">${escHtml(qty)}</span><span>${escHtml(ing.name)}</span></li>`;
  }).join('');

  const instructions = r.instructions.map(step => `<li>${escHtml(step)}</li>`).join('');

  return `
    <div class="recipe-detail">
      ${thumb}
      <h2>${escHtml(r.title)}</h2>
      ${source}
      ${catsSection}
      ${summary}
      <h3>Ingredients</h3>
      <ul class="ingredients-list">${ingredients}</ul>
      <h3>Instructions</h3>
      <ol class="instructions-list">${instructions}</ol>
    </div>
  `;
}

// Category chips in detail modal filter the grid when clicked
modalBody.addEventListener('click', (e) => {
  const chip = e.target.closest('.chip-detail');
  if (!chip) return;
  activeCategory = chip.dataset.cat;
  closeModal();
  loadCategoryFilter();
  loadRecipes();
});

function closeModal() {
  modal.style.display = 'none';
  document.body.style.overflow = '';
}

modalClose.addEventListener('click', closeModal);
modal.querySelector('.modal-backdrop').addEventListener('click', closeModal);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeModal(); closeGroceryModal(); } });

// --- Grocery list ---
groceryBtn.addEventListener('click', async () => {
  if (selectedIds.size === 0) return;
  groceryModalBody.innerHTML = '<div style="text-align:center;padding:3rem"><span class="spinner"></span> Generating grocery list with Claude…</div>';
  groceryModal.style.display = 'flex';
  document.body.style.overflow = 'hidden';

  try {
    const result = await api('POST', '/api/grocery-list', { ids: [...selectedIds] });
    groceryModalBody.innerHTML = buildGroceryHTML(result);
  } catch (err) {
    groceryModalBody.innerHTML = `<p style="color:var(--danger)">${escHtml(err.message)}</p>`;
  }
});

function buildGroceryHTML(data) {
  const selectedTitles = recipes
    .filter(r => selectedIds.has(r.id))
    .map(r => escHtml(r.title))
    .join(', ');

  const categoriesHTML = data.categories.map(cat => `
    <div class="grocery-category">
      <h3>${escHtml(cat.name)}</h3>
      <ul>${cat.items.map(item => `<li>${escHtml(item)}</li>`).join('')}</ul>
    </div>
  `).join('');

  return `
    <div class="grocery-header">
      <h2>Grocery List</h2>
      <p>Recipes: ${selectedTitles}</p>
    </div>
    <button class="btn btn-ghost grocery-print-btn" onclick="window.print()">Print List</button>
    <div class="grocery-columns">${categoriesHTML}</div>
  `;
}

function closeGroceryModal() {
  groceryModal.style.display = 'none';
  document.body.style.overflow = '';
}

groceryModalClose.addEventListener('click', closeGroceryModal);
groceryModal.querySelector('.modal-backdrop').addEventListener('click', closeGroceryModal);

// --- Init ---
loadCategoryFilter();
loadRecipes();
