import CheckIcon from '@cherrystudio/app-icons/icons/check';
import GitForkIcon from '@cherrystudio/app-icons/icons/git-fork';
import { Fragment } from 'react';
import { View } from 'react-native';

import { cn } from '../../../utils/cn';
import { AnchoredMenuSurface } from '../anchored-menu-surface';
import type { MenuInteractionValue } from '../menu-interaction';
import { MenuRow } from '../menu-row';
import type { MenuAnchor, MenuItem } from '../menu.types';

/** Trigger placement and dismissal around the composer's shared menu panel. */
export function MenuContent({
  anchor,
  isOpen,
  items,
  onClose,
  onClosed,
}: {
  anchor: MenuAnchor;
  isOpen: boolean;
  items: readonly MenuItem[];
  onClose: MenuInteractionValue['close'];
  onClosed: () => void;
}) {
  return (
    <AnchoredMenuSurface
      anchor={anchor}
      isOpen={isOpen}
      onClose={onClose}
      onClosed={onClosed}
      preferredWidth={208}
    >
      {items.map((item, index) => (
        <Fragment key={item.id}>
          {index > 0 && item.group !== items[index - 1]?.group ? (
            <View className="mx-3 my-1 h-px bg-border" />
          ) : null}
          <MenuRow
            accessibilityRole={item.checked === undefined ? 'menuitem' : 'checkbox'}
            accessibilityState={{ checked: item.checked }}
            destructive={item.destructive}
            disabled={item.disabled}
            label={item.label}
            onPress={item.onPress}
            icon={
              item.icon === 'branch' ? (
                <GitForkIcon
                  className={cn(
                    'size-5',
                    item.destructive ? 'text-destructive' : 'text-foreground',
                  )}
                />
              ) : undefined
            }
            trailing={
              item.checked !== undefined ? (
                <View accessible={false} className="size-5">
                  {item.checked ? <CheckIcon className="size-5 text-foreground" /> : null}
                </View>
              ) : undefined
            }
          />
        </Fragment>
      ))}
    </AnchoredMenuSurface>
  );
}
