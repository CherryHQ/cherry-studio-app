import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { cacheService } from '@/frontend/data/CacheService';

import {
  clearSubscriptionLoginReturn,
  closeSubscriptionSheet,
  getSubscriptionSheetState,
  openSubscriptionSheet,
  rememberSubscriptionLoginReturn,
  resetSubscriptionSheetStore,
  subscribeSubscriptionSheet,
  useSubscriptionSheetState,
} from '../subscriptionSheetStore';

const closed = { open: false, request: null } as const;
const request = {
  source: 'model_picker',
  modelId: 'paid-model',
  modelName: 'Paid model',
  planId: 'plus',
} as const;

afterEach(resetSubscriptionSheetStore);

test('delegates repeated login return clears to the persistent cache so failed deletes can retry', () => {
  rememberSubscriptionLoginReturn('/settings', request);
  const setPersist = jest.spyOn(cacheService, 'setPersist');
  try {
    clearSubscriptionLoginReturn();
    clearSubscriptionLoginReturn();
    expect(setPersist.mock.calls).toEqual([
      ['cloud.subscription_login_return', null],
      ['cloud.subscription_login_return', null],
    ]);
  } finally {
    setPersist.mockRestore();
  }
});

test('opens with the request, replaces it when reopened, and clears it on close', () => {
  const initial = getSubscriptionSheetState();
  expect(initial).toEqual(closed);

  openSubscriptionSheet(request);
  const open = getSubscriptionSheetState();
  expect(open).toEqual({ open: true, request });
  expect(getSubscriptionSheetState()).toBe(open);

  openSubscriptionSheet({ source: 'usage' });
  expect(getSubscriptionSheetState()).toEqual({ open: true, request: { source: 'usage' } });

  closeSubscriptionSheet();
  expect(getSubscriptionSheetState()).toBe(initial);
});

test('publishes updated snapshots to active listeners and supports cleanup', () => {
  const listener = jest.fn(getSubscriptionSheetState);
  const unsubscribe = subscribeSubscriptionSheet(listener);
  try {
    closeSubscriptionSheet();
    expect(listener).not.toHaveBeenCalled();

    openSubscriptionSheet(request);
    closeSubscriptionSheet();
    expect(listener).toHaveReturnedTimes(2);
    expect(listener).toHaveNthReturnedWith(1, { open: true, request });
    expect(listener).toHaveNthReturnedWith(2, closed);
  } finally {
    unsubscribe();
  }

  openSubscriptionSheet({ source: 'settings' });
  expect(listener).toHaveBeenCalledTimes(2);
});

test('reset restores the initial snapshot and notifies subscribers if it was open', () => {
  const initial = getSubscriptionSheetState();
  openSubscriptionSheet(request);

  const listener = jest.fn(getSubscriptionSheetState);
  const unsubscribe = subscribeSubscriptionSheet(listener);
  try {
    resetSubscriptionSheetStore();
    resetSubscriptionSheetStore();
    expect(getSubscriptionSheetState()).toBe(initial);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveReturnedWith(closed);
  } finally {
    unsubscribe();
  }
});

test('the React hook follows store updates', async () => {
  const observe = jest.fn();
  function Probe() {
    observe(useSubscriptionSheetState());
    return null;
  }
  let renderer: ReactTestRenderer | undefined;
  await act(() => {
    renderer = create(createElement(Probe));
  });
  try {
    expect(observe).toHaveBeenLastCalledWith(closed);

    await act(() => openSubscriptionSheet(request));
    expect(observe).toHaveBeenLastCalledWith({ open: true, request });

    await act(closeSubscriptionSheet);
    expect(observe).toHaveBeenLastCalledWith(closed);
  } finally {
    await act(() => renderer?.unmount());
  }
});
