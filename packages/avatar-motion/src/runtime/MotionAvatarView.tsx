import {
  Canvas,
  Circle,
  Group,
  Image as SkiaImage,
  Skia,
  type SkImage,
} from '@shopify/react-native-skia';
import { Image as ExpoImage } from 'expo-image';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
} from 'react-native-reanimated';

import type {
  AvatarFrameStyle,
  AvatarMotionManifest,
  AvatarMotionPreset,
  AvatarMotionState,
} from '../schema';
import { acquireAvatarAtlasImage } from './atlasCache';
import {
  AVATAR_TAP_DURATION_SEC,
  CELL_ROLE_INDEX,
  computeAvatarMotionFrame,
  encodeAvatarState,
  encodeMotionPresetEnergy,
  STATE_CODE,
} from './motionMath';
import { extractAvatarAssets, type ExtractedAvatarAssets } from './posterCache';

export type MotionAvatarViewProps = {
  /** Local `.cavatar` file URI. */
  uri: string;
  /** Optional static fallback poster URI shown immediately while atlas loads or when static. */
  posterUri?: string | null;
  state?: AvatarMotionState;
  size?: number;
  /** When false (e.g. list rows or Reduce Motion), renders static poster with zero frame loop. */
  animated?: boolean;
  /** Increment to trigger a tactile squash-and-stretch jump reaction on the UI thread. */
  reactionTrigger?: number;
  /** Optional preview override for motion intensity without repacking the archive. */
  motionPresetOverride?: AvatarMotionPreset;
  /** Optional preview override for frame style (ignored when the archive lacks transparency). */
  frameStyleOverride?: AvatarFrameStyle;
  testID?: string;
};

type LoadedRuntimeAsset = {
  extracted: ExtractedAvatarAssets;
  atlasImage: SkImage;
};

function resolveCellGridMap(
  manifest: AvatarMotionManifest,
): readonly [number, number, number, number] {
  const map: [number, number, number, number] = [0, 0, 0, 0];
  if (manifest.kind === 'single') return map;
  const cellW = Math.max(1, manifest.atlasSize.width / 2);
  const cellH = Math.max(1, manifest.atlasSize.height / 2);
  for (const frame of manifest.frames) {
    const col = Math.round(frame.src.x / cellW);
    const row = Math.round(frame.src.y / cellH);
    map[CELL_ROLE_INDEX[frame.role]] = Math.max(0, Math.min(3, row * 2 + col));
  }
  return map;
}

/**
 * Mobile-specialized Skia + Reanimated 4 motion avatar renderer.
 * Runs all breathing, expression cell switching, and tap physics strictly on the
 * UI thread with zero JS-thread `setState` ticks and bounded `SkImage` LRU caching.
 */
export const MotionAvatarView = memo(function MotionAvatarView({
  uri,
  posterUri,
  state = 'idle',
  size = 64,
  animated = true,
  reactionTrigger = 0,
  motionPresetOverride,
  frameStyleOverride,
  testID,
}: MotionAvatarViewProps) {
  const [loaded, setLoaded] = useState<LoadedRuntimeAsset | null>(null);
  const [fallbackPosterUri, setFallbackPosterUri] = useState<string | null>(posterUri ?? null);
  const [extractedFrameStyle, setExtractedFrameStyle] = useState<AvatarFrameStyle>('bare');
  const [extractedHasTransparency, setExtractedHasTransparency] = useState<boolean | undefined>(
    undefined,
  );

  useEffect(() => {
    let active = true;
    let releaseAtlas: (() => void) | undefined;

    (async () => {
      try {
        const extracted = await extractAvatarAssets(uri);
        if (!active) return;
        setFallbackPosterUri(extracted.posterUri);
        setExtractedFrameStyle(extracted.manifest.frameStyle);
        setExtractedHasTransparency(extracted.manifest.hasTransparency);

        if (!animated) {
          setLoaded(null);
          return;
        }

        const acquired = await acquireAvatarAtlasImage(extracted.atlasUri);
        if (!active) {
          acquired.release();
          return;
        }
        releaseAtlas = acquired.release;
        setLoaded({ extracted, atlasImage: acquired.image });
      } catch {
        if (active) setLoaded(null);
      }
    })();

    return () => {
      active = false;
      releaseAtlas?.();
    };
  }, [animated, uri]);

  const manifest = loaded?.extracted.manifest;
  const effectivePreset: AvatarMotionPreset =
    motionPresetOverride ?? manifest?.motionPreset ?? 'lively';
  const isStateSheet = manifest?.kind === 'state-sheet';
  const hasTransparency = manifest?.hasTransparency ?? extractedHasTransparency;
  const roleTileMap = useMemo(
    () => (manifest ? resolveCellGridMap(manifest) : ([0, 0, 0, 0] as const)),
    [manifest],
  );

  // UI-thread shared animation state (zero React state commits while animating).
  const stateCodeSV = useSharedValue(encodeAvatarState(state));
  const energySV = useSharedValue(encodeMotionPresetEnergy(effectivePreset));
  const sizeSV = useSharedValue(size);
  const isStateSheetSV = useSharedValue(isStateSheet);
  const elapsedSV = useSharedValue(0);
  const stateAgeSV = useSharedValue(0);
  const tapElapsedSV = useSharedValue(AVATAR_TAP_DURATION_SEC + 1);
  const activeRoleIndexSV = useSharedValue<number>(CELL_ROLE_INDEX.idle);
  const txSV = useSharedValue(0);
  const tySV = useSharedValue(0);
  const rotateSV = useSharedValue(0);
  const scaleXSV = useSharedValue(1);
  const scaleYSV = useSharedValue(1);

  const prevReactionRef = useRef(reactionTrigger);

  useEffect(() => {
    const nextCode = encodeAvatarState(state);
    if (stateCodeSV.get() !== nextCode) {
      stateCodeSV.set(nextCode);
      stateAgeSV.set(0);
    }
    energySV.set(encodeMotionPresetEnergy(effectivePreset));
    sizeSV.set(size);
    isStateSheetSV.set(isStateSheet);
  }, [
    effectivePreset,
    energySV,
    isStateSheet,
    isStateSheetSV,
    size,
    sizeSV,
    state,
    stateAgeSV,
    stateCodeSV,
  ]);

  useEffect(() => {
    if (reactionTrigger !== prevReactionRef.current) {
      prevReactionRef.current = reactionTrigger;
      tapElapsedSV.set(0);
    }
  }, [reactionTrigger, tapElapsedSV]);

  const shouldRunLoop = animated && loaded !== null;

  const frameCallback = useFrameCallback((info) => {
    'worklet';
    const dt = Math.min(0.05, Math.max(0, (info.timeSincePreviousFrame ?? 16.67) / 1000));
    const nextElapsed = elapsedSV.get() + dt;
    const nextStateAge = stateAgeSV.get() + dt;
    const prevTap = tapElapsedSV.get();
    const nextTap = prevTap < AVATAR_TAP_DURATION_SEC ? prevTap + dt : prevTap;

    elapsedSV.set(nextElapsed);
    stateAgeSV.set(nextStateAge);
    tapElapsedSV.set(nextTap);

    const next = computeAvatarMotionFrame({
      stateCode: stateCodeSV.get(),
      energy: energySV.get(),
      elapsedSec: nextElapsed,
      stateAgeSec: nextStateAge,
      tapElapsedSec: nextTap,
      size: sizeSV.get(),
      isStateSheet: isStateSheetSV.get(),
    });

    txSV.set(next.translateX);
    tySV.set(next.translateY);
    rotateSV.set(next.rotateDeg);
    scaleXSV.set(next.scaleX);
    scaleYSV.set(next.scaleY);
    activeRoleIndexSV.set(next.cellRoleIndex);
  }, false);

  useEffect(() => {
    frameCallback.setActive(shouldRunLoop);
    if (!shouldRunLoop) {
      txSV.set(0);
      tySV.set(0);
      rotateSV.set(0);
      scaleXSV.set(1);
      scaleYSV.set(1);
      activeRoleIndexSV.set(CELL_ROLE_INDEX.idle);
    }
    return () => {
      frameCallback.setActive(false);
    };
  }, [activeRoleIndexSV, frameCallback, rotateSV, scaleXSV, scaleYSV, shouldRunLoop, txSV, tySV]);

  const containerAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: txSV.get() },
      { translateY: tySV.get() },
      { rotate: `${rotateSV.get()}deg` },
      { scaleX: scaleXSV.get() },
      { scaleY: scaleYSV.get() },
    ],
  }));

  const [tile0, tile1, tile2, tile3] = roleTileMap;
  const activeTile = useDerivedValue(() => {
    if (!isStateSheetSV.get()) return 0;
    const role = activeRoleIndexSV.get();
    return role === 1 ? tile1 : role === 2 ? tile2 : role === 3 ? tile3 : tile0;
  });
  const atlasOffsetX = useDerivedValue(() => -(activeTile.get() % 2) * sizeSV.get());
  const atlasOffsetY = useDerivedValue(() => -Math.floor(activeTile.get() / 2) * sizeSV.get());

  const clipRect = useMemo(() => Skia.XYWHRect(0, 0, size, size), [size]);
  const clipCircle = useMemo(() => Skia.RRectXY(clipRect, size / 2, size / 2), [clipRect, size]);
  const resolvedFrameStyle: AvatarFrameStyle =
    hasTransparency === false
      ? 'circle'
      : (frameStyleOverride ?? manifest?.frameStyle ?? extractedFrameStyle);
  const isCircle = resolvedFrameStyle === 'circle';
  const atlasRenderSize = isStateSheet ? size * 2 : size;
  const effectivePoster = fallbackPosterUri ?? posterUri ?? null;

  // Lightweight UI-thread state accent dots so L1 single avatars communicate live states clearly.
  const dotR0 = Math.max(1.5, size * 0.036);
  const dotR1 = Math.max(2, size * 0.048);
  const dotR2 = Math.max(2.6, size * 0.06);

  const thinkOpacity0 = useDerivedValue(() =>
    stateCodeSV.get() === STATE_CODE.thinking
      ? 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(elapsedSV.get() * 4.5))
      : 0,
  );
  const thinkOpacity1 = useDerivedValue(() =>
    stateCodeSV.get() === STATE_CODE.thinking
      ? 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(elapsedSV.get() * 4.5 - 0.9))
      : 0,
  );
  const thinkOpacity2 = useDerivedValue(() =>
    stateCodeSV.get() === STATE_CODE.thinking
      ? 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(elapsedSV.get() * 4.5 - 1.8))
      : 0,
  );

  const successProgress = useDerivedValue(() => {
    if (stateCodeSV.get() !== STATE_CODE.success) return -1;
    const age = stateAgeSV.get();
    return age < 0.72 ? age / 0.72 : -1;
  });
  const successOpacity = useDerivedValue(() => {
    const p = successProgress.get();
    return p < 0 ? 0 : Math.sin(p * Math.PI);
  });
  const successCx0 = useDerivedValue(
    () => sizeSV.get() * (0.72 + Math.max(0, successProgress.get()) * 0.14),
  );
  const successCy0 = useDerivedValue(
    () => sizeSV.get() * (0.28 - Math.max(0, successProgress.get()) * 0.16),
  );
  const successCx1 = useDerivedValue(
    () => sizeSV.get() * (0.28 - Math.max(0, successProgress.get()) * 0.14),
  );
  const successCy1 = useDerivedValue(
    () => sizeSV.get() * (0.26 - Math.max(0, successProgress.get()) * 0.14),
  );
  const successCx2 = useDerivedValue(
    () => sizeSV.get() * (0.5 + Math.max(0, successProgress.get()) * 0.04),
  );
  const successCy2 = useDerivedValue(
    () => sizeSV.get() * (0.18 - Math.max(0, successProgress.get()) * 0.12),
  );

  const sleepOpacity0 = useDerivedValue(() => {
    if (stateCodeSV.get() !== STATE_CODE.sleeping) return 0;
    const phase = (elapsedSV.get() * 0.45) % 1;
    return Math.sin(phase * Math.PI) * 0.7;
  });
  const sleepCy0 = useDerivedValue(() => {
    const phase = (elapsedSV.get() * 0.45) % 1;
    return sizeSV.get() * (0.28 - phase * 0.18);
  });
  const sleepOpacity1 = useDerivedValue(() => {
    if (stateCodeSV.get() !== STATE_CODE.sleeping) return 0;
    const phase = (elapsedSV.get() * 0.45 + 0.5) % 1;
    return Math.sin(phase * Math.PI) * 0.55;
  });
  const sleepCy1 = useDerivedValue(() => {
    const phase = (elapsedSV.get() * 0.45 + 0.5) % 1;
    return sizeSV.get() * (0.28 - phase * 0.18);
  });

  if (!shouldRunLoop || !loaded) {
    return (
      <View
        accessible={false}
        style={[
          { height: size, width: size },
          isCircle ? { borderRadius: size / 2, overflow: 'hidden' } : null,
        ]}
        testID={testID}
      >
        {effectivePoster ? (
          <ExpoImage
            accessibilityIgnoresInvertColors
            cachePolicy="memory-disk"
            contentFit="contain"
            source={{ uri: effectivePoster }}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
      </View>
    );
  }

  return (
    <Animated.View
      accessible={false}
      style={[{ height: size, width: size }, containerAnimatedStyle]}
      testID={testID}
    >
      <Canvas style={{ height: size, width: size }}>
        <Group clip={isCircle ? clipCircle : clipRect}>
          <SkiaImage
            fit="fill"
            height={atlasRenderSize}
            image={loaded.atlasImage}
            width={atlasRenderSize}
            x={atlasOffsetX}
            y={atlasOffsetY}
          />
        </Group>
        <Circle
          color="#6366F1"
          cx={size * 0.72}
          cy={size * 0.24}
          opacity={thinkOpacity0}
          r={dotR0}
        />
        <Circle
          color="#6366F1"
          cx={size * 0.8}
          cy={size * 0.16}
          opacity={thinkOpacity1}
          r={dotR1}
        />
        <Circle color="#6366F1" cx={size * 0.9} cy={size * 0.1} opacity={thinkOpacity2} r={dotR2} />
        <Circle
          color="#F59E0B"
          cx={successCx0}
          cy={successCy0}
          opacity={successOpacity}
          r={dotR1}
        />
        <Circle
          color="#F59E0B"
          cx={successCx1}
          cy={successCy1}
          opacity={successOpacity}
          r={dotR0}
        />
        <Circle
          color="#FBBF24"
          cx={successCx2}
          cy={successCy2}
          opacity={successOpacity}
          r={dotR0}
        />
        <Circle color="#94A3B8" cx={size * 0.76} cy={sleepCy0} opacity={sleepOpacity0} r={dotR0} />
        <Circle color="#94A3B8" cx={size * 0.86} cy={sleepCy1} opacity={sleepOpacity1} r={dotR1} />
      </Canvas>
    </Animated.View>
  );
});
