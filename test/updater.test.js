import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNewerVersion } from '../server/updater.js';

test('isNewerVersion compares simple versions', () => {
  assert.equal(isNewerVersion('1.1.0', '1.0.0'), true);
  assert.equal(isNewerVersion('1.0.1', '1.0.0'), true);
  assert.equal(isNewerVersion('1.0.0', '1.0.0'), false);
  assert.equal(isNewerVersion('0.9.0', '1.0.0'), false);
});

test('isNewerVersion ignores a leading v', () => {
  assert.equal(isNewerVersion('v1.2.0', '1.1.0'), true);
  assert.equal(isNewerVersion('1.2.0', 'v1.1.0'), true);
});

test('isNewerVersion handles differing segment counts', () => {
  assert.equal(isNewerVersion('2.0', '1.9.9'), true);
  assert.equal(isNewerVersion('1.10', '1.9'), true);
  assert.equal(isNewerVersion('1.9', '1.10'), false);
});

test('isNewerVersion handles major version jump', () => {
  assert.equal(isNewerVersion('2.0.0', '1.9.9'), true);
});
