require('dotenv').config();
const express = require('express');
const path = require('path');
const db = require('./db');
const { fetchPageContent, fetchThumbnail } = require('./scraper');
const { extractRecipe, suggestCategories, generateMealPlan, generateGroceryList, discoverRecipesStreaming } = require('./claude');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Preview a recipe URL — scrapes and extracts but does NOT save
app.post('/api/recipes/preview', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'URL is required' });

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
    res.status(500).json({ error: err.message || 'Failed to fetch recipe' });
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

// Get a single recipe
app.get('/api/recipes/:id', (req, res) => {
  const recipe = db.getRecipeById(Number(req.params.id));
  if (!recipe) return res.status(404).json({ error: 'Recipe not found' });
  res.json(recipe);
});

// Delete a recipe
app.delete('/api/recipes/:id', (req, res) => {
  db.deleteRecipe(Number(req.params.id));
  res.json({ ok: true });
});

// All unique categories across all recipes
app.get('/api/categories', (req, res) => {
  res.json(db.getAllCategories());
});

// Generate a meal plan suggestion (no save)
app.post('/api/meal-plans/suggest', async (req, res) => {
  const { mealCount, occasion, prepTime } = req.body;
  if (!mealCount || mealCount < 1) return res.status(400).json({ error: 'mealCount is required' });

  const recipes = db.getAllRecipes();
  if (recipes.length === 0) return res.status(400).json({ error: 'No saved recipes to plan from. Import some recipes first!' });

  try {
    const plan = await generateMealPlan(recipes, { mealCount, occasion, prepTime });
    plan.meals = plan.meals.map(meal => ({
      ...meal,
      thumbnail: db.getRecipeById(meal.recipe_id)?.thumbnail || null,
    }));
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

// Lightweight og:image fetch for discover result cards
app.get('/api/thumbnail', async (req, res) => {
  const { url } = req.query;
  if (!url) return res.status(400).json({ error: 'url is required' });
  try {
    const thumbnail = await fetchThumbnail(url);
    res.json({ thumbnail });
  } catch {
    res.json({ thumbnail: null });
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

  try {
    await discoverRecipesStreaming(query.trim(), (recipe) => send({ recipe }));
    send({ done: true });
  } catch (err) {
    console.error('Discover error:', err.message);
    send({ error: err.message || 'Failed to discover recipes' });
  } finally {
    res.end();
  }
});

// Generate grocery list for selected recipe IDs
app.post('/api/grocery-list', async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'At least one recipe ID is required' });
  }

  try {
    const ingredientStrings = [];
    for (const id of ids) {
      const recipe = db.getRecipeById(Number(id));
      if (!recipe) continue;
      for (const ing of recipe.ingredients) {
        const parts = [ing.quantity, ing.unit, ing.name].filter(Boolean);
        ingredientStrings.push(parts.join(' '));
      }
    }

    if (ingredientStrings.length === 0) {
      return res.status(400).json({ error: 'No ingredients found for selected recipes' });
    }

    res.json(await generateGroceryList(ingredientStrings));
  } catch (err) {
    console.error('Grocery list error:', err.message);
    res.status(500).json({ error: err.message || 'Failed to generate grocery list' });
  }
});

app.listen(PORT, () => {
  console.log(`Just the Recipe running at http://localhost:${PORT}`);
  backfillCategories();
});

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
