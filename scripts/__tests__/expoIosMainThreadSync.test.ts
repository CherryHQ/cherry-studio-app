import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const expoDirectory = dirname(require.resolve('expo/package.json'));
const expoModulesCoreDirectory = dirname(
  require.resolve('expo-modules-core/package.json', { paths: [expoDirectory] }),
);
const expoModulesJsiDirectory = dirname(
  require.resolve('expo-modules-jsi/package.json', { paths: [expoModulesCoreDirectory] }),
);
const reactNativeDirectory = dirname(require.resolve('react-native/package.json'));

// Guards delivery of the iOS synchronous-event deadlock fix (expo/expo#56127) and
// retains source guards for the upstreamed clearQueues/scheduleRelease fixes
// (facebook/react-native#59298, expo/expo#54091). Runtime behavior needs a new iOS build.
describe('iOS synchronous-event main-thread deadlock guards', () => {
  test('registers the expo-modules-core patch with a matching lockfile hash and source build', () => {
    const dependency = 'expo-modules-core@58.2.4';
    const patchPath = `patches/${dependency}.patch`;
    const patch = readFileSync(patchPath, 'utf8');
    const hash = createHash('sha256').update(patch).digest('hex');

    expect(
      JSON.parse(readFileSync(join(expoModulesCoreDirectory, 'package.json'), 'utf8')).version,
    ).toBe('58.2.4');
    expect(readFileSync('pnpm-workspace.yaml', 'utf8')).toContain(`${dependency}: ${patchPath}`);
    expect(readFileSync('pnpm-lock.yaml', 'utf8')).toContain(`  ${dependency}: ${hash}\n`);

    // Precompiled ExpoModulesCore XCFrameworks are disabled when React Native builds from source.
    const { expo } = JSON.parse(readFileSync('app.json', 'utf8')) as {
      expo: { plugins: (string | [string, { ios?: { buildReactNativeFromSource?: boolean } }])[] };
    };
    const buildProperties = expo.plugins.find(
      (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties',
    );
    expect(
      Array.isArray(buildProperties) && buildProperties[1].ios?.buildReactNativeFromSource,
    ).toBe(true);
  });

  test('routes CoreModule.installOnUIRuntime through performSynchronouslyOnMainThread', () => {
    const source = readFileSync(
      join(expoModulesCoreDirectory, 'ios/Core/Modules/CoreModule.swift'),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
    const installMethod = source.slice(source.indexOf('func installOnUIRuntime('));

    expect(installMethod).toContain('try performSynchronouslyOnMainThread {');
    expect(installMethod).not.toContain('DispatchQueue.main.sync');
  });

  test('uses RCTUnsafeExecuteOnMainQueueSync in ExpoModulesCore main-thread sync helpers', () => {
    const source = readFileSync(
      join(expoModulesCoreDirectory, 'ios/Utilities/Utilities.swift'),
      'utf8',
    ).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');

    expect(source).toContain('internal import React');
    expect(source).not.toContain('DispatchQueue.main.sync');

    const mainActorHelper = source
      .slice(source.indexOf('internal func performSynchronouslyOnMainActor'))
      .split('internal func performSynchronouslyOnMainThread')[0];
    expect(mainActorHelper).toContain('return try performSynchronouslyOnMainThread');
    expect(mainActorHelper).toContain('MainActor.assumeIsolated');

    const mainThreadHelper = source
      .slice(source.indexOf('internal func performSynchronouslyOnMainThread'))
      .split('public struct Utilities')[0];
    expect(mainThreadHelper).toMatch(/if Thread\.isMainThread\s*\{\s*return try closure\(\)\s*\}/);
    expect(mainThreadHelper).toContain('withoutActuallyEscaping(closure)');
    expect(mainThreadHelper).toContain('RCTUnsafeExecuteOnMainQueueSync {');
    expect(mainThreadHelper).toContain('result = Result(catching: closure)');
  });

  test('keeps RuntimeScheduler_Modern.clearQueues draining taskQueue_ outside schedulingMutex_', () => {
    const source = readFileSync(
      join(
        reactNativeDirectory,
        'ReactCommon/react/renderer/runtimescheduler/RuntimeScheduler_Modern.cpp',
      ),
      'utf8',
    );
    const clearQueues = source
      .slice(source.indexOf('void RuntimeScheduler_Modern::clearQueues()'))
      .split('\nvoid RuntimeScheduler_Modern::')[0]
      .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');

    expect(clearQueues).toMatch(
      /decltype\(taskQueue_\)\s+drainedTasks;\s*\{\s*std::unique_lock\s+lock\(schedulingMutex_\);\s*drainedTasks\.swap\(taskQueue_\);\s*isEventLoopScheduled_\s*=\s*false;\s*\}/,
    );
  });

  test('keeps ExpoModulesJSI scheduleRelease deferring drops on both JS and main threads', () => {
    const source = readFileSync(
      join(
        expoModulesJsiDirectory,
        'apple/Sources/ExpoModulesJSI/Runtime/JavaScriptRuntimeScheduler.swift',
      ),
      'utf8',
    );
    const scheduleRelease = source
      .slice(source.indexOf('internal func scheduleRelease('))
      .split('\n    @inline')[0];

    expect(scheduleRelease).toContain(
      'guard supportsAsyncScheduling && (isOnJavaScriptThread() || Thread.isMainThread) else {',
    );
  });
});
