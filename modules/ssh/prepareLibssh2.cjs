/* global __dirname */
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} = require('node:fs');
const os = require('node:os');
const { join } = require('node:path');

const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

function resolveXdgCacheDir(env = process.env) {
  const base = (env.XDG_CACHE_HOME && env.XDG_CACHE_HOME.trim()) || join(os.homedir(), '.cache');
  return join(base, 'cherry-studio-app', 'libssh2');
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function isPidDead(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === 'ESRCH';
  }
}

function isLockStale(lockDir, staleMs) {
  const pidPath = join(lockDir, 'pid');
  if (existsSync(pidPath)) {
    const ownerPid = Number.parseInt(readFileSync(pidPath, 'utf8').trim(), 10);
    if (isPidDead(ownerPid)) return true;
  }
  return Date.now() - statSync(lockDir).mtimeMs > staleMs;
}

function withArchiveLock(lockDir, fn, { timeoutMs = 360_000, staleMs = 300_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      mkdirSync(lockDir);
      writeFileSync(join(lockDir, 'pid'), `${process.pid}\n`);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        if (isLockStale(lockDir, staleMs)) {
          rmSync(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for libssh2 cache lock at ${lockDir}`, { cause: error });
      }
      sleepSync(100);
    }
  }
  try {
    return fn();
  } finally {
    try {
      const pidPath = join(lockDir, 'pid');
      if (!existsSync(pidPath) || readFileSync(pidPath, 'utf8').trim() === String(process.pid)) {
        rmSync(lockDir, { recursive: true, force: true });
      }
    } catch {
      // Ignore lock cleanup errors if already reclaimed.
    }
  }
}

function downloadArchive(archiveUrl, expectedSha256, targetPath) {
  execFileSync(
    'curl', // NOSONAR trusted build tool resolved from PATH
    [
      '--fail',
      '--location',
      '--silent',
      '--show-error',
      '--retry',
      '2',
      '--connect-timeout',
      '30',
      '--max-time',
      '120',
      '--retry-max-time',
      '180',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '--output',
      targetPath,
      archiveUrl,
    ],
    { stdio: 'inherit', timeout: 210000 },
  );
  if (sha256File(targetPath) !== expectedSha256) {
    throw new Error('libssh2 archive SHA-256 mismatch');
  }
}

function ensureVerifiedCachedArchive(pin) {
  const cacheDir = resolveXdgCacheDir();
  mkdirSync(cacheDir, { recursive: true });
  const cachedArchive = join(cacheDir, `libssh2-${pin.archiveSha256}.tar.gz`);
  const lockDir = `${cachedArchive}.lock`;

  if (existsSync(cachedArchive) && sha256File(cachedArchive) === pin.archiveSha256) {
    return cachedArchive;
  }

  return withArchiveLock(lockDir, () => {
    if (existsSync(cachedArchive)) {
      if (sha256File(cachedArchive) === pin.archiveSha256) {
        return cachedArchive;
      }
      rmSync(cachedArchive, { force: true });
    }
    const stagedArchive = join(cacheDir, `.download-${process.pid}-${Date.now()}.tar.gz`);
    try {
      downloadArchive(pin.archiveUrl, pin.archiveSha256, stagedArchive);
      try {
        renameSync(stagedArchive, cachedArchive);
      } catch (error) {
        if (
          !['EEXIST', 'ENOTEMPTY'].includes(error.code) ||
          !existsSync(cachedArchive) ||
          sha256File(cachedArchive) !== pin.archiveSha256
        ) {
          throw error;
        }
      }
      return cachedArchive;
    } finally {
      rmSync(stagedArchive, { force: true });
    }
  });
}

/** Fetch once per archive digest; only publish a fully verified, extracted tree. */
function prepareLibssh2(moduleRoot = __dirname) {
  const pin = JSON.parse(readFileSync(join(moduleRoot, 'upstream.json'), 'utf8'));
  if (!/^[a-f0-9]{64}$/.test(pin.archiveSha256) || !pin.archiveUrl.startsWith('https://'))
    throw new Error('Invalid libssh2 source pin');
  const relativeSource = `.cache/libssh2-${pin.archiveSha256}`;
  const source = join(moduleRoot, relativeSource);
  const isComplete = () =>
    ['include/libssh2.h', 'src/libssh2_priv.h', 'COPYING'].every((file) =>
      existsSync(join(source, file)),
    );
  if (isComplete()) return relativeSource;
  if (existsSync(source)) throw new Error(`Incomplete libssh2 cache; remove ${source} and retry`);

  const cache = join(moduleRoot, '.cache');
  mkdirSync(cache, { recursive: true });
  const temporary = mkdtempSync(join(cache, 'download-'));
  try {
    const archive = ensureVerifiedCachedArchive(pin);
    const extracted = join(temporary, 'source');
    mkdirSync(extracted);
    // prettier-ignore
    execFileSync('tar', ['-xzf', archive, '--strip-components=1', '-C', extracted], { stdio: 'inherit', timeout: 30000 }); // NOSONAR trusted build tool resolved from PATH
    for (const file of ['include/libssh2.h', 'src/libssh2_priv.h', 'COPYING'])
      if (!existsSync(join(extracted, file))) throw new Error(`libssh2 archive is missing ${file}`);
    try {
      renameSync(extracted, source);
    } catch (error) {
      // Separate ABI configurations can download concurrently; the first complete tree wins.
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code) || !isComplete()) throw error;
    }
    return relativeSource;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

module.exports = { prepareLibssh2 };
if (require.main === module) {
  try {
    process.stdout.write(prepareLibssh2());
  } catch (error) {
    console.error(`[Ssh] ${error.message}`);
    process.exitCode = 1;
  }
}
