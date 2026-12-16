import {
  type ComponentType,
  type PropsWithChildren,
  type ReactNode,
  useEffect,
  useState,
} from 'react';
import { Pressable, View, type ViewProps } from 'react-native';
import { Pressable as GesturePressable } from 'react-native-gesture-handler';
import { useResolveClassNames } from 'uniwind';

import { useAmbientMotion, useLiveReducedMotion } from '../../motion-preferences';
import { Surface } from '../surface';
import { Typography } from '../typography';
import type { AvatarRingProps } from './avatar-ring';

export type AvatarTriggerProps = PropsWithChildren<{
  active?: boolean;
  ring?: ComponentType<Omit<AvatarRingProps, 'artwork'>>;
  ratios?: readonly number[];
}>;

const noRatios: readonly number[] = [];

function Trigger({ active = true, children, ring: Ring, ratios = noRatios }: AvatarTriggerProps) {
  const reducedMotion = useLiveReducedMotion();
  const ringActive = useAmbientMotion(active);
  // Frame 0 renders the artwork. Each remaining frame shows one measurement.
  const [activeIndex, setActiveIndex] = useState(0);
  const frameCount = ratios.length + 1;
  const rotating = Boolean(Ring && ringActive && ratios.length);
  if (!rotating && activeIndex !== 0) setActiveIndex(0);
  const index = activeIndex % frameCount;

  useEffect(() => {
    if (!rotating) return;
    const timer = setTimeout(
      () => setActiveIndex((current) => (current + 1) % frameCount),
      index === 0 ? 4000 : 3000,
    );
    return () => clearTimeout(timer);
  }, [frameCount, index, rotating]);

  const ratio = reducedMotion ? ratios[0] : ratios[index - 1];

  return Ring ? (
    <View className="size-11 items-center justify-center">
      <Ring active={ringActive} ratio={ratio}>
        {children}
      </Ring>
    </View>
  ) : (
    <Surface interactive shape="circle">
      <View className="size-11 items-center justify-center">{children}</View>
    </Surface>
  );
}

function Action({
  children,
  accessibilityLabel,
  onPress,
  disabled = false,
  testID,
}: PropsWithChildren<{
  accessibilityLabel: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}>) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      className="active:opacity-60 disabled:opacity-40"
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      <Trigger active={false}>{children}</Trigger>
    </Pressable>
  );
}

// ActionMenu also reads the label and capture handler from its direct child on Android.
function Target({
  size,
  ...rest
}: Pick<ViewProps, 'children' | 'accessibilityLabel' | 'onStartShouldSetResponderCapture'> & {
  size?: number;
}) {
  return (
    <View
      {...rest}
      accessibilityRole="button"
      style={size === undefined ? undefined : { height: size, width: size }}
    />
  );
}

function Row({
  avatar,
  label,
  description,
  action,
  hint,
  onPress,
}: {
  avatar: ReactNode;
  label: ReactNode;
  description?: ReactNode;
  action: ReactNode;
  hint: string;
  onPress: () => void;
}) {
  return (
    <View className="flex-row items-center gap-3 px-4 py-3">
      <Pressable
        accessibilityHint={hint}
        accessibilityRole="button"
        className="min-w-0 flex-1 flex-row items-center gap-3 active:opacity-70"
        onPress={onPress}
      >
        {avatar}
        <View className="min-w-0 flex-1">
          {label}
          {typeof description === 'string' ? (
            <Typography.Description numberOfLines={1}>{description}</Typography.Description>
          ) : (
            description
          )}
        </View>
      </Pressable>
      {action}
    </View>
  );
}

function Capsule({
  accessibilityLabel,
  action,
  actionAccessibilityLabel,
  actionDisabled = false,
  actionTestID,
  children,
  disabled = false,
  onActionPress,
  onPress,
  testID,
}: PropsWithChildren<{
  accessibilityLabel: string;
  action: ReactNode;
  actionAccessibilityLabel: string;
  actionDisabled?: boolean;
  actionTestID?: string;
  disabled?: boolean;
  onActionPress: () => void;
  onPress: () => void;
  testID?: string;
}>) {
  const leadingStyle = useResolveClassNames('h-11 items-center justify-center pr-1.5 pl-1');
  const actionStyle = useResolveClassNames(
    'h-11 shrink flex-row items-center justify-center gap-1.5 pl-2.5 pr-3.5',
  );
  const pressedStyle = useResolveClassNames('opacity-60');
  const disabledStyle = useResolveClassNames('opacity-40');

  return (
    <View className="min-w-0 shrink">
      <Surface interactive shape="pill">
        <View className="h-11 flex-row items-center">
          <GesturePressable
            accessibilityLabel={accessibilityLabel}
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => [
              leadingStyle,
              disabled ? disabledStyle : pressed && pressedStyle,
            ]}
            testID={testID}
          >
            {children}
          </GesturePressable>
          <View
            accessibilityElementsHidden
            className="h-4 w-px bg-border-subtle"
            importantForAccessibility="no"
            pointerEvents="none"
          />
          <GesturePressable
            accessibilityLabel={actionAccessibilityLabel}
            accessibilityRole="button"
            accessibilityState={{ disabled: actionDisabled }}
            disabled={actionDisabled}
            onPress={onActionPress}
            style={({ pressed }) => [
              actionStyle,
              actionDisabled ? disabledStyle : pressed && pressedStyle,
            ]}
            testID={actionTestID}
          >
            {action}
          </GesturePressable>
        </View>
      </Surface>
    </View>
  );
}

export const AvatarTrigger = Object.assign(Trigger, {
  Action,
  Capsule,
  Target,
  Row,
});
