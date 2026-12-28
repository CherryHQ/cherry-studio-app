import { Typography, type MarkdownBlockRenderer } from '@cherrystudio/ui/components';
import {
  createContext,
  lazy,
  Suspense,
  use,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';

import {
  MessageBlockContext,
  type MessageBlockFactory,
  type MessageListItem,
} from '@/frontend/components/Message';
import {
  answerBlocks,
  cardScope,
  interruptedSummary,
} from '@/frontend/components/Message/interactive/text';
import { useI18n } from '@/frontend/i18n';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import type { CardHost } from '../../../GenerativeUI';
import { CardLoading } from '../../../GenerativeUI/CardLoading';
import { getMessageTokenUsage } from '../../utils/messageUsage';
import { useAssistantMessageActions } from '../AssistantMessageActionsProvider';
import { cardMedia, type HistoryStore } from '../CardMedia';

const pending = <CardLoading />;
const Card = lazy(async () => ({ default: (await import('../../../GenerativeUI')).GenerativeUI }));

const emptyHistory: readonly MessageListItem[] = [];
const emptyHistoryStore: HistoryStore = {
  read: () => emptyHistory,
  subscribe: () => () => {},
};
const CardSession = createContext<string | undefined>(undefined);
export function useCardSession() {
  return use(CardSession);
}
const History = createContext<HistoryStore>(emptyHistoryStore);

function createHistoryStore(initial: readonly MessageListItem[]) {
  let current = initial;
  let published = initial;
  const listeners = new Set<() => void>();
  return {
    read: () => current,
    record(next: readonly MessageListItem[]) {
      current = next;
    },
    publish() {
      if (published === current) return;
      published = current;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// Use only the preceding answer on the active branch. Ambiguous or unavailable
// history cannot establish the target of an incremental edit.
export function previousCard(
  messages: readonly MessageListItem[],
  sessionId: string,
  messageId: string,
) {
  const index = messages.findIndex((m) => m.id === messageId);
  if (index < 2 || messages[index - 1].role !== 'user') return;
  const previous = messages[index - 2];
  if (previous.role !== 'assistant' || previous.status !== 'success' || previous.imageGeneration)
    return;
  const cards = answerBlocks(previous.data.parts ?? []).flatMap(({ partKey, blocks }) =>
    blocks.flatMap((block) =>
      block.kind === 'block' && !block.pending
        ? [{ scope: cardScope(sessionId, previous.id, partKey, block.key), source: block.source }]
        : [],
    ),
  );
  return cards.length === 1 ? cards[0] : undefined;
}

function IncompleteAnswer({ source }: { source: string }) {
  const { t } = useI18n();
  return (
    <Typography.Description>
      {interruptedSummary(source, t('chat.interactive.incomplete'))}
    </Typography.Description>
  );
}

function NativeCard({
  block,
  sessionId,
  messageId,
  partKey,
}: {
  block: Parameters<MarkdownBlockRenderer>[0];
  sessionId: string;
  messageId: string;
  partKey: string;
}) {
  const scope = cardScope(sessionId, messageId, partKey, block.blockKey);
  const host = useCardHost(sessionId, messageId, scope, block.source);
  return (
    <Card
      {...block}
      fallback={<IncompleteAnswer source={block.source} />}
      host={host}
      scope={scope}
    />
  );
}

export function useCardHost(sessionId: string, messageId: string, scope: string, source: string) {
  const history = use(History);
  // A fence can close before its answer succeeds. Only the original, completed
  // assistant block may issue actions, even if a translated copy is on screen.
  const parts = useSyncExternalStore(history.subscribe, () => {
    const item = history.read().find((message) => message.id === messageId);
    return item?.role === 'assistant' &&
      item.status === 'success' &&
      item.agentSessionId === sessionId
      ? item.data.parts
      : undefined;
  });
  const confirmed = useMemo(
    () =>
      !!parts &&
      answerBlocks(parts).some(({ partKey, blocks }) =>
        blocks.some(
          (entry) =>
            entry.kind === 'block' &&
            !entry.pending &&
            entry.source === source &&
            cardScope(sessionId, messageId, partKey, entry.key) === scope,
        ),
      ),
    [parts, sessionId, messageId, scope, source],
  );
  const { copyAssistantMessage, shareAssistantMessage } = useAssistantMessageActions();
  const host = useMemo<CardHost>(
    () => ({
      ...cardMedia(history, messageId),
      confirmed,
      open: (url) => void openExternalUrl(url),
      share: () => shareAssistantMessage({ messageId }),
      copy: async (text) => {
        if (!(await copyAssistantMessage({ messageId, text, notifySuccess: true }))) {
          throw new Error('Copy unavailable');
        }
      },
      usage: (limit) =>
        history
          .read()
          .filter((m) => m.role === 'assistant' && m.status === 'success')
          .slice(-limit)
          .flatMap((m) => {
            const totalTokens =
              getMessageTokenUsage(m.stats).totalTokens ??
              (m.usage
                ? getMessageTokenUsage({ totalTokens: m.usage.totalTokens }).totalTokens
                : undefined);
            return totalTokens !== undefined ? [totalTokens] : [];
          }),
      previous: () => previousCard(history.read(), sessionId, messageId),
      subscribeHistory: history.subscribe,
    }),
    [confirmed, copyAssistantMessage, history, messageId, sessionId, shareAssistantMessage],
  );
  return host;
}

function localBlocks(sessionId: string): MessageBlockFactory {
  return (messageId, partKey) => {
    const render: MarkdownBlockRenderer = (block) => (
      <Suspense fallback={pending}>
        <NativeCard block={block} sessionId={sessionId} messageId={messageId} partKey={partKey} />
      </Suspense>
    );
    render.streamingFallback = pending;
    render.interruptedFallback = (source) => <IncompleteAnswer source={source} />;
    return { 'openui-lang': render };
  };
}

export function ChatMessageBlocks({
  children,
  sessionId,
  messages = emptyHistory,
}: PropsWithChildren<{ sessionId?: string; messages?: readonly MessageListItem[] }>) {
  const [history] = useState(() => createHistoryStore(messages));
  // Cards mounting in the same commit read this render's snapshot directly;
  // publish wakes waiting cards that mounted from an earlier commit.
  history.record(messages);
  useLayoutEffect(() => {
    history.publish();
  }, [history, messages]);
  const blocks = useMemo(() => (sessionId ? localBlocks(sessionId) : undefined), [sessionId]);
  return (
    <History value={history}>
      <CardSession value={sessionId}>
        <MessageBlockContext value={blocks}>{children}</MessageBlockContext>
      </CardSession>
    </History>
  );
}
