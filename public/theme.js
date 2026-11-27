// Applies the chosen theme before the page paints, then adds the picker to the header.
// Colours and shapes live in themes.css. Load this in <head>.
(function () {
  const THEMES = {
    garden: {
      name: 'Garden', browserColor: '#ffffff',
      fonts: 'family=Playfair+Display:ital,wght@0,600;0,700;1,600;1,700&family=Nunito+Sans:wght@300;400;600;700',
    },
    evening: {
      name: 'Evening', browserColor: '#121a22',
      fonts: 'family=Newsreader:ital,opsz,wght@0,6..72,600;0,6..72,700;1,6..72,600&family=Figtree:wght@300;400;600;700',
    },
    smokehouse: {
      name: 'Smokehouse', browserColor: '#120e0c',
      fonts: 'family=Alfa+Slab+One&family=Source+Sans+3:wght@300;400;600;700',
    },
    blueberry: {
      name: 'Blueberry', browserColor: '#3c4a9a',
      fonts: 'family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,700&family=DM+Sans:wght@300;400;600;700',
    },
    'high-contrast': {
      name: 'High contrast', browserColor: '#ffffff',
      fonts: 'family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,700',
    },
  };
  const DEFAULT = 'garden';
  const STORAGE_KEY = 'theme';

  // 'auto' follows the device; anything unrecognised means the default
  function resolveTheme(choice, prefersDark) {
    if (choice === 'auto') return prefersDark ? 'evening' : DEFAULT;
    return Object.prototype.hasOwnProperty.call(THEMES, choice) ? choice : DEFAULT;
  }

  if (typeof module !== 'undefined') module.exports = { THEMES, resolveTheme };
  if (typeof document === 'undefined') return;

  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

  // Storage can be unavailable, for example when a browser blocks site data
  function savedChoice() {
    try {
      const choice = localStorage.getItem(STORAGE_KEY);
      return choice === 'auto' ? choice : resolveTheme(choice, false);
    } catch {
      return DEFAULT;
    }
  }

  let choice = savedChoice();

  function headElement(tag, id, attributes) {
    let element = document.getElementById(id);
    if (!element) {
      element = Object.assign(document.createElement(tag), { id, ...attributes });
      document.head.appendChild(element);
    }
    return element;
  }

  function apply() {
    const id = resolveTheme(choice, darkQuery.matches);
    const theme = THEMES[id];
    document.documentElement.dataset.theme = id;
    headElement('meta', 'theme-color', { name: 'theme-color' }).content = theme.browserColor;
    // Only the active theme's fonts are downloaded
    const href = `https://fonts.googleapis.com/css2?${theme.fonts}&display=swap`;
    const link = headElement('link', 'theme-fonts', { rel: 'stylesheet' });
    if (link.href !== href) link.href = href;
    const select = document.getElementById('themeSelect');
    if (select) select.value = choice;
  }

  function addPicker() {
    const header = document.querySelector('.header-inner');
    if (!header) return;
    const label = document.createElement('label');
    label.className = 'theme-picker';
    const text = document.createElement('span');
    text.textContent = 'Theme'; // hidden on phones, still read by screen readers
    label.appendChild(text);
    const select = document.createElement('select');
    select.id = 'themeSelect';
    select.add(new Option('Auto', 'auto'));
    for (const [id, { name }] of Object.entries(THEMES)) select.add(new Option(name, id));
    select.value = choice;
    select.addEventListener('change', () => {
      choice = select.value;
      try { localStorage.setItem(STORAGE_KEY, choice); } catch { /* applies to this page only */ }
      apply();
    });
    label.appendChild(select);
    header.appendChild(label);
  }

  apply();
  darkQuery.addEventListener('change', apply);
  // Keep other open tabs in step
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY || e.key === null) {
      choice = savedChoice();
      apply();
    }
  });
  document.addEventListener('DOMContentLoaded', addPicker);
})();
