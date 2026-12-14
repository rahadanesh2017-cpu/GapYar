import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT } from './paths.js';

// Stores API keys encrypted at rest.
//  - Windows: DPAPI (CurrentUser scope) via PowerShell + ProtectedData, so only
//    the same Windows user on the same machine can decrypt them.
//  - Other platforms (Docker/Linux): AES-256-GCM with a key taken from
//    GAPYAR_SECRET_KEY or auto-generated in data/.secret-key (mode 0600).
const SECRETS_PATH = path.join(DATA_ROOT, 'secrets.json');
const KEY_PATH = path.join(DATA_ROOT, '.secret-key');
const AES_PREFIX = 'aes1:';
const cache = new Map(); // providerId -> decrypted api key

function useDpapi() {
  const forced = String(process.env.GAPYAR_SECRET_MODE || '').toLowerCase();
  if (forced === 'aes') return false;
  if (forced === 'dpapi') return true;
  return process.platform === 'win32';
}

// ---- AES-256-GCM --------------------------------------------------------

export function deriveAesKey(secret) {
  return crypto.scryptSync(String(secret), 'gapyar-secrets-v1', 32);
}

export function aesEncrypt(plaintext, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return AES_PREFIX + [iv, tag, ct].map((b) => b.toString('base64')).join(':');
}

export function aesDecrypt(payload, key) {
  const parts = String(payload).slice(AES_PREFIX.length).split(':');
  if (parts.length !== 3) throw new Error('bad payload');
  const [iv, tag, ct] = parts.map((b) => Buffer.from(b, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

function aesKey() {
  const fromEnv = String(process.env.GAPYAR_SECRET_KEY || '').trim();
  if (fromEnv) return deriveAesKey(fromEnv);
  try {
    const hex = fs.readFileSync(KEY_PATH, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, 'hex');
  } catch {}
  const key = crypto.randomBytes(32);
  try {
    fs.mkdirSync(path.dirname(KEY_PATH), { recursive: true });
    fs.writeFileSync(KEY_PATH, key.toString('hex'), { mode: 0o600 });
  } catch (err) {
    console.error('secret key file:', err.message);
  }
  return key;
}

// ---- DPAPI (Windows) ----------------------------------------------------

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

// ---- store --------------------------------------------------------------

function encryptSecret(plaintext) {
  return useDpapi() ? dpapiEncrypt(plaintext) : aesEncrypt(plaintext, aesKey());
}

function decryptSecret(payload) {
  if (String(payload).startsWith(AES_PREFIX)) return aesDecrypt(payload, aesKey());
  if (process.platform !== 'win32') throw new Error('DPAPI payload on a non-Windows host');
  return dpapiDecrypt(payload);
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
  fs.writeFileSync(SECRETS_PATH, JSON.stringify(store, null, 2), { mode: 0o600 });
}

// Returns the decrypted API key for a provider (cached), or '' if not set.
export function getApiKey(providerId) {
  if (!providerId) return '';
  if (cache.has(providerId)) return cache.get(providerId);
  const store = readStore();
  const enc = store[providerId];
  if (!enc) return '';
  try {
    const key = decryptSecret(enc);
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
    store[providerId] = encryptSecret(key);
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

export function secretMode() {
  return useDpapi() ? 'dpapi' : 'aes';
}
