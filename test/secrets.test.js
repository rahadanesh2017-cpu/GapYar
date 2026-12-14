import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aesEncrypt, aesDecrypt, deriveAesKey } from '../server/secrets.js';

const KEY = deriveAesKey('unit-test-key');

test('deriveAesKey returns a 32-byte key', () => {
  assert.equal(KEY.length, 32);
  assert.ok(deriveAesKey('unit-test-key').equals(KEY));
  assert.ok(!deriveAesKey('other-key').equals(KEY));
});

test('AES roundtrip keeps unicode text intact', () => {
  const plain = 'sk-test-123 کلید آزمایشی 🔑';
  const enc = aesEncrypt(plain, KEY);
  assert.ok(enc.startsWith('aes1:'));
  assert.equal(aesDecrypt(enc, KEY), plain);
});

test('AES produces a different ciphertext each time', () => {
  const a = aesEncrypt('same', KEY);
  const b = aesEncrypt('same', KEY);
  assert.notEqual(a, b);
  assert.equal(aesDecrypt(a, KEY), aesDecrypt(b, KEY));
});

test('AES rejects a wrong key', () => {
  const enc = aesEncrypt('secret', KEY);
  assert.throws(() => aesDecrypt(enc, deriveAesKey('wrong')));
});

test('AES rejects tampered payloads', () => {
  const enc = aesEncrypt('secret', KEY);
  const parts = enc.split(':');
  const raw = Buffer.from(parts[3], 'base64');
  raw[0] ^= 0xff;
  parts[3] = raw.toString('base64');
  assert.throws(() => aesDecrypt(parts.join(':'), KEY));
});
