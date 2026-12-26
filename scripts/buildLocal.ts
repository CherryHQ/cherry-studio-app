import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import {
  appendGradleBuildCacheOpt,
  appendGradleNoDaemonOpt,
  detectCcacheBinary,
  detectXcodeVersion,
  resolveAdaptiveCcacheEnv,
  resolveAndroidNdkCcacheEnv,
  resolveBuildLocalPlatform,
  resolveBuildLocalProfile,
  resolveCanonicalExistingOrParentPath,
  resolveCanonicalWorkdirPaths,
  resolveEagerBundleDisableValue,
  resolveExpoDoctorDisableValue,
  resolveIosCompilerCachePlan,
} from './release/buildCacheEnv';

const requireFromProject = createRequire(resolve('package.json'));
const args = process.argv.slice(2);
const profileName = resolveBuildLocalProfile(args);
const hasProfile = args.some(
  (arg) => arg === '--profile' || arg.startsWith('--profile=') || arg.startsWith('-e'),
);
const targetPlatform = resolveBuildLocalPlatform(args);
const childEnv: NodeJS.ProcessEnv = {
  ...process.env,
  // Avoid a nested npx invocation inheriting npm exec's package-selection settings.
  EAS_LOCAL_BUILD_PLUGIN_PATH:
    process.env.EAS_LOCAL_BUILD_PLUGIN_PATH ??
    requireFromProject.resolve('eas-cli-local-build-plugin/bin/run'),
};

// `@expo/build-tools` treats any non-empty string (including `'0'`) as skipping eager bundling.
const eagerDisableValue = resolveEagerBundleDisableValue(process.env);
if (eagerDisableValue === undefined) {
  delete childEnv.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP;
} else {
  childEnv.EAS_BUILD_DISABLE_BUNDLE_JAVASCRIPT_STEP = eagerDisableValue;
}

const doctorDisableValue = resolveExpoDoctorDisableValue(process.env, { defaultDisable: false });
if (doctorDisableValue === undefined) {
  delete childEnv.EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP;
} else {
  childEnv.EAS_BUILD_DISABLE_EXPO_DOCTOR_STEP = doctorDisableValue;
}

function runBuild() {
  // Either own the parent of work/ or just a separate config directory. EAS needs work/ empty.
  let ownedDir: string | undefined;
  const retainOwnedDir = childEnv.EAS_LOCAL_BUILD_SKIP_CLEANUP === '1';
  try {
    const ccachePath = detectCcacheBinary(childEnv);
    if (targetPlatform === 'ios' || targetPlatform === 'android') {
      const userWorkdir = process.env.EAS_LOCAL_BUILD_WORKINGDIR?.trim();
      let projectBuildDir: string | undefined;
      let xcconfigPath: string | undefined;
      if (userWorkdir) {
        // Keep the caller's EAS_LOCAL_BUILD_SKIP_CLEANUP semantics for their workdir;
        // this wrapper only owns and cleans its separate temporary config directory.
        const paths = resolveCanonicalExistingOrParentPath(userWorkdir);
        if (paths.ok) {
          childEnv.EAS_LOCAL_BUILD_WORKINGDIR = paths.path;
          projectBuildDir = paths.projectBuildDir;
          if (targetPlatform === 'ios') {
            ownedDir = mkdtempSync(join(tmpdir(), 'cherry-eas-xcconfig-'));
            xcconfigPath = join(realpathSync.native(ownedDir), 'cherry-build.xcconfig');
          }
        }
      } else {
        ownedDir = mkdtempSync(join(tmpdir(), 'cherry-eas-local-'));
        const paths = resolveCanonicalWorkdirPaths(ownedDir);
        childEnv.EAS_LOCAL_BUILD_WORKINGDIR = paths.workdir;
        projectBuildDir = paths.projectBuildDir;
        xcconfigPath = join(paths.parentDir, 'cherry-build.xcconfig');
      }

      if (targetPlatform === 'android') {
        childEnv.ANYDOC_SKIP_IOS_CORE ??= '1';
        childEnv.GRADLE_OPTS = appendGradleBuildCacheOpt(childEnv.GRADLE_OPTS);
        const ndkCache = resolveAndroidNdkCcacheEnv({
          platform: targetPlatform,
          projectBuildDir,
          env: childEnv,
          ccachePath,
        });
        if (ndkCache.enabled) {
          Object.assign(childEnv, ndkCache.env);
          childEnv.GRADLE_OPTS = appendGradleNoDaemonOpt(childEnv.GRADLE_OPTS);
        }
      } else {
        const plan = resolveIosCompilerCachePlan({
          platform: targetPlatform,
          profileName,
          workdir: childEnv.EAS_LOCAL_BUILD_WORKINGDIR,
          projectBuildDir,
          xcconfigPath,
          env: childEnv,
          xcodeVersion: detectXcodeVersion(childEnv),
          ccachePath,
        });
        if (plan.mode === 'xcode-cas') {
          mkdirSync(plan.casPath, { recursive: true });
          writeFileSync(plan.xcconfigPath, plan.xcconfigContent, { mode: 0o600 });
        }
        Object.assign(childEnv, plan.env);
      }
    } else {
      const adaptive = resolveAdaptiveCcacheEnv({
        platform: targetPlatform,
        env: childEnv,
        ccachePath,
      });
      Object.assign(childEnv, adaptive.env);
    }

    return spawnSync(
      process.execPath,
      [
        requireFromProject.resolve('eas-cli/bin/run'),
        'build',
        '--local',
        ...(hasProfile ? [] : ['--profile', profileName]),
        ...args,
      ],
      { stdio: 'inherit', env: childEnv },
    );
  } finally {
    if (ownedDir) {
      if (retainOwnedDir) {
        console.error(`Retained local build directory: ${ownedDir}`);
      } else {
        rmSync(ownedDir, { recursive: true, force: true });
      }
    }
  }
}

async function main() {
  // Branch Build runs the workflow on main and the launcher on the selected branch.
  // Only bridge older workflows that predate both workspace outputs.
  let output: string | undefined;
  if (
    childEnv.GITHUB_ACTIONS === 'true' &&
    childEnv.GITHUB_WORKFLOW === 'Branch Build' &&
    profileName !== 'development-simulator' &&
    childEnv.CHERRY_RUNTIME_CHANNEL === undefined &&
    childEnv.CHERRY_RUNTIME_ASSETS === undefined
  ) {
    const index = args.indexOf('--output');
    if (index === -1 || !args[index + 1]) throw new Error('Branch Build requires an output path');
    output = args[index + 1];
    const { prepareRunnerRuntime } = await import('./runtimePlugins/prepare');
    const { assets, channel } = await prepareRunnerRuntime();
    childEnv.CHERRY_RUNTIME_CHANNEL = JSON.stringify(channel);
    childEnv.CHERRY_RUNTIME_ASSETS = assets;
  }

  const result = runBuild();
  if (result.error) {
    throw new Error(
      'Could not start the project EAS CLI. Run pnpm install with the repository toolchain.',
    );
  }
  if (result.signal) {
    process.kill(process.pid, result.signal);
    return;
  }
  process.exitCode = result.status ?? 1;
  if (result.status === 0 && output) {
    const { verifyRuntimePackage } = await import('./verifyRuntimePackage');
    verifyRuntimePackage(output, childEnv);
    console.log('Verified packaged workspace runtime');
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
