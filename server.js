require('dotenv').config();
const express = require('express');
const path = require('path');
const db = require('./db');
const { fetchPageContent } = require('./scraper');
const { extractRecipe, generateGroceryList } = require('./claude');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Import a recipe from a URL
app.post('/api/recipes/import', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'URL is required' });

  try {
    const { text, thumbnail } = await fetchPageContent(url);
    const recipeData = await extractRecipe(text, url);
    const id = db.insertRecipe({ ...recipeData, thumbnail, source_url: url });
    const recipe = db.getRecipeById(id);
    res.json({ recipe });
  } catch (err) {
    console.error('Import error:', err.message);
    res.status(500).json({ error: err.message || 'Failed to import recipe' });
  }
});

// Get all recipes (summary list for grid)
app.get('/api/recipes', (req, res) => {
  res.json(db.getAllRecipes());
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

    const groceryList = await generateGroceryList(ingredientStrings);
    res.json(groceryList);
  } catch (err) {
    console.error('Grocery list error:', err.message);
    res.status(500).json({ error: err.message || 'Failed to generate grocery list' });
  }
});

app.listen(PORT, () => {
  console.log(`Recipe Manager running at http://localhost:${PORT}`);
});
