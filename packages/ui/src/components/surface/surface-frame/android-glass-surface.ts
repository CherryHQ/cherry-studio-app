import {
  LiquidGlassSurfaceView,
  liquidMaterialCapabilities,
} from '../../../../../../modules/liquid-material';

/** An older client can report GPU support without registering the surface view. */
export function resolveAndroidGlassSurface(backdropId: string | undefined) {
  if (
    backdropId === undefined ||
    !LiquidGlassSurfaceView ||
    !liquidMaterialCapabilities.supportsAndroidGpuMaterial
  ) {
    return null;
  }
  return { backdropId, NativeGlassSurface: LiquidGlassSurfaceView };
}
