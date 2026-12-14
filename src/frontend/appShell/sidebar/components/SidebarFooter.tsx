import SettingsIcon from '@cherrystudio/app-icons/icons/settings';
import TrashIcon from '@cherrystudio/app-icons/icons/trash-2';
import { Spinner, Surface } from '@cherrystudio/ui/components';
import { layoutSpacing } from '@cherrystudio/ui/layout';
import { EdgeScrim } from '@cherrystudio/ui/materials';
import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Pressable } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useResolveClassNames, useUniwind } from 'uniwind';

import {
  ConversationSourceBoundary,
  useConversationAgents,
} from '@/frontend/appShell/conversation';
import { teamSessionRef } from '@/frontend/appShell/conversation/team';
import { useChatSource, useConversationTarget } from '@/frontend/appShell/navigation/chat';
import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';
import { usePersistCache } from '@/frontend/data';
import { useAgentSession } from '@/frontend/hooks/agent';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { appSidebar } from '@/frontend/utils/constants';

import NewConversationIcon from '../../icons/NewConversationIcon';
import { useSidebarActions } from '../context';
import { useDockMetrics } from '../hooks/useDockMetrics';
import { useSidebarDestination } from '../hooks/useSidebarDestination';
import { useSidebarPresence } from '../hooks/useSidebarPresence';
import { useSidebarSelection, useSidebarSelectionSnapshot } from '../SidebarSelectionProvider';
import { getSidebarSurface } from '../sidebarSurface';
import { SidebarProfileButton } from './SidebarProfileButton';
import { SidebarSubscriptionButton } from './SidebarSubscriptionButton';

// Floats over the session list while the body owns enough bottom padding to
// keep its final row reachable.
export function SidebarFooter({
  accountMenuCovered,
  covered,
  dockHeight,
  onDockHeightChange,
}: {
  accountMenuCovered?: boolean;
  covered: boolean;
  dockHeight: number;
  onDockHeightChange: (height: number) => void;
}) {
  const { t } = useTranslation();
  const { bottomPadding, insetEnd, insetStart } = useDockMetrics();
  const { theme } = useUniwind();
  const surface = getSidebarSurface(theme);
  const surfaceColor = useThemeColor(surface.token);
  const { backgroundColor: transparentSurfaceColor } = useResolveClassNames(
    surface.transparentClassName,
  );
  // iOS needs the surface RGB at zero alpha to avoid interpolating through black.
  const fadeStartColor =
    Platform.OS === 'ios' ? (transparentSurfaceColor ?? 'transparent') : 'transparent';
  const fadeHeight = appSidebar.headerGapY * 2;
  const backgroundHeight = bottomPadding + dockHeight + fadeHeight;
  const { openSettings } = useSidebarActions('SidebarFooter');
  const { source, remoteTarget } = useChatSource();
  const selection = useSidebarSelection();
  const { progress } = selection;
  const isSelecting = useSidebarSelectionSnapshot((state) => state.isSelecting);
  const isDeleting = useSidebarSelectionSnapshot((state) => state.isDeleting);
  const selectedCount = useSidebarSelectionSnapshot((state) => state.selectedIds.size);
  const deleteDisabled = isDeleting || !selectedCount;
  const normalStyle = useAnimatedStyle(() => ({
    opacity: 1 - progress.get(),
    transform: [{ translateY: -8 * progress.get() }],
  }));
  const selectionStyle = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateY: 8 * (1 - progress.get()) }],
  }));
  const layout = useOptionalNavigationShellLayout();
  const isWideRail = layout?.shellMode === 'wide-rail';
  const hasNewChatAction = source !== 'remote' || Boolean(remoteTarget.connectionId);

  if (isWideRail && !isSelecting && !hasNewChatAction) {
    return null;
  }

  const normalDisabled = covered || isSelecting || isDeleting;
  const accountMenuDisabled = (accountMenuCovered ?? covered) || isSelecting || isDeleting;

  return (
    <View
      className="absolute right-0 bottom-0 left-0 z-2"
      pointerEvents="box-none"
      style={{
        paddingBottom: bottomPadding,
        paddingEnd: insetEnd,
        paddingStart: insetStart,
      }}
    >
      {/* Tint the dock row through the bottom safe area, with a soft leading edge above it. */}
      <View
        className="absolute right-0 bottom-0 left-0"
        pointerEvents="none"
        style={{ height: backgroundHeight }}
      >
        <EdgeScrim
          colors={[fadeStartColor, surfaceColor, surfaceColor]}
          locations={[0, fadeHeight / backgroundHeight, 1]}
          pointerEvents="auto"
          style={StyleSheet.absoluteFill}
        />
      </View>
      <View onLayout={(event) => onDockHeightChange(event.nativeEvent.layout.height)}>
        <Animated.View
          accessibilityElementsHidden={isSelecting}
          className={
            isWideRail
              ? 'flex-row items-center justify-end'
              : 'flex-row items-center justify-between gap-2'
          }
          importantForAccessibility={isSelecting ? 'no-hide-descendants' : 'auto'}
          pointerEvents={isSelecting ? 'none' : 'auto'}
          style={normalStyle}
        >
          {!isWideRail ? <SidebarProfileButton disabled={accountMenuDisabled} /> : null}
          <View
            className={
              isWideRail
                ? 'flex-row items-center gap-2'
                : 'min-w-0 flex-1 flex-row items-center justify-end gap-2'
            }
          >
            {!isWideRail ? <SidebarSubscriptionButton disabled={normalDisabled} /> : null}
            {!isWideRail ? (
              <SidebarFooterSettingsButton disabled={normalDisabled} onPress={openSettings} />
            ) : null}
            {hasNewChatAction ? <SidebarFooterNewChatButton disabled={normalDisabled} /> : null}
          </View>
        </Animated.View>
        <Animated.View
          accessibilityElementsHidden={!isSelecting}
          className="absolute inset-0 flex-row items-center justify-between gap-2"
          importantForAccessibility={isSelecting ? 'auto' : 'no-hide-descendants'}
          pointerEvents={isSelecting ? 'auto' : 'none'}
          style={selectionStyle}
        >
          <Surface interactive shape="pill">
            <Pressable
              accessibilityLabel={t('common.cancel')}
              accessibilityRole="button"
              accessibilityState={{ disabled: isDeleting }}
              disabled={isDeleting}
              onPress={selection.exit}
              style={({ pressed }) => ({
                alignItems: 'center',
                height: appSidebar.dockHeight,
                justifyContent: 'center',
                opacity: isDeleting ? 0.4 : pressed ? 0.6 : 1,
                paddingHorizontal: layoutSpacing.sheetGutter,
              })}
              testID="sidebar-cancel-selection"
            >
              <Text className="font-medium text-[15px] text-sidebar-foreground">
                {t('common.cancel')}
              </Text>
            </Pressable>
          </Surface>
          <Surface interactive shape="circle">
            <Pressable
              accessibilityLabel={
                isDeleting
                  ? t('session.selection.deleting')
                  : t('session.selection.deleteAction', { count: selectedCount })
              }
              accessibilityRole="button"
              accessibilityState={{ busy: isDeleting, disabled: deleteDisabled }}
              disabled={deleteDisabled}
              onPress={selection.requestDelete}
              style={({ pressed }) => ({
                alignItems: 'center',
                height: appSidebar.dockHeight,
                justifyContent: 'center',
                opacity: pressed && !deleteDisabled ? 0.6 : 1,
                width: appSidebar.dockHeight,
              })}
              testID="sidebar-delete-selected"
            >
              {isDeleting ? (
                <Spinner size="sm" />
              ) : (
                <TrashIcon
                  className={selectedCount ? 'size-5 text-error' : 'size-5 text-muted-foreground'}
                />
              )}
            </Pressable>
          </Surface>
        </Animated.View>
      </View>
    </View>
  );
}

function SidebarFooterSettingsButton({
  disabled,
  onPress,
}: {
  disabled: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const selected = useSidebarDestination() === 'settings';

  return (
    <Surface interactive shape="circle">
      <Pressable
        accessibilityLabel={t('navigation.settings')}
        accessibilityRole="button"
        accessibilityState={{ disabled, selected }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => ({
          alignItems: 'center',
          height: appSidebar.dockHeight,
          justifyContent: 'center',
          opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
          width: appSidebar.dockHeight,
        })}
        testID="sidebar-settings"
      >
        <SettingsIcon className="size-5 text-sidebar-foreground" />
      </Pressable>
    </Surface>
  );
}

function parseTeamSessionAgentId(sessionId?: string) {
  if (!sessionId) return undefined;
  try {
    return teamSessionRef(sessionId).agentId;
  } catch {
    return undefined;
  }
}

function SidebarFooterNewChatButton({ disabled }: { disabled: boolean }) {
  const enabled = useSidebarPresence() !== 'closed';
  const { source, remoteTarget, teamTarget } = useChatSource();
  const [hasActivated, setHasActivated] = useState(enabled);
  if (enabled && !hasActivated) setHasActivated(true);
  if (!enabled && !hasActivated) return <NewChatButton disabled />;

  const boundarySource =
    source === 'remote' && remoteTarget.connectionId
      ? { kind: 'desktop' as const, connectionId: remoteTarget.connectionId }
      : source === 'team' && teamTarget?.bindingId
        ? { kind: 'team' as const, bindingId: teamTarget.bindingId }
        : { kind: 'local' as const };

  return (
    <ConversationSourceBoundary fallback={renderNewChatFallback} source={boundarySource}>
      <NewChatActionButton
        bindingId={source === 'team' ? teamTarget?.bindingId : undefined}
        connectionId={source === 'remote' ? remoteTarget.connectionId : undefined}
        disabled={disabled}
        enabled={enabled}
        remoteAgentId={source === 'remote' ? remoteTarget.agentId : undefined}
        sourceKind={source === 'team' && !teamTarget?.bindingId ? 'local' : source}
        teamAgentId={source === 'team' ? teamTarget?.agentId : undefined}
        teamSessionId={source === 'team' ? teamTarget?.sessionId : undefined}
      />
    </ConversationSourceBoundary>
  );
}

function renderNewChatFallback() {
  return <NewChatButton disabled />;
}

function NewChatActionButton({
  bindingId,
  connectionId,
  disabled,
  enabled,
  remoteAgentId,
  sourceKind,
  teamAgentId,
  teamSessionId,
}: {
  bindingId?: string;
  connectionId?: string;
  disabled: boolean;
  enabled: boolean;
  remoteAgentId?: string;
  sourceKind: 'local' | 'remote' | 'team';
  teamAgentId?: string;
  teamSessionId?: string;
}) {
  const router = useRouter();
  const { prepareAccountNavigation, startNewConversation } = useSidebarActions('SidebarFooter');
  const { agentId: localDraftAgentId, sessionId } = useConversationTarget({ kind: 'local' });
  const currentSession = useAgentSession(enabled && sourceKind === 'local' ? sessionId : undefined);
  const [lastAgentId] = usePersistCache('chat.last_agent_id');
  const agents = useConversationAgents(enabled);

  const localCandidates = [currentSession.data?.agentId, localDraftAgentId, lastAgentId].filter(
    (id): id is string => Boolean(id),
  );
  const resolvedLocalAgentId =
    localCandidates.find((id) => agents.items.some((agent) => agent.id === id)) ??
    agents.items[0]?.id;
  const resolvedRemoteAgentId =
    (remoteAgentId && agents.items.some((agent) => agent.id === remoteAgentId)
      ? remoteAgentId
      : undefined) ?? agents.items[0]?.id;
  const teamSessionAgentId = parseTeamSessionAgentId(teamSessionId);
  const teamCandidates = [teamSessionAgentId, teamAgentId].filter((id): id is string =>
    Boolean(id),
  );
  const resolvedTeamAgentId =
    teamCandidates.find((id) => agents.items.some((agent) => agent.id === id)) ??
    agents.items[0]?.id;
  const resolvedAgentId =
    sourceKind === 'remote'
      ? resolvedRemoteAgentId
      : sourceKind === 'team'
        ? resolvedTeamAgentId
        : resolvedLocalAgentId;
  const hasAgentsError = Boolean(agents.isError || agents.error);

  const handlePress = useCallback(() => {
    if (sourceKind === 'remote') {
      if (!connectionId || !resolvedAgentId) return;
      startNewConversation({
        agentId: resolvedAgentId,
        source: { kind: 'desktop', connectionId },
      });
      return;
    }

    if (sourceKind === 'team') {
      if (!bindingId || !resolvedAgentId) return;
      startNewConversation({
        agentId: resolvedAgentId,
        source: { kind: 'team', bindingId },
      });
      return;
    }

    if (resolvedAgentId) {
      startNewConversation({ agentId: resolvedAgentId, source: { kind: 'local' } });
      return;
    }

    if (agents.isPending || hasAgentsError) return;
    prepareAccountNavigation();
    router.push('/agents');
  }, [
    agents.isPending,
    bindingId,
    connectionId,
    hasAgentsError,
    prepareAccountNavigation,
    resolvedAgentId,
    router,
    sourceKind,
    startNewConversation,
  ]);

  const isDisabled =
    disabled ||
    !enabled ||
    (sourceKind !== 'local'
      ? !resolvedAgentId
      : !resolvedAgentId && (Boolean(agents.isPending) || hasAgentsError));

  return <NewChatButton disabled={isDisabled} onPress={handlePress} />;
}

function NewChatButton({ disabled, onPress }: { disabled: boolean; onPress?: () => void }) {
  const { t } = useTranslation();

  return (
    <Surface interactive shape="circle">
      <Pressable
        accessibilityLabel={t('navigation.newChat')}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => ({
          alignItems: 'center',
          height: appSidebar.dockHeight,
          justifyContent: 'center',
          opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
          width: appSidebar.dockHeight,
        })}
        testID="sidebar-new-chat"
      >
        <NewConversationIcon className="size-5 text-sidebar-foreground" />
      </Pressable>
    </Surface>
  );
}
