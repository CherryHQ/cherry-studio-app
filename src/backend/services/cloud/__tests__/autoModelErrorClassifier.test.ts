import { HttpError } from '@/backend/services/http';
import { CloudAccessError } from '@/shared/contracts/cloud';

import { classifyAutoFallbackError } from '../autoModelErrorClassifier';
import { CloudGatewayRequestError } from '../cloudGatewayError';

describe('autoModelErrorClassifier', () => {
  test.each([
    'IDEMPOTENCY_KEY_CONFLICT',
    'REQUEST_ALREADY_COMPLETED',
    'REQUEST_CANCELLED',
    'REQUEST_OUTCOME_UNKNOWN',
    'REQUEST_IN_PROGRESS',
    'INTERNAL_ERROR',
    'INVALID_REQUEST',
    'CLIENT_UPGRADE_REQUIRED',
    'FUTURE_GATEWAY_FAILURE',
  ])('does not treat Cherry %s as upstream failure', (code) => {
    expect(classifyAutoFallbackError(new CloudGatewayRequestError(500, code)).category).toBeNull();
    expect(
      classifyAutoFallbackError({
        status: 500,
        code: 'runtime_error',
        body: JSON.stringify({ type: 'error', error: { code }, request_id: 'req-1' }),
      }).category,
    ).toBeNull();
  });

  test('classifies Cherry gateway error codes before HTTP status', () => {
    expect(
      classifyAutoFallbackError(new CloudGatewayRequestError(502, 'UPSTREAM_UNAVAILABLE')),
    ).toEqual({
      category: 'upstream_unavailable',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: false,
    });
    expect(
      classifyAutoFallbackError(new CloudGatewayRequestError(503, 'CLOUD_SERVICE_UNAVAILABLE')),
    ).toEqual({
      category: 'upstream_unavailable',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: false,
    });
    expect(classifyAutoFallbackError(new CloudGatewayRequestError(429, 'RATE_LIMITED'))).toEqual({
      category: 'rate_limited',
      isGlobalRateLimit: true,
      shouldRefreshPolicy: false,
    });
    expect(
      classifyAutoFallbackError(
        new CloudGatewayRequestError(429, 'RATE_LIMITED', undefined, undefined, true),
      ),
    ).toEqual({
      category: 'rate_limited',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: false,
    });
    expect(
      classifyAutoFallbackError(new CloudGatewayRequestError(429, 'CONCURRENCY_LIMITED')),
    ).toEqual({
      category: 'rate_limited',
      isGlobalRateLimit: true,
      shouldRefreshPolicy: false,
    });
    expect(
      classifyAutoFallbackError(
        Object.assign(new Error('Stream idle timeout'), {
          name: 'TimeoutError',
          code: 'stream_idle_timeout',
        }),
      ),
    ).toEqual({
      category: 'timeout',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: false,
    });
    expect(classifyAutoFallbackError(new CloudGatewayRequestError(429, 'QUOTA_EXHAUSTED'))).toEqual(
      {
        category: 'quota_exhausted',
        isGlobalRateLimit: false,
        shouldRefreshPolicy: false,
      },
    );
    expect(
      classifyAutoFallbackError(new CloudGatewayRequestError(404, 'MODEL_UNAVAILABLE')),
    ).toEqual({
      category: 'model_unavailable',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: true,
    });
  });

  test('classifies timeouts, upstream 5xx, and retry-after on raw HttpError', () => {
    expect(
      classifyAutoFallbackError(
        Object.assign(new Error('Cloud response headers timed out'), {
          name: 'TimeoutError',
          code: 'cloud_response_headers_timeout',
        }),
      ),
    ).toEqual({
      category: 'timeout',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: false,
    });

    expect(
      classifyAutoFallbackError(new HttpError('gateway timeout', { kind: 'http', status: 504 })),
    ).toEqual({
      category: 'timeout',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: false,
    });

    expect(
      classifyAutoFallbackError(new HttpError('bad gateway', { kind: 'http', status: 502 })),
    ).toEqual({
      category: 'upstream_unavailable',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: false,
    });

    expect(
      classifyAutoFallbackError(new HttpError('overloaded', { kind: 'http', status: 529 })),
    ).toEqual({
      category: 'upstream_unavailable',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: false,
    });

    expect(
      classifyAutoFallbackError(
        new HttpError('too many requests', { kind: 'http', status: 429, retryAfter: '12' }),
      ),
    ).toEqual({
      category: 'rate_limited',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: false,
      retryAfterMs: 12_000,
    });
  });

  test('stops fallback on 400, 401, 403, 409, 426, CloudAccessError, and abort', () => {
    for (const status of [400, 401, 403, 409, 426]) {
      expect(
        classifyAutoFallbackError(new HttpError('stop', { kind: 'http', status })).category,
      ).toBeNull();
    }
    expect(
      classifyAutoFallbackError(new CloudGatewayRequestError(403, 'MODEL_UNAVAILABLE')).category,
    ).toBeNull();
    expect(
      classifyAutoFallbackError(new CloudGatewayRequestError(400, 'UPSTREAM_UNAVAILABLE')).category,
    ).toBeNull();
    expect(
      classifyAutoFallbackError(new CloudGatewayRequestError(409, 'REQUEST_REPLAYED')).category,
    ).toBeNull();
    expect(
      classifyAutoFallbackError(new CloudGatewayRequestError(403, 'AMD_ACTIVATION_REQUIRED'))
        .category,
    ).toBeNull();
    expect(classifyAutoFallbackError(new CloudAccessError('reauth_required')).category).toBeNull();
    expect(
      classifyAutoFallbackError(new CloudGatewayRequestError(502, 'UPSTREAM_UNAVAILABLE'), true)
        .category,
    ).toBeNull();
  });

  test('decodes Pi stream error diagnostics', () => {
    const streamErrorMessage = {
      stopReason: 'error',
      errorMessage: 'upstream failed',
      diagnostics: [
        {
          type: 'provider_response_failure',
          error: { name: 'Error', message: 'fail', code: 'MODEL_UNAVAILABLE' },
          details: { status: 404 },
        },
      ],
    };
    expect(classifyAutoFallbackError(streamErrorMessage)).toEqual({
      category: 'model_unavailable',
      isGlobalRateLimit: false,
      shouldRefreshPolicy: true,
    });
  });
});
