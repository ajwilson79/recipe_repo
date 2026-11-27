const Database = require('better-sqlite3');
const path = require('path');
const { applyChanges } = require('./public/list-core');

const db = new Database(path.join(process.env.DATA_DIR || __dirname, 'recipes.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS recipes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    summary TEXT,
    ingredients TEXT NOT NULL,
    instructions TEXT NOT NULL,
    thumbnail TEXT,
    source_url TEXT UNIQUE,
    categories TEXT NOT NULL DEFAULT '[]',
    servings INTEGER DEFAULT NULL,
    nutrition TEXT DEFAULT NULL,
    notes TEXT DEFAULT NULL,
    cook_count INTEGER NOT NULL DEFAULT 0,
    last_cooked DATETIME DEFAULT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

// Idempotent migrations for existing databases
// (grocery_list gains its `cleared` column further down, after it is created)
try { db.exec(`ALTER TABLE recipes ADD COLUMN categories TEXT NOT NULL DEFAULT '[]'`); } catch {}
try { db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_recipes_source_url ON recipes (source_url) WHERE source_url IS NOT NULL`); } catch {}
try { db.exec(`ALTER TABLE recipes ADD COLUMN servings INTEGER DEFAULT NULL`); } catch {}
try { db.exec(`ALTER TABLE recipes ADD COLUMN nutrition TEXT DEFAULT NULL`); } catch {}
try { db.exec(`ALTER TABLE recipes ADD COLUMN notes TEXT DEFAULT NULL`); } catch {}
try { db.exec(`ALTER TABLE recipes ADD COLUMN cook_count INTEGER NOT NULL DEFAULT 0`); } catch {}
try { db.exec(`ALTER TABLE recipes ADD COLUMN last_cooked DATETIME DEFAULT NULL`); } catch {}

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

// The current grocery list; there is only ever one
db.exec(`
  CREATE TABLE IF NOT EXISTS grocery_list (
    id         TEXT PRIMARY KEY,
    titles     TEXT NOT NULL,
    items      TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);
// A cleared list is remembered by id, so other devices know to remove their copy
try { db.exec(`ALTER TABLE grocery_list ADD COLUMN cleared INTEGER NOT NULL DEFAULT 0`); } catch {}

const SORT_COLS = {
  newest: 'created_at DESC',
  oldest: 'created_at ASC',
  az:     'title ASC',
  za:     'title DESC',
};

// Prepared statements — compiled once at module load
const stmts = {
  getById: db.prepare('SELECT * FROM recipes WHERE id = ?'),
  insert: db.prepare(
    `INSERT INTO recipes (title, summary, ingredients, instructions, thumbnail, source_url, categories, servings, nutrition)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ),
  updateRecipe: db.prepare(
    `UPDATE recipes SET title=?, summary=?, ingredients=?, instructions=?, categories=?, servings=?, nutrition=?, notes=? WHERE id=?`
  ),
  updateCategories: db.prepare('UPDATE recipes SET categories = ? WHERE id = ?'),
  updateThumbnail: db.prepare('UPDATE recipes SET thumbnail = ? WHERE id = ?'),
  logCook: db.prepare(`UPDATE recipes SET cook_count=cook_count+1, last_cooked=CURRENT_TIMESTAMP WHERE id=?`),
  deleteRecipe: db.prepare('DELETE FROM recipes WHERE id = ?'),
  allCategories: db.prepare(
    `SELECT DISTINCT j.value AS category
     FROM recipes, json_each(recipes.categories) j
     WHERE j.value != ''
     ORDER BY j.value`
  ),
  needingCategories: db.prepare(
    `SELECT id, title, summary, ingredients FROM recipes WHERE categories = '[]' OR categories IS NULL`
  ),
  getAllForExport: db.prepare(`SELECT * FROM recipes ORDER BY created_at DESC`),
  insertMealPlan: db.prepare(
    `INSERT INTO meal_plans (name, meal_count, occasion, prep_time, meals, notes) VALUES (?, ?, ?, ?, ?, ?)`
  ),
  allMealPlans: db.prepare(
    `SELECT id, name, meal_count, occasion, prep_time, created_at FROM meal_plans ORDER BY created_at DESC`
  ),
  getMealPlanById: db.prepare(`SELECT * FROM meal_plans WHERE id = ?`),
  deleteMealPlan: db.prepare(`DELETE FROM meal_plans WHERE id = ?`),
  getList: db.prepare('SELECT * FROM grocery_list LIMIT 1'),
  deleteList: db.prepare('DELETE FROM grocery_list'),
  insertList: db.prepare('INSERT INTO grocery_list (id, titles, items) VALUES (?, ?, ?)'),
  updateList: db.prepare('UPDATE grocery_list SET titles = ?, items = ? WHERE id = ?'),
  markListCleared: db.prepare(`UPDATE grocery_list SET cleared = 1, titles = '[]', items = '[]' WHERE id = ?`),
};

// The current list, or null if there is none or it has been cleared
function readList() {
  const row = stmts.getList.get();
  if (!row || row.cleared) return null;
  return { id: row.id, titles: JSON.parse(row.titles), items: JSON.parse(row.items), createdAt: row.created_at };
}

function clearedListId() {
  const row = stmts.getList.get();
  return row?.cleared ? row.id : null;
}

const replaceList = db.transaction(({ id, titles, items }) => {
  stmts.deleteList.run();
  stmts.insertList.run(id, JSON.stringify(titles), JSON.stringify(items));
});

// Applies `update(list)` to the current list and returns the result, or null if
// `id` is no longer the current one
const updateList = db.transaction((id, update) => {
  const list = readList();
  if (!list || list.id !== id) return null;
  const { titles, items } = update(list);
  stmts.updateList.run(JSON.stringify(titles), JSON.stringify(items), id);
  return readList();
});

const changeList = (id, changes) =>
  updateList(id, list => ({ titles: list.titles, items: applyChanges(list.items, changes) }));

// True if the list `id` is cleared, now or already
const clearList = db.transaction((id) => {
  if (clearedListId() === id) return true;
  if (readList()?.id !== id) return false;
  stmts.markListCleared.run(id);
  return true;
});

function escapeLike(str) {
  return str.replace(/[%_\\]/g, '\\$&');
}

function parseRecipeRow(recipe) {
  return {
    ...recipe,
    ingredients: JSON.parse(recipe.ingredients),
    instructions: JSON.parse(recipe.instructions),
    categories: JSON.parse(recipe.categories || '[]'),
    nutrition: recipe.nutrition ? JSON.parse(recipe.nutrition) : null,
  };
}

module.exports = {
  getAllRecipes({ query = '', sort = 'newest', category = '' } = {}) {
    const order = SORT_COLS[sort] || SORT_COLS.newest;
    const conditions = [];
    const params = [];

    if (query.trim()) {
      const like = `%${escapeLike(query)}%`;
      conditions.push(`(title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR ingredients LIKE ? ESCAPE '\\')`);
      params.push(like, like, like);
    }

    if (category) {
      conditions.push(`EXISTS (SELECT 1 FROM json_each(categories) WHERE value = ?)`);
      params.push(category);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    return db.prepare(
      `SELECT id, title, summary, ingredients, thumbnail, source_url, created_at, categories, servings, cook_count, last_cooked FROM recipes ${where} ORDER BY ${order}`
    ).all(...params);
  },

  getRecipeById(id) {
    const recipe = stmts.getById.get(id);
    if (!recipe) return null;
    return parseRecipeRow(recipe);
  },

  getRecipeBySourceUrl(url) {
    return db.prepare('SELECT id, title FROM recipes WHERE source_url = ?').get(url) || null;
  },

  insertRecipe({ title, summary, ingredients, instructions, thumbnail, source_url, categories = [], servings = null, nutrition = null }) {
    const result = stmts.insert.run(
      title, summary,
      JSON.stringify(ingredients),
      JSON.stringify(instructions),
      thumbnail || null,
      source_url || null,
      JSON.stringify(categories),
      servings || null,
      nutrition ? JSON.stringify(nutrition) : null
    );
    return result.lastInsertRowid;
  },

  updateRecipe(id, { title, summary, ingredients, instructions, categories, servings, nutrition, notes }) {
    stmts.updateRecipe.run(
      title, summary,
      JSON.stringify(ingredients),
      JSON.stringify(instructions),
      JSON.stringify(categories || []),
      servings || null,
      nutrition ? JSON.stringify(nutrition) : null,
      notes || null,
      id
    );
  },

  updateRecipeCategories(id, categories) {
    stmts.updateCategories.run(JSON.stringify(categories), id);
  },

  updateThumbnail(id, thumbnail) {
    stmts.updateThumbnail.run(thumbnail || null, id);
  },

  logCook(id) {
    stmts.logCook.run(id);
  },

  deleteRecipe(id) {
    return stmts.deleteRecipe.run(id);
  },

  getAllCategories() {
    return stmts.allCategories.all().map(r => r.category);
  },

  getRecipesNeedingCategories() {
    return stmts.needingCategories.all();
  },

  getAllForExport() {
    return stmts.getAllForExport.all().map(parseRecipeRow);
  },

  insertMealPlan({ name, meal_count, occasion, prep_time, meals, notes }) {
    const result = stmts.insertMealPlan.run(
      name, meal_count, occasion || null, prep_time || null, JSON.stringify(meals), notes || null
    );
    return result.lastInsertRowid;
  },

  getAllMealPlans() {
    return stmts.allMealPlans.all();
  },

  getMealPlanById(id) {
    const plan = stmts.getMealPlanById.get(id);
    if (!plan) return null;
    return { ...plan, meals: JSON.parse(plan.meals) };
  },

  deleteMealPlan(id) {
    return stmts.deleteMealPlan.run(id);
  },

  getList: readList,
  replaceList(list) {
    replaceList(list);
    return readList();
  },
  changeList,
  updateList,
  clearList,
  clearedListId,

  // Throws if the database can't be read
  ping() {
    db.prepare('SELECT 1 FROM recipes LIMIT 1').get();
  },

  close() {
    db.close();
  },
};
