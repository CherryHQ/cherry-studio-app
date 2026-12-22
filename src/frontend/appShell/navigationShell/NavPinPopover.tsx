import { NavigationDock } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import { canPinTab, resolveDockPopoverActions } from './dockTabs';
import {
  type NavPinPopoverState,
  useNavigationShell,
  useNavigationShellActions,
  useNavigationShellInteraction,
} from './state';

/** Floating capsule action bar shown after a 350ms long-press on 「更多」 cards or dock middle tabs. */
export function NavPinPopover() {
  const { popover } = useNavigationShellInteraction();
  if (!popover) return null;
  return <NavPinPopoverContent popover={popover} />;
}

function NavPinPopoverContent({ popover }: { popover: NavPinPopoverState }) {
  const { t } = useTranslation();
  const { pinnedTabs } = useNavigationShell();
  const { closePinPopover, pinTabToDock, reorderMiddleTab, unpinTabFromDock } =
    useNavigationShellActions();

  const anchor = { target: popover, closeLabel: t('common.close'), onClose: closePinPopover };
  if (popover.source === 'more') {
    return (
      <NavigationDock.Menu
        {...anchor}
        pin={{
          label: t('navigation.pinToDock'),
          muted: !canPinTab(pinnedTabs, popover.id),
          onPress: () => pinTabToDock(popover.id),
        }}
      />
    );
  }
  const { canMoveLeft, canMoveRight, canUnpin, currentIndex } = resolveDockPopoverActions(
    pinnedTabs,
    popover.id,
  );
  return (
    <NavigationDock.Menu
      {...anchor}
      moveLeft={
        canMoveLeft
          ? {
              label: t('navigation.moveLeft'),
              onPress: () => reorderMiddleTab(popover.id, currentIndex - 1),
            }
          : undefined
      }
      moveRight={
        canMoveRight
          ? {
              label: t('navigation.moveRight'),
              onPress: () => reorderMiddleTab(popover.id, currentIndex + 1),
            }
          : undefined
      }
      unpin={
        canUnpin
          ? { label: t('navigation.unpinFromDock'), onPress: () => unpinTabFromDock(popover.id) }
          : undefined
      }
    />
  );
}
