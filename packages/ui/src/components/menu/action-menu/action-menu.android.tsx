import {
  type ButtonHitSlopSize,
  type ButtonTouchTarget,
  resolveButtonHitSlop,
} from '@ui/components/button/button-hit-slop';
import { type ReactElement, type ReactNode, useRef } from 'react';
import type { PressableProps, ViewInstance, ViewProps } from 'react-native';

import { AnchoredTrigger } from '../anchored-trigger';
import { MenuContent } from '../menu-content';
import type { ActionMenuProps } from '../menu.types';
import { useMenuState } from '../use-menu-state';

/** Tap menus share the add menu's panel while keeping their own trigger artwork. */
export function ActionMenu(props: ActionMenuProps) {
  if (props.items.length === 0) {
    return props.children;
  }

  return <ActionMenuTrigger {...props} />;
}

function ActionMenuTrigger({ actionTiming, children, items }: ActionMenuProps) {
  const triggerRef = useRef<ViewInstance>(null);
  const { anchor, close, finishClose, isOpen, open } = useMenuState(triggerRef, actionTiming);
  const child = children as ReactElement<
    ViewProps & {
      children?: ReactNode;
      disabled?: boolean;
      hitSlop?: PressableProps['hitSlop'];
      icon?: ReactElement;
      size?: ButtonHitSlopSize;
      touchTarget?: ButtonTouchTarget;
    }
  >;
  const isDisabled = Boolean(
    child.props.disabled ||
    child.props.accessibilityState?.disabled ||
    child.props.pointerEvents === 'none',
  );
  const triggerHitSlop = resolveButtonHitSlop({
    children: child.props.children,
    hitSlop: child.props.hitSlop,
    icon: child.props.icon,
    size: child.props.size,
    touchTarget: child.props.touchTarget,
  });

  return (
    <>
      <AnchoredTrigger
        accessibilityLabel={child.props.accessibilityLabel}
        accessibilityState={child.props.accessibilityState}
        accessibilityValue={child.props.accessibilityValue}
        disabled={isDisabled}
        hitSlop={triggerHitSlop}
        isOpen={isOpen}
        onOpen={open}
        onStartShouldSetResponderCapture={child.props.onStartShouldSetResponderCapture}
        triggerRef={triggerRef}
      >
        {children}
      </AnchoredTrigger>
      {anchor ? (
        <MenuContent
          anchor={anchor}
          isOpen={isOpen}
          items={items}
          onClose={close}
          onClosed={finishClose}
        />
      ) : null}
    </>
  );
}
