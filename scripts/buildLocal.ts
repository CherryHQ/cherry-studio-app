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

const result = runBuild();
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
