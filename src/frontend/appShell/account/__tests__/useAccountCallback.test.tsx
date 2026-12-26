import { clearInitialURL, getLinkingURL } from 'expo-linking';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AccountError } from '@/shared/contracts/account';
import type { PreferenceSchema } from '@/shared/data/preference';

import { useAccountCallback } from '../useAccountCallback';

let mockUrl: string | null;
let mockReturnTo: string | undefined;
let mockOnboarding: PreferenceSchema['app.onboarding.status'];
let mockNeedsSignIn = false;
const mockReceiveRedirect = jest.fn<Promise<boolean>, [string]>();
const mockReportError = jest.fn();
const mockRouter = { dismissTo: jest.fn() };
const mockAccount = {
  receiveRedirect: mockReceiveRedirect,
  getState: () => ({ isEnterprise: mockNeedsSignIn, needsSignIn: mockNeedsSignIn }),
};

jest.mock('expo-linking', () => ({
  clearInitialURL: jest.fn(),
  getLinkingURL: jest.fn(() => mockUrl),
  useLinkingURL: () => mockUrl,
}));
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));
jest.mock('@/frontend/data', () => ({ usePreference: () => [mockOnboarding] }));
jest.mock('../accountNavigation', () => ({
  getAccountReturnTo: (fallback: string) => mockReturnTo ?? fallback,
}));
jest.mock('../useAccount', () => ({ useAccount: () => ({ account: mockAccount }) }));
jest.mock('../useAccountErrorReporter', () => ({ useAccountErrorReporter: () => mockReportError }));

let renderer: ReactTestRenderer | undefined;
function Probe() {
  useAccountCallback();
  return null;
}
function render() {
  act(() => {
    if (renderer) renderer.update(<Probe />);
    else renderer = create(<Probe />);
  });
}
beforeEach(() => {
  jest.clearAllMocks();
  mockUrl = 'cherrystudio://auth/callback?code=one-use';
  mockReturnTo = '/settings';
  mockOnboarding = 'completed';
  mockNeedsSignIn = false;
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

it('returns to the saved caller after the URL is cleared, exchanging the callback only once', async () => {
  let finish!: (value: boolean) => void;
  mockReceiveRedirect.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render();
  expect(clearInitialURL).toHaveBeenCalledTimes(1);
  mockUrl = null;
  render();
  await act(async () => finish(true));
  expect(mockReceiveRedirect).toHaveBeenCalledTimes(1);
  expect(mockRouter.dismissTo.mock.calls).toEqual([['/settings']]);
});

it('uses persisted onboarding progress as the cold-callback fallback', async () => {
  mockReturnTo = undefined;
  mockOnboarding = 'login';
  mockReceiveRedirect.mockResolvedValueOnce(true);
  await act(async () => render());
  expect(mockRouter.dismissTo).toHaveBeenCalledWith('/onboarding');
});

it('never clears an unrelated link that arrived after rendering', async () => {
  jest.mocked(getLinkingURL).mockReturnValueOnce('cherrystudio://oauth/callback?code=other');
  mockReceiveRedirect.mockResolvedValueOnce(true);
  await act(async () => render());
  expect(clearInitialURL).not.toHaveBeenCalled();
  expect(mockReceiveRedirect).toHaveBeenCalledWith(mockUrl);
});

it('does not start another exchange after leaving a route with two pending returns', async () => {
  let fail!: (error: Error) => void;
  mockReceiveRedirect.mockReturnValueOnce(
    new Promise((_, reject) => {
      fail = reject;
    }),
  );
  render();
  mockUrl = 'cherrystudio://auth/callback?code=second';
  render();
  act(() => renderer?.unmount());
  renderer = undefined;
  await act(async () => fail(new AccountError('staleCallback')));
  expect(mockReceiveRedirect).toHaveBeenCalledTimes(1);
  expect(mockReportError).not.toHaveBeenCalled();
  expect(mockRouter.dismissTo).not.toHaveBeenCalled();
});

it('hands a newer callback to the account owner when the first link proves stale', async () => {
  let rejectFirst!: (error: Error) => void;
  mockReceiveRedirect
    .mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectFirst = reject;
      }),
    )
    .mockResolvedValueOnce(true);
  const first = mockUrl;
  render();
  mockUrl = 'cherrystudio://auth/callback?code=second&state=current';
  render();
  expect(mockReceiveRedirect).toHaveBeenCalledTimes(1);
  await act(async () => rejectFirst(new AccountError('staleCallback')));
  expect(mockReceiveRedirect.mock.calls).toEqual([[first], [mockUrl]]);
  expect(clearInitialURL).toHaveBeenCalledTimes(2);
  expect(mockReportError).not.toHaveBeenCalled();
  expect(mockRouter.dismissTo.mock.calls).toEqual([['/settings']]);
});

it.each([
  ['cherrystudio://auth/callback?code=one-use', 'staleCallback'],
  ['cherrystudio://oauth/callback?code=other', 'staleCallback'],
  ['cherrystudio://auth/callback?code=second', 'connection'],
] as const)('does not replace the first callback for %s after %s', async (next, code) => {
  let fail!: (error: Error) => void;
  mockReceiveRedirect.mockReturnValueOnce(
    new Promise((_, reject) => {
      fail = reject;
    }),
  );
  render();
  mockUrl = next;
  render();
  const error = new AccountError(code);
  await act(async () => fail(error));
  expect(mockReceiveRedirect).toHaveBeenCalledTimes(1);
  expect(clearInitialURL).toHaveBeenCalledTimes(1);
  expect(mockReportError).toHaveBeenCalledWith(error, 'account.callback');
});

it('keeps a successful in-flight exchange when another return arrives first', async () => {
  let finish!: (stayed: boolean) => void;
  mockReceiveRedirect.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render();
  mockUrl = 'cherrystudio://auth/callback?code=other';
  render();
  await act(async () => finish(true));
  expect(mockReceiveRedirect).toHaveBeenCalledTimes(1);
  expect(mockRouter.dismissTo.mock.calls).toEqual([['/settings']]);
});

it('keeps a refused enterprise session on its retry route after callback failure', async () => {
  mockReturnTo = '/?sessionId=session-1';
  mockNeedsSignIn = true;
  const failure = new Error('Authentication rejected');
  mockReceiveRedirect.mockRejectedValueOnce(failure);
  await act(async () => render());
  expect(mockReportError).toHaveBeenCalledWith(failure, 'account.callback');
  expect(mockRouter.dismissTo).toHaveBeenCalledWith({
    pathname: '/login',
    params: { purpose: 'expired', returnTo: '/?sessionId=session-1' },
  });
});

it('does not restore an old page after the callback route has been left', async () => {
  let finish!: (value: boolean) => void;
  mockReceiveRedirect.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render();
  act(() => renderer?.unmount());
  renderer = undefined;
  await act(async () => finish(true));
  expect(mockRouter.dismissTo).not.toHaveBeenCalled();
});

it('leaves navigation to profile activation when authentication switches data spaces', async () => {
  mockReceiveRedirect.mockResolvedValueOnce(false);
  await act(async () => render());
  expect(mockRouter.dismissTo).not.toHaveBeenCalled();
});
