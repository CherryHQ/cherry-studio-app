import { readFileSync } from 'node:fs';

// Check the installed inputs to the native builds on Linux CI, independently of SDK availability.
function nativeSource(file: string) {
  return readFileSync(`node_modules/${file}`, 'utf8')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\s+/g, ' ');
}

describe('Android masked view', () => {
  const view = nativeSource(
    '@react-native-masked-view/masked-view/android/src/main/java/org/reactnative/maskedview/RNCMaskedView.java',
  );

  test('checks positive dimensions, texture limits and the ARGB byte budget before allocating', () => {
    expect(view).toContain('MAX_MASK_EDGE = 4096;');
    expect(view).toContain('MAX_MASK_BYTES = 16L * 1024 * 1024;');
    expect(view).toContain(
      'return width > 0 && height > 0 && width <= MAX_MASK_EDGE && height <= MAX_MASK_EDGE && (long) width * height * 4 <= MAX_MASK_BYTES;',
    );
    expect(view).toContain(
      'return isSafeMaskSize(width, height) && width <= canvas.getMaximumBitmapWidth() && height <= canvas.getMaximumBitmapHeight();',
    );
    expect(view).toContain(
      'if (!isSafeMaskSize(width, height)) { return null; } view.layout(0, 0, width, height); final Bitmap bitmap = Bitmap.createBitmap',
    );
    expect(view).toContain(
      'if (fitsCanvas(canvas, maskView.getMeasuredWidth(), maskView.getMeasuredHeight())) { maskView.setVisibility(View.VISIBLE); mBitmapMask = getBitmapFromView(maskView);',
    );
  });

  test('draws children, rejects oversized masks and resets the paint after a failed draw', () => {
    expect(view).toContain(
      'final boolean canDrawMask = fitsCanvas(canvas, getWidth(), getHeight());',
    );
    expect(view).toMatch(
      /super\.dispatchDraw\(canvas\); if \(!canDrawMask[^{}]+mBitmapMask\.getAllocationByteCount\(\) > MAX_MASK_BYTES\) \{ return;/,
    );
    expect(view).toContain(
      'canvas.drawBitmap(mBitmapMask, 0, 0, mPaint); } catch (RuntimeException | OutOfMemoryError ignored) { recycleBitmapMask(); mBitmapMaskInvalidated = true; } finally { mPaint.setXfermode(null);',
    );
    expect(view).toContain('onDetachedFromWindow() { recycleBitmapMask();');
    expect(view).toContain('finally { if (!didDraw) { bitmap.recycle();');
  });
});

test('Android 13 keeps the startup draw gate but leaves splash exit to the system', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  expect(manifest.expo.autolinking.android.buildFromSource).toContain('expo-splash-screen');
  const source = nativeSource(
    'expo-splash-screen/android/src/main/java/expo/modules/splashscreen/SplashScreenManager.kt',
  );
  const registration = source.split('fun registerOnActivity(')[1]?.split('fun hide()')[0];
  expect(registration).toContain('mainActivity.installSplashScreen()');
  expect(registration).toContain('ReactMarker.addListener(contentAppearedListener)');
  expect(registration).toContain('if (keepSplashScreenOnScreen) { return false }');
  expect(registration).toContain(
    'removeOnPreDrawListener(this) return true } }) if (Build.VERSION.SDK_INT == Build.VERSION_CODES.TIRAMISU) return splashScreen.setOnExitAnimationListener',
  );
});

test('Android only requests synchronous region delivery for a fold on the first measurement', () => {
  const view = nativeSource(
    'react-native-reserved-regions/android/src/main/java/com/appandflow/reservedregions/ReservedRegionsView.kt',
  );
  expect(view).toContain(
    'val synchronous = !hasDispatchedRegions && regions.any { it.kind == "division" } handler(this, regions, synchronous) hasDispatchedRegions = true',
  );
});

describe('Expo Android fetch', () => {
  const body = nativeSource('expo/android/src/main/java/expo/modules/fetch/NativeRequest.kt').split(
    'internal class NativeRequest(',
  )[0];

  test('opens a fresh source on every write and never closes the caller-owned sink', () => {
    expect(body).toContain('override fun contentType(): MediaType? = mediaType');
    expect(body).toContain('override fun contentLength(): Long = bytes.size.toLong()');
    expect(body).toContain(
      'override fun writeTo(sink: BufferedSink) { bytes.inputStream().source().use { sink.writeAll(it) } }',
    );
  });

  test('preserves a zero-length body only for verbs that require one', () => {
    expect(body).toContain('METHODS_REQUIRING_BODY = arrayOf("POST", "PUT", "PATCH")');
    expect(body).toContain(
      'if (method in METHODS_REQUIRING_BODY) { ByteArray(0).toRequestBody(mediaType) } else { null }',
    );
  });
});

test('Live Activity fullscreen defaults to false and the getter is only read on iOS 18+', () => {
  const source = nativeSource('expo-widgets/ios/Widgets/Utils.swift');
  const activity = source.split('func getLiveActivityEnvironment(')[1].split('return env')[0];
  expect(activity).toContain('"isActivityFullscreen": false');
  expect(activity).toContain(
    'if #available(iOS 18.0, *) { env["isActivityFullscreen"] = environment.isActivityFullscreen',
  );
  expect(activity.match(/environment\.isActivityFullscreen\b/g)).toHaveLength(1);
});
