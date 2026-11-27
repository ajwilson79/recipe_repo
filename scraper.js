const puppeteer = require('puppeteer');
const cheerio = require('cheerio');
const { assertPublicUrl, safeGet, isBlockedUrlError, BlockedUrlError } = require('./url-guard');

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

const QUANTITY_RE = /^([\d\s¼-¾⅐-⅞\/\-\.]+)/;

// Leaves the entity as written if the number is not a valid character
function fromCodePoint(code, entity) {
  return code <= 0x10FFFF ? String.fromCodePoint(code) : entity;
}

function decodeHtmlEntities(str) {
  if (!str) return str;
  return str
    .replace(/&#(\d+);/g, (entity, code) => fromCodePoint(Number(code), entity))
    .replace(/&#x([0-9a-f]+);/gi, (entity, hex) => fromCodePoint(parseInt(hex, 16), entity))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&ldquo;/g, '“')
    .replace(/&rdquo;/g, '”')
    .replace(/&lsquo;/g, '‘')
    .replace(/&rsquo;/g, '’')
    .replace(/&hellip;/g, '…')
    .replace(/&frac12;/g, '½')
    .replace(/&frac14;/g, '¼')
    .replace(/&frac34;/g, '¾')
    .replace(/&deg;/g, '°')
    .replace(/&reg;/g, '®')
    .replace(/&trade;/g, '™')
    .replace(/&copy;/g, '©')
    .replace(/&bull;/g, '•')
    .replace(/&middot;/g, '·')
    .replace(/&eacute;/g, 'é')
    .replace(/&egrave;/g, 'è')
    .replace(/&ecirc;/g, 'ê')
    .replace(/&agrave;/g, 'à')
    .replace(/&aacute;/g, 'á')
    .replace(/&oacute;/g, 'ó')
    .replace(/&uacute;/g, 'ú')
    .replace(/&iacute;/g, 'í')
    .replace(/&ntilde;/g, 'ñ')
    .replace(/&ccedil;/g, 'ç');
}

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

// Instructions may be one string, a list of steps, or sections that contain steps
function instructionSteps(node) {
  if (!node) return [];
  if (typeof node === 'string') return node.split(/\r?\n/).map(s => s.trim());
  if (Array.isArray(node)) return node.flatMap(instructionSteps);
  if (node.itemListElement) return instructionSteps(node.itemListElement);
  return [node.text || node.name || ''];
}

function extractJsonLdRecipe($) {
  const candidates = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const data = JSON.parse($(el).html());
      // A script may hold one object, a list of them, or an @graph
      const items = [data].flat().flatMap(d => (Array.isArray(d?.['@graph']) ? d['@graph'] : [d]));
      for (const item of items) {
        if (!item) continue;
        if (item['@type'] === 'Recipe' || (Array.isArray(item['@type']) && item['@type'].includes('Recipe'))) {
          candidates.push(item);
        }
      }
    } catch { /* malformed JSON-LD, skip */ }
  });

  if (!candidates.length) return null;
  const schema = candidates[0];

  // Parse servings from recipeYield ("4 servings", "4", ["4"])
  let servings = null;
  const yieldRaw = Array.isArray(schema.recipeYield) ? schema.recipeYield[0] : schema.recipeYield;
  if (yieldRaw != null) {
    const m = String(yieldRaw).match(/\d+/);
    if (m) servings = parseInt(m[0], 10);
  }

  // Parse nutrition from schema NutritionInformation
  let nutrition = null;
  if (schema.nutrition) {
    const n = schema.nutrition;
    const candidate = {
      calories: n.calories || null,
      protein: n.proteinContent || null,
      carbs: n.carbohydrateContent || null,
      fat: n.fatContent || null,
      fiber: n.fiberContent || null,
      sugar: n.sugarContent || null,
      sodium: n.sodiumContent || null,
    };
    if (Object.values(candidate).some(Boolean)) nutrition = candidate;
  }

  return {
    title: decodeHtmlEntities(schema.name || ''),
    summary: decodeHtmlEntities(schema.description || ''),
    servings,
    nutrition,
    ingredients: [schema.recipeIngredient || []].flat().map(s => parseIngredient(decodeHtmlEntities(String(s)))),
    instructions: instructionSteps(schema.recipeInstructions).map(decodeHtmlEntities).filter(Boolean),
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
  const { data } = await safeGet(url, { headers: AXIOS_HEADERS, timeout: 8000, maxContentLength: 3 * 1024 * 1024 });
  const $ = cheerio.load(data);
  return $('meta[property="og:image"]').attr('content') ||
    $('meta[name="twitter:image"]').attr('content') ||
    null;
}

// Singleton Puppeteer browser — launched on first use, reused across requests.
// The launch promise is cached so simultaneous requests share one browser.
let browserPromise = null;

function getBrowser() {
  if (!browserPromise) {
    const launch = puppeteer.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      // server.js closes the browser during shutdown
      handleSIGINT: false,
      handleSIGTERM: false,
    });
    // Start a fresh browser next time if this one fails to launch or goes away
    const forget = () => { if (browserPromise === launch) browserPromise = null; };
    launch.then(browser => browser.once('disconnected', forget), forget);
    browserPromise = launch;
  }
  return browserPromise;
}

async function closeBrowser() {
  const launch = browserPromise;
  browserPromise = null;
  if (launch) await launch.then(browser => browser.close()).catch(() => {});
}

const SKIPPED_RESOURCES = ['image', 'media', 'font', 'stylesheet'];

async function fetchWithPuppeteer(url) {
  await assertPublicUrl(url);
  const browser = await getBrowser();
  const page = await browser.newPage();
  let blockedNavigation = false;
  try {
    await page.setUserAgent(AXIOS_HEADERS['User-Agent']);
    await page.setRequestInterception(true);
    page.on('request', async req => {
      try {
        if (SKIPPED_RESOURCES.includes(req.resourceType())) return await req.abort();
        if (!/^(data|blob):/.test(req.url())) {
          try {
            await assertPublicUrl(req.url());
          } catch (err) {
            if (isBlockedUrlError(err) && req.isNavigationRequest() && req.frame() === page.mainFrame()) {
              blockedNavigation = true;
            }
            return await req.abort('blockedbyclient');
          }
        }
        await req.continue();
      } catch { /* the page closed while the request was being checked */ }
    });
    await page.goto(url, { waitUntil: 'networkidle2', timeout: 45000 });
    if (blockedNavigation) throw new BlockedUrlError();
    return await page.content();
  } catch (err) {
    throw blockedNavigation ? new BlockedUrlError() : err;
  } finally {
    await page.close().catch(() => {});
  }
}

async function fetchPageContent(url) {
  // Fast path: try axios first (no browser overhead)
  try {
    const { data } = await safeGet(url, { headers: AXIOS_HEADERS, timeout: 12000, maxContentLength: 5 * 1024 * 1024 });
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
    if (isBlockedUrlError(err)) throw err; // never retry a blocked address in the browser
    console.log(`Axios fast-path failed for ${url}: ${err.message} — falling back to Puppeteer`);
  }

  // Puppeteer fallback for JS-rendered pages or blocked requests
  const html = await fetchWithPuppeteer(url);
  const { $, thumbnail, structuredRecipe } = parsePage(html);

  if (structuredRecipe && structuredRecipe.ingredients.length > 0) {
    return { text: null, thumbnail, structuredRecipe };
  }

  $('script, style, nav, footer, header, iframe, .ad, .ads, .advertisement, .social-share, .comments').remove();
  const mainEl = $('article, main, [class*="recipe"], [class*="content"]').first();
  const textContent = (mainEl.length ? mainEl : $('body')).text().replace(/\s+/g, ' ').trim();
  const truncated = textContent.length > 8000 ? textContent.slice(0, 8000) + '...' : textContent;

  return { text: truncated, thumbnail, structuredRecipe: null };
}

module.exports = { fetchPageContent, fetchThumbnail, closeBrowser, parsePage, parseIngredient, decodeHtmlEntities };
