import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const androidDir = resolve(
  __dirname,
  '../../../../../../../modules/liquid-material/android/src/main/java/expo/modules/liquidmaterial',
);

function readKotlin(filename: string) {
  return readFileSync(resolve(androidDir, filename), 'utf8');
}

function sliceBetween(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(endMarker, start + startMarker.length);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe('Android LiquidMaterial GPU performance contract', () => {
  test.each(['LiquidGlassSurfaceView.kt', 'LiquidEdgeBlurView.kt'])(
    '%s releases cached layer and resets draw mode on both disable and detach',
    (filename) => {
      const source = readKotlin(filename);
      const effectSetter = sliceBetween(source, 'var effectEnabled: Boolean = true', 'init {');
      expect(effectSetter).toContain('ensureCachedLayer(false)');
      expect(effectSetter).toContain('cachedLayerNode?.discardDisplayList()');
      expect(effectSetter).toContain('lastDrawMode = 0');

      const onDetached = sliceBetween(
        source,
        'override fun onDetachedFromWindow()',
        'super.onDetachedFromWindow()',
      );
      expect(onDetached).toContain('ensureCachedLayer(false)');
      expect(onDetached).toContain('cachedLayerNode?.discardDisplayList()');
      expect(onDetached).toContain('lastDrawMode = 0');
    },
  );

  test('LiquidGlassSurfaceView caches both AGSL and API 31 draw paths with mode invalidation and consistent 0.5x scaling', () => {
    const source = readKotlin('LiquidGlassSurfaceView.kt');
    expect(source).not.toContain('200f * 100f');
    expect(source).not.toContain('LARGE_SURFACE_DP_AREA');
    expect(source).toContain('DOWNSAMPLED_SCALE = 0.5f');
    expect(source).toContain('MIN_DOWNSAMPLE_BLUR_DP');
    expect(source).toContain('MIN_DOWNSAMPLE_DIM_DP');

    const agsl = sliceBetween(source, 'private fun drawAgslGlass(', 'private fun drawApi31Glass(');
    expect(agsl).toContain('if (lastDrawMode != 1)');
    expect(agsl).toContain('lastDrawMode = 1');
    expect(agsl).toContain('ensureCachedLayer(true)');
    expect(agsl).toContain('canvas.drawRenderNode(layer)');

    const api31Start = source.indexOf('private fun drawApi31Glass(');
    expect(api31Start).toBeGreaterThanOrEqual(0);
    const api31 = source.slice(api31Start);
    expect(api31).toContain('if (lastDrawMode != 2)');
    expect(api31).toContain('lastDrawMode = 2');
    expect(api31).toContain('ensureCachedLayer(true)');
    expect(api31).toContain('canvas.drawRenderNode(layer)');
  });

  test('LiquidEdgeBlurView caches both AGSL and API 31 draw paths with mode invalidation', () => {
    const source = readKotlin('LiquidEdgeBlurView.kt');

    const agsl = sliceBetween(
      source,
      'private fun drawAgslProgressiveBlur(',
      'private fun drawApi31Blur(',
    );
    expect(agsl).toContain('if (lastDrawMode != 1)');
    expect(agsl).toContain('lastDrawMode = 1');
    expect(agsl).toContain('ensureCachedLayer(true)');
    expect(agsl).toContain('canvas.drawRenderNode(layer)');

    const api31 = sliceBetween(
      source,
      'private fun drawApi31Blur(',
      'private fun recordSampleNodeScaled(',
    );
    expect(api31).toContain('if (lastDrawMode != 2)');
    expect(api31).toContain('lastDrawMode = 2');
    expect(api31).toContain('ensureCachedLayer(true)');
    expect(api31).toContain('canvas.drawRenderNode(layer)');
  });

  test('LiquidBackdropHostView uses intra-frame zero-allocation active host caching and intersection-filtered scroll invalidation', () => {
    const source = readKotlin('LiquidBackdropHostView.kt');
    expect(source).toContain('computeRelativeOffset');
    expect(source).toContain('hasVisibleAlpha');
    expect(source).toContain('ACTIVE_HOST_CACHE_WINDOW_MS');
    expect(source).toContain('hostStack.removeAt(i)');
    expect(source).not.toContain('val snapshot = ArrayList<LiquidBackdropHostView>');

    const scrollListener = sliceBetween(source, 'private val scrollChangedListener =', 'init {');
    expect(scrollListener).toContain('abs(sx - lastScrollX) + abs(sy - lastScrollY) < 2');
    expect(scrollListener).toContain('notifyIntersectingConsumersForHost');
    expect(scrollListener).not.toContain('notifyVisibleConsumersForHost');
  });
});
