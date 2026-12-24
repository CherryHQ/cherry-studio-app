import {
  advanceCherryIpRig,
  CHERRY_IP_COLORS,
  CHERRY_IP_SHAPES,
  CHERRY_IP_STAR_PATH,
  CHERRY_IP_VIEWBOX,
  CHERRY_IP_X_EYE_LEFT_PATH,
  CHERRY_IP_X_EYE_RIGHT_PATH,
  type CherryIpColorId,
  type CherryIpFrame,
  type CherryIpOutfitId,
  type CherryIpRig,
  type CherryIpState,
  type CherryIpTransform,
  clearCherryIpRigGaze,
  computeCherryIpFrame,
  createCherryIpRig,
  DEFAULT_CHERRY_IP_COLOR,
  type ExtraElementSpec,
  isCherryIpRigSettled,
  resolveCherryIpPalette,
  setCherryIpRigGaze,
  setCherryIpRigOutfit,
  setCherryIpRigState,
} from '@cherrystudio/cherry-avatar';
import { memo, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Ellipse, G, Line, Path, Rect } from 'react-native-svg';
import { useUniwind } from 'uniwind';

import { useAmbientMotion } from '../../../motion-preferences';
import { duration, easing } from '../../../motion/tokens';

const FRAME_INTERVAL_MS = 33;
const REACTION_GAZE_HOLD_MS = 1100;
const MAX_STATIC_FRAME_CACHE_ENTRIES = 256;

type CachedStaticCherryIpFrame = {
  frame: CherryIpFrame;
  palette: ReturnType<typeof resolveCherryIpPalette>;
};

const staticFrameCache = new Map<string, CachedStaticCherryIpFrame>();

function getStaticCherryIpEntry(
  outfit: CherryIpOutfitId,
  color: CherryIpColorId,
  state: CherryIpState,
  size: number,
  isDark: boolean,
): CachedStaticCherryIpFrame {
  const key = `${outfit}:${color}:${state}:${size}:${isDark ? 1 : 0}`;
  const cached = staticFrameCache.get(key);
  if (cached) return cached;

  const palette = resolveCherryIpPalette(color, isDark);
  const staticRig = createCherryIpRig({
    outfit,
    state,
    numericSize: size,
    trackMouse: false,
    animated: false,
  });
  const entry: CachedStaticCherryIpFrame = {
    frame: computeCherryIpFrame(staticRig, palette, true),
    palette,
  };
  if (staticFrameCache.size >= MAX_STATIC_FRAME_CACHE_ENTRIES) {
    const oldestKey = staticFrameCache.keys().next().value;
    if (oldestKey !== undefined) staticFrameCache.delete(oldestKey);
  }
  staticFrameCache.set(key, entry);
  return entry;
}

export interface CherryIpAvatarProps {
  outfit: CherryIpOutfitId;
  color?: CherryIpColorId;
  state?: CherryIpState;
  size?: number;
  animated?: boolean;
  /** Increment to trigger a brief playful gaze nudge when animated. */
  reactionTrigger?: number;
  testID?: string;
}

function hasSvgTransform(t: CherryIpTransform | undefined): boolean {
  if (!t) return false;
  return (
    (t.rotate ?? 0) !== 0 ||
    (t.sx ?? 1) !== 1 ||
    (t.sy ?? 1) !== 1 ||
    (t.tx ?? 0) !== 0 ||
    (t.ty ?? 0) !== 0
  );
}

function toSvgTransformProps(t: CherryIpTransform | undefined) {
  return {
    originX: t?.pivotX ?? 0,
    originY: t?.pivotY ?? 0,
    rotation: t?.rotate ?? 0,
    scaleX: t?.sx ?? 1,
    scaleY: t?.sy ?? 1,
    translateX: t?.tx ?? 0,
    translateY: t?.ty ?? 0,
  };
}

function renderExtraElement(spec: ExtraElementSpec, slot: number): ReactNode {
  const { style } = spec;
  let shape: ReactNode;

  switch (spec.tag) {
    case 'path':
      shape = (
        <Path
          d={spec.d}
          fill={style.fill ?? 'none'}
          opacity={style.opacity}
          stroke={style.stroke}
          strokeLinecap={style.strokeLinecap}
          strokeWidth={style.strokeWidth}
        />
      );
      break;
    case 'rect':
      shape = (
        <Rect
          fill={style.fill ?? 'none'}
          height={spec.height}
          opacity={style.opacity}
          rx={spec.rx}
          stroke={style.stroke}
          strokeLinecap={style.strokeLinecap}
          strokeWidth={style.strokeWidth}
          width={spec.width}
          x={spec.x}
          y={spec.y}
        />
      );
      break;
    case 'line':
      shape = (
        <Line
          opacity={style.opacity}
          stroke={style.stroke}
          strokeLinecap={style.strokeLinecap}
          strokeWidth={style.strokeWidth}
          x1={spec.x1}
          x2={spec.x2}
          y1={spec.y1}
          y2={spec.y2}
        />
      );
      break;
    case 'circle':
      shape = (
        <Circle
          cx={spec.cx}
          cy={spec.cy}
          fill={style.fill ?? 'none'}
          opacity={style.opacity}
          r={spec.r}
          stroke={style.stroke}
          strokeLinecap={style.strokeLinecap}
          strokeWidth={style.strokeWidth}
        />
      );
      break;
  }

  if (!hasSvgTransform(spec.transform)) {
    return <G key={slot}>{shape}</G>;
  }

  return (
    <G key={slot} {...toSvgTransformProps(spec.transform)}>
      {shape}
    </G>
  );
}

function CherryIpSvg({
  frame,
  palette,
  size,
  testID,
}: {
  frame: CherryIpFrame;
  palette: ReturnType<typeof resolveCherryIpPalette>;
  size: number;
  testID?: string;
}) {
  const [dotA, dotB] = frame.accents.dots;
  const [starA, starB] = frame.accents.stars;
  const [lineA, lineB] = frame.accents.lines;
  const spiritBody = (
    <>
      {frame.extra?.map(renderExtraElement)}
      <Path d={frame.bodyPath} fill={palette.body} />
      {frame.blushOpacity > 0 ? (
        <>
          <Ellipse
            cx={frame.blushL.cx}
            cy={frame.blushL.cy}
            fill={palette.blush}
            opacity={frame.blushOpacity}
            rx={8.5}
            ry={4.8}
          />
          <Ellipse
            cx={frame.blushR.cx}
            cy={frame.blushR.cy}
            fill={palette.blush}
            opacity={frame.blushOpacity}
            rx={8.5}
            ry={4.8}
          />
        </>
      ) : null}
      {frame.eyeOpacity > 0 ? (
        <>
          <Path d={frame.eyeLPath} fill={palette.eye} opacity={frame.eyeOpacity} />
          <Path d={frame.eyeRPath} fill={palette.eye} opacity={frame.eyeOpacity} />
        </>
      ) : null}
      {frame.xEyesOpacity > 0 ? (
        <G opacity={frame.xEyesOpacity} {...toSvgTransformProps(frame.xEyesTransform)}>
          <Path
            d={CHERRY_IP_X_EYE_LEFT_PATH}
            fill="none"
            stroke={palette.eye}
            strokeLinecap="round"
            strokeWidth={6}
          />
          <Path
            d={CHERRY_IP_X_EYE_RIGHT_PATH}
            fill="none"
            stroke={palette.eye}
            strokeLinecap="round"
            strokeWidth={6}
          />
        </G>
      ) : null}
    </>
  );

  return (
    <View accessible={false} style={{ height: size, width: size }} testID={testID}>
      <Svg height={size} viewBox={CHERRY_IP_VIEWBOX} width={size}>
        {hasSvgTransform(frame.spiritTransform) ? (
          <G {...toSvgTransformProps(frame.spiritTransform)}>{spiritBody}</G>
        ) : (
          spiritBody
        )}

        {frame.accents.visible ? (
          <G>
            {dotA.opacity > 0 ? (
              <G key="dot-a" {...toSvgTransformProps(dotA.transform)}>
                <Circle cx={0} cy={0} fill={palette.prop} opacity={dotA.opacity} r={3.6} />
              </G>
            ) : null}
            {dotB.opacity > 0 ? (
              <G key="dot-b" {...toSvgTransformProps(dotB.transform)}>
                <Circle cx={0} cy={0} fill={palette.prop} opacity={dotB.opacity} r={5.3} />
              </G>
            ) : null}
            {starA.opacity > 0 ? (
              <G key="star-a" {...toSvgTransformProps(starA.transform)}>
                <Path d={CHERRY_IP_STAR_PATH} fill="#FFB62E" opacity={starA.opacity} />
              </G>
            ) : null}
            {starB.opacity > 0 ? (
              <G key="star-b" {...toSvgTransformProps(starB.transform)}>
                <Path d={CHERRY_IP_STAR_PATH} fill="#FFB62E" opacity={starB.opacity} />
              </G>
            ) : null}
            {lineA.opacity > 0 && lineA.d ? (
              <Path
                key="line-a"
                d={lineA.d}
                fill="none"
                opacity={lineA.opacity}
                stroke={palette.prop}
                strokeLinecap="round"
                strokeWidth={4.2}
              />
            ) : null}
            {lineB.opacity > 0 && lineB.d ? (
              <Path
                key="line-b"
                d={lineB.d}
                fill="none"
                opacity={lineB.opacity}
                stroke={palette.prop}
                strokeLinecap="round"
                strokeWidth={4.2}
              />
            ) : null}
          </G>
        ) : null}
      </Svg>
    </View>
  );
}

/** Static list-friendly path with zero motion subscriptions, refs, or timers. */
function StaticCherryIpAvatar({
  safeColor,
  safeOutfit,
  size,
  state,
  testID,
}: {
  safeColor: CherryIpColorId;
  safeOutfit: CherryIpOutfitId;
  size: number;
  state: CherryIpState;
  testID?: string;
}) {
  const { theme } = useUniwind();
  const { frame, palette } = getStaticCherryIpEntry(
    safeOutfit,
    safeColor,
    state,
    size,
    theme === 'dark',
  );
  return <CherryIpSvg frame={frame} palette={palette} size={size} testID={testID} />;
}

function computeInitialAnimatedCherryIpFrame(
  outfit: CherryIpOutfitId,
  state: CherryIpState,
  size: number,
  palette: ReturnType<typeof resolveCherryIpPalette>,
): CherryIpFrame {
  const rig = createCherryIpRig({
    outfit,
    state,
    numericSize: size,
    trackMouse: false,
    animated: true,
    random: () => 0,
  });
  return computeCherryIpFrame(rig, palette, false);
}

function AnimatedCherryIpAvatar({
  reactionTrigger,
  safeColor,
  safeOutfit,
  size,
  state,
  testID,
}: {
  reactionTrigger: number;
  safeColor: CherryIpColorId;
  safeOutfit: CherryIpOutfitId;
  size: number;
  state: CherryIpState;
  testID?: string;
}) {
  const { theme } = useUniwind();
  const isDark = theme === 'dark';
  const effectiveAnimated = useAmbientMotion(true);

  const { frame: staticFrame, palette } = useMemo(
    () => getStaticCherryIpEntry(safeOutfit, safeColor, state, size, isDark),
    [safeOutfit, safeColor, state, size, isDark],
  );

  const [animatedFrame, setAnimatedFrame] = useState<CherryIpFrame>(() =>
    computeInitialAnimatedCherryIpFrame(safeOutfit, state, size, palette),
  );
  const [prevEffectiveAnimated, setPrevEffectiveAnimated] = useState(effectiveAnimated);
  if (effectiveAnimated !== prevEffectiveAnimated) {
    setPrevEffectiveAnimated(effectiveAnimated);
    if (effectiveAnimated) {
      setAnimatedFrame(computeInitialAnimatedCherryIpFrame(safeOutfit, state, size, palette));
    }
  }
  const rigRef = useRef<CherryIpRig | null>(null);
  const paletteRef = useRef(palette);
  const outfitRef = useRef(safeOutfit);
  const stateRef = useRef(state);
  const sizeRef = useRef(size);
  const lastReactionTriggerRef = useRef(reactionTrigger);
  const wakeLoopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    paletteRef.current = palette;
    outfitRef.current = safeOutfit;
    stateRef.current = state;
    sizeRef.current = size;

    if (!effectiveAnimated) return;

    const rig =
      rigRef.current ??
      createCherryIpRig({
        outfit: safeOutfit,
        state,
        numericSize: size,
        trackMouse: false,
        animated: true,
      });
    rigRef.current = rig;
    rig.numericSize = size;
    setCherryIpRigOutfit(rig, safeOutfit);
    setCherryIpRigState(rig, state, true);
    rig.dirty = true;
    wakeLoopRef.current?.();
  }, [effectiveAnimated, safeOutfit, state, palette, size]);

  useEffect(() => {
    if (!effectiveAnimated) {
      lastReactionTriggerRef.current = reactionTrigger;
      if (rigRef.current) {
        clearCherryIpRigGaze(rigRef.current);
        rigRef.current.dirty = true;
      }
      return;
    }
    if (reactionTrigger === lastReactionTriggerRef.current) return;
    lastReactionTriggerRef.current = reactionTrigger;
    if (!rigRef.current) return;

    const rig = rigRef.current;
    const nx = (Math.random() * 2 - 1) * 0.85;
    const ny = Math.random() * 0.9 - 0.5;
    setCherryIpRigGaze(rig, nx, ny);
    rig.dirty = true;
    wakeLoopRef.current?.();

    const timer = setTimeout(() => {
      if (rigRef.current !== rig) return;
      clearCherryIpRigGaze(rig);
      rig.dirty = true;
      wakeLoopRef.current?.();
    }, REACTION_GAZE_HOLD_MS);

    return () => {
      clearTimeout(timer);
      if (rigRef.current === rig) {
        clearCherryIpRigGaze(rig);
        rig.dirty = true;
      }
    };
  }, [effectiveAnimated, reactionTrigger]);

  useEffect(() => {
    if (!effectiveAnimated) {
      wakeLoopRef.current = null;
      return;
    }

    rigRef.current ??= createCherryIpRig({
      outfit: outfitRef.current,
      state: stateRef.current,
      numericSize: sizeRef.current,
      trackMouse: false,
      animated: true,
    });

    let rafId = 0;
    let lastAdvance = Date.now();
    let lastPaint = 0;

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const tick = () => {
      rafId = 0;
      const rig = rigRef.current;
      if (!rig) return;

      const now = Date.now();
      if (!rig.dirty && now - lastPaint < FRAME_INTERVAL_MS) {
        if (!isCherryIpRigSettled(rig)) {
          rafId = requestAnimationFrame(tick);
        }
        return;
      }

      const dt = (now - lastAdvance) / 1000;
      lastAdvance = now;
      lastPaint = now;

      advanceCherryIpRig(rig, dt);
      if (isCherryIpRigSettled(rig)) {
        return;
      }

      rig.dirty = false;
      setAnimatedFrame(computeCherryIpFrame(rig, paletteRef.current, false));

      if (!isCherryIpRigSettled(rig)) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const startLoop = () => {
      const rig = rigRef.current;
      if (rafId || (rig && isCherryIpRigSettled(rig))) return;
      lastAdvance = Date.now();
      rafId = requestAnimationFrame(tick);
    };

    wakeLoopRef.current = startLoop;
    startLoop();

    return () => {
      wakeLoopRef.current = null;
      stopLoop();
    };
  }, [effectiveAnimated]);

  return (
    <CherryIpSvg
      frame={effectiveAnimated ? animatedFrame : staticFrame}
      palette={palette}
      size={size}
      testID={testID}
    />
  );
}

/**
 * Android GPU-only animated wrapper around the static state-specific SVG.
 * On Android, `react-native-svg` rasterizes the entire SVG into a CPU Bitmap on the UI thread
 * and uploads a new Vulkan texture whenever any path/transform prop changes. Driving continuous
 * motion via native GPU `transform` preserves state expressions and tap reactions at 0 SVG
 * re-rasterizations/sec during active turns.
 */
function AndroidAnimatedCherryIpAvatar({
  reactionTrigger,
  safeColor,
  safeOutfit,
  size,
  state,
  testID,
}: {
  reactionTrigger: number;
  safeColor: CherryIpColorId;
  safeOutfit: CherryIpOutfitId;
  size: number;
  state: CherryIpState;
  testID?: string;
}) {
  const { theme } = useUniwind();
  const isDark = theme === 'dark';
  const effectiveAnimated = useAmbientMotion(true);
  const { frame, palette } = useMemo(
    () => getStaticCherryIpEntry(safeOutfit, safeColor, state, size, isDark),
    [safeOutfit, safeColor, state, size, isDark],
  );
  const translateY = useSharedValue(0);
  const reactionY = useSharedValue(0);
  const rotationDeg = useSharedValue(0);
  const scale = useSharedValue(1);
  const lastReactionTriggerRef = useRef(reactionTrigger);

  useEffect(() => {
    cancelAnimation(translateY);
    cancelAnimation(rotationDeg);
    cancelAnimation(scale);

    if (!effectiveAnimated) {
      translateY.set(0);
      rotationDeg.set(0);
      scale.set(1);
      return;
    }

    const ease = easing.inOut;
    if (state === 'thinking' || state === 'searching' || state === 'running') {
      const bob = Math.max(1.5, size * 0.04);
      const tilt = state === 'searching' ? 5 : 3;
      const period = state === 'running' ? 520 : 880;
      translateY.set(
        withRepeat(
          withSequence(
            withTiming(-bob, { duration: period, easing: ease }),
            withTiming(bob * 0.35, { duration: period, easing: ease }),
          ),
          -1,
          true,
          undefined,
          ReduceMotion.Never,
        ),
      );
      rotationDeg.set(
        withRepeat(
          withSequence(
            withTiming(-tilt, { duration: period * 1.15, easing: ease }),
            withTiming(tilt, { duration: period * 1.15, easing: ease }),
          ),
          -1,
          true,
          undefined,
          ReduceMotion.Never,
        ),
      );
      scale.set(
        withRepeat(
          withSequence(
            withTiming(1.03, { duration: period, easing: ease }),
            withTiming(0.985, { duration: period, easing: ease }),
          ),
          -1,
          true,
          undefined,
          ReduceMotion.Never,
        ),
      );
    } else if (state === 'success') {
      const hop = Math.max(2.5, size * 0.07);
      rotationDeg.set(0);
      translateY.set(
        withSequence(
          withTiming(-hop, { duration: duration.selectionExit, easing: easing.settle }),
          withTiming(0, { duration: duration.fast, easing: ease }),
        ),
      );
      scale.set(
        withSequence(
          withTiming(1.06, { duration: duration.selectionExit, easing: easing.settle }),
          withTiming(1, { duration: duration.fast, easing: ease }),
        ),
      );
    } else if (state === 'error') {
      translateY.set(0);
      scale.set(1);
      rotationDeg.set(
        withSequence(
          withTiming(-6, { duration: duration.micro, easing: ease }),
          withTiming(6, { duration: duration.instant, easing: ease }),
          withTiming(-4, { duration: duration.micro, easing: ease }),
          withTiming(0, { duration: duration.micro, easing: ease }),
        ),
      );
    } else {
      translateY.set(0);
      rotationDeg.set(0);
      scale.set(1);
    }

    return () => {
      cancelAnimation(translateY);
      cancelAnimation(rotationDeg);
      cancelAnimation(scale);
    };
  }, [effectiveAnimated, rotationDeg, scale, size, state, translateY]);

  useEffect(() => {
    if (!effectiveAnimated) {
      cancelAnimation(reactionY);
      reactionY.set(0);
    }
  }, [effectiveAnimated, reactionY]);

  useEffect(() => {
    return () => {
      cancelAnimation(reactionY);
      reactionY.set(0);
    };
  }, [reactionY]);

  useEffect(() => {
    if (reactionTrigger === lastReactionTriggerRef.current) return;
    lastReactionTriggerRef.current = reactionTrigger;
    if (!effectiveAnimated) return;
    const hop = Math.max(2, size * 0.055);
    reactionY.set(
      withSequence(
        withTiming(-hop, { duration: duration.instant, easing: easing.settle }),
        withTiming(0, { duration: duration.selectionEnter, easing: easing.inOut }),
      ),
    );
  }, [effectiveAnimated, reactionTrigger, reactionY, size]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: translateY.get() + reactionY.get() },
      { rotate: `${rotationDeg.get()}deg` },
      { scale: scale.get() },
    ],
  }));

  return (
    <Animated.View style={animatedStyle}>
      <CherryIpSvg frame={frame} palette={palette} size={size} testID={testID} />
    </Animated.View>
  );
}

/**
 * React Native SVG renderer for platform-independent Cherry IP avatars.
 * Static by default (`animated = false`) and while `state === 'idle'` (0fps at rest);
 * expressive states pause on backgrounding, respect OS Reduce Motion, and stop once settled.
 */
export const CherryIpAvatar = memo(function CherryIpAvatar({
  outfit,
  color = DEFAULT_CHERRY_IP_COLOR,
  state = 'idle',
  size = 40,
  animated = false,
  reactionTrigger = 0,
  testID,
}: CherryIpAvatarProps) {
  const safeOutfit: CherryIpOutfitId = CHERRY_IP_SHAPES[outfit] ? outfit : 'sprout';
  const safeColor: CherryIpColorId = CHERRY_IP_COLORS[color] ? color : DEFAULT_CHERRY_IP_COLOR;

  if (!animated || state === 'idle') {
    return (
      <StaticCherryIpAvatar
        safeColor={safeColor}
        safeOutfit={safeOutfit}
        size={size}
        state={state}
        testID={testID}
      />
    );
  }

  if (Platform.OS === 'android') {
    return (
      <AndroidAnimatedCherryIpAvatar
        reactionTrigger={reactionTrigger}
        safeColor={safeColor}
        safeOutfit={safeOutfit}
        size={size}
        state={state}
        testID={testID}
      />
    );
  }

  return (
    <AnimatedCherryIpAvatar
      reactionTrigger={reactionTrigger}
      safeColor={safeColor}
      safeOutfit={safeOutfit}
      size={size}
      state={state}
      testID={testID}
    />
  );
});
