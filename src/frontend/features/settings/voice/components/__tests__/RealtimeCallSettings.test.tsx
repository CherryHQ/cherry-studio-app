import { OptionPickerBottomSheet, Section } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  ENDPOINT_TYPE,
  MODALITY,
  MODEL_CAPABILITY,
  createUniqueModelId,
  type Model,
} from '@/shared/data/types/model';
import { DEFAULT_API_FEATURES, type Provider } from '@/shared/data/types/provider';

import { cloudVoiceModelOptions } from '../../hooks/useCloudVoiceModels';
import { RealtimeCallSettings } from '../RealtimeCallSettings';

let mockPrefs = {
  model: 'openai::gpt-realtime' as string | null,
  voice: 'marin',
  route: 'speaker' as const,
  delegate: false,
  language: '',
  vad: 'auto' as const,
  noiseReduction: 'near_field' as const,
};
const mockSave = jest.fn(async () => {});
const mockListVoices = jest.fn(async () => [{ id: 'marin', name: 'Marin' }]);
jest.mock('@/frontend/data', () => ({
  queryKeys: jest.requireActual('@/frontend/data/queryKeys').queryKeys,
  useBackendModule: () => ({ listVoices: mockListVoices }),
  useMultiplePreferences: () => [mockPrefs, mockSave],
}));
jest.mock('@/frontend/hooks/chat', () => ({ useModels: jest.fn(), useProviders: jest.fn() }));
jest.mock('@tanstack/react-query', () => ({
  useQuery: ({
    queryFn,
    enabled,
  }: {
    queryFn(options: { signal: AbortSignal }): unknown;
    enabled: boolean;
  }) => {
    if (enabled) void queryFn({ signal: new AbortController().signal });
    return { data: [{ id: 'marin', name: 'Marin' }] };
  },
}));
jest.mock('@cherrystudio/ui/components', () => ({
  OptionPickerBottomSheet: () => null,
  Section: Object.assign(({ children }: { children: ReactNode }) => children, {
    SelectItem: () => null,
    SwitchItem: () => null,
  }),
  useToast: () => ({ toast: { show: jest.fn() } }),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

function provider(id: string, isEnabled = true): Provider {
  return {
    id,
    name: id,
    isEnabled,
    apiFeatures: DEFAULT_API_FEATURES,
    apiKeys: [],
    authType: 'api-key',
    defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    settings: {},
  };
}

function model(
  providerId: string,
  modelId: string,
  capability: Model['capabilities'][number],
  overrides: Partial<Model> = {},
): Model {
  return {
    id: createUniqueModelId(providerId, modelId),
    modelId,
    providerId,
    name: modelId,
    capabilities: [capability],
    isEnabled: true,
    isHidden: false,
    supportsStreaming: true,
    ...overrides,
  };
}

test('voice pickers use enabled provider/model pairs and reject unsupported protocols', () => {
  const providers = ['openai', 'gemini', 'volcengine-speech', 'elevenlabs', 'compatible'].map(
    (id) => provider(id),
  );
  providers.push(provider('disabled', false));
  const models = [
    model('openai', 'realtime', MODEL_CAPABILITY.REALTIME),
    model('gemini', 'live', MODEL_CAPABILITY.REALTIME),
    model('gemini', 'gemini-3.5-transcribe-live', MODEL_CAPABILITY.REALTIME),
    model('openai', 'gpt-realtime-whisper', MODEL_CAPABILITY.REALTIME),
    model('openai', 'gpt-audio', MODEL_CAPABILITY.AUDIO_GENERATION, {
      outputModalities: [MODALITY.TEXT, MODALITY.AUDIO],
    }),
    model('volcengine-speech', 'doubao-realtime', MODEL_CAPABILITY.REALTIME),
    model('compatible', 'realtime', MODEL_CAPABILITY.REALTIME),
    model('disabled', 'realtime', MODEL_CAPABILITY.REALTIME),
    model('openai', 'disabled', MODEL_CAPABILITY.REALTIME, { isEnabled: false }),
    model('openai', 'hidden', MODEL_CAPABILITY.REALTIME, { isHidden: true }),
    model('gemini', 'gemini-tts', MODEL_CAPABILITY.AUDIO_GENERATION),
    model('elevenlabs', 'scribe-v2', MODEL_CAPABILITY.AUDIO_TRANSCRIPT),
    model('elevenlabs', 'multilingual', MODEL_CAPABILITY.AUDIO_GENERATION),
    model('compatible', 'whisper-1', MODEL_CAPABILITY.AUDIO_TRANSCRIPT),
  ];
  expect(cloudVoiceModelOptions(models, providers, 'realtime').map((item) => item.value)).toEqual([
    'openai::realtime',
    'gemini::live',
    'volcengine-speech::doubao-realtime',
  ]);
  expect(cloudVoiceModelOptions(models, providers, 'speech').map((item) => item.value)).toEqual([
    'elevenlabs::multilingual',
  ]);
  expect(cloudVoiceModelOptions(models, providers, 'dictation').map((item) => item.value)).toEqual([
    'compatible::whisper-1',
  ]);
});

test('changing the realtime model resets its voice and scopes preferences by vendor capabilities', () => {
  mockPrefs = {
    model: 'openai::gpt-realtime',
    voice: 'marin',
    route: 'speaker',
    delegate: false,
    language: '',
    vad: 'auto',
    noiseReduction: 'near_field',
  };
  const catalog = {
    realtime: [
      {
        value: 'openai::gpt-realtime' as const,
        label: 'GPT Realtime',
        description: 'OpenAI',
        vendor: 'openai' as const,
      },
      {
        value: 'gemini::gemini-3.8-live' as const,
        label: 'Gemini 3.8 Live',
        description: 'Gemini',
        vendor: 'gemini' as const,
      },
      {
        value: 'gemini::gemini-2.5-flash-native-audio-preview-12-2025' as const,
        label: 'Gemini 2.5 Native Audio',
        description: 'Gemini',
        vendor: 'gemini' as const,
      },
      {
        value: 'volcengine-speech::doubao-realtime' as const,
        label: 'Doubao Realtime',
        description: 'Volcengine',
        vendor: 'volcengine' as const,
      },
    ],
    loading: false,
    error: false,
    refresh: jest.fn(),
  };
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<RealtimeCallSettings catalog={catalog} />);
  });
  try {
    expect(mockListVoices).toHaveBeenCalledWith('openai::gpt-realtime', {
      capability: 'realtime',
      signal: expect.any(AbortSignal),
    });
    const rows = renderer.root.findAllByType(Section.SelectItem);
    const ids = rows.map((row) => row.props.testID);
    expect(ids).toContain('settings-voice-realtime-language');
    expect(ids).toContain('settings-voice-realtime-vad');
    expect(ids).toContain('settings-voice-realtime-noise');
    expect(
      rows.find((row) => row.props.testID === 'settings-voice-realtime-voice')?.props.value,
    ).toBe('Marin');
    const sheets = renderer.root.findAllByType(OptionPickerBottomSheet);
    act(() =>
      sheets
        .find((sheet) => sheet.props.title === 'settings.voice.realtime.model')!
        .props.onValueChange('gemini::gemini-3.8-live'),
    );
    expect(mockSave).toHaveBeenCalledWith({ model: 'gemini::gemini-3.8-live', voice: '' });
    act(() =>
      sheets
        .find((sheet) => sheet.props.title === 'settings.voice.realtime.audioRoute')!
        .props.onValueChange('earpiece'),
    );
    expect(mockSave).toHaveBeenCalledWith({ route: 'earpiece' });
    act(() =>
      sheets
        .find((sheet) => sheet.props.title === 'settings.voice.realtime.noiseReduction')!
        .props.onValueChange('far_field'),
    );
    expect(mockSave).toHaveBeenCalledWith({ noiseReduction: 'far_field' });
    act(() => renderer.root.findByType(Section.SwitchItem).props.onValueChange(true));
    expect(mockSave).toHaveBeenCalledWith({ delegate: true });

    // Gemini 3.8 Live exposes language only; Gemini 2.5 Native Audio and Volcengine hide all three.
    mockPrefs = { ...mockPrefs, model: 'gemini::gemini-3.8-live' };
    act(() => renderer.update(<RealtimeCallSettings catalog={catalog} />));
    const geminiIds = renderer.root
      .findAllByType(Section.SelectItem)
      .map((row) => row.props.testID);
    expect(geminiIds).toContain('settings-voice-realtime-language');
    expect(geminiIds).not.toContain('settings-voice-realtime-vad');
    expect(geminiIds).not.toContain('settings-voice-realtime-noise');

    mockPrefs = { ...mockPrefs, model: 'gemini::gemini-2.5-flash-native-audio-preview-12-2025' };
    act(() => renderer.update(<RealtimeCallSettings catalog={catalog} />));
    const gemini25Ids = renderer.root
      .findAllByType(Section.SelectItem)
      .map((row) => row.props.testID);
    expect(gemini25Ids).not.toContain('settings-voice-realtime-language');

    mockPrefs = { ...mockPrefs, model: 'volcengine-speech::doubao-realtime' };
    act(() => renderer.update(<RealtimeCallSettings catalog={catalog} />));
    const volcIds = renderer.root.findAllByType(Section.SelectItem).map((row) => row.props.testID);
    expect(volcIds).not.toContain('settings-voice-realtime-language');
    expect(volcIds).not.toContain('settings-voice-realtime-vad');
    expect(volcIds).not.toContain('settings-voice-realtime-noise');
  } finally {
    act(() => renderer.unmount());
  }
});
