import { createMMKV } from 'react-native-mmkv';

import {
  clearPendingAlipayPurchase,
  readPendingAlipayPurchase,
  resetAlipayPendingPurchaseStoreForTests,
  writePendingAlipayPurchase,
} from '../alipayPendingPurchaseStore';

const mockValues = new Map<string, string>();
jest.mock('react-native-mmkv', () => ({
  createMMKV: jest.fn(() => ({
    getString: (key: string) => mockValues.get(key),
    set: (key: string, value: string) => mockValues.set(key, value),
    remove: (key: string) => mockValues.delete(key),
    clearAll: () => mockValues.clear(),
  })),
}));

const scope = { apiOrigin: 'https://cloud.example', accountId: 'a' };
const otherAccount = { ...scope, accountId: 'b' };
const otherOrigin = { ...scope, apiOrigin: 'https://cloud-other.example' };
const record = { purchaseId: 'purchase', planId: 'plan', flowId: 'flow', updatedAt: 42 };

afterEach(() => {
  resetAlipayPendingPurchaseStoreForTests();
  jest.clearAllMocks();
});

test('lazily stores only the scoped recovery metadata', () => {
  expect(createMMKV).not.toHaveBeenCalled();
  const payload = {
    ...record,
    alipay_launch_link: 'alipays://fixture',
    account_token: 'fixture',
    token: 'fixture',
  };
  writePendingAlipayPurchase(scope, payload);
  expect(createMMKV).toHaveBeenCalledWith({ id: 'cherry-cloud-alipay-pending' });
  expect(mockValues.get(JSON.stringify([scope.apiOrigin, scope.accountId]))).toBe(
    JSON.stringify(record),
  );
  expect(readPendingAlipayPurchase(scope)).toEqual(record);
  expect(readPendingAlipayPurchase(otherAccount)).toBeUndefined();
  expect(readPendingAlipayPurchase(otherOrigin)).toBeUndefined();
});

test('clears only the specified origin and account and ignores corrupt records', () => {
  for (const key of [scope, otherAccount, otherOrigin]) writePendingAlipayPurchase(key, record);
  clearPendingAlipayPurchase(scope);
  expect(readPendingAlipayPurchase(scope)).toBeUndefined();
  expect(readPendingAlipayPurchase(otherAccount)).toEqual(record);
  expect(readPendingAlipayPurchase(otherOrigin)).toEqual(record);
  mockValues.set(JSON.stringify([scope.apiOrigin, scope.accountId]), '{corrupt');
  expect(readPendingAlipayPurchase(scope)).toBeUndefined();
});

test('uses scoped in-memory storage when MMKV cannot initialize', () => {
  jest.mocked(createMMKV).mockImplementationOnce(() => {
    throw new Error('Native module unavailable');
  });
  writePendingAlipayPurchase(scope, record);
  expect(readPendingAlipayPurchase(scope)).toEqual(record);
  expect(readPendingAlipayPurchase(otherOrigin)).toBeUndefined();
  expect(mockValues.size).toBe(0);
  clearPendingAlipayPurchase(scope);
  expect(readPendingAlipayPurchase(scope)).toBeUndefined();
  expect(createMMKV).toHaveBeenCalledTimes(1);
});
