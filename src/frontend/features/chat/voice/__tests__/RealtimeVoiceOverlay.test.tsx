import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { RealtimeVoiceCall, RealtimeVoiceModule } from '@/shared/contracts/voice';

import { RealtimeVoiceOverlay } from '../RealtimeVoiceOverlay';

const mockCallOverlayRender = jest.fn();
const mockFloatingPillRender = jest.fn();
const mockToast = jest.fn();
const mockNavigate = jest.fn();
const mockDismissTo = jest.fn();
const mockUpdateLevel = jest.fn();

let mockCall: RealtimeVoiceCall | null = null;
const callListeners = new Set<() => void>();
let mockSessionId: string | undefined = 'session-1';

const mockRealtime: RealtimeVoiceModule = {
  start: jest.fn(async () => undefined),
  end: jest.fn(async () => undefined),
  reconnect: jest.fn(async () => undefined),
  dismiss: jest.fn(() => {
    mockCall = null;
    for (const listener of callListeners) listener();
  }),
  setMinimized: jest.fn((minimized: boolean) => {
    if (mockCall) {
      mockCall = { ...mockCall, minimized };
      for (const listener of callListeners) listener();
    }
  }),
  setMuted: jest.fn(async () => undefined),
  setRoute: jest.fn(async () => undefined),
  interrupt: jest.fn(async () => undefined),
  sendText: jest.fn(),
  sendToSession: jest.fn(async () => undefined),
  stopWork: jest.fn(async () => undefined),
  getCall: () => mockCall,
  subscribe(listener) {
    callListeners.add(listener);
    return () => callListeners.delete(listener);
  },
  getLevels: () => ({ input: 0, output: 0 }),
  subscribeLevels: () => () => {},
};

function emitCall(next: RealtimeVoiceCall | null) {
  mockCall = next;
  for (const listener of callListeners) listener();
}

jest.mock('expo-router', () => ({
  usePathname: () => '/chat/session-1',
  useRouter: () => ({ navigate: mockNavigate, dismissTo: mockDismissTo }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/appShell/navigation/chat', () => ({
  conversationHref: ({ sessionId }: { sessionId: string }) => `/chat/${sessionId}`,
  useConversationTarget: () => ({ sessionId: mockSessionId }),
}));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ realtime: mockRealtime }),
  useMultiplePreferences: () => [
    { language: '', vad: 'auto', noiseReduction: 'near_field' },
    jest.fn(async () => undefined),
  ],
}));
jest.mock('@/frontend/hooks/agent', () => ({
  useAgentSession: () => ({ data: { id: 'session-1', agentId: 'agent-1' } }),
  useAgentApiById: () => ({ agent: { id: 'agent-1', name: 'Cherry Assistant' } }),
}));
jest.mock('@cherrystudio/ui/layout', () => ({
  ContentStack: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@cherrystudio/ui/components', () => {
  const mockReact = require('react') as typeof import('react');
  return {
    BottomSheet: ({ children, open }: { children: ReactNode; open: boolean }) =>
      open ? mockReact.createElement('BottomSheet', null, children) : null,
    Button: (props: Record<string, unknown>) => mockReact.createElement('Button', props),
    Input: (props: Record<string, unknown>) => mockReact.createElement('Input', props),
    OptionPickerBottomSheet: () => null,
    Section: Object.assign(({ children }: { children: ReactNode }) => children, {
      SelectItem: (props: Record<string, unknown>) => mockReact.createElement('SelectItem', props),
    }),
    Typography: {
      Body: (props: Record<string, unknown>) => mockReact.createElement('TypographyBody', props),
      Caption: (props: Record<string, unknown>) =>
        mockReact.createElement('TypographyCaption', props),
      SectionTitle: (props: Record<string, unknown>) =>
        mockReact.createElement('TypographySectionTitle', props),
    },
    useRecordingLevel: () => ({
      level: { get: () => 0, set: mockUpdateLevel },
      updateLevel: mockUpdateLevel,
    }),
    useToast: () => ({ toast: { show: mockToast } }),
    RealtimeVoice: {
      CallOverlay: (props: Record<string, unknown>) => {
        mockCallOverlayRender(props);
        return mockReact.createElement('CallOverlay', props, props.subtitle as ReactNode);
      },
      FloatingPill: (props: Record<string, unknown>) => {
        mockFloatingPillRender(props);
        return mockReact.createElement('FloatingPill', props);
      },
    },
  };
});

let renderer: ReactTestRenderer | undefined;

beforeEach(() => {
  jest.clearAllMocks();
  mockCall = null;
  mockSessionId = 'session-1';
  callListeners.clear();
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

function baseCall(overrides: Partial<RealtimeVoiceCall> = {}): RealtimeVoiceCall {
  return {
    id: 'call-1',
    sessionId: 'session-1',
    phase: 'connecting',
    startedAt: null,
    muted: false,
    minimized: false,
    route: 'speaker',
    vendorId: 'openai',
    modelName: 'GPT Realtime',
    canDelegate: true,
    transcript: [],
    work: null,
    ...overrides,
  };
}

test('renders Doubao full-screen call overlay without a pre-connect clock, transitions to minimized floating pill, and dismisses cleanly on hang-up', () => {
  mockCall = baseCall({ phase: 'connecting', startedAt: null });
  act(() => {
    renderer = create(<RealtimeVoiceOverlay />);
  });
  expect(mockCallOverlayRender).toHaveBeenCalledTimes(1);
  expect(mockCallOverlayRender.mock.calls[0]?.[0]).toMatchObject({
    agentName: 'Cherry Assistant',
    modelName: 'GPT Realtime',
    durationLabel: undefined,
    ready: false,
  });

  // Connect the call: duration starts and controls unlock.
  act(() => {
    emitCall(baseCall({ phase: 'listening', startedAt: Date.now() }));
  });
  expect(mockCallOverlayRender.mock.calls.at(-1)?.[0]).toMatchObject({
    durationLabel: '00:00',
    ready: true,
  });

  // Minimize transitions to global floating pill.
  act(() => {
    (mockCallOverlayRender.mock.calls.at(-1)?.[0] as { onMinimize: () => void }).onMinimize();
  });
  expect(mockRealtime.setMinimized).toHaveBeenCalledWith(true);
  expect(mockFloatingPillRender).toHaveBeenCalledTimes(1);

  // Expanding navigates back to the call session if user switched away.
  mockSessionId = 'other-session';
  act(() => {
    renderer!.update(<RealtimeVoiceOverlay />);
  });
  act(() => {
    (mockFloatingPillRender.mock.calls.at(-1)?.[0] as { onExpand: () => void }).onExpand();
  });
  expect(mockNavigate).toHaveBeenCalledWith('/chat/session-1');
  expect(mockRealtime.setMinimized).toHaveBeenLastCalledWith(false);

  // Clean close without error hides the overlay immediately.
  act(() => {
    emitCall(baseCall({ phase: 'closed', startedAt: Date.now() }));
  });
  expect(renderer?.toJSON()).toBeNull();
});

test('auto-minimizes full-screen overlay when delegated Agent work awaits user approval and reports persistence failure once', () => {
  mockCall = baseCall({ phase: 'listening', startedAt: Date.now() });
  act(() => {
    renderer = create(<RealtimeVoiceOverlay />);
  });
  act(() => {
    emitCall(
      baseCall({
        phase: 'listening',
        startedAt: Date.now(),
        work: { turnId: 'turn-1', status: 'awaiting-approval' },
      }),
    );
  });
  expect(mockRealtime.setMinimized).toHaveBeenCalledWith(true);

  act(() => {
    emitCall(baseCall({ phase: 'closed', error: 'failed', persistFailed: true }));
  });
  expect(mockToast).toHaveBeenCalledTimes(1);
  expect(mockToast).toHaveBeenCalledWith({
    label: 'voice.realtime.persistFailed',
    variant: 'danger',
  });
});
