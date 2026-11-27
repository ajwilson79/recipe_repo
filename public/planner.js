// State
let generatedPlan = null;
let activeMode = 'plan'; // 'plan' | 'ingredients'

// DOM refs
const plannerForm = document.getElementById('plannerForm');
const mealCountInput = document.getElementById('mealCount');
const occasionChips = document.getElementById('occasionChips');
const occasionCustom = document.getElementById('occasionCustom');
const prepTimeSelect = document.getElementById('prepTime');
const generateBtn = document.getElementById('generateBtn');
const plannerStatus = document.getElementById('plannerStatus');
const planResults = document.getElementById('planResults');
const mealCards = document.getElementById('mealCards');
const planNotesEl = document.getElementById('planNotesEl');
const planNameInput = document.getElementById('planNameInput');
const savePlanBtn = document.getElementById('savePlanBtn');
const regenerateBtn = document.getElementById('regenerateBtn');
const groceryListBtn = document.getElementById('groceryListBtn');
const groceryModal = document.getElementById('groceryModal');
const groceryModalBody = document.getElementById('groceryModalBody');
const groceryModalClose = document.getElementById('groceryModalClose');
const groceryModalBackdrop = document.getElementById('groceryModalBackdrop');
const recipeModal = document.getElementById('recipeModal');
const recipeModalBody = document.getElementById('recipeModalBody');
const recipeModalClose = document.getElementById('recipeModalClose');
const recipeModalBackdrop = document.getElementById('recipeModalBackdrop');
const saveStatus = document.getElementById('saveStatus');
const savedPlansSection = document.getElementById('savedPlansSection');
const noSavedPlans = document.getElementById('noSavedPlans');
const savedPlansGrid = document.getElementById('savedPlansGrid');
const tabMealPlan = document.getElementById('tabMealPlan');
const tabWhatCanIMake = document.getElementById('tabWhatCanIMake');
const ingredientModePanel = document.getElementById('ingredientModePanel');
const ingredientInput = document.getElementById('ingredientInput');
const ingredientSearchBtn = document.getElementById('ingredientSearchBtn');
const ingredientStatus = document.getElementById('ingredientStatus');
const ingredientResults = document.getElementById('ingredientResults');
const ingredientMatchCards = document.getElementById('ingredientMatchCards');

// --- Helpers ---
async function api(method, path, body) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(path, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function escHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatDate(dt) {
  return new Date(dt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

// --- Occasion chip multi-select ---
const selectedOccasions = new Set();

occasionChips.addEventListener('click', (e) => {
  const chip = e.target.closest('.occ-chip');
  if (!chip) return;
  const val = chip.dataset.value;

  if (selectedOccasions.has(val)) {
    selectedOccasions.delete(val);
    chip.classList.remove('occ-chip-active');
  } else {
    selectedOccasions.add(val);
    chip.classList.add('occ-chip-active');
  }

  occasionCustom.style.display = selectedOccasions.has('other') ? 'block' : 'none';
  if (!selectedOccasions.has('other')) occasionCustom.value = '';
});

function occasionValue() {
  const parts = [...selectedOccasions]
    .map(v => v === 'other' ? occasionCustom.value.trim() : v)
    .filter(Boolean);
  return parts.join(', ');
}

function autoplanName() {
  const count = mealCountInput.value;
  const occ = occasionValue() || 'Meals';
  const date = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${count} ${occ} · ${date}`;
}

// --- Generate ---
plannerForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  await runGenerate();
});

regenerateBtn.addEventListener('click', () => runGenerate());

async function runGenerate() {
  const mealCount = Number(mealCountInput.value);
  const occasion = occasionValue();
  const prepTime = prepTimeSelect.value;

  generateBtn.disabled = true;
  plannerStatus.className = 'status-message loading';
  plannerStatus.innerHTML = '<span class="spinner"></span>JeTeR is building your meal plan…';
  planResults.style.display = 'none';

  try {
    generatedPlan = await api('POST', '/api/meal-plans/suggest', { mealCount, occasion, prepTime });
    plannerStatus.className = 'status-message';
    plannerStatus.innerHTML = '';
    renderResults(generatedPlan);
    savePlanBtn.disabled = false;
    planNameInput.value = autoplanName();
    saveStatus.innerHTML = '';
  } catch (err) {
    plannerStatus.className = 'status-message error';
    plannerStatus.textContent = err.message;
  } finally {
    generateBtn.disabled = false;
  }
}

// --- Render results ---
function renderResults(plan) {
  mealCards.innerHTML = plan.meals.map(meal => {
    const thumbSrc = meal.thumbnail;
    const thumbEl = thumbSrc
      ? `<img class="meal-card-thumb" src="${escHtml(thumbSrc)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'">`
      + `<div class="meal-card-thumb-placeholder" style="display:none">🍽️</div>`
      : `<div class="meal-card-thumb-placeholder">🍽️</div>`;

    return `
      <div class="meal-card">
        ${thumbEl}
        <div class="meal-card-body">
          <div class="meal-card-slot">${escHtml(meal.slot)}</div>
          <div class="meal-card-title">${escHtml(meal.recipe_title)}</div>
          <div class="meal-card-reason">${escHtml(meal.reason)}</div>
          <div class="meal-card-meta">
            <span>⏱ ${escHtml(meal.estimated_time)}</span>
            <a href="#" class="meal-view-link" data-recipe-id="${meal.recipe_id}">View Recipe →</a>
          </div>
        </div>
      </div>
    `;
  }).join('');

  if (plan.notes) {
    planNotesEl.textContent = plan.notes;
    planNotesEl.style.display = 'block';
  } else {
    planNotesEl.style.display = 'none';
  }

  planResults.style.display = 'block';
  planResults.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Recipe links on the generated meal cards
mealCards.addEventListener('click', (e) => {
  const link = e.target.closest('.meal-view-link');
  if (!link) return;
  e.preventDefault();
  openRecipeModal(Number(link.dataset.recipeId));
});

// --- Save plan ---
savePlanBtn.addEventListener('click', async () => {
  if (!generatedPlan) return;
  const name = planNameInput.value.trim();
  if (!name) { saveStatus.className = 'status-message error'; saveStatus.textContent = 'Please enter a plan name.'; return; }

  savePlanBtn.disabled = true;
  saveStatus.className = 'status-message loading';
  saveStatus.innerHTML = '<span class="spinner"></span>Saving…';

  try {
    await api('POST', '/api/meal-plans', {
      name,
      meal_count: generatedPlan.meals.length,
      occasion: occasionValue() || null,
      prep_time: prepTimeSelect.value || null,
      meals: generatedPlan.meals,
      notes: generatedPlan.notes || null,
    });
    saveStatus.className = 'status-message success';
    saveStatus.textContent = 'Plan saved!';
    // Save stays disabled until another plan is generated
    await loadSavedPlans();
  } catch (err) {
    saveStatus.className = 'status-message error';
    saveStatus.textContent = err.message;
    savePlanBtn.disabled = false;
  }
});

// Cache of fully-loaded plan details (id → plan object with meals array)
const loadedPlans = new Map();

// --- Load saved plans ---
async function loadSavedPlans() {
  const plans = await api('GET', '/api/meal-plans');
  loadedPlans.clear();
  renderSavedPlans(plans);
}

function renderSavedPlans(plans) {
  if (plans.length === 0) {
    savedPlansSection.style.display = 'none';
    noSavedPlans.style.display = 'block';
    return;
  }
  noSavedPlans.style.display = 'none';
  savedPlansSection.style.display = 'block';

  savedPlansGrid.innerHTML = plans.map(plan => {
    const meta = [
      plan.meal_count + ' meal' + (plan.meal_count !== 1 ? 's' : ''),
      plan.occasion || null,
      plan.prep_time || null,
      formatDate(plan.created_at),
    ].filter(Boolean).join(' · ');

    return `
      <div class="plan-card" data-id="${plan.id}">
        <div class="plan-card-name">${escHtml(plan.name)}</div>
        <div class="plan-card-meta">${escHtml(meta)}</div>
        <div class="plan-card-actions">
          <button class="btn btn-ghost btn-sm view-plan-btn" data-id="${plan.id}">View</button>
          <button class="btn btn-secondary btn-sm saved-grocery-btn" data-id="${plan.id}">🛒 Grocery List</button>
          <button class="btn btn-ghost btn-sm delete-plan-btn" data-id="${plan.id}" style="color:var(--danger)">Delete</button>
        </div>
        <div class="plan-card-meals" id="plan-meals-${plan.id}" style="display:none"></div>
      </div>
    `;
  }).join('');
}

async function fetchAndCachePlan(id) {
  if (!loadedPlans.has(id)) {
    const plan = await api('GET', `/api/meal-plans/${id}`);
    loadedPlans.set(id, plan);
  }
  return loadedPlans.get(id);
}

// View / delete / grocery delegation on saved plans
savedPlansGrid.addEventListener('click', async (e) => {
  const viewBtn = e.target.closest('.view-plan-btn');
  const deleteBtn = e.target.closest('.delete-plan-btn');
  const groceryBtn = e.target.closest('.saved-grocery-btn');

  if (viewBtn) {
    const id = Number(viewBtn.dataset.id);
    const mealsEl = document.getElementById(`plan-meals-${id}`);
    if (mealsEl.style.display !== 'none') {
      mealsEl.style.display = 'none';
      viewBtn.textContent = 'View';
      return;
    }
    try {
      const plan = await fetchAndCachePlan(id);
      mealsEl.innerHTML = plan.meals.map(m => `
        <div class="plan-card-meal-row">
          <span class="plan-card-meal-slot">${escHtml(m.slot)}</span>
          <button class="plan-card-meal-link" data-recipe-id="${m.recipe_id}">${escHtml(m.recipe_title)} →</button>
        </div>
      `).join('');
      if (plan.notes) mealsEl.innerHTML += `<div style="font-size:0.8rem;color:var(--text-muted);margin-top:0.5rem">${escHtml(plan.notes)}</div>`;
      mealsEl.style.display = 'block';
      viewBtn.textContent = 'Hide';
    } catch (err) {
      alert('Failed to load plan: ' + err.message);
    }
  }

  if (groceryBtn) {
    const id = Number(groceryBtn.dataset.id);
    groceryModalBody.innerHTML = '<div style="text-align:center;padding:3rem"><span class="spinner"></span> JeTeR is building your grocery list…</div>';
    groceryModal.style.display = 'flex';
    document.body.style.overflow = 'hidden';
    try {
      const plan = await fetchAndCachePlan(id);
      const ids = plan.meals.map(m => m.recipe_id).filter(Boolean);
      const result = await api('POST', '/api/grocery-list', { ids });
      groceryModalBody.innerHTML = buildGroceryHTML(result, plan.meals);
    } catch (err) {
      groceryModalBody.innerHTML = `<p style="color:var(--danger)">${escHtml(err.message)}</p>`;
    }
  }

  if (deleteBtn) {
    const id = Number(deleteBtn.dataset.id);
    if (!confirm('Delete this plan?')) return;
    try {
      await api('DELETE', `/api/meal-plans/${id}`);
      await loadSavedPlans();
    } catch (err) {
      alert('Failed to delete: ' + err.message);
    }
  }
});

// Recipe link clicks inside expanded saved plan rows
savedPlansGrid.addEventListener('click', (e) => {
  const btn = e.target.closest('.plan-card-meal-link');
  if (btn && btn.dataset.recipeId) openRecipeModal(Number(btn.dataset.recipeId));
});

// --- Recipe detail modal ---
async function openRecipeModal(id) {
  recipeModalBody.innerHTML = '<div style="text-align:center;padding:2rem"><span class="spinner"></span> Loading…</div>';
  recipeModal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
  try {
    const r = await api('GET', `/api/recipes/${id}`);
    recipeModalBody.innerHTML = buildRecipeDetailHTML(r);
  } catch (err) {
    recipeModalBody.innerHTML = `<p style="color:var(--danger)">${escHtml(err.message)}</p>`;
  }
}

function buildRecipeDetailHTML(r) {
  const thumb = r.thumbnail ? `<img class="recipe-detail-thumb" src="${escHtml(r.thumbnail)}" alt="" onerror="this.style.display='none'" />` : '';
  const source = r.source_url ? `<div class="recipe-source">Source: <a href="${escHtml(r.source_url)}" target="_blank" rel="noopener">${escHtml(r.source_url)}</a></div>` : '';
  const summary = r.summary ? `<div class="recipe-summary">${escHtml(r.summary)}</div>` : '';
  const catChips = (r.categories || []).map(c => `<span class="chip chip-detail">${escHtml(c)}</span>`).join('');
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

function closeRecipeModal() {
  recipeModal.style.display = 'none';
  document.body.style.overflow = '';
}

recipeModalClose.addEventListener('click', closeRecipeModal);
recipeModalBackdrop.addEventListener('click', closeRecipeModal);

// --- Grocery list ---
groceryListBtn.addEventListener('click', async () => {
  if (!generatedPlan) return;
  const ids = generatedPlan.meals.map(m => m.recipe_id).filter(Boolean);
  if (ids.length === 0) return;

  groceryModalBody.innerHTML = '<div style="text-align:center;padding:3rem"><span class="spinner"></span> JeTeR is building your grocery list…</div>';
  groceryModal.style.display = 'flex';
  document.body.style.overflow = 'hidden';

  try {
    const result = await api('POST', '/api/grocery-list', { ids });
    groceryModalBody.innerHTML = buildGroceryHTML(result, generatedPlan.meals);
  } catch (err) {
    groceryModalBody.innerHTML = `<p style="color:var(--danger)">${escHtml(err.message)}</p>`;
  }
});

function buildGroceryHTML(data, meals) {
  const titles = meals.map(m => escHtml(m.recipe_title)).join(', ');
  const categoriesHTML = data.categories.map(cat => `
    <div class="grocery-category">
      <h3>${escHtml(cat.name)}</h3>
      <ul>${cat.items.map(item => `<li>${escHtml(item)}</li>`).join('')}</ul>
    </div>
  `).join('');

  return `
    <div class="grocery-header">
      <h2>Grocery List</h2>
      <p>${titles}</p>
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
groceryModalBackdrop.addEventListener('click', closeGroceryModal);
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeGroceryModal(); closeRecipeModal(); } });

// --- Mode toggle ---
function setMode(mode) {
  activeMode = mode;
  const isPlan = mode === 'plan';

  tabMealPlan.classList.toggle('planner-mode-tab-active', isPlan);
  tabMealPlan.setAttribute('aria-selected', String(isPlan));
  tabWhatCanIMake.classList.toggle('planner-mode-tab-active', !isPlan);
  tabWhatCanIMake.setAttribute('aria-selected', String(!isPlan));

  plannerForm.style.display = isPlan ? '' : 'none';
  planResults.style.display = isPlan && generatedPlan ? '' : 'none';
  ingredientModePanel.style.display = isPlan ? 'none' : '';
  ingredientResults.style.display = 'none';
}

tabMealPlan.addEventListener('click', () => setMode('plan'));
tabWhatCanIMake.addEventListener('click', () => setMode('ingredients'));

// --- What Can I Make ---
ingredientSearchBtn.addEventListener('click', async () => {
  const raw = ingredientInput.value.trim();
  if (!raw) return;

  const ingredients = raw
    .split(/[\n,]+/)
    .map(s => s.trim())
    .filter(Boolean);

  if (ingredients.length === 0) return;

  ingredientSearchBtn.disabled = true;
  ingredientStatus.className = 'status-message loading';
  ingredientStatus.innerHTML = '<span class="spinner"></span>JeTeR is checking your pantry…';
  ingredientResults.style.display = 'none';

  try {
    const result = await api('POST', '/api/recipes/suggest-from-ingredients', { ingredients });
    ingredientStatus.className = 'status-message';
    ingredientStatus.innerHTML = '';
    renderIngredientMatches(result.matches || []);
  } catch (err) {
    ingredientStatus.className = 'status-message error';
    ingredientStatus.textContent = err.message;
  } finally {
    ingredientSearchBtn.disabled = false;
  }
});

function renderIngredientMatches(matches) {
  if (matches.length === 0) {
    ingredientMatchCards.innerHTML = '<p style="color:var(--text-muted);padding:1rem 0">No matching recipes found. Try adding more ingredients or import more recipes.</p>';
    ingredientResults.style.display = 'block';
    return;
  }

  const canMake = matches.filter(m => m.can_make);
  const canAlmost = matches.filter(m => !m.can_make);

  let html = '';

  if (canMake.length) {
    html += `<div style="font-size:0.78rem;font-weight:700;text-transform:uppercase;letter-spacing:0.07em;color:var(--primary);margin-bottom:0.5rem">Ready to cook (${canMake.length})</div>`;
    html += canMake.map(m => buildMatchCard(m)).join('');
  }

  if (canAlmost.length) {
    const label = canMake.length ? 'Almost there' : 'Mostly there — missing a few things';
    html += `<div style="${canMake.length ? 'margin-top:1rem;' : ''}font-size:0.78rem;font-weight:700;text-transform:uppercase;letter-spacing:0.07em;color:var(--text-muted);margin-bottom:0.5rem">${label} (${canAlmost.length})</div>`;
    html += canAlmost.map(m => buildMatchCard(m)).join('');
  }

  ingredientMatchCards.innerHTML = html;
  ingredientResults.style.display = 'block';

  ingredientMatchCards.querySelectorAll('.ingredient-match-title-btn').forEach(btn => {
    btn.addEventListener('click', () => openRecipeModal(Number(btn.dataset.recipeId)));
  });
}

function buildMatchCard(m) {
  const statusIcon = m.can_make ? '✓' : '~';
  const missingHTML = m.missing && m.missing.length
    ? `<div class="ingredient-match-missing">${m.missing.map(i => `<span class="missing-tag">${escHtml(i)}</span>`).join('')}</div>`
    : '';
  return `
    <div class="ingredient-match-card${m.can_make ? ' can-make' : ''}">
      <div class="ingredient-match-status">${statusIcon}</div>
      <div class="ingredient-match-body">
        <div class="ingredient-match-title">
          <button class="ingredient-match-title-btn" data-recipe-id="${m.recipe_id}" style="background:none;border:none;padding:0;font:inherit;font-weight:700;cursor:pointer;color:var(--text);text-align:left;transition:color 0.15s">${escHtml(m.recipe_title)}</button>
        </div>
        <div class="ingredient-match-note">${escHtml(m.note)}</div>
        ${missingHTML}
      </div>
    </div>`;
}

// --- Init ---
loadSavedPlans();
