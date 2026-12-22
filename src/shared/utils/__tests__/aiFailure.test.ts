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
});
