import { use } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MessageBlockContext } from '@/frontend/components/Message';

import { ChatMessageBlocks, previousCard } from '../context/ChatMessageBlocks';

jest.mock('@/frontend/components/Message', () => ({
  ...jest.requireActual('@/frontend/components/Message/parts/MessageBlockContext'),
  ...jest.requireActual('@/frontend/components/Message/parts/partitionMessageParts'),
}));
jest.mock('../context/AssistantMessageActionsProvider', () => ({
  useAssistantMessageActions: () => ({}),
}));
jest.mock('@/frontend/utils/openExternalUrl', () => ({ openExternalUrl: jest.fn() }));

jest.mock('@cherrystudio/ui/components', () => ({ InteractionCard: { Inline: 'Inline' } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

// Exercise React's real suspense boundary without loading a native bundle in Jest.
jest.mock('react', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  return { ...react, lazy: () => react.lazy(async () => ({ default: () => 'Ready' })) };
});

function Answer({ complete = false }: { complete?: boolean }) {
  const blocks = use(MessageBlockContext)?.('m', 'answer:0');
  const card = blocks?.['openui-lang'];
  if (!card) return null;
  return complete
    ? card({
        blockKey: 'block:openui-lang:0',
        source: 'program',
        isStreaming: false,
        fallback: <>Source</>,
      })
    : card.streamingFallback;
}
test('a local session enables the OpenUI renderer and leaving it removes the capability', () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <ChatMessageBlocks sessionId="s">
        <Answer />
      </ChatMessageBlocks>,
    );
  });
  expect(renderer.root.findByType('Inline').props.loadingLabel).toBe('chat.interactive.loading');
  act(() =>
    renderer.update(
      <ChatMessageBlocks>
        <Answer />
      </ChatMessageBlocks>,
    ),
  );
  expect(renderer.toJSON()).toBeNull();
  act(() => renderer.unmount());
});

test('the first lazy mount shows the loading card instead of the code fallback', async () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(
      <ChatMessageBlocks sessionId="s">
        <Answer complete />
      </ChatMessageBlocks>,
    );
  });
  expect(renderer.root.findByType('Inline').props.loadingLabel).toBe('chat.interactive.loading');
  await act(async () => {});
  expect(renderer.toJSON()).toBe('Ready');
  act(() => renderer.unmount());
});

test('revisions have exactly one base on the same reply branch and preserve its input scope', () => {
  const text = '~~~openui-lang\nroot = Card("Example", [Text("A")])\n~~~\n';
  const history = (body: string) =>
    [
      {
        id: 'a1',
        role: 'assistant',
        status: 'success',
        data: { parts: [{ type: 'text', text: body }] },
      },
      { id: 'u2', role: 'user', status: 'success', data: {} },
      { id: 'a2', role: 'assistant', status: 'pending', data: {} },
    ] as const;
  expect(previousCard(history(text), 's', 'a2')).toEqual({
    source: 'root = Card("Example", [Text("A")])\n',
    scope: JSON.stringify(['s', 'a1', 'answer:0', 'block:openui-lang:0']),
  });
  expect(previousCard(history(text + text), 's', 'a2')).toBeUndefined();
  expect(previousCard(history(text).slice(1), 's', 'a2')).toBeUndefined();
});
