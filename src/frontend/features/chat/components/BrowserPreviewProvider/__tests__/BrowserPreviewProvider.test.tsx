import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { MessageListItem } from '@/frontend/components/Message';
import type { BrowserActivity } from '@/shared/contracts/browser';

import { BrowserPreviewProvider, useBrowserPreview } from '..';

const mockListeners = new Set<() => void>();
let mockActivity: BrowserActivity | null;
let mockSelecting = false;
const mockBrowser = {
  subscribe: (notify: () => void) => {
    mockListeners.add(notify);
    return () => mockListeners.delete(notify);
  },
  activity: (id: string) => (id === 'session' ? mockActivity : null),
  control: jest.fn(async () => {}),
};

jest.mock('expo-router', () => ({ useIsFocused: () => true }));
jest.mock('@/frontend/data', () => ({ useBackendModule: () => mockBrowser }));
jest.mock('@/frontend/i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, format: { number: String } }),
}));
jest.mock('../../../share/chatShareSelection', () => ({
  useIsChatShareSelecting: () => mockSelecting,
}));
jest.mock('@cherrystudio/ui/components', () => ({
  BottomSheet: 'Sheet',
  WebSurface: { Activity: 'Activity', Stage: 'Stage' },
  useToast: () => ({ toast: { show: jest.fn() } }),
}));
jest.mock('../../../../../../../modules/agent-browser/view', () => ({ BrowserSurface: 'Page' }));

const activity: BrowserActivity = {
  turnId: 'turn',
  purpose: 'Compare products',
  site: 'https://example.org',
  control: 'agent',
  step: 'read',
  tabId: 'one',
  tabIds: ['one'],
};

function Reply(props: Partial<MessageListItem>) {
  return useBrowserPreview({
    id: 'reply',
    role: 'assistant',
    data: { parts: [] },
    status: 'pending',
    agentSessionId: 'session',
    turnId: 'turn',
    ...props,
  });
}

function transcript(sessionId = 'session') {
  return (
    <BrowserPreviewProvider sessionId={sessionId}>
      <Reply status="success" />
      <Reply turnId="earlier" />
      <Reply agentSessionId="elsewhere" />
      <Reply />
    </BrowserPreviewProvider>
  );
}

function publish(next: BrowserActivity | null) {
  act(() => {
    mockActivity = next;
    for (const notify of mockListeners) notify();
  });
}

let renderer: ReactTestRenderer;
beforeEach(() => {
  mockSelecting = false;
  mockActivity = null;
  mockBrowser.control.mockClear();
  act(() => {
    renderer = create(transcript());
  });
});
afterEach(() => {
  act(() => renderer.unmount());
});

it('follows only the current answer and tab, and detaches while sharing or away', () => {
  const { root } = renderer;
  publish({ ...activity, tabId: '', tabIds: [] });
  expect(root.findAllByType('Activity')).toHaveLength(0);
  publish(activity);
  const preview = root.findByType('Activity');
  expect(preview.findByType('Page').props.tabId).toBe('one');
  publish({ ...activity, step: 'switch', tabId: 'two', tabIds: ['one', 'two'] });
  expect(root.findByType('Activity')).toBe(preview);
  expect(root.findByType('Page').props.tabId).toBe('two');
  act(() => preview.props.onPress());
  act(() => renderer.update(transcript('elsewhere')));
  expect(root.findAllByType('Page')).toHaveLength(0);
  mockSelecting = true;
  act(() => renderer.update(transcript()));
  expect(root.findAllByType('Activity')).toHaveLength(0);
  mockSelecting = false;
  act(() => renderer.update(transcript()));
  expect(root.findByType('Activity').findByType('Page').props.tabId).toBe('two');
  publish(null);
  expect(root.findAllByType('Activity')).toHaveLength(0);
  expect(root.findAllByType('Sheet')).toHaveLength(0);
});

it('moves the same tab into the panel without taking over, and keeps private input out of the message', () => {
  const { root } = renderer;
  publish(activity);
  const open = () => act(() => root.findByType('Activity').props.onPress());
  const close = () => act(() => root.findByType('Sheet').props.onClose());
  open();
  expect(root.findByType('Page').props.tabId).toBe('one');
  expect(root.findByType('Stage').props.title).toBe('Compare products');
  expect(root.findByType('Activity').findAllByType('Page')).toHaveLength(0);
  expect(mockBrowser.control).not.toHaveBeenCalled();
  act(() => root.findByType('Stage').props.action.onPress());
  expect(mockBrowser.control).toHaveBeenCalledWith('session', 'turn', 'take', undefined);
  publish({ ...activity, control: 'user' });
  close();
  expect(root.findAllByType('Page')).toHaveLength(0);
  open();
  expect(root.findByType('Stage').props.notice).toBe('browser.private');
  expect(mockBrowser.control).toHaveBeenCalledTimes(1);
  const viewport = { top: 0, bottom: 0.85 };
  act(() => root.findByType('Stage').props.action.onPress(viewport));
  expect(mockBrowser.control).toHaveBeenLastCalledWith('session', 'turn', 'resume', viewport);
  publish(activity);
  close();
  expect(root.findByType('Activity').findByType('Page').props.tabId).toBe('one');
});

it('waits for the user before showing a login page and discards the panel when the turn ends', () => {
  const { root } = renderer;
  publish({ ...activity, control: 'waiting', step: 'login' });
  expect(root.findAllByType('Page')).toHaveLength(0);
  act(() => root.findByType('Activity').props.onPress());
  expect(mockBrowser.control).toHaveBeenCalledWith('session', 'turn', 'take', undefined);
  publish({ ...activity, control: 'user' });
  expect(root.findByType('Page').props.tabId).toBe('one');
  publish(null);
  expect(root.findAllByType('Page')).toHaveLength(0);
  expect(root.findAllByType('Sheet')).toHaveLength(0);
  expect(mockBrowser.control).toHaveBeenCalledTimes(1);
});

it('drops the previous tab host when switching to a tab at another origin', () => {
  const { root } = renderer;
  publish({ ...activity, control: 'user' });
  act(() => root.findByType('Activity').props.onPress());
  act(() =>
    root.findByType('Page').props.onHostChange({ nativeEvent: { host: 'accounts.example.org' } }),
  );
  expect(root.findByType('Sheet').props.title).toBe('accounts.example.org');
  publish({
    ...activity,
    site: 'https://other.org',
    control: 'user',
    tabId: 'two',
    tabIds: ['one', 'two'],
  });
  expect(root.findByType('Sheet').props.title).toBe('other.org  ·  2/2');
  act(() =>
    root.findByType('Page').props.onHostChange({ nativeEvent: { host: 'login.other.org' } }),
  );
  expect(root.findByType('Sheet').props.title).toBe('login.other.org  ·  2/2');
});
