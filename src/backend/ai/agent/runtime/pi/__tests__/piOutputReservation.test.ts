import {
  clampAnthropicManualThinkingPayload,
  DEFAULT_ANTHROPIC_MAX_OUTPUT_TOKENS,
  DEFAULT_PI_OUTPUT_RESERVATION_TOKENS,
  fitPiOutputTokensToContext,
  resolvePiConversationOutputBudget,
  resolvePiOutputPolicy,
} from '../piOutputReservation';

test('defines the default request reservation and Anthropic protocol fallback', () => {
  expect(DEFAULT_PI_OUTPUT_RESERVATION_TOKENS).toBe(65_536);
  expect(DEFAULT_ANTHROPIC_MAX_OUTPUT_TOKENS).toBe(32_000);
});

test('computes local compaction headroom independently from wire output limits', () => {
  expect(resolvePiConversationOutputBudget(128_000, 128_000)).toBe(32_000);
  expect(resolvePiConversationOutputBudget(128_000, 1_000_000)).toBe(65_536);
  expect(resolvePiConversationOutputBudget(8_192, 128_000)).toBe(8_192);
});

describe('resolvePiOutputPolicy', () => {
  test.each([
    'openai-completions',
    'openai-responses',
    'azure-openai-responses',
    'openai-codex-responses',
    'google-generative-ai',
    'google-vertex',
  ] as const)('omits output limit on %s when model capability is unknown', (api) => {
    expect(resolvePiOutputPolicy({ api, maxOutputTokensSource: 'unknown' })).toEqual({
      mode: 'omit',
    });
  });

  test('uses 32,000 protocol fallback on Anthropic when model capability is unknown', () => {
    expect(
      resolvePiOutputPolicy({ api: 'anthropic-messages', maxOutputTokensSource: 'unknown' }),
    ).toEqual({
      mode: 'limit',
      maxTokens: 32_000,
      source: 'anthropic-fallback',
    });
  });

  test.each([
    [1_048_576, 1_048_576, 65_536, 'reservation'],
    [1_048_576, 500_000, 65_536, 'reservation'],
    [127_999, 128_000, 127_999, 'catalog'],
    [65_536, 65_536, 65_536, 'catalog'],
    [8_192, 8_192, 8_192, 'catalog'],
  ] as const)(
    'resolves a catalog cap of %i in a %i-token window',
    (configuredMaxOutputTokens, configuredContextWindow, maxTokens, source) => {
      expect(
        resolvePiOutputPolicy({
          api: 'openai-completions',
          configuredMaxOutputTokens,
          configuredContextWindow,
          maxOutputTokensSource: 'catalog',
        }),
      ).toEqual({ mode: 'limit', maxTokens, source });
    },
  );

  test.each([undefined, 0, -1, NaN, Infinity, -Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'ignores an unusable window, model cap or request of %s',
    (invalid) => {
      expect(
        resolvePiOutputPolicy({
          api: 'openai-completions',
          configuredContextWindow: invalid,
          configuredMaxOutputTokens: 128_000,
          maxOutputTokensSource: 'catalog',
          requestedMaxTokens: invalid,
        }),
      ).toEqual({ mode: 'limit', maxTokens: 128_000, source: 'catalog' });

      expect(
        resolvePiOutputPolicy({
          api: 'openai-completions',
          configuredContextWindow: 8_192,
          configuredMaxOutputTokens: invalid,
        }),
      ).toEqual({ mode: 'omit' });
    },
  );

  test('preserves explicit request budgets without clamping to unknown defaults', () => {
    expect(
      resolvePiOutputPolicy({
        api: 'openai-completions',
        maxOutputTokensSource: 'unknown',
        requestedMaxTokens: 16_384,
      }),
    ).toEqual({ mode: 'limit', maxTokens: 16_384, source: 'request' });

    expect(
      resolvePiOutputPolicy({
        api: 'openai-completions',
        configuredMaxOutputTokens: 8_192,
        maxOutputTokensSource: 'configured',
        requestedMaxTokens: 16_384,
      }),
    ).toEqual({ mode: 'limit', maxTokens: 8_192, source: 'request' });
  });

  test('honors full configured and direct catalog caps without quarter-window truncation', () => {
    expect(
      resolvePiOutputPolicy({
        api: 'openai-completions',
        configuredContextWindow: 128_000,
        configuredMaxOutputTokens: 64_000,
        maxOutputTokensSource: 'configured',
      }),
    ).toEqual({ mode: 'limit', maxTokens: 64_000, source: 'configured' });

    expect(
      resolvePiOutputPolicy({
        api: 'openai-responses',
        configuredContextWindow: 1_000_000,
        configuredMaxOutputTokens: 128_000,
        maxOutputTokensSource: 'catalog',
      }),
    ).toEqual({ mode: 'limit', maxTokens: 128_000, source: 'catalog' });

    expect(
      resolvePiOutputPolicy({
        api: 'openai-completions',
        configuredContextWindow: 128_000,
        configuredMaxOutputTokens: 8_192,
        maxOutputTokensSource: 'configured',
      }),
    ).toEqual({ mode: 'limit', maxTokens: 8_192, source: 'configured' });
  });

  test('bounds OpenRouter catalog caps to 65,536 while honoring explicit user overrides', () => {
    expect(
      resolvePiOutputPolicy({
        api: 'openai-completions',
        configuredContextWindow: 1_048_576,
        configuredMaxOutputTokens: 524_288,
        maxOutputTokensSource: 'catalog',
        isOpenRouter: true,
      }),
    ).toEqual({ mode: 'limit', maxTokens: 65_536, source: 'reservation' });

    expect(
      resolvePiOutputPolicy({
        api: 'openai-completions',
        configuredContextWindow: 1_048_576,
        configuredMaxOutputTokens: 1_048_576,
        maxOutputTokensSource: 'catalog',
        isOpenRouter: true,
      }),
    ).toEqual({ mode: 'limit', maxTokens: 65_536, source: 'reservation' });

    expect(
      resolvePiOutputPolicy({
        api: 'openai-completions',
        configuredContextWindow: 1_048_576,
        configuredMaxOutputTokens: 200_000,
        maxOutputTokensSource: 'configured',
        isOpenRouter: true,
      }),
    ).toEqual({ mode: 'limit', maxTokens: 200_000, source: 'configured' });
  });
});

describe('fitPiOutputTokensToContext', () => {
  test('never clamps when real context window is unknown', () => {
    expect(
      fitPiOutputTokensToContext({
        targetMaxTokens: 32_000,
        configuredContextWindow: undefined,
        estimatedInputTokens: 250_000,
      }),
    ).toEqual({ status: 'ok', maxTokens: 32_000, clamped: false });
  });

  test('uses proportional safety margin for small context windows', () => {
    expect(
      fitPiOutputTokensToContext({
        targetMaxTokens: 2_048,
        configuredContextWindow: 4_096,
        estimatedInputTokens: 100,
      }),
    ).toEqual({ status: 'ok', maxTokens: 2_048, clamped: false });

    expect(
      fitPiOutputTokensToContext({
        targetMaxTokens: 4_096,
        configuredContextWindow: 8_192,
        estimatedInputTokens: 4_000,
      }),
    ).toEqual({ status: 'ok', maxTokens: 3_168, clamped: true });
  });

  test('reports insufficient_context instead of silently clamping to tiny output budgets', () => {
    expect(
      fitPiOutputTokensToContext({
        targetMaxTokens: 32_000,
        configuredContextWindow: 128_000,
        estimatedInputTokens: 123_900,
      }),
    ).toMatchObject({
      status: 'insufficient_context',
      available: 4,
      minimumRequired: 1_024,
    });
  });
});

describe('clampAnthropicManualThinkingPayload', () => {
  test('clamps manual thinking budget to leave 1,024 answer tokens and omits impossible budgets', () => {
    expect(
      clampAnthropicManualThinkingPayload(
        { max_tokens: 4_096, thinking: { type: 'enabled', budget_tokens: 4_000 } },
        4_096,
      ),
    ).toEqual({ max_tokens: 4_096, thinking: { type: 'enabled', budget_tokens: 3_072 } });

    expect(
      clampAnthropicManualThinkingPayload(
        { max_tokens: 1_536, thinking: { type: 'enabled', budget_tokens: 1_024 } },
        1_536,
      ),
    ).toEqual({ max_tokens: 1_536 });

    const adaptive = { max_tokens: 4_096, thinking: { type: 'adaptive', display: 'summarized' } };
    expect(clampAnthropicManualThinkingPayload(adaptive, 4_096)).toBe(adaptive);
  });
});
