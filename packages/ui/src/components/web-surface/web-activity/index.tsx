import LockIcon from '@cherrystudio/app-icons/icons/lock';
import { useState, type PropsWithChildren } from 'react';
import { View } from 'react-native';

import { BackgroundPressExclusion } from '../../background-press';
import { Button } from '../../button';
import { ActivityDot } from '../../progress/activity-dot';
import { TactilePressable } from '../../tactile-pressable';
import { Typography } from '../../typography';
import { Glyph } from '../../typography/glyph';

type Control = 'agent' | 'waiting' | 'user' | 'paused';

// Keep the live page at a mobile layout width even in a narrow message. Fit the entire
// viewport so an action near its bottom is visible, without scrolling the transcript.
const previewSize = { width: 416, height: 244 };
const previewFrame = { aspectRatio: previewSize.width / previewSize.height };

export function WebActivity({
  accessibilityHint,
  control,
  site,
  status,
  onPress,
  testID,
  children,
}: PropsWithChildren<{
  accessibilityHint: string;
  control: Control;
  site: string;
  status: string;
  onPress: () => void;
  testID?: string;
}>) {
  const [width, setWidth] = useState(0);
  return (
    <BackgroundPressExclusion className="w-full max-w-80 self-start rounded-4xl border-continuous shadow-sm">
      <TactilePressable
        accessibilityRole="button"
        accessibilityLabel={[status, site].join(', ')}
        accessibilityHint={accessibilityHint}
        contentClassName="overflow-hidden rounded-4xl border border-continuous border-border bg-card"
        onPress={onPress}
        testID={testID}
      >
        <View className="min-h-8 flex-row items-center justify-center gap-2 border-b border-border-subtle px-4 py-1">
          <ActivityDot
            active={control === 'agent'}
            tone={control === 'agent' ? 'primary' : control === 'waiting' ? 'warning' : 'muted'}
          />
          <Typography.Caption
            emphasis="medium"
            fit="compress"
            numberOfLines={1}
            ellipsizeMode="middle"
          >
            {site}
          </Typography.Caption>
        </View>
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="w-full items-center justify-center overflow-hidden bg-secondary"
          style={previewFrame}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        >
          {control === 'agent' ? (
            width > 0 && children ? (
              <View
                className="absolute top-0 left-0"
                style={{
                  ...previewSize,
                  transformOrigin: 'top left',
                  transform: [{ scale: width / previewSize.width }],
                }}
              >
                {children}
              </View>
            ) : null
          ) : (
            <View className="items-center gap-2 px-4">
              <Glyph
                icon={LockIcon}
                size="action"
                tone={control === 'waiting' ? 'warning' : 'muted'}
              />
              <Typography.Compact align="center" emphasis="medium">
                {status}
              </Typography.Compact>
            </View>
          )}
        </View>
      </TactilePressable>
    </BackgroundPressExclusion>
  );
}

type WebAction = {
  label: string;
  onPress: () => void;
  testID: string;
};

/** The footer sits outside the shared viewport. Only a confirmed takeover admits input. */
export function WebStage({
  children,
  control,
  status,
  notice,
  action,
}: PropsWithChildren<{
  control: Control;
  status: string;
  notice?: string;
  action: WebAction;
}>) {
  const locked = control !== 'user';
  return (
    <View className="flex-1">
      <View
        className="flex-1 overflow-hidden rounded-2xl"
        pointerEvents={locked ? 'none' : 'auto'}
        accessibilityElementsHidden={locked}
        importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </View>
      <View className="flex-row flex-wrap items-center gap-3 pt-3">
        <View className="min-w-32 flex-1 gap-1">
          <Typography.Compact emphasis="medium">{status}</Typography.Compact>
          {notice ? <Typography.Caption>{notice}</Typography.Caption> : null}
        </View>
        <Button shape="pill" onPress={action.onPress} testID={action.testID}>
          {action.label}
        </Button>
      </View>
    </View>
  );
}
