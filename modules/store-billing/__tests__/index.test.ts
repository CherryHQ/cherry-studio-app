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

test.each([
  null,
  { ...native, apiVersion: 2 },
  ...Object.keys(native).map((key) => ({ ...native, [key]: undefined })),
])('rejects missing or incompatible native contracts', (value) => {
  jest.mocked(requireOptionalNativeModule).mockReturnValue(value);
  expect(getNativeStoreBilling()).toBeNull();
});
