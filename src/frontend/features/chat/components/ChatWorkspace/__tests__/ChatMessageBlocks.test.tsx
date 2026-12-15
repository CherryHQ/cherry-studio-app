import { use } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MessageBlockContext } from '@/frontend/components/Message';

import type { CardHost } from '../../GenerativeUI/ContinueAnswer';
import { ChatMessageBlocks, previousCard } from '../context/ChatMessageBlocks';

const mockCard = jest.fn((_props: { host?: CardHost }) => 'Ready');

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
  return {
    ...react,
    lazy: () =>
      react.lazy(async () => ({ default: (props: { host?: CardHost }) => mockCard(props) })),
  };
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

test('usage reads known token totals from local assistant message stats oldest first', async () => {
  mockCard.mockClear();
  let renderer!: ReactTestRenderer;
  const messages = [
    { id: 'u1', role: 'user', status: 'success', data: {}, stats: { totalTokens: 999 } },
    { id: 'a1', role: 'assistant', status: 'success', data: {}, stats: { totalTokens: 1200 } },
    { id: 'a2', role: 'assistant', status: 'success', data: {}, stats: { inputTokens: 300 } },
    { id: 'a3', role: 'assistant', status: 'error', data: {}, stats: { totalTokens: 450 } },
    { id: 'a4', role: 'assistant', status: 'success', data: {}, stats: { totalTokens: 0 } },
    { id: 'a5', role: 'assistant', status: 'success', data: {}, stats: { totalTokens: 3400 } },
    { id: 'a6', role: 'assistant', status: 'pending', data: {}, stats: { totalTokens: 5000 } },
  ] as const;
  act(() => {
    renderer = create(
      <ChatMessageBlocks messages={messages} sessionId="s">
        <Answer complete />
      </ChatMessageBlocks>,
    );
  });
  await act(async () => {});
  const host = mockCard.mock.lastCall?.[0].host;
  expect(host?.usage(5)).toEqual([1200, 0, 3400]);
  expect(host?.usage(2)).toEqual([0, 3400]);
  act(() => renderer.unmount());
});

test('usage scopes to the last limit completed replies without backfilling older totals', async () => {
  mockCard.mockClear();
  let renderer!: ReactTestRenderer;
  const messages = [
    { id: 'a1', role: 'assistant', status: 'success', data: {}, stats: { totalTokens: 1200 } },
    { id: 'a2', role: 'assistant', status: 'success', data: {}, stats: { inputTokens: 300 } },
    { id: 'a3', role: 'assistant', status: 'pending', data: {}, stats: { totalTokens: 5000 } },
  ] as const;
  act(() => {
    renderer = create(
      <ChatMessageBlocks messages={messages} sessionId="s">
        <Answer complete />
      </ChatMessageBlocks>,
    );
  });
  await act(async () => {});
  const host = mockCard.mock.lastCall?.[0].host;
  expect(host?.usage(1)).toEqual([]);
  expect(host?.usage(2)).toEqual([1200]);
  act(() => renderer.unmount());
});
