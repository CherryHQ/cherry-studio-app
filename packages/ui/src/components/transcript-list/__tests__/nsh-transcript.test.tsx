import { createRef, memo, useLayoutEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { TranscriptPacket } from '../../../../../../modules/nsh-transcript/protocol';
import {
  NshTranscript,
  NshTranscriptScope,
  useNshTranscriptSession,
  type NshTranscriptHandle,
  type NshRowBinding,
} from '../nsh-transcript';

const mockRelease = jest.fn();
jest.mock('expo-constants', () => ({ expoConfig: { extra: { includeNshTranscript: true } } }));
jest.mock('expo', () => ({
  useReleasingSharedObject: jest.requireActual('expo').useReleasingSharedObject,
  requireNativeModule: () => ({
    TranscriptSession: class {
      release() {
        mockRelease(this);
      }
    },
  }),
  requireNativeView: (_module: string, name: string) => (props: object) =>
    jest
      .requireActual('react')
      .createElement(name === 'NshTranscriptView' ? 'ReaderView' : 'MessageView', props),
}));
jest.mock('../../../utils/use-theme-color', () => ({
  useThemeColor: () => ['#000', '#333', '#eee', '#eee', '#55f', '#f22', '#080'],
}));
jest.mock('uniwind', () => ({ useResolveClassNames: () => ({ fontSize: 16, lineHeight: 24 }) }));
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
const onLoadNewer = jest.fn();
const onReturnToLatest = jest.fn();
const onFailure = jest.fn();
const progress = { set: jest.fn() } as unknown as SharedValue<number>;
let renderer: ReactTestRenderer | undefined;
let setState: (next: AppStateStatus) => void;

const question = { id: 'q', role: 'user' as const, text: 'Question' };
const answer = (text: string) => ({ id: 'a', role: 'assistant' as const, text });

const action = jest.fn();
type Message = { id: string; role: 'assistant' | 'user'; text: string; branchKey?: string };
const Subscription = memo(function Subscription({
  item,
  bind,
}: {
  item: Message;
  bind: NshRowBinding;
}) {
  useLayoutEffect(
    () =>
      bind(item.branchKey ?? item.id, { role: item.role, text: item.text }, [
        { id: 'copy', onPress: () => action(item.id) },
        { id: 'edit', disabled: true, onPress: () => action(item.id) },
      ]),
    [item, bind],
  );
  return null;
});

function show(messages: Message[], hasNewerMessages = false, windowKey = 'chat') {
  const tree = (
    <NshTranscriptScope enabled>
      <NshTranscript
        key={windowKey}
        ref={ref}
        messages={messages}
        initialMessageId={messages[0]?.branchKey ? messages[0].id : undefined}
        keyExtractor={(item) => item.branchKey ?? item.id}
        renderSubscription={(item, bind) => <Subscription item={item} bind={bind} />}
        scrollToBottom="Latest"
        scrollProgress={progress}
        contentTopInset={80}
        contentBottomInset={16}
        dockHeight={progress}
        onReady={onReady}
        onPosition={onPosition}
        onLoadOlder={onLoadOlder}
        onLoadNewer={onLoadNewer}
        hasNewerMessages={hasNewerMessages}
        onReturnToLatest={hasNewerMessages ? onReturnToLatest : undefined}
        onFailure={onFailure}
      />
    </NshTranscriptScope>
  );
  act(() => {
    if (renderer) renderer.update(tree);
    else renderer = create(tree);
  });
  windowId = packet().windowId;
}
let windowId: string;
const view = () => renderer!.root.findByType('ReaderView' as never).props;
const packet = (): TranscriptPacket => JSON.parse(view().packet);
const event = (payload: object) => ({
  nativeEvent: { data: JSON.stringify({ windowId, ...payload }) },
});
const emit = (payload: object) =>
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

const children = () => renderer!.root.findAllByType(Subscription.type);
const button = () => renderer!.root.findByType('ScrollButton' as never).props;

test('sends visible display data without native children and accepts only currently bound actions', () => {
  show([question, answer('First')]);
  expect(packet()).toMatchObject({
    windowId,
    sequence: 1,
    order: ['q', 'a'],
    insets: { top: 80, bottom: 16 },
    appearance: { glyphSize: 15 },
  });
  expect(view().children).toBeUndefined();
  emit({ kind: 'mounted', ids: ['a', 'unknown', 'a'] });
  expect(children()).toHaveLength(1);
  emit({ kind: 'applied', sequence: 1 });
  expect(packet().rows).toEqual([
    { id: 'a', revision: 1, row: { role: 'assistant', text: 'First' } },
  ]);
  emit({ kind: 'action', id: 'a', revision: 1, action: 'edit' });
  emit({ kind: 'action', id: 'a', revision: 1, action: 'delete' });
  expect(action).not.toHaveBeenCalled();
  emit({ kind: 'action', id: 'a', revision: 1, action: 'copy' });
  expect(action).toHaveBeenCalledWith('a');
  show([question, answer('Updated')]);
  emit({ kind: 'applied', sequence: 2 });
  expect(packet().rows?.[0].row.text).toBe('Updated');
  expect(packet().order).toBeUndefined();
  emit({ kind: 'action', id: 'a', revision: 1, action: 'copy' });
  const revision = packet().rows![0].revision;
  emit({ kind: 'mounted', ids: [] });
  emit({ kind: 'action', id: 'a', revision, action: 'copy' });
  expect(action).toHaveBeenCalledTimes(1);
  expect(children()).toHaveLength(0);
});

test('ignores removed IDs, reports the live position and uses the existing return button', () => {
  show([question, answer('First')]);
  emit({ kind: 'applied', sequence: 99 });
  expect(onReady).not.toHaveBeenCalled();
  emit({ kind: 'applied', sequence: 1 });
  expect(onReady).toHaveBeenCalledTimes(1);
  show([question]);
  emit({ kind: 'mounted', ids: ['a', 'q'] });
  expect(children().map((child) => child.props.item.id)).toEqual(['q']);
  emit({ kind: 'position', id: 'a', offset: 50, progress: 0.2, tailVisible: false });
  emit({ kind: 'position', id: 'q', offset: 50, progress: 0.3, tailVisible: false });
  expect(onPosition.mock.calls).toEqual([['q', 50]]);
  expect(progress.set).toHaveBeenCalledWith(0.3);
  expect(button().isAtBottom).toBe(false);
  emit({ kind: 'applied', sequence: 2 });
  act(() => button().onPress());
  emit({ kind: 'applied', sequence: 3 });
  expect(packet()).toEqual({ windowId, sequence: 4, followEnd: true });
  emit({ kind: 'position', id: '', offset: 0, progress: 1, tailVisible: true });
  expect(button().isAtBottom).toBe(true);
  emit({ kind: 'older' });
  expect(onLoadOlder).toHaveBeenCalledTimes(1);
  emit({ kind: 'newer' });
  expect(onLoadNewer).not.toHaveBeenCalled();
});

test('loads newer history and returns to the live window from its last loaded row', () => {
  show([question], true);
  emit({ kind: 'applied', sequence: 1 });
  emit({ kind: 'position', id: '', offset: 0, progress: 1, tailVisible: true });
  expect(button().isAtBottom).toBe(false);
  emit({ kind: 'newer' });
  expect(onLoadNewer).toHaveBeenCalledTimes(1);
  act(() => button().onPress());
  expect(onReturnToLatest).toHaveBeenCalledTimes(1);
});

test('uses the same stable branch key for the row, its current answer and a jump', async () => {
  show([{ ...answer('First'), branchKey: 'group' }]);
  expect(packet().initialMessageId).toBe('group');
  emit({ kind: 'mounted', ids: ['group'] });
  const original = children()[0];
  emit({ kind: 'applied', sequence: 1, reached: 'group' });
  expect(onReady).toHaveBeenCalledWith('a');
  show([{ ...answer('Second'), id: 'b', branchKey: 'group' }]);
  expect(children()[0]).toBe(original);
  expect(original.props.item.text).toBe('Second');
  emit({ kind: 'applied', sequence: 2 });
  emit({ kind: 'applied', sequence: 3 });
  emit({ kind: 'position', id: 'group', offset: 28, progress: 0.3, tailVisible: true });
  expect(onPosition).toHaveBeenCalledWith('b', 28);
  expect(await ref.current!.scrollToMessage('a')).toBe(false);
  let jump!: Promise<boolean>;
  act(() => {
    jump = ref.current!.scrollToMessage('b');
  });
  expect(packet()).toEqual({ windowId, sequence: 4, scrollTo: 'group' });
  emit({ kind: 'applied', sequence: 4, reached: 'group' });
  expect(await jump).toBe(true);
});

test('does not time out in the background and retires a silent view once after resuming', async () => {
  show([question]);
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
  show([question]);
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

test('screen ownership survives keyed chat changes and releases the engine on reset, disable and unmount', async () => {
  let session: ReturnType<typeof useNshTranscriptSession> = null;
  function Chat() {
    const current = useNshTranscriptSession();
    useLayoutEffect(() => {
      session = current;
    }, [current]);
    return null;
  }
  function screen(key: string, enabled = true) {
    const tree = (
      <NshTranscriptScope enabled={enabled}>
        <Chat key={key} />
      </NshTranscriptScope>
    );
    act(() => {
      if (renderer) renderer.update(tree);
      else renderer = create(tree);
    });
    return session;
  }
  const first = screen('first')!;
  expect(screen('second')).toBe(first);
  expect(mockRelease).not.toHaveBeenCalled();
  act(() => first.reset());
  await Promise.resolve();
  expect(mockRelease).toHaveBeenCalledWith(first.reader);
  const next = screen('second')!;
  expect(next.reader).not.toBe(first.reader);
  expect(screen('second', false)).toBeNull();
  await Promise.resolve();
  expect(mockRelease).toHaveBeenCalledWith(next.reader);
  const last = screen('second')!;
  act(() => renderer!.unmount());
  renderer = undefined;
  await Promise.resolve();
  expect(mockRelease).toHaveBeenCalledWith(last.reader);
});

test('a previous window cannot acknowledge, page, mount or move a new window with the same keys', () => {
  show([question]);
  const previous = packet().windowId;
  const engine = view().session;
  show([question], false, 'history');
  expect(view().session).toBe(engine);
  expect(packet().windowId).not.toBe(previous);
  emit({ windowId: previous, kind: 'applied', sequence: 1 });
  emit({ windowId: previous, kind: 'mounted', ids: ['q'] });
  emit({ windowId: previous, kind: 'older' });
  emit({
    windowId: previous,
    kind: 'position',
    id: 'q',
    offset: 1,
    progress: 0.5,
    tailVisible: false,
  });
  expect(onReady).not.toHaveBeenCalled();
  expect(onPosition).not.toHaveBeenCalled();
  expect(onLoadOlder).not.toHaveBeenCalled();
  expect(children()).toHaveLength(0);
  emit({ kind: 'applied', sequence: 1 });
  expect(onReady).toHaveBeenCalledTimes(1);
});
