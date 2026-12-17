import { type MutableRefObject, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { AccountState, PrivateServer } from '@/shared/contracts/account';

import { useAccountSignInForm } from '../useAccountSignInForm';

let mockState: Partial<AccountState>;
const mockAccount = {
  inspectPrivateServer: jest.fn<Promise<PrivateServer>, [string]>(),
  signIn: jest.fn<Promise<boolean>, [unknown?]>(),
};
const mockReportError = jest.fn();

jest.mock('../accountNavigation', () => ({ rememberAccountReturnTo: jest.fn() }));
jest.mock('../useAccount', () => ({
  useAccount: () => ({ account: mockAccount, state: mockState }),
}));
jest.mock('../useAccountErrorReporter', () => ({ useAccountErrorReporter: () => mockReportError }));

type Form = ReturnType<typeof useAccountSignInForm>;
const latest: MutableRefObject<Form | undefined> = { current: undefined };
const current = () => latest.current!;
let renderer: ReactTestRenderer | undefined;
function Probe({
  expired,
  result,
}: {
  expired?: boolean;
  result: MutableRefObject<Form | undefined>;
}) {
  const form = useAccountSignInForm({ expired, returnTo: '/settings/profile' });
  useEffect(() => {
    result.current = form;
  });
  return null;
}
async function render(expired?: boolean) {
  await act(async () => {
    renderer = create(<Probe expired={expired} result={latest} />);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockState = { isBusy: false };
  mockAccount.signIn.mockResolvedValue(true);
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

it('reaches the deployment before asking for its sign-in method', async () => {
  mockAccount.inspectPrivateServer.mockResolvedValue({
    address: 'https://private.example.com',
    sso: true,
    canUsePassword: true,
  });
  await render();
  act(() => current().switchMethod());
  act(() => current().setAddress('private.example.com'));
  expect(current().canContinue).toBe(true);
  expect(current().canSignIn).toBe(false);

  await act(() => current().inspect());
  expect(mockAccount.inspectPrivateServer).toHaveBeenCalledWith('private.example.com');
  expect(current().server).toEqual({
    address: 'https://private.example.com',
    sso: true,
    canUsePassword: true,
  });

  await act(() => current().signInSso());
  expect(mockAccount.signIn).toHaveBeenCalledWith({
    method: 'sso',
    address: 'https://private.example.com',
  });
});

it('signs in with a password at the reached address and returns to address entry on change', async () => {
  mockAccount.inspectPrivateServer.mockResolvedValue({
    address: 'https://private.example.com',
    sso: false,
    canUsePassword: true,
  });
  await render();
  act(() => current().switchMethod());
  act(() => current().setAddress('private.example.com'));
  await act(() => current().inspect());
  await expect(current().signInSso()).resolves.toBe(false);

  act(() => {
    current().setUsername('Ada');
    current().setPassword('secret');
  });
  await act(() => current().signIn());
  expect(mockAccount.signIn).toHaveBeenCalledWith({
    method: 'password',
    address: 'https://private.example.com',
    username: 'Ada',
    password: 'secret',
  });

  act(() => current().changeServer());
  expect(current().server).toBeNull();
  expect(current().password).toBe('');
  expect(current().address).toBe('private.example.com');
});

it('offers only single sign-on at a deployment that requires it', async () => {
  mockAccount.inspectPrivateServer.mockResolvedValue({
    address: 'https://private.example.com',
    sso: true,
    canUsePassword: false,
  });
  await render();
  act(() => current().switchMethod());
  act(() => current().setAddress('private.example.com'));
  await act(() => current().inspect());
  act(() => {
    current().setUsername('Ada');
    current().setPassword('secret');
  });
  expect(current().canSignIn).toBe(false);
  await expect(current().signIn()).resolves.toBe(false);
  expect(mockAccount.signIn).not.toHaveBeenCalled();

  await act(() => current().signInSso());
  expect(mockAccount.signIn).toHaveBeenCalledWith({
    method: 'sso',
    address: 'https://private.example.com',
  });
});

it('drops a server check that returns after leaving address entry', async () => {
  let finish!: (server: PrivateServer) => void;
  mockAccount.inspectPrivateServer.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await render();
  act(() => current().switchMethod());
  act(() => current().setAddress('private.example.com'));
  let pending!: Promise<void>;
  act(() => {
    pending = current().inspect();
  });
  expect(current().isBusy).toBe(true);

  act(() => current().switchMethod());
  expect(current().isBusy).toBe(false);
  await act(async () => {
    finish({ address: 'https://private.example.com', sso: true, canUsePassword: true });
    await pending;
  });
  expect(current()).toMatchObject({ isPrivate: false, server: null, isBusy: false });

  act(() => current().switchMethod());
  expect(current()).toMatchObject({ isPrivate: true, server: null, canContinue: true });
});

it('reports an unreachable deployment and stays at address entry', async () => {
  const failure = new Error('offline');
  mockAccount.inspectPrivateServer.mockRejectedValue(failure);
  await render();
  act(() => current().switchMethod());
  act(() => current().setAddress('private.example.com'));
  await act(() => current().inspect());
  expect(mockReportError).toHaveBeenCalledWith(failure, 'account.inspectPrivateServer');
  expect(current().server).toBeNull();
  expect(current().isBusy).toBe(false);
});

it('keeps an expired deployment locked and offers its single sign-on once read', async () => {
  mockState = {
    isBusy: false,
    privateAddress: 'https://private.example.com',
    privateUsername: 'Ada',
  };
  mockAccount.inspectPrivateServer.mockResolvedValue({
    address: 'https://private.example.com',
    sso: true,
    canUsePassword: true,
  });
  await render(true);
  expect(mockAccount.inspectPrivateServer).toHaveBeenCalledWith('https://private.example.com');
  expect(current()).toMatchObject({
    isPrivate: true,
    isAddressLocked: true,
    isUsernameLocked: true,
    username: 'Ada',
    server: { address: 'https://private.example.com', sso: true, canUsePassword: true },
  });

  act(() => current().changeServer());
  expect(current().server).not.toBeNull();
});

it('drops the password form of an expired deployment once it reads as requiring single sign-on', async () => {
  mockState = {
    isBusy: false,
    privateAddress: 'https://private.example.com',
    privateUsername: 'Ada',
  };
  mockAccount.inspectPrivateServer.mockResolvedValue({
    address: 'https://private.example.com',
    sso: true,
    canUsePassword: false,
  });
  await render(true);
  expect(current().server).toEqual({
    address: 'https://private.example.com',
    sso: true,
    canUsePassword: false,
  });
  act(() => current().setPassword('secret'));
  expect(current().canSignIn).toBe(false);
});

it('keeps password sign-in for an expired deployment that cannot be reached', async () => {
  mockState = { isBusy: false, privateAddress: 'https://private.example.com' };
  mockAccount.inspectPrivateServer.mockRejectedValue(new Error('offline'));
  await render(true);
  expect(current().server).toEqual({
    address: 'https://private.example.com',
    sso: false,
    canUsePassword: true,
  });
  expect(mockReportError).not.toHaveBeenCalled();
});
