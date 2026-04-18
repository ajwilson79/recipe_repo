const Anthropic = require('@anthropic-ai/sdk');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const MODEL = 'claude-sonnet-4-20250514';

async function extractRecipe(pageText, sourceUrl) {
  const message = await client.messages.create({
    model: MODEL,
    max_tokens: 2048,
    messages: [
      {
        role: 'user',
        content: `You are a recipe extraction assistant. Extract the recipe from the following webpage text and return ONLY valid JSON — no markdown, no explanation, just the raw JSON object.

The JSON must have exactly these fields:
{
  "title": "string — recipe name",
  "summary": "string — 1 paragraph max, capturing the spirit and appeal of the dish based on what the author wrote, cutting through any lifestyle storytelling",
  "ingredients": [
    { "quantity": "string or null", "unit": "string or null", "name": "string" }
  ],
  "instructions": ["string — each step as a complete sentence or short paragraph"]
}

If you cannot find a recipe in the text, return: { "error": "No recipe found" }

Source URL: ${sourceUrl}

Webpage text:
${pageText}`,
      },
    ],
  });

  const raw = message.content[0].text.trim();
  const parsed = JSON.parse(raw);
  if (parsed.error) throw new Error(parsed.error);
  return parsed;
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
- Return ONLY valid JSON — no markdown, no explanation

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

  const raw = message.content[0].text.trim();
  return JSON.parse(raw);
}

module.exports = { extractRecipe, generateGroceryList };
