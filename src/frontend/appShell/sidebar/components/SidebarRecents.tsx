import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import { ActionMenu, ContentState, type MenuItem, useToast } from '@cherrystudio/ui/components';
import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { Pressable } from 'react-native-gesture-handler';
import { useResolveClassNames } from 'uniwind';

import { ConversationSourceBoundary } from '@/frontend/appShell/conversation';
import { TeamCatalogOverlayProvider } from '@/frontend/appShell/conversation/team';
import { useChatSource } from '@/frontend/appShell/navigation/chat';

import { useSidebarPresence } from '../hooks/useSidebarPresence';
import { useSidebarSelection, useSidebarSelectionSnapshot } from '../SidebarSelectionProvider';
import type { RenderSidebarViewport } from './SidebarBranchScrollView';
import { SidebarConversationList } from './SidebarConversationList';
import { SidebarDesktopSource } from './SidebarDesktopSource';

type SidebarRecentsProps = {
  navigationRow: ReactNode;
  renderViewport: RenderSidebarViewport;
  registerEndReachedHandler: (handler?: () => void) => void;
};

export function SidebarRecents({
  navigationRow,
  registerEndReachedHandler,
  renderViewport,
}: SidebarRecentsProps) {
  const { t } = useTranslation();
  const { source, remoteTarget, viewMode: mode, setViewMode: setMode } = useChatSource();
  const { toast } = useToast();
  const visible = useSidebarPresence() !== 'closed';
  const isSelecting = useSidebarSelectionSnapshot((state) => state.isSelecting);
  const isDeleting = useSidebarSelectionSnapshot((state) => state.isDeleting);
  const loadingKey = `${source === 'remote' ? (remoteTarget.connectionId ?? '') : 'phone'}:${mode}`;
  const [loadingFeedback, setLoadingFeedback] = useState<string>();
  useEffect(() => {
    const timer = setTimeout(() => setLoadingFeedback(loadingKey), 200);
    return () => clearTimeout(timer);
  }, [loadingKey]);
  const showLoading = source === 'local' || loadingFeedback === loadingKey;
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

  const modeTrigger = (
    <View
      accessibilityLabel={t('navigation.chooseSidebarView')}
      accessibilityRole="button"
      accessibilityState={{ disabled: isSelecting || isDeleting }}
      className="min-h-10 flex-row items-center gap-1.5"
      testID="sidebar-recents-mode-toggle"
    >
      <Text className="text-muted-foreground text-sm">{modeLabel}</Text>
      <ChevronDownIcon className="size-4 text-muted-foreground" />
    </View>
  );
  const header =
    isSelecting || isDeleting ? (
      modeTrigger
    ) : (
      <ActionMenu items={menuItems}>{modeTrigger}</ActionMenu>
    );
  const content = (recentsHeader: ReactNode) => (
    <SidebarConversationList
      mode={mode}
      showLoading={showLoading}
      registerEndReachedHandler={registerEndReachedHandler}
      header={
        <>
          {navigationRow}
          {recentsHeader}
        </>
      }
      renderViewport={renderViewport}
    />
  );
  if (source === 'remote')
    return (
      <SidebarDesktopSource
        header={header}
        navigationRow={navigationRow}
        renderViewport={renderViewport}
        showLoading={showLoading}
      >
        {content}
      </SidebarDesktopSource>
    );

  // The whole break below the navigation rows, which add no trailing space of their own.
  const recentsHeader = (
    <View className="flex-row items-center justify-between gap-2 px-5 pt-2 pb-1">
      {isSelecting ? <SidebarSelectionHeader /> : header}
    </View>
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
                <View className="py-4">
                  <ContentState.Loading title={t('session.list.loading')} />
                </View>
              ) : null
            ) : (
              <View className="px-5 py-4">
                <ContentState.Error title={t('session.list.loadFailed')} />
              </View>
            )}
          </>,
        )
      }
    >
      <TeamCatalogOverlayProvider enabled={visible} loadSessions={mode === 'sessions'}>
        {content(recentsHeader)}
      </TeamCatalogOverlayProvider>
    </ConversationSourceBoundary>
  );
}

function SidebarSelectionHeader() {
  const buttonStyle = useResolveClassNames('min-h-11 max-w-[60%] justify-center');
  const { t } = useTranslation();
  const selection = useSidebarSelection();
  const selectedCount = useSidebarSelectionSnapshot((state) => state.selectedIds.size);
  const isDeleting = useSidebarSelectionSnapshot((state) => state.isDeleting);
  const allSelected = useSidebarSelectionSnapshot(() => selection.allSelected());
  const selectableCount = useSidebarSelectionSnapshot(() => selection.shownIds().length);
  const disabled = isDeleting || !selectableCount;

  return (
    <>
      <Text
        className="min-w-0 flex-1 text-muted-foreground text-sm"
        accessibilityLiveRegion="polite"
      >
        {t('common.selection.count', { count: selectedCount })}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        hitSlop={4}
        onPress={selection.toggleAll}
        style={({ pressed }) => ({
          ...buttonStyle,
          opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
        })}
        testID="sidebar-select-all"
      >
        <Text className="text-right text-sidebar-foreground text-sm">
          {t(allSelected ? 'common.selection.deselectAll' : 'common.selection.selectAll')}
        </Text>
      </Pressable>
    </>
  );
}
