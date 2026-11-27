const discoverForm = document.getElementById('discoverForm');
const discoverInput = document.getElementById('discoverInput');
const discoverBtn = document.getElementById('discoverBtn');
const discoverStatus = document.getElementById('discoverStatus');
const discoverResults = document.getElementById('discoverResults');
const discoverModal = document.getElementById('discoverModal');
const discoverModalClose = document.getElementById('discoverModalClose');
const discoverModalBackdrop = document.getElementById('discoverModalBackdrop');
const discoverModalBody = document.getElementById('discoverModalBody');

const DIFFICULTY_CLASS = { Easy: 'difficulty-easy', Medium: 'difficulty-medium', Hard: 'difficulty-hard' };

let pendingImport = null;
let skeletonsFilled = 0;

function escHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function setStatus(msg, type = '') {
  discoverStatus.textContent = msg;
  discoverStatus.className = 'status-message' + (type ? ' ' + type : '');
}

// --- Skeleton cards ---
function renderSkeletons(count) {
  discoverResults.innerHTML = '';
  discoverResults.style.display = 'block';
  skeletonsFilled = 0;
  for (let i = 0; i < count; i++) {
    const card = document.createElement('div');
    card.className = 'discover-card discover-skeleton';
    card.innerHTML = `
      <div class="discover-card-thumb-wrap skel-block"></div>
      <div class="discover-card-body">
        <div class="discover-card-top">
          <div class="skel-block skel-title"></div>
          <div class="skel-block skel-btn"></div>
        </div>
        <div class="skel-block skel-line"></div>
        <div class="skel-block skel-line skel-short"></div>
        <div class="skel-block skel-pills"></div>
        <div class="skel-block skel-meta"></div>
      </div>
    `;
    discoverResults.appendChild(card);
  }
}

// --- Individual card creation ---
function createRecipeCard(recipe, idx) {
  const card = document.createElement('div');
  card.className = 'discover-card';

  const ingredientPills = (recipe.main_ingredients || [])
    .map(i => `<span class="discover-ingredient">${escHtml(i)}</span>`)
    .join('');
  const diffClass = DIFFICULTY_CLASS[recipe.difficulty] || '';

  card.innerHTML = `
    <div class="discover-card-thumb-wrap">
      <div class="discover-card-placeholder">🍽️</div>
      <img class="discover-card-img" style="display:none" alt="" />
    </div>
    <div class="discover-card-body">
      <div class="discover-card-top">
        <h3 class="discover-card-title">${escHtml(recipe.title)}</h3>
        <button class="btn btn-primary discover-import-btn">Import</button>
      </div>
      <p class="discover-card-summary">${escHtml(recipe.summary)}</p>
      ${ingredientPills ? `<div class="discover-ingredients">${ingredientPills}</div>` : ''}
      <div class="discover-meta">
        ${recipe.prep_time ? `<span class="discover-meta-item">⏱ <strong>Prep:</strong> ${escHtml(recipe.prep_time)}</span>` : ''}
        ${recipe.cook_time ? `<span class="discover-meta-item">🍳 <strong>Cook:</strong> ${escHtml(recipe.cook_time)}</span>` : ''}
        ${recipe.difficulty ? `<span class="discover-meta-item discover-difficulty ${diffClass}">● ${escHtml(recipe.difficulty)}</span>` : ''}
        <a class="discover-source-link" href="${escHtml(recipe.url)}" target="_blank" rel="noopener">View original ↗</a>
      </div>
      <div class="discover-import-status"></div>
    </div>
  `;

  const importBtn = card.querySelector('.discover-import-btn');
  const statusEl = card.querySelector('.discover-import-status');
  importBtn.addEventListener('click', () => startImport(recipe, importBtn, statusEl));

  return card;
}

function replaceNextSkeleton(recipe) {
  const skeleton = discoverResults.querySelector('.discover-skeleton');
  if (skeleton) {
    const card = createRecipeCard(recipe, skeletonsFilled);
    skeleton.replaceWith(card);
    loadThumbnail(recipe, card);
  }
  skeletonsFilled++;
}

// --- Thumbnail lazy loading (per card) ---
const imageLoads = (src) => new Promise(resolve => {
  const probe = new Image();
  probe.onload = () => resolve(true);
  probe.onerror = () => resolve(false);
  probe.src = src;
});

// Shows the first candidate picture that actually loads
async function loadThumbnail(recipe, card) {
  try {
    const params = new URLSearchParams({ url: recipe.url, title: recipe.title });
    const res = await fetch(`/api/thumbnail?${params}`);
    const { images = [] } = await res.json();
    for (const { url, source } of images) {
      const loaded = await imageLoads(url);
      if (!card.isConnected) return; // a newer search replaced this card
      if (!loaded) continue;

      const img = card.querySelector('.discover-card-img');
      img.src = url;
      img.style.display = 'block';
      card.querySelector('.discover-card-placeholder').style.display = 'none';
      if (source === 'stock') {
        const credit = document.createElement('span');
        credit.className = 'discover-card-credit';
        credit.textContent = 'Stock photo · Pixabay';
        card.querySelector('.discover-card-thumb-wrap').appendChild(credit);
      }
      return;
    }
  } catch { /* the placeholder stays */ }
}

// --- Import: step 1 preview then show modal ---
async function startImport(recipe, btn, statusEl) {
  btn.disabled = true;
  btn.textContent = 'Loading…';
  statusEl.textContent = '';
  statusEl.className = 'discover-import-status';

  try {
    const res = await fetch('/api/recipes/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: recipe.url }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to fetch recipe');

    pendingImport = {
      recipe: data.recipe,
      categories: [...(data.recipe.categories || [])],
      existingCategories: data.existingCategories || [],
      btn,
      statusEl,
    };

    btn.textContent = 'Review…';
    showReviewModal();
  } catch (err) {
    btn.disabled = false;
    btn.textContent = 'Import';
    statusEl.textContent = err.message;
    statusEl.className = 'discover-import-status error';
  }
}

// --- Review modal ---
function showReviewModal() {
  renderModalBody();
  discoverModal.style.display = 'flex';
}

function renderModalBody() {
  const { recipe, categories, existingCategories } = pendingImport;

  const thumbHtml = recipe.thumbnail
    ? `<img src="${escHtml(recipe.thumbnail)}" style="width:100%;max-height:220px;object-fit:cover;border-radius:8px;margin-bottom:1rem;" />`
    : '';

  const ingredientRows = (recipe.ingredients || []).map(ing => {
    const qty = [ing.quantity, ing.unit].filter(Boolean).join(' ');
    return `<li><span class="review-ing-qty">${escHtml(qty)}</span><span>${escHtml(ing.name)}</span></li>`;
  }).join('');

  const selectedChips = categories.map((cat, i) =>
    `<span class="chip chip-selected">${escHtml(cat)}<button class="chip-remove" data-index="${i}" title="Remove">×</button></span>`
  ).join('');

  const addableChips = existingCategories
    .filter(c => !categories.includes(c))
    .map(c => `<span class="chip chip-add" data-cat="${escHtml(c)}">${escHtml(c)}</span>`)
    .join('');

  discoverModalBody.innerHTML = `
    ${thumbHtml}
    <div class="review-header">
      <div class="review-meta" style="flex:1">
        <div class="review-label">Title <span class="review-hint">— edit if needed</span></div>
        <input id="dmTitle" class="review-title-input" type="text" value="${escHtml(recipe.title)}" />
      </div>
    </div>

    <div class="review-section">
      <div class="review-label">Summary <span class="review-hint">— edit if needed</span></div>
      <textarea id="dmSummary" class="review-summary-input" rows="3">${escHtml(recipe.summary || '')}</textarea>
    </div>

    <details class="review-section">
      <summary class="review-toggle">Ingredients <span class="review-hint">— expand to check</span></summary>
      <ul class="review-ingredients-list">${ingredientRows || '<li style="padding:0.4rem 0.75rem;color:var(--text-muted);font-size:0.83rem;">No ingredients extracted yet</li>'}</ul>
    </details>

    <div class="review-section">
      <div class="review-label">Categories <span class="review-hint">— click to remove</span></div>
      <div id="dmChips" class="chip-group">${selectedChips || '<span style="color:var(--text-muted);font-size:0.85rem;">No categories yet</span>'}</div>
      ${addableChips ? `
        <div class="review-add-row">
          <div class="review-existing-label">Add from existing:</div>
          <div id="dmExisting" class="chip-group chip-group-sm">${addableChips}</div>
        </div>` : ''}
      <div class="review-custom-row">
        <input id="dmCustomInput" type="text" class="custom-cat-input" placeholder="New category…" />
        <button id="dmCustomAdd" class="btn btn-ghost btn-sm">Add</button>
      </div>
    </div>

    <div class="review-actions">
      <button id="dmSave" class="btn btn-primary">Save Recipe</button>
      <button id="dmCancel" class="btn btn-ghost">Cancel</button>
    </div>
    <div id="dmStatus" class="status-message" style="margin-top:0.5rem;"></div>
  `;

  discoverModalBody.querySelectorAll('.chip-remove').forEach(btn => {
    btn.addEventListener('click', () => {
      pendingImport.categories.splice(Number(btn.dataset.index), 1);
      renderModalBody();
    });
  });

  discoverModalBody.querySelectorAll('.chip-add').forEach(chip => {
    chip.addEventListener('click', () => {
      pendingImport.categories.push(chip.dataset.cat);
      renderModalBody();
    });
  });

  document.getElementById('dmCustomAdd').addEventListener('click', addCustomCategory);
  document.getElementById('dmCustomInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); addCustomCategory(); }
  });
  document.getElementById('dmSave').addEventListener('click', saveRecipe);
  document.getElementById('dmCancel').addEventListener('click', closeModal);
}

function addCustomCategory() {
  const input = document.getElementById('dmCustomInput');
  const val = input.value.trim();
  if (val && !pendingImport.categories.includes(val)) {
    pendingImport.categories.push(val);
    renderModalBody();
  }
}

async function saveRecipe() {
  // Apply any title/summary edits before saving
  const titleVal = document.getElementById('dmTitle')?.value.trim();
  const summaryVal = document.getElementById('dmSummary')?.value.trim();
  if (titleVal) pendingImport.recipe.title = titleVal;
  if (summaryVal !== undefined) pendingImport.recipe.summary = summaryVal;

  const saveBtn = document.getElementById('dmSave');
  const dmStatus = document.getElementById('dmStatus');
  saveBtn.disabled = true;
  saveBtn.textContent = 'Saving…';

  try {
    const res = await fetch('/api/recipes/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipe: pendingImport.recipe, categories: pendingImport.categories }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Failed to save recipe');

    const { btn, statusEl } = pendingImport;
    pendingImport = null; // so closeModal() doesn't reset the button
    closeModal();
    btn.textContent = '✓ Saved';
    btn.classList.replace('btn-primary', 'btn-ghost');
    statusEl.textContent = 'Added to your recipes';
    statusEl.className = 'discover-import-status success';
  } catch (err) {
    dmStatus.textContent = err.message;
    dmStatus.className = 'status-message error';
    saveBtn.disabled = false;
    saveBtn.textContent = 'Save Recipe';
  }
}

function closeModal() {
  discoverModal.style.display = 'none';
  discoverModalBody.innerHTML = '';
  if (pendingImport) {
    pendingImport.btn.disabled = false;
    pendingImport.btn.textContent = 'Import';
    pendingImport = null;
  }
}

discoverModalClose.addEventListener('click', closeModal);
discoverModalBackdrop.addEventListener('click', closeModal);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

// --- Search with SSE streaming ---
discoverForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const query = discoverInput.value.trim();
  if (!query) return;

  discoverBtn.disabled = true;
  setStatus('JeTeR is searching…', 'loading');
  renderSkeletons(5);

  try {
    const res = await fetch('/api/discover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    });

    if (!res.ok) {
      const data = await res.json();
      throw new Error(data.error || 'Search failed');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';
    let recipesReceived = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      sseBuffer += decoder.decode(value, { stream: true });
      const lines = sseBuffer.split('\n');
      sseBuffer = lines.pop();

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        try {
          const data = JSON.parse(line.slice(6));
          if (data.recipe) {
            replaceNextSkeleton(data.recipe);
            recipesReceived++;
            if (recipesReceived === 1) setStatus(''); // Clear spinner after first result
          } else if (data.error) {
            setStatus(data.error, 'error');
            discoverResults.querySelectorAll('.discover-skeleton').forEach(s => s.remove());
          }
        } catch { /* partial line, wait for more */ }
      }
    }

    // Remove any unfilled skeletons if fewer than 5 recipes came back
    discoverResults.querySelectorAll('.discover-skeleton').forEach(s => s.remove());
    if (recipesReceived === 0) {
      setStatus('No recipes found. Try a different search.', 'error');
      discoverResults.style.display = 'none';
    }
  } catch (err) {
    setStatus(err.message, 'error');
    discoverResults.innerHTML = '';
    discoverResults.style.display = 'none';
  } finally {
    discoverBtn.disabled = false;
  }
});
