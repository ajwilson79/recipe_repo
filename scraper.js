const puppeteer = require('puppeteer');
const cheerio = require('cheerio');

const UNITS = new Set([
  'cup','cups','tbsp','tablespoon','tablespoons','tsp','teaspoon','teaspoons',
  'oz','ounce','ounces','lb','pound','pounds','g','gram','grams','kg','kilogram',
  'ml','milliliter','milliliters','l','liter','liters','pinch','clove','cloves',
  'can','cans','package','pkg','stick','sticks','bunch','handful','slice','slices',
  'piece','pieces','sprig','sprigs','inch','inches',
]);

const QUANTITY_RE = /^([\d\s\u00BC-\u00BE\u2150-\u215E\/\-\.]+)/;

function parseIngredient(str) {
  const s = str.trim();
  const qMatch = s.match(QUANTITY_RE);
  const quantity = qMatch ? qMatch[1].trim() : null;
  const rest = quantity ? s.slice(quantity.length).trim() : s;
  const words = rest.split(/\s+/);
  const unit = words.length > 1 && UNITS.has(words[0].toLowerCase().replace(/\.$/, ''))
    ? words[0]
    : null;
  const name = unit ? words.slice(1).join(' ') : rest;
  return { quantity, unit, name };
}

function extractInstructionText(step) {
  if (typeof step === 'string') return step;
  return step.text || step.name || '';
}

function extractJsonLdRecipe($) {
  const candidates = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const data = JSON.parse($(el).html());
      const items = Array.isArray(data['@graph']) ? data['@graph'] : [data];
      for (const item of items) {
        if (item['@type'] === 'Recipe' || (Array.isArray(item['@type']) && item['@type'].includes('Recipe'))) {
          candidates.push(item);
        }
      }
    } catch { /* malformed JSON-LD, skip */ }
  });

  if (!candidates.length) return null;
  const schema = candidates[0];

  return {
    title: schema.name || '',
    summary: schema.description || '',
    ingredients: (schema.recipeIngredient || []).map(parseIngredient),
    instructions: (schema.recipeInstructions || []).map(extractInstructionText).filter(Boolean),
  };
}

async function fetchPageContent(url) {
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const page = await browser.newPage();
    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    );
    await page.setRequestInterception(true);
    page.on('request', req => {
      if (['image', 'media', 'font', 'stylesheet'].includes(req.resourceType())) req.abort();
      else req.continue();
    });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });

    const html = await page.content();
    const $ = cheerio.load(html);

    const thumbnail =
      $('meta[property="og:image"]').attr('content') ||
      $('meta[name="twitter:image"]').attr('content') ||
      null;

    const structuredRecipe = extractJsonLdRecipe($);
    if (structuredRecipe) return { text: null, thumbnail, structuredRecipe };

    $('script, style, nav, footer, header, iframe, .ad, .ads, .advertisement, .social-share, .comments').remove();
    const mainEl = $('article, main, [class*="recipe"], [class*="content"]').first();
    const textContent = (mainEl.length ? mainEl : $('body')).text().replace(/\s+/g, ' ').trim();
    const truncated = textContent.length > 8000 ? textContent.slice(0, 8000) + '...' : textContent;

    return { text: truncated, thumbnail, structuredRecipe: null };
  } finally {
    await browser.close();
  }
}

module.exports = { fetchPageContent };
