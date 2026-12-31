import type { ConfigContext } from 'expo/config';

import configureApp from '../../app.config';
import appConfig from '../../app.json';

type MainActivityConfig = {
  mainActivity: { contents: string; language: string };
};

jest.mock('tsx/cjs', () => ({}));

jest.mock('expo/config-plugins', () => ({
  ...jest.requireActual('expo/config-plugins'),
  withAndroidManifest: (config: unknown) => config,
  withDangerousMod: (config: unknown) => config,
  withMainActivity: (
    config: MainActivityConfig,
    action: (mod: { modResults: MainActivityConfig['mainActivity'] }) => unknown,
  ) => {
    action({ modResults: config.mainActivity });
    return config;
  },
}));

const withAndroidSaveState = require('../withAndroidSaveState') as (
  config: MainActivityConfig,
) => MainActivityConfig;
const withTabletOrientation = require('../withTabletOrientation') as (
  config: MainActivityConfig,
) => MainActivityConfig;

const BASE_MAIN_ACTIVITY = [
  'package com.cherryai.cherrystudio_app',
  'import expo.modules.splashscreen.SplashScreenManager',
  '',
  'import android.os.Build',
  'import android.os.Bundle',
  '',
  'import com.facebook.react.ReactActivity',
  'import com.facebook.react.ReactActivityDelegate',
  'import com.facebook.react.defaults.DefaultNewArchitectureEntryPoint.fabricEnabled',
  'import com.facebook.react.defaults.DefaultReactActivityDelegate',
  '',
  'import expo.modules.ReactActivityDelegateWrapper',
  '',
  'class MainActivity : ReactActivity() {',
  '  override fun onCreate(savedInstanceState: Bundle?) {',
  '    SplashScreenManager.registerOnActivity(this)',
  '    super.onCreate(null)',
  '  }',
  '',
  '  override fun getMainComponentName(): String = "main"',
  '',
  '  override fun createReactActivityDelegate(): ReactActivityDelegate {',
  '    return ReactActivityDelegateWrapper(',
  '          this,',
  '          BuildConfig.IS_NEW_ARCHITECTURE_ENABLED,',
  '          object : DefaultReactActivityDelegate(',
  '              this,',
  '              mainComponentName,',
  '              fabricEnabled',
  '          ){})',
  '  }',
  '',
  '  override fun invokeDefaultOnBackPressed() {',
  '      super.invokeDefaultOnBackPressed()',
  '  }',
  '}',
  '',
].join('\n');

function mainActivityConfig(contents = BASE_MAIN_ACTIVITY, language = 'kt'): MainActivityConfig {
  return { mainActivity: { contents, language } };
}

test.each(['development', 'preview', 'production'])(
  'registers withAndroidSaveState for %s builds',
  (profile) => {
    const env = jest.replaceProperty(process, 'env', {
      ...process.env,
      PROFILE: profile,
      APK_UPDATES_ENABLED: 'false',
      DOMESTIC_STORES_ENABLED: 'false',
    });
    try {
      const config = configureApp({ config: appConfig.expo } as unknown as ConfigContext);
      expect(config.plugins).toContain('./plugins/withAndroidSaveState');
    } finally {
      env.restore();
    }
  },
);

test('disables React root parent-state saving before super and strips android:viewHierarchyState after', () => {
  const config = withAndroidSaveState(mainActivityConfig());
  const { contents } = config.mainActivity;

  expect(contents).toContain('import android.view.ViewGroup');
  expect(contents.match(/^import android\.os\.Bundle$/gm)).toHaveLength(1);
  expect(contents).toContain('super.onCreate(null)');

  const overrideIndex = contents.indexOf('override fun onSaveInstanceState(outState: Bundle)');
  const disableIndex = contents.indexOf(
    'content.getChildAt(index).isSaveFromParentEnabled = false',
  );
  const superIndex = contents.indexOf('super.onSaveInstanceState(outState)');
  const removeIndex = contents.indexOf('outState.remove("android:viewHierarchyState")');
  const closingBraceIndex = contents.lastIndexOf('}');

  expect(overrideIndex).toBeGreaterThan(0);
  expect(disableIndex).toBeGreaterThan(overrideIndex);
  expect(superIndex).toBeGreaterThan(disableIndex);
  expect(removeIndex).toBeGreaterThan(superIndex);
  expect(closingBraceIndex).toBeGreaterThan(removeIndex);
  expect(contents).not.toContain('BundlableSavedStateRegistry');

  // Repeatable prebuilds are idempotent.
  expect(withAndroidSaveState(config).mainActivity.contents).toBe(contents);
});

test('composes cleanly with withTabletOrientation regardless of plugin order', () => {
  const orientationFirst = withAndroidSaveState(withTabletOrientation(mainActivityConfig()));
  const saveStateFirst = withTabletOrientation(withAndroidSaveState(mainActivityConfig()));

  for (const result of [orientationFirst, saveStateFirst]) {
    const { contents } = result.mainActivity;
    expect(contents).toContain(
      'requestedOrientation = resources.getInteger(R.integer.cherry_screen_orientation)',
    );
    expect(contents).toContain('outState.remove("android:viewHierarchyState")');
  }
  expect(orientationFirst.mainActivity.contents).toBe(saveStateFirst.mainActivity.contents);
});

test('adds android.os.Bundle import when absent from the template', () => {
  const withoutBundleImport = BASE_MAIN_ACTIVITY.replace('import android.os.Bundle\n', '');
  const config = withAndroidSaveState(mainActivityConfig(withoutBundleImport));
  expect(config.mainActivity.contents).toContain('import android.os.Bundle');
  expect(config.mainActivity.contents).toContain('import android.view.ViewGroup');
});

test('fails explicitly for non-Kotlin MainActivity templates', () => {
  expect(() => withAndroidSaveState(mainActivityConfig('class MainActivity {}', 'java'))).toThrow(
    'requires the Kotlin MainActivity',
  );
});

test('fails explicitly when MainActivity already defines a custom onSaveInstanceState override', () => {
  const customOverride = BASE_MAIN_ACTIVITY.replace(
    '  override fun invokeDefaultOnBackPressed() {',
    [
      '  override fun onSaveInstanceState(outState: Bundle) {',
      '    super.onSaveInstanceState(outState)',
      '  }',
      '',
      '  override fun invokeDefaultOnBackPressed() {',
    ].join('\n'),
  );
  expect(() => withAndroidSaveState(mainActivityConfig(customOverride))).toThrow(
    'already overrides onSaveInstanceState',
  );
});

test('fails explicitly when the MainActivity class declaration is missing', () => {
  expect(() =>
    withAndroidSaveState(mainActivityConfig('package com.cherryai.cherrystudio_app\n')),
  ).toThrow('class MainActivity');
});
