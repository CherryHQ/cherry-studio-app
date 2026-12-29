import { useCallback, useMemo, useState } from 'react';

import {
  type ConversationHistoryView,
  type ConversationMessage,
  type ConversationSnapshot,
  usePersistedConversationReconciliation,
} from '@/frontend/appShell/conversation';
import { getChatSearchMatch } from '@/frontend/appShell/navigation/chat';
import type { MessageListItem } from '@/frontend/components/Message';
import { useApiClient } from '@/frontend/data';
import type {
  AgentContextUsage,
  AgentMessagePart,
  AgentMessageView,
} from '@/shared/contracts/agent';

import { mergeAgentMessageViews } from './agentMessageProjection';
import { useAgentChatClient, useAgentSessionState } from './ChatProvider';
import { createLocalCitationReader } from './localCitationReader';
import { createLocalConversationProjector } from './localConversationView';
import {
  readQuestionAnswers,
  selectedBranchMessages,
  selectedLiveMessages,
  withLiveSiblings,
} from './messageTreeView';
import {
  type MessageNavigation,
  useAgentMessageHistoryWindow,
} from './useAgentMessageHistoryWindow';

const EMPTY_RESOURCE_MESSAGES: readonly MessageListItem[] = [];

function hasLiveResourcePart(part: AgentMessagePart) {
  return (
    part.type === 'file' ||
    (part.type === 'dynamic-tool' &&
      part.toolRef.source === 'builtin' &&
      part.toolRef.capabilityId === 'desktop_dispatch_task')
  );
}

/**
 * The local chat's read model: client state projected to a snapshot, the Session-keyed history
 * window, and the two merged by message id. No observation is opened here; the client subscribes
 * while this hook is mounted and the history Query outlives the page.
 */
export function useLocalConversation(input: {
  sessionId?: string;
  title?: string;
  navigation?: MessageNavigation;
}): {
  snapshot: ConversationSnapshot;
  messages: readonly ConversationMessage[];
  liveResourceMessages: readonly MessageListItem[];
  messageWindow: ConversationHistoryView;
  contextUsages?: readonly AgentContextUsage[];
} {
  const { sessionId, title, navigation } = input;
  const apiClient = useApiClient();
  const { client, onSessionChanged } = useAgentChatClient();
  const state = useAgentSessionState(sessionId);
  const window = useAgentMessageHistoryWindow(sessionId, navigation, {
    settledOnly: navigation?.aroundMode !== 'exact',
    // A search result may sit on another branch; show that branch before reading around it.
    prepareAround: sessionId
      ? async (messageId) => {
          await client.selectMessage(sessionId, messageId);
        }
      : undefined,
  });
  const [owned, setOwned] = useState(() => ({
    sessionId,
    client,
    projector: sessionId
      ? createLocalConversationProjector({ client, sessionId, onSessionChanged })
      : undefined,
  }));
  let projector = owned.projector;
  if (owned.sessionId !== sessionId || owned.client !== client) {
    projector = sessionId
      ? createLocalConversationProjector({ client, sessionId, onSessionChanged })
      : undefined;
    setOwned({ sessionId, client, projector });
  }
  const { messages: history } = window;
  const reconciliationSignal = useMemo(
    () =>
      JSON.stringify([
        state.transcriptRevision,
        state.liveMessages
          .filter(({ status }) => status !== 'pending' && status !== 'streaming')
          .map(({ id, turnId, status, updatedAt }) => [id, turnId, status, updatedAt]),
      ]),
    [state.liveMessages, state.transcriptRevision],
  );
  usePersistedConversationReconciliation(client, sessionId, history, reconciliationSignal);
  const snapshot = useMemo<ConversationSnapshot>(
    () =>
      projector
        ? projector.snapshot(state, title)
        : {
            title: title ?? '',
            freshness: { state: 'loading' },
            liveMessages: [],
            executions: [],
            interactions: [],
          },
    [projector, state, title],
  );
  const historyMessages = useMemo(
    () => (projector ? projector.history(history, state) : []),
    [projector, history, state],
  );
  const activeNodeId = state.snapshot?.session.activeNodeId;
  // Each question's answers as last read, kept while a new answer to it runs and its turn is
  // missing from settled history.
  const [answers, setAnswers] = useState(() => ({
    client,
    sessionId,
    history,
    byQuestion: readQuestionAnswers(history),
    siblingViews: new WeakMap<AgentMessageView, AgentMessageView>(),
  }));
  const sameOwner = answers.client === client && answers.sessionId === sessionId;
  let { byQuestion, siblingViews } = answers;
  if (!sameOwner || answers.history !== history) {
    byQuestion = readQuestionAnswers(history, sameOwner ? byQuestion : undefined);
    if (!sameOwner) siblingViews = new WeakMap();
    setAnswers({ client, sessionId, history, byQuestion, siblingViews });
  }
  const branchMessages = useMemo(() => {
    const live = selectedLiveMessages(state.liveMessages, history, activeNodeId);
    return withLiveSiblings(
      selectedBranchMessages(mergeAgentMessageViews(history, live), activeNodeId, history, live),
      state.liveMessages,
      byQuestion,
      siblingViews,
    );
  }, [activeNodeId, byQuestion, history, siblingViews, state.liveMessages]);
  const messages = useMemo(() => {
    if (!projector) return [];
    if (window.hasNewerMessages) return historyMessages;
    return branchMessages.map((message) => projector.message(message, state));
  }, [projector, branchMessages, historyMessages, state, window.hasNewerMessages]);
  // The drawer follows the selected live branch even while the transcript shows an older page.
  const liveResourceMessages = useMemo(() => {
    if (!projector || !state.liveMessages.length) return EMPTY_RESOURCE_MESSAGES;
    const liveIds = new Set(state.liveMessages.map(({ id }) => id));
    const items = branchMessages
      .filter(
        ({ id, role, parts }) =>
          role === 'assistant' && liveIds.has(id) && parts.some(hasLiveResourcePart),
      )
      .map((message) => projector.message(message, state).display);
    return items.length ? items : EMPTY_RESOURCE_MESSAGES;
  }, [branchMessages, projector, state]);
  const citationReader = useMemo(
    () => (sessionId ? createLocalCitationReader(apiClient, sessionId) : undefined),
    [apiClient, sessionId],
  );
  const readCitations = useCallback<NonNullable<ConversationHistoryView['readCitations']>>(
    (messageId, ids, signal) => {
      if (!sessionId || !citationReader) return Promise.resolve([]);
      const { citationHistoryRevision, transcriptRevision, liveMessages } =
        client.getState(sessionId);
      const anchor = liveMessages.find(({ id }) => id === messageId);
      return citationReader(
        messageId,
        ids,
        signal,
        citationHistoryRevision,
        transcriptRevision,
        anchor?.status === 'pending' || anchor?.status === 'streaming',
      );
    },
    [citationReader, client, sessionId],
  );
  const citationRevision = state.citationHistoryRevision?.toString();
  const citationRetryRevision = state.transcriptRevision;
  const target = window.initialScrollTarget;
  const match =
    typeof target === 'object' && navigation?.messageRequestId
      ? getChatSearchMatch(navigation.messageRequestId, sessionId, target.messageId)
      : undefined;
  const messageWindow = useMemo<ConversationHistoryView>(
    () => ({
      ...window,
      initialScrollTarget: match && typeof target === 'object' ? { ...target, match } : target,
      revision: citationRevision,
      citationRetryRevision,
      messages: historyMessages,
      readCitations,
    }),
    [
      window,
      match,
      target,
      citationRevision,
      citationRetryRevision,
      historyMessages,
      readCitations,
    ],
  );
  return {
    snapshot,
    messages,
    liveResourceMessages,
    messageWindow,
    contextUsages: state.status === 'ready' ? state.contextUsages : undefined,
  };
}
