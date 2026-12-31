import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

test.each([
  { args: ['--platform', 'android'], profile: ['--profile', 'development'], customPlugin: false },
  { args: ['--platform', 'ios', '-e', 'production'], profile: [], customPlugin: false },
  { args: ['--platform', 'android'], profile: ['--profile', 'development'], customPlugin: true },
])(
  'uses project tools for $args (custom plugin: $customPlugin)',
  ({ args, profile, customPlugin }) => {
    const directory = mkdtempSync(join(tmpdir(), 'cherry-build-launcher-'));
    try {
      const resultFile = join(directory, 'result.json');
      const globalBin = join(directory, 'global-bin');
      mkdirSync(globalBin);
      // A global eas must never run, even when it is the first executable on PATH.
      writeFileSync(join(globalBin, 'eas'), '#!/usr/bin/env node\nprocess.exit(99);\n', {
        mode: 0o755,
      });
      for (const name of ['eas-cli', 'eas-cli-local-build-plugin']) {
        const root = join(directory, 'node_modules', name);
        mkdirSync(join(root, 'bin'), { recursive: true });
        writeFileSync(join(root, 'package.json'), JSON.stringify({ name }));
      }
      writeFileSync(
        join(directory, 'node_modules/eas-cli/bin/run'),
        `const { spawnSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const plugin = spawnSync(process.env.EAS_LOCAL_BUILD_PLUGIN_PATH, [], { encoding: 'utf8' });
writeFileSync(process.env.CHERRY_LAUNCHER_RESULT, JSON.stringify({
  args: process.argv.slice(2),
  plugin: plugin.stdout.trim(),
  pluginStatus: plugin.status,
  eagerDisable: process.env.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP ?? null,
  anydocSkipIos: process.env.ANYDOC_SKIP_IOS_CORE ?? null,
}));
process.exit(plugin.status ?? 1);
`,
      );
      const pluginPath = customPlugin
        ? join(directory, 'custom-plugin')
        : join(directory, 'node_modules/eas-cli-local-build-plugin/bin/run');
      const expectedPlugin = customPlugin ? 'custom-plugin' : 'project-plugin';
      writeFileSync(pluginPath, `#!/usr/bin/env node\nconsole.log('${expectedPlugin}');\n`, {
        mode: 0o755,
      });
      const wrapper = join(directory, 'buildLocal.ts');
      copyFileSync(resolve('scripts/buildLocal.ts'), wrapper);
      mkdirSync(join(directory, 'release'), { recursive: true });
      copyFileSync(
        resolve('scripts/release/buildCacheEnv.ts'),
        join(directory, 'release/buildCacheEnv.ts'),
      );
      symlinkSync(process.execPath, join(globalBin, 'node'));
      const env: NodeJS.ProcessEnv = {
        NODE_ENV: 'test',
        PATH: globalBin,
        TMPDIR: directory,
        CHERRY_LAUNCHER_RESULT: resultFile,
        // npm exec used to make nested npx select the outer CLI package as its executable source.
        npm_config_package: 'eas-cli@22.2.0',
      };
      if (customPlugin) env.EAS_LOCAL_BUILD_PLUGIN_PATH = pluginPath;
      const result = spawnSync(
        process.execPath,
        ['--import', require.resolve('tsx'), wrapper, ...args],
        { cwd: directory, env, encoding: 'utf8', timeout: 10_000 },
      );
      expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
      const isAndroid = args.includes('android');
      expect(JSON.parse(readFileSync(resultFile, 'utf8'))).toEqual({
        args: ['build', '--local', ...profile, ...args],
        plugin: expectedPlugin,
        pluginStatus: 0,
        eagerDisable: '1',
        anydocSkipIos: isAndroid ? '1' : null,
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

describe('local EAS build environment', () => {
  let root: string;
  let bin: string;

  beforeEach(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), 'cherry-build-launcher-opts-')));
    bin = join(root, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'ccache'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    writeFileSync(
      join(bin, 'xcodebuild'),
      '#!/bin/sh\nprintf "Xcode 27.3\\nBuild version 27C1\\n"\n',
      { mode: 0o755 },
    );
    copyFileSync(resolve('scripts/buildLocal.ts'), join(root, 'buildLocal.ts'));
    mkdirSync(join(root, 'release'));
    copyFileSync(
      resolve('scripts/release/buildCacheEnv.ts'),
      join(root, 'release/buildCacheEnv.ts'),
    );
    const cli = join(root, 'node_modules/eas-cli/bin/run');
    mkdirSync(dirname(cli), { recursive: true });
    writeFileSync(
      cli,
      `
      const { existsSync, readFileSync, writeFileSync } = require('node:fs');
      const { EAS_LOCAL_BUILD_WORKINGDIR: workdir, GYM_XCCONFIG: config } = process.env;
      writeFileSync('result.json', JSON.stringify({
        env: process.env, args: process.argv.slice(2),
        existed: !!workdir && existsSync(workdir),
        content: config ? readFileSync(config, 'utf8') : null,
      }));
      if (process.env.TEST_SIGNAL) process.kill(process.pid, process.env.TEST_SIGNAL);
      process.exitCode = Number(process.env.TEST_EXIT || 0);
    `,
    );
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function launch(args: string[], overrides: Record<string, string | undefined> = {}) {
    const result = spawnSync(
      process.execPath,
      ['--import', require.resolve('tsx'), join(root, 'buildLocal.ts'), ...args],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 10000,
        env: {
          NODE_ENV: 'test',
          PATH: bin,
          TMPDIR: root,
          XDG_CACHE_HOME: join(root, 'xdg'),
          EAS_LOCAL_BUILD_PLUGIN_PATH: join(bin, 'plugin'),
          ...overrides,
        },
      },
    );
    if (overrides.TEST_SIGNAL) {
      expect(result.signal).toBe(overrides.TEST_SIGNAL);
    } else {
      expect(result.status).toBe(Number(overrides.TEST_EXIT ?? 0));
    }
    if (overrides.EAS_LOCAL_BUILD_SKIP_CLEANUP !== '1') expect(result.stderr).toBe('');
    return JSON.parse(readFileSync(join(root, 'result.json'), 'utf8'));
  }

  it('prepares and verifies the selected branch when main has no workspace step', () => {
    const runtime = join(root, 'runtimePlugins');
    mkdirSync(runtime);
    writeFileSync(
      join(runtime, 'prepare.ts'),
      `export async function prepareRunnerRuntime() {
        return { assets: '/verified/assets', channel: { hosts: ['approved'] } };
      }`,
    );
    writeFileSync(
      join(root, 'verifyRuntimePackage.ts'),
      `import { writeFileSync } from 'node:fs';
      export function verifyRuntimePackage(output, env) {
        writeFileSync('verified.json', JSON.stringify([output, env.CHERRY_RUNTIME_ASSETS, env.CHERRY_RUNTIME_CHANNEL]));
      }`,
    );
    const args = ['--platform', 'android', '--profile', 'production', '--output', 'result.apk'];
    const job = { GITHUB_ACTIONS: 'true', GITHUB_WORKFLOW: 'Branch Build' };
    launch(args, { ...job, TEST_EXIT: '7' });
    const verified = join(root, 'verified.json');
    expect(existsSync(verified)).toBe(false);
    const { env } = launch(args, job);
    expect(env.CHERRY_RUNTIME_ASSETS).toBe('/verified/assets');
    expect(JSON.parse(env.CHERRY_RUNTIME_CHANNEL)).toEqual({ hosts: ['approved'] });
    expect(JSON.parse(readFileSync(verified, 'utf8'))).toEqual([
      'result.apk',
      env.CHERRY_RUNTIME_ASSETS,
      env.CHERRY_RUNTIME_CHANNEL,
    ]);
  });

  it('leaves prepared builds and the simulator on their existing paths', () => {
    const job = { GITHUB_ACTIONS: 'true', GITHUB_WORKFLOW: 'Branch Build' };
    const { env } = launch(['-p', 'ios'], {
      ...job,
      CHERRY_RUNTIME_CHANNEL: 'provided',
      CHERRY_RUNTIME_ASSETS: '/assets',
    });
    expect(env.CHERRY_RUNTIME_CHANNEL).toBe('provided');
    expect(env.CHERRY_RUNTIME_ASSETS).toBe('/assets');
    const simulator = launch(['-p', 'ios', '-e', 'development-simulator'], job);
    expect(simulator.env.CHERRY_RUNTIME_CHANNEL).toBeUndefined();
  });

  it.each([
    { args: ['--platform', 'all'], useCcache: '1' },
    { args: [], useCcache: undefined },
  ])('preserves adaptive defaults without owning a workdir for $args', ({ args, useCcache }) => {
    const { env } = launch(args);
    expect(env.EAS_LOCAL_BUILD_WORKINGDIR).toBeUndefined();
    expect(env.GYM_XCCONFIG).toBeUndefined();
    expect(env.ANYDOC_SKIP_IOS_CORE).toBeUndefined();
    expect(env.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP).toBe('1');
    expect(env.USE_CCACHE).toBe(useCcache);
    expect(readdirSync(root).some((name) => name.startsWith('cherry-eas-'))).toBe(false);
  });

  it('injects both CMake launchers, disables the daemon and cleans Android workdirs', () => {
    const { env, existed } = launch(['-p=android'], { CHERRY_EAGER_BUNDLE: '1' });
    expect(existed).toBe(false);
    expect(env.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP).toBeUndefined();
    expect(env).toMatchObject({
      ANYDOC_SKIP_IOS_CORE: '1',
      CMAKE_C_COMPILER_LAUNCHER: join(bin, 'ccache'),
      CMAKE_CXX_COMPILER_LAUNCHER: join(bin, 'ccache'),
      CCACHE_DIR: join(root, 'xdg/cherry-studio-app/ccache-android'),
      CCACHE_NOHASHDIR: '1',
      CCACHE_BASEDIR: join(env.EAS_LOCAL_BUILD_WORKINGDIR, 'build'),
      GRADLE_OPTS: '-Dorg.gradle.caching=true -Dorg.gradle.daemon=false',
    });
    expect(existsSync(dirname(env.EAS_LOCAL_BUILD_WORKINGDIR))).toBe(false);
    const disabled = launch(['--platform=android'], { CHERRY_DISABLE_ANDROID_CCACHE: '1' });
    expect(disabled.env.CMAKE_C_COMPILER_LAUNCHER).toBeUndefined();
    expect(disabled.env.GRADLE_OPTS).toBe('-Dorg.gradle.caching=true');
  });

  it.each([{ TEST_EXIT: '0' }, { TEST_EXIT: '7' }, { TEST_SIGNAL: 'SIGTERM' }])(
    'cleans the iOS config sibling and parent on %j',
    (exit) => {
      const { env, content, existed, args } = launch(['--platform', 'ios', '-e=production'], exit);
      const parent = dirname(env.EAS_LOCAL_BUILD_WORKINGDIR);
      expect(args).toEqual(['build', '--local', '--platform', 'ios', '-e=production']);
      expect(existed).toBe(false);
      expect(env.EAS_LOCAL_BUILD_WORKINGDIR).toBe(join(parent, 'work'));
      expect(env.GYM_XCCONFIG).toBe(join(parent, 'cherry-build.xcconfig'));
      expect(content).toContain(`${parent}/work/build=/^cherry`);
      expect(content).toContain('/xcode-cas/v1/27C1/release');
      expect(env.USE_CCACHE).toBe('0');
      expect(env.GYM_DERIVED_DATA_PATH).toBeUndefined();
      expect(env.EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP).toBeUndefined();
      expect(existsSync(parent)).toBe(false);
    },
  );

  it('retains owned paths only on request and keeps local Doctor opt-outs', () => {
    const { env, content } = launch(['-p', 'ios'], {
      EAS_LOCAL_BUILD_SKIP_CLEANUP: '1',
      CHERRY_SKIP_EXPO_DOCTOR: '1',
    });
    expect(existsSync(env.GYM_XCCONFIG)).toBe(true);
    expect(content).toContain('/xcode-cas/v1/27C1/development');
    expect(env.EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP).toBe('1');
    expect(existsSync(env.EAS_LOCAL_BUILD_WORKINGDIR)).toBe(false);
  });

  it('owns only the config for user workdirs and backs off on final symlinks', () => {
    const work = join(root, 'user');
    mkdirSync(work);
    const link = join(root, 'link');
    symlinkSync(work, link, 'dir');
    const supplied = launch(['-p', 'ios'], { EAS_LOCAL_BUILD_WORKINGDIR: work });
    expect(supplied.env.EAS_LOCAL_BUILD_WORKINGDIR).toBe(work);
    expect(supplied.env.EAS_LOCAL_BUILD_SKIP_CLEANUP).toBeUndefined();
    expect(supplied.content).toContain(`${work}/build=/^cherry`);
    expect(supplied.env.GYM_XCCONFIG).toContain('/cherry-eas-xcconfig-');
    expect(existsSync(dirname(supplied.env.GYM_XCCONFIG))).toBe(false);
    expect(readdirSync(work)).toEqual([]);
    const linked = launch(['-p', 'ios'], { EAS_LOCAL_BUILD_WORKINGDIR: link });
    expect(linked.env.EAS_LOCAL_BUILD_WORKINGDIR).toBe(link);
    expect(linked.env.EAS_LOCAL_BUILD_SKIP_CLEANUP).toBeUndefined();
    expect(linked.env.GYM_XCCONFIG).toBeUndefined();
    expect(linked.env.USE_CCACHE).toBe('1');
    expect(existsSync(link)).toBe(true);
    const nested = launch(['-p', 'ios'], {
      EAS_LOCAL_BUILD_WORKINGDIR: join(link, 'nested'),
      EAS_LOCAL_BUILD_SKIP_CLEANUP: '1',
    });
    expect(nested.env.EAS_LOCAL_BUILD_WORKINGDIR).toBe(join(work, 'nested'));
    expect(existsSync(nested.env.GYM_XCCONFIG)).toBe(true);
    expect(nested.existed).toBe(false);
  });

  it('respects explicit ccache and opt-outs without changing user config', () => {
    const { env } = launch(['-p', 'ios'], { CHERRY_DISABLE_XCODE_CAS: '1' });
    expect(env.USE_CCACHE).toBe('1');
    expect(env.CCACHE_DIR).toBe(join(root, 'xdg/cherry-studio-app/ccache'));
    const disabled = launch(['-p', 'ios'], {
      CHERRY_DISABLE_CCACHE: '1',
      USE_CCACHE: '1',
      CHERRY_ENABLE_EXPO_DOCTOR: '1',
      EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP: '1',
    });
    expect(disabled.env.USE_CCACHE).toBe('0');
    expect(disabled.env.GYM_XCCONFIG).toBeUndefined();
    expect(disabled.env.EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP).toBeUndefined();
  });
});

test('keeps eas-cli and eas-cli-local-build-plugin aligned on @expo/eas-build-job', () => {
  const requireFromProject = createRequire(resolve('package.json'));
  const rootPkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8')) as {
    devDependencies?: Record<string, string>;
  };
  const easCliPkg = requireFromProject('eas-cli/package.json') as {
    version: string;
    dependencies?: Record<string, string>;
  };
  const localPluginPkg = requireFromProject('eas-cli-local-build-plugin/package.json') as {
    version: string;
    dependencies?: Record<string, string>;
  };

  expect(easCliPkg.version).toBe(rootPkg.devDependencies?.['eas-cli']);
  expect(localPluginPkg.version).toBe(rootPkg.devDependencies?.['eas-cli-local-build-plugin']);
  expect(easCliPkg.dependencies?.['@expo/eas-build-job']).toBeTruthy();
  expect(localPluginPkg.dependencies?.['@expo/eas-build-job']).toBe(
    easCliPkg.dependencies?.['@expo/eas-build-job'],
  );
});

test('routes EAS CLI HTTPS requests through https_proxy on Node 24 without ERR_INVALID_PROTOCOL', async () => {
  const connectTargets: string[] = [];
  const server = createServer();
  server.on('connect', (req, socket) => {
    connectTargets.push(req.url ?? '');
    socket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
    socket.destroy();
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  try {
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected loopback proxy server to bind to an IP port.');
    }

    const childScript = [
      "const { createRequire } = require('node:module');",
      "const { resolve } = require('node:path');",
      "const requireFromProject = createRequire(resolve('package.json'));",
      "const requireFromEas = createRequire(requireFromProject.resolve('eas-cli/package.json'));",
      "const fetchMod = requireFromEas('./build/fetch.js');",
      '(async () => {',
      '  let errorCode = null;',
      '  let errorMessage = null;',
      '  try {',
      "    await fetchMod.default('https://api.expo.dev/graphql', { method: 'POST' });",
      '  } catch (error) {',
      "    errorCode = error && typeof error === 'object' && 'code' in error ? error.code : null;",
      '    errorMessage = error instanceof Error ? error.message : String(error);',
      '  }',
      '  process.stdout.write(JSON.stringify({',
      '    hasAgent: Boolean(fetchMod.httpsProxyAgent),',
      '    errorCode,',
      '    errorMessage,',
      '  }));',
      '})();',
    ].join('\n');

    const childResult = await new Promise<{
      status: number | null;
      stdout: string;
      stderr: string;
    }>((resolveChild, rejectChild) => {
      const child = spawn(process.execPath, ['-e', childScript], {
        cwd: process.cwd(),
        env: {
          NODE_ENV: process.env.NODE_ENV,
          PATH: process.env.PATH,
          https_proxy: `http://127.0.0.1:${address.port}`,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 10_000,
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        stdout += chunk;
      });
      child.stderr.on('data', (chunk: string) => {
        stderr += chunk;
      });
      child.once('error', rejectChild);
      child.once('close', (status) => {
        resolveChild({ status, stdout, stderr });
      });
    });

    expect({ status: childResult.status, stderr: childResult.stderr }).toEqual({
      status: 0,
      stderr: '',
    });
    const parsed = JSON.parse(childResult.stdout) as {
      hasAgent: boolean;
      errorCode: string | null;
      errorMessage: string | null;
    };
    expect(parsed.hasAgent).toBe(true);
    expect(connectTargets).toEqual(['api.expo.dev:443']);
    expect(parsed.errorCode).not.toBe('ERR_INVALID_PROTOCOL');
    expect(parsed.errorMessage).not.toMatch(/Protocol "https:" not supported/i);
    expect(parsed.errorMessage).toContain('502');
  } finally {
    await new Promise<void>((resolveClose) => {
      server.close(() => resolveClose());
    });
  }
});
