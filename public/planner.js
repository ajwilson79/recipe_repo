// State
let generatedPlan = null;

// DOM refs
const plannerForm = document.getElementById('plannerForm');
const mealCountInput = document.getElementById('mealCount');
const occasionSelect = document.getElementById('occasionSelect');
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
const saveStatus = document.getElementById('saveStatus');
const savedPlansSection = document.getElementById('savedPlansSection');
const noSavedPlans = document.getElementById('noSavedPlans');
const savedPlansGrid = document.getElementById('savedPlansGrid');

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

function occasionValue() {
  return occasionSelect.value === 'other' ? occasionCustom.value.trim() : occasionSelect.value;
}

function autoplanName() {
  const count = mealCountInput.value;
  const occ = occasionValue() || 'Meals';
  const date = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `${count} ${occ} · ${date}`;
}

// Show/hide custom occasion input
occasionSelect.addEventListener('change', () => {
  occasionCustom.style.display = occasionSelect.value === 'other' ? 'block' : 'none';
});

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
  plannerStatus.innerHTML = '<span class="spinner"></span>Claude is building your meal plan…';
  planResults.style.display = 'none';

  try {
    generatedPlan = await api('POST', '/api/meal-plans/suggest', { mealCount, occasion, prepTime });
    plannerStatus.className = 'status-message';
    plannerStatus.innerHTML = '';
    renderResults(generatedPlan);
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

    const viewLink = `/?q=${encodeURIComponent(meal.recipe_title)}`;

    return `
      <div class="meal-card">
        ${thumbEl}
        <div class="meal-card-body">
          <div class="meal-card-slot">${escHtml(meal.slot)}</div>
          <div class="meal-card-title">${escHtml(meal.recipe_title)}</div>
          <div class="meal-card-reason">${escHtml(meal.reason)}</div>
          <div class="meal-card-meta">
            <span>⏱ ${escHtml(meal.estimated_time)}</span>
            <a href="${viewLink}">View Recipe →</a>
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
    generatedPlan = null;
    await loadSavedPlans();
  } catch (err) {
    saveStatus.className = 'status-message error';
    saveStatus.textContent = err.message;
  } finally {
    savePlanBtn.disabled = false;
  }
});

// --- Load saved plans ---
async function loadSavedPlans() {
  const plans = await api('GET', '/api/meal-plans');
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
          <button class="btn btn-ghost btn-sm delete-plan-btn" data-id="${plan.id}" style="color:var(--danger)">Delete</button>
        </div>
        <div class="plan-card-meals" id="plan-meals-${plan.id}" style="display:none"></div>
      </div>
    `;
  }).join('');
}

// View / delete plan delegation
savedPlansGrid.addEventListener('click', async (e) => {
  const viewBtn = e.target.closest('.view-plan-btn');
  const deleteBtn = e.target.closest('.delete-plan-btn');

  if (viewBtn) {
    const id = Number(viewBtn.dataset.id);
    const mealsEl = document.getElementById(`plan-meals-${id}`);
    if (mealsEl.style.display !== 'none') {
      mealsEl.style.display = 'none';
      viewBtn.textContent = 'View';
      return;
    }
    try {
      const plan = await api('GET', `/api/meal-plans/${id}`);  // We'll add this endpoint
      mealsEl.innerHTML = plan.meals.map(m => `
        <div class="plan-card-meal-row">
          <span class="plan-card-meal-slot">${escHtml(m.slot)}</span>
          <span>${escHtml(m.recipe_title)}</span>
        </div>
      `).join('');
      if (plan.notes) mealsEl.innerHTML += `<div style="font-size:0.8rem;color:var(--text-muted);margin-top:0.5rem">${escHtml(plan.notes)}</div>`;
      mealsEl.style.display = 'block';
      viewBtn.textContent = 'Hide';
    } catch (err) {
      alert('Failed to load plan: ' + err.message);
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

// --- Init ---
loadSavedPlans();
