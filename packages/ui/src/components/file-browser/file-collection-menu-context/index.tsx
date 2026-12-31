import { type AndroidLongPressConfig, AndroidLongPressConfigProbe } from '@ui/components/menu';
import { MenuContent } from '@ui/components/menu/menu-content';
import type { MenuAnchor, MenuItem } from '@ui/components/menu/menu.types';
import { useMenuState } from '@ui/components/menu/use-menu-state';
import {
  createContext,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform, type ViewInstance } from 'react-native';

export type OpenHostedMenu = (
  targetKey: string,
  anchor: MenuAnchor,
  trigger?: ViewInstance | null,
) => void;

export type FileCollectionMenuContextValue = {
  close: (afterClose?: () => void) => void;
  longPressConfig: AndroidLongPressConfig | null;
  open: OpenHostedMenu;
  resolveItems: (targetKey: string) => readonly MenuItem[];
};

export const FileCollectionMenuContext = createContext<FileCollectionMenuContextValue | null>(null);

export type FileCollectionMenuHostProps = {
  children: ReactNode;
  dismissKey?: string;
  resolveItems: (targetKey: string) => readonly MenuItem[];
};

type ActiveMenuTarget = {
  anchor: MenuAnchor;
  key: string;
};

const EMPTY_MENU_ITEMS: readonly MenuItem[] = [];

/**
 * Single list-level menu host so Android file rows do not each mount
 * `ContextMenu`, `ActionMenu`, `NativeCherryMenuView`, or `useMenuState`.
 *
 * Stores only the stable `targetKey` and resolves menu items live from the
 * host's latest `resolveItems`, while mounting one hidden Android probe to
 * read system `ViewConfiguration` long-press metrics.
 */
export function FileCollectionMenuHost({
  children,
  dismissKey,
  resolveItems,
}: FileCollectionMenuHostProps) {
  const triggerRef = useRef<ViewInstance | null>(null);
  const { anchor, close, finishClose, isOpen, open } = useMenuState(triggerRef);
  const [activeTarget, setActiveTarget] = useState<ActiveMenuTarget | null>(null);
  const [longPressConfig, setLongPressConfig] = useState<AndroidLongPressConfig | null>(null);
  const previousDismissKeyRef = useRef(dismissKey);
  const resolveItemsRef = useRef(resolveItems);
  useLayoutEffect(() => {
    resolveItemsRef.current = resolveItems;
  }, [resolveItems]);

  const handleMeasureLongPress = useCallback((nextConfig: AndroidLongPressConfig) => {
    setLongPressConfig((current) =>
      current &&
      current.maxDistance === nextConfig.maxDistance &&
      current.minDuration === nextConfig.minDuration
        ? current
        : nextConfig,
    );
  }, []);

  const resolveLatestItems = useCallback(
    (targetKey: string) => resolveItemsRef.current(targetKey),
    [],
  );

  const openMenu = useCallback<OpenHostedMenu>(
    (targetKey, nextAnchor, trigger) => {
      if (resolveItemsRef.current(targetKey).length === 0) {
        return;
      }
      triggerRef.current = trigger ?? null;
      setActiveTarget({ anchor: nextAnchor, key: targetKey });
      open(nextAnchor);
    },
    [open],
  );

  const handleClosed = useCallback(() => {
    finishClose();
    setActiveTarget((current) => (current?.anchor === anchor ? null : current));
  }, [anchor, finishClose]);

  useEffect(() => {
    if (previousDismissKeyRef.current !== dismissKey) {
      previousDismissKeyRef.current = dismissKey;
      close();
    }
  }, [close, dismissKey]);

  const resolvedItems =
    anchor && activeTarget && activeTarget.anchor === anchor
      ? resolveItems(activeTarget.key)
      : EMPTY_MENU_ITEMS;

  useEffect(() => {
    if (anchor && activeTarget && activeTarget.anchor === anchor && resolvedItems.length === 0) {
      close();
      finishClose();
    }
  }, [activeTarget, anchor, close, finishClose, resolvedItems.length]);

  const contextValue = useMemo<FileCollectionMenuContextValue>(
    () => ({
      close,
      longPressConfig,
      open: openMenu,
      resolveItems: resolveLatestItems,
    }),
    [close, longPressConfig, openMenu, resolveLatestItems],
  );

  return (
    <FileCollectionMenuContext value={contextValue}>
      {Platform.OS === 'android' ? (
        <AndroidLongPressConfigProbe onMeasure={handleMeasureLongPress} />
      ) : null}
      {children}
      {anchor && resolvedItems.length > 0 ? (
        <MenuContent
          anchor={anchor}
          isOpen={isOpen}
          items={resolvedItems}
          onClose={close}
          onClosed={handleClosed}
        />
      ) : null}
    </FileCollectionMenuContext>
  );
}
