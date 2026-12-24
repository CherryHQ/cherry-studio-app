import { readFileSync } from 'node:fs';

test('diagnostic uploads leave the shared Expo queue but retain one cancellable transfer', () => {
  const source = readFileSync(
    'modules/diagnostics/android/src/main/java/expo/modules/diagnostics/DiagnosticsModule.kt',
    'utf8',
  );
  const upload = source.slice(
    source.indexOf('AsyncFunction("upload")'),
    source.indexOf('AsyncFunction("sign")'),
  );
  expect(upload).toContain(
    '.runOnQueue(appContext.backgroundCoroutineScope + Dispatchers.IO.limitedParallelism(1))',
  );
  expect(upload).toContain('promise.reject("ERR_UPLOAD_PREPARATION"');
  expect(upload).toMatch(
    /upload = transfer[\s\S]*transfer\.send\([\s\S]*finally \{\s*upload = null/,
  );
  expect(source).toContain('Function("cancelOperations") { upload?.cancel() }');
  expect(source).toMatch(/OnDestroy \{[^}]+upload\?\.cancel\(\)/);
});

test('lifecycle signals never join the audio writer or wait for the recorder lock', () => {
  const source = readFileSync(
    'modules/voice-input/android/src/main/java/expo/modules/voiceinput/VoiceInputModule.kt',
    'utf8',
  );
  const lifecycle = source.slice(
    source.indexOf('OnActivityEntersBackground'),
    source.indexOf('private class VoiceCapture'),
  );
  expect(lifecycle).toMatch(
    /OnActivityEntersBackground \{\s*backgrounded = true\s*capture\?\.interrupt\(\)/,
  );
  expect(lifecycle).toMatch(
    /OnDestroy \{\s*backgrounded = true\s*capture\?\.interrupt\(cancel = true\)/,
  );
  expect(source).toMatch(/capture = next\s*try \{\s*check\(!backgrounded\)/);
  expect(source.match(/\.runOnQueue\(captureQueue\)/g)).toHaveLength(3);
  const interrupt = source.match(/fun interrupt\([^)]*\) \{[\s\S]*?\n  \}/)?.[0];
  expect(interrupt).toContain('running = false');
  expect(interrupt).toContain('Dispatchers.IO.asExecutor().execute');
  expect(interrupt).not.toMatch(/worker\?\.join|file\.delete|synchronized\(/);
  expect(source).toMatch(/fun stop\(\) \{[^}]+worker\?\.join\(\)/);
  expect(source).toMatch(
    /output\.write\(header\.array\(\)\)[\s\S]+emit\("finished", mapOf\("id" to id, "uri"/,
  );
});
