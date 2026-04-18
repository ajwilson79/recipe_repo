// State
let recipes = [];
let selectedIds = new Set();

// DOM refs
const importForm = document.getElementById('importForm');
const urlInput = document.getElementById('urlInput');
const importBtn = document.getElementById('importBtn');
const importStatus = document.getElementById('importStatus');
const recipeGrid = document.getElementById('recipeGrid');
const emptyState = document.getElementById('emptyState');
const groceryBtn = document.getElementById('groceryBtn');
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

// --- Render ---
function renderGrid() {
  recipeGrid.innerHTML = '';
  if (recipes.length === 0) {
    emptyState.style.display = 'block';
    return;
  }
  emptyState.style.display = 'none';

  for (const recipe of recipes) {
    const card = document.createElement('div');
    card.className = 'recipe-card';
    card.dataset.id = recipe.id;

    const isChecked = selectedIds.has(recipe.id);

    card.innerHTML = `
      <input type="checkbox" class="card-checkbox" data-id="${recipe.id}" ${isChecked ? 'checked' : ''} title="Select for grocery list" />
      ${recipe.thumbnail
        ? `<img class="card-thumb" src="${escHtml(recipe.thumbnail)}" alt="" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'" /><div class="card-thumb-placeholder" style="display:none">&#127859;</div>`
        : `<div class="card-thumb-placeholder">&#127859;</div>`
      }
      <div class="card-body">
        <div class="card-title">${escHtml(recipe.title)}</div>
        ${recipe.summary ? `<div class="card-summary">${escHtml(recipe.summary)}</div>` : ''}
      </div>
      <div class="card-actions">
        <button class="delete-btn" data-id="${recipe.id}" title="Delete recipe">Delete</button>
      </div>
    `;

    // Click card body → open detail (not checkbox or delete)
    card.addEventListener('click', (e) => {
      if (e.target.classList.contains('card-checkbox') || e.target.classList.contains('delete-btn')) return;
      openRecipeModal(recipe.id);
    });

    recipeGrid.appendChild(card);
  }
}

function updateGroceryBtn() {
  selectedCount.textContent = selectedIds.size;
  groceryBtn.disabled = selectedIds.size === 0;
}

function escHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// --- Load recipes ---
async function loadRecipes() {
  recipes = await api('GET', '/api/recipes');
  // Remove stale selections
  selectedIds = new Set([...selectedIds].filter(id => recipes.some(r => r.id === id)));
  renderGrid();
  updateGroceryBtn();
}

// --- Import ---
importForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = urlInput.value.trim();
  if (!url) return;

  setStatus('loading', '<span class="spinner"></span>Fetching and extracting recipe…');
  importBtn.disabled = true;

  try {
    await api('POST', '/api/recipes/import', { url });
    setStatus('success', 'Recipe imported successfully!');
    urlInput.value = '';
    await loadRecipes();
  } catch (err) {
    setStatus('error', err.message);
  } finally {
    importBtn.disabled = false;
  }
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
      ${summary}
      <h3>Ingredients</h3>
      <ul class="ingredients-list">${ingredients}</ul>
      <h3>Instructions</h3>
      <ol class="instructions-list">${instructions}</ol>
    </div>
  `;
}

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
loadRecipes();
