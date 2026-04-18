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

module.exports = {
  getAllRecipes() {
    return db.prepare('SELECT id, title, summary, thumbnail, source_url, created_at FROM recipes ORDER BY created_at DESC').all();
  },

  getRecipeById(id) {
    const recipe = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id);
    if (!recipe) return null;
    return {
      ...recipe,
      ingredients: JSON.parse(recipe.ingredients),
      instructions: JSON.parse(recipe.instructions),
    };
  },

  insertRecipe({ title, summary, ingredients, instructions, thumbnail, source_url }) {
    const stmt = db.prepare(
      'INSERT INTO recipes (title, summary, ingredients, instructions, thumbnail, source_url) VALUES (?, ?, ?, ?, ?, ?)'
    );
    const result = stmt.run(title, summary, JSON.stringify(ingredients), JSON.stringify(instructions), thumbnail || null, source_url || null);
    return result.lastInsertRowid;
  },

  deleteRecipe(id) {
    return db.prepare('DELETE FROM recipes WHERE id = ?').run(id);
  },
};
