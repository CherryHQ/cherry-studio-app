import PlayIcon from '@cherrystudio/app-icons/icons/play';
import SquareIcon from '@cherrystudio/app-icons/icons/square';
import { BottomSheet, Button, Section } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { SpeakOptions, VoiceModelStatus } from '@/shared/contracts/voice';

import { SpeechVoiceSetting } from '../SpeechVoiceSetting';

const mockSetSystemVoice = jest.fn(async () => {});
const mockSetMiliVoice = jest.fn(async () => {});
const mockSetChibiVoice = jest.fn(async () => {});
const mockSetKittenVoice = jest.fn(async () => {});
const mockSetDeepseekVoice = jest.fn(async () => {});
const mockSpeak = jest.fn<Promise<void>, [string, SpeakOptions]>(() => new Promise(() => {}));
const mockVoice = { speak: mockSpeak };
let mockSavedVoiceStatus: VoiceModelStatus = 'needs-model';

jest.mock('@/frontend/data', () => ({
  queryKeys: jest.requireActual('@/frontend/data/queryKeys').queryKeys,
  useBackendModule: () => mockVoice,
  usePreference: (key: string) => {
    const voices: Record<string, [string, typeof mockSetSystemVoice]> = {
      'feature.voice.system_voice': ['saved', mockSetSystemVoice],
      'feature.voice.mili_voice': ['suqing', mockSetMiliVoice],
      'feature.voice.chibi_voice': ['yamato', mockSetChibiVoice],
      'feature.voice.kitten_voice': ['eleanor', mockSetKittenVoice],
      'feature.voice.deepseek_voice': ['stella', mockSetDeepseekVoice],
    };
    return voices[key];
  },
}));
jest.mock('uniwind', () => ({
  ...jest.requireActual('uniwind'),
  useCSSVariable: () => ['#ffffff'],
}));
jest.mock('@cherrystudio/app-icons/icons/play', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/square', () => () => null);
jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
  useQuery: ({ queryKey }: { queryKey: string[] }) => {
    const { VOICE_ENGINE_DEFINITIONS } = jest.requireActual<
      typeof import('@/shared/contracts/voice')
    >('@/shared/contracts/voice');
    const engine = (['mili', 'chibi', 'kitten'] as const).find((id) => queryKey.includes(id));
    if (queryKey[1] === 'engine-status')
      return { data: engine === 'mili' ? mockSavedVoiceStatus : 'ready', refetch: jest.fn() };
    if (engine)
      return {
        data: VOICE_ENGINE_DEFINITIONS[engine].voices.map((voice) => ({
          ...voice,
          modelStatus: voice.id === 'suqing' ? mockSavedVoiceStatus : 'ready',
        })),
      };
    return {
      data: [
        { id: 'saved', name: 'Saved' },
        { id: 'candidate', name: 'Candidate' },
      ],
    };
  },
}));
jest.mock('@test/cherry-ui/button', () => jest.requireActual('@test/cherry-ui').forward('Button'));
jest.mock('@test/cherry-ui/section', () =>
  jest.requireActual('@test/cherry-ui').forward('Section'),
);

jest.mock('@cherrystudio/ui/components', () => ({
  Picker: jest.requireActual('@cherrystudio/ui/components').Picker,

  BottomSheet: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? children : null,
  Button: ({ icon }: { icon?: ReactNode }) => icon ?? null,
  Section: Object.assign(({ children }: { children: ReactNode }) => children, {
    SelectItem: () => null,
    RadioItem: () => null,
  }),
  useToast: () => ({ toast: { show: jest.fn() } }),
}));
jest.mock('@cherrystudio/ui/utils', () => ({
  cn: (...classes: (string | false)[]) => classes.filter(Boolean).join(' '),
}));
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(effect, [effect]);
  },
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { name: string }) => (options ? `${key} (${options.name})` : key),
    i18n: { resolvedLanguage: 'en-US' },
  }),
}));

test('previewing a voice keeps the saved choice until selection stops playback and closes the picker', () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<SpeechVoiceSetting engine="system" />);
  });
  try {
    act(() => renderer.root.findByType(Section.SelectItem).props.onPress());
    const options = renderer.root.findAllByType(Section.RadioItem);
    const candidate = options.find((item) => item.props.label === 'Candidate')!;
    const saved = options.find((item) => item.props.label === 'Saved')!;

    const preview = renderer.root
      .findAllByType(Button)
      .find((item) => item.props.testID === 'settings-voice-preview-candidate')!;
    expect(preview.props).toMatchObject({
      accessibilityLabel: 'settings.voice.preview.playVoice (Candidate)',
      accessibilityState: { selected: false },
    });
    expect(preview.findByType(PlayIcon)).toBeDefined();

    act(() => preview.props.onPress());
    expect(preview.props).toMatchObject({
      accessibilityLabel: 'settings.voice.preview.stopVoice (Candidate)',
      accessibilityState: { selected: true },
    });
    expect(preview.findByType(SquareIcon)).toBeDefined();
    expect(mockSpeak).toHaveBeenCalledTimes(1);
    expect(mockSpeak.mock.calls[0]![1]).toMatchObject({
      inputFormat: 'plainText',
      preview: { engine: 'system', voiceId: 'candidate' },
    });
    expect(renderer.root.findByType(BottomSheet).props.open).toBe(true);
    expect(candidate.props.selected).toBe(false);
    expect(saved.props.selected).toBe(true);
    expect(mockSetSystemVoice).not.toHaveBeenCalled();
    expect(mockSetDeepseekVoice).not.toHaveBeenCalled();

    act(() => candidate.props.onPress());
    expect(mockSetSystemVoice).toHaveBeenCalledWith('candidate');
    expect(mockSpeak.mock.calls[0]![1].signal?.aborted).toBe(true);
    expect(renderer.root.findByType(BottomSheet).props.open).toBe(false);
  } finally {
    act(() => renderer.unmount());
  }
});

test('does not overwrite system voice when an unknown DeepSeek voice ID is selected', () => {
  let renderer!: ReactTestRenderer;
  mockSetSystemVoice.mockClear();
  mockSetDeepseekVoice.mockClear();
  act(() => {
    renderer = create(<SpeechVoiceSetting engine="deepseek" />);
  });
  try {
    act(() => renderer.root.findByType(Section.SelectItem).props.onPress());
    const options = renderer.root.findAllByType(Section.RadioItem);
    const candidate = options.find((item) => item.props.label === 'Candidate')!;
    act(() => candidate.props.onPress());
    expect(mockSetDeepseekVoice).not.toHaveBeenCalled();
    expect(mockSetSystemVoice).not.toHaveBeenCalled();
  } finally {
    act(() => renderer.unmount());
  }
});

test.each([
  ['needs-model', 'settings.voice.model.required', 'settings.voice.model.notDownloaded'],
  ['model-load-failed', 'settings.voice.model.loadFailed', 'settings.voice.model.loadFailed'],
] as const)(
  'a saved voice with status %s explains the problem without blocking other previews',
  (status, message, detail) => {
    mockSavedVoiceStatus = status;
    let renderer!: ReactTestRenderer;
    mockSetSystemVoice.mockClear();
    mockSetDeepseekVoice.mockClear();
    mockSetMiliVoice.mockClear();
    act(() => {
      renderer = create(<SpeechVoiceSetting engine="mili" />);
    });
    try {
      const row = renderer.root.findByType(Section.SelectItem);
      expect(row.props.value).toBe('苏晴');
      expect(row.props.description).toContain(message);
      act(() => row.props.onPress());
      const previews = renderer.root.findAllByType(Button);
      const previewOf = (id: string) =>
        previews.find((item) => item.props.testID === `settings-voice-preview-${id}`)!;
      expect(previewOf('suqing').props.disabled).toBe(true);
      expect(previewOf('suqing').props.accessibilityLabel).toContain(detail);
      expect(previewOf('linxi').props.disabled).toBe(false);
      act(() => previewOf('linxi').props.onPress());
      expect(mockSpeak.mock.calls.at(-1)?.[1].preview).toEqual({
        engine: 'mili',
        voiceId: 'linxi',
      });
      expect(mockSetMiliVoice).not.toHaveBeenCalled();
      const options = renderer.root.findAllByType(Section.RadioItem);
      expect(options).toHaveLength(3);
      act(() => options.find((item) => item.props.label === '林溪')!.props.onPress());
      expect(mockSetMiliVoice).toHaveBeenCalledWith('linxi');
      expect(mockSetSystemVoice).not.toHaveBeenCalled();
      expect(mockSetDeepseekVoice).not.toHaveBeenCalled();
    } finally {
      act(() => renderer.unmount());
    }
  },
);

test.each([
  ['chibi', 'mio', 'Mio', mockSetChibiVoice],
  ['kitten', 'frank', 'Frank', mockSetKittenVoice],
] as const)(
  '%s previews the installed voice before saving it independently',
  (engine, id, name, save) => {
    let renderer!: ReactTestRenderer;
    save.mockClear();
    act(() => {
      renderer = create(<SpeechVoiceSetting engine={engine} />);
    });
    try {
      act(() => renderer.root.findByType(Section.SelectItem).props.onPress());
      const button = renderer.root
        .findAllByType(Button)
        .find((item) => item.props.testID === `settings-voice-preview-${id}`)!;
      expect(button.props.disabled).toBe(false);
      act(() => button.props.onPress());
      expect(mockSpeak.mock.calls.at(-1)?.[1].preview).toEqual({ engine, voiceId: id });
      expect(save).not.toHaveBeenCalled();
      const option = renderer.root
        .findAllByType(Section.RadioItem)
        .find((item) => item.props.label === name)!;
      act(() => option.props.onPress());
      expect(save).toHaveBeenCalledWith(id);
    } finally {
      act(() => renderer.unmount());
    }
  },
);
