import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig, getActiveProvider, getProvider } from '../server/config.js';

test('validateConfig accepts a valid config', () => {
  const cfg = {
    host: '127.0.0.1', port: 18080, chatPort: 18081, embedPort: 18082, rerankPort: 18084,
    backend: 'auto', gpuLayers: 99, contextSize: 8192, temperature: 0.3,
    rag: { chunkTokens: 700, topK: 5, rerankTopK: 10 },
  };
  const { valid, errors } = validateConfig(cfg);
  assert.equal(valid, true, 'errors: ' + errors.join(', '));
});

test('validateConfig rejects invalid backend', () => {
  const cfg = { host: '127.0.0.1', port: 18080, chatPort: 18081, embedPort: 18082, backend: 'bogus', contextSize: 8192 };
  const { valid, errors } = validateConfig(cfg);
  assert.equal(valid, false);
  assert.ok(errors.some((e) => e.includes('backend')));
});

test('validateConfig rejects invalid contextSize', () => {
  const cfg = { host: '127.0.0.1', port: 18080, chatPort: 18081, embedPort: 18082, backend: 'auto', contextSize: 10 };
  const { valid } = validateConfig(cfg);
  assert.equal(valid, false);
});

test('getActiveProvider returns local for missing/invalid id', () => {
  assert.equal(getActiveProvider().id, 'local');
});

test('getProvider finds a provider by id', () => {
  // getProvider reads from the actual config file, which has default providers.
  const p = getProvider('openai');
  assert.ok(p, 'openai provider should exist in default config');
  assert.equal(p.type, 'openai');
  assert.equal(getProvider('nonexistent'), null);
});
