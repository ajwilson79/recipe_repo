# Recipe Manager

A personal recipe manager that strips away the blog posts and life stories from recipe websites, saving just the ingredients and instructions. Paste any recipe URL to extract and save a clean version, then select multiple recipes to auto-generate a consolidated grocery list with ingredients intelligently combined.

## Features

- **Recipe Import** — paste any recipe URL; the app scrapes the page (axios fast-path, Puppeteer fallback for JS-rendered sites) and uses Claude AI to extract the title, ingredients, instructions, and a clean summary
- **Import Review** — before saving, review and edit the extracted title, summary, and ingredients; adjust categories; duplicate URLs are detected and blocked
- **Recipe Library** — card-based grid of all saved recipes with thumbnails, search, and category filters; **Export recipes** downloads them all as a file
- **Recipe Detail** — click any card to see full ingredients + step-by-step instructions
- **Recipe Photos** — find a photo on the web or from Pixabay, or upload your own; chosen stock photos are saved with your uploads
- **Grocery List** — check recipes and press Grocery List; Claude combines their ingredients into a list grouped by section. It opens on the **List** page, shared by all your devices. Each item names the recipes that need it, and basics such as salt and oil are set apart under **You may already have**
- **Half or double** — every recipe has **½× · 1× · 2×** buttons that rescale its amounts, and making a grocery list lets you pick a size for each recipe. Steps and cooking times stay as written
- **Shopping again** — if things are still to buy, choose to add recipes to the current list, start a new list that keeps the leftovers, or start fresh. **Clear list** removes a finished list from all your devices
- **Shopping on a weak signal** — check off, add and remove items; changes are saved on the device and sync when the connection returns. **Copy list** puts it in your notes app. (The page can't *reopen* without a connection, which would need HTTPS.)
- **On your phone** — swipe back or drag down to close recipes, tap ingredients and steps to cross them off while cooking, and upload photos of any size your camera takes
- **Recipe Discovery** — search for new recipes via the JeTeR agent; Claude uses web search to find and stream results in real time
- **Meal Planner** — tell JeTeR how many meals you need, the occasion, and available prep time; Claude selects from your saved recipes and explains each pick
- **Themes** — pick Garden, Evening, Smokehouse, Blueberry or High contrast in the page header; the choice is saved on each device, and Auto follows the device's light or dark setting

## Setup

### Local Development

**Prerequisites:**
- [Node.js](https://nodejs.org/) 22.12 or later (the Docker image uses 24)
- An [Anthropic API key](https://console.anthropic.com/)
- A [Pixabay API key](https://pixabay.com/api/docs/) (free — for stock images)

```bash
npm install
npx puppeteer browsers install chrome   # newer npm versions skip this download
cp .env.example .env
# Edit .env and fill in ANTHROPIC_API_KEY and PIXABAY_API_KEY
npm start
npm test    # optional
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

---

### Docker Deployment (Unraid)

#### Prerequisites
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed on your machine
- A [Docker Hub](https://hub.docker.com/) account (free)
- Docker Hub username: used as the image prefix in all commands below

#### 1. Build and push the image

```bash
# Log in to Docker Hub (one-time)
docker login

# Build and push in one step
npm run deploy
```

The first build takes a few minutes (downloads Node.js and installs Chromium). Each build is pushed as `latest` and also tagged with the commit it came from.

#### 2. Add the container in Unraid

In the Unraid web UI, go to the **Docker** tab and click **Add Container**.

Fill in the top fields:

| Field | Value |
|---|---|
| Name | `recipe-app` |
| Repository | `YOUR_USERNAME/recipe-app:latest` |
| Network Type | Bridge |

Click **Advanced View** (top-right of the form) and set:

| Field | Value |
|---|---|
| WebUI | `http://[IP]:[PORT:3000]/` |

Then click **"Add another Path, Port, Variable, Label or Device"** to add the following entries one at a time:

**Port:**
| Field | Value |
|---|---|
| Config Type | Port |
| Name | `App Port` |
| Container Port | `3000` |
| Host Port | `3000` |
| Protocol | TCP |

**Path:**
| Field | Value |
|---|---|
| Config Type | Path |
| Name | `Data` |
| Container Path | `/data` |
| Host Path | `/mnt/user/appdata/recipe-app` |
| Access Mode | Read/Write |

**Variable 1:**
| Field | Value |
|---|---|
| Config Type | Variable |
| Name | `Anthropic API Key` |
| Key | `ANTHROPIC_API_KEY` |
| Value | your Anthropic key |

**Variable 2:**
| Field | Value |
|---|---|
| Config Type | Variable |
| Name | `Pixabay API Key` |
| Key | `PIXABAY_API_KEY` |
| Value | your Pixabay key |

**Variable 3:**
| Field | Value |
|---|---|
| Config Type | Variable |
| Name | `Data Directory` |
| Key | `DATA_DIR` |
| Value | `/data` |

Click **Apply**. Once the container starts, click the **WebUI** button to open the app.

#### 3. Migrate existing recipes

If you have a local `recipes.db` you want to move to the container:

1. Enable SSH on Unraid: **Settings → Management Access → SSH → Enabled → Apply**
2. Stop the container in Unraid
3. Copy the database over SSH:
```bash
scp recipes.db root@tower:/mnt/user/appdata/recipe-app/recipes.db
```
4. Start the container again

#### 4. Updating after code changes

```bash
npm run deploy
```

Then in Unraid: click the recipe-app container icon → **Force Update**.

Your database and uploaded photos in `/mnt/user/appdata/recipe-app/` are preserved across updates. This needs the `/data` path and the `DATA_DIR` variable from step 2.

To roll back, change the container's **Repository** to an earlier tag, for example `YOUR_USERNAME/recipe-app:1a2b3c4`, and apply.

#### 5. Optional: maintenance over SSH

`ops/recipe-ops.sh` allows backups and updates through an SSH key that can do nothing else.

1. In Unraid, enable SSH (**Settings → Management Access**).
2. Copy the script to `/boot/config/scripts/recipe-ops.sh`.
3. Create a key and add its public half to root's authorized keys with this prefix:
   ```
   command="bash /boot/config/scripts/recipe-ops.sh",restrict ssh-ed25519 AAAA... name
   ```
4. Run `ssh -i <key> root@<server> status`. The actions are `status`, `logs`, `backup`, `restore-uploads` and `update`.

Backups are written to `/mnt/user/appdata/recipe-app/backups/`.

## Project Structure

```
├── server.js           # Express backend + REST API routes
├── db.js               # SQLite setup and query helpers
├── scraper.js          # URL fetching and HTML extraction (axios + cheerio + Puppeteer)
├── claude.js           # All Anthropic Claude API calls
├── url-guard.js        # Blocks fetches of private network addresses
├── thumbnails.js       # Finds recipe pictures
├── ops/                # Maintenance script for the Unraid server
├── test/               # npm test
├── public/
│   ├── index.html      # Recipe library page
│   ├── discover.html   # JeTeR recipe discovery page
│   ├── planner.html    # JeTeR meal planner page
│   ├── app.js          # Recipe library logic
│   ├── discover.js     # Discovery page logic
│   ├── planner.js      # Meal planner logic
│   ├── list.html       # Shopping list page
│   ├── list.js         # Shopping screen and syncing
│   ├── list-store.js   # The list saved on each device
│   ├── list-core.js    # List rules, shared with the server
│   ├── scale.js        # Halving and doubling amounts, shared with the server
│   ├── batch.js        # Batch size buttons, remembered per recipe
│   ├── overlay.js      # Back and swipe to close windows
│   ├── cook.js         # Crossing off ingredients and steps
│   ├── image-resize.js # Shrinks photos before upload
│   ├── style.css       # Layout and components
│   ├── themes.css      # Colors, shapes and fonts for each theme
│   ├── theme.js        # Applies the chosen theme and adds the picker
│   └── version.js      # Shows the running version
├── .env.example        # Environment variable template
└── recipes.db          # SQLite database (auto-created on first run)
```

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/recipes/preview` | Scrape and extract a recipe without saving (409 if URL already exists) |
| POST | `/api/recipes/import` | Save a previewed recipe |
| GET | `/api/recipes` | List all recipes (`?q=`, `?sort=`, `?category=`) |
| GET | `/api/recipes/:id` | Get a single recipe |
| DELETE | `/api/recipes/:id` | Delete a recipe |
| GET | `/api/categories` | List all unique category tags |
| GET | `/api/list` | The current grocery list |
| POST | `/api/list` | Make a list from recipe IDs (`mode`: `new`, `keep` leftovers, or `add`; optional `scales`) |
| POST | `/api/list/changes` | Check, add or remove items |
| POST | `/api/list/clear` | Clear the list on all devices |
| POST | `/api/discover` | SSE stream — JeTeR searches the web for recipes matching a query |
| GET | `/api/thumbnail` | Candidate pictures for a recipe page, with a stock photo as backup |
| GET | `/api/health` | Health check |
| GET | `/api/version` | Version, commit and build date (also shown at the bottom of each page) |
| POST | `/api/meal-plans/suggest` | Generate a meal plan suggestion without saving |
| POST | `/api/meal-plans` | Save a meal plan |
| GET | `/api/meal-plans` | List saved meal plans |
| GET | `/api/meal-plans/:id` | Get a single saved meal plan |
| DELETE | `/api/meal-plans/:id` | Delete a meal plan |
