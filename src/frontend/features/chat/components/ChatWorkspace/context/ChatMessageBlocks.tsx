import { lazy, Suspense, type PropsWithChildren } from 'react';

import { MessageBlockContext, type MessageBlockFactory } from '@/frontend/components/Message';

const Card = lazy(async () => ({ default: (await import('../../GenerativeUI')).GenerativeUI }));

const localBlocks: MessageBlockFactory = () => ({
  'openui-lang': (block) => (
    <Suspense fallback={block.fallback}>
      <Card {...block} />
    </Suspense>
  ),
});

export function ChatMessageBlocks({
  children,
  sessionId,
}: PropsWithChildren<{ sessionId?: string }>) {
  return (
    <MessageBlockContext value={sessionId ? localBlocks : undefined}>
      {children}
    </MessageBlockContext>
  );
}
