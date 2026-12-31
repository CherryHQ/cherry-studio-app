import {
  classifyAiFailure,
  classifyAiFailureReason,
  createModelPullFailure,
  readAiFailureClassificationSignal,
} from '../aiFailure';
import { createAiFailure } from '../createAiFailure';

describe('classifyAiFailureReason', () => {
  test('classifies CherryAI context length overflow wording as context_length', () => {
    expect(
      classifyAiFailureReason({
        message:
          "The input (586107 tokens) is longer than the model's context length (262144 tokens)",
      }),
    ).toBe('context_length');
  });

  test('classifies plain-text cloud_service_unavailable derived from CODE_REASONS', () => {
    expect(
      classifyAiFailureReason({
        message: 'upstream failed: cloud_service_unavailable',
      }),
    ).toBe('provider_unavailable');
  });

  test('classifies concurrency_limited code as provider_unavailable, not rate_limit', () => {
    expect(
      classifyAiFailureReason({
        code: 'concurrency_limited',
        message: 'RATE_LIMITED',
        statusCode: 429,
      }),
    ).toBe('provider_unavailable');
  });

  test('classifies channel-capacity wording as provider_unavailable, not rate_limit', () => {
    expect(
      classifyAiFailureReason({
        message: 'shared channel capacity exceeded; please retry shortly',
      }),
    ).toBe('provider_unavailable');
  });

  test('keeps plain too many requests 429 as rate_limit', () => {
    expect(
      classifyAiFailureReason({
        message: 'Too many requests',
        statusCode: 429,
      }),
    ).toBe('rate_limit');
  });

  test('allows an explicit channel limit in the provider message to refine a generic 429', () => {
    expect(
      classifyAiFailureReason({
        code: 'RATE_LIMITED',
        statusCode: 429,
        message: 'Too many requests',
        responseBody: JSON.stringify({ error: { message: 'Channel capacity exceeded' } }),
      }),
    ).toBe('provider_unavailable');
  });

  test('classifies the same plain-text 429 across the chat and catalog clients', () => {
    const input = {
      code: 'provider_error',
      message: '429 Channel capacity exceeded',
      retryable: false,
      context: { statusCode: 429 },
    };
    expect(createAiFailure(input).failure.reasonCode).toBe('provider_unavailable');
    expect(classifyAiFailureReason(input)).toBe('provider_unavailable');
    expect(
      createModelPullFailure({
        ...input,
        message: 'Too many requests',
        context: { ...input.context, responseBody: 'Channel capacity exceeded' },
      }),
    ).toEqual({ reasonCode: 'provider_unavailable' });
  });

  test.each([
    [{ message: 'Context window capacity exceeded' }, 'context_length'],
    [{ statusCode: 413, message: 'Capacity exceeded' }, 'payload_too_large'],
    [{ statusCode: 429, message: 'Capacity exceeded' }, 'rate_limit'],
    [{ statusCode: 429, message: 'Shared capacity is available' }, 'rate_limit'],
    [
      { statusCode: 429, message: 'Too many requests', responseBody: 'Channel is busy [REDACTED]' },
      'provider_unavailable',
    ],
    [
      {
        statusCode: 429,
        message: 'Too many requests',
        responseBody: '{"input":"Channel is busy"…',
      },
      'rate_limit',
    ],
    [{ statusCode: 429, message: '429 {"input":"Channel is busy"}' }, 'rate_limit'],
    [
      { statusCode: 429, message: '429: {"error":{"message":"Channel is busy"}}' },
      'provider_unavailable',
    ],
    [{ statusCode: 400, message: 'Invalid concurrency limit' }, 'unknown'],
    [{ code: 'QUOTA_EXHAUSTED', message: 'Channel is busy' }, 'quota'],
    [
      {
        statusCode: 429,
        message: 'Too many requests',
        responseBody: JSON.stringify({
          error: { message: 'Rate limit', input: 'Channel is busy' },
        }),
      },
      'rate_limit',
    ],
  ] as const)(
    'keeps specific failures and unrelated capacity mentions intact: %j',
    (facts, reason) => {
      expect(classifyAiFailureReason(facts)).toBe(reason);
    },
  );
});

describe('shared model request failure contract', () => {
  test.each([
    [403, { message: 'Forbidden', metadata: { quota_remaining: 100 } }, 'permission'],
    [403, { message: 'Forbidden', input: 'invalid_api_key cloud_quota_exhausted' }, 'permission'],
    [429, { message: 'Too many requests', input: 'image_too_large' }, 'rate_limit'],
    [429, { message: 'Too many requests', input: 'What is my billing quota?' }, 'rate_limit'],
    [403, { message: 'Insufficient quota', metadata: { quota_remaining: 0 } }, 'quota'],
    [403, { message: 'Forbidden', code: 'insufficient_quota' }, 'quota'],
    [403, { message: 'Forbidden', code: 'unsupported_country_region_territory' }, 'region'],
    [400, { message: 'Rejected', code: 'image_too_large' }, 'payload_too_large'],
  ] as const)(
    'uses only rejection evidence for HTTP %i with %j',
    (statusCode, error, reasonCode) => {
      const responseBody = JSON.stringify({ error });
      const input = {
        code: 'provider_error',
        message: error.message,
        retryable: false,
        context: { statusCode, responseBody },
      };
      expect(createAiFailure(input).failure).toMatchObject({
        reasonCode,
        context: { responseBody },
      });
      expect(classifyAiFailureReason(input)).toBe(reasonCode);
      expect(createModelPullFailure(input)).toEqual({ reasonCode });
      expect(classifyAiFailureReason({ message: `${statusCode}: ${responseBody}` })).toBe(
        reasonCode,
      );
    },
  );

  test.each([
    ['CONCURRENCY_LIMITED', undefined, 'provider_unavailable'],
    ['RATE_LIMITED', 'insufficient_quota', 'quota'],
    ['RATE_LIMITED', undefined, 'rate_limit'],
  ] as const)(
    'keeps %s and %s consistent for chat, probe and catalog',
    (code, nestedCode, reasonCode) => {
      const error = {
        code,
        message: 'Too many requests',
        origin: 'provider' as const,
        retryable: false,
        context: {
          statusCode: 429,
          ...(nestedCode && { responseBody: JSON.stringify({ error: { code: nestedCode } }) }),
        },
      };
      const chat = createAiFailure(error);
      expect(chat.failure).toMatchObject({
        reasonCode,
        source: { code },
        context: { statusCode: 429 },
      });
      expect(chat.retryable).toBe(false);
      expect(classifyAiFailureReason(error)).toBe(reasonCode);
      expect(createModelPullFailure(error)).toEqual({ reasonCode });
    },
  );
});

describe('classifyAiFailure', () => {
  test('distinguishes explicit quota codes from HTTP 402 and keyword matches', () => {
    expect(
      classifyAiFailure({
        code: 'insufficient_user_quota',
        message: 'Request failed',
        statusCode: 403,
      }),
    ).toEqual({ reason: 'quota', signal: 'code' });

    expect(
      classifyAiFailure({
        code: 'provider_error',
        message: 'Request failed',
        statusCode: 403,
        responseBody: JSON.stringify({
          error: { code: 'insufficient_user_quota', type: 'new_api_error' },
        }),
      }),
    ).toEqual({ reason: 'quota', signal: 'provider_code' });

    expect(
      classifyAiFailure({
        code: 'provider_error',
        message: 'Payment required',
        statusCode: 402,
      }),
    ).toEqual({ reason: 'quota', signal: 'status_code' });

    expect(
      classifyAiFailure({
        code: 'provider_error',
        message: 'upstream rejected',
        statusCode: 403,
        responseBody: JSON.stringify({
          error: { code: '403', type: 'upstream_error', message: 'model quota exceeded' },
        }),
      }),
    ).toEqual({ reason: 'quota', signal: 'keyword' });

    expect(
      classifyAiFailure({
        code: 'rate_limit_exceeded',
        message: 'Too many requests',
        statusCode: 429,
        responseBody: JSON.stringify({
          error: { type: 'rate_limit_exceeded', message: 'minute quota reached' },
        }),
      }),
    ).toEqual({ reason: 'quota', signal: 'keyword' });
  });

  test('reports closed signals across remaining branches', () => {
    expect(classifyAiFailure({ message: 'HTTP 429', statusCode: 429 })).toEqual({
      reason: 'rate_limit',
      signal: 'rate_limit',
    });
    expect(classifyAiFailure({ message: 'Forbidden', statusCode: 403 })).toEqual({
      reason: 'permission',
      signal: 'status_code',
    });
    expect(classifyAiFailure({ message: 'blocked', finishReason: 'content_filter' })).toEqual({
      reason: 'content_filter',
      signal: 'finish_reason',
    });
    expect(classifyAiFailure({ name: 'AI_JSONParseError', message: 'bad' })).toEqual({
      reason: 'parse',
      signal: 'error_name',
    });
    expect(
      classifyAiFailure({
        message: 'Bad request',
        statusCode: 400,
        responseBody: JSON.stringify({ error: { param: 'max_tokens', message: 'invalid' } }),
      }),
    ).toEqual({ reason: 'invalid_input', signal: 'provider_param' });
    expect(classifyAiFailure({ code: 'stream_disconnected', message: 'dropped' })).toEqual({
      reason: 'network',
      signal: 'fallback_code',
    });
    expect(classifyAiFailure({ message: 'unclassified' })).toEqual({
      reason: 'unknown',
      signal: 'unknown',
    });
  });

  test('accepts only closed classification signals', () => {
    expect(readAiFailureClassificationSignal('keyword')).toBe('keyword');
    expect(readAiFailureClassificationSignal('Bearer secret')).toBeUndefined();
    expect(readAiFailureClassificationSignal(42)).toBeUndefined();
  });
});
