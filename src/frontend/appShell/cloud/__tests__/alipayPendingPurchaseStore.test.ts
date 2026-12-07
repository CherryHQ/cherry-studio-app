import { createMMKV } from 'react-native-mmkv';

import {
  clearMatchingPendingAlipayPurchase,
  clearPendingAlipayPurchase,
  readPendingAlipayPurchase,
  resetAlipayPendingPurchaseStoreForTests,
  writePendingAlipayPurchase,
} from '../alipayPendingPurchaseStore';

const mockValues = new Map<string, string>();
jest.mock('react-native-mmkv', () => ({
  createMMKV: jest.fn(() => ({
    getString: (key: string) => mockValues.get(key),
    getAllKeys: () => Array.from(mockValues.keys()),
    set: (key: string, value: string) => mockValues.set(key, value),
    remove: (key: string) => mockValues.delete(key),
    clearAll: () => mockValues.clear(),
  })),
}));

const scope = { apiOrigin: 'https://cloud.example', accountId: 'a' };
const otherAccount = { ...scope, accountId: 'b' };
const otherOrigin = { ...scope, apiOrigin: 'https://cloud-other.example' };
const plusScope = { ...scope, planId: 'plus' };
const proScope = { ...scope, planId: 'pro' };
const record = { purchaseId: 'purchase', planId: 'plus', flowId: 'flow', updatedAt: 42 };

afterEach(() => {
  resetAlipayPendingPurchaseStoreForTests();
  jest.clearAllMocks();
});

test('lazily stores only the scoped recovery metadata', () => {
  expect(createMMKV).not.toHaveBeenCalled();
  const payload = {
    ...record,
    planId: 'pro',
    alipay_launch_link: 'alipays://fixture',
    account_token: 'fixture',
    token: 'fixture',
  };
  writePendingAlipayPurchase(plusScope, payload);
  expect(createMMKV).toHaveBeenCalledWith({ id: 'cherry-cloud-alipay-pending' });
  expect(mockValues.get(JSON.stringify([scope.apiOrigin, scope.accountId, 'plus']))).toBe(
    JSON.stringify(record),
  );
  expect(readPendingAlipayPurchase(plusScope)).toEqual(record);
  expect(readPendingAlipayPurchase(otherAccount)).toBeUndefined();
  expect(readPendingAlipayPurchase(otherOrigin)).toBeUndefined();
});

test('clears only the specified origin and account and ignores corrupt records', () => {
  for (const key of [scope, otherAccount, otherOrigin]) writePendingAlipayPurchase(key, record);
  clearPendingAlipayPurchase(plusScope);
  expect(readPendingAlipayPurchase(scope)).toBeUndefined();
  expect(readPendingAlipayPurchase(otherAccount)).toEqual(record);
  expect(readPendingAlipayPurchase(otherOrigin)).toEqual(record);
  mockValues.set(JSON.stringify([scope.apiOrigin, scope.accountId, 'plus']), '{corrupt');
  expect(readPendingAlipayPurchase(plusScope)).toBeUndefined();
});

test('keeps orders independent and reads the most recent valid order without a plan', () => {
  writePendingAlipayPurchase(scope, record);
  const pro = { purchaseId: 'order-pro', planId: 'pro', updatedAt: 50 };
  writePendingAlipayPurchase(proScope, pro);
  writePendingAlipayPurchase(otherAccount, { ...record, updatedAt: 60 });
  mockValues.set(JSON.stringify([scope.apiOrigin, scope.accountId, 'invalid']), '{}');
  mockValues.set('malformed', JSON.stringify({ ...record, updatedAt: 70 }));

  expect(readPendingAlipayPurchase(plusScope)).toEqual(record);
  expect(readPendingAlipayPurchase(proScope)).toEqual(pro);
  expect(readPendingAlipayPurchase({ ...scope, planId: 'missing' })).toBeUndefined();
  expect(readPendingAlipayPurchase(scope)).toEqual(pro);

  clearPendingAlipayPurchase(proScope);
  expect(readPendingAlipayPurchase(proScope)).toBeUndefined();
  expect(readPendingAlipayPurchase({ ...scope, planId: '' })).toEqual(record);
});

test('prefers an exact legacy record only for unscoped reads and clears only matching IDs', () => {
  writePendingAlipayPurchase(plusScope, record);
  const legacyKey = JSON.stringify([scope.apiOrigin, scope.accountId]);
  const legacy = { purchaseId: 'legacy-order', updatedAt: 1 };
  writePendingAlipayPurchase(scope, legacy);

  expect(readPendingAlipayPurchase(scope)).toEqual(legacy);
  expect(readPendingAlipayPurchase(proScope)).toBeUndefined();
  clearMatchingPendingAlipayPurchase(scope, record.purchaseId);
  expect(mockValues.has(legacyKey)).toBe(true);
  clearMatchingPendingAlipayPurchase(scope, legacy.purchaseId);
  expect(mockValues.has(legacyKey)).toBe(false);
  expect(readPendingAlipayPurchase(scope)).toEqual(record);
});

test('uses scoped in-memory storage when MMKV cannot initialize', () => {
  jest.mocked(createMMKV).mockImplementationOnce(() => {
    throw new Error('Native module unavailable');
  });
  writePendingAlipayPurchase(scope, record);
  expect(readPendingAlipayPurchase(scope)).toEqual(record);
  expect(readPendingAlipayPurchase(otherOrigin)).toBeUndefined();
  expect(mockValues.size).toBe(0);
  clearPendingAlipayPurchase(plusScope);
  expect(readPendingAlipayPurchase(scope)).toBeUndefined();
  expect(createMMKV).toHaveBeenCalledTimes(1);
});
