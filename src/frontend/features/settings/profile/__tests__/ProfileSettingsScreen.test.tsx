import type { EffectCallback, ReactNode } from 'react';
import { AppState, type AppStateStatus, Text, TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AccountState } from '@/shared/contracts/account';
import type {
  CloudAccountClosureStatus,
  CloudAccountClosureTarget,
  CloudState,
} from '@/shared/contracts/cloud';

import ProfileSettingsScreen from '../ProfileSettingsScreen';

const mockPersistAvatar = jest.fn();
const mockSetUserName = jest.fn(async () => undefined);
const mockOpenSignIn = jest.fn();
const mockSwitchOrganization = jest.fn();
const mockRequestSignOut = jest.fn();
const mockSignOut = jest.fn(async () => {});
const mockConfirm = jest.fn((_options: { onConfirm: () => Promise<void> }) => {});
const mockToast = jest.fn();
const mockOpenSystemBrowserUrl = jest.fn(async (_url: string) => {});
const mockCloudListeners = new Set<() => void>();
const foregroundListeners = new Set<(status: AppStateStatus) => void>();

const baseCloud: CloudState = {
  phase: 'ready',
  isRefreshing: false,
  account: null,
  models: [],
  plans: null,
};
const closureTarget = { apiOrigin: 'https://cloud.cn.test' };
let mockCloudState = baseCloud;

function publishCloud(state: CloudState) {
  mockCloudState = state;
  for (const listener of [...mockCloudListeners]) listener();
}

const mockCloud = {
  getState: () => mockCloudState,
  subscribe: (listener: () => void) => {
    mockCloudListeners.add(listener);
    return () => mockCloudListeners.delete(listener);
  },
  refreshAccountClosure: jest.fn(async (target: CloudAccountClosureTarget) => {
    const closure = mockCloudState.accountClosure;
    return closure?.target === target && closure.enabled;
  }),
  readAccountClosureStatus: jest.fn<
    Promise<CloudAccountClosureStatus | undefined>,
    [CloudAccountClosureTarget]
  >(),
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
const mockAccount = { getState: () => mockAccountState, signOut: mockSignOut };

jest.mock('@logger', () => ({
  loggerService: { withContext: () => ({ error: jest.fn() }) },
}));
jest.mock('react-i18next', () => {
  const catalog = jest.requireActual<Record<string, string>>('@/frontend/i18n/locales/en-us.json');
  return {
    useTranslation: () => ({
      t: (key: string) =>
        key.startsWith('account.deleteAccount') || key === 'account.accountClosedToast'
          ? catalog[key]
          : key,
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
    Button: host('Button'),
    Image: host('Image'),
    Section: Object.assign(host('Section'), { Item: SectionItem }),
    useAlert: () => ({ alert: { confirm: mockConfirm } }),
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
      account: mockAccount,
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
    mockCloud.readAccountClosureStatus.mockReset().mockResolvedValue('active');
    foregroundListeners.clear();
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      foregroundListeners.add(listener);
      return { remove: () => foregroundListeners.delete(listener) };
    });
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = undefined;
    jest.restoreAllMocks();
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

  async function requestClosure() {
    renderProfile();
    await act(async () => deleteRows()[0].props.onPress());
    return mockConfirm.mock.lastCall![0];
  }

  async function openClosurePage() {
    const confirmation = await requestClosure();
    const opened = Promise.withResolvers<void>();
    mockOpenSystemBrowserUrl.mockImplementationOnce(async () => opened.resolve());
    let completion!: Promise<void>;
    await act(async () => {
      completion = confirmation.onConfirm();
      await opened.promise;
    });
    return { completion };
  }

  function emitAppState(state: AppStateStatus) {
    for (const listener of [...foregroundListeners]) listener(state);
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

  test('rechecks before showing the confirmation and describes the scope and web steps', async () => {
    setupClosure();
    const confirmation = await requestClosure();
    expect(mockCloud.refreshAccountClosure).toHaveBeenCalledTimes(2);
    expect(confirmation).toMatchObject({
      title: 'Delete Account',
      confirmLabel: 'Continue to Cloud Account Center',
      role: 'destructive',
      description:
        'Your Cherry Cloud account will be permanently closed. Local conversations, knowledge bases, and files will stay on this device. Complete SMS verification and billing checks on the Cloud Account Center website.',
    });
    // Cancel leaves the confirm action untouched.
    await act(async () => {
      emitAppState('background');
      emitAppState('active');
    });
    expect(mockOpenSystemBrowserUrl).not.toHaveBeenCalled();
    expect(mockCloud.readAccountClosureStatus).not.toHaveBeenCalled();
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  test('keeps the browser closed if the config is disabled after showing the confirmation', async () => {
    setupClosure();
    const confirmation = await requestClosure();
    act(() =>
      publishCloud({
        ...mockCloudState,
        accountClosure: { target: closureTarget, enabled: false },
      }),
    );
    await act(async () => confirmation.onConfirm());
    expect(mockCloud.refreshAccountClosure).toHaveBeenCalledTimes(3);
    expect(mockOpenSystemBrowserUrl).not.toHaveBeenCalled();
  });

  test.each([
    ['active', 'ACCOUNT_DISABLED', true],
    [undefined, 'ACCOUNT_CLOSED', true],
    ['active', 'active', false],
    ['active', undefined, false],
    ['ACCOUNT_DISABLED', 'ACCOUNT_DISABLED', false],
  ] as const)(
    'checks once on foreground after browser handoff (%s → %s)',
    async (before, after, closes) => {
      setupClosure();
      mockCloud.readAccountClosureStatus.mockResolvedValueOnce(before).mockResolvedValueOnce(after);
      const { completion } = await openClosurePage();
      expect(mockOpenSystemBrowserUrl).toHaveBeenCalledWith(
        'https://cloud.cn.test/account/security',
      );
      expect(mockCloud.refreshAccountClosure).toHaveBeenCalledTimes(3);
      expect(mockCloud.readAccountClosureStatus).toHaveBeenCalledTimes(1);
      await act(async () => emitAppState('active'));
      expect(mockCloud.readAccountClosureStatus).toHaveBeenCalledTimes(1);
      await act(async () => {
        emitAppState('background');
        emitAppState('active');
        emitAppState('active');
        await completion;
      });
      expect(mockCloud.readAccountClosureStatus.mock.calls).toEqual([
        [closureTarget],
        [closureTarget],
      ]);
      expect(mockSignOut).toHaveBeenCalledTimes(closes ? 1 : 0);
      expect(mockToast).toHaveBeenCalledTimes(closes ? 1 : 0);
      if (closes) {
        expect(mockToast).toHaveBeenCalledWith({
          label: 'Cloud account closed. Your local data is still on this device.',
          variant: 'success',
        });
      }
    },
  );

  test('disarms the return check if the browser launch fails', async () => {
    setupClosure();
    const confirmation = await requestClosure();
    mockOpenSystemBrowserUrl.mockRejectedValueOnce(new Error('No browser'));
    await act(async () => confirmation.onConfirm());
    expect(foregroundListeners.size).toBe(0);
    expect(mockCloud.readAccountClosureStatus).toHaveBeenCalledTimes(1);
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalledWith({
      label: 'Could not open the Cloud Account Center. Please try again.',
      variant: 'danger',
    });
  });

  test('cancels the return check when the account changes at the same origin', async () => {
    setupClosure();
    const { completion } = await openClosurePage();
    await act(async () => {
      publishCloud({
        ...mockCloudState,
        accountClosure: { target: { ...closureTarget }, enabled: true },
      });
      emitAppState('background');
      emitAppState('active');
      await completion;
    });
    expect(mockCloud.readAccountClosureStatus).toHaveBeenCalledTimes(1);
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });

  test('ignores a closure response if the account changed during verification', async () => {
    setupClosure();
    const verification = Promise.withResolvers<CloudAccountClosureStatus>();
    mockCloud.readAccountClosureStatus
      .mockResolvedValueOnce('active')
      .mockReturnValueOnce(verification.promise);
    const { completion } = await openClosurePage();
    await act(async () => {
      emitAppState('background');
      emitAppState('active');
    });
    expect(mockCloud.readAccountClosureStatus).toHaveBeenCalledTimes(2);
    await act(async () => {
      publishCloud({
        ...mockCloudState,
        accountClosure: { target: { ...closureTarget }, enabled: true },
      });
      verification.resolve('ACCOUNT_CLOSED');
      await completion;
    });
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });
});
