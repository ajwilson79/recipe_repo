const puppeteer = require('puppeteer');
const cheerio = require('cheerio');
const axios = require('axios');

const AXIOS_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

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

function parsePage(html) {
  const $ = cheerio.load(html);
  const thumbnail =
    $('meta[property="og:image"]').attr('content') ||
    $('meta[name="twitter:image"]').attr('content') ||
    null;
  const structuredRecipe = extractJsonLdRecipe($);
  return { $, thumbnail, structuredRecipe };
}

async function fetchThumbnail(url) {
  const { data } = await axios.get(url, { headers: AXIOS_HEADERS, timeout: 8000, maxContentLength: 3 * 1024 * 1024 });
  const $ = cheerio.load(data);
  return $('meta[property="og:image"]').attr('content') ||
    $('meta[name="twitter:image"]').attr('content') ||
    null;
}

async function fetchPageContent(url) {
  // Fast path: try axios first (no browser overhead)
  try {
    const { data } = await axios.get(url, { headers: AXIOS_HEADERS, timeout: 12000, maxContentLength: 5 * 1024 * 1024 });
    const { $, thumbnail, structuredRecipe } = parsePage(data);

    if (structuredRecipe && structuredRecipe.ingredients.length > 0) {
      return { text: null, thumbnail, structuredRecipe };
    }

    // No JSON-LD but we have HTML — extract text for Claude to parse
    $('script, style, nav, footer, header, iframe, .ad, .ads, .advertisement, .social-share, .comments').remove();
    const mainEl = $('article, main, [class*="recipe"], [class*="content"]').first();
    const textContent = (mainEl.length ? mainEl : $('body')).text().replace(/\s+/g, ' ').trim();
    if (textContent.length > 200) {
      const truncated = textContent.length > 8000 ? textContent.slice(0, 8000) + '...' : textContent;
      return { text: truncated, thumbnail, structuredRecipe: null };
    }
  } catch (err) {
    console.log(`Axios fast-path failed for ${url}: ${err.message} — falling back to Puppeteer`);
  }

  // Puppeteer fallback for JS-rendered pages or blocked requests
  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  try {
    const page = await browser.newPage();
    await page.setUserAgent(AXIOS_HEADERS['User-Agent']);
    await page.setRequestInterception(true);
    page.on('request', req => {
      if (['image', 'media', 'font', 'stylesheet'].includes(req.resourceType())) req.abort();
      else req.continue();
    });
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });

    const html = await page.content();
    const { $, thumbnail, structuredRecipe } = parsePage(html);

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

module.exports = { fetchPageContent, fetchThumbnail };
