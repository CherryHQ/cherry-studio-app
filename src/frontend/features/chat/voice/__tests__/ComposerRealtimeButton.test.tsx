import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { RealtimeVoiceCall } from '@/shared/contracts/voice';
import { type UniqueModelId } from '@/shared/data/types/model';

import { ComposerRealtimeButton } from '../ComposerRealtimeButton';

let mockSelection: UniqueModelId | null;
let mockModelEnabled = true;
let mockProviderEnabled = true;
let mockPreset = 'openai';
let mockCall: RealtimeVoiceCall | null = null;
const mockStart = jest.fn(async () => undefined);
const mockToast = jest.fn();

jest.mock('@cherrystudio/ui/components', () => ({
  Composer: { Action: jest.requireActual('react-native').Pressable },
  Glyph: () => null,
  useToast: () => ({ toast: { show: mockToast } }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/data/hooks', () => ({ usePreference: () => [mockSelection] }));
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({
    realtime: { start: mockStart, getCall: () => mockCall, subscribe: () => () => {} },
  }),
}));
jest.mock('@/frontend/hooks/chat', () => ({
  useModels: () => ({
    models: [
      {
        id: 'provider::realtime',
        providerId: 'provider',
        modelId: 'gpt-realtime',
        isEnabled: mockModelEnabled,
        capabilities: ['realtime'],
      },
    ],
  }),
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
beforeEach(() => {
  jest.clearAllMocks();
  mockSelection = 'provider::realtime';
  mockModelEnabled = true;
  mockProviderEnabled = true;
  mockPreset = 'openai';
  mockCall = null;
});
afterEach(() => {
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
  act(() => {
    renderer = create(<ComposerRealtimeButton ensureSession={jest.fn()} />);
  });
  expect(renderer?.toJSON()).toBeNull();
});

test.each(['openai', 'gemini', 'volcengine-speech'])(
  'waits for the Session before admitting a %s call',
  async (preset) => {
    mockPreset = preset;
    const session = Promise.withResolvers<string>();
    const ensureSession = jest.fn(() => session.promise);
    act(() => {
      renderer = create(<ComposerRealtimeButton ensureSession={ensureSession} />);
    });
    const button = renderer!.root.findAllByProps({ testID: 'chat-composer-realtime' })[0]!;
    act(() => {
      button.props.onPress();
      button.props.onPress();
    });
    expect(ensureSession).toHaveBeenCalledTimes(1);
    expect(mockStart).not.toHaveBeenCalled();
    await act(async () => session.resolve('saved-session'));
    expect(mockStart).toHaveBeenCalledWith('saved-session');
    expect(mockToast).not.toHaveBeenCalled();
  },
);
