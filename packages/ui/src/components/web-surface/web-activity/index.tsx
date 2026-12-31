import LockIcon from '@cherrystudio/app-icons/icons/lock';
import MousePointerClickIcon from '@cherrystudio/app-icons/icons/mouse-pointer-click';
import { BackgroundPressExclusion } from '@ui/components/background-press';
import { ActivityDot } from '@ui/components/progress/activity-dot';
import { Surface } from '@ui/components/surface';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { useRef, useState, type PropsWithChildren } from 'react';
import { View } from 'react-native';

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
  onPress: (viewport?: { top: number; bottom: number }) => void;
  testID: string;
};

/** The controls can move out of the way without resizing the page or transferring control. */
export function WebStage({
  children,
  control,
  title,
  status,
  notice,
  moveToTopLabel,
  moveToBottomLabel,
  action,
}: PropsWithChildren<{
  control: Control;
  title: string;
  status: string;
  notice?: string;
  moveToTopLabel: string;
  moveToBottomLabel: string;
  action: WebAction;
}>) {
  const locked = control !== 'user';
  const StatusIcon = locked ? MousePointerClickIcon : LockIcon;
  const [atTop, setAtTop] = useState(false);
  const stageHeight = useRef(0);
  const bar = useRef<{ y: number; height: number } | null>(null);

  function changeControl() {
    if (locked) return action.onPress();
    // Only share the unobscured part of the page, using the last laid-out position.
    const bounds = bar.current;
    const height = stageHeight.current;
    if (!bounds || !height) return;
    action.onPress(
      bounds.y + bounds.height / 2 < height / 2
        ? { top: Math.min(1, (bounds.y + bounds.height) / height), bottom: 1 }
        : { top: 0, bottom: Math.max(0, bounds.y / height) },
    );
  }

  return (
    <View
      className="flex-1"
      onLayout={(event) => {
        stageHeight.current = event.nativeEvent.layout.height;
      }}
    >
      <View
        className="flex-1 overflow-hidden rounded-2xl"
        pointerEvents={locked ? 'none' : 'auto'}
        accessibilityElementsHidden={locked}
        importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </View>
      <View
        pointerEvents="box-none"
        className={
          atTop
            ? 'absolute inset-x-4 top-3 items-center'
            : 'absolute inset-x-4 bottom-3 items-center'
        }
        onLayout={(event) => {
          bar.current = event.nativeEvent.layout;
        }}
      >
        <View className="w-full max-w-md rounded-3xl shadow-lg shadow-constant-black/30">
          <Surface shape="card" tone="chrome" className="border-0">
            <View pointerEvents="none" className="absolute inset-0 bg-constant-white/60" />
            <View className="gap-1 rounded-3xl border border-continuous border-constant-white/25 bg-constant-black/65 p-2">
              <View className="flex-row flex-wrap items-center gap-2">
                <TactilePressable
                  accessibilityRole="button"
                  accessibilityLabel={atTop ? moveToBottomLabel : moveToTopLabel}
                  accessibilityValue={{ text: [title, status].join(', ') }}
                  onPress={() => setAtTop(!atTop)}
                  className="min-w-36 flex-1"
                  contentClassName="min-h-11 flex-row items-center gap-3 px-2 android:min-h-12"
                >
                  <StatusIcon className="size-5 text-constant-white" />
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Typography.Compact
                      className="text-constant-white"
                      emphasis="strong"
                      numberOfLines={1}
                    >
                      {title}
                    </Typography.Compact>
                    <Typography.Caption
                      className="text-info-border dark:text-info-subtle-foreground"
                      emphasis="medium"
                    >
                      {status}
                    </Typography.Caption>
                  </View>
                </TactilePressable>
                <TactilePressable
                  accessibilityRole="button"
                  accessibilityLabel={action.label}
                  testID={action.testID}
                  onPress={changeControl}
                  className="max-w-full py-1 android:py-1.5"
                  contentClassName="min-h-9 min-w-11 items-center justify-center rounded-xl bg-constant-black/25 px-3"
                >
                  <Typography.Compact
                    className="text-constant-white"
                    emphasis="strong"
                    align="center"
                  >
                    {action.label}
                  </Typography.Compact>
                </TactilePressable>
              </View>
              {notice ? (
                <Typography.Caption className="px-2 pb-1 text-constant-white/90">
                  {notice}
                </Typography.Caption>
              ) : null}
            </View>
          </Surface>
        </View>
      </View>
    </View>
  );
}
