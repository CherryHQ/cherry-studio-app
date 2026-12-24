import {
  cloudRetryDeadline,
  cloudSessionIssue,
  decodeCloudControlPlaneError,
  readCloudGatewayCode,
} from '../cloudGatewayError';

const NOW = Date.parse('2026-01-01T00:00:00Z');

test('maps a closed account to the terminal account issue', () => {
  const code = readCloudGatewayCode({ error: { code: 'ACCOUNT_CLOSED' } });
  expect(code).toBe('ACCOUNT_CLOSED');
  expect(cloudSessionIssue(401, code)).toBe('account_disabled');
});

test('billing codes and safe details are decoded with header precedence for the control plane only', () => {
  const data = {
    code: 'STORE_PURCHASE_NOT_VERIFIED',
    request_id: 'body-request',
    purchase_id: 'purchase-1',
    error: {
      code: 'PAYMENT_METHOD_UNAVAILABLE',
      reason: 'region_unavailable',
      purchase_reference: 'secret',
    },
    alipay_launch_link: 'https://checkout.example.com/?app_checkout=secret',
  };
  expect(
    decodeCloudControlPlaneError({
      status: 404,
      data,
      headers: {
        'cherry-error-code': ' STORE_PROVIDER_UNAVAILABLE ',
        'x-request-id': 'header-request',
      },
    }),
  ).toEqual({
    code: 'STORE_PROVIDER_UNAVAILABLE',
    requestId: 'header-request',
    message: 'Cloud request failed (404)',
    details: { reason: 'region_unavailable', purchase_id: 'purchase-1' },
  });
  expect(readCloudGatewayCode(data)).toBeUndefined();
  expect(readCloudGatewayCode({ error: { code: 'SESSION_EXPIRED' } })).toBe('SESSION_EXPIRED');
});

test('falls back to safe body fields and omits URLs, credential-like strings and oversized details', () => {
  const error = {
    code: 'SESSION_EXPIRED',
    request_id: 'body-request',
    reason: 'https://pay.example.com/?app_checkout=secret',
    purchase_id: 'x'.repeat(200),
    account_token: 'secret',
  };
  expect(
    decodeCloudControlPlaneError({
      status: 401,
      data: { error },
      headers: { 'cherry-error-code': ' ' },
    }),
  ).toEqual({
    code: 'SESSION_EXPIRED',
    requestId: 'body-request',
    message: 'Cloud request failed (401)',
  });
  expect(
    decodeCloudControlPlaneError({
      status: 401,
      data: { reason: 'Bearer secret', purchase_id: 4 },
      headers: { 'request-id': 'proxy-request' },
    }),
  ).toMatchObject({ requestId: 'proxy-request' });
  expect(
    decodeCloudControlPlaneError({
      status: 409,
      data: {
        error: {
          code: 'ALIPAY_PURCHASE_CONFLICT',
          reason: 'wechat_subscription',
          pending_purchase: { id: 'wx-123', method: 'wechat_app' },
        },
      },
      headers: {},
    }),
  ).toEqual({
    code: 'ALIPAY_PURCHASE_CONFLICT',
    requestId: undefined,
    message: 'Cloud request failed (409)',
    details: {
      reason: 'wechat_subscription',
      pending_purchase: { id: 'wx-123', method: 'wechat_app' },
    },
  });
  expect(
    decodeCloudControlPlaneError({
      status: 409,
      data: {
        error: {
          code: 'ALIPAY_PURCHASE_CONFLICT',
          pending_purchase: { id: 'https://pay.example.com/secret', method: 'wechat_app' },
        },
      },
      headers: {},
    }),
  ).toEqual({
    code: 'ALIPAY_PURCHASE_CONFLICT',
    requestId: undefined,
    message: 'Cloud request failed (409)',
  });
});

test.each([null, undefined, '', '   ', 'invalid', '-1', '+1', '1.5', '1e2', '9'.repeat(400)])(
  'uses a thirty-second cooldown for an absent or invalid Retry-After: %j',
  (retryAfter) => {
    expect(cloudRetryDeadline(retryAfter, NOW)).toBe(NOW + 30_000);
  },
);

test.each([
  ['45', NOW + 45_000],
  [' 45 ', NOW + 45_000],
  ['Thu, 01 Jan 2026 00:01:00 GMT', NOW + 60_000],
  ['0', NOW],
  ['Wed, 31 Dec 2025 23:59:00 GMT', NOW],
] as const)('preserves a valid server Retry-After: %s', (retryAfter, deadline) => {
  expect(cloudRetryDeadline(retryAfter, NOW)).toBe(deadline);
});

test.each(['86400', '99999999', 'Fri, 31 Dec 2099 23:59:59 GMT'])(
  'caps an oversized server Retry-After at 15 minutes: %s',
  (retryAfter) => {
    expect(cloudRetryDeadline(retryAfter, NOW)).toBe(NOW + 15 * 60_000);
  },
);
