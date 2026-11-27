require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const db = require('./db');
const { buildItems, mergeAddition, leftoverSources, existingSources, ADDED_BY_YOU } = require('./public/list-core');
const Scale = require('./public/scale');
const { version } = require('./package.json');
const { fetchPageContent, closeBrowser, parseIngredient, decodeHtmlEntities } = require('./scraper');
const { IMAGE_EXTENSIONS, isPixabayUrl, saveImageCopy, searchPixabay, cardImages } = require('./thumbnails');
const { isBlockedUrlError } = require('./url-guard');
const { extractRecipe, extractRecipeFromImage, suggestCategories, generateMealPlan, generateGroceryList, discoverRecipesStreaming, suggestFromIngredients, estimateNutrition, searchWebForImages } = require('./claude');

const app = express();
const PORT = process.env.PORT || 3000;

// Uploaded photos live beside the database so they survive container updates
const UPLOADS_DIR = process.env.DATA_DIR
  ? path.join(process.env.DATA_DIR, 'uploads')
  : path.join(__dirname, 'public', 'uploads');

app.use(express.json({ limit: '10mb' }));
// Falls through to public/ for images that are not in UPLOADS_DIR
app.use('/uploads', express.static(UPLOADS_DIR));
app.use(express.static(path.join(__dirname, 'public')));

// Preview a recipe URL — scrapes and extracts but does NOT save
app.post('/api/recipes/preview', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'URL is required' });

  const existing = db.getRecipeBySourceUrl(url);
  if (existing) {
    return res.status(409).json({ error: `You already saved this recipe as "${existing.title}"`, existingId: existing.id });
  }

  try {
    const { text, thumbnail, structuredRecipe } = await fetchPageContent(url);
    const recipeData = structuredRecipe || await extractRecipe(text, url);

    // JSON-LD recipes won't have categories; get them via a lightweight call
    if (!recipeData.categories || recipeData.categories.length === 0) {
      recipeData.categories = await suggestCategories(recipeData.title, recipeData.summary, recipeData.ingredients);
    }

    res.json({
      recipe: { ...recipeData, thumbnail, source_url: url },
      existingCategories: db.getAllCategories(),
    });
  } catch (err) {
    console.error('Preview error:', err.message);
    res.status(isBlockedUrlError(err) ? 400 : 500).json({ error: err.message || 'Failed to fetch recipe' });
  }
});

// Preview a recipe from an uploaded image — extracts but does NOT save
app.post('/api/recipes/preview-image', async (req, res) => {
  const { imageData, mediaType } = req.body;
  if (!imageData || !mediaType) return res.status(400).json({ error: 'Image data is required' });

  const SUPPORTED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  if (!SUPPORTED.includes(mediaType)) {
    return res.status(400).json({ error: 'Unsupported image type. Use JPEG, PNG, WebP, or GIF.' });
  }

  try {
    const recipeData = await extractRecipeFromImage(imageData, mediaType);

    if (!recipeData.categories || recipeData.categories.length === 0) {
      recipeData.categories = await suggestCategories(recipeData.title, recipeData.summary, recipeData.ingredients);
    }

    res.json({
      recipe: { ...recipeData, source_url: null },
      existingCategories: db.getAllCategories(),
    });
  } catch (err) {
    console.error('Image preview error:', err.message);
    res.status(500).json({ error: err.message || 'Failed to extract recipe from image' });
  }
});

// Save a previewed recipe with user-confirmed categories
app.post('/api/recipes/import', async (req, res) => {
  const { recipe, categories = [] } = req.body;
  if (!recipe) return res.status(400).json({ error: 'Recipe data is required' });

  try {
    const id = db.insertRecipe({ ...recipe, categories });
    res.json({ recipe: db.getRecipeById(id) });
  } catch (err) {
    console.error('Import error:', err.message);
    res.status(500).json({ error: err.message || 'Failed to save recipe' });
  }
});

// Get all recipes with optional ?q=, ?sort=, ?category=
app.get('/api/recipes', (req, res) => {
  const { q = '', sort = 'newest', category = '' } = req.query;
  res.json(db.getAllRecipes({ query: q, sort, category }));
});

// Suggest recipes based on available ingredients — must be before /:id routes
app.post('/api/recipes/suggest-from-ingredients', async (req, res) => {
  const { ingredients } = req.body;
  if (!Array.isArray(ingredients) || ingredients.length === 0) {
    return res.status(400).json({ error: 'An ingredients list is required' });
  }
  const recipes = db.getAllRecipes();
  if (recipes.length === 0) {
    return res.status(400).json({ error: 'No saved recipes to match against. Import some recipes first!' });
  }
  try {
    const result = await suggestFromIngredients(ingredients, recipes.slice(0, 80));
    res.json(result);
  } catch (err) {
    console.error('Suggest error:', err.message);
    res.status(500).json({ error: err.message || 'Failed to generate suggestions' });
  }
});

// Get a single recipe
app.get('/api/recipes/:id', (req, res) => {
  const recipe = db.getRecipeById(Number(req.params.id));
  if (!recipe) return res.status(404).json({ error: 'Recipe not found' });
  res.json(recipe);
});

// Update a recipe (edit)
app.put('/api/recipes/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!db.getRecipeById(id)) return res.status(404).json({ error: 'Recipe not found' });
  const { title, summary, ingredients, instructions, categories, servings, nutrition, notes } = req.body;
  // Ingredients may arrive as strings ("2 cups flour") or structured objects
  const parsedIngredients = (Array.isArray(ingredients) ? ingredients : []).map(i =>
    typeof i === 'string' ? parseIngredient(i) : i
  );
  db.updateRecipe(id, { title, summary, ingredients: parsedIngredients, instructions: instructions || [], categories, servings, nutrition, notes });
  res.json({ recipe: db.getRecipeById(id) });
});

// Find candidate images for a recipe from both web and stock sources
app.post('/api/recipes/:id/find-images', async (req, res) => {
  const recipe = db.getRecipeById(Number(req.params.id));
  if (!recipe) return res.status(404).json({ error: 'Recipe not found' });

  const [webResult, stockResult] = await Promise.allSettled([
    searchWebForImages(recipe.title),
    searchPixabay(recipe.title),
  ]);

  const webImages = (webResult.status === 'fulfilled' ? webResult.value : [])
    .map(url => ({ url, source: 'web' }));
  const stockImages = (stockResult.status === 'fulfilled' ? stockResult.value : [])
    .map(url => ({ url, source: 'stock' }));

  const seen = new Set();
  const images = [...webImages, ...stockImages].filter(({ url }) => {
    if (!url || seen.has(url)) return false;
    seen.add(url);
    return true;
  });

  res.json({ images });
});

// Save a chosen thumbnail URL to a recipe
app.patch('/api/recipes/:id/thumbnail', async (req, res) => {
  const id = Number(req.params.id);
  if (!db.getRecipeById(id)) return res.status(404).json({ error: 'Recipe not found' });
  let thumbnail = req.body.thumbnail || null;
  if (thumbnail && isPixabayUrl(thumbnail)) {
    try {
      thumbnail = await saveImageCopy(thumbnail, UPLOADS_DIR);
    } catch (err) {
      console.error('Photo copy error:', err.message);
      return res.status(502).json({ error: 'Could not save that stock photo. Search again or pick another.' });
    }
  }
  db.updateThumbnail(id, thumbnail);
  res.json(db.getRecipeById(id));
});

// Upload a photo from the user's device and use it as the thumbnail
app.post('/api/recipes/:id/upload-thumbnail', (req, res) => {
  const id = Number(req.params.id);
  if (!db.getRecipeById(id)) return res.status(404).json({ error: 'Recipe not found' });

  const { imageData, mediaType } = req.body;
  if (!imageData || !mediaType) return res.status(400).json({ error: 'Image data is required' });

  const ext = IMAGE_EXTENSIONS[mediaType];
  if (!ext) return res.status(400).json({ error: 'Unsupported image type. Use JPEG, PNG, WebP, or GIF.' });

  fs.mkdirSync(UPLOADS_DIR, { recursive: true });

  const filename = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, filename), Buffer.from(imageData, 'base64'));

  db.updateThumbnail(id, `/uploads/${filename}`);
  res.json(db.getRecipeById(id));
});

// Estimate nutrition with Claude Haiku and save to the recipe
app.post('/api/recipes/:id/estimate-nutrition', async (req, res) => {
  const id = Number(req.params.id);
  const recipe = db.getRecipeById(id);
  if (!recipe) return res.status(404).json({ error: 'Recipe not found' });
  try {
    const nutrition = await estimateNutrition(recipe.ingredients, recipe.servings);
    db.updateRecipe(id, { ...recipe, nutrition });
    res.json(db.getRecipeById(id));
  } catch (err) {
    console.error('Nutrition estimate error:', err.message);
    res.status(500).json({ error: err.message || 'Failed to estimate nutrition' });
  }
});

// Log cooking a recipe
app.post('/api/recipes/:id/cook', (req, res) => {
  const id = Number(req.params.id);
  if (!db.getRecipeById(id)) return res.status(404).json({ error: 'Recipe not found' });
  db.logCook(id);
  res.json(db.getRecipeById(id));
});

// Delete a recipe
app.delete('/api/recipes/:id', (req, res) => {
  db.deleteRecipe(Number(req.params.id));
  res.json({ ok: true });
});

// Export all recipes as JSON
app.get('/api/export', (req, res) => {
  const recipes = db.getAllForExport();
  res.setHeader('Content-Disposition', 'attachment; filename="recipes.json"');
  res.json(recipes);
});

// All unique categories across all recipes
app.get('/api/categories', (req, res) => {
  res.json(db.getAllCategories());
});

// Generate a meal plan suggestion (no save)
app.post('/api/meal-plans/suggest', async (req, res) => {
  const { mealCount, occasion, prepTime } = req.body;
  if (!mealCount || mealCount < 1) return res.status(400).json({ error: 'mealCount is required' });

  const allRecipes = db.getAllRecipes();
  if (allRecipes.length === 0) return res.status(400).json({ error: 'No saved recipes to plan from. Import some recipes first!' });

  // Cap at 80 to avoid token limits with very large libraries; prefer newer saves
  const recipes = allRecipes.slice(0, 80);

  try {
    const plan = await generateMealPlan(recipes, { mealCount, occasion, prepTime });
    // Keep only meals that point at a saved recipe, using its stored title
    plan.meals = plan.meals.flatMap(meal => {
      const recipe = db.getRecipeById(meal.recipe_id);
      return recipe ? [{ ...meal, recipe_title: recipe.title, thumbnail: recipe.thumbnail || null }] : [];
    });
    res.json(plan);
  } catch (err) {
    console.error('Meal plan error:', err.message);
    res.status(500).json({ error: err.message || 'Failed to generate meal plan' });
  }
});

// Save a meal plan
app.post('/api/meal-plans', (req, res) => {
  const { name, meal_count, occasion, prep_time, meals, notes } = req.body;
  if (!name || !meals) return res.status(400).json({ error: 'name and meals are required' });
  try {
    const id = db.insertMealPlan({ name, meal_count, occasion, prep_time, meals, notes });
    res.json({ id });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// List saved meal plans
app.get('/api/meal-plans', (req, res) => {
  res.json(db.getAllMealPlans());
});

// Get a single saved meal plan
app.get('/api/meal-plans/:id', (req, res) => {
  const plan = db.getMealPlanById(Number(req.params.id));
  if (!plan) return res.status(404).json({ error: 'Plan not found' });
  res.json(plan);
});

// Delete a saved meal plan
app.delete('/api/meal-plans/:id', (req, res) => {
  db.deleteMealPlan(Number(req.params.id));
  res.json({ ok: true });
});

// Candidate pictures for a discover result card
app.get('/api/thumbnail', async (req, res) => {
  const { url, title = '' } = req.query;
  if (!url) return res.status(400).json({ error: 'url is required' });
  try {
    res.json({ images: await cardImages(url, String(title)) });
  } catch (err) {
    if (isBlockedUrlError(err)) return res.status(400).json({ error: err.message });
    console.error('Thumbnail error:', err.message);
    res.json({ images: [] });
  }
});

// Discover recipes — streams results via SSE as each recipe is found
app.post('/api/discover', async (req, res) => {
  const { query } = req.body;
  if (!query || !query.trim()) return res.status(400).json({ error: 'A search query is required' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  });

  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

  // Stop the search, and its API cost, if the browser goes away
  const controller = new AbortController();
  res.on('close', () => controller.abort());

  try {
    await discoverRecipesStreaming(query.trim(), (recipe) => send({ recipe }), { signal: controller.signal });
    send({ done: true });
  } catch (err) {
    if (controller.signal.aborted) return;
    console.error('Discover error:', err.message);
    send({ error: err.message || 'Failed to discover recipes' });
  } finally {
    res.end();
  }
});

// Which build is running; the commit and date are set when the image is built
app.get('/api/version', (req, res) => {
  res.json({
    version,
    commit: process.env.APP_COMMIT || null,
    built: process.env.BUILD_DATE || null,
  });
});

// Used by the Docker health check
app.get('/api/health', (req, res) => {
  db.ping();
  res.json({ ok: true });
});

// --- The saved grocery list, shared by all devices ---

// What a device needs to know: the current list, or which one was cleared
const listState = () => ({ list: db.getList(), cleared: db.clearedListId() });
const listMoved = res => res.status(409).json({ error: 'The grocery list changed. Please try again.', ...listState() });
const newItemId = () => `i${crypto.randomUUID()}`;
const recipeNames = sources => [...new Set(sources.flatMap(s => s.from))].filter(name => name !== ADDED_BY_YOU);

app.get('/api/list', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(listState());
});

// Build a list from the chosen recipes.
//   mode 'new'  - a fresh list
//   mode 'keep' - a new list that includes the current list's leftovers
//   mode 'add'  - add to the current list, keeping what is checked
// `scales` gives batch sizes by recipe id, such as { "3": 2 }
app.post('/api/list', async (req, res) => {
  const { ids, mode = 'new', listId, scales } = req.body || {};
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'At least one recipe ID is required' });
  }
  if (!['new', 'keep', 'add'].includes(mode)) return res.status(400).json({ error: 'Unknown mode' });
  if (Object.values(scales || {}).some(factor => !Scale.FACTORS.includes(factor))) {
    return res.status(400).json({ error: 'Unknown batch size' });
  }

  try {
    const recipes = ids.map(id => db.getRecipeById(Number(id))).filter(Boolean);
    // Amounts are scaled here, so the AI only has to add them up
    const batches = recipes.map(recipe => {
      const factor = scales?.[recipe.id] ?? 1;
      return {
        name: factor === 1 ? recipe.title : `${recipe.title} (${Scale.label(factor)})`,
        ingredients: Scale.scaleIngredients(recipe.ingredients, factor),
      };
    });
    const recipeLines = batches.flatMap(batch => batch.ingredients.map(i => ({
      text: [i.quantity, i.unit, i.name].filter(Boolean).join(' '),
      from: [batch.name],
    })));
    if (recipeLines.length === 0) {
      return res.status(400).json({ error: 'No ingredients found for selected recipes' });
    }

    const current = db.getList();
    if (mode !== 'new' && (!current || current.id !== listId)) return listMoved(res);
    const carried = mode === 'keep' ? leftoverSources(current.items)
      : mode === 'add' ? existingSources(current.items)
      : [];
    const sources = [...carried, ...recipeLines];

    const { categories } = await generateGroceryList(sources.map(s => s.text));

    let list;
    if (mode === 'add') {
      // Merged with the list as it is now, which may have changed meanwhile
      list = db.updateList(listId, latest => ({
        titles: [...new Set([...latest.titles, ...batches.map(b => b.name)])],
        items: mergeAddition(latest.items, sources, categories, newItemId),
      }));
      if (!list) return listMoved(res);
    } else {
      list = db.replaceList({
        id: crypto.randomUUID(),
        titles: recipeNames(sources),
        items: buildItems(categories, sources, newItemId),
      });
    }
    res.json({ list, cleared: null });
  } catch (err) {
    console.error('Grocery list error:', err.message);
    res.status(500).json({ error: err.message || 'Failed to generate grocery list' });
  }
});

// Check, add or remove items. Sent again if a phone didn't hear back.
app.post('/api/list/changes', (req, res) => {
  const { listId, changes } = req.body || {};
  if (typeof listId !== 'string' || !Array.isArray(changes) || changes.length > 1000) {
    return res.status(400).json({ error: 'listId and a list of changes are required' });
  }
  if (!db.changeList(listId, changes)) return listMoved(res);
  res.json(listState());
});

app.post('/api/list/clear', (req, res) => {
  const { listId } = req.body || {};
  if (typeof listId !== 'string') return res.status(400).json({ error: 'listId is required' });
  if (!db.clearList(listId)) return listMoved(res);
  res.json(listState());
});

// Catch-all error handler — ensures Express errors (payload too large, bad JSON, etc.)
// always return JSON instead of Express's default HTML error page
app.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  res.status(status).json({ error: err.message || 'Server error' });
});

const server = app.listen(PORT, (err) => {
  if (err) throw err;
  console.log(`Just the Recipe running at http://localhost:${PORT}`);
  backfillCategories();
  cleanEntityText();
});

// Close everything cleanly when Docker or Ctrl+C stops the app
async function shutdown() {
  setTimeout(() => process.exit(1), 8000).unref(); // don't hang if something sticks
  server.close();
  server.closeAllConnections();
  await closeBrowser();
  db.close();
  process.exit(0);
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

// Decode any HTML entities that slipped through into stored recipe text
function cleanEntityText() {
  const ENTITY_RE = /&[a-z]+;|&#\d+;|&#x[0-9a-f]+;/i;

  function cleanIngredient(ing) {
    return {
      ...ing,
      quantity: decodeHtmlEntities(ing.quantity),
      unit: decodeHtmlEntities(ing.unit),
      name: decodeHtmlEntities(ing.name),
    };
  }

  const recipes = db.getAllForExport();
  let cleaned = 0;

  for (const r of recipes) {
    const fields = [r.title, r.summary, r.notes, ...r.instructions,
      ...r.ingredients.map(i => [i.quantity, i.unit, i.name]).flat()];
    if (!fields.some(f => f && ENTITY_RE.test(f))) continue;

    db.updateRecipe(r.id, {
      ...r,
      title: decodeHtmlEntities(r.title),
      summary: decodeHtmlEntities(r.summary),
      notes: decodeHtmlEntities(r.notes),
      instructions: r.instructions.map(decodeHtmlEntities),
      ingredients: r.ingredients.map(cleanIngredient),
    });
    cleaned++;
  }

  if (cleaned > 0) console.log(`Cleaned HTML entities in ${cleaned} recipe(s).`);
}

// Silently assign categories to any recipes that were saved before this feature
async function backfillCategories() {
  const recipes = db.getRecipesNeedingCategories();
  if (recipes.length === 0) return;
  console.log(`Backfilling categories for ${recipes.length} recipe(s)…`);
  for (const r of recipes) {
    try {
      const ingredients = JSON.parse(r.ingredients || '[]');
      const cats = await suggestCategories(r.title, r.summary, ingredients);
      db.updateRecipeCategories(r.id, cats);
      await new Promise(res => setTimeout(res, 600));
    } catch (e) {
      console.error(`Category backfill failed for recipe ${r.id}:`, e.message);
    }
  }
  console.log('Category backfill complete.');
}
