import type { ReactNode } from 'react';
import { Text, TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AccountState } from '@/shared/contracts/account';

import ProfileSettingsScreen from '../ProfileSettingsScreen';

const mockPersistAvatar = jest.fn();
const mockSetUserName = jest.fn(async () => undefined);

const baseAccount: AccountState = {
  hasPrompted: true,
  isBusy: false,
  isEnterprise: false,
  isRestoringCommunitySession: false,
  isRestoringSession: false,
  isSignedIn: false,
  needsSignIn: false,
};

let mockAccountState: AccountState = { ...baseAccount };

jest.mock('@logger', () => ({
  loggerService: { withContext: () => ({ error: jest.fn() }) },
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@cherrystudio/app-icons/icons/building-2', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/server', () => () => null);
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const host =
    (name: string) =>
    ({ children, ...props }: { children?: ReactNode }) =>
      createElement(name, props, children);
  return {
    Button: host('Button'),
    Image: host('Image'),
    Section: Object.assign(host('Section'), { Item: host('SectionItem') }),
    useToast: () => ({ toast: { show: jest.fn() } }),
  };
});
jest.mock('@/frontend/appShell/account', () => ({
  organizationLabel: (state: AccountState) => {
    if (state.privateAddress) {
      return { kind: 'server', label: new URL(state.privateAddress).host };
    }
    if (state.isEnterprise && state.organizationName) {
      return { kind: 'organization', label: state.organizationName };
    }
    return undefined;
  },
  useAccount: () => ({ state: mockAccountState }),
}));
jest.mock('@/frontend/appShell/branding', () => ({
  getAppLogo: () => 'mock-logo',
}));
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

function renderTextContent(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node) return '';
  let textRenderer!: ReactTestRenderer;
  act(() => {
    textRenderer = create(<>{node}</>);
  });
  const collected = textRenderer.root
    .findAllByType(Text)
    .map((entry) =>
      Array.isArray(entry.props.children)
        ? entry.props.children.join('')
        : String(entry.props.children ?? ''),
    )
    .join(' ');
  act(() => textRenderer.unmount());
  return collected;
}

describe('ProfileSettingsScreen', () => {
  let renderer: ReactTestRenderer | undefined;

  beforeEach(() => {
    mockAccountState = { ...baseAccount };
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
  });

  function renderProfile() {
    act(() => {
      renderer = create(<ProfileSettingsScreen />);
    });
    const sections = renderer!.root.findAllByType('Section' as never);
    const items = renderer!.root.findAllByType('SectionItem' as never);
    return { items, sections };
  }

  test('signed-out state renders avatar, nickname, and read-only community card without action buttons', () => {
    const { items, sections } = renderProfile();

    expect(renderer!.root.findByType('ProfileEditableAvatar' as never)).toBeTruthy();
    expect(renderer!.root.findByType(TextInput).props.value).toBe('Ada');
    expect(sections).toHaveLength(1);
    expect(items).toHaveLength(1);
    expect(renderTextContent(items[0].props.label)).toBe('account.cloudAccount');
    expect(items[0].props.description).toBe('account.signInDescription');
    expect(renderTextContent(items[0].props.trailing)).toContain('account.notSignedIn');
    expect(items[0].props.onPress).toBeUndefined();
    expect(renderer!.root.findAllByType('Button' as never)).toHaveLength(0);
  });

  test('signed-in community state renders read-only cloud account card and identifier row', () => {
    mockAccountState = {
      ...baseAccount,
      isSignedIn: true,
      maskedIdentifier: 'ada@example.com',
      name: 'Ada Lovelace',
    };
    const { items } = renderProfile();

    expect(items).toHaveLength(2);
    expect(renderTextContent(items[0].props.label)).toBe('account.cloudAccount');
    expect(items[0].props.description).toBe('Ada Lovelace');
    expect(renderTextContent(items[0].props.trailing)).toContain('account.signedIn');
    expect(items[1].props.label).toBe('account.title');
    expect(renderTextContent(items[1].props.trailing)).toBe('ada@example.com');
    for (const item of items) expect(item.props.onPress).toBeUndefined();
    expect(renderer!.root.findAllByType('Button' as never)).toHaveLength(0);
  });

  test('enterprise organization state renders organization banner and read-only identity rows', () => {
    mockAccountState = {
      ...baseAccount,
      isEnterprise: true,
      isSignedIn: true,
      maskedIdentifier: 'ada@acme.com',
      name: 'Ada Lovelace',
      organizationName: 'Acme Corp',
    };
    const { items } = renderProfile();

    expect(items).toHaveLength(3);
    expect(renderTextContent(items[0].props.label)).toBe('Acme Corp');
    expect(renderTextContent(items[0].props.description)).toContain('account.kind.organization');
    expect(renderTextContent(items[0].props.trailing)).toContain('account.signedIn');
    expect(items[1].props.label).toBe('settings.profile.userName');
    expect(renderTextContent(items[1].props.trailing)).toBe('Ada Lovelace');
    expect(items[2].props.label).toBe('account.title');
    expect(renderTextContent(items[2].props.trailing)).toBe('ada@acme.com');
    for (const item of items) expect(item.props.onPress).toBeUndefined();
    expect(renderer!.root.findAllByType('Button' as never)).toHaveLength(0);
  });

  test('private deployment state renders server host card and read-only server details', () => {
    mockAccountState = {
      ...baseAccount,
      isEnterprise: true,
      isSignedIn: true,
      privateAddress: 'https://chat.internal.example',
      privateUsername: 'ada.internal',
    };
    const { items } = renderProfile();

    expect(items).toHaveLength(3);
    expect(renderTextContent(items[0].props.label)).toBe('chat.internal.example');
    expect(renderTextContent(items[0].props.description)).toContain('account.kind.private');
    expect(items[1].props.label).toBe('account.username');
    expect(renderTextContent(items[1].props.trailing)).toBe('ada.internal');
    expect(items[2].props.label).toBe('account.address');
    expect(renderTextContent(items[2].props.trailing)).toBe('https://chat.internal.example');
    for (const item of items) expect(item.props.onPress).toBeUndefined();
    expect(renderer!.root.findAllByType('Button' as never)).toHaveLength(0);
  });
});
