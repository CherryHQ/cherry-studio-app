import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

const PATCH_SPECS = [
  {
    spec: 'react-native-anydoc@0.6.0',
    path: 'patches/react-native-anydoc@0.6.0.patch',
  },
  {
    spec: 'react-native-quick-crypto@1.1.11',
    path: 'patches/react-native-quick-crypto@1.1.11.patch',
  },
  {
    spec: 'react-native-enriched-markdown@1.2.0',
    path: 'patches/react-native-enriched-markdown@1.2.0.patch',
  },
];

describe('native download XDG cache patches', () => {
  test.each(PATCH_SPECS)(
    'pins $path in pnpm-workspace.yaml and pnpm-lock.yaml',
    ({ spec, path }) => {
      const patchBytes = readFileSync(path);
      const digest = createHash('sha256').update(patchBytes).digest('hex');
      expect(readFileSync('pnpm-workspace.yaml', 'utf8')).toContain(`${spec}: ${path}`);
      expect(readFileSync('pnpm-lock.yaml', 'utf8')).toContain(`  ${spec}: ${digest}\n`);
    },
  );

  test('wires requested-ABI XDG caching into AnyDoc Android Gradle and QuickCrypto OpenSSL podspec', () => {
    const anydocDir = dirname(require.resolve('react-native-anydoc/package.json'));
    const anydocGradle = readFileSync(join(anydocDir, 'android/build.gradle'), 'utf8');
    expect(anydocGradle).toContain('XDG_CACHE_HOME');
    expect(anydocGradle).toContain('anydocRequestedAbis');
    expect(anydocGradle).toContain('abiFilters(*anydocRequestedAbis)');
    expect(anydocGradle).toContain('java.util.zip.CRC32');
    expect(anydocGradle).toContain('crc.value == entry.crc');
    expect(anydocGradle).toContain('.libanydoc_mobile.a.tmp-');

    const branchBuildWorkflow = readFileSync('.github/workflows/branch-build.yml', 'utf8');
    expect(branchBuildWorkflow).toContain("inputs.target != 'android-production' && '0' || ''");
    expect(branchBuildWorkflow).not.toContain("inputs.target == 'android-production' && '' || '0'");

    const quickCryptoDir = dirname(require.resolve('react-native-quick-crypto/package.json'));
    const podspec = readFileSync(join(quickCryptoDir, 'QuickCrypto.podspec'), 'utf8');
    expect(podspec).toContain("ENV['XDG_CACHE_HOME']");
    expect(podspec).toContain('Digest::SHA256.file(cached_archive)');
    expect(podspec).toContain('FileUtils.mv(staged_archive, cached_archive)');
  });

  test('install-anydoc-core.js caches verified iOS archive in XDG_CACHE_HOME, skips curl on cache hit, and recovers from corruption', () => {
    if (process.platform !== 'darwin') return;

    const anydocDir = dirname(require.resolve('react-native-anydoc/package.json'));
    const temp = mkdtempSync(join(tmpdir(), 'cherry-anydoc-cache-'));
    try {
      const binDir = join(temp, 'bin');
      const cacheHome = join(temp, 'xdg-cache');
      const curlLog = join(temp, 'curl.log');
      mkdirSync(binDir, { recursive: true });

      writeFileSync(
        join(binDir, 'curl'),
        `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const out = args[args.indexOf('-o') + 1];
fs.appendFileSync(process.env.CURL_LOG, 'fetch\\n');
fs.writeFileSync(out, Buffer.from(process.env.ZIP_PAYLOAD, 'utf8'));
`,
        { mode: 0o755 },
      );

      writeFileSync(
        join(binDir, 'unzip'),
        `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const zipPath = args[1];
const content = fs.readFileSync(zipPath, 'utf8');
if (args[0] === '-tq') {
  if (!['VALID_ANYDOC_ZIP', 'MISSING_SLICE_ZIP', 'HEADERS_ONLY_ZIP', 'BAD_PLIST_ZIP'].includes(content)) {
    process.exit(2);
  }
  process.exit(0);
}
const dest = args[args.indexOf('-d') + 1];
const info = path.join(dest, 'AnydocCore.xcframework', 'Info.plist');
fs.mkdirSync(path.dirname(info), { recursive: true });
fs.writeFileSync(
  info,
  content === 'BAD_PLIST_ZIP'
    ? '<plist><dict><key>AvailableLibraries</key><array><dict><key>LibraryIdentifier</key><string>ios-arm64</string><key>LibraryPath</key><string>AnydocCore.framework</string>'
    : '<plist><dict><key>AvailableLibraries</key><array><dict><key>LibraryIdentifier</key><string>ios-arm64</string><key>LibraryPath</key><string>AnydocCore.framework</string></dict></array></dict></plist>',
);
if (content === 'VALID_ANYDOC_ZIP' || content === 'BAD_PLIST_ZIP') {
  const bin = path.join(dest, 'AnydocCore.xcframework', 'ios-arm64', 'AnydocCore.framework', 'AnydocCore');
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, 'macho-slice');
} else if (content === 'HEADERS_ONLY_ZIP') {
  const hdr = path.join(dest, 'AnydocCore.xcframework', 'ios-arm64', 'AnydocCore.framework', 'Headers', 'AnydocCore.h');
  fs.mkdirSync(path.dirname(hdr), { recursive: true });
  fs.writeFileSync(hdr, '// header only, no Mach-O binary');
} else if (content !== 'MISSING_SLICE_ZIP') {
  process.exit(2);
}
`,
        { mode: 0o755 },
      );

      const setupPkg = (name: string) => {
        const pkgDir = join(temp, name);
        mkdirSync(join(pkgDir, 'scripts'), { recursive: true });
        copyFileSync(
          join(anydocDir, 'scripts/install-anydoc-core.js'),
          join(pkgDir, 'scripts/install-anydoc-core.js'),
        );
        writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ version: '0.6.0' }));
        return pkgDir;
      };

      const baseEnv: NodeJS.ProcessEnv = {
        ...process.env,
        PATH: `${binDir}${delimiter}${process.env.PATH ?? ''}`,
        XDG_CACHE_HOME: cacheHome,
        CURL_LOG: curlLog,
        ZIP_PAYLOAD: 'VALID_ANYDOC_ZIP',
        ANYDOC_IOS_CORE_URL: 'https://example.test/anydoc-core.zip',
      };
      delete baseEnv.ANYDOC_SKIP_IOS_CORE;

      const pkg0 = setupPkg('pkg-skip');
      const skipped = spawnSync(process.execPath, [join(pkg0, 'scripts/install-anydoc-core.js')], {
        env: { ...baseEnv, ANYDOC_SKIP_IOS_CORE: '1' },
        encoding: 'utf8',
      });
      expect(skipped.status).toBe(0);
      expect(existsSync(curlLog)).toBe(false);

      const pkg1 = setupPkg('pkg-1');
      const first = spawnSync(process.execPath, [join(pkg1, 'scripts/install-anydoc-core.js')], {
        env: baseEnv,
        encoding: 'utf8',
      });
      expect(first.status).toBe(0);
      expect(existsSync(join(pkg1, 'ios/AnydocCore.xcframework/Info.plist'))).toBe(true);
      expect(readFileSync(curlLog, 'utf8')).toBe('fetch\n');

      // Second clean checkout hits XDG cache with 0 curl calls
      const pkg2 = setupPkg('pkg-2');
      const second = spawnSync(process.execPath, [join(pkg2, 'scripts/install-anydoc-core.js')], {
        env: baseEnv,
        encoding: 'utf8',
      });
      expect(second.status).toBe(0);
      expect(existsSync(join(pkg2, 'ios/AnydocCore.xcframework/Info.plist'))).toBe(true);
      expect(readFileSync(curlLog, 'utf8')).toBe('fetch\n');

      // Corrupt cached zip -> auto-heals via curl
      const anydocCacheDir = join(cacheHome, 'cherry-studio-app/anydoc');
      const cachedZipName = readdirSync(anydocCacheDir).find((f) => f.endsWith('.zip'))!;
      writeFileSync(join(anydocCacheDir, cachedZipName), 'CORRUPT');
      const pkg3 = setupPkg('pkg-3');
      const third = spawnSync(process.execPath, [join(pkg3, 'scripts/install-anydoc-core.js')], {
        env: baseEnv,
        encoding: 'utf8',
      });
      expect(third.status).toBe(0);
      expect(existsSync(join(pkg3, 'ios/AnydocCore.xcframework/Info.plist'))).toBe(true);
      expect(readFileSync(curlLog, 'utf8')).toBe('fetch\nfetch\n');
      // Archive missing slice binary, headers-only, or invalid Info.plist must NOT be cached or installed
      for (const badPayload of [
        'MISSING_SLICE_ZIP',
        'HEADERS_ONLY_ZIP',
        'BAD_PLIST_ZIP',
      ] as const) {
        const pkgBadSlice = setupPkg(`pkg-bad-${badPayload}`);
        const badSliceResult = spawnSync(
          process.execPath,
          [join(pkgBadSlice, 'scripts/install-anydoc-core.js')],
          {
            env: {
              ...baseEnv,
              ANYDOC_IOS_CORE_URL: `https://example.test/${badPayload}.zip`,
              ZIP_PAYLOAD: badPayload,
            },
            encoding: 'utf8',
          },
        );
        expect(badSliceResult.status).toBe(0);
        expect(badSliceResult.stderr + badSliceResult.stdout).toContain(
          badPayload === 'BAD_PLIST_ZIP'
            ? 'could not install the iOS core automatically'
            : 'missing valid slice binary',
        );
        expect(existsSync(join(pkgBadSlice, 'ios/AnydocCore.xcframework/Info.plist'))).toBe(false);
        expect(readdirSync(anydocCacheDir).filter((f) => f.endsWith('.zip'))).toHaveLength(1);
        expect(readdirSync(anydocCacheDir).some((f) => f.includes('.download-'))).toBe(false);
      }
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  test('vendor-ratex.mjs caches SHA-256 verified downloads in XDG_CACHE_HOME and recovers from corruption', async () => {
    const emDir = dirname(require.resolve('react-native-enriched-markdown/package.json'));
    const temp = mkdtempSync(join(tmpdir(), 'cherry-ratex-cache-'));

    const xcBytes = Buffer.from('XCFRAMEWORK_ZIP_BYTES');
    const srcBytes = Buffer.from('SOURCE_TGZ_BYTES');
    const xcSha = createHash('sha256').update(xcBytes).digest('hex');
    const srcSha = createHash('sha256').update(srcBytes).digest('hex');
    let hitCount = 0;

    const server = createServer((req, res) => {
      hitCount += 1;
      if (req.url === '/xc.zip') {
        res.end(xcBytes);
      } else if (req.url === '/src.tgz') {
        res.end(srcBytes);
      } else {
        res.statusCode = 404;
        res.end();
      }
    });

    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));

    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const binDir = join(temp, 'bin');
      const cacheHome = join(temp, 'xdg-cache');
      mkdirSync(binDir, { recursive: true });

      // Stub unzip and tar for deterministic cross-platform extraction
      writeFileSync(
        join(binDir, 'unzip'),
        `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const dest = args[args.indexOf('-d') + 1];
const plist = path.join(dest, 'RaTeX.xcframework', 'Info.plist');
fs.mkdirSync(path.dirname(plist), { recursive: true });
fs.writeFileSync(plist, '<plist/>');
`,
        { mode: 0o755 },
      );
      writeFileSync(
        join(binDir, 'tar'),
        `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const dest = args[args.indexOf('-C') + 1];
const root = path.join(dest, 'ratex-src');
fs.mkdirSync(path.join(root, 'fonts'), { recursive: true });
fs.writeFileSync(path.join(root, 'RaTeXRenderer.swift'), 'struct RaTeXRenderer {}');
fs.writeFileSync(path.join(root, 'fonts', 'KaTeX.ttf'), 'ttf');
fs.writeFileSync(path.join(root, 'LICENSE'), 'MIT');
`,
        { mode: 0o755 },
      );

      const manifestPath = join(temp, 'ratex-version.json');
      writeFileSync(
        manifestPath,
        JSON.stringify({
          tag: 'v1.0.0',
          xcframework: { url: `${baseUrl}/xc.zip`, sha256: xcSha },
          source: {
            url: `${baseUrl}/src.tgz`,
            sha256: srcSha,
            prefix: 'ratex-src',
            swiftSources: ['RaTeXRenderer.swift'],
            fontsDir: 'fonts',
            license: 'LICENSE',
          },
        }),
      );

      const runVendor = (outDir: string) =>
        new Promise<{ status: number | null; stderr: string }>((resolveRun, rejectRun) => {
          const child = spawn(
            process.execPath,
            [join(emDir, 'vendor-ratex.mjs'), '--manifest', manifestPath, '--output', outDir],
            {
              env: {
                ...process.env,
                PATH: `${binDir}${delimiter}${process.env.PATH ?? ''}`,
                XDG_CACHE_HOME: cacheHome,
              },
              stdio: ['ignore', 'pipe', 'pipe'],
            },
          );
          let stderr = '';
          child.stderr.on('data', (chunk: Buffer) => {
            stderr += chunk.toString('utf8');
          });
          child.once('error', rejectRun);
          child.once('close', (status) => resolveRun({ status, stderr }));
        });

      const out1 = join(temp, 'out1');
      const first = await runVendor(out1);
      expect({ status: first.status, stderr: first.stderr }).toEqual({ status: 0, stderr: '' });
      expect(hitCount).toBe(2);
      expect(existsSync(join(out1, '.stamp'))).toBe(true);

      // Clean output hits XDG cache with 0 HTTP fetches
      const out2 = join(temp, 'out2');
      const second = await runVendor(out2);
      expect({ status: second.status, stderr: second.stderr }).toEqual({ status: 0, stderr: '' });
      expect(hitCount).toBe(2);
      expect(existsSync(join(out2, '.stamp'))).toBe(true);

      // Corrupt one cached .bin -> re-fetches only that asset
      const ratexCacheDir = join(cacheHome, 'cherry-studio-app/enriched-markdown');
      writeFileSync(join(ratexCacheDir, `xcframework-${xcSha}.bin`), 'CORRUPT');
      const out3 = join(temp, 'out3');
      const third = await runVendor(out3);
      expect({ status: third.status, stderr: third.stderr }).toEqual({ status: 0, stderr: '' });
      expect(hitCount).toBe(3);
      expect(existsSync(join(out3, '.stamp'))).toBe(true);

      // Failed download releases its lock cleanly without leaving stale .lock behind
      const missingManifest = join(temp, 'ratex-missing.json');
      writeFileSync(
        missingManifest,
        JSON.stringify({
          tag: 'v1.0.1',
          xcframework: { url: `${baseUrl}/does-not-exist.zip`, sha256: 'a'.repeat(64) },
          source: {
            url: `${baseUrl}/src.tgz`,
            sha256: srcSha,
            prefix: 'ratex-src',
            swiftSources: ['RaTeXRenderer.swift'],
            fontsDir: 'fonts',
            license: 'LICENSE',
          },
        }),
      );
      const outFail = join(temp, 'out-fail');
      const failed = await new Promise<{ status: number | null; stderr: string }>(
        (resRun, rejRun) => {
          const child = spawn(
            process.execPath,
            [join(emDir, 'vendor-ratex.mjs'), '--manifest', missingManifest, '--output', outFail],
            {
              env: {
                ...process.env,
                PATH: `${binDir}${delimiter}${process.env.PATH ?? ''}`,
                XDG_CACHE_HOME: cacheHome,
              },
              stdio: ['ignore', 'pipe', 'pipe'],
            },
          );
          let stderr = '';
          child.stderr.on('data', (chunk: Buffer) => {
            stderr += chunk.toString('utf8');
          });
          child.once('error', rejRun);
          child.once('close', (status) => resRun({ status, stderr }));
        },
      );
      expect(failed.status).not.toBe(0);
      expect(readdirSync(ratexCacheDir).some((f) => f.includes('.download-'))).toBe(false);
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      rmSync(temp, { recursive: true, force: true });
    }
  });

  test('vendor-grammars.mjs leaves no staging files on runtime download failure and validates sharedSrc/scanner', async () => {
    const emDir = dirname(require.resolve('react-native-enriched-markdown/package.json'));
    const temp = mkdtempSync(join(tmpdir(), 'cherry-grammar-lock-'));
    const server = createServer((_req, res) => {
      res.statusCode = 500;
      res.end('server error');
    });
    await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));

    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
      const cacheHome = join(temp, 'xdg-cache');
      const manifestPath = join(temp, 'grammar-versions.json');
      writeFileSync(
        manifestPath,
        JSON.stringify({
          runtime: {
            ref: 'v0.26.7',
            tarball: `http://127.0.0.1:${addr.port}/runtime.tar.gz`,
            sha256: 'b'.repeat(64),
          },
          grammars: {},
        }),
      );

      const failed = await new Promise<{ status: number | null; stderr: string }>(
        (resRun, rejRun) => {
          const child = spawn(
            process.execPath,
            [
              join(emDir, 'vendor-grammars.mjs'),
              '--from-npm',
              '--manifest',
              manifestPath,
              '--vendor-dir',
              join(temp, 'vendor'),
            ],
            {
              env: { ...process.env, XDG_CACHE_HOME: cacheHome },
              stdio: ['ignore', 'pipe', 'pipe'],
            },
          );
          let stderr = '';
          child.stderr.on('data', (chunk: Buffer) => {
            stderr += chunk.toString('utf8');
          });
          child.once('error', rejRun);
          child.once('close', (status) => resRun({ status, stderr }));
        },
      );

      expect(failed.status).not.toBe(0);
      const grammarCacheDir = join(cacheHome, 'cherry-studio-app/enriched-markdown/grammars');
      expect(
        existsSync(grammarCacheDir)
          ? readdirSync(grammarCacheDir).some((f) => f.includes('.download-'))
          : false,
      ).toBe(false);

      const script = readFileSync(join(emDir, 'vendor-grammars.mjs'), 'utf8');
      expect(script).toContain('validateExtractedGrammarDir');
      expect(script).toContain('sharedSrc');
      expect(script).toContain('src/parser.c');
      expect(script).toContain('src/scanner.c');
      expect(script).toContain('Promise.allSettled');
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      rmSync(temp, { recursive: true, force: true });
    }
  });
});
