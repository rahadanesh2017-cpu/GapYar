import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ToolCallFilter, parseToolCall, safeCalc } from '../server/toolproto.js';

test('filter passes plain text through and hides tool blocks', () => {
  let out = '';
  const f = new ToolCallFilter((t) => { out += t; });
  f.push('سلام ');
  f.push('<tool_call>{"name":"calculate"');
  f.push(',"arguments":{"expression":"1+1"}}</tool_call>');
  f.push(' نتیجه ۲ است.');
  f.flush();
  assert.equal(out, 'سلام  نتیجه ۲ است.');
  assert.equal(f.calls.length, 1);
  assert.equal(f.full.includes('<tool_call>'), true);
});

test('filter detects a marker split across chunks', () => {
  let out = '';
  const f = new ToolCallFilter((t) => { out += t; });
  for (const ch of ['abc ', '<to', 'ol_ca', 'll>', '{"name":"x"}', '</tool_', 'call>', ' def']) {
    f.push(ch);
  }
  f.flush();
  assert.equal(out, 'abc  def');
  assert.equal(f.calls.length, 1);
});

test('filter handles two calls in one stream', () => {
  let out = '';
  const f = new ToolCallFilter((t) => { out += t; });
  f.push('a<tool_call>{"name":"p"}</tool_call>b<tool_call>{"name":"q"}</tool_call>c');
  f.flush();
  assert.equal(out, 'abc');
  assert.deepEqual(f.calls.map((c) => parseToolCall(c).name), ['p', 'q']);
});

test('parseToolCall accepts objects, strings and garbage', () => {
  assert.deepEqual(parseToolCall('{"name":"search_documents","arguments":{"query":"x"}}'), {
    name: 'search_documents', arguments: { query: 'x' },
  });
  assert.deepEqual(parseToolCall('{"tool":"calculate","args":"{\\"expression\\":\\"2*3\\"}"}'), {
    name: 'calculate', arguments: { expression: '2*3' },
  });
  assert.equal(parseToolCall('not json'), null);
  assert.equal(parseToolCall('{"arguments":{}}'), null);
  assert.deepEqual(parseToolCall('{"name":"x","arguments":"bad"}'), { name: 'x', arguments: {} });
});

test('safeCalc evaluates arithmetic and normalises digits', () => {
  assert.equal(safeCalc('2+3*4'), 14);
  assert.equal(safeCalc('(1+2)^2'), 9);
  assert.equal(safeCalc('۱۲*۲'), 24);
  assert.equal(safeCalc('10/4'), 2.5);
  assert.throws(() => safeCalc('process.exit(1)'));
  assert.throws(() => safeCalc(''));
});
