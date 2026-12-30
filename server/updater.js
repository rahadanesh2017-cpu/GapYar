import { APP_INFO } from './appinfo.js';

const REPO = 'rahadanesh2017-cpu/GapYar';
const CURRENT_VERSION = APP_INFO.version;

function parseVersion(v) {
  return String(v).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
}

export function isNewerVersion(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  for (let i = 0; i < Math.max(va.length, vb.length); i++) {
    const x = va[i] || 0;
    const y = vb[i] || 0;
    if (x !== y) return x > y;
  }
  return false;
}

export function pickUpdateAsset(assets) {
  if (!Array.isArray(assets)) return null;
  const asset = assets.find((a) => a
    && typeof a.name === 'string'
    && /^GapYar-Update-\d+(?:\.\d+)*\.exe$/i.test(a.name)
    && typeof a.browser_download_url === 'string'
    && a.browser_download_url);
  if (!asset) return null;
  return {
    name: asset.name,
    url: asset.browser_download_url,
    size: Number(asset.size) || 0,
  };
}

export async function checkForUpdates() {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { 'User-Agent': 'GapYar-Updater', 'Accept': 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return { current: CURRENT_VERSION, latest: null, error: `GitHub: ${res.status}` };
    const release = await res.json();
    const latest = String(release.tag_name || '').replace(/^v/i, '');
    return {
      current: CURRENT_VERSION,
      latest,
      hasUpdate: isNewerVersion(latest, CURRENT_VERSION),
      name: release.name || '',
      htmlUrl: release.html_url || '',
      notes: String(release.body || '').slice(0, 500),
      update: pickUpdateAsset(release.assets),
    };
  } catch (err) {
    return { current: CURRENT_VERSION, latest: null, error: String(err.message || err) };
  }
}
