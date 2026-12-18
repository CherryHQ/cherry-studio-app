import { createContext, type ReactNode, useContext } from 'react';
import { Pressable, Text, View } from 'react-native';

import { BackgroundPressExclusion } from '../../background-press/background-press';
import type { MessagePartStatusProps } from '../message-part.types';

type MessagePartStatusDensity = 'compact' | 'default';

const MessagePartStatusDensityContext = createContext<MessagePartStatusDensity>('default');
// The negative inset belongs to the outermost frame so an exclusion covers the whole press target.
const statusFrameClassName = '-mx-2';
const statusClassName = 'flex-row items-center gap-1.5 rounded-lg px-2';
const statusDensityClassName = {
  compact: 'min-h-8 py-0.5',
  default: 'min-h-10 py-1',
} as const satisfies Record<MessagePartStatusDensity, string>;

export function MessagePartStatusDensityScope({
  children,
  density,
}: {
  children: ReactNode;
  density: MessagePartStatusDensity;
}) {
  return (
    <MessagePartStatusDensityContext value={density}>{children}</MessagePartStatusDensityContext>
  );
}

export function MessagePartStatus({
  accessibilityLabel,
  children,
  expanded,
  onPress,
  testID,
  trailingAccessory,
}: MessagePartStatusProps) {
  const density = useContext(MessagePartStatusDensityContext);
  const densityClassName = statusDensityClassName[density];

  if (onPress) {
    if (trailingAccessory) {
      return (
        <BackgroundPressExclusion className={statusFrameClassName}>
          <View className="flex-row items-center gap-1">
            <Pressable
              accessibilityLabel={accessibilityLabel}
              accessibilityRole="button"
              accessibilityState={expanded === undefined ? undefined : { expanded }}
              className={`min-w-0 flex-1 ${statusClassName} ${densityClassName} active:opacity-80`}
              hitSlop={density === 'compact' ? 6 : 4}
              onPress={onPress}
              testID={testID}
            >
              {children}
            </Pressable>
            <View className="shrink-0 pr-2">{trailingAccessory}</View>
          </View>
        </BackgroundPressExclusion>
      );
    }

    return (
      <BackgroundPressExclusion className={statusFrameClassName}>
        <Pressable
          accessibilityLabel={accessibilityLabel}
          accessibilityRole="button"
          accessibilityState={expanded === undefined ? undefined : { expanded }}
          className={`${statusClassName} ${densityClassName} active:opacity-80`}
          hitSlop={density === 'compact' ? 6 : 4}
          onPress={onPress}
          testID={testID}
        >
          {children}
        </Pressable>
      </BackgroundPressExclusion>
    );
  }

  return (
    <View
      accessibilityLabel={accessibilityLabel}
      className={`${statusFrameClassName} ${statusClassName} ${densityClassName}`}
      testID={testID}
    >
      {children}
      {trailingAccessory ? <View className="ml-auto shrink-0">{trailingAccessory}</View> : null}
    </View>
  );
}

export function MessagePartStatusTextFloor() {
  return (
    <Text accessible={false} className="text-sm">
      {'\u00A0'}
    </Text>
  );
}
