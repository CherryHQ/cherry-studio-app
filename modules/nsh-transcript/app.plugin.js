/* global __dirname */
const { withDangerousMod } = require('expo/config-plugins');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  createReadStream,
} = require('node:fs');
const { homedir } = require('node:os');
const { join } = require('node:path');

const { tag, sha256 } = require('./upstream.json');

async function matchesArchive(file, digest) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex') === digest;
}

// Local EAS builds unpack a fresh checkout. Reuse only verified archives, never a PATH-provided CLI.
async function archive(name) {
  const digest = sha256[name];
  if (!digest) throw new Error(`No pinned NSH artifact for ${name}`);
  const cache = join(
    process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
    'cherry-studio-app',
    'nsh',
    tag,
  );
  mkdirSync(cache, { recursive: true });
  const file = join(cache, name);
  if (existsSync(file) && (await matchesArchive(file, digest))) return file;
  const staging = mkdtempSync(join(cache, 'download-'));
  try {
    const tmp = join(staging, name);
    execFileSync(
      'curl',
      [
        '--fail',
        '--location',
        '--silent',
        '--show-error',
        '--retry',
        '3',
        '--connect-timeout',
        '30',
        '--speed-limit',
        '1',
        '--speed-time',
        '120',
        '--proto',
        '=https',
        '--proto-redir',
        '=https',
        '--output',
        tmp,
        `https://github.com/longbridge/nsh/releases/download/${tag}/${name}`,
      ],
      { stdio: 'inherit' },
    );
    if (!(await matchesArchive(tmp, digest))) throw new Error(`NSH checksum mismatch for ${name}`);
    renameSync(tmp, file);
    return file;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

async function prepare(platform) {
  const windows = process.platform === 'win32';
  const os = windows ? 'windows' : process.platform === 'darwin' ? 'macos' : process.platform;
  const arch = process.arch === 'x64' ? 'x86_64' : process.arch;
  const cli = await archive(`nsh-${os}-${arch}.${windows ? 'zip' : 'tar.gz'}`);
  const executable = windows ? 'nsh/bin/nsh.exe' : 'nsh/bin/nsh';
  const sdk = await archive(`nsh-embed-${platform}.zip`);
  const root = join(__dirname, '.cache');
  mkdirSync(root, { recursive: true });
  const stage = mkdtempSync(join(root, `${platform}-`));
  try {
    execFileSync('tar', ['-xf', cli, '-C', stage, executable, 'nsh/LICENSE-APACHE']);
    const artifact = platform === 'ios' ? 'NativeShell.xcframework' : 'nsh.aar';
    const member = `nsh-embed-${platform}/${artifact}`;
    // Windows ships bsdtar with zip support. Linux's default tar needs unzip for the SDK.
    if (windows) execFileSync('tar', ['-xf', sdk, '-C', stage, member]);
    else
      execFileSync('unzip', ['-q', sdk, platform === 'ios' ? `${member}/*` : member, '-d', stage]);
    const output = join(stage, `nsh-embed-${platform}`);
    if (platform === 'ios' && process.env.EAS_BUILD_PROFILE === 'development-simulator') {
      // Give Rust its own unwind table without disabling compact unwind in the app hosting Hermes.
      const framework = join(output, 'NativeShell.framework');
      renameSync(join(output, artifact, 'ios-arm64-simulator', 'NativeShell.framework'), framework);
      const binary = join(framework, 'NativeShell');
      const archivePath = join(stage, 'NativeShell.a');
      renameSync(binary, archivePath);
      execFileSync(
        'xcrun',
        [
          '--sdk',
          'iphonesimulator',
          'swiftc',
          '-emit-library',
          '-target',
          'arm64-apple-ios17.0-simulator',
          '-Xlinker',
          '-install_name',
          '-Xlinker',
          '@rpath/NativeShell.framework/NativeShell',
          '-Xlinker',
          '-all_load',
          archivePath,
          '-o',
          binary,
        ],
        { stdio: 'inherit' },
      );
      rmSync(join(output, artifact), { recursive: true });
    }
    const bundle = join(stage, 'bundle');
    execFileSync(join(stage, executable), ['build', 'App.tsx', '--out', bundle], {
      cwd: join(__dirname, 'renderer'),
      stdio: 'inherit',
    });
    const assets = join(output, 'assets/cherry-nsh');
    mkdirSync(assets, { recursive: true });
    for (const file of ['app.json', 'capabilities.json', 'bundle.nshc']) {
      copyFileSync(join(bundle, file), join(assets, file));
    }
    copyFileSync(join(stage, 'nsh/LICENSE-APACHE'), join(assets, 'NSH-LICENSE.txt'));
    const target = join(root, platform);
    rmSync(target, { recursive: true, force: true });
    renameSync(output, target);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

// Run only for the selected native platform during development prebuild, never during app config reads.
module.exports = (config) => {
  for (const platform of ['ios', 'android']) {
    config = withDangerousMod(config, [
      platform,
      async (mod) => {
        await prepare(platform);
        return mod;
      },
    ]);
  }
  return config;
};
