import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PreferenceDefaults } from '@/shared/data/preference';

import { NshTranscriptSetting } from '../NshTranscriptSetting';

const mockSave = jest.fn();
const mockToast = jest.fn();
let mockEnabled = false;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (id: string) => id }) }));
jest.mock('@/frontend/data/hooks', () => ({
  usePreference: (key: string) => {
    if (key !== 'ui.chat.nsh_transcript_enabled') throw new Error(`Unexpected preference: ${key}`);
    return [mockEnabled, mockSave];
  },
}));
jest.mock('@cherrystudio/ui/layout', () => ({
  Inline: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual('react');
  return {
    Badge: (props: object) => createElement('Badge', props),
    Section: {
      SwitchItem: (props: { label: ReactNode }) => createElement('SwitchItem', props, props.label),
    },
    Typography: { Body: (props: object) => createElement('Body', props) },
    useToast: () => ({ toast: { show: mockToast } }),
  };
});

let tree: ReactTestRenderer;
const item = () => tree.root.findByType('SwitchItem' as never);
beforeEach(() => {
  jest.clearAllMocks();
  mockEnabled = PreferenceDefaults['ui.chat.nsh_transcript_enabled'];
  act(() => {
    tree = create(<NshTranscriptSetting />);
  });
});
afterEach(() => {
  act(() => tree.unmount());
});

test('keeps the beta badge separate and includes it in the accessible switch name', () => {
  expect(item().props.testID).toBe('settings-nsh-transcript');
  expect(item().props.value).toBe(false);
  expect(item().findByType('Body' as never).props.children).toBe('settings.nshTranscript.title');
  expect(item().findByType('Badge' as never).props.label).toBe('settings.nshTranscript.badge');
  expect(item().props.accessibilityLabel).toBe(
    'settings.nshTranscript.title, settings.nshTranscript.badge',
  );
});

test('keeps the last confirmed reader if switching fails', async () => {
  mockSave.mockResolvedValueOnce(undefined);
  await act(async () => item().props.onValueChange(true));
  expect(mockSave).toHaveBeenCalledWith(true, { optimistic: false });
  mockEnabled = true;
  act(() => tree.update(<NshTranscriptSetting />));
  mockSave.mockRejectedValueOnce(new Error('write failed'));
  await act(async () => item().props.onValueChange(false));
  expect(item().props.value).toBe(true);
  expect(mockToast).toHaveBeenCalledWith({
    label: 'settings.nshTranscript.saveFailed',
    variant: 'danger',
  });
});
