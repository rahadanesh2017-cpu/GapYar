import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../server/config.js';

test('GAPYAR_HOST / GAPYAR_PORT override the config file', () => {
  const before = loadConfig();
  const oldHost = process.env.GAPYAR_HOST;
  const oldPort = process.env.GAPYAR_PORT;
  try {
    process.env.GAPYAR_HOST = '0.0.0.0';
    process.env.GAPYAR_PORT = '19999';
    const cfg = loadConfig();
    assert.equal(cfg.host, '0.0.0.0');
    assert.equal(cfg.port, 19999);

    // Invalid port is ignored (fallback to file/default), not clamped to the
    // previous override.
    process.env.GAPYAR_PORT = 'not-a-port';
    assert.equal(loadConfig().port, before.port);
  } finally {
    if (oldHost === undefined) delete process.env.GAPYAR_HOST; else process.env.GAPYAR_HOST = oldHost;
    if (oldPort === undefined) delete process.env.GAPYAR_PORT; else process.env.GAPYAR_PORT = oldPort;
    assert.equal(loadConfig().port, before.port);
  }
});
