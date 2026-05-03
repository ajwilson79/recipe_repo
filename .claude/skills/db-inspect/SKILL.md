---
name: db-inspect
description: Query the recipes SQLite database (recipes.db) — runs a summary by default, or accepts a SQL query as an argument
---

Query the SQLite database at `recipes.db` using Node.js (better-sqlite3 is already installed in this project).

**If the user passed a SQL query as an argument**, run that query.

**If no argument was given**, run this default summary query to show recent recipes:
```sql
SELECT id, title, cook_count, last_cooked, categories FROM recipes ORDER BY last_cooked DESC NULLS LAST LIMIT 10
```

**How to run a query via Bash**:
```bash
node -e "
  const db = require('better-sqlite3')('./recipes.db');
  const rows = db.prepare('YOUR SQL HERE').all();
  console.log(JSON.stringify(rows, null, 2));
"
```

**Tips for this schema**:
- `ingredients`, `instructions`, `categories`, `meals` are stored as JSON strings — use `JSON.parse()` in Node or `json_each()` in SQLite if you need to query inside them
- Tables: `recipes`, `meal_plans`
- Useful columns: `id`, `title`, `source_url`, `cook_count`, `last_cooked`, `nutrition`, `servings`, `notes`, `categories`

Display results in a readable, human-friendly format (not raw JSON unless the user asks).
