const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { assertPublicUrl, safeGet, isBlockedUrlError } = require('../url-guard');

const blockedUrls = [
  'http://localhost:3000/',
  'http://127.0.0.1/',
  'http://2130706433/',            // 127.0.0.1 written as a number
  'http://0.0.0.0/',
  'http://10.1.2.3/',
  'http://172.20.0.1/',
  'http://192.168.121.7/',
  'http://100.118.229.76/',
  'http://169.254.169.254/latest/meta-data/',
  'http://[::1]/',
  'http://[::ffff:192.168.1.1]/',
  'http://[fd00::1]/',
  'http://[fe80::1]/',
  'file:///etc/passwd',
  'ftp://example.com/',
  'not a url',
];

for (const url of blockedUrls) {
  test(`blocks ${url}`, async () => {
    await assert.rejects(assertPublicUrl(url), isBlockedUrlError);
    await assert.rejects(safeGet(url), isBlockedUrlError);
  });
}

test('allows public addresses', async () => {
  await assertPublicUrl('https://93.184.215.14/recipe');
  await assertPublicUrl('http://[2606:4700:4700::1111]/');
});

test('safeGet never connects to a private address', async () => {
  let hits = 0;
  const server = http.createServer((req, res) => { hits++; res.end('secret'); });
  await new Promise(resolve => server.listen(0, resolve));
  try {
    await assert.rejects(safeGet(`http://localhost:${server.address().port}/`), isBlockedUrlError);
    assert.equal(hits, 0);
  } finally {
    server.close();
  }
});
