import { requireNativeView, requireOptionalNativeModule } from 'expo';
import { createElement, type ComponentType, type PropsWithChildren } from 'react';
import {
  Platform,
  processColor,
  type ColorValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

export const ACTIVE_LIQUID_BACKDROP_ID = '__active__';

export type LiquidScrollEdge = 'top' | 'bottom';
export type LiquidScrollEdgeStyle = 'soft' | 'hard' | 'automatic' | 'none';
export type LiquidGlassMaterialVariant = 'frosted' | 'clear' | 'tinted';

export type LiquidMaterialCapabilities = {
  /** True on iOS 26+ when UIKit `UIScrollEdgeEffect` and `UIScrollEdgeElementContainerInteraction` are available. */
  readonly supportsNativeScrollEdgeEffects: boolean;
  /** True on Android API 31+ when GPU `RenderNode` + `RenderEffect` backdrop sampling is available. */
  readonly supportsAndroidGpuMaterial: boolean;
  /** True on Android API 33+ when AGSL `RuntimeShader` optical effects are available. */
  readonly supportsAndroidAgsl: boolean;
};

type NativeLiquidMaterialModule = {
  supportsNativeScrollEdgeEffects?: boolean;
  supportsAndroidGpuMaterial?: boolean;
  supportsAndroidAgsl?: boolean;
  requestBackdropRescan?: (backdropId: string) => void;
};

export type LiquidBackdropHostViewProps = PropsWithChildren<{
  /** Stable identifier linking this host with sibling edge-blur and glass-surface overlays. */
  backdropId: string;
  /**
   * iOS only: binds the host's primary vertical `UIScrollView` to the hosting `UIViewController`
   * top edge (`setContentScrollView(_:for:.top)` + `UIScrollEdgeEffect`), enabling native
   * `UINavigationBar` variable blur on iOS 26+.
   */
  navigationBarTopEdge?: LiquidScrollEdgeStyle;
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}>;

export type LiquidScrollEdgeEffectViewProps = PropsWithChildren<{
  /** Links this floating controls container to a sibling `LiquidBackdropHostView`. */
  backdropId?: string;
  edge?: LiquidScrollEdge;
  effectStyle?: LiquidScrollEdgeStyle;
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}>;

export type LiquidEdgeBlurViewProps = {
  /** Links this edge blur overlay to a sibling Android `LiquidBackdropHostView`. */
  backdropId?: string;
  edge?: LiquidScrollEdge;
  /** Maximum Gaussian blur radius in dp at the anchored edge. Defaults to `24`. */
  blurRadius?: number;
  /** Fraction of height held at peak blur before smoothstep fading to clear. Defaults to `0.48`. */
  solidFraction?: number;
  /** Semantic surface tint color resolved from Uniwind tokens. */
  tintColor?: ColorValue;
  /** Translucent edge tint blend weight in `[0, 0.95]`. Defaults to `0.32`. */
  tintOpacity?: number;
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export type LiquidGlassSurfaceViewProps = PropsWithChildren<{
  /** Links this floating glass surface to a sibling Android `LiquidBackdropHostView`. */
  backdropId?: string;
  /** Corner radius in dp (clamped to half the smaller view dimension for pills/circles). */
  cornerRadius?: number;
  /** Backdrop blur radius in dp. Defaults to `14`. */
  blurRadius?: number;
  /** Edge lens refraction intensity in `[0, 1]`. Defaults to `0.35`. */
  refractionStrength?: number;
  /** Subtle semantic surface tint color resolved from Uniwind tokens. */
  tintColor?: ColorValue;
  /** Tint blend weight in `[0, 0.9]`. Defaults to `0.24`. */
  tintOpacity?: number;
  /** Subtle neutral specular rim color resolved from Uniwind tokens. */
  specularColor?: ColorValue;
  /** Specular rim highlight strength in `[0, 1]`. Defaults to `0.36`. */
  specularOpacity?: number;
  isDark?: boolean;
  materialVariant?: LiquidGlassMaterialVariant;
  interactive?: boolean;
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}>;

type NativeLiquidEdgeBlurViewProps = Omit<LiquidEdgeBlurViewProps, 'tintColor'> & {
  tintColor?: number;
};

type NativeLiquidGlassSurfaceViewProps = Omit<
  LiquidGlassSurfaceViewProps,
  'tintColor' | 'specularColor'
> & {
  tintColor?: number;
  specularColor?: number;
};

const nativeModule: NativeLiquidMaterialModule | null = (() => {
  try {
    return requireOptionalNativeModule<NativeLiquidMaterialModule>('LiquidMaterial');
  } catch {
    return null;
  }
})();

export const liquidMaterialCapabilities: LiquidMaterialCapabilities = Object.freeze({
  supportsNativeScrollEdgeEffects: Boolean(
    Platform.OS === 'ios' && nativeModule?.supportsNativeScrollEdgeEffects,
  ),
  supportsAndroidGpuMaterial: Boolean(
    Platform.OS === 'android' && nativeModule?.supportsAndroidGpuMaterial,
  ),
  supportsAndroidAgsl: Boolean(Platform.OS === 'android' && nativeModule?.supportsAndroidAgsl),
});

function resolveOptionalNativeView<TProps extends object>(
  viewName: string,
  platform?: 'ios' | 'android',
): ComponentType<TProps> | null {
  if (!nativeModule) return null;
  if (platform && Platform.OS !== platform) return null;
  try {
    return requireNativeView<TProps>('LiquidMaterial', viewName);
  } catch {
    return null;
  }
}

function toAndroidColorInt(color?: ColorValue): number | undefined {
  if (color === undefined) return undefined;
  const processed = processColor(color);
  return typeof processed === 'number' ? processed : undefined;
}

export const LiquidBackdropHostView: ComponentType<LiquidBackdropHostViewProps> | null =
  resolveOptionalNativeView<LiquidBackdropHostViewProps>('LiquidBackdropHostView');

export const LiquidScrollEdgeEffectView: ComponentType<LiquidScrollEdgeEffectViewProps> | null =
  resolveOptionalNativeView<LiquidScrollEdgeEffectViewProps>('LiquidScrollEdgeEffectView', 'ios');

const RawLiquidEdgeBlurView = resolveOptionalNativeView<NativeLiquidEdgeBlurViewProps>(
  'LiquidEdgeBlurView',
  'android',
);

export const LiquidEdgeBlurView: ComponentType<LiquidEdgeBlurViewProps> | null = (() => {
  if (!RawLiquidEdgeBlurView) return null;
  const NativeView = RawLiquidEdgeBlurView;
  return ({ tintColor, ...props }: LiquidEdgeBlurViewProps) =>
    createElement(NativeView, {
      ...props,
      tintColor: toAndroidColorInt(tintColor),
    });
})();

const RawLiquidGlassSurfaceView = resolveOptionalNativeView<NativeLiquidGlassSurfaceViewProps>(
  'LiquidGlassSurfaceView',
  'android',
);

export const LiquidGlassSurfaceView: ComponentType<LiquidGlassSurfaceViewProps> | null = (() => {
  if (!RawLiquidGlassSurfaceView) return null;
  const NativeView = RawLiquidGlassSurfaceView;
  return ({ children, specularColor, tintColor, ...props }: LiquidGlassSurfaceViewProps) =>
    createElement(
      NativeView,
      {
        ...props,
        tintColor: toAndroidColorInt(tintColor),
        specularColor: toAndroidColorInt(specularColor),
      },
      children,
    );
})();

/**
 * Triggers a re-scan of the iOS `LiquidBackdropHostView` subtree when a deeply nested scroll view
 * mounts after the host (for example, switching from an empty chat state to a conversation).
 */
export function requestLiquidBackdropRescan(backdropId: string): void {
  if (Platform.OS !== 'ios' || !backdropId) return;
  try {
    nativeModule?.requestBackdropRescan?.(backdropId);
  } catch {
    // Tolerant no-op when running on an older native client.
  }
}
