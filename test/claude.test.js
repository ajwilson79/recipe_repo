const test = require('node:test');
const assert = require('node:assert/strict');
const { readJson, parseRecipeLine, searchResultUrls } = require('../claude');

const reply = (content, stop_reason = 'end_turn') => ({ content, stop_reason });
const text = t => ({ type: 'text', text: t });
const thinking = { type: 'thinking', thinking: '' };

test('readJson skips thinking blocks', () => {
  assert.deepEqual(readJson(reply([thinking, text('{"a":1}')])), { a: 1 });
});

test('readJson uses only what the fallback model wrote', () => {
  assert.deepEqual(readJson(reply([text('{"a":'), { type: 'fallback' }, text('{"a":2}')])), { a: 2 });
});

test('readJson reports refusals, truncation and empty replies', () => {
  assert.throws(() => readJson(reply([], 'refusal')), /declined/);
  assert.throws(() => readJson(reply([text('{"a":')], 'max_tokens')), /cut off/);
  assert.throws(() => readJson(reply([thinking])), /empty/);
});

test('parseRecipeLine reads a recipe, even after leading text', () => {
  const line = 'Here you go.RECIPE:{"title":"Soup","url":"https://example.com/soup"}';
  assert.equal(parseRecipeLine(line).title, 'Soup');
});

test('parseRecipeLine rejects bad lines and non-web links', () => {
  assert.equal(parseRecipeLine('no recipe here'), null);
  assert.equal(parseRecipeLine('RECIPE:{"title":'), null);
  assert.equal(parseRecipeLine('RECIPE:null'), null);
  assert.equal(parseRecipeLine('RECIPE:{"title":"x","url":"javascript:alert(1)"}'), null);
});

test('searchResultUrls collects distinct URLs and ignores search errors', () => {
  const result = (...urls) => ({ type: 'web_search_tool_result', content: urls.map(url => ({ url })) });
  const error = { type: 'web_search_tool_result', content: { error_code: 'max_uses_exceeded' } };
  assert.deepEqual(
    searchResultUrls([text('hi'), result('https://a.test', 'https://b.test'), error, result('https://a.test')]),
    ['https://a.test', 'https://b.test']
  );
});
