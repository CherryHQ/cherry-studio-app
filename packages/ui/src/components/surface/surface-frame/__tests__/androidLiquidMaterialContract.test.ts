import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const androidDir = resolve(
  __dirname,
  '../../../../../../../modules/liquid-material/android/src/main/java/expo/modules/liquidmaterial',
);

function readKotlin(filename: string) {
  return readFileSync(resolve(androidDir, filename), 'utf8');
}

describe('Android LiquidMaterial GPU performance contract', () => {
  test.each(['LiquidGlassSurfaceView.kt', 'LiquidEdgeBlurView.kt'])(
    '%s enables hardware compositing layer caching and releases it on teardown/disable',
    (filename) => {
      const source = readKotlin(filename);
      expect(source).toContain('setUseCompositingLayer(enable, null)');
      expect(source).toContain('ensureCachedLayer(true)');
      expect(source).toContain('ensureCachedLayer(false)');
      expect(source).toContain('cachedLayerNode?.discardDisplayList()');
    },
  );

  test('LiquidGlassSurfaceView downsamples blurred surfaces consistently without the 200x100 area jump', () => {
    const source = readKotlin('LiquidGlassSurfaceView.kt');
    expect(source).not.toContain('200f * 100f');
    expect(source).not.toContain('LARGE_SURFACE_DP_AREA');
    expect(source).toContain('DOWNSAMPLED_SCALE = 0.5f');
    expect(source).toContain('MIN_DOWNSAMPLE_BLUR_DP');
    expect(source).toContain('MIN_DOWNSAMPLE_DIM_DP');
  });

  test('LiquidBackdropHostView preserves ancestor-relative offsets, alpha culling, cached active host, and scroll deadband', () => {
    const source = readKotlin('LiquidBackdropHostView.kt');
    expect(source).toContain('computeRelativeOffset');
    expect(source).toContain('hasVisibleAlpha');
    expect(source).toContain('cachedActiveHost');
    expect(source).toContain('getOrResolveActiveHost()');
    expect(source).toContain('abs(sx - lastScrollX) + abs(sy - lastScrollY) < 2');
  });
});
