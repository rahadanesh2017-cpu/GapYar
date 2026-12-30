#!/usr/bin/env node
// Build a small Inno Setup update installer containing only runtime files that
// changed between two git refs. Models, binaries, runtime files and user data
// are never touched unless they are part of the git diff (they are gitignored).
//
// Usage:
//   node installer/build-update.mjs --from v1.1.0 [--to HEAD] [--out <dir>]
//        [--version 1.1.1] [--iscc <path-to-ISCC.exe>] [--keep-stage]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_ID = '{{8B6A3C2E-5F4D-4A9B-8E7C-1D2E3F4A5B6C}';
const ROOT_RUNTIME_FILES = new Set([
  'GapYar.exe',
  'ai.ico',
  'config.json',
  'start.bat',
  'start.ps1',
  'README.md',
  'CHANGELOG.md',
  'LICENSE.txt',
  'THIRD-PARTY-NOTICES.md',
]);
const RUNTIME_PREFIXES = ['public/', 'server/'];
const EXCLUDED_PREFIXES = ['server/node_modules/'];

function usage() {
  return [
    'Usage: node installer/build-update.mjs --from <git-ref> [options]',
    '',
    'Options:',
    '  --from <ref>      Base release/tag to compare against (default: v1.1.0)',
    '  --to <ref>        Target ref to package (default: HEAD)',
    '  --out <dir>       Output directory (default: installer/Output)',
    '  --version <ver>   Expected target version (default: target server/package.json)',
    '  --iscc <path>     Path to Inno Setup compiler (ISCC.exe)',
    '  --keep-stage      Keep the generated staging directory for inspection',
    '  -h, --help        Show this help',
  ].join('\n');
}

function parseArgs(argv) {
  const opts = {
    from: 'v1.1.0',
    to: 'HEAD',
    out: null,
    version: null,
    iscc: null,
    keepStage: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') { opts.help = true; continue; }
    if (arg === '--keep-stage') { opts.keepStage = true; continue; }
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`);
    const eq = arg.indexOf('=');
    const key = eq >= 0 ? arg.slice(2, eq) : arg.slice(2);
    const value = eq >= 0 ? arg.slice(eq + 1) : argv[++i];
    if (value === undefined || value === '') throw new Error(`Missing value for --${key}`);
    if (key === 'from') opts.from = value;
    else if (key === 'to') opts.to = value;
    else if (key === 'out') opts.out = value;
    else if (key === 'version') opts.version = value;
    else if (key === 'iscc') opts.iscc = value;
    else throw new Error(`Unknown option: --${key}`);
  }
  return opts;
}

function gitBuffer(args) {
  return execFileSync('git', args, {
    cwd: ROOT,
    maxBuffer: 512 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function gitText(args) {
  return gitBuffer(args).toString('utf8').trim();
}

function isRuntimePath(rel) {
  const p = rel.replace(/\\/g, '/');
  if (!p || p.startsWith('../') || path.isAbsolute(p)) return false;
  if (ROOT_RUNTIME_FILES.has(p)) return true;
  if (EXCLUDED_PREFIXES.some((prefix) => p.startsWith(prefix))) return false;
  return RUNTIME_PREFIXES.some((prefix) => p.startsWith(prefix));
}

function sortObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.keys(value).sort().reduce((out, key) => {
    out[key] = sortObject(value[key]);
    return out;
  }, {});
}

function depsAt(sha) {
  try {
    const pkg = JSON.parse(gitBuffer(['show', `${sha}:server/package.json`]).toString('utf8'));
    return { ok: true, deps: pkg.dependencies || {} };
  } catch {
    return { ok: false, deps: {} };
  }
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function findIscc(explicit) {
  const candidates = [
    explicit,
    process.env.ISCC,
    'C:\\Program Files\\Inno Setup 7\\ISCC.exe',
    'C:\\Program Files (x86)\\Inno Setup 7\\ISCC.exe',
    'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
    'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
  ].filter(Boolean);
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error('ISCC.exe not found. Pass --iscc <path> or set the ISCC environment variable.');
  }
  return found;
}

function packageVersionAt(sha) {
  const pkg = JSON.parse(gitBuffer(['show', `${sha}:server/package.json`]).toString('utf8'));
  if (!pkg.version) throw new Error('server/package.json at target has no version');
  return String(pkg.version);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(usage());
    return;
  }

  const fromSha = gitText(['rev-parse', '--verify', `${opts.from}^{commit}`]);
  const toSha = gitText(['rev-parse', '--verify', `${opts.to}^{commit}`]);
  if (fromSha === toSha) throw new Error(`Nothing to package: ${opts.from} and ${opts.to} point to the same commit`);

  const version = packageVersionAt(toSha);
  if (opts.version && opts.version !== version) {
    throw new Error(`--version ${opts.version} does not match server/package.json at ${opts.to} (${version})`);
  }

  const raw = gitBuffer(['diff', '--name-status', '-z', '--no-renames', fromSha, toSha, '--']).toString('utf8');
  const tokens = raw.split('\0');
  const included = [];
  const deleted = [];
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    const status = tokens[i];
    const rel = tokens[i + 1];
    if (!status || !rel) continue;
    const code = status[0];
    if (code === 'D') {
      if (isRuntimePath(rel)) deleted.push(rel);
    } else if (isRuntimePath(rel)) {
      included.push(rel);
    }
  }
  if (!included.length && !deleted.length) {
    throw new Error(`No runtime files changed between ${opts.from} and ${opts.to}`);
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gapyar-update-'));
  const stageDir = path.join(workDir, 'stage');
  const issPath = path.join(workDir, 'GapYar-Update.iss');
  let builtFile = null;

  try {
    fs.mkdirSync(stageDir, { recursive: true });
    for (const rel of included) {
      const dest = path.resolve(stageDir, rel);
      if (!dest.startsWith(path.resolve(stageDir) + path.sep)) {
        throw new Error(`Refusing to stage path outside staging dir: ${rel}`);
      }
      const data = gitBuffer(['show', `${toSha}:${rel}`]);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, data);
    }

    const baseDeps = depsAt(fromSha);
    const targetDeps = depsAt(toSha);
    const depsChanged = !baseDeps.ok
      || !targetDeps.ok
      || JSON.stringify(sortObject(baseDeps.deps)) !== JSON.stringify(sortObject(targetDeps.deps));
    let nodeModulesIncluded = false;
    if (depsChanged) {
      const srcModules = path.join(ROOT, 'server', 'node_modules');
      if (!fs.existsSync(srcModules)) {
        throw new Error('server dependencies changed but server/node_modules is missing');
      }
      const destModules = path.join(stageDir, 'server', 'node_modules');
      fs.mkdirSync(path.dirname(destModules), { recursive: true });
      fs.cpSync(srcModules, destModules, { recursive: true });
      nodeModulesIncluded = true;
    }

    const iconPath = path.join(ROOT, 'ai.ico');
    if (!fs.existsSync(iconPath)) throw new Error('ai.ico not found in repository root');
    const stageForIss = stageDir;
    const iconForIss = iconPath;
    const deleteLines = deleted.length
      ? '\n[InstallDelete]\n' + deleted.map((rel) => `Type: files; Name: "{app}\\${rel.replace(/\//g, '\\')}"`).join('\n') + '\n'
      : '';
    const iss = `; Generated by installer/build-update.mjs (${opts.from} -> ${opts.to})
#define UpdateVersion "${version}"
#define StageDir "${stageForIss}"
#define IconFile "${iconForIss}"

[Setup]
AppId=${APP_ID}
AppName=GapYar
AppVersion={#UpdateVersion}
AppVerName=GapYar {#UpdateVersion}
AppPublisher=Morteza Nemati
DefaultDirName={autopf}\\GapYar
DefaultGroupName=GapYar
DisableProgramGroupPage=yes
OutputBaseFilename=GapYar-Update-{#UpdateVersion}
Compression=lzma
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64
PrivilegesRequired=lowest
UninstallDisplayIcon={app}\\GapYar.exe
SetupIconFile={#IconFile}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Files]
Source: "{#StageDir}\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
${deleteLines}`;
    fs.writeFileSync(issPath, iss, 'utf8');

    const iscc = findIscc(opts.iscc);
    const outDir = path.resolve(opts.out || path.join(ROOT, 'installer', 'Output'));
    fs.mkdirSync(outDir, { recursive: true });
    const compileOut = execFileSync(iscc, ['--quiet-progress', `--output-dir=${outDir}`, issPath], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const lines = String(compileOut || '').trim().split(/\r?\n/).filter(Boolean);
    if (lines.length) console.log(lines[lines.length - 1]);

    builtFile = path.join(outDir, `GapYar-Update-${version}.exe`);
    if (!fs.existsSync(builtFile)) throw new Error(`Expected output not found: ${builtFile}`);
    const stat = fs.statSync(builtFile);
    const checksum = await sha256File(builtFile);
    const checksumFile = `${builtFile}.sha256`;
    fs.writeFileSync(checksumFile, `${checksum}  ${path.basename(builtFile)}\n`, 'utf8');
    console.log(`Update package: ${builtFile}`);
    console.log(`Checksum file: ${checksumFile}`);
    console.log(`SHA-256: ${checksum}`);
    console.log(`Version: ${version} | Size: ${(stat.size / 1024).toFixed(1)} KB (${stat.size} bytes)`);
    console.log(`Range: ${opts.from} (${fromSha.slice(0, 7)}) -> ${opts.to} (${toSha.slice(0, 7)})`);
    console.log(`Packaged files (${included.length}):`);
    for (const rel of included) console.log(`  + ${rel}`);
    if (deleted.length) {
      console.log(`Removed files (${deleted.length}):`);
      for (const rel of deleted) console.log(`  - ${rel}`);
    }
    console.log(`node_modules included: ${nodeModulesIncluded ? 'yes (dependencies changed)' : 'no (dependencies unchanged)'}`);
    console.log('Models, runtime files, binaries and user data are not included; existing files remain in place.');
  } finally {
    if (opts.keepStage) console.log(`Staging kept at: ${workDir}`);
    else {
      try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
    }
  }
}

main().catch((err) => {
  console.error(`build-update: ${err.message || err}`);
  process.exit(1);
});
