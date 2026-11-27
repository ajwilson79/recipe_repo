const Anthropic = require('@anthropic-ai/sdk');
const { fetchThumbnail } = require('./scraper');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const MAIN_MODEL = 'claude-sonnet-5-5'; // extraction, grocery lists, planning
const FAST_MODEL = 'claude-haiku-5-5';  // web search and nutrition estimates

// A ceiling, not a target. Thinking counts toward it as well as the reply.
const MAX_TOKENS = 16000;
const MAX_SEARCH_CONTINUATIONS = 5;

const CATEGORY_GUIDE = `Choose 2–5 tags from these groups (use the exact strings shown):
- Meal type: Breakfast, Brunch, Lunch, Dinner, Dessert, Snack, Appetizer, Side Dish, Drink, Sauce & Condiment
- Cuisine: American, Italian, Mexican, Asian, Mediterranean, French, Indian, Japanese, Thai, Greek, Southern, BBQ
- Method: Baked, Grilled, Smoked, Stovetop, Slow Cooker, Instant Pot, Air Fryer, No-Cook, Deep Fried, Sheet Pan
- Dietary: Vegetarian, Vegan, Gluten-Free, Dairy-Free, Keto, Low-Carb, Healthy, Paleo
- Main ingredient: Chicken, Beef, Pork, Lamb, Seafood, Pasta, Rice, Salad, Soup, Sandwich, Egg, Tofu
- Occasion: Quick & Easy, Comfort Food, Game Day, Holiday, Meal Prep, Date Night, Weeknight`;

// --- Response schemas (structured outputs) ---

const string = { type: 'string' };
const integer = { type: 'integer' };
const nullable = schema => ({ anyOf: [schema, { type: 'null' }] });
const list = items => ({ type: 'array', items });
const object = properties => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const NUTRITION_SCHEMA = object({
  calories: { ...nullable(string), description: "e.g. '320 kcal'" },
  protein: { ...nullable(string), description: "e.g. '12g'" },
  carbs: { ...nullable(string), description: "e.g. '45g'" },
  fat: { ...nullable(string), description: "e.g. '8g'" },
  fiber: nullable(string),
  sugar: nullable(string),
  sodium: { ...nullable(string), description: "e.g. '580mg'" },
});

const RECIPE_SCHEMA = object({
  found: { type: 'boolean', description: 'false if there is no recipe to extract' },
  title: { ...string, description: 'Recipe name' },
  summary: { ...string, description: 'One paragraph at most' },
  servings: nullable({ type: 'number' }),
  nutrition: nullable(NUTRITION_SCHEMA),
  ingredients: list(object({ quantity: nullable(string), unit: nullable(string), name: string })),
  instructions: { ...list(string), description: 'Each step as a complete sentence or short paragraph' },
  categories: { ...list(string), description: '2-5 category tags' },
});

const CATEGORIES_SCHEMA = object({ categories: list(string) });

const GROCERY_SECTIONS = ['Produce', 'Dairy', 'Meat & Seafood', 'Pantry', 'Spices & Herbs', 'Bakery', 'Frozen', 'Other'];

const GROCERY_SCHEMA = object({
  categories: list(object({
    name: { ...string, enum: GROCERY_SECTIONS },
    items: list(object({
      text: { ...string, description: "What to buy, e.g. '3 cups flour'" },
      lines: { ...list(integer), description: 'Numbers of the ingredient lines this item covers' },
      staple: { type: 'boolean', description: 'true if most kitchens already have it' },
    })),
  })),
});

const GROCERY_PROMPT = `You are a grocery list assistant. You are given numbered ingredient lines from several recipes. Combine them into a shopping list.

Rules:
- Merge lines for the same thing, even when worded differently ("1 clove garlic" and "2 garlic cloves, minced" become "3 cloves garlic"). Do not merge different products: garlic powder is not garlic, and green onions are not onions.
- Add up quantities. "T" means tablespoon and "t" means teaspoon. If amounts can't be added, keep them as separate items. Never add numbers with different units: 8 stalks and 1 bunch are not 9 of anything.
- The amount at the start of a line is the one needed. A note in brackets such as "(3 cloves)" may describe a different batch size.
- Write each item as something to buy, without preparation notes such as "chopped" or "for serving".
- A line naming several ingredients ("salt, garlic powder and onion powder") becomes several items, each listing that line number.
- Every line number must appear in the "lines" of at least one item. The shopper never sees these numbers, so don't mention them in an item's text.
- "staple" is true only for salt, pepper, cooking oils, flour, sugar and common dried herbs and spices.
- Group by section: ${GROCERY_SECTIONS.join(', ')}`;

// Everything the grocery list request needs, whichever model builds it
function groceryRequest(ingredientLines) {
  return {
    system: GROCERY_PROMPT,
    content: `Ingredient lines:\n${ingredientLines.map((line, i) => `${i + 1}. ${line}`).join('\n')}`,
    schema: GROCERY_SCHEMA,
  };
}

const MEAL_PLAN_SCHEMA = object({
  meals: list(object({
    slot: { ...string, description: 'Label for this meal, e.g. Night 1, Monday, Meal 1' },
    recipe_id: integer,
    recipe_title: string,
    reason: { ...string, description: '1-2 sentences on why this fits' },
    estimated_time: { ...string, description: 'Rough prep and cook time' },
  })),
  notes: { ...nullable(string), description: 'Plan notes, variety tips, or an explanation of any gap' },
});

const MATCHES_SCHEMA = object({
  matches: list(object({
    recipe_id: integer,
    recipe_title: string,
    can_make: { type: 'boolean' },
    missing: { ...list(string), description: 'Missing ingredient names' },
    note: { ...string, description: 'One short sentence' },
  })),
});

// --- Request helpers ---

// Returns the parsed JSON from a structured-output reply
function readJson(message) {
  if (message.stop_reason === 'refusal') throw new Error('Claude declined to handle this request');
  if (message.stop_reason === 'max_tokens') throw new Error('The reply from Claude was cut off before it finished');
  // If a fallback model took over, only the blocks after the switch count
  const switched = message.content.map(b => b.type).lastIndexOf('fallback');
  const text = message.content.slice(switched + 1).filter(b => b.type === 'text').map(b => b.text).join('');
  if (!text) throw new Error('Claude returned an empty reply');
  return JSON.parse(text);
}

async function completeJson({ model = MAIN_MODEL, system, content, schema }) {
  const params = {
    model,
    max_tokens: MAX_TOKENS,
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    system,
    messages: [{ role: 'user', content }],
  };

  // If the main model declines a request, the API retries it on another model.
  // The fast model has no server-side fallback.
  const message = model === MAIN_MODEL
    ? await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
    : await client.messages.create(params);

  return readJson(message);
}

// Runs a web search request, resuming when the server pauses a long turn.
// Returns the content blocks from every part of the turn.
async function runWebSearch({ prompt, onText, signal }) {
  const messages = [{ role: 'user', content: prompt }];
  const blocks = [];

  for (let i = 0; i <= MAX_SEARCH_CONTINUATIONS; i++) {
    const stream = client.messages.stream({
      model: FAST_MODEL,
      max_tokens: MAX_TOKENS,
      output_config: { effort: 'low' },
      tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }],
      messages: [...messages],
    }, { signal });
    if (onText) stream.on('text', onText);

    const message = await stream.finalMessage();
    if (message.stop_reason === 'refusal') throw new Error('Claude declined to handle this search');
    blocks.push(...message.content);

    if (message.stop_reason !== 'pause_turn') break;
    // The API resumes from the unfinished turn; no extra user message is needed
    messages.push({ role: 'assistant', content: message.content });
  }

  return blocks;
}

const isWebUrl = url => typeof url === 'string' && /^https?:\/\//i.test(url);

// Parses one 'RECIPE:{...}' line of discovery output, or returns null
function parseRecipeLine(line) {
  const start = line.indexOf('RECIPE:');
  if (start === -1) return null;
  try {
    const recipe = JSON.parse(line.slice(start + 'RECIPE:'.length).trim());
    return recipe && recipe.title && isWebUrl(recipe.url) ? recipe : null;
  } catch {
    return null; // malformed, skip
  }
}

// Distinct page URLs from the web search results in a reply
function searchResultUrls(blocks) {
  const urls = blocks
    .filter(b => b.type === 'web_search_tool_result' && Array.isArray(b.content))
    .flatMap(b => b.content.map(result => result.url))
    .filter(isWebUrl);
  return [...new Set(urls)];
}

// --- Features ---

async function extractRecipe(pageText, sourceUrl) {
  const { found, ...recipe } = await completeJson({
    system: `You are a recipe extraction assistant. Extract the recipe from the webpage text provided by the user.

- The summary captures the spirit and appeal of the dish based on what the author wrote, cutting through any lifestyle storytelling.
- Give servings only if stated.
- Only populate nutrition if it is explicitly stated in the text; otherwise set it to null.
- If you cannot find a recipe in the text, set "found" to false and leave the other fields empty.

Categories: ${CATEGORY_GUIDE}`,
    content: `Source URL: ${sourceUrl}\n\nWebpage text:\n${pageText}`,
    schema: RECIPE_SCHEMA,
  });

  if (!found) throw new Error('No recipe found');
  return recipe;
}

async function suggestCategories(title, summary, ingredients = []) {
  const ingredientNames = ingredients.slice(0, 10).map(i => i.name).join(', ');
  const { categories } = await completeJson({
    system: `Suggest categories for the recipe provided by the user.

${CATEGORY_GUIDE}

Example: ["Dinner", "Grilled", "Pork"]`,
    content: `Recipe title: ${title}\nSummary: ${summary || '(none)'}\nKey ingredients: ${ingredientNames || '(none)'}`,
    schema: CATEGORIES_SCHEMA,
  });
  return categories;
}

// Tested against Haiku 5.5, which was cheaper but added quantities up wrongly
async function generateGroceryList(ingredientLines) {
  return completeJson(groceryRequest(ingredientLines));
}

async function generateMealPlan(recipes, { mealCount, occasion, prepTime }) {
  const catalog = recipes.map(r => ({
    id: r.id,
    title: r.title,
    summary: r.summary ? r.summary.slice(0, 120) : '',
    categories: JSON.parse(r.categories || '[]'),
  }));

  return completeJson({
    system: `You are a meal planning assistant. From the recipe catalog provided by the user, select meals that best fit the given constraints.

If the catalog has fewer recipes than requested, fill as many slots as possible and explain the gap in "notes".
Vary the selections — avoid repeating the same cuisine or main ingredient back-to-back where possible.
Label slots naturally for the occasion (e.g. "Night 1", "Monday", "Course 1", etc.).`,
    content: `Number of meals: ${mealCount}\nOccasion: ${occasion || 'No special occasion'}\nTime available per meal: ${prepTime || 'No preference'}\n\nRecipe catalog:\n${JSON.stringify(catalog, null, 2)}`,
    schema: MEAL_PLAN_SCHEMA,
  });
}

async function discoverRecipesStreaming(query, onRecipe, { signal } = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const prompt = `Today's date is ${today}. Search the web for 5 diverse recipes matching: "${query}"

After searching, output EXACTLY 5 lines — one per recipe — in this format with NO other text:
RECIPE:{"title":"...","url":"https://...","summary":"2 sentences.","main_ingredients":["ing1","ing2","ing3","ing4"],"prep_time":"X minutes","cook_time":"X minutes","difficulty":"Easy"}

Each line must start with RECIPE: followed immediately by a valid JSON object. Use real URLs of individual recipes, taken from your search results.`;

  const emit = (line) => {
    const recipe = parseRecipeLine(line);
    if (recipe) onRecipe(recipe);
  };

  // A line can arrive in pieces, including across a paused turn
  let textBuffer = '';
  await runWebSearch({
    prompt,
    signal,
    onText: (text) => {
      textBuffer += text;
      const lines = textBuffer.split('\n');
      textBuffer = lines.pop() ?? '';
      lines.forEach(emit);
    },
  });
  emit(textBuffer);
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

  return completeJson({
    system: `You are a cooking assistant. Given ingredients the user has available and a catalog of their saved recipes, identify which recipes they can make or mostly make.

Rules:
- "can_make": true if they have ≥80% of the ingredients
- "can_make": false if they're missing more than 1–2 key ingredients
- Ignore pantry staples (salt, pepper, oil, water, butter) when checking availability
- Only include recipes with a reasonable match — skip recipes with no overlap`,
    content: `Available ingredients: ${ingredientsList.join(', ')}\n\nRecipe catalog:\n${JSON.stringify(catalog, null, 2)}`,
    schema: MATCHES_SCHEMA,
  });
}

async function extractRecipeFromImage(imageData, mediaType) {
  const { found, ...recipe } = await completeJson({
    system: `You are a recipe extraction assistant. Extract the recipe from the image provided by the user.

- The summary is one paragraph at most, describing the dish.
- Only populate nutrition if it is shown in the image; otherwise set it to null.
- If the image does not contain a recipe, set "found" to false and leave the other fields empty.
- Transcribe all text exactly as written, including any handwritten notes or annotations.

Categories: ${CATEGORY_GUIDE}`,
    content: [
      { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageData } },
      { type: 'text', text: 'Please extract the recipe from this image.' },
    ],
    schema: RECIPE_SCHEMA,
  });

  if (!found) throw new Error('No recipe found');
  return recipe;
}

async function searchWebForImages(title) {
  const blocks = await runWebSearch({
    prompt: `Search the web once for "${title} recipe", looking for recipe pages likely to have a good food photo. Then reply with only the word "done".`,
  });
  const thumbs = await Promise.all(
    searchResultUrls(blocks).slice(0, 5).map(url => fetchThumbnail(url).catch(() => null))
  );
  return thumbs.filter(Boolean);
}

async function estimateNutrition(ingredients, servings) {
  const ingredientList = ingredients.map(i =>
    [i.quantity, i.unit, i.name].filter(Boolean).join(' ')
  ).join('\n');

  return completeJson({
    model: FAST_MODEL,
    system: `You are a nutrition estimation assistant. Given a list of recipe ingredients and serving count, estimate the per-serving nutritional values.

Give all values as strings with units (e.g. '420 kcal', '28g', '580mg'), or null if you cannot reasonably estimate.`,
    content: `Servings: ${servings || 'unknown (estimate for 1 serving of the full recipe)'}\n\nIngredients:\n${ingredientList}`,
    schema: NUTRITION_SCHEMA,
  });
}

module.exports = {
  extractRecipe, extractRecipeFromImage, suggestCategories, generateMealPlan, generateGroceryList,
  discoverRecipesStreaming, suggestFromIngredients, estimateNutrition, searchWebForImages,
  readJson, parseRecipeLine, searchResultUrls, groceryRequest,
};
