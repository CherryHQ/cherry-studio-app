import { classifyAiFailureReason } from '../aiFailure';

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
});
