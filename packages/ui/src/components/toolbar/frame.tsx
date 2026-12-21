import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack, Inline } from '../../layout/content-stack';
import { toolbarMetrics } from '../../layout/toolbar-metrics';
import { supportsLiquidGlass } from '../../materials/glass-capability';
import { useLiveReducedTransparency } from '../../transparency-preferences';
import { ProgressiveBlur } from '../progressive-blur';
import { Surface } from '../surface';
import type { HeaderActionTone } from './toolbar.types';

const HEADER_BLUR_FADE_TAIL = 28;

export function ToolbarTitle({
  children,
  hanging = false,
}: {
  children: ReactNode;
  hanging?: boolean;
}) {
  return (
    <View
      style={
        hanging
          ? { paddingTop: 20 }
          : { height: toolbarMetrics.rowHeight, justifyContent: 'center' }
      }
    >
      {children}
    </View>
  );
}

/** A native item may already share a system material with its neighbours. */
export function ToolbarItem({
  children,
  tone,
  maxWidth,
}: {
  children: ReactNode;
  tone?: HeaderActionTone;
  maxWidth?: number;
}) {
  const reducedTransparency = useLiveReducedTransparency();
  const surface =
    supportsLiquidGlass() && !reducedTransparency
      ? undefined
      : tone === 'inverse'
        ? 'rounded-full bg-constant-black/55'
        : 'rounded-full bg-card/70';
  return (
    <View className={surface} style={maxWidth === undefined ? undefined : { maxWidth }}>
      {children}
    </View>
  );
}

export function OverlayToolbar({
  leading,
  trailing,
  center,
  identity,
  accessory,
  selectionLabel,
}: {
  leading: ReactNode;
  trailing: ReactNode;
  center?: ReactNode;
  identity?: ReactNode;
  accessory?: ReactNode;
  selectionLabel?: string;
}) {
  const insets = useSafeAreaInsets();
  const horizontalInset = 16 + Math.max(insets.left, insets.right);
  const headerHeight = insets.top + toolbarMetrics.rowHeight;
  const backdropHeight = headerHeight + HEADER_BLUR_FADE_TAIL;
  const solidFraction =
    backdropHeight > 0 ? Math.min(0.56, Math.max(0.32, (insets.top + 8) / backdropHeight)) : 0.45;
  const selecting = selectionLabel !== undefined;
  return (
    <View
      className="absolute inset-x-0 top-0 z-20"
      pointerEvents="box-none"
      style={{ paddingBottom: HEADER_BLUR_FADE_TAIL }}
    >
      <ProgressiveBlur
        edge="top"
        solidFraction={solidFraction}
        surface="chat-background"
        testID="chat-header-frosted-backdrop"
        tintStrength="regular"
      />
      <View pointerEvents="none" style={{ height: insets.top }} />
      {/* 56dp row matches the native-stack toolbar height, so the 36dp action
          surfaces keep the same clearance as native-header screens. */}
      <View
        className="flex-row items-center"
        pointerEvents="box-none"
        style={{ height: toolbarMetrics.rowHeight, paddingHorizontal: horizontalInset }}
      >
        <ContentStack align="start" size="fixed">
          {leading}
        </ContentStack>
        <Inline gap="compact" size="remaining" pointerEvents="box-none">
          {selecting ? (
            <Text className="w-full text-center font-semibold text-base text-foreground">
              {selectionLabel}
            </Text>
          ) : (
            <Surface.Group
              className="min-w-0 shrink flex-row items-center gap-2"
              pointerEvents="box-none"
              spacing={8}
            >
              {!center && identity ? (
                <View className="relative min-w-0 shrink rounded-full">
                  <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                    <Surface className="bg-card/70" shape="pill" style={StyleSheet.absoluteFill} />
                  </View>
                  {identity}
                </View>
              ) : null}
              {(center || identity) && accessory ? (
                <View className="shrink-0">
                  <Surface className="bg-card/70" interactive shape="circle">
                    {accessory}
                  </Surface>
                </View>
              ) : null}
            </Surface.Group>
          )}
        </Inline>
        <ContentStack align="end" size="fixed">
          {selecting ? <View className="w-12" /> : trailing}
        </ContentStack>
      </View>
      {!selecting && center ? (
        <View
          className="absolute inset-x-0 top-0 items-center"
          pointerEvents="box-none"
          style={{ paddingTop: insets.top + 8 }}
        >
          {center}
        </View>
      ) : null}
    </View>
  );
}
