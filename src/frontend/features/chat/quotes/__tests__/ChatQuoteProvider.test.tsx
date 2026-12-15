import { Profiler, useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createComposerValue } from '@/frontend/components/Composer/ComposerDraft';
import {
  type MessageSelectionAction,
  useMessageSelectionAction,
} from '@/frontend/components/Message';

import { type QuoteState, useChatQuoteActions } from '../ChatQuoteContext';
import { ChatQuoteProvider } from '../ChatQuoteProvider';
import { MessageQuoteHighlight } from '../MessageQuoteHighlight';
import { attachMessageQuote } from '../messageQuoteInput';
import { createQuoteMention } from '../quoteMentions';

const mockFocus = jest.fn();
const mockInsertLink = jest.fn();
const mockMeta = {
  inputRef: { current: { focus: mockFocus, insertLink: mockInsertLink, insertText: jest.fn() } },
};
const mockSubscribe = () => () => {};
jest.mock('@cherrystudio/ui/components', () => ({
  MessageQuote: jest.requireActual('@cherrystudio/ui/components').MessageQuote,
  AnchoredInfoPopover: () => null,
}));
jest.mock('@test/cherry-ui/motion-tokens', () => ({
  easing: { settle: jest.fn() },
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  FadeOut: { duration: () => ({ easing: () => ({ reduceMotion: () => undefined }) }) },
  ReduceMotion: { System: 'system' },
}));
jest.mock('@/frontend/components/Composer', () => ({
  useComposerMeta: () => mockMeta,
  useComposerEvents: jest.requireActual('@/frontend/components/Composer/hooks/useComposerEvents')
    .useComposerEvents,
}));
jest.mock('@/frontend/components/Composer/context/ComposerProvider', () => ({
  useComposerActions: () => ({ subscribeDraftEdits: mockSubscribe }),
}));
// The public barrel loads the whole message renderer; the provider only needs the context.
jest.mock('@/frontend/components/Message', () =>
  jest.requireActual('@/frontend/components/Message/parts/MessageSelectionActionContext'),
);
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const sourceId = '00000000-0000-7000-8000-000000000001';
const openQuote = jest.fn();
let actions: NonNullable<ReturnType<typeof useChatQuoteActions>>;
let selection: MessageSelectionAction | undefined;
function Probe() {
  const currentActions = useChatQuoteActions()!;
  const currentSelection = useMessageSelectionAction();
  useLayoutEffect(() => {
    actions = currentActions;
    selection = currentSelection;
  });
  return null;
}
const createQuoteStore = () => createComposerValue<QuoteState>({ fields: {}, isBusy: false });
const tree = (sessionId: string | undefined, store = createQuoteStore(), enabled = true) => (
  <ChatQuoteProvider
    key={sessionId}
    store={store}
    sessionId={sessionId}
    enabled={enabled}
    authorName="Captured Agent"
    openQuote={openQuote}
  >
    <Probe />
  </ChatQuoteProvider>
);
const quote = (text = 'Selected passage') =>
  act(() => selection!.onPress({ messageId: sourceId, text }));
let renderer: ReactTestRenderer;
beforeEach(() => jest.clearAllMocks());
const draft = () =>
  (actions.getFields().quotes ?? []).map(createQuoteMention).join(' ') + ' Request';
afterEach(() => {
  act(() => renderer?.unmount());
});

test('changing the quote highlight only rerenders the previous and next message highlights', () => {
  const onRender = jest.fn();
  const rows = ['first', 'second', 'unrelated'].map((messageId) => (
    <Profiler key={messageId} id={messageId} onRender={onRender}>
      <MessageQuoteHighlight messageId={messageId} />
    </Profiler>
  ));
  const store = createQuoteStore();
  const highlightedTree = (highlight?: string) => (
    <ChatQuoteProvider
      enabled
      sessionId="A"
      store={store}
      openQuote={openQuote}
      highlight={highlight}
    >
      {rows}
    </ChatQuoteProvider>
  );
  act(() => {
    renderer = create(highlightedTree('first'));
  });
  const [first, second, unrelated] = renderer.root.findAllByType(MessageQuoteHighlight);
  expect(first.children).toHaveLength(1);
  expect(second.children).toHaveLength(0);
  expect(unrelated.children).toHaveLength(0);
  expect(onRender).toHaveBeenCalledTimes(3);

  onRender.mockClear();
  act(() => renderer.update(highlightedTree('second')));
  expect(first.children).toHaveLength(0);
  expect(second.children).toHaveLength(1);
  expect(unrelated.children).toHaveLength(0);
  expect(onRender.mock.calls.map(([id]) => id)).toEqual(['first', 'second']);

  onRender.mockClear();
  act(() => renderer.update(highlightedTree()));
  expect(second.children).toHaveLength(0);
  expect(onRender.mock.calls.map(([id]) => id)).toEqual(['second']);
});

test('quoting a selection records the exact text and answer, then focuses on the next frame', () => {
  let frame!: FrameRequestCallback;
  const raf = jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
    frame = callback;
    return 42;
  });
  try {
    act(() => {
      renderer = create(tree('A'));
    });
    expect(selection?.label).toBe('chat.quote.action');
    quote('  line one\nline two  ');
    expect(actions.getFields().quotes?.[0]).toMatchObject({
      sourceMessageId: sourceId,
      text: '  line one\nline two  ',
    });
    expect(actions.getFields().quoteAuthor).toEqual({ role: 'assistant', name: 'Captured Agent' });
    expect(mockFocus).not.toHaveBeenCalled();
    act(() => frame(0));
    expect(mockFocus).toHaveBeenCalledTimes(1);
    expect(mockInsertLink).toHaveBeenCalledWith(
      '“line one line two”',
      expect.stringMatching(/^quote:\/\//),
    );
    const first = actions.getFields();
    quote('   ');
    expect(actions.getFields()).toBe(first);
  } finally {
    raf.mockRestore();
  }
});

test('stores cleaned quote text and captures the reference from the inserted link', () => {
  let frame!: FrameRequestCallback;
  const raf = jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
    frame = callback;
    return 42;
  });
  try {
    act(() => {
      renderer = create(tree('A'));
    });
    quote('Sky [cite:a] is blue and the clouds are white. [cite:f0d3a345-1, 2418b905-');
    const snapshot = actions.getFields().quotes![0];
    const cleaned = 'Sky is blue and the clouds are white.';
    expect(snapshot.text).toBe(cleaned);

    act(() => frame(0));
    expect(mockInsertLink).toHaveBeenCalledTimes(1);
    expect(mockInsertLink).toHaveBeenCalledWith(
      '“Sky is blue and the clouds are w…”',
      `quote://${snapshot.id}`,
    );
    const [label, url] = mockInsertLink.mock.calls[0];
    act(() => {
      const attempt = actions.capture(`Prefix [${label}](${url}) Request`);
      expect(attempt.fields.quotes).toEqual([
        {
          ...snapshot,
          text: cleaned,
          reference: { offset: 7, label: '“Sky is blue and the clouds are w…”' },
        },
      ]);
      attempt.finish(true);
    });
  } finally {
    raf.mockRestore();
  }
});

test('skips marker-only selections even when a resolved marker is already quoted', () => {
  let frame!: FrameRequestCallback;
  const raf = jest.spyOn(global, 'requestAnimationFrame').mockImplementation((callback) => {
    frame = callback;
    return 42;
  });
  try {
    act(() => {
      renderer = create(tree('A'));
    });
    const selections = [
      'cite:f0d3a345-1][cite:2418b905-1',
      'cite:f0d3a345-1][cite:2418b905-',
      'cite:f0d3a345-',
    ];
    selections.forEach(quote);
    expect(actions.getFields()).toEqual({});
    expect(raf).not.toHaveBeenCalled();
    expect(mockFocus).not.toHaveBeenCalled();
    expect(mockInsertLink).not.toHaveBeenCalled();
    expect(mockMeta.inputRef.current.insertText).not.toHaveBeenCalled();

    quote('❶❷');
    const existing = actions.getFields();
    expect(existing.quotes?.[0].text).toBe('❶❷');
    selections.forEach(quote);
    expect(actions.getFields()).toBe(existing);
    expect(raf).toHaveBeenCalledTimes(1);
    act(() => frame(0));
    expect(mockFocus).toHaveBeenCalledTimes(1);
    expect(mockInsertLink).toHaveBeenCalledTimes(1);
    expect(mockInsertLink).toHaveBeenCalledWith('“❶❷”', `quote://${existing.quotes![0].id}`);
    expect(mockMeta.inputRef.current.insertText).toHaveBeenCalledTimes(1);
    expect(mockMeta.inputRef.current.insertText).toHaveBeenCalledWith(' ');
  } finally {
    raf.mockRestore();
  }
});

test('captures exactly one send attempt, locks selection, retains rejection and clears success', () => {
  act(() => {
    renderer = create(tree('A'));
  });
  quote();
  const originalFields = actions.getFields();
  let attempt: ReturnType<typeof actions.capture>;
  act(() => {
    attempt = actions.capture(draft());
  });
  expect(() => actions.capture(draft())).toThrow();
  act(() => actions.clearQuote());
  quote('Another passage');
  expect(actions.getFields()).toBe(originalFields);
  const parts = attachMessageQuote(
    [
      { type: 'text', text: '“Selected passage” Request' },
      { type: 'text', text: 'MCP' },
    ],
    attempt!.fields,
  );
  expect(parts.filter((part) => part.type === 'text' && part.quotes)).toHaveLength(1);
  expect(parts[1]).toEqual({ type: 'text', text: 'MCP' });
  expect(
    attachMessageQuote(
      [{ type: 'file', fileEntryId: 'f', mediaType: 'image/png' }],
      originalFields,
    )[0],
  ).toMatchObject({ type: 'text', text: '', quotes: originalFields.quotes });
  act(() => attempt.finish(false));
  expect(actions.getFields()).toBe(originalFields);
  act(() => {
    const accepted = actions.capture(draft());
    accepted.finish(true);
    accepted.finish(false);
  });
  expect(actions.getFields()).toEqual({});
});

test('reads the active composer on demand and keeps quotes scoped to their session', () => {
  const store = createQuoteStore();
  const subscribe = jest.spyOn(store, 'subscribe');
  act(() => {
    renderer = create(tree('A', store));
  });
  quote();
  const kept = store.get().fields;
  expect(kept.quotes).toHaveLength(1);
  act(() => renderer.update(tree('A', store)));
  expect(actions.getFields()).toBe(kept);
  expect(subscribe).not.toHaveBeenCalled();
  act(() => renderer.update(tree('B')));
  expect(actions.getFields()).toEqual({});
  act(() => renderer.update(tree('A', store)));
  expect(actions.getFields()).toBe(kept);
});

test('a disabled or unsaved conversation offers no selection action', () => {
  act(() => {
    renderer = create(tree('A', createQuoteStore(), false));
  });
  expect(selection).toBeUndefined();
  act(() => renderer.update(tree(undefined)));
  expect(selection).toBeUndefined();
});

test('late admission rejection after a session switch cannot restore the old quote in the new composer', () => {
  const store = createQuoteStore();
  act(() => {
    renderer = create(tree('A', store));
  });
  quote();
  const original = store.get();
  let attempt!: ReturnType<typeof actions.capture>;
  act(() => {
    attempt = actions.capture(draft());
  });
  expect(store.get().isBusy).toBe(true);
  act(() => renderer.update(tree('B')));
  quote('New selection');
  const current = actions.getFields();
  expect(current.quotes?.[0].text).toBe('New selection');
  act(() => attempt.finish(false));
  expect(store.get()).toEqual(original);
  expect(actions.getFields()).toBe(current);
});

test('captures several selections in editor order and excludes deleted quotes', () => {
  act(() => {
    renderer = create(tree('A'));
  });
  quote('First');
  quote('Second');
  const available = actions.getFields().quotes!;
  let attempt!: ReturnType<typeof actions.capture>;
  act(() => {
    attempt = actions.capture(`${createQuoteMention(available[1])} answer`);
  });
  expect(attempt.fields.quotes).toHaveLength(1);
  expect(attempt.fields.quotes![0]).toMatchObject({
    text: 'Second',
    reference: { offset: 0, label: '“Second”' },
  });
  act(() => attempt.finish(false));
  expect(actions.getFields().quotes).toHaveLength(2);
});
