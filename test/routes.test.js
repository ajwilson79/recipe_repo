// Starts the real server on an empty database and checks that every route the
// pages rely on is there. None of these requests reaches an outside service.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');

const freePort = () => new Promise(resolve => {
  const probe = net.createServer();
  probe.listen(0, () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

let server, base;

test.before(async () => {
  const port = await freePort();
  base = `http://localhost:${port}`;
  server = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(port), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'routes-test-')) },
  });
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${base}/api/health`).then(r => r.ok, () => false)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('server did not start');
});

test.after(() => server.kill());

const send = (method, url, body) => fetch(base + url, {
  method,
  headers: { 'Content-Type': 'application/json' },
  body: body && JSON.stringify(body),
});

test('pages and the scripts they load are served', async () => {
  for (const page of ['/', '/discover.html', '/planner.html', '/list.html']) {
    const res = await send('GET', page);
    assert.equal(res.status, 200, page);
    const html = await res.text();
    const assets = [...html.matchAll(/(?:src|href)="([\w-]+\.(?:js|css|png|webp))"/g)].map(m => m[1]);
    for (const asset of assets) assert.equal((await send('GET', `/${asset}`)).status, 200, `${page}: ${asset}`);
  }
});

test('read routes answer', async () => {
  for (const url of ['/api/health', '/api/version', '/api/list', '/api/recipes', '/api/categories', '/api/meal-plans', '/api/export']) {
    assert.equal((await send('GET', url)).status, 200, url);
  }
  const version = await (await send('GET', '/api/version')).json();
  assert.equal(version.version, require('../package.json').version);
});

test('every address the pages call exists', async () => {
  const publicDir = path.join(__dirname, '..', 'public');
  const called = new Set(fs.readdirSync(publicDir).filter(f => f.endsWith('.js') || f.endsWith('.html'))
    .flatMap(f => [...fs.readFileSync(path.join(publicDir, f), 'utf8').matchAll(/['"`](\/api\/[a-z/-]+)/g)].map(m => m[1])));
  const serverSource = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const routes = [...serverSource.matchAll(/app\.[a-z]+\('(\/api\/[^']+)'/g)]
    .map(m => new RegExp(`^${m[1].replace(/:\w+/g, '[^/]*')}$`));
  // Addresses ending in "/" have an id added by the script
  const missing = [...called].filter(url => !routes.some(route =>
    route.test(url) || (url.endsWith('/') && (route.test(`${url}1`) || route.source.includes(url.replaceAll('/', '\\/'))))));
  assert.deepEqual(missing, []);
});

test('requests without what they need are turned away', async () => {
  assert.equal((await send('POST', '/api/list', { ids: [] })).status, 400);
  assert.equal((await send('POST', '/api/list/changes', {})).status, 400);
  assert.equal((await send('POST', '/api/list/changes', { listId: 'gone', changes: [] })).status, 409);
  assert.equal((await send('POST', '/api/list', { ids: [1], mode: 'sideways' })).status, 400);
  assert.equal((await send('POST', '/api/list', { ids: [1], scales: { 1: 3 } })).status, 400);
  assert.equal((await send('POST', '/api/list/clear', {})).status, 400);
  assert.equal((await send('POST', '/api/list/clear', { listId: 'gone' })).status, 409);
  assert.equal((await send('POST', '/api/recipes/preview', {})).status, 400);
});
