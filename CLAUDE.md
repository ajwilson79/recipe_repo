# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install          # Install dependencies
npm start            # Run server at http://localhost:3000
npm test             # node:test files in test/ (no network or API calls beyond DNS)
```

```bash
# Docker — build and push (tags :latest and the commit SHA)
npm run deploy          # runs deploy.sh
# Then update the container: `ssh unraid-recipe update`, or Force Update in the Unraid Docker tab
```

Requires Node 22.12 or later. npm 12 blocks install scripts, so after upgrading Puppeteer run `npx puppeteer browsers install chrome`. No linter is configured.

**Unraid maintenance** (`ops/recipe-ops.sh`, installed on the server at `/boot/config/scripts/`): the SSH host `unraid-recipe` uses a key restricted to `status`, `logs`, `backup`, `restore-uploads` and `update`. Ask the user before every deploy, and run `backup` first. Editing the script in the repo does not change the server copy; the user has to copy it again.

## Environment

Requires a `.env` file (copy from `.env.example`):
- `ANTHROPIC_API_KEY` — required
- `PIXABAY_API_KEY` — required (stock images on recipe cards)
- `PORT` — optional, defaults to 3000
- `DATA_DIR` — optional, overrides the directory where `recipes.db` and uploaded photos are stored (used in Docker to point to the mounted volume)

## Architecture

**Stack:** Node.js + Express 5 backend, vanilla JS/HTML/CSS frontend, SQLite via `better-sqlite3`, Anthropic SDK for all AI calls.

**Five backend modules:**
- `server.js` — Express routes and request handling; serves static files from `/public`; uploaded photos go to `DATA_DIR/uploads` (or `public/uploads` without `DATA_DIR`) and are served at `/uploads`; handles SIGINT/SIGTERM shutdown
- `db.js` — All SQLite access; tables are `recipes`, `meal_plans` and `grocery_list` (at most one row); array fields (`ingredients`, `instructions`, `categories`, `meals`) are stored as JSON strings; all statements are prepared at module load; `source_url` has a partial unique index to prevent duplicate imports; idempotent migrations run at startup to add the source URL index and columns added after the initial schema (`categories`, `nutrition`, `servings`, `notes`, `cook_count`, `last_cooked`)
- `scraper.js` — Two-strategy scraping: fast path with axios + cheerio, Puppeteer fallback (`networkidle2`) for JS-rendered pages; JSON-LD Recipe schema is used when present **and** has populated ingredients (otherwise falls through to text extraction); otherwise `pageText()` sends the whole page if it fits in 8000 characters; pages with under 200 characters of text are refused rather than sent to the AI, which could only guess; HTML entities are decoded on all text fields; the Puppeteer browser is shared across requests and relaunched if it goes away; extracts `servings` (from `recipeYield`) and `nutrition` (from `NutritionInformation`) from JSON-LD when present
- `url-guard.js` — Limits server-side fetches to public addresses. Fetch any user- or search-supplied URL with `safeGet()`, or check it with `assertPublicUrl()`; never call axios on it directly
- `claude.js` — All Anthropic API calls; `MAIN_MODEL` (`claude-sonnet-5-5`) for extraction, categories, grocery lists, meal plans and ingredient matching; `FAST_MODEL` (`claude-haiku-5-5`) for web search and nutrition. JSON features go through `completeJson()` with a structured-output schema (effort `low`); replies can start with thinking blocks, so read content blocks by `type`. Web search goes through `runWebSearch()`, which resumes `pause_turn`

**Four frontend pages** (each has its own `.js` file in `/public`):
- `index.html` / `app.js` — Recipe library: import, browse, filter by category, start grocery lists, edit recipes, log cooks, add notes, halve or double batches
- `list.html` / `list.js` — Shopping screen (see Grocery list below)
- `discover.html` / `discover.js` — "JeTeR" discovery agent: SSE streaming from `POST /api/discover`; Claude searches the web and returns recipe cards in real time
- `planner.html` / `planner.js` — Two-mode page: (1) "Generate Meal Plan" — Claude selects from saved recipes given meal count, occasion, and prep time; (2) "What Can I Make?" — Claude matches a list of available ingredients against saved recipes

**AI integration pattern in `claude.js`:**
1. `extractRecipe()` — extracts structured recipe (including `servings` and `nutrition`) from scraped page text
2. `suggestCategories()` — small call for category tags
3. `generateGroceryList()` — combines numbered ingredient lines; each item reports the `lines` it covers and whether it is a `staple`. Stays on `MAIN_MODEL`: Haiku 5.5 got sums wrong when tested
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
- `GET /api/list`, `POST /api/list` `{ ids, mode: 'new' | 'keep' | 'add', listId, scales }`, `POST /api/list/changes` `{ listId, changes }`, `POST /api/list/clear` `{ listId }` — the one saved grocery list. Replies are `{ list, cleared }`, where `cleared` is the id of a cleared list; 409 if `listId` is no longer current
- `POST /api/discover` — SSE stream for recipe discovery
- `POST /api/meal-plans/suggest` — suggest meals (no save); caps catalog at 80 recipes before sending to Claude
- `POST /api/meal-plans` — save a plan; `GET`/`DELETE` variants also exist
- `GET /api/thumbnail?url=&title=` — candidate pictures for a discover card, `{ images: [{ url, source: 'page' | 'stock' }] }`; `thumbnails.js` takes the page's recipe photo, then its preview images (loading the page in the browser if the site answers 403/429/503, and giving up if the browser is refused too), then a Pixabay stock photo. The client shows the first that loads and labels stock photos. Pixabay links expire after 24 hours, so never store one: `PATCH /api/recipes/:id/thumbnail` copies a chosen Pixabay photo into the uploads folder
- `GET /api/health` — used by the Docker health check
- `GET /api/version` — package version, plus the commit and date baked in by `deploy.sh`; `public/version.js` shows it at the bottom of each page. Bump with `npm version <x.y.z> --no-git-tag-version` for a release

**Recipe detail modal** (`public/app.js`):
- `buildRecipeDetailHTML()` — renders view mode: batch size row (see Batch sizes), per-serving nutrition strip, cook log ("Made it!" button + count + last date), personal notes (textarea + save)
- `buildRecipeEditHTML()` — renders edit mode: all fields editable, ingredients as one-per-line plaintext (server parses them), category chip editor
- `bindEditFormEvents()` — wires the edit form; calls `PUT /api/recipes/:id`
- Modal event delegation in `modalBody.addEventListener('click')` handles all interactive elements in both modes

**Batch sizes** (½×, 1×, 2×): `public/scale.js` (shared by server and browser) scales only the amount, including both ends of ranges; numbers in brackets or later in a line stay. `public/batch.js` remembers each recipe's choice for a week in `localStorage` (`batch`) and draws the buttons used by both recipe windows and the list dialog. The server scales ingredients before the AI sees them (never ask the AI to multiply) and names the recipe `Title (2×)` on the list.

**Import review panel** (`public/index.html` + `public/app.js`):
The two-step import flow shows a review panel before saving. Title and summary are editable inputs; ingredients are shown in a collapsible preview list. Edits are applied to the recipe object before `POST /api/recipes/import` is called.

**Grocery list** — must keep working on a poor connection:
- `public/list-core.js` (shared by server and browser) applies changes `check`/`add`/`remove`. Changes state the wanted result, so resending is harmless; keep it that way
- Items are `{ id, section, text, checked, from, staple }`; items you add and lists saved by older versions lack `from` and `staple`. Staples don't count toward progress, leftovers or "finished"
- Nothing the AI leaves out may disappear: `readReply()` lists any uncovered line on its own
- Adding to a list (`mergeAddition()`) runs in one transaction against the list as it is after the AI call. An unchanged item keeps its id; a combined one gets a new id, so an earlier check mark can't cover a larger amount; items checked or removed meanwhile are left alone
- `list.js` writes every change to `localStorage` before sending it, never clears the local copy on an error or empty reply, and asks before switching away from a list in progress. It removes the copy only when the server names that list as `cleared`, and asks first if there are unsent changes
- `list-store.js` sends unsent changes before making a list, then shows one dialog: a batch size per recipe, plus add / keep leftovers / start fresh when things are still to buy
- The site is served over plain http: no service worker, `crypto.randomUUID`, clipboard API or wake lock

**Phone behaviour:** pop-up windows register with `Overlay.open({ close, canClose })` in `public/overlay.js`, which ties them to history (Back and swipe-back), the close button, backdrop, Escape and drag-down; close them with `Overlay.back()`, never by hiding them directly. `cook.js` handles crossed-off lines; `image-resize.js` shrinks photos before upload.

**Header navigation:** the same static `<header>` in all four HTML files (Recipes, Discover, Planner, List); only `aria-current="page"` differs, and `test/nav.test.js` checks that. Page-specific actions belong in the page body, not the header.

**Themes** (`public/themes.css`, `public/theme.js`):
- `style.css` holds layout only: colors, radii, border widths, shadows and fonts come from tokens (`var(--…)`). Don't write color literals in it (white or black over photos and the always-dark JeTeR hero are the exception); `test/themes.test.js` checks this
- `:root` in `themes.css` is the default theme (Garden); each other theme is a `[data-theme="id"]` block plus any small component overrides
- To add a theme: add a block in `themes.css` defining every token (shape tokens may be inherited) and an entry in `THEMES` in `theme.js`. The tests check completeness and text contrast
- `theme.js` loads in `<head>`, sets `data-theme` before the page paints, loads that theme's Google Fonts and runs the picker, which is static markup in each header so nothing shifts after the first paint (add new themes to all four pages); the choice is stored in `localStorage` under `theme`

**Category taxonomy** (defined in `claude.js` as a prompt guide):
Meal type, Cuisine, Cooking Method, Dietary, Main Ingredient, Occasion — Claude applies these when importing or backfilling recipes.

**Docker deployment:**
- `Dockerfile` — single stage on `node:24-bookworm-slim` with system Chromium; no build tools because `better-sqlite3` ships prebuilt binaries (`npm ci --ignore-scripts`); has a `HEALTHCHECK`; `LABEL net.unraid.docker.webui` bakes the WebUI URL into the image
- `DATA_DIR` env var in `db.js` — allows the SQLite DB path to be overridden so it lands on the mounted volume (`/data`) instead of inside the container; falls back to `__dirname` if not set
- `--disable-dev-shm-usage` added to Puppeteer launch args in `scraper.js` — Docker containers default to 64 MB shared memory; this flag tells Chrome to use `/tmp` instead, preventing crashes on complex pages
- `.dockerignore` excludes `node_modules`, `.env`, `*.db`, and `.git` from the build context
- `docker-compose.yml` is provided for local testing only; Unraid deployment uses the Docker UI, not Compose

**Scraping behaviour notes:**
- Many recipe sites use JSON-LD but leave `recipeIngredient` empty (content is JS-rendered). The scraper only uses JSON-LD when ingredients are present; otherwise it falls through to text extraction.
- JS-heavy pages (Webflow CMS, etc.) require Puppeteer with `networkidle2` to render recipe content; the first Puppeteer request on a cold server will take 10–45 s.
- HTML entities in scraped text (e.g. `&#39;`) are decoded by `decodeHtmlEntities()` in `scraper.js` before the data reaches Claude or the DB.
