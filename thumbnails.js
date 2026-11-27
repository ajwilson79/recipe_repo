// Pictures for recipes: from the recipe's own page, with stock photos as a backup.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const { fetchPageImages } = require('./scraper');
const { safeGet, isBlockedUrlError } = require('./url-guard');

// Picture formats the app stores, with their file extensions
const IMAGE_EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

// Pixabay's picture links expire after a day, so a chosen one has to be copied
function isPixabayUrl(url) {
  try {
    const { hostname } = new URL(url);
    return hostname === 'pixabay.com' || hostname.endsWith('.pixabay.com');
  } catch {
    return false;
  }
}

// Downloads a picture into the uploads folder and returns its address in the app
async function saveImageCopy(url, uploadsDir, get = safeGet) {
  const { data, headers } = await get(url, { responseType: 'arraybuffer', timeout: 15000, maxContentLength: 8 * 1024 * 1024 });
  const type = String(headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const extension = IMAGE_EXTENSIONS[type];
  if (!extension) throw new Error(`Not a supported picture (${type || 'unknown type'})`);

  fs.mkdirSync(uploadsDir, { recursive: true });
  const filename = `${crypto.randomUUID()}.${extension}`;
  fs.writeFileSync(path.join(uploadsDir, filename), Buffer.from(data));
  return `/uploads/${filename}`;
}

// Search Pixabay for food stock photos
async function searchPixabay(query) {
  const key = process.env.PIXABAY_API_KEY;
  if (!key) return [];
  const q = encodeURIComponent(query.slice(0, 100)); // Pixabay rejects longer searches
  const { data } = await axios.get(
    `https://pixabay.com/api/?key=${key}&q=${q}&image_type=photo&category=food&per_page=6&safesearch=true&min_width=400`,
    { timeout: 8000 }
  );
  return (data.hits || []).map(h => h.webformatURL).filter(Boolean);
}

// Words in recipe titles that don't describe the dish
const FILLER = new Set(('a an the and or of for in on to my our how make made best ever easy quick simple ' +
  'perfect classic favorite homemade recipe recipes better than style minute minutes').split(' '));

// Searches to try for a recipe title, from most to least specific
function stockQueries(title) {
  const dish = String(title).toLowerCase()
    .replace(/\([^)]*\)/g, ' ')                  // asides: "(one bowl!)"
    .split(/\s+with\s+|\s+-\s+|\s*[|:–—]\s*/)[0] // trailing extras
    .replace(/['’]s\b/g, '');
  const words = dish.split(/[^\p{L}]+/u).filter(word => word.length > 1 && !FILLER.has(word));
  const queries = [3, 2, 1].map(count => words.slice(-count).join(' '));
  return [...new Set([...queries, 'meal'].filter(Boolean))];
}

async function findStockImage(title) {
  for (const query of stockQueries(title)) {
    const [first] = await searchPixabay(query);
    if (first) return first;
  }
  return null;
}

// Candidate pictures for a search result, best first. The browser shows the first
// one that loads; the stock photo is there in case none from the page does.
async function cardImages(url, title) {
  const [fromPage, stock] = await Promise.all([
    fetchPageImages(url).catch(err => {
      if (isBlockedUrlError(err)) throw err;
      console.log(`No picture from ${url}: ${err.message}`);
      return [];
    }),
    findStockImage(title).catch(err => {
      console.log(`Stock photo search failed: ${err.message}`);
      return null;
    }),
  ]);
  return [
    ...fromPage.map(image => ({ url: image, source: 'page' })),
    ...(stock ? [{ url: stock, source: 'stock' }] : []),
  ];
}

module.exports = {
  IMAGE_EXTENSIONS, isPixabayUrl, saveImageCopy,
  searchPixabay, stockQueries, findStockImage, cardImages,
};
