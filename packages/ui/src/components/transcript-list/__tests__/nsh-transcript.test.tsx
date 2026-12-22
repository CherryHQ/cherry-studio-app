import { createRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  answer,
  appearance,
  question,
} from '../../../../../../modules/nsh-transcript/__tests__/_fixtures';
import type {
  TranscriptPacket,
  TranscriptRow,
} from '../../../../../../modules/nsh-transcript/protocol';
import { NshTranscript, type NshTranscriptHandle } from '../nsh-transcript';

jest.mock('../../../../../../modules/nsh-transcript', () => ({
  ...jest.requireActual('../../../../../../modules/nsh-transcript/channel'),
  ...jest.requireActual('../../../../../../modules/nsh-transcript/protocol'),
  NativeMessage: (props: object) => jest.requireActual('react').createElement('MessageView', props),
  NativeTranscript: (props: object) =>
    jest.requireActual('react').createElement('ReaderView', props),
}));
jest.mock('../../../layout/keyboard-spacer', () => ({ DockSpacer: () => null }));
jest.mock('../../../utils/use-theme-color', () => ({
  useThemeColor: () => ['#fff', '#222', '#999', '#eef', '#ddd', '#00d', '#b82222'],
}));
jest.mock('uniwind', () => ({ useResolveClassNames: () => ({ fontSize: 16, lineHeight: 23 }) }));

const originalState = AppState.currentState;
const ref = createRef<NshTranscriptHandle>();
const onReady = jest.fn();
const onAction = jest.fn();
const onToolbarPress = jest.fn();
const onPosition = jest.fn();
const onVisibleContent = jest.fn();
const onLoadOlder = jest.fn();
const onFailure = jest.fn();
const progress = { set: jest.fn() } as unknown as SharedValue<number>;
let renderer: ReactTestRenderer | undefined;
let setState: (next: AppStateStatus) => void;

function show(...rows: TranscriptRow[]) {
  const tree = (
    <NshTranscript
      ref={ref}
      rows={rows}
      renderInlineRow={(index) => rows[index].id}
      labels={appearance.labels}
      renderHeader={(index) => 'Header ' + rows[index].id}
      renderTranslation={(index) => 'Translation ' + rows[index].id}
      renderToolbar={() => null}
      onToolbarPress={onToolbarPress}
      showDetails={appearance.showDetails}
      scrollToBottom={appearance.scrollToBottom}
      scrollProgress={progress}
      contentTopInset={80}
      contentBottomInset={16}
      dockHeight={progress}
      onReady={onReady}
      onAction={onAction}
      onPosition={onPosition}
      onVisibleContent={onVisibleContent}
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

test('coalesces updates and only accepts events for the latest window', () => {
  show(question, answer('First'));
  expect(packet()).toMatchObject({ sequence: 1, order: ['q', 'a'] });
  show(question, answer('First part'));
  show(question, answer('First part done', false));
  emit({ kind: 'applied', sequence: 99 });
  expect(onReady).not.toHaveBeenCalled();
  emit({ kind: 'applied', sequence: 1 });
  expect(packet()).toMatchObject({
    sequence: 2,
    changes: [{ id: 'a', append: true, text: ' part done' }],
  });
  emit({ kind: 'applied', sequence: 1 });
  expect(onReady).toHaveBeenCalledTimes(1);
  show(question);
  emit({ kind: 'details', id: 'a' });
  emit({ kind: 'details', id: 'removed' });
  emit({ kind: 'details', id: 'q' });
  emit({ kind: 'visible', images: ['q', 'a'], reasoning: ['a'] });
  expect(onVisibleContent).toHaveBeenCalledWith({ images: ['q'], reasoning: [] });
  expect(onAction.mock.calls).toEqual([[{ kind: 'details', id: 'q' }]]);
  emit({ kind: 'position', id: 'a', offset: 50, progress: 0.2 });
  emit({ kind: 'position', id: 'q', offset: 50, progress: 0.3 });
  expect(onPosition.mock.calls).toEqual([['q', 50]]);
  expect(progress.set).toHaveBeenCalledWith(0.3);
  emit({ kind: 'older' });
  expect(onLoadOlder).toHaveBeenCalledTimes(1);
});

test('mounts only requested interactive rows and keeps their identity across history changes', () => {
  const first = { ...answer(''), meta: { inline: true as const } };
  const second = { ...first, id: 'b' };
  show(question, first, second);
  const children = () => renderer!.root.findAllByType('MessageView' as never);
  expect(children()).toHaveLength(0);
  emit({ kind: 'mounted', ids: ['a', 'unknown', 'q', 'a'] });
  const original = children()[0];
  expect(children().map((child) => child.props.messageId)).toEqual(['row:a']);
  expect(original.props.children.props.children).toBe('a');
  emit({ kind: 'mounted', ids: ['a', 2] });
  expect(children()).toEqual([original]);
  emit({ kind: 'mounted', ids: ['a', 'b'] });
  show({ ...question, id: 'older' }, question, { ...first, pending: false }, second);
  expect(children()[0]).toBe(original);
  expect(children().map((child) => child.props.children.props.children)).toEqual(['a', 'b']);
  show(question, answer('ordinary'), second);
  emit({ kind: 'mounted', ids: ['a', 'b'] });
  expect(children().map((child) => child.props.messageId)).toEqual(['header:a', 'row:b']);
  emit({ kind: 'mounted', ids: [] });
  expect(children()).toHaveLength(0);
});

test('binds the header and visible translation separately, and drops late toolbar presses', () => {
  const row = {
    ...answer('Answer', false),
    toolbar: { buttons: [{ id: 'copy', icon: 'copy' as const, label: 'Copy' }], translation: true },
  };
  show(row);
  const press = () => emit({ kind: 'toolbar', id: 'a', value: 'copy' });
  press();
  expect(onToolbarPress).not.toHaveBeenCalled();
  emit({ kind: 'mounted', ids: ['a'] });
  const slots = () =>
    renderer!.root.findAllByType('MessageView' as never).map((child) => child.props.messageId);
  expect(slots()).toEqual(['header:a', 'translation:a']);
  press();
  expect(onToolbarPress).toHaveBeenCalledWith('a', 'copy');
  show(answer('stream'));
  expect(slots()).toEqual(['header:a']);
  press();
  show({ ...row, meta: { inline: true } });
  expect(slots()).toEqual(['row:a']);
  press();
  show(row);
  emit({ kind: 'mounted', ids: [] });
  press();
  expect(onToolbarPress).toHaveBeenCalledTimes(1);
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
  emit({ kind: 'details', id: 'q' });
  expect(onFailure).toHaveBeenCalledTimes(1);
  expect(onReady).not.toHaveBeenCalled();
  expect(onAction).not.toHaveBeenCalled();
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
    onTranscript(event({ kind: 'position', id: 'q', progress: 0, offset: 0 }));
    onTranscript(event({ kind: 'details', id: 'q' }));
    fail();
  });
  expect(onPosition).not.toHaveBeenCalled();
  expect(onAction).not.toHaveBeenCalled();
  expect(onFailure).not.toHaveBeenCalled();
});
