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

function findRecipeSchema($) {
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

  return candidates[0] || null;
}

function extractJsonLdRecipe(schema) {
  if (!schema) return null;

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

// Pictures a page offers, best first: the recipe's own photos, then the images
// meant for link previews. Sites sometimes give a broken one, so keep them all.
function pageImages($, schema, pageUrl) {
  const fromRecipe = [schema?.image].flat()
    .map(image => (typeof image === 'string' ? image : image?.url || image?.contentUrl))
    .filter(Boolean)
    .slice(0, 2);
  const fromTags = ['meta[property="og:image"]', 'meta[name="twitter:image"]']
    .map(selector => $(selector).attr('content'));

  const urls = [...fromRecipe, ...fromTags].map(value => {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
      const resolved = new URL(decodeHtmlEntities(value.trim()), pageUrl);
      return /^https?:$/.test(resolved.protocol) ? resolved.href : null;
    } catch {
      return null; // relative with nothing to resolve against, or not a URL
    }
  });
  return [...new Set(urls.filter(Boolean))];
}

function parsePage(html, pageUrl) {
  const $ = cheerio.load(html);
  const schema = findRecipeSchema($);
  const images = pageImages($, schema, pageUrl);
  return { $, images, thumbnail: images[0] || null, structuredRecipe: extractJsonLdRecipe(schema) };
}

// Responses that mean a site turned down the simple request
const REFUSED = [403, 429, 503];

// Runs at most `max` tasks at once; the rest wait their turn
function limiter(max) {
  let active = 0;
  const waiting = [];
  return async task => {
    if (active < max) active++;
    else await new Promise(resolve => waiting.push(resolve));
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

// A page of search results would otherwise open many browser tabs together
const pictureTab = limiter(2);

async function fetchPageImages(url) {
  try {
    const { data } = await safeGet(url, { headers: AXIOS_HEADERS, timeout: 8000, maxContentLength: 5 * 1024 * 1024 });
    return parsePage(data, url).images;
  } catch (err) {
    if (!REFUSED.includes(err.response?.status)) throw err;
  }
  // Load it in the browser, as import does. If that is refused too (for example
  // by a "Just a moment" check), give up straight away.
  const html = await pictureTab(() => fetchWithPuppeteer(url, { waitUntil: 'domcontentloaded', timeout: 20000, requireOk: true }));
  return parsePage(html, url).images;
}

async function fetchThumbnail(url) {
  return (await fetchPageImages(url))[0] || null;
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

async function fetchWithPuppeteer(url, { waitUntil = 'networkidle2', timeout = 45000, requireOk = false } = {}) {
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
    const response = await page.goto(url, { waitUntil, timeout });
    if (blockedNavigation) throw new BlockedUrlError();
    if (requireOk && !response?.ok()) throw new Error(`the page refused the browser too (${response?.status()})`);
    return await page.content();
  } catch (err) {
    throw blockedNavigation ? new BlockedUrlError() : err;
  } finally {
    await page.close().catch(() => {});
  }
}

const MIN_TEXT = 200; // less than this can't be a recipe
const MAX_TEXT = 8000;

// The page's readable text. A page that fits is sent whole. A longer one is
// narrowed to the first part holding a real amount of text, because sites also
// give small menus and labels names like "content" and "recipe".
function pageText($) {
  $('script, style, nav, footer, header, iframe, .ad, .ads, .advertisement, .social-share, .comments').remove();
  const read = el => $(el).text().replace(/\s+/g, ' ').trim();
  const whole = read($('body'));
  if (whole.length <= MAX_TEXT) return whole;
  const part = $('article, main, [class*="recipe"], [class*="content"]').toArray()
    .map(read).find(text => text.length >= 500);
  const text = part || whole;
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}...` : text;
}

async function fetchPageContent(url) {
  // Text from the first request that may be missing parts added by JavaScript
  let partial = null;

  // Fast path: try axios first (no browser overhead)
  try {
    const { data } = await safeGet(url, { headers: AXIOS_HEADERS, timeout: 12000, maxContentLength: 5 * 1024 * 1024 });
    const { $, thumbnail, structuredRecipe } = parsePage(data, url);

    if (structuredRecipe && structuredRecipe.ingredients.length > 0) {
      return { text: null, thumbnail, structuredRecipe };
    }

    // No JSON-LD but we have HTML — extract text for Claude to parse
    const text = pageText($);
    if (text.length >= MIN_TEXT) {
      const result = { text, thumbnail, structuredRecipe: null };
      if (/ingredient/i.test(text)) return result;
      partial = result;
    }
  } catch (err) {
    if (isBlockedUrlError(err)) throw err; // never retry a blocked address in the browser
    console.log(`Axios fast-path failed for ${url}: ${err.message} — falling back to Puppeteer`);
  }

  // Puppeteer fallback for JS-rendered pages or blocked requests
  let html;
  try {
    html = await fetchWithPuppeteer(url);
  } catch (err) {
    if (partial && !isBlockedUrlError(err)) return partial;
    throw err;
  }
  const { $, thumbnail, structuredRecipe } = parsePage(html, url);

  if (structuredRecipe && structuredRecipe.ingredients.length > 0) {
    return { text: null, thumbnail, structuredRecipe };
  }

  const text = pageText($);
  if (text.length >= MIN_TEXT) return { text, thumbnail, structuredRecipe: null };
  if (partial) return partial;
  // Asked to read an empty page, the AI could only guess
  throw new Error("Couldn't find any recipe text on that page. Try Upload recipe photo instead.");
}

module.exports = {
  fetchPageContent, fetchPageImages, fetchThumbnail, closeBrowser, limiter,
  parsePage, pageText, parseIngredient, decodeHtmlEntities,
};
