import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

import {
  appendGradleBuildCacheOpt,
  detectCcacheBinary,
  resolveAdaptiveCcacheEnv,
  resolveBuildLocalPlatform,
} from './release/buildCacheEnv';

const requireFromProject = createRequire(resolve('package.json'));
const args = process.argv.slice(2);
const { values } = parseArgs({
  args,
  options: { profile: { type: 'string', short: 'e' } },
  // EAS owns validation of the remaining build arguments.
  strict: false,
  allowPositionals: true,
});

const targetPlatform = resolveBuildLocalPlatform(args);
const childEnv: NodeJS.ProcessEnv = {
  ...process.env,
  // Avoid a nested npx invocation inheriting npm exec's package-selection settings.
  EAS_LOCAL_BUILD_PLUGIN_PATH:
    process.env.EAS_LOCAL_BUILD_PLUGIN_PATH ??
    requireFromProject.resolve('eas-cli-local-build-plugin/bin/run'),
};

// `@expo/build-tools` treats any non-empty string (including `'0'`) as skipping eager bundling.
if (
  process.env.CHERRY_EAGER_BUNDLE === '1' ||
  process.env.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP === ''
) {
  delete childEnv.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP;
} else {
  childEnv.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP =
    process.env.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP ?? '1';
}

if (targetPlatform === 'android') {
  if (childEnv.ANYDOC_SKIP_IOS_CORE === undefined) {
    childEnv.ANYDOC_SKIP_IOS_CORE = '1';
  }
  childEnv.GRADLE_OPTS = appendGradleBuildCacheOpt(childEnv.GRADLE_OPTS);
}

const adaptiveCcache = resolveAdaptiveCcacheEnv({
  platform: targetPlatform,
  env: childEnv,
  ccachePath: detectCcacheBinary(childEnv),
});
Object.assign(childEnv, adaptiveCcache.env);

const result = spawnSync(
  process.execPath,
  [
    requireFromProject.resolve('eas-cli/bin/run'),
    'build',
    '--local',
    ...(values.profile === undefined ? ['--profile', 'development'] : []),
    ...args,
  ],
  {
    stdio: 'inherit',
    // The package script loads local env files before EAS creates its build archive.
    env: childEnv,
  },
);

if (result.error) {
  console.error(
    'Could not start the project EAS CLI. Run pnpm install with the repository toolchain.',
  );
  process.exit(1);
}

if (result.signal) {
  process.kill(process.pid, result.signal);
} else {
  process.exitCode = result.status ?? 1;
}
