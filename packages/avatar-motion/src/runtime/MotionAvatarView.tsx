import { Canvas, Group, Image as SkiaImage, Skia, type SkImage } from '@shopify/react-native-skia';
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
import {
  acquireAvatarAtlasImage,
  extractAvatarAssets,
  type ExtractedAvatarAssets,
} from './atlasCache';
import {
  AVATAR_TAP_DURATION_SEC,
  CELL_ROLE_INDEX,
  computeAvatarMotionFrame,
  encodeAvatarState,
  encodeMotionPresetEnergy,
} from './motionMath';

export type MotionAvatarViewProps = {
  /** Local `.cavatar` file URI. */
  uri: string;
  /** Optional static fallback poster URI shown immediately while atlas loads or when static. */
  posterUri?: string | null;
  state?: AvatarMotionState;
  size?: number;
  /** When false (e.g. list rows or Reduce Motion), renders static poster with zero frame loop. */
  animated?: boolean;
  /** Override stored motion energy preset (used by Studio playground preview). */
  motionPresetOverride?: AvatarMotionPreset;
  /** Increment to trigger a tactile squash-and-stretch jump reaction on the UI thread. */
  reactionTrigger?: number;
  /** Invoked once manifest loads so host containers (like AvatarMirror) can adapt frame style. */
  onManifestLoaded?: (manifest: AvatarMotionManifest) => void;
  testID?: string;
};

type LoadedRuntimeAsset = {
  extracted: ExtractedAvatarAssets;
  atlasImage: SkImage;
};

function resolveCellGridMap(
  manifest: AvatarMotionManifest,
): readonly [number, number, number, number] {
  // Maps canonical role index (0..3) -> tile index (0..3) inside the 2x2 atlas.
  const map: [number, number, number, number] = [0, 0, 0, 0];
  if (manifest.kind === 'single') {
    return map;
  }
  const cellW = Math.max(1, manifest.atlasSize.width / 2);
  const cellH = Math.max(1, manifest.atlasSize.height / 2);
  for (const frame of manifest.frames) {
    const col = Math.round(frame.src.x / cellW);
    const row = Math.round(frame.src.y / cellH);
    const tileIndex = Math.max(0, Math.min(3, row * 2 + col));
    const roleIdx = CELL_ROLE_INDEX[frame.role];
    map[roleIdx] = tileIndex;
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
  motionPresetOverride,
  reactionTrigger = 0,
  onManifestLoaded,
  testID,
}: MotionAvatarViewProps) {
  const [loaded, setLoaded] = useState<LoadedRuntimeAsset | null>(null);
  const [fallbackPosterUri, setFallbackPosterUri] = useState<string | null>(posterUri ?? null);
  const [extractedFrameStyle, setExtractedFrameStyle] = useState<AvatarFrameStyle>('bare');
  const onManifestLoadedRef = useRef(onManifestLoaded);
  useEffect(() => {
    onManifestLoadedRef.current = onManifestLoaded;
  }, [onManifestLoaded]);

  useEffect(() => {
    let active = true;
    let releaseAtlas: (() => void) | undefined;

    (async () => {
      try {
        const extracted = await extractAvatarAssets(uri);
        if (!active) return;
        setFallbackPosterUri(extracted.posterUri);
        setExtractedFrameStyle(extracted.manifest.frameStyle);
        onManifestLoadedRef.current?.(extracted.manifest);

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
        if (active) {
          setLoaded(null);
        }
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
  }, [state, stateAgeSV, stateCodeSV]);

  useEffect(() => {
    energySV.set(encodeMotionPresetEnergy(effectivePreset));
  }, [effectivePreset, energySV]);

  useEffect(() => {
    sizeSV.set(size);
  }, [size, sizeSV]);

  useEffect(() => {
    isStateSheetSV.set(isStateSheet);
  }, [isStateSheet, isStateSheetSV]);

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

  const tile0 = roleTileMap[0];
  const tile1 = roleTileMap[1];
  const tile2 = roleTileMap[2];
  const tile3 = roleTileMap[3];

  const atlasOffsetX = useDerivedValue(() => {
    if (!isStateSheetSV.get()) return 0;
    const role = activeRoleIndexSV.get();
    const tile = role === 1 ? tile1 : role === 2 ? tile2 : role === 3 ? tile3 : tile0;
    return -(tile % 2) * size;
  });

  const atlasOffsetY = useDerivedValue(() => {
    if (!isStateSheetSV.get()) return 0;
    const role = activeRoleIndexSV.get();
    const tile = role === 1 ? tile1 : role === 2 ? tile2 : role === 3 ? tile3 : tile0;
    return -Math.floor(tile / 2) * size;
  });

  const clipRect = useMemo(() => Skia.XYWHRect(0, 0, size, size), [size]);
  const clipCircle = useMemo(() => Skia.RRectXY(clipRect, size / 2, size / 2), [clipRect, size]);
  const effectiveFrameStyle = manifest?.frameStyle ?? extractedFrameStyle;
  const isCircle = effectiveFrameStyle === 'circle';
  const atlasRenderW = isStateSheet ? size * 2 : size;
  const atlasRenderH = isStateSheet ? size * 2 : size;
  const effectivePoster = fallbackPosterUri ?? posterUri ?? null;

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
            height={atlasRenderH}
            image={loaded.atlasImage}
            width={atlasRenderW}
            x={atlasOffsetX}
            y={atlasOffsetY}
          />
        </Group>
      </Canvas>
    </Animated.View>
  );
});

export type MotionAvatarFrameStyle = AvatarFrameStyle;
