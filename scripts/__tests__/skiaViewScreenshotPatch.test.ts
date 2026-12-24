import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

test('Skia cancels an iOS screenshot when the view has unmounted', () => {
  const sourcePath = 'apple/ViewScreenshotService.mm';
  const patch = readFileSync('patches/@shopify__react-native-skia@2.14.0.patch', 'utf8');
  const screenshotPatch = patch
    .split(/^diff --git /m)
    .find((section) => section.startsWith(`a/${sourcePath} b/${sourcePath}\n`));
  expect(screenshotPatch).toMatch(
    /^ {3}if \(view == NULL\) \{\n-\s*RCTFatal\(.*\);\n +return nullptr;\n +\}/m,
  );
  expect(screenshotPatch).not.toMatch(/^\+.*RCTFatal/m);

  const packageDir = dirname(require.resolve('@shopify/react-native-skia/package.json'));
  const source = readFileSync(join(packageDir, sourcePath), 'utf8');
  expect(source).toMatch(/if \(view == NULL\) \{\s*return nullptr;\s*\}/);
});

test('Skia latches Android SurfaceTexture updateTexImage failures per surface', () => {
  const sourcePath = 'android/cpp/rnskia-android/RNSkOpenGLCanvasProvider.cpp';
  const patch = readFileSync('patches/@shopify__react-native-skia@2.14.0.patch', 'utf8');
  const canvasProviderPatch = patch
    .split(/^diff --git /m)
    .find((section) => section.startsWith(`a/${sourcePath} b/${sourcePath}\n`));
  expect(canvasProviderPatch).toContain('+    if (_jSurfaceTexture && _updateTexImageMethod) {');
  expect(canvasProviderPatch).toContain('+        _updateTexImageMethod = nullptr;');
  expect(canvasProviderPatch).toContain('+  _updateTexImageMethod = nullptr;');

  const packageDir = dirname(require.resolve('@shopify/react-native-skia/package.json'));
  const source = readFileSync(join(packageDir, sourcePath), 'utf8');
  expect(source).toMatch(
    /if \(_jSurfaceTexture && _updateTexImageMethod\) \{[\s\S]*?env->ExceptionClear\(\);[\s\S]*?_updateTexImageMethod = nullptr;/,
  );
  expect(source).toMatch(
    /void RNSkOpenGLCanvasProvider::surfaceDestroyed\(\) \{[\s\S]*?_updateTexImageMethod = nullptr;/,
  );
});
