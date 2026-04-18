const axios = require('axios');
const cheerio = require('cheerio');

async function fetchPageContent(url) {
  const response = await axios.get(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.5',
    },
    timeout: 15000,
    maxRedirects: 5,
  });

  const $ = cheerio.load(response.data);

  // Remove noise elements
  $('script, style, nav, footer, header, iframe, .ad, .ads, .advertisement, .social-share, .comments').remove();

  // Try to get thumbnail from og:image or first relevant image
  const thumbnail =
    $('meta[property="og:image"]').attr('content') ||
    $('meta[name="twitter:image"]').attr('content') ||
    null;

  // Extract main text content — prefer article/main, fall back to body
  const mainEl = $('article, main, [class*="recipe"], [class*="content"]').first();
  const textContent = (mainEl.length ? mainEl : $('body')).text().replace(/\s+/g, ' ').trim();

  // Cap at ~8000 chars to stay within reasonable token budget
  const truncated = textContent.length > 8000 ? textContent.slice(0, 8000) + '...' : textContent;

  return { text: truncated, thumbnail };
}

module.exports = { fetchPageContent };
