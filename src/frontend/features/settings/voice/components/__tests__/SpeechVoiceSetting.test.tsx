import PlayIcon from '@cherrystudio/app-icons/icons/play';
import SquareIcon from '@cherrystudio/app-icons/icons/square';
import { BottomSheet, Button, Section } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { SpeakOptions } from '@/shared/contracts/voice';

import { SpeechVoiceSetting } from '../SpeechVoiceSetting';

const mockSetSystemVoice = jest.fn(async () => {});
const mockSetCloudVoice = jest.fn(async () => {});
const mockSetDeepseekVoice = jest.fn(async () => {});
const mockSpeak = jest.fn<Promise<void>, [string, SpeakOptions]>(() => new Promise(() => {}));
const mockVoice = { speak: mockSpeak };

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => mockVoice,
  usePreference: (key: string) =>
    key === 'feature.voice.system_voice'
      ? ['saved', mockSetSystemVoice]
      : key === 'feature.voice.speech_voice_id'
        ? ['', mockSetCloudVoice]
        : ['stella', mockSetDeepseekVoice],
}));
jest.mock('@/frontend/hooks/useThemeColor', () => ({ useThemeColor: () => '#ffffff' }));
jest.mock('@cherrystudio/app-icons/icons/play', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/square', () => () => null);
jest.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({
    data:
      queryKey[1] === 'engine-status'
        ? 'ready'
        : [
            { id: 'saved', name: 'Saved' },
            { id: 'candidate', name: 'Candidate' },
          ],
  }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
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

test('the leading icon-only preview leaves the saved choice and picker open until a voice is selected', () => {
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
    const row = preview.parent!;
    const [leadingChild, trailingChild] = row.children;
    expect(leadingChild === preview).toBe(true);
    expect(
      typeof trailingChild !== 'string' &&
        trailingChild?.findByType(Section.RadioItem) === candidate,
    ).toBe(true);
    expect(preview.props.children).toBeUndefined();
    expect(preview.props).toMatchObject({
      shape: 'pill',
      size: 'sm',
      haptic: 'light',
      hitSlop: 6,
      variant: 'tonal',
      accessibilityLabel: 'settings.voice.preview.playVoice (Candidate)',
      accessibilityState: { selected: false },
    });
    expect(preview.findByType(View).props.className).toBe('size-4 items-center justify-center');
    expect(preview.findByType(PlayIcon).props.size).toBe(14);
    expect(row.props.className).not.toContain('bg-secondary/60');

    act(() => preview.props.onPress());
    expect(preview.props).toMatchObject({
      variant: 'default',
      accessibilityLabel: 'settings.voice.preview.stopVoice (Candidate)',
      accessibilityState: { selected: true },
    });
    expect(preview.findByType(View).props.className).toBe('size-4 items-center justify-center');
    expect(preview.findByType(SquareIcon).props).toMatchObject({ fill: '#ffffff', size: 11 });
    expect(row.props.className).toContain('bg-secondary/60');
    expect(mockSpeak).toHaveBeenCalledTimes(1);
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

test('cloud audition forwards the provider model and saves only the chosen cloud voice', () => {
  jest.clearAllMocks();
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<SpeechVoiceSetting engine="provider::tts-model" />);
  });
  try {
    expect(renderer.root.findByType(Section.SelectItem).props.value).toBe(
      'settings.voice.cloud.defaultVoice',
    );
    act(() => renderer.root.findByType(Section.SelectItem).props.onPress());
    const preview = renderer.root
      .findAllByType(Button)
      .find((button) => button.props.testID === 'settings-voice-preview-candidate')!;
    act(() => preview.props.onPress());
    expect(mockSpeak.mock.calls[0]![1].preview).toEqual({
      engine: 'provider::tts-model',
      voiceId: 'candidate',
    });
    expect(mockSetCloudVoice).not.toHaveBeenCalled();
    const candidate = renderer.root
      .findAllByType(Section.RadioItem)
      .find((item) => item.props.label === 'Candidate')!;
    act(() => candidate.props.onPress());
    expect(mockSetCloudVoice).toHaveBeenCalledWith('candidate');
    expect(mockSetSystemVoice).not.toHaveBeenCalled();
    expect(mockSpeak.mock.calls[0]![1].signal?.aborted).toBe(true);
  } finally {
    act(() => renderer.unmount());
  }
});
