import type { MarkdownBlockRenderer } from '@cherrystudio/ui/components';
import { createContext, lazy, Suspense, use, useMemo, type PropsWithChildren } from 'react';

import {
  MessageBlockContext,
  type MessageBlockFactory,
  type MessageListItem,
} from '@/frontend/components/Message';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import { CardLoading } from '../../GenerativeUI/CardLoading';
import type { CardHost } from '../../GenerativeUI/ContinueAnswer';
import { useAssistantMessageActions } from './AssistantMessageActionsProvider';

const pending = <CardLoading />;
const Card = lazy(async () => ({ default: (await import('../../GenerativeUI')).GenerativeUI }));

const emptyHistory: readonly MessageListItem[] = [];
const History = createContext(emptyHistory);

function scope(sessionId: string, messageId: string, partKey: string, blockKey: string) {
  return JSON.stringify([sessionId, messageId, partKey, blockKey]);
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
          .flatMap((m) =>
            m.role === 'assistant' && m.status === 'success' && m.usage?.totalTokens !== undefined
              ? [m.usage.totalTokens]
              : [],
          )
          .slice(-limit),
    }),
    [copyAssistantMessage, shareAssistantMessage, messages, messageId],
  );
  return (
    <Card {...block} host={host} scope={scope(sessionId, messageId, partKey, block.blockKey)} />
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
    return { 'openui-lang': render };
  };
}

export function ChatMessageBlocks({
  children,
  sessionId,
  messages = emptyHistory,
}: PropsWithChildren<{ sessionId?: string; messages?: readonly MessageListItem[] }>) {
  const blocks = useMemo(() => (sessionId ? localBlocks(sessionId) : undefined), [sessionId]);
  return (
    <History value={messages}>
      <MessageBlockContext value={blocks}>{children}</MessageBlockContext>
    </History>
  );
}
