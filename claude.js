const Anthropic = require('@anthropic-ai/sdk');
const { fetchThumbnail } = require('./scraper');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const MODEL = 'claude-sonnet-4-6';

const CATEGORY_GUIDE = `Choose 2–5 tags from these groups (use the exact strings shown):
- Meal type: Breakfast, Brunch, Lunch, Dinner, Dessert, Snack, Appetizer, Side Dish, Drink, Sauce & Condiment
- Cuisine: American, Italian, Mexican, Asian, Mediterranean, French, Indian, Japanese, Thai, Greek, Southern, BBQ
- Method: Baked, Grilled, Smoked, Stovetop, Slow Cooker, Instant Pot, Air Fryer, No-Cook, Deep Fried, Sheet Pan
- Dietary: Vegetarian, Vegan, Gluten-Free, Dairy-Free, Keto, Low-Carb, Healthy, Paleo
- Main ingredient: Chicken, Beef, Pork, Lamb, Seafood, Pasta, Rice, Salad, Soup, Sandwich, Egg, Tofu
- Occasion: Quick & Easy, Comfort Food, Game Day, Holiday, Meal Prep, Date Night, Weeknight`;

function parseJsonResponse(message) {
  const raw = message.content[0].text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(raw);
}

async function extractRecipe(pageText, sourceUrl) {
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 2048,
    system: [
      {
        type: 'text',
        text: `You are a recipe extraction assistant. Extract the recipe from the webpage text provided by the user and return ONLY raw JSON — no markdown, no backticks, no code fences, no explanation. Your entire response must be a single JSON object and nothing else.

The JSON must have exactly these fields:
{
  "title": "string — recipe name",
  "summary": "string — 1 paragraph max, capturing the spirit and appeal of the dish based on what the author wrote, cutting through any lifestyle storytelling",
  "servings": number or null — number of servings the recipe makes, if stated,
  "nutrition": {
    "calories": "string or null — e.g. '320 kcal'",
    "protein": "string or null — e.g. '12g'",
    "carbs": "string or null — e.g. '45g'",
    "fat": "string or null — e.g. '8g'",
    "fiber": "string or null",
    "sugar": "string or null",
    "sodium": "string or null"
  } or null — only populate if nutrition info is explicitly stated in the text; set to null if absent,
  "ingredients": [
    { "quantity": "string or null", "unit": "string or null", "name": "string" }
  ],
  "instructions": ["string — each step as a complete sentence or short paragraph"],
  "categories": ["string — 2-5 category tags. ${CATEGORY_GUIDE}"]
}

If you cannot find a recipe in the text, return: { "error": "No recipe found" }`,
        cache_control: { type: 'ephemeral' },
      },
    ],
    messages: [
      {
        role: 'user',
        content: `Source URL: ${sourceUrl}\n\nWebpage text:\n${pageText}`,
      },
    ],
  });

  const parsed = parseJsonResponse(message);
  if (parsed.error) throw new Error(parsed.error);
  return parsed;
}

async function suggestCategories(title, summary, ingredients = []) {
  const ingredientNames = ingredients.slice(0, 10).map(i => i.name).join(', ');
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 256,
    system: [
      {
        type: 'text',
        text: `Suggest categories for the recipe provided by the user and return ONLY a raw JSON array of strings — no markdown, no explanation.

${CATEGORY_GUIDE}

Return a JSON array like: ["Dinner", "Grilled", "Pork"]`,
        cache_control: { type: 'ephemeral' },
      },
    ],
    messages: [
      {
        role: 'user',
        content: `Recipe title: ${title}\nSummary: ${summary || '(none)'}\nKey ingredients: ${ingredientNames || '(none)'}`,
      },
    ],
  });

  const parsed = parseJsonResponse(message);
  return Array.isArray(parsed) ? parsed : [];
}

async function generateGroceryList(ingredientStrings) {
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 2048,
    system: [
      {
        type: 'text',
        text: `You are a grocery list assistant. Given a list of raw ingredient strings from multiple recipes, consolidate and categorize them into a final grocery list.

Rules:
- Merge duplicates and variants (e.g. "1 clove garlic" + "2 garlic cloves" → "3 garlic cloves")
- Sum quantities where possible; if units differ and can't be summed, keep them separate
- Group by category: produce, dairy, meat & seafood, pantry, spices & herbs, bakery, frozen, other
- Return ONLY raw JSON — no markdown, no backticks, no code fences, no explanation. Your entire response must be a single JSON object and nothing else.

JSON format:
{
  "categories": [
    {
      "name": "string — category name",
      "items": ["string — formatted ingredient, e.g. '3 cups flour'"]
    }
  ]
}`,
        cache_control: { type: 'ephemeral' },
      },
    ],
    messages: [
      {
        role: 'user',
        content: `Raw ingredients:\n${ingredientStrings.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
      },
    ],
  });

  return parseJsonResponse(message);
}

async function generateMealPlan(recipes, { mealCount, occasion, prepTime }) {
  const catalog = recipes.map(r => ({
    id: r.id,
    title: r.title,
    summary: r.summary ? r.summary.slice(0, 120) : '',
    categories: JSON.parse(r.categories || '[]'),
  }));

  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 1024,
    system: [
      {
        type: 'text',
        text: `You are a meal planning assistant. From the recipe catalog provided by the user, select meals that best fit the given constraints and return ONLY raw JSON — no markdown, no backticks, no explanation.

If the catalog has fewer recipes than requested, fill as many slots as possible and explain the gap in "notes".
Vary the selections — avoid repeating the same cuisine or main ingredient back-to-back where possible.
Label slots naturally for the occasion (e.g. "Night 1", "Monday", "Course 1", etc.).

Return this exact JSON shape:
{
  "meals": [
    {
      "slot": "string — label for this meal (e.g. Night 1, Monday, Meal 1)",
      "recipe_id": number,
      "recipe_title": "string",
      "reason": "string — 1-2 sentences on why this fits",
      "estimated_time": "string — rough prep+cook time"
    }
  ],
  "notes": "string or null — overall plan notes, variety tips, or gap explanation"
}`,
        cache_control: { type: 'ephemeral' },
      },
    ],
    messages: [
      {
        role: 'user',
        content: `Number of meals: ${mealCount}\nOccasion: ${occasion || 'No special occasion'}\nTime available per meal: ${prepTime || 'No preference'}\n\nRecipe catalog:\n${JSON.stringify(catalog, null, 2)}`,
      },
    ],
  });

  return parseJsonResponse(message);
}

async function discoverRecipesStreaming(query, onRecipe) {
  const userPrompt = `Search the web for 5 diverse recipes matching: "${query}"

After searching, output EXACTLY 5 lines — one per recipe — in this format with NO other text:
RECIPE:{"title":"...","url":"https://...","summary":"2 sentences.","main_ingredients":["ing1","ing2","ing3","ing4"],"prep_time":"X minutes","cook_time":"X minutes","difficulty":"Easy"}

Each line must start with RECIPE: followed immediately by a valid JSON object. Use real URLs from actual recipe websites.`;

  const messages = [{ role: 'user', content: userPrompt }];

  for (let i = 0; i < 10; i++) {
    let textBuffer = '';

    const stream = client.messages.stream({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 4096,
      tools: [{ type: 'web_search_20250305', name: 'web_search' }],
      messages,
    });

    stream.on('text', (text) => {
      textBuffer += text;
      const lines = textBuffer.split('\n');
      textBuffer = lines.pop() ?? '';
      for (const line of lines) {
        const t = line.trim();
        if (t.startsWith('RECIPE:')) {
          try { onRecipe(JSON.parse(t.slice(7).trim())); } catch { /* malformed, skip */ }
        }
      }
    });

    const finalMsg = await stream.finalMessage();

    const remaining = textBuffer.trim();
    if (remaining.startsWith('RECIPE:')) {
      try { onRecipe(JSON.parse(remaining.slice(7).trim())); } catch {}
    }

    if (finalMsg.stop_reason === 'end_turn') break;

    if (finalMsg.stop_reason === 'tool_use') {
      messages.push({ role: 'assistant', content: finalMsg.content });
      messages.push({ role: 'user', content: 'Please output the 5 RECIPE: lines now.' });
    } else {
      break;
    }
  }
}

async function suggestFromIngredients(ingredientsList, recipes) {
  const catalog = recipes.map(r => ({
    id: r.id,
    title: r.title,
    categories: JSON.parse(r.categories || '[]'),
    ingredient_names: (() => {
      try { return JSON.parse(r.ingredients || '[]').map(i => i.name); } catch { return []; }
    })(),
  }));

  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 1024,
    system: [
      {
        type: 'text',
        text: `You are a cooking assistant. Given ingredients the user has available and a catalog of their saved recipes, identify which recipes they can make or mostly make.

Rules:
- "can_make": true if they have ≥80% of the ingredients
- "can_make": false if they're missing more than 1–2 key ingredients
- Ignore pantry staples (salt, pepper, oil, water, butter) when checking availability
- Only include recipes with a reasonable match — skip recipes with no overlap

Return ONLY raw JSON — no markdown, no explanation:
{
  "matches": [
    {
      "recipe_id": number,
      "recipe_title": "string",
      "can_make": true/false,
      "missing": ["ingredient name"],
      "note": "1 short sentence"
    }
  ]
}`,
        cache_control: { type: 'ephemeral' },
      },
    ],
    messages: [
      {
        role: 'user',
        content: `Available ingredients: ${ingredientsList.join(', ')}\n\nRecipe catalog:\n${JSON.stringify(catalog, null, 2)}`,
      },
    ],
  });

  return parseJsonResponse(message);
}

async function extractRecipeFromImage(imageData, mediaType) {
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 2048,
    system: [
      {
        type: 'text',
        text: `You are a recipe extraction assistant. Extract the recipe from the image provided by the user and return ONLY raw JSON — no markdown, no backticks, no code fences, no explanation. Your entire response must be a single JSON object and nothing else.

The JSON must have exactly these fields:
{
  "title": "string — recipe name",
  "summary": "string — 1 paragraph max describing the dish",
  "servings": number or null,
  "nutrition": {
    "calories": "string or null",
    "protein": "string or null",
    "carbs": "string or null",
    "fat": "string or null",
    "fiber": "string or null",
    "sugar": "string or null",
    "sodium": "string or null"
  } or null,
  "ingredients": [
    { "quantity": "string or null", "unit": "string or null", "name": "string" }
  ],
  "instructions": ["string — each step as a complete sentence or short paragraph"],
  "categories": ["string — 2-5 category tags. ${CATEGORY_GUIDE}"]
}

If the image does not contain a recipe, return: { "error": "No recipe found" }
Transcribe all text exactly as written, including any handwritten notes or annotations.`,
        cache_control: { type: 'ephemeral' },
      },
    ],
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: mediaType, data: imageData },
          },
          {
            type: 'text',
            text: 'Please extract the recipe from this image.',
          },
        ],
      },
    ],
  });

  const parsed = parseJsonResponse(message);
  if (parsed.error) throw new Error(parsed.error);
  return parsed;
}

async function searchWebForImages(title) {
  const messages = [{
    role: 'user',
    content: `Search the web for "${title} recipe" and output ONLY a raw JSON array of up to 5 recipe page URLs from the results — pages likely to have a good food photo. No markdown, no explanation, just the JSON array.`,
  }];

  for (let i = 0; i < 8; i++) {
    const response = await client.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 512,
      tools: [{ type: 'web_search_20250305', name: 'web_search' }],
      messages,
    });

    if (response.stop_reason === 'end_turn') {
      const text = response.content.find(b => b.type === 'text')?.text?.trim() ?? '';
      try {
        const urls = JSON.parse(text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
        if (Array.isArray(urls) && urls.length > 0) {
          const thumbs = await Promise.all(
            urls.slice(0, 5).map(url => fetchThumbnail(url).catch(() => null))
          );
          return thumbs.filter(Boolean);
        }
      } catch {}
      return [];
    }

    if (response.stop_reason === 'tool_use') {
      messages.push({ role: 'assistant', content: response.content });
      messages.push({ role: 'user', content: 'Now output the JSON array of URLs.' });
    } else {
      break;
    }
  }
  return [];
}

async function estimateNutrition(ingredients, servings) {
  const ingredientList = ingredients.map(i =>
    [i.quantity, i.unit, i.name].filter(Boolean).join(' ')
  ).join('\n');

  const message = await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 512,
    system: [
      {
        type: 'text',
        text: `You are a nutrition estimation assistant. Given a list of recipe ingredients and serving count, estimate the per-serving nutritional values and return ONLY raw JSON — no markdown, no explanation.

Return exactly this shape (all values as strings with units, or null if you cannot reasonably estimate):
{
  "calories": "string or null — e.g. '420 kcal'",
  "protein": "string or null — e.g. '28g'",
  "carbs": "string or null — e.g. '35g'",
  "fat": "string or null — e.g. '14g'",
  "fiber": "string or null — e.g. '4g'",
  "sugar": "string or null — e.g. '6g'",
  "sodium": "string or null — e.g. '580mg'"
}`,
        cache_control: { type: 'ephemeral' },
      },
    ],
    messages: [
      {
        role: 'user',
        content: `Servings: ${servings || 'unknown (estimate for 1 serving of the full recipe)'}\n\nIngredients:\n${ingredientList}`,
      },
    ],
  });

  return parseJsonResponse(message);
}

module.exports = { extractRecipe, extractRecipeFromImage, suggestCategories, generateMealPlan, generateGroceryList, discoverRecipesStreaming, suggestFromIngredients, estimateNutrition, searchWebForImages };
