# Recipe Manager

A personal recipe manager that strips away the blog posts and life stories from recipe websites, saving just the ingredients and instructions. Paste any recipe URL to extract and save a clean version, then select multiple recipes to auto-generate a consolidated grocery list with ingredients intelligently combined.

## Features

- **Recipe Import** — paste any recipe URL; the app scrapes the page (axios fast-path, Puppeteer fallback for JS-rendered sites) and uses Claude AI to extract the title, ingredients, instructions, and a clean summary
- **Import Review** — before saving, review and edit the extracted title, summary, and ingredients; adjust categories; duplicate URLs are detected and blocked
- **Recipe Library** — card-based grid of all saved recipes with thumbnails, search, and category filters
- **Recipe Detail** — click any card to see full ingredients + step-by-step instructions
- **Grocery List Generator** — select multiple recipes, click Generate, and Claude consolidates all ingredients into a categorized, printable grocery list
- **Recipe Discovery** — search for new recipes via the JeTeR agent; Claude uses web search to find and stream results in real time
- **Meal Planner** — tell JeTeR how many meals you need, the occasion, and available prep time; Claude selects from your saved recipes and explains each pick

## Setup

### 1. Prerequisites

- [Node.js](https://nodejs.org/) v18+
- An [Anthropic API key](https://console.anthropic.com/)

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment

```bash
cp .env.example .env
# Edit .env and set your ANTHROPIC_API_KEY
```

### 4. Run

```bash
npm start
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## Project Structure

```
├── server.js           # Express backend + REST API routes
├── db.js               # SQLite setup and query helpers
├── scraper.js          # URL fetching and HTML extraction (axios + cheerio + Puppeteer)
├── claude.js           # All Anthropic Claude API calls
├── public/
│   ├── index.html      # Recipe library page
│   ├── discover.html   # JeTeR recipe discovery page
│   ├── planner.html    # JeTeR meal planner page
│   ├── app.js          # Recipe library logic
│   ├── discover.js     # Discovery page logic
│   ├── planner.js      # Meal planner logic
│   └── style.css       # Styles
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
| POST | `/api/grocery-list` | Generate a consolidated grocery list for selected recipe IDs |
| POST | `/api/discover` | SSE stream — JeTeR searches the web for recipes matching a query |
| GET | `/api/thumbnail` | Fetch the og:image for a URL |
| POST | `/api/meal-plans/suggest` | Generate a meal plan suggestion without saving |
| POST | `/api/meal-plans` | Save a meal plan |
| GET | `/api/meal-plans` | List saved meal plans |
| GET | `/api/meal-plans/:id` | Get a single saved meal plan |
| DELETE | `/api/meal-plans/:id` | Delete a meal plan |
