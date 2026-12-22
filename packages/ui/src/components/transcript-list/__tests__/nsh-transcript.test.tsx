import { createRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { TranscriptPacket } from '../../../../../../modules/nsh-transcript/protocol';
import { NshTranscript, type NshTranscriptHandle } from '../nsh-transcript';

jest.mock('../../../../../../modules/nsh-transcript', () => ({
  ...jest.requireActual('../../../../../../modules/nsh-transcript/channel'),
  ...jest.requireActual('../../../../../../modules/nsh-transcript/protocol'),
  NativeMessage: (props: object) => jest.requireActual('react').createElement('MessageView', props),
  NativeTranscript: (props: object) =>
    jest.requireActual('react').createElement('ReaderView', props),
}));
jest.mock('../../../layout/keyboard-spacer', () => ({ DockSpacer: () => null }));
jest.mock('../../scroll-to-bottom-button', () => ({
  ScrollToBottomButton: (props: object) =>
    jest.requireActual('react').createElement('ScrollButton', props),
}));

const originalState = AppState.currentState;
const ref = createRef<NshTranscriptHandle>();
const onReady = jest.fn();
const onPosition = jest.fn();
const onLoadOlder = jest.fn();
const onFailure = jest.fn();
const progress = { set: jest.fn() } as unknown as SharedValue<number>;
let renderer: ReactTestRenderer | undefined;
let setState: (next: AppStateStatus) => void;

const question = { id: 'q', role: 'user' as const, text: 'Question' };
const answer = (text: string) => ({ id: 'a', role: 'assistant' as const, text });

function show(
  ...messages: { id: string; role: 'assistant' | 'user'; text: string; branchKey?: string }[]
) {
  const tree = (
    <NshTranscript
      ref={ref}
      messages={messages}
      initialMessageId={messages[0]?.branchKey ? messages[0].id : undefined}
      keyExtractor={(item) => item.branchKey ?? item.id}
      renderRow={(item) => item.text}
      scrollToBottom="Latest"
      scrollProgress={progress}
      contentTopInset={80}
      contentBottomInset={16}
      dockHeight={progress}
      onReady={onReady}
      onPosition={onPosition}
      onLoadOlder={onLoadOlder}
      onFailure={onFailure}
    />
  );
  act(() => {
    if (renderer) renderer.update(tree);
    else renderer = create(tree);
  });
}
const view = () => renderer!.root.findByType('ReaderView' as never).props;
const packet = (): TranscriptPacket => JSON.parse(view().packet);
const event = (payload: unknown) => ({ nativeEvent: { data: JSON.stringify(payload) } });
const emit = (payload: unknown) =>
  act(() => {
    view().onTranscript(event(payload));
  });

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    setState = (next) => {
      AppState.currentState = next;
      listener(next);
    };
    return { remove: jest.fn() };
  });
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  jest.restoreAllMocks();
  AppState.currentState = originalState;
  jest.useRealTimers();
});

const children = () => renderer!.root.findAllByType('MessageView' as never);
const button = () => renderer!.root.findByType('ScrollButton' as never).props;

test('sends keys only and keeps streaming, standard menus and card state in the same React row', () => {
  show(question, answer('First'));
  expect(packet()).toEqual({ sequence: 1, order: ['q', 'a'], insets: { top: 80, bottom: 16 } });
  expect(children()).toHaveLength(0);
  emit({ kind: 'mounted', ids: ['a', 'unknown', 'a'] });
  const original = children()[0];
  expect(children()).toHaveLength(1);
  expect(original.props.children.props.children).toBe('First');
  emit({ kind: 'applied', sequence: 1 });
  show(question, answer('First part done'));
  expect(packet()).toEqual({ sequence: 1, order: ['q', 'a'], insets: { top: 80, bottom: 16 } });
  expect(children()[0]).toBe(original);
  expect(original.props.children.props.children).toBe('First part done');
  emit({ kind: 'mounted', ids: ['a', 2] });
  expect(children()[0]).toBe(original);
  show({ ...question, id: 'older' }, question, answer('Card'));
  expect(children()[0]).toBe(original);
  expect(original.props.children.props.children).toBe('Card');
  emit({ kind: 'mounted', ids: [] });
  expect(children()).toHaveLength(0);
});

test('ignores removed IDs, reports the live position and uses the existing return button', () => {
  show(question, answer('First'));
  emit({ kind: 'applied', sequence: 99 });
  expect(onReady).not.toHaveBeenCalled();
  emit({ kind: 'applied', sequence: 1 });
  expect(onReady).toHaveBeenCalledTimes(1);
  show(question);
  emit({ kind: 'mounted', ids: ['a', 'q'] });
  expect(children().map((child) => child.props.messageId)).toEqual(['q']);
  emit({ kind: 'position', id: 'a', offset: 50, progress: 0.2, tailVisible: false });
  emit({ kind: 'position', id: 'q', offset: 50, progress: 0.3, tailVisible: false });
  expect(onPosition.mock.calls).toEqual([['q', 50]]);
  expect(progress.set).toHaveBeenCalledWith(0.3);
  expect(button().isAtBottom).toBe(false);
  emit({ kind: 'applied', sequence: 2 });
  act(() => button().onPress());
  expect(packet()).toEqual({ sequence: 3, followEnd: true });
  emit({ kind: 'position', id: '', offset: 0, progress: 1, tailVisible: true });
  expect(button().isAtBottom).toBe(true);
  emit({ kind: 'older' });
  expect(onLoadOlder).toHaveBeenCalledTimes(1);
});

test('uses the same stable branch key for the row, its current answer and a jump', async () => {
  show({ ...answer('First'), branchKey: 'group' });
  expect(packet().initialMessageId).toBe('group');
  emit({ kind: 'mounted', ids: ['group'] });
  const original = children()[0];
  emit({ kind: 'applied', sequence: 1 });
  show({ ...answer('Second'), id: 'b', branchKey: 'group' });
  expect(children()[0]).toBe(original);
  expect(original.props.children.props.children).toBe('Second');
  emit({ kind: 'position', id: 'group', offset: 28, progress: 0.3, tailVisible: true });
  expect(onPosition).toHaveBeenCalledWith('b', 28);
  expect(await ref.current!.scrollToMessage('a')).toBe(false);
  let jump!: Promise<boolean>;
  act(() => {
    jump = ref.current!.scrollToMessage('b');
  });
  expect(packet()).toEqual({ sequence: 2, scrollTo: 'group' });
  emit({ kind: 'applied', sequence: 2, reached: 'group' });
  expect(await jump).toBe(true);
});

test('does not time out in the background and retires a silent view once after resuming', async () => {
  show(question);
  act(() => setState('background'));
  act(() => jest.advanceTimersByTime(30_000));
  expect(onFailure).not.toHaveBeenCalled();
  act(() => setState('active'));
  act(() => jest.advanceTimersByTime(12_000));
  expect(onFailure).toHaveBeenCalledTimes(1);
  act(() => view().onFailure());
  emit({ kind: 'applied', sequence: 1 });
  expect(onFailure).toHaveBeenCalledTimes(1);
  expect(onReady).not.toHaveBeenCalled();
  expect(await ref.current!.scrollToMessage('q')).toBe(false);
});

test('settles jumps when a chat unmounts and ignores late events from its native view', async () => {
  show(question);
  emit({ kind: 'applied', sequence: 1 });
  const { onTranscript, onFailure: fail } = view();
  const handle = ref.current!;
  let jump!: Promise<boolean>;
  act(() => {
    jump = handle.scrollToMessage('q');
  });
  expect(packet().scrollTo).toBe('q');
  act(() => renderer!.unmount());
  renderer = undefined;
  expect(await jump).toBe(false);
  expect(await handle.scrollToMessage('q')).toBe(false);
  act(() => {
    onTranscript(event({ kind: 'position', id: 'q', progress: 0, offset: 0, tailVisible: false }));
    fail();
  });
  expect(onPosition).not.toHaveBeenCalled();
  expect(onFailure).not.toHaveBeenCalled();
});
