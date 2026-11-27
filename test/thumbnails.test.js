const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parsePage, limiter } = require('../scraper');
const { stockQueries, isPixabayUrl, saveImageCopy } = require('../thumbnails');

test('recognises Pixabay picture links only', () => {
  assert.ok(isPixabayUrl('https://pixabay.com/get/abc_640.jpg'));
  assert.ok(isPixabayUrl('https://cdn.pixabay.com/photo/x.jpg'));
  assert.ok(!isPixabayUrl('https://notpixabay.com/x.jpg'));
  assert.ok(!isPixabayUrl('https://pixabay.com.evil.example/x.jpg'));
  assert.ok(!isPixabayUrl('/uploads/x.jpg'));
});

test('saves a copy of a picture and refuses anything else', async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'photos-test-')), 'uploads');
  const reply = type => async () => ({ data: Buffer.from('picture'), headers: { 'content-type': type } });

  const saved = await saveImageCopy('https://pixabay.com/get/a.jpg', dir, reply('image/jpeg; charset=binary'));
  assert.match(saved, /^\/uploads\/[0-9a-f-]+\.jpg$/);
  assert.equal(fs.readFileSync(path.join(dir, path.basename(saved)), 'utf8'), 'picture');

  await assert.rejects(saveImageCopy('https://pixabay.com/get/a.jpg', dir, reply('text/html')), /Not a supported picture/);
  assert.equal(fs.readdirSync(dir).length, 1);
});

const PAGE = 'https://food.example/recipes/stew';
const html = ({ recipeImage, og, twitter }) => `
  ${og ? `<meta property="og:image" content="${og}">` : ''}
  ${twitter ? `<meta name="twitter:image" content="${twitter}">` : ''}
  <script type="application/ld+json">${JSON.stringify({ '@type': 'Recipe', name: 'Stew', image: recipeImage })}</script>`;

test('offers the recipe photo before the link preview images', () => {
  const page = parsePage(html({ recipeImage: 'https://cdn.example/stew.jpg', og: 'https://cdn.example/share.jpg' }), PAGE);
  assert.deepEqual(page.images, ['https://cdn.example/stew.jpg', 'https://cdn.example/share.jpg']);
  assert.equal(page.thumbnail, 'https://cdn.example/stew.jpg');
});

test('reads image objects and lists, resolves relative addresses and drops repeats', () => {
  const page = parsePage(html({
    recipeImage: [{ '@type': 'ImageObject', url: '/img/a.jpg' }, 'b.jpg', 'c.jpg'],
    og: '/img/a.jpg',
    twitter: '//cdn.example/t.jpg?x=1&amp;y=2',
  }), PAGE);
  assert.deepEqual(page.images, [
    'https://food.example/img/a.jpg',
    'https://food.example/recipes/b.jpg',
    'https://cdn.example/t.jpg?x=1&y=2',
  ]);
});

test('ignores values that are not web addresses', () => {
  const page = parsePage(html({ recipeImage: { '@id': '#photo' }, og: 'data:image/png;base64,AAAA' }), PAGE);
  assert.deepEqual(page.images, []);
  assert.equal(page.thumbnail, null);
});

test('stock searches go from the dish name to something general', () => {
  assert.deepEqual(stockQueries('Easy Banana Bread Recipe (One Bowl!)'), ['banana bread', 'bread', 'meal']);
  assert.deepEqual(stockQueries("Emeril's Texas-Style Smoked Brisket Recipe"),
    ['texas smoked brisket', 'smoked brisket', 'brisket', 'meal']);
  assert.deepEqual(stockQueries('Shrimp Scampi with Lemon | Some Site'), ['shrimp scampi', 'scampi', 'meal']);
  assert.deepEqual(stockQueries(''), ['meal']);
});

test('the limiter never runs more than its maximum, and finishes everything', async () => {
  const run = limiter(2);
  let active = 0, peak = 0;
  const results = await Promise.all([1, 2, 3, 4, 5].map(n => run(async () => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    if (n === 2) throw new Error('boom');
    return n;
  }).catch(err => err.message)));
  assert.deepEqual(results, [1, 'boom', 3, 4, 5]);
  assert.equal(peak, 2);
});
