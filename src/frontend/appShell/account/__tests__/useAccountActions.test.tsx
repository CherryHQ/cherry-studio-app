import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AccountModule, AccountState } from '@/shared/contracts/account';

import { useAccountActions } from '../useAccountActions';

const mockPush = jest.fn();
const mockAlertConfirm = jest.fn();
const mockToastShow = jest.fn();
const mockRememberReturnTo = jest.fn();
const mockReportError = jest.fn();

let mockPathname = '/settings/profile';
let mockParams: Record<string, string | string[]> = {};
let mockSegments: string[] = ['(drawer)', 'settings', 'profile'];
let mockAccountState: AccountState = {
  hasPrompted: true,
  isBusy: false,
  isEnterprise: false,
  isRestoringCommunitySession: false,
  isRestoringSession: false,
  isSignedIn: true,
  needsSignIn: false,
};

const mockSignIn = jest.fn(async () => true);
const mockSwitchSpace = jest.fn(async () => true);
const mockSignOut = jest.fn(async () => undefined);

const mockAccount: AccountModule = {
  dismissPrompt: jest.fn(),
  getState: () => mockAccountState,
  inspectPrivateServer: jest.fn(),
  receiveRedirect: jest.fn(),
  signIn: mockSignIn,
  signOut: mockSignOut,
  subscribe: () => () => undefined,
  switchSpace: mockSwitchSpace,
};

jest.mock('expo-router', () => ({
  useGlobalSearchParams: () => mockParams,
  usePathname: () => mockPathname,
  useRouter: () => ({ push: mockPush }),
  useSegments: () => mockSegments,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  useAlert: () => ({ alert: { confirm: mockAlertConfirm } }),
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('../accountNavigation', () => ({
  rememberAccountReturnTo: (...args: unknown[]) => mockRememberReturnTo(...args),
}));
jest.mock('../useAccount', () => ({
  useAccount: () => ({ account: mockAccount, state: mockAccountState }),
}));
jest.mock('../useAccountErrorReporter', () => ({
  useAccountErrorReporter: () => mockReportError,
}));

function renderActions(onBeforeNavigate?: () => void) {
  let latest!: ReturnType<typeof useAccountActions>;
  function Harness() {
    latest = useAccountActions({ onBeforeNavigate });
    return null;
  }
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<Harness />);
  });
  return {
    get actions() {
      return latest;
    },
    renderer,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPathname = '/settings/profile';
  mockParams = {};
  mockSegments = ['(drawer)', 'settings', 'profile'];
  mockAccountState = {
    hasPrompted: true,
    isBusy: false,
    isEnterprise: false,
    isRestoringCommunitySession: false,
    isRestoringSession: false,
    isSignedIn: true,
    needsSignIn: false,
  };
});

test('resolves caller returnTo dynamically from route context for sign-in and organization switch', () => {
  const onBeforeNavigate = jest.fn();
  const { actions, renderer } = renderActions(onBeforeNavigate);

  act(() => actions.openSignIn());
  expect(onBeforeNavigate).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/login',
    params: { returnTo: '/settings/profile' },
  });

  act(() => actions.switchOrganization());
  expect(mockRememberReturnTo).toHaveBeenCalledWith('/settings/profile');
  expect(mockSwitchSpace).toHaveBeenCalledTimes(1);

  act(() => renderer.unmount());
});

test('ignores sign-out, sign-in, and organization switch when account is busy so no false toast appears', async () => {
  const onBeforeNavigate = jest.fn();
  const { actions, renderer } = renderActions(onBeforeNavigate);

  mockAccountState = { ...mockAccountState, isBusy: true };

  await act(async () => {
    actions.requestSignOut();
    actions.openSignIn();
    actions.switchOrganization();
  });

  expect(mockSignOut).not.toHaveBeenCalled();
  expect(mockToastShow).not.toHaveBeenCalled();
  expect(mockAlertConfirm).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();
  expect(mockSwitchSpace).not.toHaveBeenCalled();
  expect(onBeforeNavigate).not.toHaveBeenCalled();

  act(() => renderer.unmount());
});
