import type { LucideIconComponent } from '@cherrystudio/app-icons';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { ActionMenu, type MenuItem } from '../menu';
import { Surface } from '../surface';
import { HeaderIconButton } from '../toolbar';
import { Glyph } from '../typography/glyph';

export type FloatingWebChromeAction = {
  accessibilityLabel: string;
  icon: LucideIconComponent;
  onPress: () => void;
  testID?: string;
};

/** Edge-to-edge top floating glass capsule bar for embedded web/MiniApp surfaces. */
export function FloatingWebChrome({
  topOffset,
  leadingAction,
  primaryAction,
  menuItems,
  menuLabel,
  menuTestID,
  fallbackAction,
  testID,
}: {
  topOffset: number;
  leadingAction?: FloatingWebChromeAction;
  primaryAction?: FloatingWebChromeAction;
  menuItems?: readonly MenuItem[];
  menuLabel?: string;
  menuTestID?: string;
  fallbackAction?: FloatingWebChromeAction;
  testID?: string;
}) {
  const hasTrailingPill = Boolean(primaryAction) && Boolean(menuItems && menuItems.length > 0);
  return (
    <View
      className="absolute right-4 left-4 z-20 flex-row items-center justify-between"
      pointerEvents="box-none"
      style={{ top: topOffset }}
      testID={testID}
    >
      {leadingAction ? (
        <Surface className="border border-border/60" interactive shape="circle" tone="default">
          <HeaderIconButton
            accessibilityLabel={leadingAction.accessibilityLabel}
            onPress={leadingAction.onPress}
            testID={leadingAction.testID}
          >
            <Glyph icon={leadingAction.icon} size="navigation" />
          </HeaderIconButton>
        </Surface>
      ) : (
        <View />
      )}

      {hasTrailingPill && primaryAction && menuItems ? (
        <Surface className="border border-border/60" interactive shape="pill" tone="default">
          <View className="flex-row items-center">
            <HeaderIconButton
              accessibilityLabel={primaryAction.accessibilityLabel}
              onPress={primaryAction.onPress}
              testID={primaryAction.testID}
            >
              <Glyph icon={primaryAction.icon} size="navigation" />
            </HeaderIconButton>
            <ActionMenu items={menuItems}>
              <View
                accessibilityLabel={menuLabel}
                accessibilityRole="button"
                className="size-10 items-center justify-center"
                testID={menuTestID}
              >
                <Glyph icon={EllipsisIcon} size="navigation" />
              </View>
            </ActionMenu>
          </View>
        </Surface>
      ) : fallbackAction ? (
        <Surface className="border border-border/60" interactive shape="circle" tone="default">
          <HeaderIconButton
            accessibilityLabel={fallbackAction.accessibilityLabel}
            onPress={fallbackAction.onPress}
            testID={fallbackAction.testID}
          >
            <Glyph icon={fallbackAction.icon} size="navigation" />
          </HeaderIconButton>
        </Surface>
      ) : null}
    </View>
  );
}

/** Positioned overlay slot beneath `FloatingWebChrome` for transient notices. */
export function FloatingWebBanner({
  topOffset,
  children,
}: {
  topOffset: number;
  children: ReactNode;
}) {
  return (
    <View
      className="absolute right-4 left-4 z-10"
      pointerEvents="box-none"
      style={{ top: topOffset }}
    >
      {children}
    </View>
  );
}
