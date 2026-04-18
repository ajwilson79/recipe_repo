# Recipe Manager

A personal recipe manager that strips away the blog posts and life stories from recipe websites, saving just the ingredients and instructions. Paste any recipe URL to extract and save a clean version, then select multiple recipes to auto-generate a consolidated grocery list with ingredients intelligently combined.

## Features

- **Recipe Import** — paste any recipe URL; the app scrapes the page and uses Claude AI to extract the title, ingredients, instructions, and a clean summary
- **Recipe Library** — card-based grid of all saved recipes with thumbnails
- **Recipe Detail** — click any card to see full ingredients + step-by-step instructions
- **Grocery List Generator** — select multiple recipes, click Generate, and Claude consolidates all ingredients into a categorized, printable grocery list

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
├── server.js       # Express backend + REST API routes
├── db.js           # SQLite setup and query helpers
├── scraper.js      # URL fetching and HTML extraction (axios + cheerio)
├── claude.js       # All Anthropic Claude API calls
├── public/
│   ├── index.html  # App shell
│   ├── style.css   # Styles
│   └── app.js      # Frontend logic
├── .env.example    # Environment variable template
└── recipes.db      # SQLite database (auto-created on first run)
```

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/recipes/import` | Import a recipe from a URL |
| GET | `/api/recipes` | List all recipes |
| GET | `/api/recipes/:id` | Get a single recipe |
| DELETE | `/api/recipes/:id` | Delete a recipe |
| POST | `/api/grocery-list` | Generate grocery list for selected recipe IDs |
