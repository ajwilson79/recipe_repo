const Anthropic = require('@anthropic-ai/sdk');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const MODEL = 'claude-sonnet-4-5';

const CATEGORY_GUIDE = `Choose 2–5 tags from these groups (use the exact strings shown):
- Meal type: Breakfast, Brunch, Lunch, Dinner, Dessert, Snack, Appetizer, Side Dish, Drink, Sauce & Condiment
- Cuisine: American, Italian, Mexican, Asian, Mediterranean, French, Indian, Japanese, Thai, Greek, Southern, BBQ
- Method: Baked, Grilled, Smoked, Stovetop, Slow Cooker, Instant Pot, Air Fryer, No-Cook, Deep Fried, Sheet Pan
- Dietary: Vegetarian, Vegan, Gluten-Free, Dairy-Free, Keto, Low-Carb, Healthy, Paleo
- Main ingredient: Chicken, Beef, Pork, Lamb, Seafood, Pasta, Rice, Salad, Soup, Sandwich, Egg, Tofu
- Occasion: Quick & Easy, Comfort Food, Game Day, Holiday, Meal Prep, Date Night, Weeknight`;

async function extractRecipe(pageText, sourceUrl) {
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 2048,
    messages: [
      {
        role: 'user',
        content: `You are a recipe extraction assistant. Extract the recipe from the following webpage text and return ONLY raw JSON — no markdown, no backticks, no code fences, no explanation. Your entire response must be a single JSON object and nothing else.

The JSON must have exactly these fields:
{
  "title": "string — recipe name",
  "summary": "string — 1 paragraph max, capturing the spirit and appeal of the dish based on what the author wrote, cutting through any lifestyle storytelling",
  "ingredients": [
    { "quantity": "string or null", "unit": "string or null", "name": "string" }
  ],
  "instructions": ["string — each step as a complete sentence or short paragraph"],
  "categories": ["string — 2-5 category tags. ${CATEGORY_GUIDE}"]
}

If you cannot find a recipe in the text, return: { "error": "No recipe found" }

Source URL: ${sourceUrl}

Webpage text:
${pageText}`,
      },
    ],
  });

  const raw = message.content[0].text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const parsed = JSON.parse(raw);
  if (parsed.error) throw new Error(parsed.error);
  return parsed;
}

async function suggestCategories(title, summary, ingredients = []) {
  const ingredientNames = ingredients.slice(0, 10).map(i => i.name).join(', ');
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 256,
    messages: [
      {
        role: 'user',
        content: `Suggest categories for this recipe and return ONLY a raw JSON array of strings — no markdown, no explanation.

Recipe title: ${title}
Summary: ${summary || '(none)'}
Key ingredients: ${ingredientNames || '(none)'}

${CATEGORY_GUIDE}

Return a JSON array like: ["Dinner", "Grilled", "Pork"]`,
      },
    ],
  });

  const raw = message.content[0].text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [];
}

async function generateGroceryList(ingredientStrings) {
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 2048,
    messages: [
      {
        role: 'user',
        content: `You are a grocery list assistant. Given the following list of raw ingredient strings from multiple recipes, consolidate and categorize them into a final grocery list.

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
}

Raw ingredients:
${ingredientStrings.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
      },
    ],
  });

  const raw = message.content[0].text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(raw);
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
    messages: [
      {
        role: 'user',
        content: `You are a meal planning assistant. From the recipe catalog below, select ${mealCount} meal(s) that best fit the constraints and return ONLY raw JSON — no markdown, no backticks, no explanation.

Constraints:
- Number of meals: ${mealCount}
- Occasion: ${occasion || 'No special occasion'}
- Time available per meal: ${prepTime || 'No preference'}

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
}

Recipe catalog:
${JSON.stringify(catalog, null, 2)}`,
      },
    ],
  });

  const raw = message.content[0].text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(raw);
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

    // Flush any remaining buffered line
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

module.exports = { extractRecipe, suggestCategories, generateMealPlan, generateGroceryList, discoverRecipesStreaming };
