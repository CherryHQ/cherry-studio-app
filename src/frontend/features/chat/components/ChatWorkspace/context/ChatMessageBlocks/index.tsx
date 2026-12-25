import { Button, Typography, type MarkdownBlockRenderer } from '@cherrystudio/ui/components';
import { createCodeBlockMarkdown } from '@cherrystudio/ui/markdown';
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
  useMessageSelectionAction,
  type MessageBlockFactory,
  type MessageListItem,
} from '@/frontend/components/Message';
import {
  answerBlocks,
  cardScope,
  interruptedSummary,
} from '@/frontend/components/Message/interactive/text';
import { useBackendModule } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { ChatContinuationContext } from '../../../../context/ChatContinuationContext';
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

function IncompleteAnswer({ source, messageId }: { source: string; messageId?: string }) {
  const continuation = use(ChatContinuationContext);
  const [state, setState] = useState<'sending' | 'sent' | 'failed'>();
  const { t } = useI18n();
  return (
    <>
      <Typography.Description>
        {interruptedSummary(source, t('chat.interactive.incomplete'))}
      </Typography.Description>
      {state === 'failed' ? (
        <Typography.Description>{t('chat.input.sendFailed')}</Typography.Description>
      ) : null}
      {continuation && messageId ? (
        <Button
          variant="secondary"
          disabled={continuation.busy || state === 'sending' || state === 'sent'}
          loading={state === 'sending'}
          onPress={() => {
            if (continuation.busy || state === 'sending' || state === 'sent') return;
            setState('sending');
            void continuation.send(t('chat.interactive.regenerate')).then(
              () => setState('sent'),
              () => setState('failed'),
            );
          }}
        >
          {state === 'sent' ? t('chat.interactive.submitted') : t('chat.interactive.regenerate')}
        </Button>
      ) : null}
    </>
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
  const history = use(History);
  const storage = useBackendModule('storage');
  const selection = useMessageSelectionAction();
  const item = useSyncExternalStore(history.subscribe, () =>
    history.read().find((m) => m.id === messageId),
  );
  const identity = useMemo(() => {
    if (
      item?.role !== 'assistant' ||
      item.status !== 'success' ||
      item.agentSessionId !== sessionId
    )
      return;
    const group = answerBlocks(item.data.parts ?? []).find((answer) => answer.partKey === partKey);
    if (!group) return;
    const partId = item.data.partKeys?.[group.index];
    if (
      !partId ||
      !group.blocks.some(
        (b) =>
          b.kind === 'block' && !b.pending && b.key === block.blockKey && b.source === block.source,
      )
    )
      return;
    return {
      sessionId,
      messageId,
      partId,
      blockKey: block.blockKey,
      revision: item.data.cardRevision,
    };
  }, [item, sessionId, messageId, partKey, block.blockKey, block.source]);
  const { copyAssistantMessage, shareAssistantMessage } = useAssistantMessageActions();
  const host = useMemo<CardHost>(
    () => ({
      ...cardMedia(history, messageId),
      confirmed: !!identity,
      identity,
      snapshots: storage,
      edit:
        identity && selection
          ? (content, title) =>
              selection.onPress({
                messageId,
                cardTitle: title,
                cardTarget: {
                  partId: identity.partId,
                  blockKey: identity.blockKey,
                  digest: sha256HexOfText(content),
                },
                text: createCodeBlockMarkdown(content.trimEnd(), 'openui-lang'),
              })
          : undefined,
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
    [
      copyAssistantMessage,
      identity,
      selection,
      history,
      messageId,
      sessionId,
      shareAssistantMessage,
      storage,
    ],
  );
  return (
    <Card
      {...block}
      fallback={<IncompleteAnswer source={block.source} messageId={messageId} />}
      host={host}
      scope={cardScope(sessionId, messageId, partKey, block.blockKey)}
    />
  );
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
      <MessageBlockContext value={blocks}>{children}</MessageBlockContext>
    </History>
  );
}
