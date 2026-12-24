import { requireOptionalNativeModule } from 'expo';

import { getNativeWechatPay } from '../index';

jest.mock('expo', () => ({ requireOptionalNativeModule: jest.fn() }));

const native = {
  apiVersion: 1,
  isWechatInstalled: jest.fn(),
  launchMiniProgram: jest.fn(),
};

test('uses the complete versioned WechatPay contract', () => {
  jest.mocked(requireOptionalNativeModule).mockReturnValue(native);
  expect(getNativeWechatPay()).toBe(native);
  expect(requireOptionalNativeModule).toHaveBeenCalledWith('WechatPay');
});

test.each([
  null,
  { ...native, apiVersion: 2 },
  ...Object.keys(native).map((key) => ({ ...native, [key]: undefined })),
])('rejects missing or incompatible native contracts', (value) => {
  jest.mocked(requireOptionalNativeModule).mockReturnValue(value);
  expect(getNativeWechatPay()).toBeNull();
});
