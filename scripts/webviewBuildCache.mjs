import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CACHE_SCHEMA_VERSION = '1';
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

export const WEBVIEW_TARGETS = {
  'file-preview-webview': {
    outputs: ['file-preview.html', 'pdf-resources.bin', 'pdf-resources.json'],
    trackedDeps: ['@cherrystudio/file-preview', 'vite', 'react', 'react-dom'],
    resolveEntries: {
      '@cherrystudio/file-preview': '@cherrystudio/file-preview/assets/pdf.worker.js',
    },
  },
  'mermaid-webview': {
    outputs: ['mermaid.html'],
    trackedDeps: ['mermaid', 'vite'],
    resolveEntries: {},
  },
};

function sleepSync(ms) {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function hashDirectoryFiles(hash, rootDir, prefix) {
  if (!existsSync(rootDir)) return;
  const walk = (dir) => {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile()) {
        hash.update(`${prefix}/${relative(rootDir, fullPath)}\0`);
        hash.update(readFileSync(fullPath));
        hash.update('\0');
      }
    }
  };
  walk(rootDir);
}

export function resolveWebviewCacheBaseDir(env = process.env) {
  const base = (env.XDG_CACHE_HOME && env.XDG_CACHE_HOME.trim()) || join(os.homedir(), '.cache');
  return join(base, 'cherry-studio-app', 'webview-dist');
}

function resolvePackageRoot(pkgRequire, dep, resolveEntry) {
  try {
    return dirname(pkgRequire.resolve(`${dep}/package.json`));
  } catch (error) {
    if (!resolveEntry) throw error;
    let dir = dirname(pkgRequire.resolve(resolveEntry));
    for (let i = 0; i < 6; i++) {
      const candidatePkg = join(dir, 'package.json');
      if (existsSync(candidatePkg)) {
        try {
          const parsed = JSON.parse(readFileSync(candidatePkg, 'utf8'));
          if (parsed?.name === dep) return dir;
        } catch {
          // Continue walking upward if package.json is unreadable.
        }
      }
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    throw error;
  }
}

export function computeWebviewCacheKey({ pkgName, pkgDir, repoRoot, env = process.env }) {
  const target = WEBVIEW_TARGETS[pkgName];
  if (!target) {
    throw new Error(`Unknown webview cache target: ${pkgName}`);
  }
  const hash = createHash('sha256');
  hash.update(`schema:${CACHE_SCHEMA_VERSION}\n`);
  hash.update(`pkg:${pkgName}\n`);
  hash.update(`node:${process.versions.node.split('.')[0]}\n`);
  hash.update(`nodeEnv:${env.NODE_ENV ?? ''}\n`);

  for (const file of ['package.json', 'index.html', 'vite.config.ts', 'tsconfig.json']) {
    const filePath = join(pkgDir, file);
    if (existsSync(filePath)) {
      hash.update(`file:${file}\0`);
      hash.update(readFileSync(filePath));
      hash.update('\0');
    }
  }
  hashDirectoryFiles(hash, join(pkgDir, 'src'), 'src');

  if (repoRoot) {
    const lockPath = join(repoRoot, 'pnpm-lock.yaml');
    if (existsSync(lockPath)) {
      hash.update('lockfile\0');
      hash.update(readFileSync(lockPath));
      hash.update('\0');
    }
  }

  const pkgRequire = createRequire(join(pkgDir, 'package.json'));
  for (const dep of target.trackedDeps) {
    try {
      const depDir = resolvePackageRoot(pkgRequire, dep, target.resolveEntries?.[dep]);
      const depPkgJsonPath = join(depDir, 'package.json');
      hash.update(`dep:${dep}\0`);
      hash.update(readFileSync(depPkgJsonPath));
      hash.update('\0');
      if (dep === '@cherrystudio/file-preview') {
        hashDirectoryFiles(hash, join(depDir, 'dist'), `dep:${dep}:dist`);
        hashDirectoryFiles(hash, join(depDir, 'assets'), `dep:${dep}:assets`);
      }
    } catch {
      hash.update(`dep-missing:${dep}\0`);
    }
  }

  return hash.digest('hex').slice(0, 32);
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

function isLockStale(lockDir, staleMs) {
  const ownerPath = join(lockDir, 'owner');
  if (existsSync(ownerPath)) {
    const ownerToken = readFileSync(ownerPath, 'utf8').trim();
    const ownerPid = Number.parseInt(ownerToken.split('-')[0], 10);
    if (Number.isInteger(ownerPid) && ownerPid > 0) {
      return !isPidAlive(ownerPid);
    }
  }
  return Date.now() - statSync(lockDir).mtimeMs > staleMs;
}

function reclaimStaleLock(lockDir) {
  const trashDir = `${lockDir}.reclaim-${process.pid}-${randomBytes(6).toString('hex')}`;
  try {
    renameSync(lockDir, trashDir);
    rmSync(trashDir, { recursive: true, force: true });
  } catch {
    rmSync(trashDir, { recursive: true, force: true });
  }
}

function withDirectoryLock(lockDir, fn, { timeoutMs = 360_000, staleMs = 300_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  const ownerToken = `${process.pid}-${randomBytes(6).toString('hex')}`;
  const ownerPath = join(lockDir, 'owner');
  for (;;) {
    try {
      mkdirSync(lockDir);
      writeFileSync(ownerPath, `${ownerToken}\n`);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        if (isLockStale(lockDir, staleMs)) {
          reclaimStaleLock(lockDir);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for webview cache lock at ${lockDir}`, { cause: error });
      }
      sleepSync(100);
    }
  }
  try {
    return fn();
  } finally {
    try {
      if (existsSync(ownerPath) && readFileSync(ownerPath, 'utf8').trim() === ownerToken) {
        rmSync(lockDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore lock cleanup errors if already reclaimed.
    }
  }
}

function isCacheEntryValid(cacheDir, outputs) {
  const completePath = join(cacheDir, '.complete');
  if (!existsSync(completePath)) return false;
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(completePath, 'utf8'));
  } catch {
    return false;
  }
  if (!manifest || typeof manifest.files !== 'object' || manifest.files === null) return false;
  for (const name of outputs) {
    const expected = manifest.files[name];
    const filePath = join(cacheDir, name);
    if (!expected || !existsSync(filePath)) return false;
    const bytes = readFileSync(filePath);
    if (bytes.length !== expected.size || sha256Buffer(bytes) !== expected.sha256) {
      return false;
    }
  }
  return true;
}

function copyOutputsToDist(sourceDir, distDir, outputs) {
  const stagingDist = `${distDir}.staging-${process.pid}-${Date.now()}`;
  rmSync(stagingDist, { recursive: true, force: true });
  mkdirSync(stagingDist, { recursive: true });
  try {
    for (const name of outputs) {
      copyFileSync(join(sourceDir, name), join(stagingDist, name));
    }
    rmSync(distDir, { recursive: true, force: true });
    renameSync(stagingDist, distDir);
  } finally {
    rmSync(stagingDist, { recursive: true, force: true });
  }
}

function defaultRunViteBuild(pkgDir, env) {
  const pkgRequire = createRequire(join(pkgDir, 'package.json'));
  const vitePkgJsonPath = pkgRequire.resolve('vite/package.json');
  const vitePkg = JSON.parse(readFileSync(vitePkgJsonPath, 'utf8'));
  const viteBin = typeof vitePkg.bin === 'string' ? vitePkg.bin : vitePkg.bin?.vite;
  if (!viteBin) {
    throw new Error('Could not locate vite CLI binary in vite/package.json');
  }
  const viteCli = resolve(dirname(vitePkgJsonPath), viteBin);
  execFileSync(process.execPath, [viteCli, 'build'], {
    cwd: pkgDir,
    env,
    stdio: 'inherit',
  });
}

export function ensureWebviewBuild({
  pkgName,
  pkgDir,
  repoRoot,
  env = process.env,
  runViteBuild = defaultRunViteBuild,
}) {
  const target = WEBVIEW_TARGETS[pkgName];
  if (!target) {
    throw new Error(`Unknown webview cache target: ${pkgName}`);
  }
  const distDir = join(pkgDir, 'dist');

  if (env.CHERRY_DISABLE_WEBVIEW_CACHE === '1') {
    runViteBuild(pkgDir, env);
    return { cacheHit: false, bypassed: true, cacheDir: null };
  }

  const cacheKey = computeWebviewCacheKey({ pkgName, pkgDir, repoRoot, env });
  const cacheBaseDir = resolveWebviewCacheBaseDir(env);
  mkdirSync(cacheBaseDir, { recursive: true });
  const cacheDir = join(cacheBaseDir, `${pkgName}-${cacheKey}`);

  if (isCacheEntryValid(cacheDir, target.outputs)) {
    copyOutputsToDist(cacheDir, distDir, target.outputs);
    return { cacheHit: true, bypassed: false, cacheDir };
  }

  return withDirectoryLock(`${cacheDir}.lock`, () => {
    if (isCacheEntryValid(cacheDir, target.outputs)) {
      copyOutputsToDist(cacheDir, distDir, target.outputs);
      return { cacheHit: true, bypassed: false, cacheDir };
    }

    rmSync(cacheDir, { recursive: true, force: true });
    runViteBuild(pkgDir, env);

    const files = {};
    const stagingCache = `${cacheDir}.tmp-${process.pid}-${Date.now()}`;
    rmSync(stagingCache, { recursive: true, force: true });
    mkdirSync(stagingCache, { recursive: true });
    try {
      for (const name of target.outputs) {
        const builtPath = join(distDir, name);
        if (!existsSync(builtPath)) {
          throw new Error(`WebView build for ${pkgName} did not produce ${name}`);
        }
        const bytes = readFileSync(builtPath);
        files[name] = { size: bytes.length, sha256: sha256Buffer(bytes) };
        copyFileSync(builtPath, join(stagingCache, name));
      }
      writeFileSync(
        join(stagingCache, '.complete'),
        `${JSON.stringify({ schemaVersion: 1, pkgName, cacheKey, files }, null, 2)}\n`,
      );
      try {
        renameSync(stagingCache, cacheDir);
      } catch (error) {
        if (
          !['EEXIST', 'ENOTEMPTY'].includes(error.code) ||
          !isCacheEntryValid(cacheDir, target.outputs)
        ) {
          throw error;
        }
      }
    } finally {
      rmSync(stagingCache, { recursive: true, force: true });
    }

    return { cacheHit: false, bypassed: false, cacheDir };
  });
}

function main() {
  const pkgName = process.argv[2];
  if (!pkgName || !(pkgName in WEBVIEW_TARGETS)) {
    throw new Error(
      `Usage: node scripts/webviewBuildCache.mjs <${Object.keys(WEBVIEW_TARGETS).join('|')}>`,
    );
  }
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(scriptDir, '..');
  const pkgDir = join(repoRoot, 'packages', pkgName);
  const result = ensureWebviewBuild({ pkgName, pkgDir, repoRoot });
  if (result.cacheHit) {
    console.log(`[webview-cache] Reused cached ${pkgName} dist (${result.cacheDir})`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(`[webview-cache] ${error.message}`);
    process.exitCode = 1;
  }
}
