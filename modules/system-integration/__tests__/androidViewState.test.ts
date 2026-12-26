import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const source = readFileSync(
  join(
    __dirname,
    '../android/src/main/java/expo/modules/systemintegration/SystemIntegrationPackage.kt',
  ),
  'utf8',
);

test('excludes only the mounted React root from Android view state saving', () => {
  expect(readFileSync(join(__dirname, '../android/build.gradle'), 'utf8')).toContain(
    'com.facebook.react:react-android',
  );
  expect(source).toContain('import expo.modules.core.interfaces.Package');
  expect(source).toContain('override fun createReactActivityLifecycleListeners(');
  expect(source).toMatch(
    /override fun onContentChanged\(activity: Activity\)[^{]*\{[^}]*\(activity as\? ReactActivity\)\?\.reactDelegate\?\.reactRootView\?\.setSaveFromParentEnabled\(false\)/,
  );
  expect(source).not.toMatch(
    /onSaveInstanceState|savedInstanceState|decorView|android\.R\.id\.content/,
  );
});
