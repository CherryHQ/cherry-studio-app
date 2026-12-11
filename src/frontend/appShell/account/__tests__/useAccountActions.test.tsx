import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AccountModule, AccountState } from '@/shared/contracts/account';

import { resetCurrentAccountRoute, setCurrentAccountRoute } from '../accountNavigation';
import { useAccountActions } from '../useAccountActions';

const mockPush = jest.fn();
const mockAlertConfirm = jest.fn();
const mockToastShow = jest.fn();
const mockRememberReturnTo = jest.fn();
const mockReportError = jest.fn();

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
  useRouter: () => ({ push: mockPush }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('@cherrystudio/ui/components', () => ({
  useAlert: () => ({ alert: { confirm: mockAlertConfirm } }),
  useToast: () => ({ toast: { show: mockToastShow } }),
}));
jest.mock('@/frontend/data/CacheService', () => ({
  cacheService: { setPersist: (...args: unknown[]) => mockRememberReturnTo(...args) },
}));
jest.mock('../useAccount', () => ({
  useAccount: () => ({ account: mockAccount, state: mockAccountState }),
}));
jest.mock('../useAccountErrorReporter', () => ({
  useAccountErrorReporter: () => mockReportError,
}));

function renderActions(options?: Parameters<typeof useAccountActions>[0]) {
  let latest!: ReturnType<typeof useAccountActions>;
  function Harness() {
    latest = useAccountActions(options);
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
  resetCurrentAccountRoute();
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

test('reads the latest account route for each press without rendering again', () => {
  const onBeforeNavigate = jest.fn();
  const { actions, renderer } = renderActions({ onBeforeNavigate });

  setCurrentAccountRoute({ pathname: '/', returnTo: '/?sessionId=session-1' });
  act(() => actions.openSignIn());
  expect(onBeforeNavigate).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith({
    pathname: '/login',
    params: { returnTo: '/?sessionId=session-1' },
  });

  setCurrentAccountRoute({ pathname: '/settings/profile', returnTo: '/settings/profile' });
  act(() => actions.switchOrganization());
  expect(mockRememberReturnTo).toHaveBeenCalledWith(
    'account.sign_in.return_to',
    '/settings/profile',
  );
  expect(mockSwitchSpace).toHaveBeenCalledTimes(1);

  act(() => renderer.unmount());
});

test('prefers the press override and then the fixed returnTo over the current account route', () => {
  const { actions, renderer } = renderActions({ returnTo: '/settings' });
  setCurrentAccountRoute({ pathname: '/settings/profile', returnTo: '/settings/profile' });

  act(() => actions.openSignIn());
  expect(mockPush).toHaveBeenLastCalledWith({
    pathname: '/login',
    params: { returnTo: '/settings' },
  });
  act(() => actions.switchOrganization());
  expect(mockRememberReturnTo).toHaveBeenLastCalledWith('account.sign_in.return_to', '/settings');

  act(() => actions.openSignIn('/agents'));
  expect(mockPush).toHaveBeenLastCalledWith({
    pathname: '/login',
    params: { returnTo: '/agents' },
  });
  act(() => actions.switchOrganization('/agents'));
  expect(mockRememberReturnTo).toHaveBeenLastCalledWith('account.sign_in.return_to', '/agents');

  act(() => renderer.unmount());
});

test('ignores sign-out, sign-in, and organization switch when account is busy so no false toast appears', async () => {
  const onBeforeNavigate = jest.fn();
  const { actions, renderer } = renderActions({ onBeforeNavigate });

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
