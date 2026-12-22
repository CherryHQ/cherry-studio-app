import NewConversationIcon from '@cherrystudio/app-icons/icons/new-conversation';
import SettingsIcon from '@cherrystudio/app-icons/icons/settings';
import TrashIcon from '@cherrystudio/app-icons/icons/trash-2';
import { Drawer, Spinner, Surface } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { memo, useCallback, useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  ConversationSourceBoundary,
  useConversationAgents,
} from '@/frontend/appShell/conversation';
import { teamSessionRef } from '@/frontend/appShell/conversation/team';
import { useChatSource, useConversationTarget } from '@/frontend/appShell/navigation/chat';
import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';
import { usePersistCache } from '@/frontend/data';
import { useAgentSession } from '@/frontend/hooks/agent';

import { useSidebarActions } from '../context';
import { useSidebarDestination } from '../hooks/useSidebarDestination';
import { useSidebarPresence } from '../hooks/useSidebarPresence';
import { useSidebarSelection, useSidebarSelectionSnapshot } from '../SidebarSelectionProvider';
import { SidebarProfileButton } from './SidebarProfileButton';

// Floats over the session list while the body owns enough bottom padding to
// keep its final row reachable.
export const SidebarFooter = memo(function SidebarFooter({
  accountMenuCovered,
  overPhoto,
  covered,
  dockHeight,
  onDockHeightChange,
}: {
  accountMenuCovered?: boolean;
  overPhoto?: boolean;
  covered: boolean;
  dockHeight: number;
  onDockHeightChange: (height: number) => void;
}) {
  const { t } = useTranslation();
  const { openSettings } = useSidebarActions('SidebarFooter');
  const { source, remoteTarget } = useChatSource();
  const selection = useSidebarSelection();
  const { progress } = selection;
  const isSelecting = useSidebarSelectionSnapshot((state) => state.isSelecting);
  const isDeleting = useSidebarSelectionSnapshot((state) => state.isDeleting);
  const selectedCount = useSidebarSelectionSnapshot((state) => state.selectedIds.size);
  const deleteDisabled = isDeleting || !selectedCount;
  const layout = useOptionalNavigationShellLayout();
  const isWideRail = layout?.shellMode === 'wide-rail';
  const hasNewChatAction = source !== 'remote' || Boolean(remoteTarget.connectionId);

  if (isWideRail && !isSelecting && !hasNewChatAction) {
    return null;
  }

  const normalDisabled = covered || isSelecting || isDeleting;
  const accountMenuDisabled = (accountMenuCovered ?? covered) || isSelecting || isDeleting;

  return (
    <Drawer.Footer
      overPhoto={overPhoto}
      dockHeight={dockHeight}
      onDockHeightChange={onDockHeightChange}
      isSelecting={isSelecting}
      progress={progress}
      isWideRail={isWideRail}
      leading={!isWideRail ? <SidebarProfileButton disabled={accountMenuDisabled} /> : null}
      selection={
        <>
          <Surface interactive shape="pill">
            <Drawer.Button
              accessibilityLabel={t('common.cancel')}
              accessibilityRole="button"
              accessibilityState={{ disabled: isDeleting }}
              disabled={isDeleting}
              onPress={selection.exit}
              variant="cancel"
              testID="sidebar-cancel-selection"
            >
              <Drawer.Caption role="cancel">{t('common.cancel')}</Drawer.Caption>
            </Drawer.Button>
          </Surface>
          <Surface interactive shape="circle">
            <Drawer.Button
              accessibilityLabel={
                isDeleting
                  ? t('session.selection.deleting')
                  : t('session.selection.deleteAction', { count: selectedCount })
              }
              accessibilityRole="button"
              accessibilityState={{ busy: isDeleting, disabled: deleteDisabled }}
              disabled={deleteDisabled}
              onPress={selection.requestDelete}
              variant="dock"
              keepContrast
              testID="sidebar-delete-selected"
            >
              {isDeleting ? (
                <Spinner size="sm" />
              ) : (
                <Drawer.Glyph icon={TrashIcon} tone={selectedCount ? 'danger' : 'muted'} />
              )}
            </Drawer.Button>
          </Surface>
        </>
      }
    >
      {!isWideRail ? (
        <SidebarFooterSettingsButton disabled={normalDisabled} onPress={openSettings} />
      ) : null}
      {hasNewChatAction ? <SidebarFooterNewChatButton disabled={normalDisabled} /> : null}
    </Drawer.Footer>
  );
});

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
      <Drawer.Button
        accessibilityLabel={t('navigation.settings')}
        accessibilityRole="button"
        accessibilityState={{ disabled, selected }}
        disabled={disabled}
        onPress={onPress}
        variant="dock"
        testID="sidebar-settings"
      >
        <Drawer.Glyph icon={SettingsIcon} />
      </Drawer.Button>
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

function VisibleLocalTargetObserver({
  onTargetChange,
}: {
  onTargetChange: (
    updater: (current: { agentId?: string; sessionId?: string }) => {
      agentId?: string;
      sessionId?: string;
    },
  ) => void;
}) {
  const { agentId, sessionId } = useConversationTarget({ kind: 'local' });
  useLayoutEffect(() => {
    onTargetChange((current) =>
      current.agentId === agentId && current.sessionId === sessionId
        ? current
        : { agentId, sessionId },
    );
  }, [agentId, onTargetChange, sessionId]);
  return null;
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
  const [localTarget, setLocalTarget] = useState<{ agentId?: string; sessionId?: string }>({});
  const { agentId: localDraftAgentId, sessionId } = localTarget;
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

  return (
    <>
      {enabled && sourceKind === 'local' ? (
        <VisibleLocalTargetObserver onTargetChange={setLocalTarget} />
      ) : null}
      <NewChatButton disabled={isDisabled} onPress={handlePress} />
    </>
  );
}

function NewChatButton({ disabled, onPress }: { disabled: boolean; onPress?: () => void }) {
  const { t } = useTranslation();

  return (
    <Surface interactive shape="circle">
      <Drawer.Button
        accessibilityLabel={t('navigation.newChat')}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        variant="dock"
        testID="sidebar-new-chat"
      >
        <Drawer.Glyph icon={NewConversationIcon} />
      </Drawer.Button>
    </Surface>
  );
}
