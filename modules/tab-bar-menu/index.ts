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

export type TabBarScrollEdgeEffect = 'automatic' | 'hard' | 'soft' | 'hidden';

export type TabBarScrollBindingProps = {
  bindingKey?: string;
  edgeEffect?: TabBarScrollEdgeEffect;
  enabled?: boolean;
};

type NativeTabBarScrollBindingProps = {
  bindingKey?: string;
  edgeEffect?: TabBarScrollEdgeEffect;
  enabled?: boolean;
  pointerEvents: 'none';
  style: typeof styles.anchor;
};

export type TabBarStateChangeEvent = {
  minimized: boolean;
  orbLeadingExtent: number;
  orbCenterFromBottom: number;
  orbHeight: number;
};

export type TabBarStateObserverProps = {
  enabled?: boolean;
  outerBottomInset: number;
  onStateChange: (event: TabBarStateChangeEvent) => void;
};

type NativeTabBarStateObserverProps = {
  enabled?: boolean;
  outerBottomInset: number;
  onStateChange?: (event: NativeSyntheticEvent<TabBarStateChangeEvent>) => void;
  pointerEvents: 'none';
  style: typeof StyleSheet.absoluteFill;
};

const NativeTabBarMenuAnchor: ComponentType<NativeTabBarMenuAnchorProps> | null = (() => {
  try {
    return requireNativeView<NativeTabBarMenuAnchorProps>('TabBarMenu');
  } catch {
    return null;
  }
})();

const NativeTabBarScrollBinding: ComponentType<NativeTabBarScrollBindingProps> | null = (() => {
  try {
    return requireNativeView<NativeTabBarScrollBindingProps>(
      'TabBarMenu',
      'TabBarScrollBindingView',
    );
  } catch {
    return null;
  }
})();

const NativeTabBarStateObserver: ComponentType<NativeTabBarStateObserverProps> | null = (() => {
  try {
    return requireNativeView<NativeTabBarStateObserverProps>(
      'TabBarMenu',
      'TabBarStateObserverView',
    );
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

/**
 * Binds the container's primary vertical `UIScrollView` to its enclosing `UIViewController`
 * via `setContentScrollView(_:for:)` and configures iOS 26 `UIScrollEdgeEffect`.
 */
export const TabBarScrollBindingView: ComponentType<TabBarScrollBindingProps> | null = (() => {
  if (NativeTabBarScrollBinding === null) {
    return null;
  }
  const NativeView = NativeTabBarScrollBinding;
  return ({ bindingKey = '', edgeEffect = 'soft', enabled = true }: TabBarScrollBindingProps) =>
    createElement(NativeView, {
      bindingKey,
      edgeEffect,
      enabled,
      pointerEvents: 'none',
      style: styles.anchor,
    });
})();

/**
 * Observes the enclosing `UITabBarController`'s `UITabBar` layout and reports scroll-minimized
 * orb geometry on iOS 26+. Resolves to `null` when unavailable.
 */
export const TabBarStateObserverView: ComponentType<TabBarStateObserverProps> | null = (() => {
  if (NativeTabBarStateObserver === null) {
    return null;
  }
  const NativeView = NativeTabBarStateObserver;
  return ({ enabled = true, onStateChange, outerBottomInset }: TabBarStateObserverProps) =>
    createElement(NativeView, {
      enabled,
      onStateChange: (event: NativeSyntheticEvent<TabBarStateChangeEvent>) =>
        onStateChange(event.nativeEvent),
      outerBottomInset,
      pointerEvents: 'none',
      style: StyleSheet.absoluteFill,
    });
})();
