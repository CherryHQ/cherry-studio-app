import { requireOptionalNativeModule } from 'expo';

import { getNativeStoreBilling } from '../index';

jest.mock('expo', () => ({ requireOptionalNativeModule: jest.fn() }));

const native = {
  apiVersion: 1,
  getProducts: jest.fn(),
  purchase: jest.fn(),
  finishTransaction: jest.fn(),
  getCurrentEntitlements: jest.fn(),
  syncAppStore: jest.fn(),
  addListener: jest.fn(),
};

test('uses the complete versioned StoreBilling contract', () => {
  jest.mocked(requireOptionalNativeModule).mockReturnValue(native);
  expect(getNativeStoreBilling()).toBe(native);
  expect(requireOptionalNativeModule).toHaveBeenCalledWith('StoreBilling');
});

test('preserves optional native store subscription management on the v1 contract', () => {
  const extended = {
    ...native,
    showManageSubscriptions: jest.fn(),
  };
  jest.mocked(requireOptionalNativeModule).mockReturnValue(extended);
  expect(getNativeStoreBilling()).toBe(extended);
});

test.each([
  null,
  { ...native, apiVersion: 2 },
  ...Object.keys(native).map((key) => ({ ...native, [key]: undefined })),
])('rejects missing or incompatible native contracts', (value) => {
  jest.mocked(requireOptionalNativeModule).mockReturnValue(value);
  expect(getNativeStoreBilling()).toBeNull();
});
