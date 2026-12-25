import { useLayoutEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import type { PendingSystemShare, SystemEntryModule } from '@/shared/contracts/systemEntry';

import { useSystemEntryClaims } from '../useSystemEntryClaims';

type Props = Parameters<typeof useSystemEntryClaims>[0];

const appStateListeners = new Set<(state: AppStateStatus) => void>();
const pendingListeners = new Set<() => void>();
const claims: { resolve(share: PendingSystemShare | null): void; reject(error: Error): void }[] =
  [];
const claimNext = jest.fn(
  () =>
    new Promise<PendingSystemShare | null>((resolve, reject) => {
      claims.push({ reject, resolve });
    }),
);
const module: SystemEntryModule = {
  accept: jest.fn(),
  claimNext,
  discard: jest.fn(async () => {}),
  isReceiving: () => false,
  subscribeReceiving: () => () => {},
  subscribePending(listener) {
    pendingListeners.add(listener);
    return () => pendingListeners.delete(listener);
  },
};
const share = (id: string): PendingSystemShare => ({ kind: 'share.receive', id });

let renderer: ReactTestRenderer | undefined;
let startupShareCheck: ReturnType<typeof useSystemEntryClaims>;

function Probe(props: Props) {
  const check = useSystemEntryClaims(props);
  useLayoutEffect(() => {
    startupShareCheck = check;
  }, [check]);
  return null;
}

function render(props: Partial<Props> & Pick<Props, 'deliver'>) {
  const element = <Probe isReady module={module} onFailure={jest.fn()} {...props} />;
  act(() => {
    if (renderer) renderer.update(element);
    else renderer = create(element);
  });
}

async function settle(index: number, nextShare: PendingSystemShare | null) {
  await act(async () => {
    claims[index].resolve(nextShare);
  });
}

it('waits for a queued recheck before confirming that the launch has no share', async () => {
  render({ deliver: jest.fn(() => true) });
  expect(startupShareCheck).toBe('checking');
  act(() => pendingListeners.forEach((listener) => listener()));
  await settle(0, null);
  expect(startupShareCheck).toBe('checking');
  await settle(1, null);
  expect(startupShareCheck).toBe('clear');
  act(() => pendingListeners.forEach((listener) => listener()));
  expect(startupShareCheck).toBe('checking');
  await settle(2, share('incoming'));
  expect(startupShareCheck).toBe('excluded');
});

beforeEach(() => {
  jest.clearAllMocks();
  claims.length = 0;
  pendingListeners.clear();
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    appStateListeners.add(listener);
    return { remove: () => appStateListeners.delete(listener) };
  });
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
  appStateListeners.clear();
});

it('releases native pending and foreground subscriptions on unmount', () => {
  render({ deliver: jest.fn(() => true) });
  act(() => renderer!.unmount());
  renderer = undefined;
  expect(pendingListeners.size).toBe(0);
  expect(appStateListeners.size).toBe(0);
});

it('delivers a claim through the latest render after its effect was replaced', async () => {
  const first = jest.fn(() => true);
  const latest = jest.fn(() => true);
  render({ deliver: first });
  expect(claimNext).toHaveBeenCalledTimes(1);

  // A new effect generation starts while the first claim is still importing.
  const replacementModule = { ...module };
  render({ deliver: latest, module: replacementModule });
  await settle(0, share('hello'));

  expect(first).not.toHaveBeenCalled();
  expect(latest).toHaveBeenCalledWith(share('hello'));
});

it('runs a claim requested during an in-flight claim once that claim settles', async () => {
  const deliver = jest.fn((_share: PendingSystemShare) => true);
  render({ deliver });
  act(() => pendingListeners.forEach((listener) => listener()));
  expect(claimNext).toHaveBeenCalledTimes(1);

  await settle(0, share('first'));

  expect(claimNext).toHaveBeenCalledTimes(2);
  await settle(1, share('second'));
  expect(deliver.mock.calls.map(([next]) => next.id)).toEqual(['first', 'second']);
});

it('holds a claimed share while the shell cannot open it, then delivers it when ready', async () => {
  const deliver = jest.fn(() => true);
  render({ deliver });
  render({ deliver, isReady: false });

  await settle(0, share('waiting'));
  expect(startupShareCheck).toBe('excluded');
  expect(deliver).not.toHaveBeenCalled();

  render({ deliver, isReady: true });
  expect(deliver).toHaveBeenCalledWith(share('waiting'));
});

it('keeps a share that delivery declines for the next ready pass', async () => {
  const deliver = jest.fn(() => false);
  render({ deliver });
  await settle(0, share('declined'));
  expect(deliver).toHaveBeenCalledTimes(1);

  render({ deliver: jest.fn(() => true), isReady: false });
  const accept = jest.fn(() => true);
  render({ deliver: accept, isReady: true });
  expect(accept).toHaveBeenCalledWith(share('declined'));
});

it('retains multiple declined shares in their original order', async () => {
  const decline = jest.fn(() => false);
  render({ deliver: decline });
  await settle(0, share('first'));
  act(() => pendingListeners.forEach((listener) => listener()));
  await settle(1, share('second'));

  render({ deliver: decline, isReady: false });
  const accept = jest.fn((_share: PendingSystemShare) => true);
  render({ deliver: accept, isReady: true });
  expect(accept.mock.calls.map(([next]) => next.id)).toEqual(['first', 'second']);
});

it('reports a failed import and claims again only when asked', async () => {
  const onFailure = jest.fn();
  render({ deliver: jest.fn(() => true), onFailure });

  await act(async () => {
    claims[0].reject(new Error('import failed'));
  });

  expect(onFailure).toHaveBeenCalledTimes(1);
  expect(startupShareCheck).toBe('excluded');
  expect(claimNext).toHaveBeenCalledTimes(1);
  act(() => appStateListeners.forEach((listener) => listener('active')));
  expect(claimNext).toHaveBeenCalledTimes(2);
  await settle(1, null);
  expect(startupShareCheck).toBe('excluded');
});
