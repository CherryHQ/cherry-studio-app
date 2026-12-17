import type { MarkdownBlockRenderer } from '@cherrystudio/ui/components';
import { normalizeLatexDelimiters, splitMarkdownBlocks } from '@cherrystudio/ui/markdown';
import { createContext, lazy, Suspense, use, useMemo, type PropsWithChildren } from 'react';

import { HtmlCodeFullscreenBlock } from '@/frontend/components/FullscreenContent';
import {
  MessageBlockContext,
  type MessageBlockFactory,
  type MessageListItem,
  partitionMessageParts,
} from '@/frontend/components/Message';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import { CardLoading } from '../../GenerativeUI/CardLoading';
import type { CardHost } from '../../GenerativeUI/ContinueAnswer';
import { getMessageTokenUsage } from '../utils/messageUsage';
import { useAssistantMessageActions } from './AssistantMessageActionsProvider';

const pending = <CardLoading />;
const Card = lazy(async () => ({ default: (await import('../../GenerativeUI')).GenerativeUI }));

const emptyHistory: readonly MessageListItem[] = [];
const History = createContext(emptyHistory);

function scope(sessionId: string, messageId: string, partKey: string, blockKey: string) {
  return JSON.stringify([sessionId, messageId, partKey, blockKey]);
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
  const { body } = partitionMessageParts(previous.data.parts ?? []);
  const cards = body.flatMap(({ part }, i) => {
    if (part.type !== 'text' || !part.text.toLowerCase().includes('openui-lang')) return [];
    const parts = splitMarkdownBlocks(normalizeLatexDelimiters(part.text), false, {
      'openui-lang': true,
    });
    return parts.flatMap((block) =>
      block.kind === 'block'
        ? [
            {
              scope: scope(sessionId, previous.id, 'answer:' + i, block.key),
              source: block.source,
            },
          ]
        : [],
    );
  });
  return cards.length === 1 ? cards[0] : undefined;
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
  const messages = use(History);
  const { copyAssistantMessage, shareAssistantMessage } = useAssistantMessageActions();
  const host = useMemo<CardHost>(
    () => ({
      open: (url) => void openExternalUrl(url),
      share: () => shareAssistantMessage({ messageId }),
      copy: async (text) => {
        if (!(await copyAssistantMessage({ messageId, text, notifySuccess: true }))) {
          throw new Error('Copy unavailable');
        }
      },
      usage: (limit) =>
        messages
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
      previous: () => previousCard(messages, sessionId, messageId),
    }),
    [copyAssistantMessage, shareAssistantMessage, messages, sessionId, messageId],
  );
  return (
    <Card {...block} host={host} scope={scope(sessionId, messageId, partKey, block.blockKey)} />
  );
}

const htmlBlockRenderer: MarkdownBlockRenderer = ({ fallback, isStreaming, source }) =>
  isStreaming ? fallback : <HtmlCodeFullscreenBlock fallback={fallback} source={source} />;

const sharedHtmlBlocks: MessageBlockFactory = () => ({ html: htmlBlockRenderer });

function localBlocks(sessionId: string): MessageBlockFactory {
  return (messageId, partKey) => {
    const render: MarkdownBlockRenderer = (block) => (
      <Suspense fallback={pending}>
        <NativeCard block={block} sessionId={sessionId} messageId={messageId} partKey={partKey} />
      </Suspense>
    );
    render.streamingFallback = pending;
    return { html: htmlBlockRenderer, 'openui-lang': render };
  };
}

export function ChatMessageBlocks({
  children,
  sessionId,
  messages = emptyHistory,
}: PropsWithChildren<{ sessionId?: string; messages?: readonly MessageListItem[] }>) {
  const blocks = useMemo(
    () => (sessionId ? localBlocks(sessionId) : sharedHtmlBlocks),
    [sessionId],
  );
  return (
    <History value={messages}>
      <MessageBlockContext value={blocks}>{children}</MessageBlockContext>
    </History>
  );
}
