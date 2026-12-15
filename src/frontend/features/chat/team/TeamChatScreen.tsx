import { Composer, ContentState, Typography, ComposerNotice } from '@cherrystudio/ui/components';
import {
  ContentStack,
  StateRegion,
  useConversationLayout,
  useDockInsets,
  avatarMetrics,
} from '@cherrystudio/ui/layout';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  createContext,
  type RefObject,
  use,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, type ViewInstance } from 'react-native';

import {
  ConversationSourceBoundary,
  type ConversationHistoryView,
  type ConversationSnapshot,
} from '@/frontend/appShell/conversation';
import {
  createTeamConversationProjector,
  TeamAgentDetailSheet,
  teamSessionId,
  teamSessionRef,
  useTeamAgentPortrait,
  useTeamAgentState,
  useTeamConversation,
  useTeamDirectorySync,
  useTeamDraftHandoff,
} from '@/frontend/appShell/conversation/team';
import { MainHeaderView, UnifiedAgentPicker } from '@/frontend/appShell/header';
import {
  parseTeamChatRoute,
  type TeamChatRouteParams,
  type TeamChatTarget,
  useChatSource,
} from '@/frontend/appShell/navigation/chat';
import {
  useNavigationDockClearance,
  useOptionalNavigationShellLayout,
  useRootNavigationDockClearance,
} from '@/frontend/appShell/navigationShell/state';
import { AgentAvatar } from '@/frontend/components/Avatar';
import { ComposerDismissArea, ComposerSessionProvider } from '@/frontend/components/Composer';
import type { MessageListItem } from '@/frontend/components/Message';
import {
  teamAgentDraftKey,
  teamDraftKey,
  type TeamAgentContext,
  type TeamConversation,
  type TeamSession,
  type TeamSessionRef,
  type TeamSubmission,
} from '@/shared/contracts/teamAgent';

import { ChatScreenFrame } from '../components/ChatScreenFrame';
import { ChatWorkspace, RemoteAssistantMessageUsage } from '../components/ChatWorkspace';
import { ConversationInteractionHost } from '../components/ConversationInteractionDock';
import { type PendingChatSend } from '../runtime';
import { createPendingChatMessages } from '../runtime/agentMessageProjection';
import { ChatShareSelectionProvider } from '../share/ChatShareSelectionProvider';
import { TeamComposer } from './TeamComposer';

const ignore = () => {};
const noPage = async () => {};
const EMPTY: ConversationSnapshot = {
  title: '',
  freshness: { state: 'loading' },
  liveMessages: [],
  executions: [],
  interactions: [],
};
type Header = {
  agent?: { name: string; avatarUri?: string; isCloud?: boolean };
  newChat(): void;
  detail(): void;
  pick(): void;
};
const HeaderContext = createContext<Header | null>(null);
function TeamLoading() {
  const { t } = useTranslation();
  return (
    <StateRegion placement="conversation" spacing="none">
      <ContentState.Loading accessibilityLabel={t('remoteAgent.loading')} />
    </StateRegion>
  );
}
function renderTeamLoading() {
  return <TeamLoading />;
}
function renderTeamUsage(item: MessageListItem) {
  if (!item.modelName && !item.usage) return null;
  return (
    <ContentStack align="end" gap="tight" size="fullWidth">
      {item.modelName ? <Typography.Caption>{item.modelName}</Typography.Caption> : null}
      {item.usage ? <RemoteAssistantMessageUsage message={item} /> : null}
    </ContentStack>
  );
}
function TeamHeader({
  blurTarget,
  hidden,
}: {
  blurTarget: RefObject<ViewInstance | null>;
  hidden?: boolean;
}) {
  const header = use(HeaderContext);
  const layout = useOptionalNavigationShellLayout();
  const showAgentSwitch = layout?.shellMode === 'wide-rail';
  return (
    <MainHeaderView
      blurTarget={blurTarget}
      hidden={hidden}
      agent={header?.agent}
      onNewChat={header?.newChat}
      onAgentPress={header?.detail}
      onAgentSwitch={showAgentSwitch ? header?.pick : undefined}
    />
  );
}

export function TeamChatScreen() {
  const target = parseTeamChatRoute(useLocalSearchParams<TeamChatRouteParams>());
  const { module, state } = useTeamAgentState();
  const { t } = useTranslation();
  const router = useRouter();
  const dockClearance = useRootNavigationDockClearance();
  const { bottomInset } = useDockInsets(dockClearance);
  useTeamDirectorySync(module, state.context?.key);
  if (!state.context || (target.bindingId && target.bindingId !== state.context.bindingId))
    return (
      <ChatScreenFrame header={TeamHeader}>
        <StateRegion placement="fill" spacing="wide" bottomInset={bottomInset}>
          <ContentState.Empty
            title={t('teamAgent.title')}
            description={t('teamAgent.accountRequired')}
            primaryAction={{
              children: t('account.login.signIn'),
              onPress: () => router.push('/login'),
            }}
          />
        </StateRegion>
      </ChatScreenFrame>
    );
  return (
    <ConversationSourceBoundary
      key={state.context.key}
      source={{ kind: 'team', bindingId: state.context.bindingId }}
      fallback={renderTeamLoading}
    >
      <TeamChatContent key={state.context.key} target={target} context={state.context} />
    </ConversationSourceBoundary>
  );
}

type DraftPendingSubmission = {
  contextKey: string;
  originKey: string;
  submission: TeamSubmission;
};

function parseTargetSession(sessionId?: string): {
  session?: TeamSessionRef;
  invalid: boolean;
} {
  if (!sessionId) return { invalid: false };
  try {
    return { session: teamSessionRef(sessionId), invalid: false };
  } catch {
    return { invalid: true };
  }
}

function TeamChatContent({
  target,
  context,
}: {
  target: TeamChatTarget;
  context: TeamAgentContext;
}) {
  const { module, state: directory } = useTeamAgentState();
  const { t } = useTranslation();
  const { openTeam } = useChatSource();
  const { session, invalid } = parseTargetSession(target.sessionId);
  const agentId = session?.agentId ?? target.agentId ?? directory.agents[0]?.id;
  const agent = directory.agents.find((item) => item.id === agentId);
  const routeKey = session
    ? teamDraftKey(context.key, session)
    : agentId
      ? teamAgentDraftKey(context.key, agentId)
      : JSON.stringify([context.key, 'catalog']);
  const [draftPending, setDraftPending] = useState<DraftPendingSubmission | undefined>(undefined);
  if (
    draftPending &&
    (draftPending.contextKey !== context.key || draftPending.originKey !== routeKey)
  ) {
    setDraftPending(undefined);
  }
  const { activeHandoff, stableKey, beginHandoff } = useTeamDraftHandoff({
    contextKey: context.key,
    routeKey,
    targetSessionId: target.sessionId,
    hasSession: Boolean(session),
    agentVisible: Boolean(agent),
  });

  const effectiveSession = session ?? activeHandoff?.session;
  const effectiveDraftKey = effectiveSession
    ? teamDraftKey(context.key, effectiveSession)
    : routeKey;
  const navigationState = useRef<{ key?: string; token: number }>({ token: 0 });
  useLayoutEffect(() => {
    const token = navigationState.current.token + 1;
    navigationState.current = { key: routeKey, token };
    return () => {
      navigationState.current = { key: undefined, token: navigationState.current.token + 1 };
    };
  }, [routeKey]);
  const observationKey = JSON.stringify([stableKey, agent !== undefined]);
  const { conversation, state } = useTeamConversation(
    module,
    observationKey,
    context.key,
    agent ? effectiveSession : undefined,
    agent ? activeHandoff?.conversation : undefined,
  );
  const [picker, setPicker] = useState<'open' | 'closing' | 'closed'>('closed');
  const [details, setDetails] = useState(false);
  const portrait = useTeamAgentPortrait(module, agent?.id, agent?.portraitKey, agent?.avatarUri);
  const avatarUri = agent?.avatarUri ?? portrait;
  const dockClearance = useRootNavigationDockClearance();
  const { bottomInset } = useDockInsets(dockClearance);
  const navDockClearance = useNavigationDockClearance();
  const { composerHeight, composerDockProps, keyboardOffset, contentBottomInset } =
    useConversationLayout({ dockClearance: navDockClearance, surface: 'conversation' });
  const project = useMemo(
    () =>
      createTeamConversationProjector(stableKey, ({ kind, name }) => {
        switch (kind) {
          case 'image':
            return t('teamAgent.unsupportedImage');
          case 'file':
            return name
              ? t('teamAgent.unsupportedFileNamed', { name })
              : t('teamAgent.unsupportedFile');
          case 'artifact':
            return name
              ? t('teamAgent.unsupportedArtifactNamed', { name })
              : t('teamAgent.unsupportedArtifact');
        }
      }),
    [stableKey, t],
  );
  const activeDraftPending =
    !effectiveSession &&
    draftPending &&
    draftPending.contextKey === context.key &&
    draftPending.originKey === routeKey
      ? draftPending.submission
      : undefined;
  const activePending = activeDraftPending ?? (conversation ? state.pendingSubmission : undefined);
  const pendingRequestId = activePending?.requestId;
  const pendingInput = activePending?.input;
  const isNewSession = !effectiveSession || Boolean(activeHandoff);
  const pendingSend = useMemo<PendingChatSend | undefined>(() => {
    if (!pendingRequestId || !pendingInput) return undefined;
    return {
      sessionId: stableKey,
      isNewSession,
      messages: createPendingChatMessages({
        parts: [{ type: 'text', text: pendingInput }],
        userMessageId: JSON.stringify([stableKey, `pending-user:${pendingRequestId}`]),
        assistantMessageId: JSON.stringify([stableKey, `pending-assistant:${pendingRequestId}`]),
      }),
    };
  }, [isNewSession, pendingInput, pendingRequestId, stableKey]);
  const snapshot = useMemo<ConversationSnapshot>(() => {
    if (conversation && agentId) {
      return project(state, conversation, agentId, agent?.name ?? '', {
        isNewSession: Boolean(activeHandoff),
      });
    }
    if (activeDraftPending && agentId) {
      return {
        title: agent?.name ?? '',
        agentId,
        isSubmitting: true,
        hasHistoryBeforeExecution: false,
        freshness: { state: 'current' },
        liveMessages: [],
        executions: [],
        interactions: [],
      };
    }
    return EMPTY;
  }, [project, state, conversation, agentId, agent?.name, activeHandoff, activeDraftPending]);
  const history: ConversationHistoryView = {
    dataKey: stableKey,
    messages: snapshot.liveMessages,
    isLoadingInitial: Boolean(
      effectiveSession && agent && !activeHandoff && state.phase === 'loading',
    ),
    isRefreshing: false,
    isLoadingOlder: Boolean(state.loadingOlder),
    isLoadingNewer: false,
    hasNewerMessages: false,
    hasOlderMessages: Boolean(effectiveSession && !invalid && state.view?.hasOlderMessages),
    initialScrollTarget: 'end',
    loadOlder: () => conversation?.loadOlder().catch(() => {}) ?? Promise.resolve(),
    loadNewer: noPage,
    retry: () => conversation?.refresh() ?? Promise.resolve(),
  };
  const onDraftSendStart = (submission: TeamSubmission) => {
    setDraftPending({ contextKey: context.key, originKey: routeKey, submission });
    return navigationState.current.token;
  };
  const onDraftSendEnd = (requestId: string) => {
    setDraftPending((current) =>
      current?.submission.requestId === requestId ? undefined : current,
    );
  };
  const onSessionCreated = (
    created: TeamSession,
    createdConversation: TeamConversation,
    sendToken?: number,
  ) => {
    if (
      module.getState().context?.key !== context.key ||
      navigationState.current.key !== routeKey ||
      (sendToken !== undefined && navigationState.current.token !== sendToken)
    )
      return false;
    const encodedSessionId = teamSessionId(created);
    const claimed = beginHandoff({
      contextKey: context.key,
      originKey: routeKey,
      stableKey,
      sessionId: encodedSessionId,
      session: { agentId: created.agentId, sessionId: created.sessionId },
      conversation: createdConversation,
    });
    if (!claimed) return false;
    openTeam({ bindingId: context.bindingId, sessionId: encodedSessionId });
    return true;
  };
  const header = useMemo<Header>(
    () => ({
      agent: agent ? { name: agent.name, avatarUri, isCloud: true } : undefined,
      newChat: () => {
        if (agent) openTeam({ bindingId: context.bindingId, agentId: agent.id });
        else setPicker('open');
      },
      detail: () => {
        if (agent) {
          Keyboard.dismiss();
          setDetails(true);
        }
      },
      pick: () => {
        Keyboard.dismiss();
        setPicker('open');
      },
    }),
    [agent, avatarUri, context.bindingId, openTeam],
  );
  const unavailable =
    invalid ||
    state.phase === 'error' ||
    state.phase === 'retired' ||
    directory.phase === 'error' ||
    (directory.phase === 'ready' && !!agentId && !agent);
  const hasComposer = Boolean(agent && !unavailable);
  const canReturnToDraft =
    agent &&
    directory.context?.key === context.key &&
    (state.phase === 'retired' ||
      (state.phase === 'error' && state.failure === 'not-visible' && directory.phase === 'ready'));
  return (
    <HeaderContext value={header}>
      <ChatScreenFrame header={TeamHeader}>
        <ChatShareSelectionProvider messages={snapshot.liveMessages}>
          <ComposerSessionProvider
            key={observationKey}
            initialDraft={() => module.readDraft(effectiveDraftKey)}
          >
            <ComposerDismissArea
              disabled={!hasComposer}
              reading={Boolean(effectiveSession || pendingSend)}
            >
              {unavailable ? (
                <StateRegion spacing="announcement">
                  <ContentState.Error
                    title={t('teamAgent.unavailable')}
                    primaryAction={
                      canReturnToDraft
                        ? {
                            children: t('navigation.newChat'),
                            onPress: () => {
                              if (module.getState().context?.key === context.key)
                                openTeam({ bindingId: context.bindingId, agentId: agent.id });
                            },
                          }
                        : {
                            children: t('common.retry'),
                            onPress: () => {
                              void module
                                .refresh()
                                .then(() => conversation?.refresh())
                                .catch(() => {});
                            },
                          }
                    }
                  />
                </StateRegion>
              ) : null}
              {(effectiveSession && !invalid) || pendingSend ? (
                <ChatWorkspace
                  executionSource="team"
                  messages={snapshot.liveMessages}
                  snapshot={snapshot}
                  messageWindow={history}
                  sessionId={effectiveSession ? stableKey : undefined}
                  pendingSend={pendingSend}
                  enteringUserMessageId={pendingSend?.messages[0].id}
                  assistantName={agent?.name}
                  assistantAvatarUri={avatarUri}
                  isAssistantToolbarEnabled={false}
                  contentBottomInset={contentBottomInset}
                  keyboardOffset={keyboardOffset}
                  feedbackHintBottomOffset={composerHeight}
                  onPendingSendDisplayed={ignore}
                  renderUsage={renderTeamUsage}
                />
              ) : (
                <Composer.Clearance
                  layout="notice"
                  contentBottomInset={hasComposer ? contentBottomInset : bottomInset}
                >
                  {directory.phase === 'loading' ? (
                    <ContentState.Loading accessibilityLabel={t('remoteAgent.loading')} />
                  ) : !unavailable ? (
                    <>
                      <ContentState.Empty
                        description={agent?.description ?? t('teamAgent.memoryNotice')}
                        icon={
                          agent ? (
                            <AgentAvatar
                              name={agent.name}
                              size={avatarMetrics.featured}
                              uri={avatarUri}
                            />
                          ) : undefined
                        }
                        title={agent?.name ?? t('teamAgent.noAgents')}
                      />
                      {agent?.description ? (
                        <Typography.Caption align="center">
                          {t('teamAgent.memoryNotice')}
                        </Typography.Caption>
                      ) : null}
                    </>
                  ) : null}
                </Composer.Clearance>
              )}
              {state.view?.run?.state === 'failed' ? (
                <ComposerNotice variant="failure">{t('teamAgent.runFailed')}</ComposerNotice>
              ) : null}
            </ComposerDismissArea>
            {hasComposer && agent ? (
              <ConversationInteractionHost
                composerDockProps={composerDockProps}
                sessionId={effectiveSession && !invalid ? stableKey : undefined}
                snapshot={snapshot}
              >
                <TeamComposer
                  module={module}
                  contextKey={context.key}
                  draftKey={effectiveDraftKey}
                  hasSessionTarget={Boolean(effectiveSession)}
                  conversation={conversation}
                  state={state}
                  agent={agent}
                  draftSubmitting={Boolean(activeDraftPending)}
                  onDraftSendStart={onDraftSendStart}
                  onDraftSendEnd={onDraftSendEnd}
                  onSessionCreated={onSessionCreated}
                />
              </ConversationInteractionHost>
            ) : null}
          </ComposerSessionProvider>
        </ChatShareSelectionProvider>
        {picker !== 'closed' ? (
          <UnifiedAgentPicker
            currentAgentId={agentId}
            currentAgentSource="team"
            open={picker === 'open'}
            onClose={() => setPicker('closing')}
            onClosed={() => setPicker((current) => (current === 'closing' ? 'closed' : current))}
          />
        ) : null}
        {details && agent ? (
          <TeamAgentDetailSheet module={module} agent={agent} onClose={() => setDetails(false)} />
        ) : null}
      </ChatScreenFrame>
    </HeaderContext>
  );
}
