import { MODEL_CAPABILITY } from '@cherrystudio/provider-registry';

import type { Model } from '@/shared/data/types/model';
import { isTextGenerationModel } from '@/shared/utils/modelPurpose';

import {
  AUTO_ADD_CURATED_LIMIT,
  AUTO_ADD_FULL_THRESHOLD,
  selectInitialModelsToAutoAdd,
} from '../initialModels';

function createModel(index: number, overrides: Partial<Model> = {}): Model {
  return {
    capabilities: [],
    group: 'chat',
    id: `openai::model-${index}`,
    isEnabled: true,
    modelId: `model-${index}`,
    name: `Model ${index}`,
    providerId: 'openai',
    ...overrides,
  } as Model;
}

describe('selectInitialModelsToAutoAdd', () => {
  it('returns all models when catalog size is at or below threshold', () => {
    const models = Array.from({ length: AUTO_ADD_FULL_THRESHOLD }, (_, idx) => createModel(idx));
    expect(selectInitialModelsToAutoAdd(models)).toHaveLength(AUTO_ADD_FULL_THRESHOLD);
  });

  it('caps large catalogs and prioritizes text models first', () => {
    const imageModels = Array.from({ length: 15 }, (_, idx) =>
      createModel(idx, {
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        id: `openai::img-${idx}`,
      }),
    );
    const textModels = Array.from({ length: 20 }, (_, idx) =>
      createModel(idx, { id: `openai::txt-${idx}` }),
    );
    const selected = selectInitialModelsToAutoAdd([...imageModels, ...textModels]);
    expect(selected).toHaveLength(AUTO_ADD_CURATED_LIMIT);
    expect(selected.every((model) => isTextGenerationModel(model))).toBe(true);
  });
});
