import { createUniqueModelId, ModelSchema, type Model } from '@shared/data/types/model';

import { deriveModelGroupName, isDeepSeekModel } from '../model';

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

test('keeps legacy web-search capabilities in saved Mobile models', () => {
  const saved = createModel('legacy', { capabilities: ['web-search'] });
  expect(ModelSchema.parse(saved).capabilities).toEqual(['web-search']);
});
