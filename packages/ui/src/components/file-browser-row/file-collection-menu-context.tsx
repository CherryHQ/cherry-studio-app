import {
  createContext,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ViewInstance } from 'react-native';

import { MenuContent } from '../menu/menu-content';
import type { MenuAnchor, MenuItem } from '../menu/menu.types';
import { useMenuState } from '../menu/use-menu-state';

export type OpenHostedMenu = (
  resolveItems: () => readonly MenuItem[],
  anchor: MenuAnchor,
  trigger?: ViewInstance | null,
) => void;

export type FileCollectionMenuContextValue = {
  close: () => void;
  open: OpenHostedMenu;
};

export const FileCollectionMenuContext = createContext<FileCollectionMenuContextValue | null>(null);

type ActiveMenuResolver = {
  resolveItems: () => readonly MenuItem[];
};

const EMPTY_MENU_ITEMS: readonly MenuItem[] = [];

/**
 * Single list-level menu host so Android file rows do not each mount
 * `ContextMenu`, `ActionMenu`, `NativeCherryMenuView`, or `useMenuState`.
 */
export function FileCollectionMenuHost({
  children,
  dismissKey,
}: {
  children: ReactNode;
  dismissKey?: string;
}) {
  const triggerRef = useRef<ViewInstance | null>(null);
  const isOpenRef = useRef(false);
  const { anchor, close, finishClose, isOpen, open } = useMenuState(triggerRef);
  const [activeResolver, setActiveResolver] = useState<ActiveMenuResolver | null>(null);
  const previousDismissKeyRef = useRef(dismissKey);

  const openMenu = useCallback<OpenHostedMenu>(
    (resolveItems, nextAnchor, trigger) => {
      const items = resolveItems();
      if (items.length === 0) {
        return;
      }
      triggerRef.current = trigger ?? null;
      isOpenRef.current = true;
      setActiveResolver({ resolveItems });
      open(nextAnchor);
    },
    [open],
  );

  const closeMenu = useCallback(() => {
    isOpenRef.current = false;
    close();
  }, [close]);

  const handleClosed = useCallback(() => {
    finishClose();
    if (!isOpenRef.current) {
      setActiveResolver(null);
    }
  }, [finishClose]);

  useEffect(() => {
    if (previousDismissKeyRef.current !== dismissKey) {
      previousDismissKeyRef.current = dismissKey;
      closeMenu();
    }
  }, [closeMenu, dismissKey]);

  const resolvedItems = anchor && activeResolver ? activeResolver.resolveItems() : EMPTY_MENU_ITEMS;

  useEffect(() => {
    if (anchor && isOpen && resolvedItems.length === 0) {
      closeMenu();
    }
  }, [anchor, closeMenu, isOpen, resolvedItems.length]);

  const contextValue = useMemo<FileCollectionMenuContextValue>(
    () => ({ close: closeMenu, open: openMenu }),
    [closeMenu, openMenu],
  );

  return (
    <FileCollectionMenuContext value={contextValue}>
      {children}
      {anchor && resolvedItems.length > 0 ? (
        <MenuContent
          anchor={anchor}
          isOpen={isOpen}
          items={resolvedItems}
          onClose={closeMenu}
          onClosed={handleClosed}
        />
      ) : null}
    </FileCollectionMenuContext>
  );
}
