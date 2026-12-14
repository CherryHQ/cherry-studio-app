import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ContentStack, Inline } from '../../layout/content-stack';
import { toolbarMetrics } from '../../layout/toolbar-metrics';
import { supportsLiquidGlass } from '../../materials/glass-capability';
import type { HeaderActionTone } from './toolbar.types';

export function ToolbarTitle({ children }: { children: ReactNode }) {
  return (
    <View style={{ height: toolbarMetrics.rowHeight, justifyContent: 'center' }}>{children}</View>
  );
}

/** A native item may already share a system material with its neighbours. */
export function ToolbarItem({
  children,
  systemSurface = supportsLiquidGlass(),
  tone,
  maxWidth,
}: {
  children: ReactNode;
  systemSurface?: boolean;
  tone?: HeaderActionTone;
  maxWidth?: number;
}) {
  const surface = systemSurface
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
  identity,
  accessory,
  selectionLabel,
}: {
  leading: ReactNode;
  trailing: ReactNode;
  identity?: ReactNode;
  accessory?: ReactNode;
  selectionLabel?: string;
}) {
  const insets = useSafeAreaInsets();
  const horizontalInset = 16 + Math.max(insets.left, insets.right);
  const selecting = selectionLabel !== undefined;
  return (
    <View className="absolute inset-x-0 top-0 z-20" pointerEvents="box-none">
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
          ) : identity ? (
            <View className="relative min-w-0 shrink rounded-full">
              {/* The top scrim keeps the area behind this translucent tint legible. */}
              <View className="absolute inset-0 rounded-full bg-card/70" pointerEvents="none" />
              {identity}
            </View>
          ) : null}
          {!selecting && identity && accessory ? (
            <View className="shrink-0 rounded-full bg-card/70">{accessory}</View>
          ) : null}
        </Inline>
        <ContentStack align="end" size="fixed">
          {selecting ? <View className="w-12" /> : trailing}
        </ContentStack>
      </View>
    </View>
  );
}
