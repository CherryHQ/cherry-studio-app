import { MODEL_CAPABILITY, createUniqueModelId, type Model } from '@/shared/data/types/model';

import {
  getModelPickerBadges,
  getModelPickerCapabilities,
  matchesModelPickerCapabilityFilters,
  MODEL_PICKER_CAPABILITY_FILTERS,
} from '../modelPickerBadges';

describe('modelPickerBadges & capability filters', () => {
  test('exposes core daily capability filters', () => {
    expect(MODEL_PICKER_CAPABILITY_FILTERS).toEqual([
      'free',
      'vision',
      'reasoning',
      'functionCalling',
      'webSearch',
    ]);
  });

  test('keeps provider badges restricted to free and vision while expanding picker capabilities', () => {
    const richModel = makeModel({
      modelId: 'deepseek/r1:free',
      capabilities: [
        MODEL_CAPABILITY.IMAGE_RECOGNITION,
        MODEL_CAPABILITY.REASONING,
        MODEL_CAPABILITY.FUNCTION_CALL,
        MODEL_CAPABILITY.WEB_SEARCH,
      ],
    });

    expect(getModelPickerBadges(richModel)).toEqual(['free', 'vision']);
    expect(getModelPickerCapabilities(richModel)).toEqual([
      'free',
      'vision',
      'reasoning',
      'functionCalling',
      'webSearch',
    ]);
  });

  test('recognizes reasoning models configured via reasoning metadata as well as capability flag', () => {
    const modelWithReasoningMeta = makeModel({
      capabilities: [],
      reasoning: { selectableEfforts: ['low', 'medium', 'high'] },
    });

    expect(getModelPickerCapabilities(modelWithReasoningMeta)).toEqual(['reasoning']);
    expect(matchesModelPickerCapabilityFilters(modelWithReasoningMeta, ['reasoning'])).toBe(true);
    expect(
      matchesModelPickerCapabilityFilters(modelWithReasoningMeta, ['reasoning', 'webSearch']),
    ).toBe(false);
  });
});

function makeModel(overrides: Partial<Model>): Model {
  const modelId = overrides.modelId ?? 'gpt-4o';
  const providerId = overrides.providerId ?? 'openai';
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
    ...overrides,
  };
}
