import type { ReactNode } from 'react';
import { TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import ProfileSettingsScreen from '../ProfileSettingsScreen';

const mockPersistAvatar = jest.fn();
const mockSetUserName = jest.fn(async () => undefined);

jest.mock('@logger', () => ({
  loggerService: { withContext: () => ({ error: jest.fn() }) },
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const host =
    (name: string) =>
    ({ children, ...props }: { children?: ReactNode }) =>
      createElement(name, props, children);
  return {
    Section: Object.assign(host('Section'), { Item: host('SectionItem') }),
    useToast: () => ({ toast: { show: jest.fn() } }),
  };
});
jest.mock('@/frontend/components/Avatar', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return {
    AvatarImagePicker: ({ children }: { children: ReactNode }) => children,
    ProfileEditableAvatar: (props: object) => createElement('ProfileEditableAvatar', props),
  };
});
jest.mock('@/frontend/data', () => ({
  useBackendModule: () => ({ persistAvatar: mockPersistAvatar }),
}));
jest.mock('@/frontend/data/hooks', () => ({
  usePreference: () => ['Ada', mockSetUserName],
}));
jest.mock('@/frontend/hooks/useThemeColor', () => ({ useThemeColor: () => '#888' }));
jest.mock('../../components/SettingsScrollPage', () => ({
  SettingsScrollPage: ({ children }: { children: ReactNode }) => children,
}));

describe('ProfileSettingsScreen', () => {
  let renderer: ReactTestRenderer | undefined;

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  test('renders only avatar and nickname controls without account switch or sign-out sections', () => {
    act(() => {
      renderer = create(<ProfileSettingsScreen />);
    });

    expect(renderer!.root.findByType('ProfileEditableAvatar' as never)).toBeTruthy();
    expect(renderer!.root.findByType(TextInput).props.value).toBe('Ada');
    expect(renderer!.root.findAllByType('Section' as never)).toHaveLength(0);
    expect(renderer!.root.findAllByType('SectionItem' as never)).toHaveLength(0);
  });
});
