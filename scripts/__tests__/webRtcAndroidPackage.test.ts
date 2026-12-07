import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const version = '155.0.1';
const patchPath = `patches/react-native-webrtc@${version}.patch`;
const packageRoot = dirname(require.resolve('react-native-webrtc/package.json'));
const source = readFileSync(
  join(packageRoot, 'android/src/main/java/com/oney/WebRTCModule/WebRTCModulePackage.java'),
  'utf8',
);

// Native wiring guards for the installed patch; device startup latency and memory need
// separate measurements. BaseReactPackage metadata must not construct the legacy module.
test('pins the WebRTC native patch to the installed dependency and lockfile', () => {
  const hash = createHash('sha256').update(readFileSync(patchPath)).digest('hex');
  expect(readFileSync('pnpm-workspace.yaml', 'utf8')).toContain(
    `react-native-webrtc@${version}: ${patchPath}`,
  );
  expect(readFileSync('pnpm-lock.yaml', 'utf8')).toContain(
    `  react-native-webrtc@${version}: ${hash}\n`,
  );
});

test('registers a lazy legacy module with no eager package constructor path', () => {
  expect(source).toContain('extends BaseReactPackage');
  expect(source).not.toContain('createNativeModules(');
  expect(source).toContain('MODULE_NAME = "WebRTCModule"');
  expect(source).toMatch(
    /new ReactModuleInfo\(MODULE_NAME, "com\.oney\.WebRTCModule\.WebRTCModule",\s*false, false, false, false\)/,
  );
  expect(source).toMatch(
    /getModule\(String name, ReactApplicationContext reactContext\)\s*\{\s*return MODULE_NAME\.equals\(name\) \? new WebRTCModule\(reactContext\) : null;/,
  );
  expect(source.match(/new WebRTCModule\(/g)).toHaveLength(1);
});

test('retains the video view registration and the production Dav1d exclusion', () => {
  expect(source).toContain('new RTCVideoViewManager()');
  expect(readFileSync(join(packageRoot, 'android/consumer-rules.pro'), 'utf8')).toContain(
    '-keep class !org.webrtc.Dav1dDecoderJni,org.webrtc.** { *; }',
  );
});
