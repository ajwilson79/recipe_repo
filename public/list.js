// The shopping screen. Everything shown comes from the copy saved on this
// device, so it keeps working with no connection; the server catches up later.
const { applyChanges, needed, MAX_TEXT } = window.ListCore;
const store = window.ListStore;

const subtitle = document.getElementById('listRecipes');
const progress = document.getElementById('listProgress');
const statusLine = document.getElementById('listStatus');
const offer = document.getElementById('listOffer');
const offerText = document.getElementById('listOfferText');
const switchButton = document.getElementById('listSwitch');
const donePanel = document.getElementById('listDone');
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
  if (!list || needed(list.items).length === 0) return false; // finished
  return list.items.some(item => item.checked || item.id.startsWith('a'));
}

function adopt(list) {
  state = { ...store.empty(), list };
}

// Takes in the server's news without ever discarding work silently. This
// device's copy is removed only when the server says that very list was cleared.
function receive({ list: server, cleared }) {
  if (state.pendingClear) return; // cleared here since we asked

  if (!server) {
    if (state.offered?.id === cleared) state.offered = null;
    if (!cleared || state.list?.id !== cleared || state.keptOver === cleared) return;
    if (state.pending.length) state.offered = { cleared };
    else state = store.empty();
    return;
  }

  if (!state.list || server.id === state.list.id) {
    state.list = { ...server, items: applyChanges(server.items, state.pending) };
    state.offered = null;
    // Finishing again should offer to clear again
    if (needed(state.list.items).length) state.dismissed = null;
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
    const { pendingClear } = state;
    const listId = state.list?.id;
    const changes = state.pending.slice(0, 500);
    let reply;
    if (pendingClear) reply = await store.request('POST', '/api/list/clear', { listId: pendingClear });
    else if (changes.length) reply = await store.request('POST', '/api/list/changes', { listId, changes });
    else reply = await store.request('GET', '/api/list');
    const { status, data } = reply;
    if (status !== 200 && status !== 409) throw new Error('server error');

    refresh();
    if (pendingClear) {
      if (state.pendingClear === pendingClear) state.pendingClear = null;
      receive(data); // 409: a newer list has been made since
    } else if (state.list?.id === listId) { // unless switched while waiting
      if (changes.length && status === 200) state.pending = state.pending.slice(changes.length);
      receive(data);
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
  // Finishing again should offer to clear again
  if (needed(state.list.items).length) state.dismissed = null;
  persist();
  render();
  sync();
}

function clearList() {
  refresh();
  if (!state.list) return;
  state = { ...store.empty(), pendingClear: state.list.id };
  persist();
  render();
  sync();
}

// --- Drawing ---

function statusText() {
  if (!canSave) return ['warning', "This device can't save the list (private browsing?). Keep this page open."];
  if (state.keptOver && state.list) return ['warning', 'This list is only saved on this device.'];
  if (state.pendingClear && connected === false) return ['warning', 'Cleared on this device. Will sync when connected.'];
  if (connected === false) {
    return ['warning', state.pending.length
      ? 'Saved on this device. Will sync when connected.'
      : 'Saved on this device. No connection to the server.'];
  }
  // Changes to a list that was replaced or cleared elsewhere can't be sent
  if (state.offered && state.pending.length) return ['warning', 'Your latest changes are only on this device.'];
  if (state.pending.length || state.pendingClear) return ['', 'Saved on this device. Syncing…'];
  if (connected === null) return ['', 'Checking for changes…'];
  return state.list ? ['ok', 'Saved and synced.'] : ['', ''];
}

function element(tag, attributes = {}, ...children) {
  const node = Object.assign(document.createElement(tag), attributes);
  node.append(...children);
  return node;
}

function row(item) {
  const words = element('span', { className: 'list-body' },
    element('span', { className: 'list-text', textContent: item.text }));
  if (item.from?.length) words.append(element('span', { className: 'list-from', textContent: item.from.join(', ') }));

  const check = element('button', { type: 'button', className: 'list-row' },
    element('span', { className: 'list-check', ariaHidden: 'true' }), words);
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

function renderPanels() {
  const { list, offered, dismissed } = state;
  offer.hidden = !offered;
  if (offered) {
    offerText.textContent = offered.cleared
      ? 'This list was cleared on another device.'
      : 'A newer grocery list was made on another device.';
    switchButton.textContent = offered.cleared ? 'Clear it here' : 'Switch to it';
  }
  const finished = Boolean(list) && list.items.some(item => !item.staple) && needed(list.items).length === 0;
  donePanel.hidden = !finished || Boolean(offered) || dismissed === list.id;
}

function render() {
  const [kind, text] = statusText();
  statusLine.className = `list-status ${kind}`;
  statusLine.textContent = text;
  renderPanels();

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
  const toBuy = needed(list.items);
  const total = list.items.filter(item => !item.staple).length;
  if (toBuy.length) progress.textContent = `${toBuy.length} of ${total} left`;
  else progress.textContent = total ? 'All done' : '';

  const sections = new Map();
  for (const item of toBuy) {
    if (!sections.has(item.section)) sections.set(item.section, []);
    sections.get(item.section).push(item);
  }
  for (const [name, items] of sections) body.append(group(name, items));
  const staples = list.items.filter(item => item.staple && !item.checked);
  if (staples.length) body.append(group('You may already have', staples));
  const done = list.items.filter(item => item.checked);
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

switchButton.addEventListener('click', () => {
  refresh();
  if (state.offered?.cleared) state = store.empty();
  else if (state.offered) adopt(state.offered);
  persist();
  render();
  sync();
});

document.getElementById('listKeep').addEventListener('click', () => {
  refresh();
  state.keptOver = state.offered?.cleared || state.offered?.id || null;
  state.offered = null;
  persist();
  render();
});

document.getElementById('listClear').addEventListener('click', () => {
  if (confirm('Clear this list from all your devices?')) clearList();
});
document.getElementById('listDoneClear').addEventListener('click', clearList);
document.getElementById('listDoneNotYet').addEventListener('click', () => {
  refresh();
  state.dismissed = state.list?.id || null;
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
