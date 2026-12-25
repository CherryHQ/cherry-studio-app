import type { HeaderToolbarAction } from '@cherrystudio/ui/components';
import { createElement } from 'react';
import { Keyboard } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { RealtimeVoiceCall } from '@/shared/contracts/voice';
import { type UniqueModelId } from '@/shared/data/types/model';

import {
  ChatRealtimeHeaderScope,
  type ChatRealtimeHeaderTrigger,
  useChatRealtimeHeaderAvailability,
  usePublishChatRealtimeTrigger,
} from '../chatRealtimeHeaderContext';
import { useChatRealtimeHeaderAction } from '../useChatRealtimeHeaderAction';

let mockSelection: UniqueModelId | null;
let mockModelEnabled = true;
let mockProviderEnabled = true;
let mockPreset = 'openai';
let mockCall: RealtimeVoiceCall | null = null;
const mockStart = jest.fn(async () => undefined);
const mockToast = jest.fn();
const mockUseModels = jest.fn();

jest.mock('@cherrystudio/ui/components', () => ({
  useToast: () => ({ toast: { show: mockToast } }),
}));
jest.mock('@cherrystudio/app-icons/icons/audio-lines', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/data', () => ({
  usePreference: () => [mockSelection],
  useBackendModule: () => ({
    realtime: { start: mockStart, getCall: () => mockCall, subscribe: () => () => {} },
  }),
}));
jest.mock('@/frontend/hooks/chat', () => ({
  useModels: (...args: unknown[]) => mockUseModels(...args),
  useProviders: () => ({
    providers: [
      {
        id: 'provider',
        presetProviderId: mockPreset,
        isEnabled: mockProviderEnabled,
        authType: 'api-key',
      },
    ],
  }),
}));

let renderer: ReactTestRenderer | undefined;
let dismissSpy: jest.SpyInstance;

function Probe({ trigger }: { trigger: ChatRealtimeHeaderTrigger | null }) {
  usePublishChatRealtimeTrigger(trigger);
  const availability = useChatRealtimeHeaderAvailability();
  const action = useChatRealtimeHeaderAction(availability === 'disabled');
  return createElement('Action', { action: availability === 'hidden' ? undefined : action });
}

function getAction(): HeaderToolbarAction | undefined {
  return renderer?.root.findByType('Action' as never).props.action;
}

function mount(trigger: ChatRealtimeHeaderTrigger | null) {
  act(() => {
    renderer = create(
      <ChatRealtimeHeaderScope>
        <Probe trigger={trigger} />
      </ChatRealtimeHeaderScope>,
    );
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSelection = 'provider::realtime';
  mockModelEnabled = true;
  mockProviderEnabled = true;
  mockPreset = 'openai';
  mockCall = null;
  mockUseModels.mockImplementation(() => ({
    models: mockModelEnabled
      ? [
          {
            id: 'provider::realtime',
            providerId: 'provider',
            modelId: 'gpt-realtime',
            isEnabled: mockModelEnabled,
            capabilities: ['realtime'],
          },
        ]
      : [],
  }));
  dismissSpy = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
});

afterEach(() => {
  dismissSpy.mockRestore();
  act(() => renderer?.unmount());
  renderer = undefined;
});

test.each([
  [
    'without a selection',
    () => {
      mockSelection = null;
    },
  ],
  [
    'for a disabled model',
    () => {
      mockModelEnabled = false;
    },
  ],
  [
    'for a disabled provider',
    () => {
      mockProviderEnabled = false;
    },
  ],
  [
    'for a compatible proxy',
    () => {
      mockPreset = 'openai-compatible';
    },
  ],
])('hides the call entry %s', (_label, arrange) => {
  arrange();
  mount({ disabled: false, ensureSession: jest.fn() });
  expect(getAction()).toBeUndefined();
});

test('hides the call entry when no trigger is published', () => {
  mount(null);
  expect(getAction()).toBeUndefined();
});

test('queries only the selected realtime model row and propagates disabled trigger state', () => {
  mount({ disabled: true, ensureSession: jest.fn() });
  expect(mockUseModels).toHaveBeenCalledWith(
    { id: 'provider::realtime', enabled: true },
    { enabled: true },
  );
  const action = getAction();
  expect(action?.type).toBe('icon');
  if (action?.type !== 'icon') throw new Error('Expected icon action');
  expect(action.testID).toBe('chat-header-realtime');
  expect(action.disabled).toBe(true);
});

test.each(['openai', 'gemini', 'volcengine-speech'])(
  'dismisses the keyboard and waits for the Session before admitting a %s call',
  async (preset) => {
    mockPreset = preset;
    const session = Promise.withResolvers<string>();
    const ensureSession = jest.fn(() => session.promise);
    mount({ disabled: false, ensureSession });
    const action = getAction();
    expect(action?.type).toBe('icon');
    if (action?.type !== 'icon') throw new Error('Expected icon action');
    expect(action.testID).toBe('chat-header-realtime');
    act(() => {
      action.onPress();
      action.onPress();
    });
    expect(dismissSpy).toHaveBeenCalledTimes(2);
    expect(ensureSession).toHaveBeenCalledTimes(1);
    expect(mockStart).not.toHaveBeenCalled();
    await act(async () => session.resolve('saved-session'));
    expect(mockStart).toHaveBeenCalledWith('saved-session');
    expect(mockToast).not.toHaveBeenCalled();
  },
);
