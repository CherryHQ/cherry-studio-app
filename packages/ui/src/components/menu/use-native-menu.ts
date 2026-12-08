import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { callback, getHostComponent } from 'react-native-nitro-modules';

import type { MenuIcon, MenuItem } from './menu.types';
import type {
  CherryMenuView,
  CherryMenuViewMethods,
  CherryMenuViewProps,
  NativeMenuCheckedState,
  NativeMenuIcon,
  NativeMenuItem,
} from './specs/cherry-menu-view.nitro';

const getViewConfig = () =>
  require('../../../nitrogen/generated/shared/json/CherryMenuViewConfig.json');

export const NativeCherryMenuView = getHostComponent<CherryMenuViewProps, CherryMenuViewMethods>(
  'CherryMenuView',
  getViewConfig,
);

export type NativeCherryMenuRef = CherryMenuView;

function getCheckedState(checked: boolean | undefined): NativeMenuCheckedState {
  if (checked === undefined) {
    return 'none';
  }

  return checked ? 'on' : 'off';
}

function getIcon(icon: MenuIcon | undefined): NativeMenuIcon {
  return icon ?? 'none';
}

/** Projects public menu items onto native view props and routes action ids back. */
export function useNativeMenu(items: readonly MenuItem[]) {
  const actionsRef = useRef<Map<string, MenuItem['onPress']> | null>(null);
  useLayoutEffect(() => {
    actionsRef.current = new Map(items.map((item) => [item.id, item.onPress]));
  }, [items]);

  const nativeItems = useMemo<NativeMenuItem[]>(
    () =>
      items.map((item) => ({
        group: item.group ?? '',
        checked: getCheckedState(item.checked),
        destructive: item.destructive ?? false,
        disabled: item.disabled ?? false,
        icon: getIcon(item.icon),
        id: item.id,
        label: item.label,
      })),
    [items],
  );
  const handleAction = useCallback((id: string) => {
    actionsRef.current?.get(id)?.();
  }, []);
  // eslint-disable-next-line react-hooks/refs -- Nitro wraps the handler without invoking it.
  const onAction = useMemo(() => callback(handleAction), [handleAction]);

  return { nativeItems, onAction };
}
