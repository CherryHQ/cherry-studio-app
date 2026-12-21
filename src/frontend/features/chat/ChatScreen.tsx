import { Composer, ContentState, useToast } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import {
  StateRegion,
  FullScreenLayerHost,
  useConversationLayout,
  ContentStack,
} from '@cherrystudio/ui/layout';
import { useProductColorScheme } from '@cherrystudio/ui/utils';
import { useFocusEffect, useIsFocused, useIsPreview, useLocalSearchParams } from 'expo-router';
import { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v7 as uuidv7 } from 'uuid';

import {
  type ChatRouteParamsInput,
  type ChatTarget,
  type ChatComposerHandoff,
  chatReturnToHref,
  parseChatRoute,
  getChatComposerHandoff,
  useRestoreChatRoute,
} from '@/frontend/appShell/navigation/chat';
import { useNavigationDockClearance } from '@/frontend/appShell/navigationShell/state';
import {
  ComposerDismissArea,
  ComposerDropArea,
  ComposerSessionProvider,
  useComposerHandoffAppend,
} from '@/frontend/components/Composer';
import { createComposerValue } from '@/frontend/components/Composer/ComposerDraft';
import { McpAppConversationProvider } from '@/frontend/components/McpApp';
import { type MessageListItem, MotionAvatarActionProvider } from '@/frontend/components/Message';
import { toAgentMessageDisplayParts } from '@/frontend/components/Message/agentParts';
import { PolicyScope } from '@/frontend/components/Policy';
import { SubagentProvider } from '@/frontend/components/Subagent';
import { queryKeys, useApiClient, useBackendModule } from '@/frontend/data';
import { cacheService } from '@/frontend/data/CacheService';
import { useAgentApiById, useAgentMutations } from '@/frontend/hooks/agent';
import { useFileWorkspace } from '@/frontend/hooks/file';
import { citationIds, collectCitationSources } from '@/frontend/utils/messageCitations';
import { DOCUMENT_EXPORT_MAX_SECTIONS } from '@/shared/contracts/documentExport';
import { agentPolicy } from '@/shared/data/managedPolicy';
import { isManagedAgentAvatar } from '@/shared/data/types/agentAvatar';

import { isPhoneControlAvailable } from '../../../../modules/phone-control';
import type { ChatSubscriptionModelChoice } from './chatSubscriptionRecovery';
import { ChatHeader } from './components/ChatHeader';
import { ChatInput } from './components/ChatInput';
import { createSelectionMention } from './components/ChatInput/utils/selectionMentions';
import { createSkillActionMention } from './components/ChatInput/utils/skillMentions';
import { createSshMention } from './components/ChatInput/utils/sshMentions';
import { ChatRouteResolver } from './components/ChatRouteResolver';
import { ChatScreenFrame } from './components/ChatScreenFrame';
import {
  AssistantMessageUsage,
  ChatEmptyState,
  type ChatTurnNavigator,
  ChatWorkspace,
} from './components/ChatWorkspace';
import { DesktopTaskQuickBar } from './components/DesktopTaskQuickBar';
import { LocalRuntimeStatus } from './components/LocalRuntimeStatus';
import { PhoneControlOverlay } from './components/PhoneControlOverlay';
import { LocalInteractionHost, SubagentDetail } from './components/SubagentActivity';
import { ChatContinuationContext } from './context/ChatContinuationContext';
import { ChatEditingProvider, useChatEditing } from './context/ChatEditingProvider';
import { useChatComposerSession } from './hooks/useChatComposerSession';
import { useInterruptedSessionTracker } from './hooks/useInterruptedSessionTracker';
import { SessionDesktopTasksProvider } from './hooks/useSessionDesktopTasks';
import { useSessionReadReceipt } from './hooks/useSessionReadReceipt';
import { ChatQuoteProvider } from './quotes/ChatQuoteProvider';
import { useChatQuoteNavigation } from './quotes/useChatQuoteNavigation';
import {
  type ContextUsageSource,
  latestConversationImageResult,
  selectContextUsageSource,
  useAgentChatControls,
  useAgentChatDraftHandoff,
  useLocalConversation,
} from './runtime';
import { resolveMessageModel } from './runtime/agentMessageProjection';
import { ChatShareComposerGuard, ChatShareSelectionControls } from './share/ChatShareControls';
import { useIsChatShareSelecting } from './share/chatShareSelection';
import { ChatShareSelectionProvider } from './share/ChatShareSelectionProvider';
import type { ChatShareTarget } from './share/chatShareTarget';
import { prepareExportAgentAvatar } from './share/prepareExportAgentAvatar';

const renderLocalUsage = (message: MessageListItem) => <AssistantMessageUsage message={message} />;

export function ChatScreen() {
  return (
    <ChatScreenFrame header={ChatHeader}>
      <ChatRouteContent />
    </ChatScreenFrame>
  );
}

function ChatRouteContent() {
  const params = useLocalSearchParams<ChatRouteParamsInput>();
  const preview = useIsPreview();
  const { target, session, isRouteCommitted, restoreState, retry } = useRestoreChatRoute(
    parseChatRoute(params),
  );
  return target ? (
    <SubagentProvider
      sessionId={!preview && target.kind === 'session' ? target.sessionId : undefined}
      Detail={SubagentDetail}
    >
      <ResolvedChatContent target={target} session={session} isRouteCommitted={isRouteCommitted} />
    </SubagentProvider>
  ) : (
    <ChatRouteResolver restoreState={restoreState} retry={retry} />
  );
}

/** Dropping files is an attachment handoff; editing keeps the original attachments. */
function ChatComposerDropArea({
  children,
  controls,
  enabled,
  hidden,
}: {
  children: React.ReactNode;
  controls: ReturnType<typeof useAgentChatControls>;
  enabled: boolean;
  hidden: boolean;
}) {
  const { editing } = useChatEditing();
  const selecting = useIsChatShareSelecting();
  const { canSend, isBusy, isApprovalPending, pendingSend, composer, sendMessage } = controls;
  const busy = canSend === false || isBusy || isApprovalPending || !!pendingSend;
  const continuation = useMemo(
    () => ({
      busy,
      async send(text: string) {
        // Another card or the composer may have submitted before React commits the busy flag.
        if (busy || composer.submission.get()?.isSubmitting) throw new Error('Chat is busy');
        await sendMessage({ parts: [{ type: 'text', text }] });
      },
    }),
    [busy, composer, sendMessage],
  );
  return (
    <ComposerDropArea enabled={enabled && !editing}>
      <ChatContinuationContext
        value={enabled && !editing && !selecting && !hidden ? continuation : undefined}
      >
        {children}
      </ChatContinuationContext>
    </ComposerDropArea>
  );
}

function ChatScreenFocusObserver({
  isPreview,
  onFocusChange,
}: {
  isPreview: boolean;
  onFocusChange: (focused: boolean) => void;
}) {
  const focused = useIsFocused();
  useLayoutEffect(() => {
    onFocusChange(focused && !isPreview);
  }, [focused, isPreview, onFocusChange]);
  return null;
}

function ResolvedChatContent({
  target,
  session,
  isRouteCommitted,
}: {
  target: ChatTarget;
  session: ReturnType<typeof useRestoreChatRoute>['session'];
  isRouteCommitted: boolean;
}) {
  const { t } = useTranslation();
  const api = useApiClient();
  const ssh = useBackendModule('ssh');
  const phoneControl = useBackendModule('phoneControl');
  const theme = useProductColorScheme();
  const isPreview = useIsPreview();
  const [composerHidden, setComposerHidden] = useState(false);
  const [focusSource] = useState(() => createComposerValue(false));
  const [subscriptionModelSource] = useState(() =>
    createComposerValue<ChatSubscriptionModelChoice | undefined>(undefined),
  );
  const agentId = target.kind === 'draft' ? target.agentId : undefined;
  const sessionId = target.kind === 'session' ? target.sessionId : undefined;
  const draftHandoff = useAgentChatDraftHandoff(sessionId);
  const { composerSession, completeAppend } = useChatComposerSession(target, draftHandoff);
  const resolvedAgentId = session.data?.agentId ?? composerSession.draftAgentId ?? agentId;
  const agent = useAgentApiById(resolvedAgentId);
  const { setAgentAvatar } = useAgentMutations();
  const { toast } = useToast();
  const canApplyMotionAvatar =
    !isPreview &&
    Boolean(resolvedAgentId && agent.agent && agentPolicy(agent.agent).canEdit('avatar'));
  const handleApplyMotionAvatar = useCallback(
    async (motionSourceUri: string) => {
      if (!resolvedAgentId) return;
      try {
        await setAgentAvatar(resolvedAgentId, { motionSourceUri });
        haptics.success();
      } catch (error) {
        toast.show({ label: t('agent.toast.avatarSaveFailed'), variant: 'danger' });
        throw error;
      }
    },
    [resolvedAgentId, setAgentAvatar, t, toast],
  );
  const defaultFolderId =
    !sessionId && agent.agent?.mode === 'standard' ? agent.agent.defaultWorkspaceFolderId : null;
  const workspace = useFileWorkspace(
    {
      defaultFolderId,
      sessionId,
      workspaceDraftId: target.kind === 'draft' ? target.workspaceDraftId : undefined,
    },
    { loadFolders: false },
  );
  const resolveDraftWorkspaceFolderId = useMemo(
    () =>
      !sessionId &&
      !workspace.hasDraftOverride &&
      defaultFolderId &&
      workspace.isDefaultFolderLoading
        ? async () => {
            const folder = await api.get(`/files/folders/${defaultFolderId}`);
            return folder && folder.deletedAt === null ? folder.id : null;
          }
        : undefined,
    [api, defaultFolderId, sessionId, workspace.hasDraftOverride, workspace.isDefaultFolderLoading],
  );
  // Entry actions seed the rich draft; only the user's send creates a message.
  const composerHandoff = getChatComposerHandoff(composerSession.seedHandoff);
  const sshDraftId =
    target.kind === 'draft' ? (target.sshDraftId ?? composerSession.sshDraftId) : undefined;
  const sshHandoffTarget =
    target.kind === 'draft' && target.sshDraftId
      ? ssh.getTarget(`draft:${target.sshDraftId}`)
      : undefined;
  const sshProfile = sshHandoffTarget?.defaultAgentId ? undefined : sshHandoffTarget?.profile;
  const handoffDraft = getHandoffDraft(composerHandoff, t);
  const initialDraft =
    sshProfile && !composerHandoff?.skillAction && !composerHandoff?.selection
      ? `${createSshMention(`SSH · ${sshProfile.name.replace(/\s+/g, ' ')}`, sshProfile)} ${handoffDraft ?? ''}`
      : handoffDraft;
  const controls = useAgentChatControls({
    agentId: resolvedAgentId,
    sessionId,
    composerKey: composerSession.key,
    focusSource,
    initialDraft,
    initialAttachments: composerHandoff?.attachments,
    seedHandoff: composerSession.seedHandoff,
    sshDraftId: isPreview ? undefined : sshDraftId,
    workspaceFolderId: !sessionId ? workspace.activeFolderId : undefined,
    defaultWorkspaceFolderId:
      !sessionId && !workspace.hasDraftOverride ? defaultFolderId : undefined,
  });
  const handoffToken =
    composerSession.pendingAppend ??
    (!composerSession.appendHandoff ? composerSession.seedHandoff : undefined);
  const onHandoffApplied = useCallback(
    (token: string) => {
      controls.composer.handoffToken = token;
      completeAppend(token);
    },
    [completeAppend, controls.composer],
  );
  const quoteNavigation = useChatQuoteNavigation(
    sessionId,
    target.kind === 'session' ? target.messageRequestId : undefined,
  );
  const { snapshot, messages, messageWindow, contextUsages, liveResourceMessages } =
    useLocalConversation({
      sessionId,
      title: session.data?.name,
      navigation: quoteNavigation.navigation ?? (target.kind === 'session' ? target : undefined),
    });
  // With several answers to the last question, the next message continues the one shown.
  const continuesShownAnswer =
    !messageWindow.hasNewerMessages &&
    Boolean(messages.findLast((message) => message.display.role === 'assistant')?.display.branch);
  const { openTurn } = quoteNavigation;
  const turnNavigator = useMemo<ChatTurnNavigator | undefined>(
    () =>
      sessionId && !isPreview
        ? {
            scope: `local:${sessionId}`,
            queryKey: [...queryKeys.agentSessions.messages(sessionId), 'turns'],
            async read(_, signal) {
              const turns = await api.get(`/agent-sessions/${sessionId}/messages/turns`, {
                signal,
              });
              return {
                items: turns.items.map((turn) => ({ ...turn, activeNodeId: turns.activeNodeId })),
              };
            },
            async jump({ id: sourceMessageId, activeNodeId }, scrollToMessage) {
              const result = await openTurn(
                { sourceMessageId, requestId: uuidv7() },
                activeNodeId ? { activeNodeId, scrollToMessage } : undefined,
              );
              return result.state;
            },
          }
        : undefined,
    [api, isPreview, openTurn, sessionId],
  );
  const readCitations = messageWindow.readCitations;
  const shareTarget = useMemo<ChatShareTarget | undefined>(
    () =>
      sessionId
        ? {
            ref: { source: { kind: 'local' }, sessionId },
            readSelectableIds: async (signal) => {
              const ids: string[] = [];
              let cursor: string | undefined;
              do {
                const page = await api.get(`/agent-sessions/${sessionId}/messages`, {
                  query: { cursor, limit: DOCUMENT_EXPORT_MAX_SECTIONS + 1 },
                  signal,
                });
                ids.push(
                  ...page.items
                    .filter(
                      (message) =>
                        message.role !== 'system' &&
                        !['pending', 'streaming'].includes(message.status),
                    )
                    .map((message) => message.id),
                );
                cursor = page.nextCursor;
              } while (cursor && ids.length <= DOCUMENT_EXPORT_MAX_SECTIONS);
              return ids.toReversed();
            },
            prepareSelection: async (ids, signal) => {
              const snapshot = await api.get(`/agent-sessions/${sessionId}/messages/selection`, {
                query: { ids: [...ids] },
                signal,
              });
              const prepareAvatar = async () => {
                const prepared = await prepareExportAgentAvatar(
                  {
                    avatar: snapshot.assistantAvatar,
                    avatarUri: snapshot.assistantAvatarUri,
                  },
                  signal,
                );
                // If a managed avatar file rotated during preparation, refresh once from the Agent record.
                if (
                  prepared.kind !== 'image' &&
                  isManagedAgentAvatar(snapshot.assistantAvatar) &&
                  snapshot.session.agentId
                ) {
                  try {
                    const latest = await api.get(`/agents/${snapshot.session.agentId}`, { signal });
                    signal.throwIfAborted();
                    return await prepareExportAgentAvatar(
                      { avatar: latest.avatar, avatarUri: latest.avatarUri },
                      signal,
                    );
                  } catch {
                    signal.throwIfAborted();
                  }
                }
                return prepared;
              };
              const [messages, assistantAvatar] = await Promise.all([
                Promise.all(
                  snapshot.messages.map(async (message) => {
                    const parts = toAgentMessageDisplayParts(message.parts).parts ?? [];
                    const known = collectCitationSources(parts);
                    const missing = citationIds(parts).filter((id) => !known.has(id));
                    return {
                      ...message,
                      modelName: resolveMessageModel(message)?.name,
                      citationSources: missing.length
                        ? await readCitations?.(message.id, missing, signal)
                        : undefined,
                    };
                  }),
                ),
                prepareAvatar(),
              ]);
              return {
                title: snapshot.session.name,
                assistantName: snapshot.assistantName,
                assistantAvatar,
                messages,
              };
            },
          }
        : undefined,
    [api, readCitations, sessionId],
  );
  const isSessionAvailable =
    Boolean(sessionId) && !session.error && (session.isLoading || Boolean(session.data));
  const isNewAgentAvailable =
    !sessionId && Boolean(agentId) && !agent.error && (agent.isLoading || Boolean(agent.agent));
  const hasComposer =
    !isPreview &&
    !agent.error &&
    Boolean(agent.agent) &&
    (isSessionAvailable || isNewAgentAvailable);
  const activeAgentId = hasComposer ? agent.agent?.id : undefined;
  useFocusEffect(
    useCallback(() => {
      if (activeAgentId) cacheService.setPersist('chat.last_agent_id', activeAgentId);
      if (!sessionId && activeAgentId) {
        cacheService.setPersist('chat.interrupted_session_id', null);
      }
    }, [activeAgentId, sessionId]),
  );
  const companion = hasComposer && agent.agent?.mode === 'standard' ? agent.agent : undefined;
  useFocusEffect(
    useCallback(() => {
      if (isPreview || !isPhoneControlAvailable()) return;
      // Retain the last focused local conversation when leaving Cherry for another app.
      const title = t('settings.voice.speech.title');
      phoneControl.setCompanionContext(
        companion
          ? {
              agentId: companion.id,
              conversationId: sessionId,
              avatar: companion.avatar,
              dark: theme === 'dark',
              model: companion.model,
              labels: {
                prompt: t('phoneControl.settings.voiceCompanion'),
                unavailable: t('settings.voice.dictation.systemUnavailable'),
                missingApp: t('phoneControl.companion.nameApp'),
                missingModel: t('phoneControl.visionModel.checkSelection'),
                failed: t('phoneControl.overlay.actionFailed'),
                speech: {
                  title,
                  subtitle: 'Cherry Studio',
                  channelName: title,
                  play: t('voice.speech.resume'),
                  pause: t('voice.speech.pause'),
                  stop: t('voice.speech.stop'),
                },
              },
            }
          : null,
      );
    }, [companion, isPreview, phoneControl, sessionId, t, theme]),
  );
  const dockClearance = useNavigationDockClearance();
  const { composerHeight, composerDockProps, keyboardOffset, contentBottomInset } =
    useConversationLayout({ dockClearance, hasComposer });
  const interactionSnapshot = useMemo(
    () => ({
      freshness: snapshot.freshness,
      interactions: snapshot.interactions,
    }),
    [snapshot.freshness, snapshot.interactions],
  );
  const rawContextUsage = selectContextUsageSource({
    sessionId,
    messages,
    usages: contextUsages,
    isCurrentWindow:
      !messageWindow.hasNewerMessages && !messageWindow.isLoadingInitial && !messageWindow.error,
  });
  const usageSessionId = rawContextUsage?.sessionId;
  const usageMessageId = rawContextUsage?.messageId;
  const usageModelId = rawContextUsage?.modelId;
  const usageProviderId = rawContextUsage?.providerId;
  const usageProviderModelId = rawContextUsage?.providerModelId;
  const usageTokens = rawContextUsage?.tokens;
  const usageEstimated = rawContextUsage?.estimated;
  const usageCanCompact = rawContextUsage?.canCompact;
  const usageContextStatus = rawContextUsage?.contextStatus;
  const contextUsage = useMemo<ContextUsageSource | undefined>(
    () =>
      usageSessionId &&
      usageMessageId &&
      usageModelId &&
      usageProviderId &&
      usageProviderModelId &&
      usageTokens !== undefined
        ? {
            sessionId: usageSessionId,
            messageId: usageMessageId,
            modelId: usageModelId,
            providerId: usageProviderId,
            providerModelId: usageProviderModelId,
            tokens: usageTokens,
            ...(usageEstimated ? { estimated: true } : {}),
            ...(usageCanCompact ? { canCompact: true } : {}),
            ...(usageContextStatus ? { contextStatus: usageContextStatus } : {}),
          }
        : undefined,
    [
      usageCanCompact,
      usageContextStatus,
      usageEstimated,
      usageMessageId,
      usageModelId,
      usageProviderId,
      usageProviderModelId,
      usageSessionId,
      usageTokens,
    ],
  );
  const imageResult = useMemo(
    () =>
      messageWindow.hasNewerMessages
        ? undefined
        : latestConversationImageResult(
            messageWindow.messages.map((message) => message.imageResult),
          ),
    [messageWindow.hasNewerMessages, messageWindow.messages],
  );
  const inputPlaceholder = continuesShownAnswer ? t('chat.inputPlaceholderContinue') : undefined;
  const selectionHandoff = target.selectionHandoff;
  const composerFloatingAccessory = useMemo(
    () =>
      !isPreview && sessionId ? (
        <DesktopTaskQuickBar key={sessionId} sessionId={sessionId} />
      ) : null,
    [isPreview, sessionId],
  );
  const composerChildren = useMemo(
    () => (
      <ContentStack gap="compact" pointerEvents="box-none">
        {sessionId ? <LocalRuntimeStatus sessionId={sessionId} /> : null}
        <ChatInput
          agentId={resolvedAgentId}
          controls={controls}
          contextUsage={contextUsage}
          dismissKeyboardOnSend
          imageResult={imageResult}
          placeholder={inputPlaceholder}
          sessionId={sessionId}
          sshDraftId={sshDraftId}
          selectionHandoff={selectionHandoff}
          subscriptionModelSource={subscriptionModelSource}
        />
      </ContentStack>
    ),
    [
      contextUsage,
      controls,
      imageResult,
      inputPlaceholder,
      resolvedAgentId,
      selectionHandoff,
      sessionId,
      sshDraftId,
      subscriptionModelSource,
    ],
  );

  return (
    <ChatShareSelectionProvider target={shareTarget} messages={messages}>
      <ChatScreenFocusObserver isPreview={isPreview} onFocusChange={focusSource.set} />
      <ComposerSessionProvider
        workspaceSessionId={sessionId}
        workspaceFolderId={!sessionId ? workspace.activeFolderId : undefined}
        resolveWorkspaceFolderId={resolveDraftWorkspaceFolderId}
        key={composerSession.key}
        draftStore={controls.composer.draft}
        focusSource={focusSource}
      >
        <ChatEditingProvider>
          {handoffToken && handoffToken !== controls.composer.handoffToken ? (
            <ComposerHandoffAppend token={handoffToken} onApplied={onHandoffApplied} />
          ) : null}
          <ChatQuoteProvider
            store={controls.composer.quote}
            sessionId={sessionId}
            enabled={hasComposer}
            authorName={agent.agent?.name}
            openQuote={quoteNavigation.openQuote}
            highlight={quoteNavigation.highlight}
          >
            <McpAppConversationProvider
              enabled={hasComposer && agent.agent?.mode === 'standard'}
              agentId={resolvedAgentId}
            >
              {/* An organization Agent's composer and answer pickers follow its policy. */}
              <PolicyScope policy={agentPolicy(agent.agent)}>
                {/* A drop without a composer could import files with nothing to attach
                them to, so the area refuses sessions in preview and error states. */}
                <ChatComposerDropArea
                  controls={controls}
                  enabled={hasComposer}
                  hidden={composerHidden}
                >
                  {!isPreview && sessionId && session.data && !session.error ? (
                    <InterruptedSessionTracker
                      sessionId={sessionId}
                      isRouteCommitted={isRouteCommitted}
                    />
                  ) : null}
                  {!isPreview &&
                  sessionId &&
                  session.data &&
                  !session.error &&
                  !messageWindow.isLoadingInitial &&
                  !messageWindow.error ? (
                    <SessionReadReceipt sessionId={sessionId} />
                  ) : null}
                  <SessionDesktopTasksProvider
                    enabled={!isPreview && Boolean(sessionId)}
                    messages={liveResourceMessages}
                    sessionId={sessionId}
                  >
                    <FullScreenLayerHost>
                      {/* Native background taps yield to scrolling and excluded message content. */}
                      <ComposerDismissArea
                        disabled={!hasComposer}
                        reading={Boolean(sessionId || controls.pendingSend)}
                        testID="chat-background"
                      >
                        {sessionId && session.error ? (
                          <Composer.Clearance>
                            <StateRegion placement="fill">
                              <ContentState.Error
                                primaryAction={{
                                  children: t('agent.actions.retry'),
                                  onPress: () => void session.refetch(),
                                }}
                                prominence="prominent"
                                title={t('navigation.chatsLoadFailed')}
                              />
                            </StateRegion>
                          </Composer.Clearance>
                        ) : (isSessionAvailable && sessionId) || target.kind === 'draft' ? (
                          <MotionAvatarActionProvider
                            onApply={canApplyMotionAvatar ? handleApplyMotionAvatar : undefined}
                          >
                            <ChatWorkspace
                              executionSource="local"
                              subscriptionModelSource={
                                hasComposer ? subscriptionModelSource : undefined
                              }
                              turnNavigator={turnNavigator}
                              onQuoteTargetRestored={
                                quoteNavigation.navigation
                                  ? quoteNavigation.onTargetRestored
                                  : undefined
                              }
                              onQuoteWindowReady={
                                quoteNavigation.navigation ? quoteNavigation.onReady : undefined
                              }
                              onQuoteTakeover={quoteNavigation.cancel}
                              feedbackHintBottomOffset={composerHeight}
                              isTranslationEnabled
                              renderUsage={renderLocalUsage}
                              snapshot={snapshot}
                              messages={messages}
                              pendingSend={controls.pendingSend}
                              enteringUserMessageId={controls.enteringUserMessageId}
                              onPendingSendDisplayed={controls.completePendingSend}
                              assistantAvatar={agent.agent?.avatar}
                              assistantAvatarUri={agent.agent?.avatarUri}
                              assistantName={agent.agent?.name}
                              isAssistantToolbarEnabled={!isPreview && Boolean(sessionId)}
                              isArtifactsDrawerEnabled={!isPreview && Boolean(sessionId)}
                              artifactsMessages={liveResourceMessages}
                              contentBottomInset={contentBottomInset}
                              draftModelSetup={
                                hasComposer && target.kind === 'draft' && agent.agent
                                  ? {
                                      modelId: agent.agent.model,
                                      modelType: agent.agent.mode === 'standard' ? 'all' : 'text',
                                      returnTo: chatReturnToHref(target),
                                    }
                                  : undefined
                              }
                              forkBoundaryMessageId={
                                session.data?.forkBoundaryMessageId ?? undefined
                              }
                              forkedFromSessionId={session.data?.forkedFromSessionId ?? undefined}
                              keyboardOffset={keyboardOffset}
                              messageWindow={messageWindow}
                              sessionId={sessionId}
                            />
                          </MotionAvatarActionProvider>
                        ) : (
                          <ChatEmptyState contentBottomInset={contentBottomInset} />
                        )}
                      </ComposerDismissArea>
                    </FullScreenLayerHost>
                    {/* The transcript keeps its viewport; the keyboard adapter reserves the dock inset. */}
                    {!hasComposer && sessionId ? (
                      <LocalRuntimeStatus sessionId={sessionId} />
                    ) : null}
                    {hasComposer ? (
                      <ChatShareComposerGuard>
                        <LocalInteractionHost
                          onComposerHiddenChange={setComposerHidden}
                          composerDockProps={composerDockProps}
                          floatingAccessory={composerFloatingAccessory}
                          sessionId={sessionId}
                          snapshot={interactionSnapshot}
                        >
                          {composerChildren}
                        </LocalInteractionHost>
                      </ChatShareComposerGuard>
                    ) : null}
                  </SessionDesktopTasksProvider>
                  {!isPreview && isPhoneControlAvailable() ? (
                    <PhoneControlOverlay
                      agentId={activeAgentId}
                      composerHeight={hasComposer ? composerHeight : undefined}
                      sessionId={sessionId}
                    />
                  ) : null}
                  <ChatShareSelectionControls />
                </ChatComposerDropArea>
              </PolicyScope>
            </McpAppConversationProvider>
          </ChatQuoteProvider>
        </ChatEditingProvider>
      </ComposerSessionProvider>
    </ChatShareSelectionProvider>
  );
}

function ComposerHandoffAppend({
  token,
  onApplied,
}: {
  token: string;
  onApplied: (token: string) => void;
}) {
  const { t } = useTranslation();
  const handoff = getChatComposerHandoff(token);
  useComposerHandoffAppend(
    token,
    handoff
      ? {
          ...handoff,
          draft: getHandoffDraft(handoff, t) ?? '',
          preserveReadyAttachments: Boolean(handoff.selection),
        }
      : undefined,
    onApplied,
  );
  return null;
}

function getHandoffDraft(
  handoff: ChatComposerHandoff | undefined,
  t: ReturnType<typeof useTranslation>['t'],
) {
  return handoff?.skillAction
    ? `${createSkillActionMention(handoff.skillAction, t(handoff.skillAction === 'create' ? 'skills.create.name' : 'skills.find.name'))} ${handoff.draft}`
    : handoff?.selection
      ? `${createSelectionMention(handoff.selection.label, handoff.selection.selection)} ${handoff.draft}`
      : handoff?.draft;
}

function SessionReadReceipt({ sessionId }: { sessionId: string }) {
  useSessionReadReceipt(sessionId);
  return null;
}

function InterruptedSessionTracker({
  sessionId,
  isRouteCommitted,
}: {
  sessionId: string;
  isRouteCommitted: boolean;
}) {
  useInterruptedSessionTracker(sessionId, isRouteCommitted);
  return null;
}
