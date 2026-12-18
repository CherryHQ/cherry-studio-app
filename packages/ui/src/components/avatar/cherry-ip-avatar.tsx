import { AVATAR_BREATH_PERIOD_SEC } from '@cherrystudio/avatar-motion/schema';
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
import { View } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Ellipse, G, Line, Path, Rect } from 'react-native-svg';
import { useUniwind } from 'uniwind';

import { easing } from '../../motion';
import { useAmbientMotion } from '../../motion-preferences';

const FRAME_INTERVAL_MS = 33;
const REACTION_GAZE_HOLD_MS = 1100;
const MAX_STATIC_FRAME_CACHE_ENTRIES = 256;
/** Matches the shared resting breath cycle on the UI thread. */
const IDLE_BREATH_HALF_CYCLE_MS = Math.round((AVATAR_BREATH_PERIOD_SEC * 1000) / 2);
const IDLE_BOB_RATIO = 3.9 / 140;
const IDLE_SQUASH_X = 0.018;
const IDLE_SQUASH_Y = 0.022;
const IDLE_TILT_DEG = 0.7;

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

/**
 * UI-thread Reanimated breathing path for resting `idle` avatars.
 * Keeps the avatar gently alive at native refresh rates with zero JS-thread rAF loops,
 * React state commits, or per-frame SVG path re-diffs.
 */
function IdleBreathingCherryIpAvatar({
  safeColor,
  safeOutfit,
  size,
  testID,
}: {
  safeColor: CherryIpColorId;
  safeOutfit: CherryIpOutfitId;
  size: number;
  testID?: string;
}) {
  const { theme } = useUniwind();
  const effectiveAnimated = useAmbientMotion(true);
  const { frame, palette } = getStaticCherryIpEntry(
    safeOutfit,
    safeColor,
    'idle',
    size,
    theme === 'dark',
  );
  const breath = useSharedValue(0);

  useEffect(() => {
    if (effectiveAnimated) {
      breath.set(
        withRepeat(
          withTiming(1, { duration: IDLE_BREATH_HALF_CYCLE_MS, easing: easing.inOut }),
          -1,
          true,
          undefined,
          ReduceMotion.Never,
        ),
      );
    } else {
      cancelAnimation(breath);
      breath.set(0);
    }
    return () => cancelAnimation(breath);
  }, [breath, effectiveAnimated]);

  const breathingStyle = useAnimatedStyle(() => {
    const progress = breath.get();
    return {
      transform: [
        { translateY: -size * IDLE_BOB_RATIO * progress },
        { rotate: `${IDLE_TILT_DEG * progress}deg` },
        { scaleX: 1 - IDLE_SQUASH_X * progress },
        { scaleY: 1 + IDLE_SQUASH_Y * progress },
      ],
    };
  });

  return (
    <Animated.View style={breathingStyle}>
      <CherryIpSvg frame={frame} palette={palette} size={size} testID={testID} />
    </Animated.View>
  );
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
 * React Native SVG renderer for platform-independent Cherry IP avatars.
 * Static by default (`animated = false`); when animated, resting `idle` runs a pure UI-thread
 * Reanimated breathing cycle, while expressive states run a 30fps rAF rig that pauses on
 * backgrounding, respects OS Reduce Motion, and stops once settled.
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

  if (!animated) {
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

  if (state === 'idle') {
    return (
      <IdleBreathingCherryIpAvatar
        safeColor={safeColor}
        safeOutfit={safeOutfit}
        size={size}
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
