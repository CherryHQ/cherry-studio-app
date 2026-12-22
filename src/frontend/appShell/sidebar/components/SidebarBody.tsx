import ClockIcon from '@cherrystudio/app-icons/icons/clock';
import { Drawer, type RenderDrawerViewport } from '@cherrystudio/ui/components';
import { type ComponentProps, memo, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useChatHeaderHeight } from '@/frontend/appShell/layout';
import { useChatSource } from '@/frontend/appShell/navigation/chat';
import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';

import { useSidebarActions } from '../context';
import { useSidebarDestination } from '../hooks/useSidebarDestination';
import { useSidebarSelection, useSidebarSelectionSnapshot } from '../SidebarSelectionProvider';
import { SidebarRecents } from './SidebarRecents';

type RegisterEndReachedHandler = (handler?: () => void) => void;

/**
 * The sidebar's only scroller: nav rows and the recent sessions scroll together
 * under the floating header and footer, which is why the content padding clears
 * both. `ScrollShadow` and the header gradient dissolve rows into the sidebar
 * surface at the top.
 */
export const SidebarBody = memo(function SidebarBody({
  dockHeight,
  photo,
}: {
  dockHeight: number;
  photo?: ComponentProps<typeof Drawer.Body>['photo'];
}) {
  const headerHeight = useChatHeaderHeight();
  const layout = useOptionalNavigationShellLayout();
  const isSelecting = useSidebarSelectionSnapshot((state) => state.isSelecting);
  const endReachedHandlerRef = useRef<(() => void) | undefined>(undefined);
  const registerEndReachedHandler = useCallback<RegisterEndReachedHandler>((handler) => {
    endReachedHandlerRef.current = handler;
  }, []);
  const handleEndReached = useCallback(() => endReachedHandlerRef.current?.(), []);
  const { source, remoteTarget } = useChatSource();
  const isWideRail = layout?.shellMode === 'wide-rail';
  const hasFooterInWide = source !== 'remote' || Boolean(remoteTarget.connectionId);
  const footerHiddenInWide = isWideRail && !isSelecting && !hasFooterInWide;

  return (
    <Drawer.Body
      photo={photo}
      headerHeight={headerHeight}
      dockHeight={footerHiddenInWide ? undefined : dockHeight}
      onEndReached={handleEndReached}
    >
      {(renderViewport) => (
        <SidebarBodyContent
          registerEndReachedHandler={registerEndReachedHandler}
          renderViewport={renderViewport}
        />
      )}
    </Drawer.Body>
  );
});

function SidebarRemoteTasksNavigationRow({
  disabled,
  onPress,
  progress,
}: {
  disabled: boolean;
  onPress: () => void;
  progress: ReturnType<typeof useSidebarSelection>['progress'];
}) {
  const { t } = useTranslation();
  const isSelected = useSidebarDestination() === 'scheduled-tasks';
  return (
    <Drawer.Navigation
      progress={progress}
      icon={ClockIcon}
      label={t('remoteTasks.title')}
      onPress={onPress}
      testID="sidebar-scheduled-tasks"
      disabled={disabled}
      isSelected={isSelected}
    />
  );
}

function SidebarBodyContent({
  registerEndReachedHandler,
  renderViewport,
}: {
  registerEndReachedHandler: RegisterEndReachedHandler;
  renderViewport: RenderDrawerViewport;
}) {
  const { openScheduledTasks } = useSidebarActions('SidebarBody');
  const { source } = useChatSource();
  const { progress } = useSidebarSelection();
  const disabled = useSidebarSelectionSnapshot((state) => state.isSelecting || state.isDeleting);
  const navigationRow =
    source === 'remote' ? (
      <SidebarRemoteTasksNavigationRow
        disabled={disabled}
        onPress={openScheduledTasks}
        progress={progress}
      />
    ) : null;

  return (
    <SidebarRecents
      navigationRow={navigationRow}
      registerEndReachedHandler={registerEndReachedHandler}
      renderViewport={renderViewport}
    />
  );
}
