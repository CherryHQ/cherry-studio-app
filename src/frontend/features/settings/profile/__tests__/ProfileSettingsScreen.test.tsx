import type { EffectCallback, ReactNode } from 'react';
import { Text, TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AccountState } from '@/shared/contracts/account';
import type { CloudAccountClosureTarget, CloudState } from '@/shared/contracts/cloud';

import ProfileSettingsScreen from '../ProfileSettingsScreen';

const mockPersistAvatar = jest.fn();
const mockSetUserName = jest.fn(async () => undefined);
const mockOpenSignIn = jest.fn();
const mockSwitchOrganization = jest.fn();
const mockRequestSignOut = jest.fn();
const mockToast = jest.fn();
const mockOpenSystemBrowserUrl = jest.fn(async (_url: string) => {});

const baseCloud: CloudState = {
  phase: 'ready',
  isRefreshing: false,
  account: null,
  models: [],
  plans: null,
};
const closureTarget = { apiOrigin: 'https://cloud.cn.test' };
let mockCloudState = baseCloud;

const mockCloud = {
  getState: () => mockCloudState,
  subscribe: () => () => undefined,
  refreshAccountClosure: jest.fn(async (target: CloudAccountClosureTarget) => {
    const closure = mockCloudState.accountClosure;
    return closure?.target === target && closure.enabled;
  }),
};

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
jest.mock('react-i18next', () => {
  const catalog = jest.requireActual<Record<string, string>>('@/frontend/i18n/locales/en-us.json');
  return {
    useTranslation: () => ({
      t: (key: string) => (key.startsWith('account.deleteAccount') ? catalog[key] : key),
    }),
  };
});
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: EffectCallback) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(effect, [effect]);
  },
}));
jest.mock('@/frontend/utils/openExternalUrl', () => ({
  openSystemBrowserUrl: (url: string) => mockOpenSystemBrowserUrl(url),
}));
jest.mock('@cherrystudio/app-icons/icons/building-2', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/server', () => () => null);
jest.mock('../../../../../../packages/ui/src/components/input', () => ({
  get Input() {
    return jest.requireMock('@cherrystudio/ui/components').Input;
  },
}));
jest.mock('../../../../../../packages/ui/src/components/image', () => ({
  get Image() {
    return jest.requireMock('@cherrystudio/ui/components').Image;
  },
}));

jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const host =
    (name: string) =>
    ({ children, ...props }: { children?: ReactNode }) =>
      createElement(name, props, children);
  const SectionItem = ({
    children,
    trailing,
    ...props
  }: {
    children?: ReactNode;
    trailing?: ReactNode;
  }) => createElement('SectionItem', { ...props, trailing }, children, trailing);
  return {
    Profile: jest.requireActual('@cherrystudio/ui/components').Profile,

    Glyph: jest.requireActual('@cherrystudio/ui/components').Glyph,

    Badge: jest.requireActual('@cherrystudio/ui/components').Badge,

    Typography: jest.requireActual('@cherrystudio/ui/components').Typography,
    Button: host('Button'),
    Image: host('Image'),
    Input: jest.requireActual('react-native').TextInput,
    Section: Object.assign(host('Section'), { Item: SectionItem }),
    useToast: () => ({ toast: { show: mockToast } }),
  };
});
jest.mock('@/frontend/appShell/account', () => ({
  useAccountActions: () => {
    let organization: { kind: 'server' | 'organization'; label: string } | undefined;
    if (mockAccountState.privateAddress) {
      try {
        organization = { kind: 'server', label: new URL(mockAccountState.privateAddress).host };
      } catch {
        organization = undefined;
      }
    } else if (mockAccountState.isEnterprise && mockAccountState.organizationName) {
      organization = { kind: 'organization', label: mockAccountState.organizationName };
    }
    return {
      canSwitchOrganization:
        (mockAccountState.isSignedIn || mockAccountState.isEnterprise) &&
        !mockAccountState.privateAddress,
      isSignedIn: mockAccountState.isSignedIn || mockAccountState.isEnterprise,
      openSignIn: mockOpenSignIn,
      organization,
      requestSignOut: mockRequestSignOut,
      state: mockAccountState,
      switchOrganization: mockSwitchOrganization,
    };
  },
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
  useBackendModule: (name: string) =>
    name === 'cloud' ? mockCloud : { persistAvatar: mockPersistAvatar },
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
    jest.clearAllMocks();
    mockAccountState = { ...baseAccount };
    mockCloudState = baseCloud;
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

  test('signed-out state renders avatar, nickname, and sign-in button in community card', () => {
    const { items, sections } = renderProfile();

    expect(renderer!.root.findByType('ProfileEditableAvatar' as never)).toBeTruthy();
    expect(renderer!.root.findByType(TextInput).props.value).toBe('Ada');
    expect(sections).toHaveLength(1);
    expect(items).toHaveLength(1);
    expect(renderTextContent(items[0].props.label)).toBe('account.cloudAccount');
    expect(items[0].props.description).toBe('account.signInDescription');
    const signInButton = renderer!.root.findByProps({ testID: 'profile-account-sign-in' });
    act(() => signInButton.props.onPress());
    expect(mockOpenSignIn).toHaveBeenCalledTimes(1);
  });

  test('signed-in community state renders cloud card, identifier row, and switch/sign-out actions', () => {
    mockAccountState = {
      ...baseAccount,
      isSignedIn: true,
      maskedIdentifier: 'ada@example.com',
      name: 'Ada Lovelace',
    };
    const { items, sections } = renderProfile();

    expect(sections).toHaveLength(2);
    expect(items).toHaveLength(5);
    expect(renderTextContent(items[0].props.label)).toBe('account.cloudAccount');
    expect(items[0].props.description).toBe('Ada Lovelace');
    expect(renderTextContent(items[0].props.trailing)).toContain('account.signedIn');
    expect(items[1].props.label).toBe('account.title');
    expect(renderTextContent(items[1].props.trailing)).toBe('ada@example.com');

    act(() =>
      renderer!.root.findByProps({ testID: 'profile-switch-organization' }).props.onPress(),
    );
    expect(mockSwitchOrganization).toHaveBeenCalledTimes(1);

    act(() => renderer!.root.findByProps({ testID: 'profile-switch-account' }).props.onPress());
    expect(mockOpenSignIn).toHaveBeenCalledTimes(1);

    act(() => renderer!.root.findByProps({ testID: 'profile-sign-out' }).props.onPress());
    expect(mockRequestSignOut).toHaveBeenCalledTimes(1);
  });

  test('enterprise organization state renders org banner, identity rows, and organization actions', () => {
    mockAccountState = {
      ...baseAccount,
      isEnterprise: true,
      isSignedIn: true,
      maskedIdentifier: 'ada@acme.com',
      name: 'Ada Lovelace',
      organizationName: 'Acme Corp',
    };
    const { items, sections } = renderProfile();

    expect(sections).toHaveLength(2);
    expect(sections[1].props.footer).toBe('account.signOutConfirm.description');
    expect(items).toHaveLength(6);
    expect(renderTextContent(items[0].props.label)).toBe('Acme Corp');
    expect(renderTextContent(items[0].props.description)).toContain('account.kind.organization');
    expect(renderTextContent(items[0].props.trailing)).toContain('account.signedIn');
    expect(items[1].props.label).toBe('settings.profile.userName');
    expect(renderTextContent(items[1].props.trailing)).toBe('Ada Lovelace');
    expect(items[2].props.label).toBe('account.title');
    expect(renderTextContent(items[2].props.trailing)).toBe('ada@acme.com');

    act(() =>
      renderer!.root.findByProps({ testID: 'profile-switch-organization' }).props.onPress(),
    );
    expect(mockSwitchOrganization).toHaveBeenCalledTimes(1);
  });

  test('private deployment falls back card title to server address when organization label is missing', () => {
    mockAccountState = {
      ...baseAccount,
      isBusy: true,
      isEnterprise: true,
      isSignedIn: true,
      privateAddress: 'invalid-url',
      privateUsername: 'ada.internal',
    };
    const { items } = renderProfile();

    expect(renderTextContent(items[0].props.label)).toBe('invalid-url');
    expect(renderTextContent(items[0].props.description)).toContain('account.kind.private');
    expect(renderer!.root.findByProps({ testID: 'profile-switch-account' }).props.disabled).toBe(
      true,
    );
    expect(renderer!.root.findByProps({ testID: 'profile-sign-out' }).props.disabled).toBe(true);
  });

  function setupClosure(enabled = true) {
    mockAccountState = { ...baseAccount, isSignedIn: true, region: 'CN' };
    mockCloudState = {
      ...baseCloud,
      apiOrigin: closureTarget.apiOrigin,
      accountClosure: { target: closureTarget, enabled },
    };
  }

  function deleteRows() {
    return renderer!.root
      .findAllByType('SectionItem' as never)
      .filter((item) => item.props.testID === 'profile-delete-account');
  }

  test.each([
    ['CN enabled', {}, true, true],
    ['CN disabled', {}, false, false],
    ['Global', { region: 'GLOBAL' }, true, false],
    ['Enterprise', { isEnterprise: true }, true, false],
    ['Private', { isEnterprise: true, privateAddress: 'https://private.test' }, true, false],
    ['signed out', { isSignedIn: false }, true, false],
  ] as const)(
    'shows the deletion row only when eligible (%s)',
    (name, account, enabled, visible) => {
      setupClosure(enabled);
      mockAccountState = { ...mockAccountState, ...account };
      const { items } = renderProfile();
      expect(deleteRows()).toHaveLength(visible ? 1 : 0);
      if (visible) {
        expect(deleteRows()[0].props).toMatchObject({ destructive: true, label: 'Delete Account' });
        const rowIndex = items.findIndex((item) => item.props.testID === 'profile-delete-account');
        expect(items[rowIndex - 1].props.testID).toBe('profile-sign-out');
      }
      if (name.startsWith('CN'))
        expect(mockCloud.refreshAccountClosure).toHaveBeenCalledWith(closureTarget);
      else expect(mockCloud.refreshAccountClosure).not.toHaveBeenCalled();
    },
  );

  test('opens the Cloud Account Center security page directly without signing out', async () => {
    setupClosure();
    renderProfile();
    await act(async () => deleteRows()[0].props.onPress());
    expect(mockOpenSystemBrowserUrl).toHaveBeenCalledTimes(1);
    expect(mockOpenSystemBrowserUrl).toHaveBeenCalledWith('https://cloud.cn.test/account/security');
    expect(mockToast).not.toHaveBeenCalled();
  });

  test('shows an error toast when the Cloud Account Center cannot be opened', async () => {
    setupClosure();
    mockOpenSystemBrowserUrl.mockRejectedValueOnce(new Error('No browser'));
    renderProfile();
    await act(async () => deleteRows()[0].props.onPress());
    expect(mockToast).toHaveBeenCalledWith({
      label: 'Could not open the Cloud Account Center. Please try again.',
      variant: 'danger',
    });
  });
});
