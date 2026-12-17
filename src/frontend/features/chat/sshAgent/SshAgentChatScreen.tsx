import type { CherryIpState } from '@cherrystudio/cherry-avatar';
import {
  Button,
  Composer,
  ComposerNotice,
  ContentState,
  Typography,
  useToast,
} from '@cherrystudio/ui/components';
import {
  ContentStack,
  StateRegion,
  useConversationLayout,
  useDockInsets,
} from '@cherrystudio/ui/layout';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { createContext, type RefObject, use, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, type ViewInstance } from 'react-native';

import { useVisibleBackgroundTask } from '@/frontend/appShell/backgroundActivity';
import type {
  ConversationHistoryView,
  ConversationSnapshot,
} from '@/frontend/appShell/conversation';
import {
  createSshAgentConversationProjector,
  useSshAgentConversation,
  useSshCodingAgentHost,
  useSshCodingAgentModule,
} from '@/frontend/appShell/conversation/sshAgent';
import { MainHeaderView } from '@/frontend/appShell/header';
import {
  parseSshAgentChatRoute,
  type SshAgentChatRouteParams,
  useChatSource,
} from '@/frontend/appShell/navigation/chat';
import {
  useNavigationDockClearance,
  useRootNavigationDockClearance,
} from '@/frontend/appShell/navigationShell/state';
import { ComposerDismissArea, ComposerSessionProvider } from '@/frontend/components/Composer';
import { useSshProfiles } from '@/frontend/hooks/ssh';
import {
  sshCodingAgentDraftKey,
  type SshCodingAgentEngineId,
} from '@/shared/contracts/sshCodingAgent';

import { ChatScreenFrame } from '../components/ChatScreenFrame';
import { ChatWorkspace } from '../components/ChatWorkspace';
import { ConversationInteractionHost } from '../components/ConversationInteractionDock';
import { ChatShareSelectionProvider } from '../share/ChatShareSelectionProvider';
import { SshAgentComposer } from './SshAgentComposer';
import { SshAgentSessionSheet } from './SshAgentSessionSheet';

const ignore = () => {};
const noPage = async () => {};

const EMPTY_SNAPSHOT: ConversationSnapshot = {
  title: '',
  freshness: { state: 'loading' },
  liveMessages: [],
  executions: [],
  interactions: [],
};

type HeaderModel = {
  agent?: { name: string };
  newChat?(): void;
  detail?(): void;
};

const HeaderContext = createContext<HeaderModel | null>(null);

function SshAgentHeader({
  agentActivity,
  blurTarget,
  hidden,
}: {
  agentActivity?: CherryIpState;
  blurTarget: RefObject<ViewInstance | null>;
  hidden?: boolean;
}) {
  const header = use(HeaderContext);
  return (
    <MainHeaderView
      agentActivity={agentActivity}
      blurTarget={blurTarget}
      hidden={hidden}
      agent={header?.agent}
      onNewChat={header?.newChat}
      onAgentPress={header?.detail}
    />
  );
}

export function SshAgentChatScreen() {
  const target = parseSshAgentChatRoute(useLocalSearchParams<SshAgentChatRouteParams>());
  const { t } = useTranslation();
  const { toast } = useToast();
  const router = useRouter();
  const { openSshAgent } = useChatSource();
  const module = useSshCodingAgentModule();
  const profilesQuery = useSshProfiles();
  const hostSnapshot = useSshCodingAgentHost(target.profileId);
  const dockClearance = useRootNavigationDockClearance();
  const { bottomInset } = useDockInsets(dockClearance);
  const navDockClearance = useNavigationDockClearance();
  const { composerHeight, composerDockProps, keyboardOffset, contentBottomInset } =
    useConversationLayout({ dockClearance: navDockClearance, surface: 'conversation' });

  const [detailsPhase, setDetailsPhase] = useState<'closed' | 'open' | 'closing'>('closed');
  const [startingSession, setStartingSession] = useState(false);

  const profile = target.profileId
    ? profilesQuery.data?.find((item) => item.id === target.profileId)
    : undefined;
  const catalog = module.listEngineCatalog();
  const { conversation, state } = useSshAgentConversation(target.profileId, target.sessionId);

  useVisibleBackgroundTask(
    target.profileId && target.sessionId
      ? { kind: 'ssh-agent-chat', profileId: target.profileId, sessionId: target.sessionId }
      : undefined,
    Boolean(target.profileId && target.sessionId),
  );

  const resolvedEngineId = (state?.engineId ??
    target.engineId ??
    'claude-code') as SshCodingAgentEngineId;
  const engineSummary = catalog.find((entry) => entry.id === resolvedEngineId);
  const engineDisplayName = engineSummary?.displayName ?? resolvedEngineId;
  const hostName = profile?.name ?? state?.profileName ?? hostSnapshot?.profileName ?? '';
  const displayName = hostName ? `${engineDisplayName} · ${hostName}` : engineDisplayName;

  const stableKey = JSON.stringify([target.profileId ?? '', target.sessionId ?? resolvedEngineId]);
  const draftKey =
    target.profileId && target.sessionId
      ? sshCodingAgentDraftKey(target.profileId, target.sessionId)
      : sshCodingAgentDraftKey(target.profileId ?? 'draft', resolvedEngineId);

  const project = useMemo(() => createSshAgentConversationProjector(stableKey), [stableKey]);

  const snapshot = useMemo<ConversationSnapshot>(() => {
    if (!state) return EMPTY_SNAPSHOT;
    return project(state, conversation, displayName);
  }, [conversation, displayName, project, state]);

  const history: ConversationHistoryView = {
    dataKey: stableKey,
    messages: snapshot.liveMessages,
    isLoadingInitial: Boolean(target.sessionId && state?.phase === 'loading'),
    isRefreshing: false,
    isLoadingOlder: false,
    isLoadingNewer: false,
    hasNewerMessages: false,
    hasOlderMessages: false,
    initialScrollTarget: 'end',
    loadOlder: noPage,
    loadNewer: noPage,
    retry: async () => {
      await conversation?.refresh();
    },
  };

  const handleStartNewSession = useCallback(async () => {
    if (!target.profileId || startingSession) return;
    if (resolvedEngineId === 'acp') {
      router.push({
        pathname: '/ssh/[profileId]',
        params: { profileId: target.profileId },
      });
      return;
    }
    setStartingSession(true);
    try {
      const created = await module.startSession({
        profileId: target.profileId,
        engineId: resolvedEngineId,
        workingDirectory: state?.workingDirectory ?? profile?.remoteDirectory ?? '.',
        permissionMode: state?.permissionMode,
      });
      openSshAgent({
        profileId: target.profileId,
        engineId: created.engineId,
        sessionId: created.sessionId,
      });
    } catch {
      toast.show({ label: t('sshCodingAgent.error.startFailed'), variant: 'danger' });
    } finally {
      setStartingSession(false);
    }
  }, [
    module,
    openSshAgent,
    profile,
    resolvedEngineId,
    router,
    setStartingSession,
    startingSession,
    state,
    t,
    target.profileId,
    toast,
  ]);

  const header = useMemo<HeaderModel>(
    () => ({
      agent: target.profileId ? { name: displayName } : undefined,
      newChat: target.profileId
        ? () => {
            void handleStartNewSession();
          }
        : undefined,
      detail:
        conversation && state
          ? () => {
              Keyboard.dismiss();
              setDetailsPhase('open');
            }
          : target.profileId
            ? () =>
                router.push({
                  pathname: '/ssh/[profileId]',
                  params: { profileId: target.profileId! },
                })
            : undefined,
    }),
    [
      conversation,
      displayName,
      handleStartNewSession,
      router,
      setDetailsPhase,
      state,
      target.profileId,
    ],
  );

  if (!target.profileId) {
    return (
      <HeaderContext value={header}>
        <ChatScreenFrame header={SshAgentHeader}>
          <StateRegion placement="fill" spacing="wide" bottomInset={bottomInset}>
            <ContentState.Empty
              title={t('sshCodingAgent.sectionTitle')}
              description={t('sshCodingAgent.selectHostDescription')}
              primaryAction={{
                children: t('sshCodingAgent.openSshHosts'),
                onPress: () => router.push('/ssh'),
              }}
            />
          </StateRegion>
        </ChatScreenFrame>
      </HeaderContext>
    );
  }

  if (!target.sessionId) {
    return (
      <HeaderContext value={header}>
        <ChatScreenFrame header={SshAgentHeader}>
          <StateRegion placement="fill" spacing="wide" bottomInset={bottomInset}>
            <ContentStack gap="group" align="center">
              <ContentState.Empty
                title={displayName}
                description={t('sshCodingAgent.readyToStartDescription')}
              />
              <Button
                size="lg"
                loading={startingSession}
                disabled={startingSession}
                onPress={() => void handleStartNewSession()}
                testID="ssh-agent-launch-session"
              >
                {t('sshCodingAgent.startSession')}
              </Button>
            </ContentStack>
          </StateRegion>
        </ChatScreenFrame>
      </HeaderContext>
    );
  }

  if (!conversation || !state) {
    return (
      <HeaderContext value={header}>
        <ChatScreenFrame header={SshAgentHeader}>
          <StateRegion placement="fill" spacing="wide" bottomInset={bottomInset}>
            <ContentState.Loading title={displayName} />
          </StateRegion>
        </ChatScreenFrame>
      </HeaderContext>
    );
  }

  const isUnavailable = state.phase === 'error' || state.phase === 'retired';

  return (
    <HeaderContext value={header}>
      <ChatScreenFrame header={SshAgentHeader}>
        <ChatShareSelectionProvider messages={snapshot.liveMessages}>
          <ComposerSessionProvider key={stableKey} initialDraft={() => module.readDraft(draftKey)}>
            <ComposerDismissArea
              disabled={isUnavailable}
              reading={snapshot.liveMessages.length > 0}
            >
              {isUnavailable ? (
                <StateRegion spacing="announcement">
                  <ContentState.Error
                    title={t('sshCodingAgent.connectionLost')}
                    description={t('sshCodingAgent.reconnectDescription', { seq: state.lastSeq })}
                    primaryAction={{
                      children: t('sshCodingAgent.resync'),
                      onPress: () => void conversation.refresh().catch(() => {}),
                    }}
                  />
                </StateRegion>
              ) : null}

              {snapshot.liveMessages.length > 0 || state.phase === 'loading' ? (
                <ChatWorkspace
                  executionSource="ssh-agent"
                  messages={snapshot.liveMessages}
                  snapshot={snapshot}
                  messageWindow={history}
                  sessionId={stableKey}
                  assistantName={displayName}
                  isAssistantToolbarEnabled={false}
                  contentBottomInset={contentBottomInset}
                  keyboardOffset={keyboardOffset}
                  feedbackHintBottomOffset={composerHeight}
                  onPendingSendDisplayed={ignore}
                />
              ) : (
                <Composer.Clearance layout="notice" contentBottomInset={contentBottomInset}>
                  <ContentStack gap="compact" align="center">
                    <ContentState.Empty
                      title={displayName}
                      description={t('sshCodingAgent.emptySessionDescription')}
                    />
                    <Typography.Caption format="code" align="center" numberOfLines={1}>
                      {`${state.workingDirectory} · ${state.supervisor}`}
                    </Typography.Caption>
                    <Typography.Caption align="center">
                      {t('sshCodingAgent.backgroundPersistenceNotice')}
                    </Typography.Caption>
                  </ContentStack>
                </Composer.Clearance>
              )}

              {state.lifecycleState === 'failed' ? (
                <ComposerNotice variant="failure">
                  {state.exitCode === 127
                    ? t('sshCodingAgent.notInstalled')
                    : state.exitCode !== undefined
                      ? t('ssh.command.exit', { code: state.exitCode })
                      : t('sshCodingAgent.error.runFailed')}
                </ComposerNotice>
              ) : null}
            </ComposerDismissArea>

            {state.phase !== 'retired' ? (
              <ConversationInteractionHost
                composerDockProps={composerDockProps}
                sessionId={stableKey}
                snapshot={snapshot}
              >
                <SshAgentComposer
                  conversation={conversation}
                  draftKey={draftKey}
                  module={module}
                  onOpenSettings={() => {
                    Keyboard.dismiss();
                    setDetailsPhase('open');
                  }}
                  state={state}
                />
              </ConversationInteractionHost>
            ) : null}
          </ComposerSessionProvider>
        </ChatShareSelectionProvider>

        {detailsPhase !== 'closed' ? (
          <SshAgentSessionSheet
            conversation={conversation}
            engineDisplayName={engineDisplayName}
            open={detailsPhase === 'open'}
            onClose={() => setDetailsPhase('closing')}
            onClosed={() => setDetailsPhase('closed')}
            onStopSession={() => module.stopSession(state.profileId, state.sessionId, true)}
            state={state}
          />
        ) : null}
      </ChatScreenFrame>
    </HeaderContext>
  );
}
