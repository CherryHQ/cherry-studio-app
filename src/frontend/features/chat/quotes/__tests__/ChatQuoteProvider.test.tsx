import { AnchoredInfoPopover } from '@cherrystudio/ui/components';
import { useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { createComposerValue } from '@/frontend/components/Composer/ComposerDraft';
import {
  type MessageSelectionAction,
  useMessageSelectionAction,
} from '@/frontend/components/Message';

import { type QuoteState, useChatQuoteActions, useChatQuoteState } from '../ChatQuoteContext';
import { ChatQuoteProvider } from '../ChatQuoteProvider';
import { attachMessageQuote } from '../messageQuoteInput';
import { createQuoteMention } from '../quoteMentions';

const mockFocus = jest.fn();
const mockInsertLink = jest.fn();
const mockMeta = {
  inputRef: { current: { focus: mockFocus, insertLink: mockInsertLink, insertText: jest.fn() } },
};
const mockSubscribe = () => () => {};
jest.mock('@cherrystudio/ui/components', () => ({ AnchoredInfoPopover: () => null }));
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
let state: ReturnType<typeof useChatQuoteState>;
let selection: MessageSelectionAction | undefined;
function Probe() {
  const currentActions = useChatQuoteActions()!;
  const currentState = useChatQuoteState();
  const currentSelection = useMessageSelectionAction();
  useLayoutEffect(() => {
    actions = currentActions;
    state = currentState;
    selection = currentSelection;
  });
  return null;
}
const tree = (
  sessionId: string | undefined,
  enabled = true,
  store?: ReturnType<typeof createComposerValue<QuoteState>>,
) => (
  <ChatQuoteProvider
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
const draft = () => (state.fields.quotes ?? []).map(createQuoteMention).join(' ') + ' Request';
afterEach(() => {
  act(() => renderer?.unmount());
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
    expect(state.fields.quotes?.[0]).toMatchObject({
      sourceMessageId: sourceId,
      text: '  line one\nline two  ',
    });
    expect(state.fields.quoteAuthor).toEqual({ role: 'assistant', name: 'Captured Agent' });
    expect(mockFocus).not.toHaveBeenCalled();
    act(() => frame(0));
    expect(mockFocus).toHaveBeenCalledTimes(1);
    expect(mockInsertLink).toHaveBeenCalledWith(
      '“line one line two”',
      expect.stringMatching(/^quote:\/\//),
    );
    const first = state.fields;
    quote('   ');
    expect(state.fields).toBe(first);
  } finally {
    raf.mockRestore();
  }
});

test('captures exactly one send attempt, locks selection, retains rejection and clears success', () => {
  act(() => {
    renderer = create(tree('A'));
  });
  quote();
  const originalFields = state.fields;
  let attempt: ReturnType<typeof actions.capture>;
  act(() => {
    attempt = actions.capture(draft());
  });
  expect(() => actions.capture(draft())).toThrow();
  act(() => actions.clearQuote());
  quote('Another passage');
  expect(state.fields).toBe(originalFields);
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
  expect(state.fields).toBe(originalFields);
  act(() => {
    const accepted = actions.capture(draft());
    accepted.finish(true);
    accepted.finish(false);
  });
  expect(state.fields).toEqual({});
});

test('switches to the supplied store and closes previews while keeping drafts by store', () => {
  const first = createComposerValue<QuoteState>({ fields: {}, isBusy: false });
  const second = createComposerValue<QuoteState>({ fields: {}, isBusy: false });
  act(() => {
    renderer = create(tree('A', true, first));
  });
  quote();
  const fields = state.fields;
  const anchor = { pageX: 1, pageY: 2, width: 10, height: 10 };
  act(() => actions.previewQuote({ ...anchor, url: `quote://${fields.quotes![0]!.id}` }));
  const popover = () => renderer.root.findByType(AnchoredInfoPopover).props;
  expect(popover().anchor).toEqual(anchor);
  act(() => renderer.update(tree('A', true, first)));
  expect(state.fields).toBe(fields);
  expect(popover().anchor).toEqual(anchor);
  act(() => renderer.update(tree('B', true, second)));
  expect(state.fields).toEqual({});
  expect(actions.getFields()).toEqual({});
  expect(popover().anchor).toBeUndefined();
  act(() => renderer.update(tree('A', true, first)));
  expect(state.fields).toBe(fields);
  expect(popover().anchor).toBeUndefined();
});

test('a disabled or unsaved conversation offers no selection action', () => {
  act(() => {
    renderer = create(tree('A', false));
  });
  expect(selection).toBeUndefined();
  act(() => renderer.update(tree(undefined)));
  expect(selection).toBeUndefined();
});

test('late admission rejection after a session switch cannot restore the old quote in the new composer', () => {
  const first = createComposerValue<QuoteState>({ fields: {}, isBusy: false });
  const second = createComposerValue<QuoteState>({ fields: {}, isBusy: false });
  act(() => {
    renderer = create(tree('A', true, first));
  });
  quote();
  let attempt!: ReturnType<typeof actions.capture>;
  act(() => {
    attempt = actions.capture(draft());
  });
  act(() => renderer.update(tree('B', true, second)));
  act(() => attempt.finish(false));
  expect(state.fields).toEqual({});
  expect(first.get().fields.quotes).toHaveLength(1);
});

test('captures several selections in editor order and excludes deleted quotes', () => {
  act(() => {
    renderer = create(tree('A'));
  });
  quote('First');
  quote('Second');
  const available = state.fields.quotes!;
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
  expect(state.fields.quotes).toHaveLength(2);
});
