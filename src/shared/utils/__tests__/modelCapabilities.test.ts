import { ENDPOINT_TYPE, MODALITY, MODEL_CAPABILITY, type Model } from '@/shared/data/types/model';

import { supportsChatImageInput } from '../modelCapabilities';
import { isImageGenerationModel } from '../modelPurpose';

function model(overrides: Partial<Model> = {}): Model {
  return {
    capabilities: [],
    id: 'provider::model' as Model['id'],
    isDeprecated: false,
    isEnabled: true,
    isHidden: false,
    modelId: 'model',
    name: 'Model',
    presetModelId: null,
    providerId: 'provider',
    supportsStreaming: true,
    ...overrides,
  };
}

describe('supportsChatImageInput', () => {
  test('infers image input for chat models with image inputModalities only', () => {
    expect(supportsChatImageInput()).toBe(false);
    expect(supportsChatImageInput(model({ capabilities: [MODEL_CAPABILITY.FUNCTION_CALL] }))).toBe(
      false,
    );
    expect(
      supportsChatImageInput(
        model({
          capabilities: [MODEL_CAPABILITY.FUNCTION_CALL],
          inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
        }),
      ),
    ).toBe(true);
  });

  test('explicit non-image inputModalities override stale IMAGE_RECOGNITION', () => {
    expect(
      supportsChatImageInput(
        model({
          capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION],
          inputModalities: [MODALITY.TEXT],
        }),
      ),
    ).toBe(false);
    expect(
      supportsChatImageInput(
        model({
          capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION],
          inputModalities: undefined,
        }),
      ),
    ).toBe(true);
  });

  test('keeps hybrid chat-and-image models on chat routes when IMAGE_GENERATION is removed', () => {
    const hybrid = model({
      capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION],
      imageGeneration: { modes: { generate: {} } } as Model['imageGeneration'],
      inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
      outputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
    });
    expect(isImageGenerationModel(hybrid)).toBe(false);
    expect(supportsChatImageInput(hybrid)).toBe(true);
  });

  test('excludes image-gen/edit, embedding, rerank, video, and audio models even with IMAGE_RECOGNITION', () => {
    const cases: Partial<Model>[] = [
      // Real catalog counterexamples that carry IMAGE_RECOGNITION
      {
        capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.EMBEDDING],
        inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
        outputModalities: [MODALITY.VECTOR],
      },
      {
        capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.VIDEO_GENERATION],
        inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
        outputModalities: [MODALITY.VIDEO],
      },
      {
        capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.IMAGE_GENERATION],
        imageGeneration: { modes: { generate: {} } } as Model['imageGeneration'],
        inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
        outputModalities: [MODALITY.IMAGE],
      },
      {
        capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION, MODEL_CAPABILITY.RERANK],
        inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
        outputModalities: [MODALITY.TEXT],
      },
      {
        imageGeneration: { modes: { edit: {} } } as Model['imageGeneration'],
        inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
        outputModalities: [MODALITY.IMAGE],
      },
      {
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
        outputModalities: [MODALITY.IMAGE],
      },
      {
        endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_EDIT],
        inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
      },
      {
        capabilities: [MODEL_CAPABILITY.EMBEDDING],
        inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
        outputModalities: [MODALITY.VECTOR],
      },
      {
        capabilities: [MODEL_CAPABILITY.RERANK],
        inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
      },
      {
        capabilities: [MODEL_CAPABILITY.VIDEO_GENERATION],
        inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
        outputModalities: [MODALITY.VIDEO],
      },
      {
        capabilities: [MODEL_CAPABILITY.AUDIO_GENERATION],
        inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
      },
    ];
    for (const candidate of cases) {
      expect(supportsChatImageInput(model(candidate))).toBe(false);
    }
  });
});
