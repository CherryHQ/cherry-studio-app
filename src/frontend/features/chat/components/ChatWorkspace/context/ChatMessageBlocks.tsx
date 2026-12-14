import { lazy, Suspense, useMemo, type PropsWithChildren } from 'react';

import { MessageBlockContext, type MessageBlockFactory } from '@/frontend/components/Message';

const Card = lazy(async () => ({ default: (await import('../../GenerativeUI')).GenerativeUI }));

function localBlocks(sessionId: string): MessageBlockFactory {
  return (messageId, partKey) => ({
    'openui-lang': (block) => (
      <Suspense fallback={block.fallback}>
        <Card {...block} scope={JSON.stringify([sessionId, messageId, partKey, block.blockKey])} />
      </Suspense>
    ),
  });
}

export function ChatMessageBlocks({
  children,
  sessionId,
}: PropsWithChildren<{ sessionId?: string }>) {
  const blocks = useMemo(() => (sessionId ? localBlocks(sessionId) : undefined), [sessionId]);
  return <MessageBlockContext value={blocks}>{children}</MessageBlockContext>;
}
