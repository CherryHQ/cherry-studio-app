import { BottomSheet, Button, Section } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { SpeakOptions } from '@/shared/contracts/voice';

import { SpeechVoiceSetting } from '../SpeechVoiceSetting';

const mockSetSystemVoice = jest.fn(async () => {});
const mockSetDeepseekVoice = jest.fn(async () => {});
const mockSpeak = jest.fn<Promise<void>, [string, SpeakOptions]>(() => new Promise(() => {}));
const mockVoice = { speak: mockSpeak };

jest.mock('@/frontend/data', () => ({
  useBackendModule: () => mockVoice,
  usePreference: (key: string) =>
    key === 'feature.voice.system_voice'
      ? ['saved', mockSetSystemVoice]
      : ['stella', mockSetDeepseekVoice],
}));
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
  Button: () => null,
  Section: Object.assign(({ children }: { children: ReactNode }) => children, {
    SelectItem: () => null,
    RadioItem: () => null,
  }),
  useToast: () => ({ toast: { show: jest.fn() } }),
}));
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(effect, [effect]);
  },
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: 'en-US' } }),
}));

test('audition leaves the saved choice and picker open until the user selects a voice', () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<SpeechVoiceSetting engine="system" />);
  });
  try {
    act(() => renderer.root.findByType(Section.SelectItem).props.onPress());
    const candidate = () =>
      renderer.root
        .findAllByType(Section.RadioItem)
        .find((item) => item.props.label === 'Candidate')!;

    const preview = renderer.root
      .findAllByType(Button)
      .find((item) => item.props.testID === 'settings-voice-preview-candidate')!;
    act(() => preview.props.onPress());
    expect(mockSpeak).toHaveBeenCalledTimes(1);
    expect(renderer.root.findByType(BottomSheet).props.open).toBe(true);
    expect(candidate().props.selected).toBe(false);
    expect(mockSetSystemVoice).not.toHaveBeenCalled();
    expect(mockSetDeepseekVoice).not.toHaveBeenCalled();

    act(() => candidate().props.onPress());
    expect(mockSetSystemVoice).toHaveBeenCalledWith('candidate');
    expect(mockSpeak.mock.calls[0]![1].signal?.aborted).toBe(true);
    expect(renderer.root.findByType(BottomSheet).props.open).toBe(false);
  } finally {
    act(() => renderer.unmount());
  }
});
