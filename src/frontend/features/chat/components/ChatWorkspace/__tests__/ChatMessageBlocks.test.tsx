import { use } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MessageBlockContext } from '@/frontend/components/Message';
import { cardScope } from '@/frontend/components/Message/interactive/text';

import type { CardHost } from '../../GenerativeUI';
import { photoEntry } from '../context/CardMedia';
import { ChatMessageBlocks, previousCard, useCardHost } from '../context/ChatMessageBlocks';

const mockCard = jest.fn((_props: { host?: CardHost }) => 'Ready');

jest.mock('@/frontend/components/FileEntryPreview', () => ({}));
jest.mock('@cherrystudio/ui/layout', () => ({ ContentStack: 'Stack' }));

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
test('card actions require the exact completed block in the active session history', () => {
  const source = 'root = Card("",[Text("Original")])\n';
  const scope = cardScope('s', 'm', 'answer:0', 'block:openui-lang:0');
  function Probe() {
    return useCardHost('s', 'm', scope, source).confirmed ? 'enabled' : 'disabled';
  }
  const card = <Probe />;
  const view = (status: 'pending' | 'success', body = source, agentSessionId = 's') => {
    const parts = [{ type: 'text' as const, text: '~~~openui-lang\n' + body + '~~~\n' }];
    const messages = [
      { id: 'm', role: 'assistant', agentSessionId, status, data: { parts } },
    ] as const;
    return (
      <ChatMessageBlocks messages={messages} sessionId="s">
        {card}
      </ChatMessageBlocks>
    );
  };
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(view('pending'));
  });
  expect(renderer.toJSON()).toBe('disabled');
  act(() => renderer.update(view('success')));
  expect(renderer.toJSON()).toBe('enabled');
  act(() =>
    renderer.update(
      view('success', source.replace('Original', 'Other') + '~~~\n~~~openui-lang\n' + source),
    ),
  );
  expect(renderer.toJSON()).toBe('disabled');
  act(() => renderer.update(view('success', source, 'other')));
  expect(renderer.toJSON()).toBe('disabled');
  act(() => renderer.unmount());
});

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

test('keeps card host stable across message updates while reading fresh history and notifying subscribers', async () => {
  mockCard.mockClear();
  let renderer!: ReactTestRenderer;
  const baseText = '~~~openui-lang\nroot = Card("Example", [Text("A")])\n~~~\n';
  const initial = [
    { id: 'a1', role: 'assistant', status: 'success', data: {}, stats: { totalTokens: 1200 } },
  ] as const;
  const updated = [
    {
      id: 'a1',
      role: 'assistant',
      status: 'success',
      data: { parts: [{ type: 'text', text: baseText }] },
      stats: { totalTokens: 1200 },
    },
    { id: 'u2', role: 'user', status: 'success', data: {} },
    { id: 'm', role: 'assistant', status: 'success', data: {}, stats: { totalTokens: 3400 } },
  ] as const;
  const latest = [
    ...updated,
    { id: 'a3', role: 'assistant', status: 'success', data: {}, stats: { totalTokens: 500 } },
  ] as const;
  const answer = <Answer complete />;
  act(() => {
    renderer = create(
      <ChatMessageBlocks messages={initial} sessionId="s">
        {answer}
      </ChatMessageBlocks>,
    );
  });
  await act(async () => {});
  expect(mockCard).toHaveBeenCalledTimes(1);
  const firstHost = mockCard.mock.lastCall?.[0].host;
  expect(firstHost?.usage(5)).toEqual([1200]);
  expect(firstHost?.previous?.()).toBeUndefined();

  const listener = jest.fn();
  const unsubscribe = firstHost?.subscribeHistory?.(listener);
  act(() =>
    renderer.update(
      <ChatMessageBlocks messages={updated} sessionId="s">
        {answer}
      </ChatMessageBlocks>,
    ),
  );
  expect(mockCard).toHaveBeenCalledTimes(1);
  expect(listener).toHaveBeenCalledTimes(1);
  expect(firstHost?.usage(5)).toEqual([1200, 3400]);
  expect(firstHost?.previous?.()).toEqual({
    source: 'root = Card("Example", [Text("A")])\n',
    scope: JSON.stringify(['s', 'a1', 'answer:0', 'block:openui-lang:0']),
  });

  unsubscribe?.();
  act(() =>
    renderer.update(
      <ChatMessageBlocks messages={latest} sessionId="s">
        <Answer complete />
      </ChatMessageBlocks>,
    ),
  );
  expect(listener).toHaveBeenCalledTimes(1);
  expect(mockCard).toHaveBeenCalledTimes(2);
  expect(mockCard.mock.lastCall?.[0].host).toBe(firstHost);
  expect(firstHost?.usage(5)).toEqual([1200, 3400, 500]);
  act(() => renderer.unmount());
});

test('a card mounting in the same render as a history update reads the new snapshot synchronously', async () => {
  mockCard.mockClear();
  let renderer!: ReactTestRenderer;
  const v1 = '~~~openui-lang\nroot = Card("V1", [Text("Old")])\n~~~\n';
  const v2 = '~~~openui-lang\nroot = Card("V2", [Text("New")])\n~~~\n';
  const history = (body: string) =>
    [
      {
        id: 'a1',
        role: 'assistant',
        status: 'success',
        data: { parts: [{ type: 'text', text: body }] },
      },
      { id: 'u2', role: 'user', status: 'success', data: {} },
      { id: 'm', role: 'assistant', status: 'success', data: {} },
    ] as const;

  // Resolve the lazy card once so the subsequent mount renders synchronously during update.
  act(() => {
    renderer = create(
      <ChatMessageBlocks messages={history(v1)} sessionId="s">
        <Answer complete />
      </ChatMessageBlocks>,
    );
  });
  await act(async () => {});
  act(() =>
    renderer.update(
      <ChatMessageBlocks messages={history(v1)} sessionId="s">
        {null}
      </ChatMessageBlocks>,
    ),
  );

  let seenDuringRender: ReturnType<NonNullable<CardHost['previous']>>;
  mockCard.mockImplementationOnce(({ host }) => {
    seenDuringRender = host?.previous?.();
    return 'Ready';
  });
  act(() =>
    renderer.update(
      <ChatMessageBlocks messages={history(v2)} sessionId="s">
        <Answer complete />
      </ChatMessageBlocks>,
    ),
  );
  expect(seenDuringRender).toEqual({
    source: 'root = Card("V2", [Text("New")])\n',
    scope: JSON.stringify(['s', 'a1', 'answer:0', 'block:openui-lang:0']),
  });
  act(() => renderer.unmount());
});

test('photo numbers refer only to the adjacent question, including missing image slots', () => {
  const id = '00000000-0000-7000-8000-000000000001';
  const missing = {
    type: 'file',
    mediaType: 'IMAGE/PNG',
    url: 'https://example.org/unknown',
  } as const;
  const image = {
    ...missing,
    mediaType: 'image/png',
    providerMetadata: { cherry: { fileEntryId: id } },
  };
  const document = { ...image, mediaType: 'application/pdf' };
  const messages = [
    {
      id: 'question',
      role: 'user',
      status: 'success',
      data: { parts: [document, missing, image] },
    },
    { id: 'answer', role: 'assistant', status: 'pending', data: {} },
    { id: 'follow-up', role: 'user', status: 'success', data: {} },
    { id: 'next', role: 'assistant', status: 'pending', data: {} },
  ] as const;
  expect(photoEntry(messages, 'answer', 1)).toBeUndefined();
  expect(photoEntry(messages, 'answer', 2)).toBe(id);
  expect(photoEntry(messages, 'answer', 3)).toBeUndefined();
  expect(photoEntry(messages, 'next', 2)).toBeUndefined();
  expect(photoEntry(messages, 'follow-up', 1)).toBeUndefined();
  expect(photoEntry(messages, 'unknown', 1)).toBeUndefined();
});
