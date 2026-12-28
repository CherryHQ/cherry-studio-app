import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { usePairingInvitationInput } from '../usePairingInvitationInput';

const mockGetStringAsync = jest.fn<Promise<string>, []>();
jest.mock('expo-clipboard', () => ({ getStringAsync: () => mockGetStringAsync() }));

const invitation = {
  t: 'cherry-studio-pair',
  v: 2,
  name: 'Desktop',
  desktopIdentity: 'desktop',
  invitationId: 'invitation',
  invitationSecret: 'secret',
  ips: ['192.168.1.2'],
  port: 23333,
  protocolVersions: [1],
};

const listeners = new Set<(state: AppStateStatus) => void>();
function setAppState(state: AppStateStatus) {
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: state });
  for (const listener of [...listeners]) listener(state);
}

let latest: ReturnType<typeof usePairingInvitationInput>;
const onInvitation = jest.fn();
const onInvalidPaste = jest.fn();
function Harness() {
  const input = usePairingInvitationInput({
    canSubmit: () => AppState.currentState === 'active',
    onInvitation,
    onInvalidPaste,
  });
  useEffect(() => {
    latest = input;
  });
  return null;
}

let renderer: ReactTestRenderer;
beforeEach(async () => {
  jest.clearAllMocks();
  listeners.clear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  });
  setAppState('active');
  await act(async () => {
    renderer = create(<Harness />);
  });
});
afterEach(async () => {
  await act(async () => renderer.unmount());
});

test('an invalid camera scan leaves pasting a valid invitation available', async () => {
  await act(async () => latest.scan('not a pairing invitation'));
  expect(latest.scanInvalid).toBe(true);
  mockGetStringAsync.mockResolvedValue(JSON.stringify(invitation));
  await act(async () => latest.paste());
  expect(onInvitation).toHaveBeenCalledWith(invitation);
  expect(latest.submitted).toBe(true);
});

test('a paste resolved behind the iOS consent alert submits once the app is active again', async () => {
  mockGetStringAsync.mockImplementation(async () => {
    setAppState('inactive');
    return JSON.stringify(invitation);
  });
  let pasted: Promise<void> | undefined;
  await act(async () => {
    pasted = latest.paste();
    await Promise.resolve();
  });
  expect(onInvitation).not.toHaveBeenCalled();
  await act(async () => {
    setAppState('active');
    await pasted;
  });
  expect(onInvitation).toHaveBeenCalledTimes(1);
  expect(listeners.size).toBe(0);
});

test('clipboard content that is not an invitation reports instead of submitting', async () => {
  mockGetStringAsync.mockResolvedValue('hello');
  await act(async () => latest.paste());
  expect(onInvalidPaste).toHaveBeenCalledTimes(1);
  expect(onInvitation).not.toHaveBeenCalled();
});

test.each(['scan', 'paste'] as const)('accepts a v3 custom endpoint through %s', async (source) => {
  const { ips: _ips, port: _port, ...proof } = invitation;
  const custom = {
    ...proof,
    v: 3,
    endpoints: [{ host: 'desktop.example.com', port: 24443, security: 'wss' }],
  };
  if (source === 'scan') await act(async () => latest.scan(JSON.stringify(custom)));
  else {
    mockGetStringAsync.mockResolvedValue(JSON.stringify(custom));
    await act(async () => latest.paste());
  }
  expect(latest.submitted).toBe(true);
  expect(latest.scanInvalid).toBe(false);
  expect(onInvitation).toHaveBeenCalledWith(custom);
});

test('removes the AppState listener and cancels submission if unmounted while inactive', async () => {
  mockGetStringAsync.mockImplementation(async () => {
    setAppState('inactive');
    return JSON.stringify(invitation);
  });
  let pasted: Promise<void> | undefined;
  await act(async () => {
    pasted = latest.paste();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(listeners.size).toBe(1);

  await act(async () => {
    renderer.unmount();
  });
  await pasted;
  expect(listeners.size).toBe(0);

  setAppState('active');
  expect(onInvitation).not.toHaveBeenCalled();
});

test('aborts an earlier pending AppState listener when paste is triggered again', async () => {
  mockGetStringAsync.mockImplementation(async () => {
    setAppState('inactive');
    return JSON.stringify(invitation);
  });
  let firstPaste: Promise<void> | undefined;
  await act(async () => {
    firstPaste = latest.paste();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(listeners.size).toBe(1);

  let secondPaste: Promise<void> | undefined;
  await act(async () => {
    secondPaste = latest.paste();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(listeners.size).toBe(1);

  await act(async () => {
    setAppState('active');
    await Promise.all([firstPaste, secondPaste]);
  });
  expect(onInvitation).toHaveBeenCalledTimes(1);
  expect(listeners.size).toBe(0);
});

test('handles an AppState transition to active that occurs synchronously during listener registration', async () => {
  mockGetStringAsync.mockImplementation(async () => {
    setAppState('inactive');
    return JSON.stringify(invitation);
  });
  jest.spyOn(AppState, 'addEventListener').mockImplementationOnce((_type, listener) => {
    listeners.add(listener);
    Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
    return { remove: () => listeners.delete(listener) };
  });

  await act(async () => latest.paste());
  expect(onInvitation).toHaveBeenCalledTimes(1);
  expect(listeners.size).toBe(0);
});
