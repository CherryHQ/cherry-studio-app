import {
  BackgroundPressExclusion,
  Button,
  Dialog,
  Typography,
  Composer,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { randomUUID } from 'expo-crypto';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import type { ConversationImageResult } from '@/frontend/appShell/conversation';
import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import {
  chatReturnToHref,
  parseChatRoute,
  type ChatRouteParamsInput,
} from '@/frontend/appShell/navigation/chat';
import {
  ComposerAttachments,
  type ComposerSendPayload,
  useChatInputReasoningEffortSelection,
  useComposerActions,
  useComposerDraftModelHandoff,
  useComposerDraftSelector,
  useOptionalComposerFocusSource,
} from '@/frontend/components/Composer';
import { getChatInputReasoningEffortSnapshot } from '@/frontend/components/Composer/utils/chatInputReasoning';
import {
  McpAppContextNotice,
  toMcpAppContextText,
  useMcpAppConversation,
} from '@/frontend/components/McpApp';
import {
  ModelPickerDrawer,
  type ModelPickerModelItem,
  useModelPickerData,
  useSelectedModelItem,
} from '@/frontend/components/ModelPicker';
import {
  PaintingInput,
  type PaintingInputSubmission,
  PaintingInputProvider,
} from '@/frontend/components/PaintingInput';
import { useModelChoice } from '@/frontend/components/Policy';
import { useBackendModule } from '@/frontend/data';
import { useAgentApiById, useAgentSession, useAgentSessionMutations } from '@/frontend/hooks/agent';
import { formatSshTarget, sshErrorLabel, useSshTargetCleared } from '@/frontend/hooks/ssh';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { AgentProtocolError } from '@/shared/contracts/agent';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { type AgentMode, DEFAULT_AGENT_MODE } from '@/shared/data/types/agent';
import type { UniqueModelId } from '@/shared/data/types/model';
import type { SkillAction } from '@/shared/data/types/skill';
import { SshError } from '@/shared/data/types/ssh';
import { isImageGenerationModel, isTextGenerationModel } from '@/shared/utils/modelPurpose';

import type { ChatSubscriptionModelSource } from '../../chatSubscriptionRecovery';
import { useChatQuoteActions } from '../../quotes/ChatQuoteContext';
import { attachMessageQuote } from '../../quotes/messageQuoteInput';
import { readQuoteMentions } from '../../quotes/quoteMentions';
import {
  type ContextUsageSource,
  type useAgentChatControls,
  useAgentChatImageResult,
} from '../../runtime';
import { ChatInputAccessories, ChatInputComposer, ChatInputSurface } from './ChatInputSurface';
import { AudioAttachmentNotice } from './components/AudioAttachmentNotice';
import {
  ChatInputEffortOverlay,
  ChatInputEffortTrigger,
} from './components/ChatInputEffortOverlay';
import { ChatInputMenu } from './components/ChatInputMenu';
import { ChatInputModelPill } from './components/ChatInputModelPill';
import { ChatInputQueue } from './components/ChatInputQueue';
import { ChatSubscriptionModelPicker } from './components/ChatSubscriptionModelPicker';
import { type ChatEditDraft, useChatEditDraft } from './hooks/useChatEditDraft';
import { useChatInputModelPicker } from './hooks/useChatInputModelPicker';
import { useChatInputReasoningEfforts } from './hooks/useChatInputReasoningEfforts';
import { useChatInputSessionModelSelection } from './hooks/useChatInputSessionModelSelection';
import { useChatSelectionHandoff } from './hooks/useChatSelectionHandoff';
import { useSshTargetRestore } from './hooks/useSshTargetRestore';
import { toAgentInputParts } from './utils/agentInputParts';
import { deriveContextUsage, resolveContextInputBudget } from './utils/contextUsage';
import { buildEditUserMessageInput } from './utils/editSubmission';
import { readPluginMentions } from './utils/pluginMentions';
import { readSelectionMentions } from './utils/selectionMentions';
import { getSendErrorLabelKey, ParallelSshSendError } from './utils/sendErrorLabel';
import { readLastSkillAction, readSkillMentions, removeSkillMentions } from './utils/skillMentions';
import { readSshMentions } from './utils/sshMentions';

type ChatInputProps = {
  agentId?: string;
  contextUsage?: ContextUsageSource;
  controls: ReturnType<typeof useAgentChatControls>;
  dismissKeyboardOnSend?: boolean;
  imageResult?: ConversationImageResult;
  /** Replaces the default prompt, as when it names the answer the next message continues. */
  placeholder?: string;
  sessionId?: string;
  sshDraftId?: string;
  selectionHandoff?: string;
  subscriptionModelSource?: ChatSubscriptionModelSource;
};

const logger = loggerService.withContext('ChatInput');

export const ChatInput = memo(function ChatInput({
  agentId,
  contextUsage,
  controls,
  dismissKeyboardOnSend,
  imageResult,
  placeholder,
  sessionId,
  sshDraftId,
  selectionHandoff,
  subscriptionModelSource,
}: ChatInputProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const quoteActions = useChatQuoteActions();
  const imageAttempt = useRef<ReturnType<NonNullable<typeof quoteActions>['capture']> | undefined>(
    undefined,
  );
  const prepareImagePrompt = useCallback(
    (text: string) => {
      imageAttempt.current = quoteActions?.capture(text);
      return readQuoteMentions(text, imageAttempt.current?.fields.quotes).text;
    },
    [quoteActions],
  );
  const finishImageAttempt = useCallback(() => {
    imageAttempt.current?.finish(false);
    imageAttempt.current = undefined;
  }, []);
  useChatSelectionHandoff(selectionHandoff);
  const { getState: getComposerState, setDraft } = useComposerActions();
  const previousAgentId = useRef(agentId);
  useLayoutEffect(() => {
    if (previousAgentId.current === agentId) return;
    previousAgentId.current = agentId;
    setDraft(removeSkillMentions);
  }, [agentId, setDraft]);
  const { cancel, canSend, editMessage, isApprovalPending, isBusy, saveMessageEdit, sendMessage } =
    controls;
  const [pendingEditAction, setPendingEditAction] = useState<'saveOnly' | 'saveAndResend' | null>(
    null,
  );
  const isSubmittingEdit = pendingEditAction !== null;
  const edit = useChatEditDraft();
  const { cancelEdit, editing, submitEdit } = edit;
  const editingInitialTrimmed = editing?.initialText.trim();
  const canSendEdit = useComposerDraftSelector((draft) =>
    editingInitialTrimmed === undefined
      ? true
      : !isBusy && draft.trim().length > 0 && draft.trim() !== editingInitialTrimmed,
  );
  const latestImageResult = useAgentChatImageResult(sessionId, imageResult);
  const { agent } = useAgentApiById(agentId);
  const defaultFolderId =
    !sessionId && agent?.mode === 'standard' ? agent.defaultWorkspaceFolderId : null;
  const isDraftSshCleared = useSshTargetCleared(
    !sessionId && sshDraftId ? `draft:${sshDraftId}` : undefined,
  );
  const mode = agent?.mode ?? DEFAULT_AGENT_MODE;
  const skillAction = useComposerDraftSelector((draft) =>
    mode === 'standard' ? readLastSkillAction(draft) : undefined,
  );
  const { data: session } = useAgentSession(sessionId);
  const { updateAgentSession } = useAgentSessionMutations(sessionId);
  const { allowedModelIds } = useModelChoice();
  const [draftModel, setDraftModel] = useState<{
    agentId: string;
    modelId: UniqueModelId;
    followsDefault: boolean;
  }>();
  // Parallel replies are a temporary composer choice, scoped to the mounted conversation.
  const [replySelection, setReplySelection] = useState<{
    agentId: string | undefined;
    models: readonly UniqueModelId[];
  } | null>(null);
  const needsFullCatalog =
    Boolean(draftModel && draftModel.agentId === agentId && !draftModel.followsDefault) ||
    Boolean(replySelection && replySelection.agentId === agentId);
  const modelPickerData = useModelPickerData({
    enabled: needsFullCatalog,
    modelType: 'all',
  });
  const isModelAvailable = useCallback(
    (modelId: UniqueModelId | undefined) =>
      Boolean(
        modelId &&
        (!allowedModelIds || allowedModelIds.has(modelId)) &&
        (!modelPickerData.hasLoadedCatalog || modelPickerData.getModelItem(modelId)),
      ),
    [allowedModelIds, modelPickerData],
  );
  const draftModelId =
    draftModel &&
    draftModel.agentId === agentId &&
    !draftModel.followsDefault &&
    isModelAvailable(draftModel.modelId)
      ? draftModel.modelId
      : undefined;
  const providerSetupReturnTo = sessionId
    ? chatReturnToHref({ kind: 'session', sessionId })
    : agentId
      ? chatReturnToHref({ agentId, kind: 'draft' })
      : '/';
  const persistModel = useCallback(
    (targetSessionId: string, modelId: UniqueModelId) =>
      updateAgentSession(targetSessionId, { model: modelId }),
    [updateAgentSession],
  );
  const handleModelPersistenceError = useCallback(
    (error: unknown, selection: { sessionId: string; modelId: UniqueModelId }) => {
      logger.warn('Failed to persist Session model selection', error as Error, selection);
    },
    [],
  );
  const {
    selectModel: selectSessionModel,
    pendingModelId,
    selectedModelId: storedSessionModelId,
  } = useChatInputSessionModelSelection(
    sessionId,
    session,
    persistModel,
    handleModelPersistenceError,
  );
  const sessionModelId =
    storedSessionModelId && (allowedModelIds?.has(storedSessionModelId) ?? true)
      ? storedSessionModelId
      : undefined;
  // The first-send handoff keeps this composer mounted before the saved Session loads.
  const selectedModelId =
    (session ? sessionModelId : (sessionModelId ?? draftModelId)) ?? agent?.model ?? null;
  const modelOverrideId = pendingModelId === sessionModelId ? pendingModelId : undefined;
  const selectModel = useCommittedCallback((modelId: UniqueModelId) => {
    if (isApprovalPending || modelId === selectedModelId) return;
    if (sessionId) selectSessionModel(modelId);
    else if (agentId) setDraftModel({ agentId, modelId, followsDefault: modelId === agent?.model });
  });
  const submitMessage = useComposerDraftModelHandoff({
    agentId,
    sessionId,
    selection: draftModel,
    send: sendMessage,
    isAvailable: isModelAvailable,
    saveSelection: selectSessionModel,
  });
  const replyModels = useMemo(() => {
    if (!replySelection || replySelection.agentId !== agentId) return null;
    const available = replySelection.models.filter((id) => isModelAvailable(id));
    return available.length >= 2 ? available : null;
  }, [agentId, isModelAvailable, replySelection]);
  const setReplyModels = useCommittedCallback((models: readonly UniqueModelId[] | null) => {
    if (!isApprovalPending) setReplySelection(models ? { agentId, models } : null);
  });
  const singleSelectedModel = useSelectedModelItem({
    enabled: !needsFullCatalog,
    modelId: selectedModelId,
    modelType: 'all',
  });
  const selectedModelItem = needsFullCatalog
    ? modelPickerData.getModelItem(replyModels?.[0] ?? selectedModelId)
    : singleSelectedModel.item;
  const agentModel = needsFullCatalog
    ? modelPickerData.getModelItem(selectedModelId)?.model
    : singleSelectedModel.item?.model;
  // Effort levels differ per model, so several models answer at their own defaults.
  const reasoningEfforts = useChatInputReasoningEfforts(
    replyModels ? undefined : selectedModelItem?.model,
  );
  const reasoningSelection = useChatInputReasoningEffortSelection(
    selectedModelItem && !replyModels ? reasoningEfforts : undefined,
    agentId,
    sessionId,
  );
  const modelSelection = useMemo(
    () => ({
      disabled: isApprovalPending,
      modelId: selectedModelId,
      onSelect: selectModel,
      providerSetupReturnTo,
    }),
    [isApprovalPending, providerSetupReturnTo, selectModel, selectedModelId],
  );
  const generateImage = useCallback(
    async (input: PaintingInputSubmission) => {
      // An edit submitted from the painting presentation still branches from
      // the edited question; the current model and image settings go with it.
      if (editing)
        return submitEdit(input.prompt, isBusy, (messageId) =>
          editMessage(
            buildEditUserMessageInput({
              sessionId,
              messageId,
              text: input.prompt,
              attachmentCount: input.attachments.length,
              mode,
              replyModels: null,
              selectedModelId: input.modelId,
              reasoningEfforts,
              reasoningSelection,
              imageGeneration: { mode: input.mode, paramValues: input.paramValues },
            }),
          ),
        );
      const attempt = imageAttempt.current;
      try {
        const result = await submitMessage({
          parts: attachMessageQuote(
            toAgentInputParts({ attachments: input.attachments, text: input.prompt }),
            attempt?.fields ?? {},
          ),
          modelId: input.modelId,
          ...(!sessionId && draftModelId ? { sessionModelId: draftModelId } : {}),
          imageGeneration: { mode: input.mode, paramValues: input.paramValues },
        });
        attempt?.finish(true);
        return result;
      } finally {
        attempt?.finish(false);
        imageAttempt.current = undefined;
      }
    },
    [
      draftModelId,
      editMessage,
      editing,
      isBusy,
      mode,
      reasoningEfforts,
      reasoningSelection,
      sessionId,
      submitEdit,
      submitMessage,
    ],
  );
  const cancelGeneration = useCallback(() => {
    void cancel();
  }, [cancel]);
  const canResendEdit =
    Boolean(editing && editing.canSaveAndResend !== false && sessionId) &&
    canSendEdit &&
    !isApprovalPending &&
    Boolean(
      selectedModelItem &&
      (mode === 'standard' || !isImageGenerationModel(selectedModelItem.model)),
    ) &&
    canSend !== false;
  const reportEditFailure = useCallback(
    (error: unknown) => {
      if (
        (error instanceof AgentProtocolError && error.view.code === 'CANCELLED') ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        return;
      }
      toast.show({
        label: t(getSendErrorLabelKey(error) ?? 'chat.messageActions.editQuestionFailed'),
        variant: 'danger',
      });
    },
    [t, toast],
  );
  const handleSaveOnly = useCallback(async () => {
    if (!editing?.canSaveOnly || !saveMessageEdit || !sessionId || isSubmittingEdit) return;
    const { draft } = getComposerState();
    const trimmed = draft.trim();
    if (isBusy || !trimmed || trimmed === editing.initialText.trim()) return;
    Keyboard.dismiss();
    setPendingEditAction('saveOnly');
    try {
      await submitEdit(
        draft,
        isBusy,
        (messageId) =>
          saveMessageEdit({
            sessionId,
            messageId,
            text: trimmed,
            expectedText: editing.initialText,
          }),
        { clearBuffer: true },
      );
    } catch (error) {
      reportEditFailure(error);
    } finally {
      setPendingEditAction(null);
    }
  }, [
    editing,
    getComposerState,
    isBusy,
    isSubmittingEdit,
    reportEditFailure,
    saveMessageEdit,
    sessionId,
    submitEdit,
  ]);
  const handleSaveAndResend = useCallback(async () => {
    if (!editing || editing.canSaveAndResend === false || !sessionId || isSubmittingEdit) return;
    const { attachments, draft } = getComposerState();
    const trimmed = draft.trim();
    if (isBusy || !trimmed || trimmed === editing.initialText.trim()) return;
    Keyboard.dismiss();
    setPendingEditAction('saveAndResend');
    try {
      await submitEdit(
        draft,
        isBusy,
        (messageId) =>
          editMessage(
            buildEditUserMessageInput({
              sessionId,
              messageId,
              text: draft,
              attachmentCount: attachments.length,
              mode,
              replyModels,
              modelOverrideId,
              selectedModelId,
              reasoningEfforts,
              reasoningSelection,
            }),
          ),
        { clearBuffer: true },
      );
    } catch (error) {
      reportEditFailure(error);
    } finally {
      setPendingEditAction(null);
    }
  }, [
    editMessage,
    editing,
    getComposerState,
    isBusy,
    isSubmittingEdit,
    mode,
    modelOverrideId,
    reasoningEfforts,
    reasoningSelection,
    replyModels,
    reportEditFailure,
    selectedModelId,
    sessionId,
    submitEdit,
  ]);
  const textControls = useMemo(
    () => ({ ...controls, sendMessage: submitMessage }),
    [controls, submitMessage],
  );
  const isPaintingMode = Boolean(
    mode === 'standard' &&
    !replyModels &&
    selectedModelItem &&
    isImageGenerationModel(selectedModelItem.model) &&
    !skillAction,
  );
  const showSaveOnlyAction = Boolean(editing?.canSaveOnly && saveMessageEdit);
  const showSaveAndResendAction = Boolean(
    !isPaintingMode && editing && editing.canSaveAndResend !== false,
  );

  return (
    <PaintingInputProvider result={latestImageResult}>
      <ContentStack gap="compact" pointerEvents="box-none">
        <ChatInputQueue sessionId={sessionId} />
        {/* The edit banner owns the session above the text/image switch, so
            it stays visible and cancellable in either presentation. */}
        {editing ? (
          <BackgroundPressExclusion>
            <Composer.EditingBanner
              actions={
                showSaveOnlyAction || showSaveAndResendAction ? (
                  <>
                    {showSaveOnlyAction ? (
                      <Button
                        disabled={!canSendEdit || isSubmittingEdit || !sessionId}
                        haptic="light"
                        loading={pendingEditAction === 'saveOnly'}
                        onPress={() => void handleSaveOnly()}
                        shape="pill"
                        size="xs"
                        testID="chat-input-editing-save-only"
                        variant="secondary"
                      >
                        {t('chat.input.editing.saveOnly')}
                      </Button>
                    ) : null}
                    {showSaveAndResendAction ? (
                      <Button
                        disabled={!canResendEdit || isSubmittingEdit}
                        haptic="light"
                        loading={pendingEditAction === 'saveAndResend'}
                        onPress={() => void handleSaveAndResend()}
                        shape="pill"
                        size="xs"
                        testID="chat-input-editing-save-resend"
                        variant="default"
                      >
                        {t('chat.input.editing.saveAndResend')}
                      </Button>
                    ) : null}
                  </>
                ) : undefined
              }
              title={t('chat.input.editing.title')}
              detail={
                (editing.attachmentCount ?? 0) > 0
                  ? t('chat.input.editing.attachments', { number: editing.attachmentCount })
                  : undefined
              }
              cancelLabel={t('common.cancel')}
              onCancel={cancelEdit}
              testID="chat-input-editing-banner"
              cancelTestID="chat-input-editing-cancel"
            />
          </BackgroundPressExclusion>
        ) : null}
        {isPaintingMode && selectedModelItem ? (
          <PaintingInput
            onLinkPress={quoteActions?.previewQuote}
            canSend={
              !controls.isApprovalPending &&
              (!editing || (editing.canSaveAndResend !== false && canSendEdit)) &&
              !isSubmittingEdit &&
              canSend
            }
            dismissKeyboardOnSend={dismissKeyboardOnSend}
            menu={
              <ChatInputMenu
                key={agentId}
                agentId={agentId}
                defaultFolderId={defaultFolderId}
                enabled={!controls.isApprovalPending}
                media="images"
                mediaDisabled={Boolean(editing)}
              />
            }
            modelSelection={modelSelection}
            onCancel={cancelGeneration}
            onGenerate={generateImage}
            preparePrompt={prepareImagePrompt}
            onSubmissionSettled={finishImageAttempt}
            attachmentsEnabled={!editing}
            status={isBusy ? 'generating' : 'idle'}
          />
        ) : (
          <TextChatInput
            sessionId={sessionId}
            defaultFolderId={defaultFolderId}
            canClearDefaultSsh={Boolean(
              !sessionId && agent?.defaultSshProfileId && !isDraftSshCleared,
            )}
            draftModelId={draftModelId}
            sshDraftId={sshDraftId}
            mode={mode}
            contextUsage={contextUsage}
            canSendEdit={canSendEdit && editing?.canSaveAndResend !== false && !isSubmittingEdit}
            edit={edit}
            agentId={agentId}
            skillAction={skillAction}
            controls={textControls}
            dismissKeyboardOnSend={dismissKeyboardOnSend}
            placeholder={placeholder}
            providerSetupReturnTo={providerSetupReturnTo}
            reasoningEfforts={reasoningEfforts}
            reasoningSelection={reasoningSelection}
            replyModels={replyModels}
            agentModelAnswersInParallel={Boolean(agentModel && isTextGenerationModel(agentModel))}
            modelOverrideId={modelOverrideId}
            selectedModelId={selectedModelId}
            selectedModelItem={selectedModelItem}
            selectModel={selectModel}
            setReplyModels={setReplyModels}
          />
        )}
        {subscriptionModelSource && agentId && !isApprovalPending ? (
          <ChatSubscriptionModelPicker
            source={subscriptionModelSource}
            cloudState={modelPickerData.cloudState}
            agentId={agentId}
            sessionId={sessionId}
            modelId={selectedModelId}
            replyModels={replyModels}
            modelType={mode === 'minimal' ? 'text' : 'all'}
            onSelect={(modelId) => {
              setReplyModels(null);
              selectModel(modelId);
            }}
          />
        ) : null}
      </ContentStack>
    </PaintingInputProvider>
  );
});

const TextChatInput = memo(function TextChatInput({
  sessionId,
  defaultFolderId,
  draftModelId,
  mode,
  agentId,
  contextUsage,
  sshDraftId,
  canSendEdit,
  canClearDefaultSsh,
  edit,
  agentModelAnswersInParallel,
  skillAction,
  controls,
  dismissKeyboardOnSend,
  placeholder,
  providerSetupReturnTo,
  reasoningEfforts,
  reasoningSelection,
  replyModels,
  modelOverrideId,
  selectedModelId,
  selectedModelItem,
  selectModel,
  setReplyModels,
}: ChatInputProps & {
  defaultFolderId: string | null;
  draftModelId?: UniqueModelId;
  mode: AgentMode;
  canSendEdit: boolean;
  canClearDefaultSsh: boolean;
  /** Edit-session ownership lifted above the text/image presentation switch. */
  edit: ChatEditDraft;
  skillAction?: SkillAction;
  providerSetupReturnTo: string;
  reasoningEfforts: ReturnType<typeof useChatInputReasoningEfforts>;
  reasoningSelection: ReturnType<typeof useChatInputReasoningEffortSelection>;
  /** Models answering the next send in parallel, in pick order. */
  replyModels: readonly UniqueModelId[] | null;
  /** Whether the current single model can also answer alongside others. */
  agentModelAnswersInParallel: boolean;
  modelOverrideId?: UniqueModelId;
  /** The current conversation's single model. */
  selectedModelId: UniqueModelId | null;
  /** The model the composer shows, including the first parallel model when applicable. */
  selectedModelItem?: ModelPickerModelItem;
  selectModel: (modelId: UniqueModelId) => void;
  setReplyModels: (models: readonly UniqueModelId[] | null) => void;
}) {
  const quoteActions = useChatQuoteActions();
  const { t } = useTranslation();
  const router = useRouter();
  const ssh = useBackendModule('ssh');
  const sshContextId = sessionId ?? (sshDraftId ? `draft:${sshDraftId}` : undefined);
  const [sshPickerContext, setSshPickerContext] = useState<string | null>(null);
  const { cancel, canSend, compactContext, editMessage, isApprovalPending, isBusy, sendMessage } =
    controls;
  const { editing, submitEdit } = edit;
  const mcpApps = useMcpAppConversation();
  const openProviderSetup = useOpenProviderSetup(providerSetupReturnTo);
  const isParallel = replyModels !== null;
  const compatibleUsage = useMemo(
    () =>
      !isParallel &&
      selectedModelItem &&
      contextUsage &&
      !isImageGenerationModel(selectedModelItem.model) &&
      selectedModelItem.modelId === contextUsage.modelId &&
      selectedModelItem.model.providerId === contextUsage.providerId &&
      selectedModelItem.model.modelId === contextUsage.providerModelId
        ? deriveContextUsage(
            resolveContextInputBudget(selectedModelItem.model),
            contextUsage.tokens,
            contextUsage.estimated,
          )
        : undefined,
    [contextUsage, isParallel, selectedModelItem],
  );
  const { isReasoningEffortSelected, reasoningEffort, selectReasoningEffort } = reasoningSelection;
  const prepareSshPicker = useCallback(() => {
    let contextId = sshContextId;
    if (!contextId) {
      const id = randomUUID();
      router.setParams({ sshDraftId: id });
      contextId = `draft:${id}`;
    }
    setSshPickerContext(contextId);
  }, [router, sshContextId]);
  const isSshAvailable = mode === 'standard' && ssh.isAvailable();
  const modelPicker = useChatInputModelPicker({
    agentId,
    agentModelAnswersInParallel,
    enabled: !isApprovalPending,
    replyModels,
    selectedModelId,
    selectModel,
    setReplyModels,
  });
  const clearReplyModels = useCallback(() => setReplyModels(null), [setReplyModels]);
  const changeReasoningEffort = useCommittedCallback(
    (effort: Parameters<typeof selectReasoningEffort>[0]) => {
      if (!isApprovalPending) selectReasoningEffort(effort);
    },
  );
  const { close: closeModelPicker, open: openModelPicker } = modelPicker;
  const routeParams = useLocalSearchParams<
    ChatRouteParamsInput & { cloudModel?: string; cloudAnswerMessage?: string }
  >();
  const { cloudModel, cloudAnswerMessage } = routeParams;
  const route = parseChatRoute(routeParams);
  const cloudReturnTo =
    route.status === 'ready' ? chatReturnToHref(route.target) : providerSetupReturnTo;
  const focusSource = useOptionalComposerFocusSource();
  const { prepare: prepareSshTarget, prompt: restoreSshTarget } = useSshTargetRestore(
    sessionId,
    isSshAvailable && !isParallel,
    focusSource,
  );
  useFocusEffect(
    useCallback(() => {
      if (cloudModel && !cloudAnswerMessage) openModelPicker();
    }, [cloudAnswerMessage, cloudModel, openModelPicker]),
  );
  const dismissPicker = useCallback(() => {
    if (cloudModel && !cloudAnswerMessage) router.setParams({ cloudModel: undefined });
    closeModelPicker();
  }, [closeModelPicker, cloudAnswerMessage, cloudModel, router]);
  const handleStop = useCallback(() => {
    void cancel();
  }, [cancel]);
  const compactMessageId =
    sessionId && contextUsage?.canCompact && !editing ? contextUsage.messageId : undefined;
  const handleCompactContext = useMemo(
    () => (compactMessageId ? () => compactContext(compactMessageId) : undefined),
    [compactContext, compactMessageId],
  );
  const handleAddProvider = useCallback(() => {
    closeModelPicker();
    openProviderSetup();
  }, [closeModelPicker, openProviderSetup]);
  const handleSendPress = useCallback(
    async ({ attachments, text }: ComposerSendPayload) => {
      if (editing)
        return submitEdit(text, isBusy, (messageId) =>
          editMessage(
            buildEditUserMessageInput({
              sessionId,
              messageId,
              text,
              attachmentCount: attachments.length,
              mode,
              replyModels,
              modelOverrideId,
              selectedModelId,
              reasoningEfforts,
              reasoningSelection,
            }),
          ),
        );
      const attempt = quoteActions?.capture(text);
      try {
        const plugins =
          mode === 'standard' ? readPluginMentions(text) : { pluginReferences: [], text };
        // Skill parsing adjusts plugin offsets after removing the remaining link syntax.
        const {
          skills,
          skillAction,
          skillReferences,
          pluginReferences,
          text: prompt,
        } = mode === 'standard'
          ? readSkillMentions(plugins.text, plugins.pluginReferences)
          : { skills: [], skillAction: undefined, skillReferences: [], pluginReferences: [], text };
        const sshMentions = readSshMentions(prompt);
        if (isParallel && sshMentions.references.length > 0)
          throw new ParallelSshSendError('SSH requires a single reply model.');
        const sshPreparation = prepareSshTarget(sshMentions.references);
        if (sshPreparation?.ready) await sshPreparation.ready;
        const selectedSsh = ssh.getTarget(sshContextId ?? sshPickerContext ?? '');
        if (
          sshMentions.references.some(
            (reference) =>
              mode !== 'standard' ||
              !selectedSsh ||
              reference.id !== selectedSsh.profile.id ||
              reference.revision !== selectedSsh.profile.revision,
          )
        )
          throw new SshError('changed');
        // Selection chips come from Office previews in any mode; their parsing shifts earlier offsets.
        const selections = readSelectionMentions(sshMentions.text);
        const quoted = readQuoteMentions(selections.text, attempt?.fields.quotes);
        const shifted = <T extends { offset: number }>(references: T[]) =>
          references.map((reference) => ({
            ...reference,
            offset: quoted.shift(selections.shift(sshMentions.shift(reference.offset))),
          }));
        const parts = attachMessageQuote(
          toAgentInputParts(
            { attachments, text: quoted.text },
            shifted(pluginReferences),
            shifted(skillReferences),
            selections.selectionReferences.map((reference) => ({
              ...reference,
              offset: quoted.shift(reference.offset),
            })),
            sshMentions.sshReferences.map((reference) => ({
              ...reference,
              offset: quoted.shift(selections.shift(reference.offset)),
            })),
          ),
          quoted.quotes.length
            ? { quotes: quoted.quotes, quoteAuthor: attempt?.fields.quoteAuthor }
            : {},
        );
        const appContexts = mode === 'standard' ? (mcpApps?.snapshot() ?? []) : [];
        for (const context of appContexts)
          parts.push({ type: 'text', text: toMcpAppContextText(context) });
        const modelId = replyModels?.[0] ?? modelOverrideId;
        sshPreparation?.signal.throwIfAborted();
        const result = await sendMessage({
          parts,
          ...(!sessionId && draftModelId ? { sessionModelId: draftModelId } : {}),
          ...(skillAction ? { skillAction } : {}),
          ...(skills.length ? { skillIds: skills.map((skill) => skill.id) } : {}),
          ...(modelId ? { modelId } : {}),
          ...(replyModels ? { additionalModelIds: replyModels.slice(1) } : {}),
          ...(reasoningEfforts.length > 0 && selectedModelId
            ? {
                reasoningEffortModelId: selectedModelId,
                reasoningEffort: getChatInputReasoningEffortSnapshot(
                  reasoningEffort,
                  isReasoningEffortSelected,
                  reasoningEfforts,
                ),
              }
            : {}),
        });
        mcpApps?.consumed(appContexts);
        attempt?.finish(true);
        return result;
      } finally {
        attempt?.finish(false);
      }
    },
    [
      draftModelId,
      editMessage,
      editing,
      isBusy,
      isParallel,
      quoteActions,
      reasoningSelection,
      sessionId,
      isReasoningEffortSelected,
      mcpApps,
      mode,
      modelOverrideId,
      prepareSshTarget,
      reasoningEffort,
      reasoningEfforts,
      replyModels,
      selectedModelId,
      sendMessage,
      ssh,
      sshContextId,
      sshPickerContext,
      submitEdit,
    ],
  );
  const getSendErrorLabel = useCallback(
    (error: unknown) => {
      if (error instanceof SshError) return sshErrorLabel(error, t);
      const key = getSendErrorLabelKey(error);
      return key ? t(key) : undefined;
    },
    [t],
  );

  return (
    <>
      <ContentStack pointerEvents="box-none">
        <ChatInputEffortOverlay
          enabled={!isApprovalPending}
          onChange={changeReasoningEffort}
          reasoningEffort={reasoningEffort}
          reasoningEfforts={reasoningEfforts}
          selectionScope={JSON.stringify([agentId, sessionId, selectedModelId, isParallel])}
        >
          <ChatInputComposer
            canSend={
              !isApprovalPending &&
              canSendEdit &&
              Boolean(
                selectedModelItem &&
                (mode === 'standard' || !isImageGenerationModel(selectedModelItem.model)),
              ) &&
              canSend
            }
            dismissKeyboardOnSend={dismissKeyboardOnSend}
            getSendErrorLabel={getSendErrorLabel}
            onSend={handleSendPress}
            onStop={handleStop}
            streaming={isBusy}
            testID="chat-composer"
          >
            <ChatInputAccessories>
              <ContentStack>
                <ComposerAttachments />
                {mode === 'standard' ? <AudioAttachmentNotice /> : null}
                {mode === 'standard' ? <McpAppContextNotice /> : null}
              </ContentStack>
            </ChatInputAccessories>
            <ChatInputSurface
              attachmentMode={editing ? 'text-only' : undefined}
              contextUsage={compatibleUsage}
              contextUsageSessionId={sessionId}
              contextUsageMessageId={contextUsage?.messageId}
              contextStatus={contextUsage?.contextStatus}
              onCompactContext={handleCompactContext}
              compactDisabled={isBusy || controls.canSend === false}
              onLinkPress={quoteActions?.previewQuote}
              streaming={isBusy}
              placeholder={
                skillAction
                  ? t(skillAction === 'create' ? 'skills.create.hint' : 'skills.find.hint')
                  : placeholder
              }
              onStop={handleStop}
              leadingAction={
                <ChatInputMenu
                  key={`${agentId}:${mode}`}
                  agentId={agentId}
                  defaultFolderId={defaultFolderId}
                  enabled={!isApprovalPending}
                  media="all"
                  mediaDisabled={Boolean(editing)}
                  mode={mode}
                  onPickSsh={isSshAvailable && !editing ? prepareSshPicker : undefined}
                  promptAgentId={mode === 'standard' ? agentId : undefined}
                  showPlugins={mode === 'standard' && !isParallel && !editing}
                  skillAgentId={mode === 'standard' && !isParallel ? agentId : undefined}
                  sshContextId={sshPickerContext ?? sshContextId}
                  canClearDefaultSsh={canClearDefaultSsh}
                />
              }
              secondaryAction={
                <ChatInputModelPill
                  disabled={isApprovalPending}
                  model={selectedModelItem}
                  onClearReplyModels={clearReplyModels}
                  onPress={modelPicker.open}
                  replyModels={replyModels}
                />
              }
              trailingAction={
                reasoningEfforts.length ? (
                  <ChatInputEffortTrigger testID="chat-input-effort-gauge" />
                ) : undefined
              }
              dictation
            />
          </ChatInputComposer>
        </ChatInputEffortOverlay>
      </ContentStack>
      {restoreSshTarget ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) restoreSshTarget.decide('cancel');
          }}
          title={t('ssh.restoreTarget.title')}
        >
          <ContentStack gap="tight">
            <Typography.Description>
              {t('ssh.restoreTarget.description', { name: restoreSshTarget.profile.name })}
            </Typography.Description>
            <Typography.Compact format="code">
              {formatSshTarget(restoreSshTarget.profile, t)}
            </Typography.Compact>
            <Typography.Description>{t('ssh.permissions.chatNotice')}</Typography.Description>
          </ContentStack>
          <ContentStack gap="compact">
            <Button onPress={() => restoreSshTarget.decide('restore')}>
              {t('ssh.restoreTarget.confirm')}
            </Button>
            {restoreSshTarget.canForget ? (
              <Button variant="secondary" onPress={() => restoreSshTarget.decide('forget')}>
                {t('ssh.restoreTarget.forget')}
              </Button>
            ) : null}
            <Button variant="ghost" onPress={() => restoreSshTarget.decide('cancel')}>
              {t('common.cancel')}
            </Button>
          </ContentStack>
        </Dialog>
      ) : null}
      <ModelPickerDrawer
        // Parallel answers refuse image generation, so several models are chosen among text ones.
        modelType={mode === 'minimal' || modelPicker.multiSelect?.enabled ? 'text' : 'all'}
        multiSelect={modelPicker.multiSelect}
        open={modelPicker.isOpen}
        onAddProvider={handleAddProvider}
        onClose={dismissPicker}
        onSelect={modelPicker.select}
        selectedModelId={selectedModelId}
        loginReturnTo={cloudReturnTo}
        variant="chat"
      />
    </>
  );
});
