// Halving and doubling ingredient amounts, shared by the server and the browser.
// Only amounts change: numbers inside brackets or later in a line (can sizes,
// "from 1/4 bunch") describe the ingredient and are left as written.
(function () {
  const FACTORS = [0.5, 1, 2];
  const label = factor => (factor === 0.5 ? '½×' : `${factor}×`);

  const VULGAR = {
    '¼': 1 / 4, '½': 1 / 2, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5,
    '⅘': 4 / 5, '⅙': 1 / 6, '⅚': 5 / 6, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8,
  };
  const V = `[${Object.keys(VULGAR).join('')}]`;
  // One number: "1 1/2", "1-1/2", "1½", "1 ½", "3/4", "14.5", ".5" or "½"
  const NUMBER = [
    String.raw`\d+(?:\s+|-)\d+[/⁄]\d+`, String.raw`\d+\s*${V}`, String.raw`\d+[/⁄]\d+`,
    String.raw`\d*\.\d+`, String.raw`\d+`, V,
  ].join('|');

  function valueOf(text) {
    const vulgar = VULGAR[text.slice(-1)];
    if (vulgar) return (Number(text.slice(0, -1).trim()) || 0) + vulgar;
    const fraction = text.match(/^(?:(\d+)(?:\s+|-))?(\d+)[/⁄](\d+)$/);
    if (fraction) return Number(fraction[1] || 0) + Number(fraction[2]) / Number(fraction[3]);
    return Number(text);
  }

  const SHOWN = [
    [1 / 16, '1/16'], [1 / 8, '⅛'], [1 / 6, '⅙'], [1 / 4, '¼'], [1 / 3, '⅓'], [3 / 8, '⅜'], [1 / 2, '½'],
    [5 / 8, '⅝'], [2 / 3, '⅔'], [3 / 4, '¾'], [5 / 6, '⅚'], [7 / 8, '⅞'],
  ];

  // A number as a cook would write it
  function format(value) {
    const whole = Math.floor(value + 0.005);
    const rest = value - whole;
    if (Math.abs(rest) < 0.01) return String(whole);
    const match = SHOWN.find(([size]) => Math.abs(rest - size) < 0.01);
    if (match) return whole ? `${whole} ${match[1]}` : match[1];
    return String(Math.round(value * 100) / 100);
  }

  // Every amount in a quantity such as "2", "8-10" or "6 to 8"
  function scaleQuantity(quantity, factor) {
    const pattern = new RegExp(String.raw`\([^)]*\)|(${NUMBER})`, 'g');
    return String(quantity).replace(pattern, (found, number) => {
      if (!number) return found; // something in brackets
      const value = valueOf(number);
      return Number.isFinite(value) ? format(value * factor) : found;
    });
  }

  // The second half of a range that ended up after the quantity: "to 8 slices"
  const RANGE_END = new RegExp(String.raw`^(\s*(?:-|–|—|to\s|or\s)\s*)(${NUMBER})`);

  function scaleIngredient(ingredient, factor) {
    if (factor === 1 || !ingredient.quantity) return ingredient;
    const result = { ...ingredient, quantity: scaleQuantity(ingredient.quantity, factor) };
    const next = result.unit ? 'unit' : 'name';
    if (result[next]) {
      result[next] = result[next].replace(RANGE_END, (_, joiner, number) => joiner + format(valueOf(number) * factor));
    }
    return result;
  }

  const scaleIngredients = (ingredients, factor) => ingredients.map(i => scaleIngredient(i, factor));

  const api = { FACTORS, label, format, scaleQuantity, scaleIngredient, scaleIngredients };
  if (typeof module !== 'undefined') module.exports = api;
  else window.Scale = api;
})();
