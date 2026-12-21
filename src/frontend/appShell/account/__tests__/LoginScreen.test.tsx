import { type ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import type { AccountState, PrivateServer } from '@/shared/contracts/account';

import { type LoginPurpose, LoginScreen } from '../LoginScreen';

let mockState: Partial<AccountState>;
const mockAccount = {
  inspectPrivateServer: jest.fn<Promise<PrivateServer>, [string]>(),
  signIn: jest.fn<Promise<boolean>, [unknown?]>(),
};

jest.mock('@cherrystudio/app-icons/icons/chevron-left', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/key-round', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/server', () => () => null);
jest.mock('@cherrystudio/app-icons/icons/x', () => () => null);
jest.mock('@cherrystudio/ui/components', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  const host =
    (name: string) =>
    ({ children, ...props }: { children?: ReactNode }) =>
      createElement(name, props, children);
  return {
    Typography: { Description: host('Description') },
    Button: host('Button'),
    Glyph: host('Glyph'),
    Input: host('Input'),
    SignInPage: Object.assign(
      ({ children, identity }: { children?: ReactNode; identity?: ReactNode }) =>
        createElement('SignInPage', null, identity, children),
      { Divider: host('SignInDivider'), Identity: host('SignInIdentity') },
    ),
    TextField: Object.assign(host('TextField'), { Label: host('TextFieldLabel') }),
  };
});
jest.mock('@cherrystudio/ui/layout', () => ({
  ContentStack: ({ children }: { children?: ReactNode }) =>
    jest
      .requireActual<typeof import('react')>('react')
      .createElement('ContentStack', null, children),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/frontend/appShell/branding', () => ({ getAppLogo: () => undefined }));
jest.mock('@/frontend/appShell/layout', () => ({
  isAcross: () => false,
  useFoldRegion: () => null,
  useWindowClass: () => 'compact',
}));
jest.mock('../accountNavigation', () => ({ rememberAccountReturnTo: jest.fn() }));
jest.mock('../useAccount', () => ({
  useAccount: () => ({ account: mockAccount, state: mockState }),
}));
jest.mock('../useAccountErrorReporter', () => ({ useAccountErrorReporter: () => jest.fn() }));

let renderer: ReactTestRenderer | undefined;

async function render(purpose: LoginPurpose) {
  await act(async () => {
    renderer = create(<LoginScreen onLeave={jest.fn()} purpose={purpose} returnTo="/" />);
  });
  return renderer!.root;
}

const hosts = (root: ReactTestInstance, type: string) => root.findAll((node) => node.type === type);
const hasInput = (root: ReactTestInstance, label: string) =>
  hosts(root, 'Input').some((node) => node.props.accessibilityLabel === label);
const buttonLabels = (root: ReactTestInstance) =>
  hosts(root, 'Button').map((node) => node.props.testID ?? node.children.join(''));

/** What the private sign-in page offers once its deployment has answered. */
const signInMethods = (root: ReactTestInstance) => ({
  username: hasInput(root, 'account.username'),
  password: hasInput(root, 'account.password'),
  divider: hosts(root, 'SignInDivider').length > 0,
  buttons: buttonLabels(root),
});

beforeEach(() => {
  jest.clearAllMocks();
  mockState = { isBusy: false };
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

it.each([
  [
    'allows passwords',
    true,
    {
      username: true,
      password: true,
      divider: true,
      buttons: ['account-private-sso', 'account.login.signIn'],
    },
  ],
  [
    'requires single sign-on',
    false,
    { username: false, password: false, divider: false, buttons: ['account-private-sso'] },
  ],
])(
  'offers a deployment that %s only the methods it accepts',
  async (_case, canUsePassword, expected) => {
    mockAccount.inspectPrivateServer.mockResolvedValue({
      address: 'https://private.example.com',
      sso: true,
      canUsePassword,
    });
    const root = await render('sign-in');
    expect(root.findByProps({ testID: 'login-local-storage-notice' }).props.children).toBe(
      'account.login.localStorageNotice',
    );
    const button = (label: string) =>
      root.find(
        (node) =>
          node.type === 'Button' &&
          (node.props.testID === label || node.children.join('') === label),
      );
    await act(async () => button('account.login.private').props.onPress());
    await act(async () =>
      root
        .find((node) => node.type === 'Input' && node.props.testID === 'account-private-address')
        .props.onChangeText('private.example.com'),
    );
    await act(async () => button('account-private-continue').props.onPress());

    expect(mockAccount.inspectPrivateServer).toHaveBeenCalledWith('private.example.com');
    expect(signInMethods(root)).toEqual(expected);
  },
);

it('drops the password form of an expired session once its deployment requires single sign-on', async () => {
  mockState = {
    isBusy: false,
    privateAddress: 'https://private.example.com',
    privateUsername: 'Ada',
  };
  let answer!: (server: PrivateServer) => void;
  mockAccount.inspectPrivateServer.mockReturnValue(
    new Promise<PrivateServer>((resolve) => (answer = resolve)),
  );
  const root = await render('expired');
  expect(root.findByProps({ testID: 'login-local-storage-notice' }).props.children).toBe(
    'backup.warning.localOnly',
  );
  expect(mockAccount.inspectPrivateServer).toHaveBeenCalledWith('https://private.example.com');
  expect(signInMethods(root)).toEqual({
    username: true,
    password: true,
    divider: false,
    buttons: ['account.login.reSignIn', 'account.signOut'],
  });

  await act(async () => {
    answer({ address: 'https://private.example.com', sso: true, canUsePassword: false });
  });
  expect(signInMethods(root)).toEqual({
    username: false,
    password: false,
    divider: false,
    buttons: ['account-private-sso', 'account.signOut'],
  });
});
