export {
  BUILTIN_VISUAL_THEME_IDS,
  type BuiltinVisualThemeId,
  isVisualThemePackReady,
  prewarmVisualThemePack,
  resolveVisualThemePack,
  usePreparedVisualThemePack,
} from './registry';
export {
  areLivingLightShadersCached,
  livingLightVisualThemePack,
  prewarmLivingLightShaders,
} from './packs/living-light/living-light-pack';
export {
  areLiquidMercuryShadersCached,
  liquidMercuryVisualThemePack,
  prewarmLiquidMercuryShaders,
} from './packs/liquid-mercury/liquid-mercury-pack';
export {
  areKineticStardustShadersCached,
  kineticStardustVisualThemePack,
  prewarmKineticStardustShaders,
} from './packs/kinetic-stardust/kinetic-stardust-pack';
export {
  areSolarAmberShadersCached,
  prewarmSolarAmberShaders,
  solarAmberVisualThemePack,
} from './packs/solar-amber/solar-amber-pack';
export {
  areVisualThemeShadersCached,
  getCompiledShader,
  prewarmVisualThemeShaders,
} from './engine/shader-cache';
export { useShaderClock } from './engine/use-shader-clock';
export {
  MaterialGallery,
  type MaterialGalleryOption,
  type MaterialGalleryProps,
} from './material-gallery';
export {
  type ShaderRenderSize,
  type ShaderResolutionScale,
  type ShaderSurfaceLayout,
  useShaderSurfaceSize,
  VisualShaderSurface,
  type VisualShaderUniformRecord,
} from './engine/visual-shader-surface';
