import { type ReactElement, type ReactNode, useRef } from 'react';
import {
  type AccessibilityState,
  type AccessibilityValue,
  Pressable,
  View,
  type ViewInstance,
} from 'react-native';
import { Pressable as GesturePressable } from 'react-native-gesture-handler';

import { cn } from '../../../utils';
import { AnchoredMenuSurface } from '../anchored-menu-surface';
import { AnchoredTrigger } from '../anchored-trigger';
import { type MenuInteractionValue, useMenuInteraction } from '../menu-interaction';
import { MenuRow } from '../menu-row';
import type { MenuAnchor } from '../menu.types';
import { useMenuState } from '../use-menu-state';

export type PopoverMenuItem = Readonly<{
  accessibilityValue?: AccessibilityValue;
  destructive?: boolean;
  disabled?: boolean;
  group?: string;
  icon?: ReactNode;
  id: string;
  label: string;
  onPress: () => void;
  testID?: string;
  trailing?: ReactNode;
}>;

export type PopoverMenuProps = {
  accessibilityLabel?: string;
  accessibilityState?: AccessibilityState;
  accessibilityValue?: AccessibilityValue;
  children: ReactElement;
  disabled?: boolean;
  header?: ReactNode;
  headerAccessibilityLabel?: string;
  headerTestID?: string;
  items: readonly PopoverMenuItem[];
  menuTestID?: string;
  onHeaderPress?: () => void;
  preferredAlign?: 'start' | 'end';
  preferredPlacement?: 'above' | 'below';
  /** Allow space for the two-line identity header while respecting screen edges. */
  preferredWidth?: number | 'identity';
  testID?: string;
};

/**
 * Cross-platform Liquid Glass popover menu (elevated MenuSurface on iOS 26+, crisp popover on
 * Android/older iOS) supporting an optional header card and grouped compact items.
 */
export function PopoverMenu({
  accessibilityLabel,
  accessibilityState,
  accessibilityValue,
  children,
  disabled = false,
  header,
  headerAccessibilityLabel,
  headerTestID,
  items,
  menuTestID,
  onHeaderPress,
  preferredAlign = 'end',
  preferredPlacement = 'below',
  preferredWidth = 244,
  testID,
}: PopoverMenuProps) {
  const triggerRef = useRef<ViewInstance>(null);
  const { anchor, close, finishClose, isOpen, open } = useMenuState(triggerRef);

  return (
    <>
      <AnchoredTrigger
        accessibilityLabel={accessibilityLabel}
        accessibilityState={accessibilityState}
        accessibilityValue={accessibilityValue}
        disabled={disabled}
        isOpen={isOpen}
        onOpen={open}
        testID={testID}
        triggerRef={triggerRef}
      >
        {children}
      </AnchoredTrigger>
      {anchor ? (
        <PopoverMenuContent
          anchor={anchor}
          header={header}
          headerAccessibilityLabel={headerAccessibilityLabel}
          headerTestID={headerTestID}
          isOpen={isOpen}
          items={items}
          menuTestID={menuTestID}
          onClose={close}
          onClosed={finishClose}
          onHeaderPress={onHeaderPress}
          preferredAlign={preferredAlign}
          preferredPlacement={preferredPlacement}
          preferredWidth={preferredWidth === 'identity' ? 256 : preferredWidth}
        />
      ) : null}
    </>
  );
}

function groupPopoverItems(items: readonly PopoverMenuItem[]): PopoverMenuItem[][] {
  const groups: PopoverMenuItem[][] = [];
  for (const item of items) {
    const current = groups[groups.length - 1];
    if (!current || current[0].group !== item.group) {
      groups.push([item]);
    } else {
      current.push(item);
    }
  }
  return groups;
}

function PopoverMenuContent({
  anchor,
  header,
  headerAccessibilityLabel,
  headerTestID,
  isOpen,
  items,
  menuTestID,
  onClose,
  onClosed,
  onHeaderPress,
  preferredAlign,
  preferredPlacement,
  preferredWidth,
}: {
  anchor: MenuAnchor;
  header?: ReactNode;
  headerAccessibilityLabel?: string;
  headerTestID?: string;
  isOpen: boolean;
  items: readonly PopoverMenuItem[];
  menuTestID?: string;
  onClose: MenuInteractionValue['close'];
  onClosed: () => void;
  onHeaderPress?: () => void;
  preferredAlign: 'start' | 'end';
  preferredPlacement: 'above' | 'below';
  preferredWidth: number;
}) {
  const itemGroups = groupPopoverItems(items);

  return (
    <AnchoredMenuSurface
      anchor={anchor}
      isOpen={isOpen}
      menuTestID={menuTestID}
      onClose={onClose}
      onClosed={onClosed}
      preferredAlign={preferredAlign}
      preferredPlacement={preferredPlacement}
      preferredWidth={preferredWidth}
    >
      <View className="gap-1.5">
        {header ? (
          <PopoverMenuHeader
            accessibilityLabel={headerAccessibilityLabel}
            onPress={onHeaderPress}
            testID={headerTestID}
          >
            {header}
          </PopoverMenuHeader>
        ) : null}
        {itemGroups.map((group) => (
          <View className="gap-0.5" key={group[0].id}>
            {group.map((item) => (
              <MenuRow
                accessibilityValue={item.accessibilityValue}
                destructive={item.destructive}
                disabled={item.disabled}
                icon={item.icon}
                key={item.id}
                label={item.label}
                onPress={item.onPress}
                testID={item.testID}
                trailing={item.trailing}
                variant="compact"
              />
            ))}
          </View>
        ))}
      </View>
    </AnchoredMenuSurface>
  );
}

function PopoverMenuHeader({
  accessibilityLabel,
  children,
  onPress,
  testID,
}: {
  accessibilityLabel?: string;
  children: ReactNode;
  onPress?: () => void;
  testID?: string;
}) {
  const { close, isOpen, shouldUseNativePresses } = useMenuInteraction();
  if (!onPress) {
    return <View className="rounded-xl border-continuous px-3 py-2">{children}</View>;
  }

  const handlePress = () => {
    if (isOpen) close(onPress);
  };

  if (shouldUseNativePresses) {
    return (
      <GesturePressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        onPress={handlePress}
        testID={testID}
      >
        {({ pressed }) => (
          <View
            className={cn(
              'rounded-xl border-continuous px-3 py-2',
              pressed && 'bg-secondary-active',
            )}
          >
            {children}
          </View>
        )}
      </GesturePressable>
    );
  }

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      className="rounded-xl border-continuous px-3 py-2 active:bg-secondary-active"
      onPress={handlePress}
      testID={testID}
    >
      {children}
    </Pressable>
  );
}
