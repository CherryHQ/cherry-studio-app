import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import LockIcon from '@cherrystudio/app-icons/icons/lock';
import MousePointerClickIcon from '@cherrystudio/app-icons/icons/mouse-pointer-click';
import PauseIcon from '@cherrystudio/app-icons/icons/pause';
import { useEffect, useState, useRef, type RefObject, type PropsWithChildren } from 'react';
import { View, type ViewInstance } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, Pattern, RadialGradient, Rect, Stop } from 'react-native-svg';

import { BlurBackdrop, BlurTargetView } from '../../../materials/blur-backdrop';
import { EdgeScrim } from '../../../materials/edge-scrim';
import { useAmbientMotion } from '../../../motion-preferences';
import { ambientMotion, easing } from '../../../motion/tokens';
import { useLiveReducedTransparency } from '../../../transparency-preferences';
import { useThemeColor } from '../../../utils/use-theme-color';
import { TactilePressable } from '../../tactile-pressable';
import { Typography } from '../../typography';
import { Glyph } from '../../typography/glyph';

type Control = 'agent' | 'waiting' | 'user' | 'paused';

// Only the light breathes. Keep the edge and the controls steady, including
// during a change of ownership or when ambient motion is unavailable.
function useActivityLight(active: boolean) {
  const animate = useAmbientMotion(active);
  const opacity = useSharedValue(1);
  useEffect(() => {
    opacity.set(
      animate
        ? withRepeat(
            withTiming(0.64, { duration: ambientMotion.pulseDuration, easing: easing.inOut }),
            -1,
            true,
          )
        : 1,
    );
    return () => cancelAnimation(opacity);
  }, [animate, opacity]);
  return useAnimatedStyle(() => ({ opacity: opacity.get() }));
}

function ActivityDot() {
  const light = useActivityLight(true);
  return <Animated.View accessible={false} style={light} className="size-2 rounded-full bg-info" />;
}

// The soft corners and dot pattern are drawn once per edge. Keep the centre of
// the page transparent and animate only the opacity of the surrounding layer.
function EdgeLight({ edge }: { edge: 'top' | 'bottom' }) {
  const [blue, white] = useThemeColor(['info', 'constant-white']);
  const y = edge === 'top' ? '0%' : '100%';
  return (
    <View
      className={
        edge === 'top'
          ? 'absolute inset-x-0 top-0 h-[15%] max-h-28'
          : 'absolute inset-x-0 bottom-0 h-[24%] max-h-44'
      }
    >
      <Svg width="100%" height="100%">
        <Defs>
          <Pattern id="dots" patternUnits="userSpaceOnUse" width={8} height={8}>
            <Circle cx={4} cy={4} r={0.85} fill={white} />
          </Pattern>
          {['0%', '100%'].map((x, index) => (
            <RadialGradient key={x} id={`corner${index}`} cx={x} cy={y} rx="82%" ry="100%">
              <Stop offset="0" stopColor={blue} stopOpacity={0.72} />
              <Stop offset="0.36" stopColor={blue} stopOpacity={0.38} />
              <Stop offset="0.76" stopColor={blue} stopOpacity={0.09} />
              <Stop offset="1" stopColor={blue} stopOpacity={0} />
            </RadialGradient>
          ))}
        </Defs>
        <Rect width="100%" height="100%" fill="url(#corner0)" />
        <Rect width="100%" height="100%" fill="url(#corner1)" />
        <Rect width="100%" height="100%" fill="url(#dots)" opacity={0.32} />
      </Svg>
    </View>
  );
}

function ActivityFrame({ control }: { control: Control }) {
  const reduced = useLiveReducedTransparency();
  const light = useActivityLight(control === 'agent' && !reduced);
  const blue = useThemeColor('info');
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="absolute inset-0 overflow-hidden rounded-2xl"
    >
      {!reduced ? (
        <Animated.View className="absolute inset-0" style={light}>
          <View className={control === 'agent' ? 'flex-1' : 'flex-1 opacity-70'}>
            <EdgeLight edge="top" />
            <EdgeLight edge="bottom" />
            <EdgeScrim
              className="absolute inset-y-0 left-0 w-5 opacity-30"
              direction="left-to-right"
              color={blue}
            />
            <EdgeScrim
              className="absolute inset-y-0 right-0 w-5 opacity-30"
              direction="right-to-left"
              color={blue}
            />
          </View>
        </Animated.View>
      ) : null}
      <View className="absolute inset-0 rounded-2xl border-2 border-info" />
    </View>
  );
}

type WebAction = {
  label: string;
  /** Unobscured vertical interval in fractions of the stage, sampled at the tap. */
  onPress: (viewport?: { top: number; bottom: number }) => void;
  testID: string;
  disabled?: boolean;
  destructive?: boolean;
};

type WebToolbar = {
  status: string;
  detail?: string;
  hint?: string;
  notice?: string;
  moveUpLabel: string;
  moveDownLabel: string;
  actions: WebAction[];
};

function FloatingControls({
  control,
  toolbar,
  target,
  stageHeight,
}: {
  stageHeight: RefObject<number>;
  control: Control;
  toolbar: WebToolbar;
  target: RefObject<ViewInstance | null>;
}) {
  const bounds = useRef<{ y: number; height: number } | null>(null);
  const [atTop, setAtTop] = useState(false);
  const reduced = useLiveReducedTransparency();
  const Icon =
    control === 'user' ? LockIcon : control === 'paused' ? PauseIcon : MousePointerClickIcon;
  const Chevron = atTop ? ChevronDownIcon : ChevronUpIcon;
  return (
    <View
      pointerEvents="box-none"
      onLayout={(event) => {
        bounds.current = event.nativeEvent.layout;
      }}
      className={
        atTop ? 'absolute inset-x-3 top-4 items-center' : 'absolute inset-x-3 bottom-4 items-center'
      }
    >
      <View className="w-full max-w-md rounded-3xl shadow-xl shadow-constant-black/30">
        <View className="overflow-hidden rounded-3xl">
          {!reduced ? (
            <BlurBackdrop
              className="absolute inset-0"
              tint="dark"
              intensity={70}
              blurTarget={target}
            />
          ) : null}
          <View className={reduced ? 'bg-constant-black' : 'bg-constant-black/60'}>
            <View className="gap-1 rounded-3xl border border-constant-white/20 bg-info/10 p-2">
              <View className="flex-row flex-wrap items-center gap-1.5">
                <TactilePressable
                  accessibilityRole="button"
                  accessibilityLabel={atTop ? toolbar.moveDownLabel : toolbar.moveUpLabel}
                  accessibilityHint={toolbar.hint}
                  accessibilityValue={{
                    text: [toolbar.status, toolbar.detail].filter(Boolean).join(', '),
                  }}
                  onPress={() => setAtTop(!atTop)}
                  className="min-w-36 flex-1"
                  contentClassName="min-h-11 flex-row items-center gap-2 px-1.5 android:min-h-12"
                >
                  <Icon className="size-5 text-constant-white" />
                  <View className="min-w-0 flex-1">
                    <Typography.Compact className="text-constant-white" emphasis="medium">
                      {toolbar.status}
                    </Typography.Compact>
                    {toolbar.detail ? (
                      <Typography.Caption
                        className="text-info-border dark:text-info-subtle-foreground"
                        emphasis="medium"
                        numberOfLines={1}
                      >
                        {toolbar.detail}
                      </Typography.Caption>
                    ) : null}
                  </View>
                  <Chevron className="size-3.5 text-constant-white/80" />
                </TactilePressable>
                {toolbar.actions.map(({ label, onPress, disabled, destructive, testID }) => (
                  <TactilePressable
                    key={testID}
                    testID={testID}
                    onPress={() => {
                      const bar = bounds.current;
                      const height = stageHeight.current;
                      if (!bar || !height) return onPress();
                      onPress(
                        atTop
                          ? { top: Math.min(1, (bar.y + bar.height) / height), bottom: 1 }
                          : { top: 0, bottom: Math.max(0, bar.y / height) },
                      );
                    }}
                    accessibilityLabel={label}
                    accessibilityRole="button"
                    disabled={disabled}
                    accessibilityState={{ disabled }}
                    className="max-w-full disabled:opacity-50"
                    contentClassName="min-h-11 min-w-11 flex-row items-center justify-center gap-1.5 rounded-2xl bg-constant-black/30 px-3 android:min-h-12"
                  >
                    {destructive ? <View className="size-2.5 rounded-xs bg-error" /> : null}
                    <Typography.Compact
                      fit="compress"
                      emphasis="medium"
                      className="text-constant-white"
                    >
                      {label}
                    </Typography.Compact>
                  </TactilePressable>
                ))}
              </View>
              {toolbar.notice ? (
                <Typography.Caption className="px-2 pb-1 text-constant-white/90">
                  {toolbar.notice}
                </Typography.Caption>
              ) : null}
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

/** Keep the web surface mounted while the user takes or relinquishes control. */
export function WebStage({
  control,
  children,
  toolbar,
}: PropsWithChildren<{ control: Control; toolbar?: WebToolbar }>) {
  const target = useRef<ViewInstance>(null);
  const stageHeight = useRef(0);
  const locked = control !== 'user';
  return (
    <View
      className="flex-1 overflow-hidden rounded-2xl"
      onLayout={(event) => {
        stageHeight.current = event.nativeEvent.layout.height;
      }}
    >
      <BlurTargetView
        ref={target}
        style={{ flex: 1 }}
        pointerEvents={locked ? 'none' : 'auto'}
        accessibilityElementsHidden={locked}
        importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </BlurTargetView>
      <ActivityFrame control={control} />
      {toolbar ? (
        <FloatingControls
          control={control}
          toolbar={toolbar}
          target={target}
          stageHeight={stageHeight}
        />
      ) : null}
    </View>
  );
}

/** A compact, non-modal web task entry. The host owns its live destination. */
export function WebActivity({
  control,
  site,
  status,
  onPress,
  testID,
}: {
  control: Control;
  site: string;
  status: string;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <TactilePressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={status + ', ' + site}
      onPress={onPress}
      contentClassName="min-h-12 max-w-full flex-row items-center gap-2 rounded-full border border-info-border bg-info-subtle px-4 py-1"
    >
      <Glyph icon={GlobeIcon} size="inline" tone="link" />
      <View className="min-w-0 shrink">
        <Typography.Caption numberOfLines={1} emphasis="medium">
          {status}
        </Typography.Caption>
        <Typography.Caption numberOfLines={1} tone="muted" ellipsizeMode="middle">
          {site}
        </Typography.Caption>
      </View>
      {control === 'agent' ? (
        <ActivityDot />
      ) : (
        <View
          className={
            control === 'waiting'
              ? 'size-2 rounded-full bg-warning'
              : 'size-2 rounded-full bg-foreground'
          }
        />
      )}
    </TactilePressable>
  );
}
