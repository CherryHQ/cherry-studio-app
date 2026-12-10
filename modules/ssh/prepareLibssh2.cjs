/* global __dirname */
const { execFileSync } = require('node:child_process');
const { createHash, randomBytes } = require('node:crypto');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } = require('node:fs');
const os = require('node:os');
const { join } = require('node:path');

function resolveXdgCacheDir(env = process.env) {
  const base = (env.XDG_CACHE_HOME && env.XDG_CACHE_HOME.trim()) || join(os.homedir(), '.cache');
  return join(base, 'cherry-studio-app', 'libssh2');
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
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

  try {
    if (existsSync(cachedArchive) && sha256File(cachedArchive) === pin.archiveSha256) {
      return cachedArchive;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const stagedArchive = join(
    cacheDir,
    `.download-${process.pid}-${randomBytes(6).toString('hex')}.tar.gz`,
  );
  try {
    downloadArchive(pin.archiveUrl, pin.archiveSha256, stagedArchive);
    renameSync(stagedArchive, cachedArchive);
    return cachedArchive;
  } finally {
    rmSync(stagedArchive, { force: true });
  }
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
