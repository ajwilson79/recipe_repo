const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, 'recipes.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS recipes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    summary TEXT,
    ingredients TEXT NOT NULL,
    instructions TEXT NOT NULL,
    thumbnail TEXT,
    source_url TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Idempotent migrations
try { db.exec(`ALTER TABLE recipes ADD COLUMN categories TEXT NOT NULL DEFAULT '[]'`); } catch { /* exists */ }

db.exec(`
  CREATE TABLE IF NOT EXISTS meal_plans (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    meal_count INTEGER NOT NULL,
    occasion   TEXT,
    prep_time  TEXT,
    meals      TEXT NOT NULL,
    notes      TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

const SORT_COLS = {
  newest: 'created_at DESC',
  oldest: 'created_at ASC',
  az:     'title ASC',
  za:     'title DESC',
};

module.exports = {
  getAllRecipes({ query = '', sort = 'newest', category = '' } = {}) {
    const order = SORT_COLS[sort] || SORT_COLS.newest;
    const conditions = [];
    const params = [];

    if (query.trim()) {
      const like = `%${query}%`;
      conditions.push('(title LIKE ? OR summary LIKE ? OR ingredients LIKE ?)');
      params.push(like, like, like);
    }

    if (category) {
      conditions.push(`EXISTS (SELECT 1 FROM json_each(categories) WHERE value = ?)`);
      params.push(category);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    return db.prepare(
      `SELECT id, title, summary, thumbnail, source_url, created_at, categories FROM recipes ${where} ORDER BY ${order}`
    ).all(...params);
  },

  getRecipeById(id) {
    const recipe = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id);
    if (!recipe) return null;
    return {
      ...recipe,
      ingredients: JSON.parse(recipe.ingredients),
      instructions: JSON.parse(recipe.instructions),
      categories: JSON.parse(recipe.categories || '[]'),
    };
  },

  insertRecipe({ title, summary, ingredients, instructions, thumbnail, source_url, categories = [] }) {
    const stmt = db.prepare(
      'INSERT INTO recipes (title, summary, ingredients, instructions, thumbnail, source_url, categories) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    const result = stmt.run(
      title, summary,
      JSON.stringify(ingredients),
      JSON.stringify(instructions),
      thumbnail || null,
      source_url || null,
      JSON.stringify(categories)
    );
    return result.lastInsertRowid;
  },

  updateRecipeCategories(id, categories) {
    db.prepare('UPDATE recipes SET categories = ? WHERE id = ?').run(JSON.stringify(categories), id);
  },

  deleteRecipe(id) {
    return db.prepare('DELETE FROM recipes WHERE id = ?').run(id);
  },

  getAllCategories() {
    return db.prepare(
      `SELECT DISTINCT j.value AS category
       FROM recipes, json_each(recipes.categories) j
       WHERE j.value != ''
       ORDER BY j.value`
    ).all().map(r => r.category);
  },

  getRecipesNeedingCategories() {
    return db.prepare(
      `SELECT id, title, summary, ingredients FROM recipes WHERE categories = '[]' OR categories IS NULL`
    ).all();
  },

  insertMealPlan({ name, meal_count, occasion, prep_time, meals, notes }) {
    const result = db.prepare(
      `INSERT INTO meal_plans (name, meal_count, occasion, prep_time, meals, notes) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(name, meal_count, occasion || null, prep_time || null, JSON.stringify(meals), notes || null);
    return result.lastInsertRowid;
  },

  getAllMealPlans() {
    return db.prepare(
      `SELECT id, name, meal_count, occasion, prep_time, created_at FROM meal_plans ORDER BY created_at DESC`
    ).all();
  },

  getMealPlanById(id) {
    const plan = db.prepare(`SELECT * FROM meal_plans WHERE id = ?`).get(id);
    if (!plan) return null;
    return { ...plan, meals: JSON.parse(plan.meals) };
  },

  deleteMealPlan(id) {
    return db.prepare(`DELETE FROM meal_plans WHERE id = ?`).run(id);
  },
};
