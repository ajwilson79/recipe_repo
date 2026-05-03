# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install          # Install dependencies
npm start            # Run server at http://localhost:3000
```

```bash
# Docker — build, push, and trigger Unraid update
docker build -t awilson79/recipe-app:latest .
docker push awilson79/recipe-app:latest
# Then in Unraid Docker tab: click container → Force Update
```

No test runner or linter is configured.

## Environment

Requires a `.env` file (copy from `.env.example`):
- `ANTHROPIC_API_KEY` — required
- `PIXABAY_API_KEY` — required (stock images on recipe cards)
- `PORT` — optional, defaults to 3000
- `DATA_DIR` — optional, overrides the directory where `recipes.db` is stored (used in Docker to point to the mounted volume)

## Architecture

**Stack:** Node.js + Express 5 backend, vanilla JS/HTML/CSS frontend, SQLite via `better-sqlite3`, Anthropic SDK for all AI calls.

**Four backend modules:**
- `server.js` — Express routes and request handling; serves static files from `/public`
- `db.js` — All SQLite access; tables are `recipes` and `meal_plans`; array fields (`ingredients`, `instructions`, `categories`, `meals`) are stored as JSON strings; all statements are prepared at module load; `source_url` has a partial unique index to prevent duplicate imports; 7 idempotent `ALTER TABLE` migrations run at startup to add columns added after the initial schema (`nutrition`, `servings`, `notes`, `cook_count`, `last_cooked`)
- `scraper.js` — Two-strategy scraping: fast path with axios + cheerio, Puppeteer fallback (`networkidle2`) for JS-rendered pages; JSON-LD Recipe schema is used when present **and** has populated ingredients (otherwise falls through to text extraction); HTML entities are decoded on all text fields; the Puppeteer browser is a module-level singleton (launched once, reused across requests); extracts `servings` (from `recipeYield`) and `nutrition` (from `NutritionInformation`) from JSON-LD when present
- `claude.js` — All Anthropic API calls; uses `claude-sonnet-4-6` for most tasks, `claude-haiku-4-5-20251001` for discovery (streaming with `web_search` tool); all static prompt blocks use `cache_control: { type: 'ephemeral' }` via system prompts

**Three frontend pages** (each has its own `.js` file in `/public`):
- `index.html` / `app.js` — Recipe library: import, browse, filter by category, generate grocery lists, edit recipes, log cooks, add notes, scale servings
- `discover.html` / `discover.js` — "JeTeR" discovery agent: SSE streaming from `POST /api/discover`; Claude searches the web and returns recipe cards in real time
- `planner.html` / `planner.js` — Two-mode page: (1) "Generate Meal Plan" — Claude selects from saved recipes given meal count, occasion, and prep time; (2) "What Can I Make?" — Claude matches a list of available ingredients against saved recipes

**AI integration pattern in `claude.js`:**
1. `extractRecipe()` — extracts structured recipe (including `servings` and `nutrition`) from scraped page text
2. `suggestCategories()` — lightweight 256-token call for category tags
3. `generateGroceryList()` — consolidates and deduplicates ingredients across recipes
4. `generateMealPlan()` — selects recipes from the saved catalog for a meal plan
5. `discoverRecipesStreaming(query, onRecipe)` — streaming tool-use loop; parses `RECIPE:{...}` lines emitted by Claude and calls `onRecipe` callback per result
6. `suggestFromIngredients(ingredientsList, recipes)` — matches available ingredients against catalog; returns `{ matches: [{recipe_id, recipe_title, can_make, missing, note}] }`

**Key API endpoints:**
- `POST /api/recipes/preview` — scrape + Claude extract, no DB write yet; returns 409 if the URL is already saved
- `POST /api/recipes/import` — save previewed recipe to DB
- `GET /api/recipes` — list with `?q=`, `?sort=`, `?category=` filters; `%` and `_` in search terms are escaped before LIKE
- `PUT /api/recipes/:id` — update a recipe; string ingredients are parsed by `parseIngredient()` server-side
- `POST /api/recipes/:id/cook` — increment `cook_count` and set `last_cooked`
- `POST /api/recipes/suggest-from-ingredients` — must be registered **before** `/:id` routes to avoid Express matching it as an id
- `GET /api/export` — download all recipes as `recipes.json`
- `POST /api/grocery-list` — consolidate ingredients for an array of recipe IDs
- `POST /api/discover` — SSE stream for recipe discovery
- `POST /api/meal-plans/suggest` — suggest meals (no save); caps catalog at 80 recipes before sending to Claude
- `POST /api/meal-plans` — save a plan; `GET`/`DELETE` variants also exist
- `GET /api/thumbnail` — fetch og:image from a URL

**Recipe detail modal** (`public/app.js`):
- `buildRecipeDetailHTML()` — renders view mode: serving scaler (−/+/reset with client-side fraction math via `parseQty`/`formatQty`/`scaleIngredients`), per-serving nutrition strip, cook log ("Made it!" button + count + last date), personal notes (textarea + save)
- `buildRecipeEditHTML()` — renders edit mode: all fields editable, ingredients as one-per-line plaintext (server parses them), category chip editor
- `bindEditFormEvents()` — wires the edit form; calls `PUT /api/recipes/:id`
- Modal event delegation in `modalBody.addEventListener('click')` handles all interactive elements in both modes

**Import review panel** (`public/index.html` + `public/app.js`):
The two-step import flow shows a review panel before saving. Title and summary are editable inputs; ingredients are shown in a collapsible preview list. Edits are applied to the recipe object before `POST /api/recipes/import` is called.

**Category taxonomy** (defined in `claude.js` as a prompt guide):
Meal type, Cuisine, Cooking Method, Dietary, Main Ingredient, Occasion — Claude applies these when importing or backfilling recipes.

**Docker deployment:**
- `Dockerfile` — two-stage build: Stage 1 compiles `better-sqlite3` (native C++ module, needs build tools); Stage 2 is the runtime image with system Chromium installed and build tools removed; `LABEL net.unraid.docker.webui` bakes the WebUI URL into the image
- `DATA_DIR` env var in `db.js` — allows the SQLite DB path to be overridden so it lands on the mounted volume (`/data`) instead of inside the container; falls back to `__dirname` if not set
- `--disable-dev-shm-usage` added to Puppeteer launch args in `scraper.js` — Docker containers default to 64 MB shared memory; this flag tells Chrome to use `/tmp` instead, preventing crashes on complex pages
- `.dockerignore` excludes `node_modules`, `.env`, `*.db`, and `.git` from the build context
- `docker-compose.yml` is provided for local testing only; Unraid deployment uses the Docker UI, not Compose

**Scraping behaviour notes:**
- Many recipe sites use JSON-LD but leave `recipeIngredient` empty (content is JS-rendered). The scraper only uses JSON-LD when ingredients are present; otherwise it falls through to text extraction.
- JS-heavy pages (Webflow CMS, etc.) require Puppeteer with `networkidle2` to render recipe content; the first Puppeteer request on a cold server will take 10–45 s.
- HTML entities in scraped text (e.g. `&#39;`) are decoded by `decodeHtmlEntities()` in `scraper.js` before the data reaches Claude or the DB.
