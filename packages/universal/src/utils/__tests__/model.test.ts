import {
  createUniqueModelId,
  ENDPOINT_TYPE,
  ModelSchema,
  type Model,
} from '@shared/data/types/model';

import {
  deriveModelGroupName,
  isClaudeFixedSamplingModel,
  isDeepSeekModel,
  isGemini4Model,
  isGeminiModel,
  isMaxTemperatureOneModel,
  isQwenModel,
  isSupportTemperatureModel,
  isSupportTopPModel,
  supportsVertexImageEndpoint,
} from '../model';

describe('supportsVertexImageEndpoint', () => {
  const google = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
  const anthropic = ENDPOINT_TYPE.ANTHROPIC_MESSAGES;

  test.each([
    [google, {}, true],
    [google, { [google]: { adapterFamily: 'anthropic' } }, false],
    [anthropic, { [google]: { adapterFamily: 'google-vertex' } }, false],
    [undefined, {}, false],
  ] as const)(
    'checks endpoint %s with config %o and an Anthropic default',
    (endpoint, endpointConfigs, expected) => {
      expect(
        supportsVertexImageEndpoint({ defaultChatEndpoint: anthropic, endpointConfigs }, endpoint),
      ).toBe(expected);
    },
  );
});

describe('deriveModelGroupName', () => {
  test.each([
    ['openai/gpt-4o', 'openai'],
    ['deepseek-v4-pro', 'deepseek'],
    ['gpt-5.6-sol', 'gpt'],
    ['codex-auto-review', 'codex'],
    ['hy3', undefined],
    ['  ', undefined],
  ])('derives %s as %s', (modelId, expected) => {
    expect(deriveModelGroupName(modelId)).toBe(expected);
  });
});

describe('DeepSeek model detection', () => {
  test('recognizes model ids, providers, and display names', () => {
    expect(isDeepSeekModel(createModel('deepseek-v3'))).toBe(true);
    expect(isDeepSeekModel(createModel('custom-v3', { providerId: 'deepseek' }))).toBe(true);
    expect(isDeepSeekModel(createModel('custom-v3', { name: 'DeepSeek V3' }))).toBe(true);
  });

  test('rejects missing and unrelated models', () => {
    expect(isDeepSeekModel(undefined)).toBe(false);
    expect(isDeepSeekModel(createModel('gpt-4o'))).toBe(false);
  });
});

function createModel(modelId: string, patch: Partial<Model> = {}): Model {
  const providerId = patch.providerId ?? 'provider';

  return {
    capabilities: [],
    id: createUniqueModelId(providerId, modelId),
    isDeprecated: false,
    isEnabled: true,
    isHidden: false,
    modelId,
    name: modelId,
    providerId,
    supportsStreaming: true,
    ...patch,
  };
}

describe('sampling support', () => {
  const range = { min: 0.2, max: 0.8 };
  const support = {
    temperature: { supported: true, range },
    topP: { supported: true, range },
    topK: { supported: true, range: { min: 1, max: 16 } },
    frequencyPenalty: false,
    presencePenalty: false,
    maxTokens: true,
    stopSequences: true,
    systemMessage: true,
  };

  test('reads and preserves runtime ranges without requiring legacy flat bounds', () => {
    const model = ModelSchema.parse(createModel('unclassified', { parameterSupport: support }));
    expect(model.parameterSupport).toEqual(support);
    expect(isMaxTemperatureOneModel(model)).toBe(true);
    expect(
      isMaxTemperatureOneModel(
        createModel('claude-sonnet-4', {
          parameterSupport: {
            ...support,
            temperature: { supported: true, range: { min: 0, max: 2 } },
          },
        }),
      ),
    ).toBe(false);
  });

  test('prefers persistent range and flat bounds over runtime support', () => {
    const model = ModelSchema.parse(
      createModel('unclassified', {
        parameterSupport: support,
        parameters: { temperature: { supported: true, max: 2 } },
      }),
    );
    expect(isMaxTemperatureOneModel(model)).toBe(false);
    model.parameters!.temperature!.range = range;
    expect(isMaxTemperatureOneModel(model)).toBe(true);
  });

  test.each([
    'claude-sonnet-5-5',
    'claude-fable-5',
    'claude-mythos-preview[1m]',
    'us.anthropic.claude-opus-4-7',
    'global.anthropic.claude-opus-4-7[1m]',
    'anthropic/anthropic.claude-opus-4.8@20260302[custom]',
    'claude-opus-4-9-20260801',
    'claude-opus-4.12:route',
  ])('recognizes fixed sampling for %s', (modelId) => {
    expect(isClaudeFixedSamplingModel(createModel(modelId))).toBe(true);
  });

  test('identifies Gemini 4 and Qwen by their normalized API model IDs', () => {
    const gemini = createModel('custom', { apiModelId: 'Google/Gemini-4-Neon' });
    expect(isGeminiModel(gemini)).toBe(true);
    expect(isGemini4Model(gemini)).toBe(true);
    expect(isSupportTemperatureModel(gemini)).toBe(false);
    expect(isSupportTopPModel(gemini)).toBe(false);
    expect(isGemini4Model(createModel('gemini-40'))).toBe(false);
    expect(isClaudeFixedSamplingModel(createModel('claude-sonnet-4-9'))).toBe(false);
    expect(isQwenModel(createModel('qwen/qwen3-max'))).toBe(true);
  });

  test('honors disabled sampling in either model metadata field', () => {
    const model = createModel('unclassified', {
      parameters: { temperature: { supported: true }, topP: { supported: false } },
      parameterSupport: { ...support, temperature: { supported: false } },
    });
    expect(isSupportTemperatureModel(model)).toBe(false);
    expect(isSupportTopPModel(model)).toBe(false);
  });
});

test('keeps legacy web-search capabilities in saved Mobile models', () => {
  const saved = createModel('legacy', { capabilities: ['web-search'] });
  expect(ModelSchema.parse(saved).capabilities).toEqual(['web-search']);
});
