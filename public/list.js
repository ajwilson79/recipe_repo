// The shopping screen. Everything shown comes from the copy saved on this
// device, so it keeps working with no connection; the server catches up later.
const { applyChanges, MAX_TEXT } = window.ListCore;
const store = window.ListStore;

const subtitle = document.getElementById('listRecipes');
const progress = document.getElementById('listProgress');
const statusLine = document.getElementById('listStatus');
const offer = document.getElementById('listOffer');
const body = document.getElementById('listBody');
const emptyMessage = document.getElementById('listEmpty');
const addForm = document.getElementById('listAddForm');
const addInput = document.getElementById('listAddInput');
const tools = document.getElementById('listTools');
const notice = document.getElementById('listNotice');

const SYNC_EVERY_MS = 15000;

let state = store.load();
let canSave = store.save(state);
let connected = null; // null until the first answer or failure
let syncing = false;
let syncAgain = false;
let drawn = '';

// Pick up anything another tab on this device has saved
function refresh() {
  if (canSave) state = store.load();
}

function persist() {
  canSave = store.save(state);
}

// --- Syncing ---

// Has the shopper done anything with this list that switching would throw away?
function inProgress() {
  const { list, pending } = state;
  if (pending.length) return true;
  if (!list || list.items.every(item => item.checked)) return false; // finished
  return list.items.some(item => item.checked || item.id.startsWith('a'));
}

function adopt(list) {
  state = { ...store.empty(), list };
}

// Takes in the server's current list without ever discarding work silently
function receive(server) {
  if (!server) return; // never clear this device's copy
  if (!state.list || server.id === state.list.id) {
    state.list = { ...server, items: applyChanges(server.items, state.pending) };
    state.offered = null;
  } else if (server.id !== state.keptOver) {
    if (inProgress()) state.offered = server;
    else adopt(server);
  }
}

async function sync() {
  if (syncing) {
    syncAgain = true;
    return;
  }
  syncing = true;
  syncAgain = false;
  try {
    refresh();
    const listId = state.list?.id;
    const changes = state.pending.slice(0, 500);
    const { status, data } = changes.length
      ? await store.request('POST', '/api/list/changes', { listId, changes })
      : await store.request('GET', '/api/list');
    if (status !== 200 && status !== 409) throw new Error('server error');

    refresh();
    // The list may have been switched while we were waiting
    if (state.list?.id === listId) {
      if (changes.length && status === 200) state.pending = state.pending.slice(changes.length);
      receive(data.list);
      if (state.pending.length && status === 200) syncAgain = true;
    }
    connected = true;
    persist();
  } catch {
    connected = false;
  } finally {
    syncing = false;
    render();
    if (syncAgain && connected) sync();
  }
}

// Saved on this device first, then sent
function change(entry) {
  refresh();
  if (!state.list) return;
  state.list.items = applyChanges(state.list.items, [entry]);
  state.pending.push(entry);
  persist();
  render();
  sync();
}

// --- Drawing ---

function statusText() {
  if (!canSave) return ['warning', "This device can't save the list (private browsing?). Keep this page open."];
  if (state.keptOver && state.list) return ['warning', 'This list is only saved on this device.'];
  if (connected === false) {
    return ['warning', state.pending.length
      ? 'Saved on this device. Will sync when connected.'
      : 'Saved on this device. No connection to the server.'];
  }
  if (state.pending.length) return ['', 'Saved on this device. Syncing…'];
  if (connected === null) return ['', 'Checking for changes…'];
  return state.list ? ['ok', 'Saved and synced.'] : ['', ''];
}

function element(tag, attributes = {}, ...children) {
  const node = Object.assign(document.createElement(tag), attributes);
  node.append(...children);
  return node;
}

function row(item) {
  const check = element('button', { type: 'button', className: 'list-row' },
    element('span', { className: 'list-check', ariaHidden: 'true' }),
    element('span', { className: 'list-text', textContent: item.text }));
  check.setAttribute('aria-pressed', String(item.checked));
  check.addEventListener('click', () => change({ type: 'check', id: item.id, checked: !item.checked }));

  const remove = element('button', { type: 'button', className: 'list-remove', textContent: '×' });
  remove.setAttribute('aria-label', `Remove ${item.text}`);
  remove.addEventListener('click', () => {
    if (confirm(`Remove "${item.text}" from the list?`)) change({ type: 'remove', id: item.id });
  });
  return element('li', { className: 'list-item' }, check, remove);
}

function group(title, items) {
  return element('section', { className: 'list-group' },
    element('h3', { textContent: title }),
    element('ul', {}, ...items.map(row)));
}

function render() {
  const [kind, text] = statusText();
  statusLine.className = `list-status ${kind}`;
  statusLine.textContent = text;
  offer.hidden = !state.offered;

  // Redraw the items only when they change, so nothing moves under a finger
  const snapshot = JSON.stringify(state.list);
  if (snapshot === drawn) return;
  drawn = snapshot;

  const { list } = state;
  emptyMessage.hidden = Boolean(list);
  addForm.hidden = tools.hidden = !list;
  body.replaceChildren();
  if (!list) {
    subtitle.textContent = progress.textContent = '';
    return;
  }

  subtitle.textContent = list.titles.join(', ');
  const left = list.items.filter(item => !item.checked);
  const done = list.items.filter(item => item.checked);
  progress.textContent = left.length ? `${left.length} of ${list.items.length} left` : 'All done';

  const sections = new Map();
  for (const item of left) {
    if (!sections.has(item.section)) sections.set(item.section, []);
    sections.get(item.section).push(item);
  }
  for (const [name, items] of sections) body.append(group(name, items));
  if (done.length) body.append(group('Done', done));
}

let noticeTimer;
function say(message) {
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 5000);
}

// --- Actions ---

addForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = addInput.value.trim().slice(0, MAX_TEXT);
  if (!text) return;
  addInput.value = '';
  // crypto.randomUUID isn't available on plain http
  const id = `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  change({ type: 'add', id, text });
});

document.getElementById('listSwitch').addEventListener('click', () => {
  refresh();
  if (state.offered) adopt(state.offered);
  persist();
  render();
  sync();
});

document.getElementById('listKeep').addEventListener('click', () => {
  refresh();
  state.keptOver = state.offered?.id || null;
  state.offered = null;
  persist();
  render();
});

// The older copy command works on plain http, unlike the newer clipboard API
function copyText(text) {
  const field = element('textarea', { value: text, readOnly: true, className: 'list-copy-field' });
  document.body.append(field);
  field.select();
  field.setSelectionRange(0, text.length);
  const copied = document.execCommand('copy');
  field.remove();
  return copied;
}

document.getElementById('listCopy').addEventListener('click', () => {
  const items = (state.list?.items || []).filter(item => !item.checked);
  if (!items.length) return say('Nothing left to copy.');
  say(copyText(items.map(item => item.text).join('\n'))
    ? `Copied ${items.length} item${items.length === 1 ? '' : 's'}. Paste into Notes or Reminders.`
    : 'Could not copy on this device.');
});

document.getElementById('listPrint').addEventListener('click', () => window.print());

// Leaving with no connection would lose the screen, so check first
document.addEventListener('click', async (e) => {
  const link = e.target.closest('a[href^="/"]');
  if (!link || link.getAttribute('aria-current') === 'page') return;
  e.preventDefault();
  say('Checking the connection…');
  try {
    const { status } = await store.request('GET', '/api/health', undefined, 4000);
    if (status !== 200) throw new Error();
    window.location.href = link.href;
  } catch {
    say("No connection to your recipe server, so you're staying on your list.");
  }
});

// --- Staying up to date ---

window.addEventListener('online', sync);
window.addEventListener('pageshow', () => { refresh(); render(); sync(); });
window.addEventListener('storage', () => { refresh(); render(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') sync();
});
setInterval(() => {
  if (document.visibilityState === 'visible') sync();
}, SYNC_EVERY_MS);

render(); // from this device, before any network request
sync();
