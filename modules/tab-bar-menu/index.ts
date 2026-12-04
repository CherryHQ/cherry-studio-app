import { requireNativeView } from 'expo';
import { createElement, type ComponentType } from 'react';
import { StyleSheet, type NativeSyntheticEvent } from 'react-native';

export type TabBarMenuAction = {
  destructive?: boolean;
  id: string;
  title: string;
};

export type TabBarMenuItem = {
  actions: readonly TabBarMenuAction[];
  screenKey: string;
};

export type TabBarMenuActionEvent = {
  actionId: string;
  screenKey: string;
};

export type TabBarMenuAnchorProps = {
  enabled?: boolean;
  items: readonly TabBarMenuItem[];
  onAction: (event: TabBarMenuActionEvent) => void;
};

type NativeTabBarMenuAnchorProps = {
  enabled?: boolean;
  items: readonly TabBarMenuItem[];
  onAction?: (event: NativeSyntheticEvent<TabBarMenuActionEvent>) => void;
  pointerEvents: 'none';
  style: typeof styles.anchor;
};

const styles = StyleSheet.create({
  anchor: {
    height: 0,
    left: 0,
    position: 'absolute',
    top: 0,
    width: 0,
  },
});

const NativeTabBarMenuAnchor: ComponentType<NativeTabBarMenuAnchorProps> | null = (() => {
  try {
    return requireNativeView<NativeTabBarMenuAnchorProps>('TabBarMenu');
  } catch {
    return null;
  }
})();

/**
 * Attaches a native UIKit context menu to the enclosing `UITabBarController`'s tab bar.
 * Resolves to `null` on non-iOS platforms or clients built without the `TabBarMenu` pod.
 */
export const TabBarMenuAnchorView: ComponentType<TabBarMenuAnchorProps> | null = (() => {
  if (NativeTabBarMenuAnchor === null) {
    return null;
  }
  const NativeView = NativeTabBarMenuAnchor;
  return ({ enabled = true, items, onAction }: TabBarMenuAnchorProps) =>
    createElement(NativeView, {
      enabled,
      items,
      onAction: (event: NativeSyntheticEvent<TabBarMenuActionEvent>) => onAction(event.nativeEvent),
      pointerEvents: 'none',
      style: styles.anchor,
    });
})();
