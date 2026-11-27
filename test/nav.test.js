const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { THEMES } = require('../public/theme');

// Each page and the address its own navigation link points to
const PAGES = {
  'index.html': '/', 'discover.html': '/discover.html',
  'planner.html': '/planner.html', 'list.html': '/list.html',
};

function header(file) {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
  return html.match(/<header>[\s\S]*?<\/header>/)[0].replace(/\r/g, '');
}

const links = html => [...html.match(/<nav class="site-nav"[\s\S]*?<\/nav>/)[0].matchAll(/<a href="([^"]+)"([^>]*)>([^<]+)<\/a>/g)]
  .map(([, href, attributes, label]) => ({ href, label, current: attributes.includes('aria-current="page"') }));

test('every page offers the same links in the same order', () => {
  for (const file of Object.keys(PAGES)) {
    assert.deepEqual(links(header(file)).map(l => [l.label, l.href]),
      [['Recipes', '/'], ['Discover', '/discover.html'], ['Planner', '/planner.html'], ['List', '/list.html']], file);
  }
});

test('each page marks only its own link as current', () => {
  for (const [file, own] of Object.entries(PAGES)) {
    assert.deepEqual(links(header(file)).filter(l => l.current).map(l => l.href), [own], file);
  }
});

test('the headers differ only in which link is current', () => {
  const [first, ...rest] = Object.keys(PAGES).map(file => header(file).replace(' aria-current="page"', ''));
  for (const other of rest) assert.equal(other, first);
});

// The picker is part of the page, not added by script, so the header never shifts
test('every page has the theme picker, listing every theme', () => {
  const expected = [['auto', 'Auto'], ...Object.entries(THEMES).map(([id, theme]) => [id, theme.name])];
  for (const file of Object.keys(PAGES)) {
    const options = [...header(file).matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)].map(m => [m[1], m[2]]);
    assert.deepEqual(options, expected, file);
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
    assert.match(html, /<\/header>\s*<script>syncThemePicker\(\);<\/script>/, file);
  }
});
