import { useAlert, useToast } from '@cherrystudio/ui/components';
import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import type {
  ConversationMessage,
  ConversationSnapshot,
  ConversationAction,
} from '@/frontend/appShell/conversation';
import { conversationHref } from '@/frontend/appShell/navigation/chat';
import { ModelPickerDrawer, type ModelPickerModelItem } from '@/frontend/components/ModelPicker';
import { useModelChoice } from '@/frontend/components/Policy';
import { usePreference } from '@/frontend/data/hooks';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useKeyedAsyncActions } from '@/frontend/hooks/useKeyedAsyncActions';
import { createDebouncedAction } from '@/frontend/utils/scheduling';
import type { SpeechSourceRef } from '@/shared/contracts/voice';
import { loggerService } from '@/shared/core/logger/LoggerService';
import {
  type AssistantMessageToolbarConfig,
  normalizeAssistantMessageToolbarConfig,
} from '@/shared/data/types/assistantMessageToolbar';

import { useChatEditing } from '../../../context/ChatEditingProvider';
import { editReplyHref } from '../../../editReply/editReplyRoute';
import { useIsChatShareSelecting } from '../../../share/chatShareSelection';
import type { ChatShareTranslations } from '../../../share/chatShareTarget';
import type { SpeechContext } from '../../../voice/useMessageSpeech';
import { getSendErrorCodeLabelKey } from '../../ChatInput/utils/sendErrorLabel';
import { AssistantToolbarManageSheet } from '../components/AssistantToolbarManageSheet';
import { useMessageTranslationStore } from '../translation/MessageTranslationProvider';
import { copyAssistantMessageText } from '../utils/copyAssistantMessageText';

const COPIED_FEEDBACK_DURATION_MS = 1_200;
const EMPTY_MESSAGE_IDS: ReadonlySet<string> = new Set();
/** Matches the Session title column, which the fork input also caps at 255. */
const SESSION_TITLE_MAX_LENGTH = 255;
const logger = loggerService.withContext('AssistantMessageActions');

/** The visible text an edit starts from; mentions arrive as their label text. */
function editInitialText(message: ConversationMessage): string {
  return message.state === 'pending'
    ? ''
    : copyAssistantMessageText(message.display.data.parts ?? []);
}

function isRetryModelWithdrawn(
  message: ConversationMessage,
  allowedModelIds: ReadonlySet<string> | null,
): boolean {
  const modelId = message.actions.retry?.modelId;
  return Boolean(modelId && allowedModelIds && !allowedModelIds.has(modelId));
}

type AssistantMessageActionsState = {
  toolbarConfig: AssistantMessageToolbarConfig;
  isAssistantToolbarEnabled: boolean;
  /** Conversation source owning active read-aloud state checks on message toolbars. */
  speechSource?: SpeechSourceRef;
  /** A running turn owns the transcript; its rows must not disappear underneath it. */
  isDeleteDisabled: boolean;
  /** Editing is refused while the Session has unfinished work or is re-synchronizing. */
  isEditAnswerDisabled: boolean;
  isEditQuestionDisabled: boolean;
  isRetryDisabled: boolean;
  /** Answers that can be regenerated or retried with the model previously used. */
  retryableMessageIds: ReadonlySet<string>;
  answerableMessageIds: ReadonlySet<string>;
  /** Successful answers that can be edited in place. */
  editableAnswerIds: ReadonlySet<string>;
  /** Sent questions the reader can branch and send again with edited text. */
  editableQuestionIds: ReadonlySet<string>;
};

type AssistantMessageActions = {
  openToolbarManager: () => void;
  /** Resolves conversation and agent metadata on demand when read-aloud starts. */
  getSpeechContext?: () => SpeechContext | undefined;
  editAnswer?: (input: { messageId: string }) => void;
  retryAssistantMessage?: (input: { messageId: string }) => void;
  shareAssistantMessage: (input: { messageId: string }) => void;
  copyAssistantMessage: (input: {
    messageId: string;
    text: string;
    notifySuccess?: boolean;
  }) => void;
  /** Copies the transcript up to this message into a new chat and opens it. */
  forkFromAssistantMessage?: (input: { messageId: string }) => void;
  deleteMessageTurn?: (input: { turnId: string; messageId: string }) => void;
  /**
   * Shows another alternative at a branch point, restoring its own continuation. Resolves whether
   * the choice was applied.
   */
  selectBranch?: (input: { messageId: string; targetId: string }) => Promise<boolean>;
  /** Chooses a model that adds one more answer to this answer's question. */
  answerWithModel?: (input: { messageId: string }) => void;
  /** Opens the composer to branch and resubmit a previously sent question. */
  editQuestion?: (input: { messageId: string }) => void;
};

const AssistantMessageActionsStateContext = createContext<AssistantMessageActionsState | null>(
  null,
);
const AssistantMessageActionsContext = createContext<AssistantMessageActions | null>(null);
const CopiedMessageContext = createContext<ReturnType<typeof createCopiedMessageStore> | null>(
  null,
);

function createCopiedMessageStore() {
  let copiedId: string | undefined;
  const listenersById = new Map<string, Set<() => void>>();

  function setCopiedId(nextId: string | undefined) {
    if (copiedId === nextId) return;
    const previousId = copiedId;
    copiedId = nextId;
    if (previousId !== undefined) listenersById.get(previousId)?.forEach((listener) => listener());
    if (nextId !== undefined) listenersById.get(nextId)?.forEach((listener) => listener());
  }

  const expiry = createDebouncedAction(() => setCopiedId(undefined), COPIED_FEEDBACK_DURATION_MS);
  return {
    isCopied: (messageId: string) => copiedId === messageId,
    show(messageId: string) {
      expiry.schedule();
      setCopiedId(messageId);
    },
    clear() {
      expiry.cancel();
      setCopiedId(undefined);
    },
    subscribe(messageId: string, listener: () => void) {
      let listeners = listenersById.get(messageId);
      if (!listeners) {
        listeners = new Set();
        listenersById.set(messageId, listeners);
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) listenersById.delete(messageId);
      };
    },
  };
}

function useStableMessageIds(ids: ReadonlySet<string>): ReadonlySet<string> {
  const nextIds = ids.size ? ids : EMPTY_MESSAGE_IDS;
  const [previousIds, setPreviousIds] = useState(nextIds);
  if (previousIds === nextIds) return previousIds;
  if (previousIds.size === nextIds.size) {
    let match = true;
    for (const id of nextIds) {
      if (!previousIds.has(id)) {
        match = false;
        break;
      }
    }
    if (match) return previousIds;
  }
  setPreviousIds(nextIds);
  return nextIds;
}

function useMessageActionEligibility(
  messages: readonly ConversationMessage[],
  allowedModelIds: ReadonlySet<string> | null,
  isModelLocked: boolean,
) {
  const eligibility = useMemo(() => {
    const retryableMessageIds = new Set<string>();
    const answerableMessageIds = new Set<string>();
    const editableAnswerIds = new Set<string>();
    const editableQuestionIds = new Set<string>();
    let hasDisabledEditAnswer = false;
    let hasDisabledEditQuestion = false;
    let hasFork = false;
    let hasDelete = false;
    let hasSelectBranch = false;
    const canReplaceWithdrawnModel = allowedModelIds?.size === 1;

    for (const message of messages) {
      const { key, actions } = message;
      const isWithdrawn = isRetryModelWithdrawn(message, allowedModelIds);
      if (actions.retry && !isWithdrawn) retryableMessageIds.add(key);
      if (actions.answerWith && (!isModelLocked || (canReplaceWithdrawnModel && isWithdrawn))) {
        answerableMessageIds.add(key);
      }
      if (actions.editAnswer) {
        editableAnswerIds.add(key);
        hasDisabledEditAnswer ||= actions.editAnswer.availability.state !== 'enabled';
      }
      if (actions.editQuestion) {
        editableQuestionIds.add(key);
        hasDisabledEditQuestion ||= actions.editQuestion.availability.state !== 'enabled';
      }
      hasFork ||= Boolean(actions.fork);
      hasDelete ||= Boolean(actions.remove);
      hasSelectBranch ||= Boolean(actions.select);
    }

    return {
      retryableMessageIds,
      answerableMessageIds,
      editableAnswerIds,
      editableQuestionIds,
      hasDisabledEditAnswer,
      hasDisabledEditQuestion,
      hasFork,
      hasDelete,
      hasSelectBranch,
    };
  }, [messages, allowedModelIds, isModelLocked]);

  // A streamed transcript update keeps the row context stable when membership is unchanged.
  return {
    ...eligibility,
    retryableMessageIds: useStableMessageIds(eligibility.retryableMessageIds),
    answerableMessageIds: useStableMessageIds(eligibility.answerableMessageIds),
    editableAnswerIds: useStableMessageIds(eligibility.editableAnswerIds),
    editableQuestionIds: useStableMessageIds(eligibility.editableQuestionIds),
  };
}

type AssistantMessageActionsProviderProps = PropsWithChildren<{
  assistantName?: string;
  isAssistantToolbarEnabled: boolean;
  /** Opens the source-owned share selector; absent while no Session exists. */
  onShare?: (messageId: string, translations?: ChatShareTranslations) => void;
  /** The local Session whose answers open in the reply editor. */
  sessionId?: string;
  speechSource?: SpeechSourceRef;
  snapshot: ConversationSnapshot;
  messages: readonly ConversationMessage[];
}>;

export function AssistantMessageActionsProvider({
  assistantName,
  children,
  isAssistantToolbarEnabled,
  onShare,
  sessionId,
  speechSource,
  snapshot,
  messages,
}: AssistantMessageActionsProviderProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { alert } = useAlert();
  const translationStore = useMessageTranslationStore();
  const runAction = useKeyedAsyncActions();
  const isSelecting = useIsChatShareSelecting();
  // The answer whose question the model picker adds an answer to.
  const [pickedMessageId, setAnsweringMessageId] = useState<string>();
  const { cloudAnswerMessage } = useLocalSearchParams<{ cloudAnswerMessage?: string }>();
  const answeringMessageId = cloudAnswerMessage || pickedMessageId;
  const { allowedModelIds, isLocked: isModelLocked } = useModelChoice();
  const {
    retryableMessageIds,
    answerableMessageIds,
    editableAnswerIds,
    editableQuestionIds,
    hasDisabledEditAnswer,
    hasDisabledEditQuestion,
    hasFork,
    hasDelete,
    hasSelectBranch,
  } = useMessageActionEligibility(messages, allowedModelIds, isModelLocked);
  const isBusy =
    isSelecting ||
    Boolean(snapshot.isSubmitting) ||
    snapshot.executions.some(
      (execution) =>
        execution.state === 'running' ||
        execution.state === 'awaiting-approval' ||
        execution.state === 'awaiting-input' ||
        execution.state === 'finalizing',
    );
  // Rows receive these handlers through context. The transcript and snapshot
  // change on every streamed update, so the handlers read them when invoked;
  // only whether an action exists or is enabled reaches rows as rendered state.
  const latest = useRef({
    alert,
    assistantName,
    isBusy,
    messages,
    onShare,
    snapshot,
    t,
    toast,
  });
  useLayoutEffect(() => {
    latest.current = {
      alert,
      assistantName,
      isBusy,
      messages,
      onShare,
      snapshot,
      t,
      toast,
    };
  });

  const run = useCallback(
    async <Input, Output>(
      key: string,
      action: ConversationAction<Input, Output> | undefined,
      value: Input,
      errorLabel: 'retryFailed' | 'forkFailed' | 'deleteFailed' | 'branchFailed' | 'editFailed',
      applied?: (result: Output) => void,
    ) => {
      if (!action || action.availability.state !== 'enabled') return false;
      return (
        (await runAction(key, async (isCurrent) => {
          try {
            const outcome = await action.execute(value);
            if (!isCurrent()) return false;
            const { t: translate, toast: currentToast } = latest.current;
            if (outcome.state === 'applied') {
              applied?.(outcome.value);
              return true;
            }
            // A retry the user stopped before its turn was reserved did not fail.
            if (
              (outcome.state === 'rejected' && outcome.failure.detail?.code !== 'CANCELLED') ||
              outcome.state === 'interrupted'
            )
              currentToast.show({
                label: translate(
                  (outcome.state === 'rejected' &&
                    getSendErrorCodeLabelKey(outcome.failure.detail?.code)) ||
                    `chat.messageActions.${errorLabel}`,
                ),
                variant: 'danger',
              });
            return false;
          } catch (error) {
            logger.error('Conversation message action failed', error as Error);
            if (isCurrent())
              latest.current.toast.show({
                label: latest.current.t(`chat.messageActions.${errorLabel}`),
                variant: 'danger',
              });
            return false;
          }
        })) ?? false
      );
    },
    [runAction],
  );
  const share = useCallback(
    ({ messageId }: { messageId: string }) => {
      const { onShare: openShare } = latest.current;
      if (!openShare) return;
      Keyboard.dismiss();
      openShare(messageId, translationStore?.getExpandedTranslations());
    },
    [translationStore],
  );
  const edit = useCallback(
    ({ messageId }: { messageId: string }) => {
      const current = latest.current;
      const message = current.messages.find((message) => message.key === messageId);
      if (
        !sessionId ||
        current.isBusy ||
        message?.actions.editAnswer?.availability.state !== 'enabled'
      )
        return;
      Keyboard.dismiss();
      router.push(editReplyHref({ sessionId, messageId }));
    },
    [sessionId],
  );
  const retry = useCallback(
    ({ messageId }: { messageId: string }) => {
      const current = latest.current;
      if (current.isBusy) return;
      const action = current.messages.find((message) => message.key === messageId)?.actions.retry;
      void run(`retry:${messageId}`, action, undefined, 'retryFailed', (ref) => {
        if (ref) router.replace(conversationHref(ref));
      });
    },
    [run],
  );
  const fork = useCallback(
    ({ messageId }: { messageId: string }) => {
      const current = latest.current;
      const sourceTitle = current.snapshot.title.trim();
      const title = sourceTitle
        ? current
            .t('chat.fork.sessionTitle', { title: sourceTitle })
            .slice(0, SESSION_TITLE_MAX_LENGTH)
        : undefined;
      void run(
        `fork:${messageId}`,
        current.messages.find((message) => message.key === messageId)?.actions.fork,
        { title },
        'forkFailed',
        (ref) => router.replace(conversationHref(ref)),
      );
    },
    [run],
  );
  const remove = useCallback(
    ({ turnId, messageId }: { turnId: string; messageId: string }) => {
      const current = latest.current;
      const message = current.messages.find(
        (message) =>
          message.key === messageId && message.display.turnId === turnId && message.actions.remove,
      );
      if (!message || current.isBusy) return;
      current.alert.confirm({
        confirmLabel: current.t('common.delete'),
        description: current.t('chat.messageActions.deleteMessage'),
        role: 'destructive',
        title: current.t('chat.messageActions.deleteTitle'),
        onConfirm: () => {
          void run(`delete:${turnId}`, message.actions.remove, undefined, 'deleteFailed');
        },
      });
    },
    [run],
  );
  const selectBranch = useCallback(
    ({ messageId, targetId }: { messageId: string; targetId: string }) => {
      const action = latest.current.messages.find((message) => message.key === messageId)?.actions
        .select;
      // Keyed by target too: a quick second choice is the one the reader wants, not a duplicate.
      return run(
        `select:${messageId}:${targetId}`,
        action,
        { messageId: targetId },
        'branchFailed',
      );
    },
    [run],
  );
  const answerWithModel = useCallback(({ messageId }: { messageId: string }) => {
    if (!latest.current.isBusy) setAnsweringMessageId(messageId);
  }, []);
  const closeAnswerModelPicker = useCallback(() => {
    setAnsweringMessageId(undefined);
    if (cloudAnswerMessage)
      router.setParams({ cloudAnswerMessage: undefined, cloudModel: undefined });
  }, [cloudAnswerMessage]);
  const answerWith = useCallback(
    (item: ModelPickerModelItem) => {
      const messageId = answeringMessageId;
      closeAnswerModelPicker();
      const current = latest.current;
      if (!messageId || current.isBusy) return;
      const action = current.messages.find((message) => message.key === messageId)?.actions
        .answerWith;
      void run(`answer:${messageId}`, action, { modelId: item.modelId }, 'retryFailed');
    },
    [answeringMessageId, closeAnswerModelPicker, run],
  );
  const answeringMessage = answeringMessageId
    ? messages.find((message) => message.key === answeringMessageId)
    : undefined;
  // The composer owns the editing session: its draft becomes the question and
  // its current send settings define the new answer.
  const { beginEdit } = useChatEditing();
  const editQuestion = useCallback(
    ({ messageId }: { messageId: string }) => {
      if (latest.current.isBusy) return;
      const message = latest.current.messages.find((message) => message.key === messageId);
      if (message?.actions.editQuestion?.availability.state === 'enabled')
        beginEdit({
          messageId,
          initialText: editInitialText(message),
          attachmentCount: (message.display.data.parts ?? []).filter((part) => part.type === 'file')
            .length,
        });
    },
    [beginEdit],
  );
  const getSpeechContext = useCallback((): SpeechContext | undefined => {
    const { assistantName: currentAssistantName, snapshot: currentSnapshot } = latest.current;
    const snapshotTitle = currentSnapshot.title.trim();
    return snapshotTitle || currentAssistantName
      ? {
          ...(snapshotTitle ? { title: snapshotTitle } : {}),
          ...(currentAssistantName ? { subtitle: currentAssistantName } : {}),
        }
      : undefined;
  }, []);
  return (
    <ChatMessageActionsProvider
      isAssistantToolbarEnabled={isAssistantToolbarEnabled && !isSelecting}
      getSpeechContext={getSpeechContext}
      speechSource={speechSource}
      onShare={share}
      onEditAnswer={editableAnswerIds.size ? edit : undefined}
      editableAnswerIds={editableAnswerIds}
      editableQuestionIds={editableQuestionIds}
      isEditAnswerDisabled={isBusy || hasDisabledEditAnswer}
      isEditQuestionDisabled={isBusy || hasDisabledEditQuestion}
      onFork={hasFork ? fork : undefined}
      onDelete={hasDelete ? remove : undefined}
      onRetry={retryableMessageIds.size ? retry : undefined}
      onSelectBranch={hasSelectBranch ? selectBranch : undefined}
      onAnswerWithModel={answerableMessageIds.size ? answerWithModel : undefined}
      onEditQuestion={editableQuestionIds.size ? editQuestion : undefined}
      isDeleteDisabled={isBusy}
      isRetryDisabled={isBusy}
      retryableMessageIds={retryableMessageIds}
      answerableMessageIds={answerableMessageIds}
    >
      {children}
      {answeringMessage ? (
        <ModelPickerDrawer
          modelType={isRetryModelWithdrawn(answeringMessage, allowedModelIds) ? 'all' : 'text'}
          onClose={closeAnswerModelPicker}
          onSelect={answerWith}
          open
          selectedModelId={answeringMessage.display.model?.id ?? null}
          loginReturnTo={
            sessionId
              ? '/?' +
                new URLSearchParams({
                  sessionId,
                  cloudAnswerMessage: answeringMessage.key,
                }).toString()
              : undefined
          }
          title={t('chat.messageActions.answerWith')}
          variant="chat"
        />
      ) : null}
    </ChatMessageActionsProvider>
  );
}

/** Presentation actions shared by local and PC-owned conversations. */
export function ChatMessageActionsProvider({
  children,
  isAssistantToolbarEnabled,
  getSpeechContext,
  speechSource,
  onShare: shareAssistantMessage,
  onEditAnswer: editAnswer,
  onFork: forkFromAssistantMessage,
  onDelete: deleteMessageTurn,
  onRetry: retryAssistantMessage,
  onSelectBranch: selectBranch,
  onAnswerWithModel: answerWithModel,
  onEditQuestion: editQuestion,
  isDeleteDisabled = true,
  isRetryDisabled = true,
  retryableMessageIds = EMPTY_MESSAGE_IDS,
  answerableMessageIds = EMPTY_MESSAGE_IDS,
  editableAnswerIds = EMPTY_MESSAGE_IDS,
  editableQuestionIds = EMPTY_MESSAGE_IDS,
  isEditAnswerDisabled = true,
  isEditQuestionDisabled = true,
}: PropsWithChildren<{
  isAssistantToolbarEnabled: boolean;
  getSpeechContext?: AssistantMessageActions['getSpeechContext'];
  speechSource?: SpeechSourceRef;
  onShare: AssistantMessageActions['shareAssistantMessage'];
  onEditAnswer?: AssistantMessageActions['editAnswer'];
  onFork?: AssistantMessageActions['forkFromAssistantMessage'];
  onDelete?: AssistantMessageActions['deleteMessageTurn'];
  onRetry?: AssistantMessageActions['retryAssistantMessage'];
  onSelectBranch?: AssistantMessageActions['selectBranch'];
  onAnswerWithModel?: AssistantMessageActions['answerWithModel'];
  onEditQuestion?: AssistantMessageActions['editQuestion'];
  isDeleteDisabled?: boolean;
  isEditAnswerDisabled?: boolean;
  isEditQuestionDisabled?: boolean;
  isRetryDisabled?: boolean;
  retryableMessageIds?: ReadonlySet<string>;
  answerableMessageIds?: ReadonlySet<string>;
  editableAnswerIds?: ReadonlySet<string>;
  editableQuestionIds?: ReadonlySet<string>;
}>) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [rawToolbarConfig, setToolbarConfig] = usePreference('ui.chat.assistant_toolbar_actions');
  const toolbarConfig = useMemo(
    () => normalizeAssistantMessageToolbarConfig(rawToolbarConfig),
    [rawToolbarConfig],
  );
  const [isToolbarManagerMounted, setIsToolbarManagerMounted] = useState(false);
  const [isToolbarManagerOpen, setIsToolbarManagerOpen] = useState(false);
  const openToolbarManager = useCallback(() => {
    Keyboard.dismiss();
    setIsToolbarManagerMounted(true);
    setIsToolbarManagerOpen(true);
  }, []);
  const closeToolbarManager = useCallback(() => setIsToolbarManagerOpen(false), []);
  const handleToolbarManagerClosed = useCallback(() => setIsToolbarManagerMounted(false), []);
  const changeToolbarConfig = useCallback(
    (next: AssistantMessageToolbarConfig) => {
      void setToolbarConfig(next, { optimistic: true }).catch(() => {
        toast.show({ label: t('common.reorderFailed'), variant: 'danger' });
      });
    },
    [setToolbarConfig, t, toast],
  );
  const [copiedMessages] = useState(createCopiedMessageStore);
  useLayoutEffect(() => copiedMessages.clear, [copiedMessages]);
  const { run: runCopy } = useAsyncAction({ mode: 'replace' });

  const copyAssistantMessage = useCallback(
    ({
      messageId,
      text,
      notifySuccess,
    }: Parameters<AssistantMessageActions['copyAssistantMessage']>[0]) => {
      void runCopy(async ({ isCurrent }) => {
        try {
          await Clipboard.setStringAsync(text);
          if (!isCurrent()) return;
          copiedMessages.show(messageId);
          if (notifySuccess) {
            toast.show({ label: t('chat.messageActions.copied'), variant: 'success' });
          }
        } catch (error) {
          logger.error('Copy assistant message failed', error as Error);
          if (isCurrent()) {
            toast.show({ label: t('chat.messageActions.copyFailed'), variant: 'danger' });
          }
        }
      });
    },
    [copiedMessages, runCopy, t, toast],
  );

  const stateValue = useMemo(
    () => ({
      answerableMessageIds,
      editableAnswerIds,
      editableQuestionIds,
      isAssistantToolbarEnabled,
      isDeleteDisabled,
      isEditAnswerDisabled,
      isEditQuestionDisabled,
      isRetryDisabled,
      retryableMessageIds,
      speechSource,
      toolbarConfig,
    }),
    [
      answerableMessageIds,
      editableAnswerIds,
      editableQuestionIds,
      isAssistantToolbarEnabled,
      isDeleteDisabled,
      isEditAnswerDisabled,
      isEditQuestionDisabled,
      isRetryDisabled,
      retryableMessageIds,
      speechSource,
      toolbarConfig,
    ],
  );
  const actionsValue = useMemo(
    () => ({
      answerWithModel,
      editAnswer,
      copyAssistantMessage,
      deleteMessageTurn,
      editQuestion,
      forkFromAssistantMessage,
      getSpeechContext,
      retryAssistantMessage,
      selectBranch,
      shareAssistantMessage,
      openToolbarManager,
    }),
    [
      answerWithModel,
      editAnswer,
      copyAssistantMessage,
      deleteMessageTurn,
      editQuestion,
      forkFromAssistantMessage,
      getSpeechContext,
      retryAssistantMessage,
      selectBranch,
      shareAssistantMessage,
      openToolbarManager,
    ],
  );

  return (
    <AssistantMessageActionsStateContext value={stateValue}>
      <AssistantMessageActionsContext value={actionsValue}>
        <CopiedMessageContext value={copiedMessages}>{children}</CopiedMessageContext>
        {isToolbarManagerMounted ? (
          <AssistantToolbarManageSheet
            config={toolbarConfig}
            onChange={changeToolbarConfig}
            onClose={closeToolbarManager}
            onClosed={handleToolbarManagerClosed}
            open={isAssistantToolbarEnabled && isToolbarManagerOpen}
          />
        ) : null}
      </AssistantMessageActionsContext>
    </AssistantMessageActionsStateContext>
  );
}

export function useAssistantMessageActionsState() {
  const context = use(AssistantMessageActionsStateContext);

  if (!context) {
    throw new Error(
      'useAssistantMessageActionsState must be used within AssistantMessageActionsProvider',
    );
  }

  return context;
}

export function useIsMessageCopied(messageId: string) {
  const store = use(CopiedMessageContext);
  if (!store) throw new Error('useIsMessageCopied must be used within ChatMessageActionsProvider');

  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(messageId, listener),
    [messageId, store],
  );
  const getSnapshot = useCallback(() => store.isCopied(messageId), [messageId, store]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useAssistantMessageActions() {
  const context = use(AssistantMessageActionsContext);

  if (!context) {
    throw new Error(
      'useAssistantMessageActions must be used within AssistantMessageActionsProvider',
    );
  }

  return context;
}
