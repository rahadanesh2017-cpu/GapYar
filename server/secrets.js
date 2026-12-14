import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT } from './paths.js';

// Stores API keys encrypted with Windows DPAPI (CurrentUser scope) via
// System.Security.Cryptography.ProtectedData. Keys are decryptable only by
// the same Windows user on the same machine.
const SECRETS_PATH = path.join(DATA_ROOT, 'secrets.json');
const cache = new Map(); // providerId -> decrypted api key

function runPowerShell(script) {
  const b64 = Buffer.from(script, 'utf16le').toString('base64');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', b64], {
    encoding: 'utf8',
    timeout: 20000,
    windowsHide: true,
  });
  if (r.error) throw new Error('PowerShell unavailable: ' + r.error.message);
  if (r.status !== 0) {
    const err = (r.stderr || '').split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300);
    throw new Error('PowerShell failed: ' + (err || `exit ${r.status}`));
  }
  return String(r.stdout || '').trim();
}

function dpapiEncrypt(plaintext) {
  const plainB64 = Buffer.from(plaintext, 'utf8').toString('base64');
  const script = "Add-Type -AssemblyName System.Security\n" +
    "$plain=[Convert]::FromBase64String('" + plainB64 + "')\n" +
    "$enc=[System.Security.Cryptography.ProtectedData]::Protect($plain,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)\n" +
    "[Console]::Out.Write([Convert]::ToBase64String($enc))";
  return runPowerShell(script);
}

function dpapiDecrypt(encryptedB64) {
  const script = "Add-Type -AssemblyName System.Security\n" +
    "$enc=[Convert]::FromBase64String('" + encryptedB64 + "')\n" +
    "$plain=[System.Security.Cryptography.ProtectedData]::Unprotect($enc,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)\n" +
    "[Console]::Out.Write([Convert]::ToBase64String($plain))";
  const plainB64 = runPowerShell(script);
  return Buffer.from(plainB64, 'base64').toString('utf8');
}

function readStore() {
  try {
    return JSON.parse(fs.readFileSync(SECRETS_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function writeStore(store) {
  fs.mkdirSync(path.dirname(SECRETS_PATH), { recursive: true });
  fs.writeFileSync(SECRETS_PATH, JSON.stringify(store, null, 2));
}

// Returns the decrypted API key for a provider (cached), or '' if not set.
export function getApiKey(providerId) {
  if (!providerId) return '';
  if (cache.has(providerId)) return cache.get(providerId);
  const store = readStore();
  const enc = store[providerId];
  if (!enc) return '';
  try {
    const key = dpapiDecrypt(enc);
    cache.set(providerId, key);
    return key;
  } catch {
    return '';
  }
}

export function hasApiKey(providerId) {
  return Boolean(getApiKey(providerId));
}

export function setApiKey(providerId, key) {
  const store = readStore();
  if (key) {
    store[providerId] = dpapiEncrypt(key);
    cache.set(providerId, key);
  } else {
    delete store[providerId];
    cache.delete(providerId);
  }
  writeStore(store);
}

export function deleteApiKey(providerId) {
  const store = readStore();
  delete store[providerId];
  cache.delete(providerId);
  writeStore(store);
}
