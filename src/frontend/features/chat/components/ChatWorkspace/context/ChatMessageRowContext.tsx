import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import type { ConversationMessage } from '@/frontend/appShell/conversation';

/**
 * The feature-owned state a transcript row renders beyond its `MessageListItem`.
 * LegendList refreshes a row only when its item or the list-wide `extraData`
 * changes, so this state reaches the row through its own keyed subscription.
 */
export type ChatSubscriptionPrompt = Readonly<{ planName?: string; open: () => void }>;

type KeyedSubscriptionPrompt = ChatSubscriptionPrompt & { messageId: string };
type KeyedFailureModelSwitch = Readonly<{ messageId: string; open: () => void }>;

export type ChatMessageRowState = Readonly<
  Pick<ConversationMessage, 'attachments' | 'tools'> & {
    /** Deferred source text cannot be translated until the full answer has arrived. */
    completeness?: ConversationMessage['completeness'];
    /** Tool status follows the source message, which can settle without new display parts. */
    messageState?: ConversationMessage['state'];
    /** Answers that can be regenerated or retried with the model previously used. */
    canRetry?: boolean;
    canAnswerWith?: boolean;
    /** Successful answers that can be edited in place. */
    canEditAnswer?: boolean;
    /** Sent questions the reader can branch and send again with edited text. */
    canEditQuestion?: boolean;
    isEditAnswerUnavailable?: boolean;
    isEditQuestionUnavailable?: boolean;
    showsTimestamp: boolean;
    showsDisclaimer: boolean;
    subscriptionPrompt?: ChatSubscriptionPrompt;
    failureModelSwitch?: () => void;
    /** Editing highlights a question and quiets its visible original continuation. */
    editingContext?: 'question' | 'continuation';
    startsEditingContinuation?: boolean;
    previousMessageId?: string;
    nextMessageId?: string;
    nextShowsTimestamp?: boolean;
  }
>;

type ChatMessageRows = ReadonlyMap<string, ChatMessageRowState>;

const EMPTY_ROW: ChatMessageRowState = { showsDisclaimer: false, showsTimestamp: false };
const TIMESTAMP_ONLY_ROW: ChatMessageRowState = { showsDisclaimer: false, showsTimestamp: true };

type MessageActionPolicy = {
  allowedModelIds: ReadonlySet<string> | null;
  isModelLocked: boolean;
  isSessionEditUnavailable: boolean;
};
export const ChatMessageRowActionPolicy = createContext<MessageActionPolicy | null>(null);

export function isRetryModelWithdrawn(
  message: ConversationMessage,
  allowedModelIds: ReadonlySet<string> | null,
): boolean {
  const modelId = message.actions.retry?.modelId;
  return Boolean(modelId && allowedModelIds && !allowedModelIds.has(modelId));
}

export function canAnswerWithModel(message: ConversationMessage, policy: MessageActionPolicy) {
  return Boolean(
    message.actions.answerWith &&
    (!policy.isModelLocked ||
      (policy.allowedModelIds?.size === 1 &&
        isRetryModelWithdrawn(message, policy.allowedModelIds))),
  );
}

function isSameRow(left: ChatMessageRowState, right: ChatMessageRowState) {
  return (
    left.canRetry === right.canRetry &&
    left.canAnswerWith === right.canAnswerWith &&
    left.canEditAnswer === right.canEditAnswer &&
    left.canEditQuestion === right.canEditQuestion &&
    left.isEditAnswerUnavailable === right.isEditAnswerUnavailable &&
    left.isEditQuestionUnavailable === right.isEditQuestionUnavailable &&
    left.editingContext === right.editingContext &&
    left.startsEditingContinuation === right.startsEditingContinuation &&
    left.completeness === right.completeness &&
    left.attachments === right.attachments &&
    left.messageState === right.messageState &&
    left.showsDisclaimer === right.showsDisclaimer &&
    left.subscriptionPrompt?.planName === right.subscriptionPrompt?.planName &&
    left.subscriptionPrompt?.open === right.subscriptionPrompt?.open &&
    left.failureModelSwitch === right.failureModelSwitch &&
    left.showsTimestamp === right.showsTimestamp &&
    left.previousMessageId === right.previousMessageId &&
    left.nextMessageId === right.nextMessageId &&
    left.nextShowsTimestamp === right.nextShowsTimestamp &&
    left.tools === right.tools
  );
}

/** Reuses every unchanged row state, and the whole map when no row changed. */
function reconcileRows(
  previous: ChatMessageRows,
  messages: readonly ConversationMessage[],
  timestampMessageIds: ReadonlySet<string>,
  actionPolicy: MessageActionPolicy | null,
  breakAfterMessageId?: string,
  editingMessageId?: string,
  disclaimerMessageId?: string,
  subscriptionPrompt?: KeyedSubscriptionPrompt,
  failureModelSwitch?: KeyedFailureModelSwitch,
): ChatMessageRows {
  const next = new Map<string, ChatMessageRowState>();
  const visibleMessages = messages.filter((message) => message.display.role !== 'system');
  const editingIndex = editingMessageId
    ? visibleMessages.findIndex((message) => message.key === editingMessageId)
    : -1;
  for (const [index, message] of visibleMessages.entries()) {
    const { actions } = message;
    const editAnswer = actions.editAnswer?.availability;
    const editQuestion = actions.editQuestion?.availability;
    const candidate: ChatMessageRowState = {
      canRetry: Boolean(
        actions.retry && !isRetryModelWithdrawn(message, actionPolicy?.allowedModelIds ?? null),
      ),
      canAnswerWith: actionPolicy
        ? canAnswerWithModel(message, actionPolicy)
        : Boolean(actions.answerWith),
      canEditAnswer: Boolean(actions.editAnswer),
      canEditQuestion: Boolean(actions.editQuestion),
      isEditAnswerUnavailable: Boolean(
        editAnswer &&
        (actionPolicy?.isSessionEditUnavailable ||
          (editAnswer.state === 'disabled' && editAnswer.reason !== 'busy')),
      ),
      isEditQuestionUnavailable: Boolean(
        editQuestion &&
        (actionPolicy?.isSessionEditUnavailable ||
          (editQuestion.state === 'disabled' && editQuestion.reason !== 'busy')),
      ),
      editingContext:
        editingIndex < 0 || index < editingIndex
          ? undefined
          : index === editingIndex
            ? 'question'
            : 'continuation',
      startsEditingContinuation: editingIndex >= 0 && index === editingIndex + 1,
      completeness: message.completeness,
      attachments: message.attachments,
      messageState: message.state,
      showsDisclaimer: message.key === disclaimerMessageId,
      subscriptionPrompt:
        message.key === subscriptionPrompt?.messageId ? subscriptionPrompt : undefined,
      failureModelSwitch:
        message.key === failureModelSwitch?.messageId ? failureModelSwitch.open : undefined,
      showsTimestamp: timestampMessageIds.has(message.key),
      tools: message.tools,
      previousMessageId:
        visibleMessages[index - 1]?.key === breakAfterMessageId
          ? undefined
          : visibleMessages[index - 1]?.key,
      nextMessageId:
        message.key === breakAfterMessageId ? undefined : visibleMessages[index + 1]?.key,
      nextShowsTimestamp: visibleMessages[index + 1]
        ? timestampMessageIds.has(visibleMessages[index + 1].key)
        : false,
    };
    const existing = previous.get(message.key);
    next.set(message.key, existing && isSameRow(existing, candidate) ? existing : candidate);
  }
  // Rows shown before their source message arrives, such as a pending send.
  for (const id of timestampMessageIds) {
    if (!next.has(id)) next.set(id, TIMESTAMP_ONLY_ROW);
  }

  if (next.size !== previous.size) return next;
  for (const [id, row] of next) {
    if (previous.get(id) !== row) return next;
  }
  return previous;
}

type ChatMessageRowSource = Readonly<{
  get: (messageId: string) => ChatMessageRowState;
  getRows: () => ChatMessageRows;
  subscribeAll: (listener: () => void) => () => void;
  /** Records rows for descendants rendering in the same pass. */
  record: (
    messages: readonly ConversationMessage[],
    timestampMessageIds: ReadonlySet<string>,
    actionPolicy: MessageActionPolicy | null,
    breakAfterMessageId?: string,
    editingMessageId?: string,
    disclaimerMessageId?: string,
    subscriptionPrompt?: KeyedSubscriptionPrompt,
    failureModelSwitch?: KeyedFailureModelSwitch,
  ) => void;
  /** Wakes only rows whose state changed since the last publish. */
  publish: () => void;
  subscribe: (messageId: string, listener: () => void) => () => void;
}>;

function createChatMessageRowSource(): ChatMessageRowSource {
  let rows: ChatMessageRows = new Map();
  let publishedRows = rows;
  const all = new Set<() => void>();
  const listenersById = new Map<string, Set<() => void>>();
  return {
    get: (messageId) => rows.get(messageId) ?? EMPTY_ROW,
    getRows: () => rows,
    subscribeAll: (listener) => {
      all.add(listener);
      return () => all.delete(listener);
    },
    record: (
      messages,
      timestampMessageIds,
      actionPolicy,
      breakAfterMessageId,
      editingMessageId,
      disclaimerMessageId,
      subscriptionPrompt,
      failureModelSwitch,
    ) => {
      rows = reconcileRows(
        rows,
        messages,
        timestampMessageIds,
        actionPolicy,
        breakAfterMessageId,
        editingMessageId,
        disclaimerMessageId,
        subscriptionPrompt,
        failureModelSwitch,
      );
    },
    publish: () => {
      if (publishedRows === rows) return;
      const previousRows = publishedRows;
      publishedRows = rows;
      for (const listener of all) listener();
      for (const [messageId, listeners] of listenersById) {
        if (previousRows.get(messageId) === rows.get(messageId)) continue;
        for (const listener of listeners) listener();
      }
    },
    subscribe: (messageId, listener) => {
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

const ChatMessageRowContext = createContext<ChatMessageRowSource | null>(null);
const unsubscribeNothing = () => {};

export function ChatMessageRowProvider({
  children,
  messages,
  timestampMessageIds,
  breakAfterMessageId,
  editingMessageId,
  disclaimerMessageId,
  subscriptionPrompt,
  failureModelSwitch,
}: PropsWithChildren<{
  messages: readonly ConversationMessage[];
  timestampMessageIds: ReadonlySet<string>;
  breakAfterMessageId?: string;
  editingMessageId?: string;
  disclaimerMessageId?: string;
  subscriptionPrompt?: KeyedSubscriptionPrompt;
  failureModelSwitch?: KeyedFailureModelSwitch;
}>) {
  const [source] = useState(createChatMessageRowSource);
  const actionPolicy = use(ChatMessageRowActionPolicy);
  // Rows whose items changed in this commit render with the new state directly;
  // the publish reaches the remaining rows whose own state changed.
  source.record(
    messages,
    timestampMessageIds,
    actionPolicy,
    breakAfterMessageId,
    editingMessageId,
    disclaimerMessageId,
    subscriptionPrompt,
    failureModelSwitch,
  );
  // The policy also changes when observation fails while a history page keeps its messages.
  useLayoutEffect(() => {
    source.publish();
  }, [
    actionPolicy,
    breakAfterMessageId,
    disclaimerMessageId,
    editingMessageId,
    failureModelSwitch,
    messages,
    source,
    subscriptionPrompt,
    timestampMessageIds,
  ]);

  return <ChatMessageRowContext value={source}>{children}</ChatMessageRowContext>;
}

const emptyRows = (): undefined => undefined;
const subscribeNothing = () => unsubscribeNothing;

/** The embedded reader has one view for the window, hence one subscription instead of one per row. */
export function useChatMessageRows() {
  const source = use(ChatMessageRowContext);
  return useSyncExternalStore<ChatMessageRows | undefined>(
    source?.subscribeAll ?? subscribeNothing,
    source?.getRows ?? emptyRows,
  );
}

export function useChatMessageRow(messageId: string) {
  const source = use(ChatMessageRowContext);
  const subscribe = useCallback(
    (listener: () => void) => (source ? source.subscribe(messageId, listener) : unsubscribeNothing),
    [messageId, source],
  );
  const getSnapshot = useCallback(
    () => (source ? source.get(messageId) : EMPTY_ROW),
    [messageId, source],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
