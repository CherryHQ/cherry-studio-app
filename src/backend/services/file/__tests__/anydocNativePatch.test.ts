import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const anydocGradle = readFileSync(
  join(dirname(require.resolve('react-native-anydoc/package.json')), 'android/build.gradle'),
  'utf8',
);

// Upgrade guard for AnyDoc's Android Gradle dependencies. 0.4.2+ retired the dynamic `fbjni:+`
// line so AnyDoc inherits the exact fbjni version declared by react-android instead of drifting
// and breaking `libfbjni.so` loading at launch.
test('AnyDoc inherits fbjni from react-android without declaring a conflicting fbjni version', () => {
  expect(anydocGradle).toContain('implementation "com.facebook.react:react-android:+"');
  expect(anydocGradle).not.toMatch(/com\.facebook\.fbjni:fbjni:/);
});
