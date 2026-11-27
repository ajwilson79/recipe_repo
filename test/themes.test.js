const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { THEMES, resolveTheme } = require('../public/theme');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');
const themesCss = read('themes.css');
const styleCss = read('style.css');

// The custom properties declared in the block that starts with this selector
function tokens(selector) {
  const start = themesCss.indexOf(`\n${selector} {`);
  assert.notEqual(start, -1, `no block for ${selector}`);
  const block = themesCss.slice(start, themesCss.indexOf('\n}', start));
  return Object.fromEntries([...block.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
}

const base = tokens(':root');
const themeTokens = id => (id === 'garden' ? base : { ...base, ...tokens(`[data-theme="${id}"]`) });

// Shape tokens a theme may simply inherit from the default
const OPTIONAL = /^--(radius|line|float|knob|bar-border|bar-hover|photo-filter|tagline-style)/;

function rgba(value) {
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map(c => c + c).join('') : hex[1];
    return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)).concat(1);
  }
  const fn = value.match(/^rgba?\(([^)]+)\)$/);
  assert.ok(fn, `not a plain colour: ${value}`);
  const parts = fn[1].split(',').map(Number);
  return parts.length === 3 ? parts.concat(1) : parts;
}

// WCAG contrast ratio; see-through colours are laid over what is beneath them
function contrast(foreground, background, under) {
  const blend = (top, bottom) => top.slice(0, 3).map((c, i) => c * top[3] + bottom[i] * (1 - top[3])).concat(1);
  const bg = blend(rgba(background), rgba(under));
  const fg = blend(rgba(foreground), bg);
  const luminance = colour => colour.slice(0, 3)
    .map(c => c / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [high, low] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

const PAIRS = [
  ['text', 'bg'], ['text', 'surface'], ['text-muted', 'bg'], ['text-muted', 'surface'],
  ['primary', 'bg'], ['primary', 'surface'], ['primary', 'tint'], ['primary', 'panel-tint'],
  ['on-primary', 'primary'], ['on-primary', 'primary-hover'], ['on-primary', 'badge-bg'],
  ['on-secondary', 'secondary'], ['on-secondary', 'secondary-hover'], ['on-danger', 'danger'],
  ['secondary', 'surface'], ['danger', 'surface'], ['easy', 'surface'], ['medium', 'surface'],
  ['on-tint', 'tint-strong'], ['panel-text', 'panel-tint'], ['warn-text', 'warn-bg'],
  ['bar-text', 'bar-bg'], ['header-title', 'header-bg'], ['header-text', 'header-bg'],
  ['hero-button-text', 'hero-button-bg'], ['float-ink', 'float-bg'],
  ['nav-current-text', 'nav-current-bg'],
];

for (const id of Object.keys(THEMES)) {
  test(`${id}: defines every token it needs`, () => {
    if (id === 'garden') return;
    const own = tokens(`[data-theme="${id}"]`);
    const missing = Object.keys(base).filter(name => !(name in own) && !OPTIONAL.test(name));
    assert.deepEqual(missing, []);
    assert.deepEqual(Object.keys(own).filter(name => !(name in base)), [], 'unknown token names');
  });

  test(`${id}: text is readable on its backgrounds`, () => {
    const t = themeTokens(id);
    const minimum = id === 'high-contrast' ? 7 : 4.5;
    const failures = PAIRS.map(([fg, bg]) => [fg, bg, contrast(t[`--${fg}`], t[`--${bg}`], t['--bg'])])
      // The cook badge and photo buttons sit over pictures, so they only need 4.5
      .filter(([, bg, ratio]) => ratio < (/badge|float/.test(bg) ? 4.5 : minimum))
      .map(([fg, bg, ratio]) => `${fg} on ${bg}: ${ratio.toFixed(2)}`);
    assert.deepEqual(failures, []);
  });
}

test('every token used by style.css is defined', () => {
  const used = new Set([...styleCss.matchAll(/var\((--[a-z0-9-]+)/g)].map(m => m[1]));
  assert.deepEqual([...used].filter(name => !(name in base)), []);
});

test('style.css leaves colours to the themes', () => {
  // White text over photos and the always-dark hero is the one exception
  const hex = [...styleCss.matchAll(/#[0-9a-f]{3,8}\b(?![\w-]*\s*[{,])/gi)].map(m => m[0].toLowerCase());
  assert.deepEqual(hex.filter(c => c !== '#fff' && c !== '#ffb3b3'), []);
  const tinted = [...styleCss.matchAll(/rgba?\(([^)]+)\)/g)]
    .map(m => m[1].split(',').slice(0, 3).join(','))
    .filter(rgb => rgb !== '0,0,0' && rgb !== '255,255,255');
  assert.deepEqual(tinted, []);
});

test('resolveTheme handles auto, unknown and missing choices', () => {
  assert.equal(resolveTheme('auto', true), 'evening');
  assert.equal(resolveTheme('auto', false), 'garden');
  assert.equal(resolveTheme('blueberry', true), 'blueberry');
  for (const bad of [null, undefined, '', 'neon', 'toString', '__proto__']) {
    assert.equal(resolveTheme(bad, true), 'garden', String(bad));
  }
});
