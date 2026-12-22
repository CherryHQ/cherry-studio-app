import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import PinIcon from '@cherrystudio/app-icons/icons/pin';
import PinOffIcon from '@cherrystudio/app-icons/icons/pin-off';
import { type ComponentType, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dimensions, type ScaledSize } from 'react-native';

import { cn } from '../../utils';
import { AnchoredMenuSurface } from '../menu/anchored-menu-surface';
import { MenuRow } from '../menu/menu-row';
import type { MenuAnchor } from '../menu/menu.types';

type MenuAction = { label: string; onPress: () => void };
type DockMenuEntry = {
  action: MenuAction;
  Icon: ComponentType<{ className?: string }>;
  key: 'pin' | 'move-left' | 'move-right' | 'unpin';
  muted: boolean;
};

type DockMenuProps = {
  target: { id: string; x: number; y: number };
  closeLabel: string;
  onClose: () => void;
} & (
  | { pin: MenuAction & { muted?: boolean }; moveLeft?: never; moveRight?: never; unpin?: never }
  | { pin?: never; moveLeft?: MenuAction; moveRight?: MenuAction; unpin?: MenuAction }
);

export function DockMenu({ target, onClose, pin, moveLeft, moveRight, unpin }: DockMenuProps) {
  const actions: DockMenuEntry[] = pin
    ? [{ action: pin, Icon: PinIcon, key: 'pin', muted: Boolean(pin.muted) }]
    : [
        moveLeft
          ? { action: moveLeft, Icon: ChevronLeftIcon, key: 'move-left' as const, muted: false }
          : null,
        moveRight
          ? { action: moveRight, Icon: ChevronRightIcon, key: 'move-right' as const, muted: false }
          : null,
        unpin ? { action: unpin, Icon: PinOffIcon, key: 'unpin' as const, muted: false } : null,
      ].filter((entry): entry is DockMenuEntry => entry !== null);

  if (actions.length === 0) return null;

  return <DockMenuOverlay actions={actions} onClose={onClose} target={target} />;
}

function DockMenuOverlay({
  actions,
  onClose,
  target,
}: {
  actions: readonly DockMenuEntry[];
  onClose: () => void;
  target: { id: string; x: number; y: number };
}) {
  const targetKey = `${target.id}:${target.x}:${target.y}`;
  const [openState, setOpenState] = useState({ isOpen: true, targetKey });
  if (openState.targetKey !== targetKey) {
    setOpenState({ isOpen: true, targetKey });
  }
  const isOpen = openState.isOpen;
  const pendingCloseRef = useRef<{ action?: () => void; targetKey: string } | null>(null);

  const handleClose = useCallback(
    (afterClose?: () => void) => {
      if (!isOpen) return;
      pendingCloseRef.current = { action: afterClose, targetKey };
      setOpenState({ isOpen: false, targetKey });
    },
    [isOpen, targetKey],
  );

  const handleClosed = useCallback(() => {
    const pending = pendingCloseRef.current;
    if (!pending || pending.targetKey !== targetKey) return;
    pendingCloseRef.current = null;
    try {
      pending.action?.();
    } finally {
      onClose();
    }
  }, [onClose, targetKey]);

  useEffect(() => {
    const initialWindow = Dimensions.get('window');
    const subscription = Dimensions.addEventListener(
      'change',
      ({ window }: { window: ScaledSize }) => {
        if (
          window.width !== initialWindow.width ||
          window.height !== initialWindow.height ||
          window.fontScale !== initialWindow.fontScale
        ) {
          handleClose();
        }
      },
    );
    return () => subscription.remove();
  }, [handleClose]);

  const anchor = useMemo<MenuAnchor>(
    () => ({ height: 0, pageX: target.x, pageY: target.y, width: 0 }),
    [target.x, target.y],
  );

  return (
    <AnchoredMenuSurface
      anchor={anchor}
      isOpen={isOpen}
      menuTestID="nav-pin-popover"
      onClose={handleClose}
      onClosed={handleClosed}
      preferredPlacement="above"
      preferredWidth={208}
    >
      {actions.map(({ action, Icon, key, muted }) => (
        <MenuRow
          icon={
            <Icon className={cn('size-5', muted ? 'text-muted-foreground' : 'text-foreground')} />
          }
          key={key}
          label={action.label}
          muted={muted}
          onPress={action.onPress}
          testID={`nav-popover-${key}-${target.id}`}
        />
      ))}
    </AnchoredMenuSurface>
  );
}
