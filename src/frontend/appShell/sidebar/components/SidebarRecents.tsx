import {
  Drawer,
  type RenderDrawerViewport,
  ContentState,
  type MenuItem,
  useToast,
  Typography,
} from '@cherrystudio/ui/components';
import { useLoadingFeedback } from '@cherrystudio/ui/utils';
import { memo, type ReactNode, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { ConversationSourceBoundary } from '@/frontend/appShell/conversation';
import { TeamCatalogOverlayProvider } from '@/frontend/appShell/conversation/team';
import { useChatSource } from '@/frontend/appShell/navigation/chat';

import { useSidebarPresence } from '../hooks/useSidebarPresence';
import { useSidebarSelection, useSidebarSelectionSnapshot } from '../SidebarSelectionProvider';
import { SidebarConversationList } from './SidebarConversationList';
import { SidebarDesktopSource } from './SidebarDesktopSource';

type SidebarRecentsProps = {
  navigationRow: ReactNode;
  renderViewport: RenderDrawerViewport;
  registerEndReachedHandler: (handler?: () => void) => void;
};

function SidebarTeamCatalogOverlay({
  loadSessions,
  children,
}: {
  loadSessions: boolean;
  children: ReactNode;
}) {
  const visible = useSidebarPresence() !== 'closed';
  return (
    <TeamCatalogOverlayProvider enabled={visible} loadSessions={loadSessions}>
      {children}
    </TeamCatalogOverlayProvider>
  );
}

const RemoteSidebarList = memo(function RemoteSidebarList({
  mode,
  navigationRow,
  registerEndReachedHandler,
  remoteRecentsHeader,
  renderViewport,
  showLoading,
}: {
  mode: 'sessions' | 'agents';
  navigationRow: ReactNode;
  registerEndReachedHandler: (handler?: () => void) => void;
  remoteRecentsHeader: ReactNode;
  renderViewport: RenderDrawerViewport;
  showLoading: boolean;
}) {
  const header = useMemo(
    () => (
      <>
        {navigationRow}
        {remoteRecentsHeader}
      </>
    ),
    [navigationRow, remoteRecentsHeader],
  );
  return (
    <SidebarConversationList
      mode={mode}
      showLoading={showLoading}
      registerEndReachedHandler={registerEndReachedHandler}
      header={header}
      renderViewport={renderViewport}
    />
  );
});

export const SidebarRecents = memo(function SidebarRecents({
  navigationRow,
  registerEndReachedHandler,
  renderViewport,
}: SidebarRecentsProps) {
  const { t } = useTranslation();
  const { source, remoteTarget, viewMode: mode, setViewMode: setMode } = useChatSource();
  const { toast } = useToast();
  const isSelecting = useSidebarSelectionSnapshot((state) => state.isSelecting);
  const isDeleting = useSidebarSelectionSnapshot((state) => state.isDeleting);
  const loadingKey = `${source === 'remote' ? (remoteTarget.connectionId ?? '') : 'phone'}:${mode}`;
  const loadingFeedback = useLoadingFeedback(loadingKey);
  const showLoading = source === 'local' || loadingFeedback;
  const isSessionMode = mode === 'sessions';
  const modeLabel = t(isSessionMode ? 'navigation.sessions' : 'navigation.agents');
  const handleModeChange = useCallback(
    (nextMode: 'sessions' | 'agents') => {
      void setMode(nextMode).catch(() => {
        toast.show({ label: t('settings.privacy.saveFailed'), variant: 'danger' });
      });
    },
    [setMode, t, toast],
  );
  const menuItems = useMemo<readonly MenuItem[]>(
    () => [
      {
        checked: isSessionMode,
        group: 'view',
        id: 'show-sessions',
        label: t('navigation.sessions'),
        onPress: () => handleModeChange('sessions'),
      },
      {
        checked: !isSessionMode,
        group: 'view',
        id: 'show-agents',
        label: t('navigation.agents'),
        onPress: () => handleModeChange('agents'),
      },
    ],
    [handleModeChange, isSessionMode, t],
  );

  const header = useMemo(
    () => (
      <Drawer.Mode
        label={modeLabel}
        items={menuItems}
        disabled={isSelecting || isDeleting}
        accessibilityLabel={t('navigation.chooseSidebarView')}
        testID="sidebar-recents-mode-toggle"
      />
    ),
    [isDeleting, isSelecting, menuItems, modeLabel, t],
  );
  // The whole break below the navigation rows, which add no trailing space of their own.
  const recentsHeader = useMemo(
    () => <Drawer.Heading>{isSelecting ? <SidebarSelectionHeader /> : header}</Drawer.Heading>,
    [header, isSelecting],
  );
  const localListHeader = useMemo(
    () => (
      <>
        {navigationRow}
        {recentsHeader}
      </>
    ),
    [navigationRow, recentsHeader],
  );
  if (source === 'remote')
    return (
      <SidebarDesktopSource
        header={header}
        navigationRow={navigationRow}
        renderViewport={renderViewport}
        showLoading={showLoading}
      >
        {(remoteRecentsHeader: ReactNode) => (
          <RemoteSidebarList
            mode={mode}
            showLoading={showLoading}
            registerEndReachedHandler={registerEndReachedHandler}
            navigationRow={navigationRow}
            remoteRecentsHeader={remoteRecentsHeader}
            renderViewport={renderViewport}
          />
        )}
      </SidebarDesktopSource>
    );

  return (
    <ConversationSourceBoundary
      source={{ kind: 'local' }}
      fallback={(state) =>
        renderViewport(
          <>
            {recentsHeader}
            {state === 'loading' ? (
              showLoading ? (
                <Drawer.Inset role="loading">
                  <ContentState.Loading title={t('session.list.loading')} />
                </Drawer.Inset>
              ) : null
            ) : (
              <Drawer.Inset role="state">
                <ContentState.Error title={t('session.list.loadFailed')} />
              </Drawer.Inset>
            )}
          </>,
        )
      }
    >
      <SidebarTeamCatalogOverlay loadSessions={mode === 'sessions'}>
        <SidebarConversationList
          mode={mode}
          showLoading={showLoading}
          registerEndReachedHandler={registerEndReachedHandler}
          header={localListHeader}
          renderViewport={renderViewport}
        />
      </SidebarTeamCatalogOverlay>
    </ConversationSourceBoundary>
  );
});

function SidebarSelectionHeader() {
  const { t } = useTranslation();
  const selection = useSidebarSelection();
  const selectedCount = useSidebarSelectionSnapshot((state) => state.selectedIds.size);
  const isDeleting = useSidebarSelectionSnapshot((state) => state.isDeleting);
  const allSelected = useSidebarSelectionSnapshot(() => selection.allSelected());
  const selectableCount = useSidebarSelectionSnapshot(() => selection.shownIds().length);
  const disabled = isDeleting || !selectableCount;

  return (
    <>
      <Typography.Description fit="remaining" accessibilityLiveRegion="polite">
        {t('common.selection.count', { count: selectedCount })}
      </Typography.Description>
      <Drawer.Button
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={selection.toggleAll}
        variant="selection"
        testID="sidebar-select-all"
      >
        <Drawer.Caption role="selection">
          {t(allSelected ? 'common.selection.deselectAll' : 'common.selection.selectAll')}
        </Drawer.Caption>
      </Drawer.Button>
    </>
  );
}
