import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNewerVersion, pickUpdateAsset } from '../server/updater.js';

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

test('pickUpdateAsset finds the incremental update installer in release assets', () => {
  const assets = [
    { name: 'GapYar-v1.1.1-win64.zip.001', browser_download_url: 'https://example.test/full-1', size: 1800000000 },
    { name: 'GapYar-Update-1.1.1.exe', browser_download_url: 'https://example.test/update.exe', size: 154000 },
  ];
  assert.deepEqual(pickUpdateAsset(assets), {
    name: 'GapYar-Update-1.1.1.exe',
    url: 'https://example.test/update.exe',
    size: 154000,
  });
});

test('pickUpdateAsset ignores unrelated assets and malformed input', () => {
  assert.equal(pickUpdateAsset(null), null);
  assert.equal(pickUpdateAsset([]), null);
  assert.equal(pickUpdateAsset([
    { name: 'GapYar-Setup-1.1.1.exe', browser_download_url: 'https://example.test/setup.exe', size: 1 },
    { name: 'GapYar-Update-notes.txt', browser_download_url: 'https://example.test/notes', size: 1 },
    { name: 'GapYar-Update-1.1.1.exe' },
  ]), null);
});
