import { ENDPOINT_TYPE, MODALITY, MODEL_CAPABILITY, type Model } from '@/shared/data/types/model';

import { isImageGenerationModel } from './modelPurpose';

type ImageInputFields = Pick<Model, 'inputModalities' | 'outputModalities' | 'endpointTypes'>;
type ImageInputSource = ImageInputFields & { capabilities: readonly string[] };

export function supportsImageInput(model?: ImageInputSource | null): boolean {
  if (!model) return false;
  return (
    model.capabilities.includes(MODEL_CAPABILITY.IMAGE_RECOGNITION) ||
    (model.inputModalities?.includes(MODALITY.IMAGE) === true &&
      !isImageGenerationModel(model as Model))
  );
}

export function reconcileImageInputFields<T extends ImageInputFields & Pick<Model, 'capabilities'>>(
  model: T,
  options?: { explicitlyDisabled?: boolean },
): T {
  if (options?.explicitlyDisabled) {
    const modalities = model.inputModalities?.filter((value) => value !== MODALITY.IMAGE);
    return {
      ...model,
      capabilities: model.capabilities.filter(
        (value) => value !== MODEL_CAPABILITY.IMAGE_RECOGNITION,
      ),
      inputModalities: model.endpointTypes?.includes(ENDPOINT_TYPE.OPENAI_IMAGE_EDIT)
        ? model.inputModalities
        : modalities?.length
          ? modalities
          : [MODALITY.TEXT],
    };
  }
  if (
    !model.capabilities.includes(MODEL_CAPABILITY.IMAGE_RECOGNITION) &&
    supportsImageInput(model)
  ) {
    return { ...model, capabilities: [...model.capabilities, MODEL_CAPABILITY.IMAGE_RECOGNITION] };
  }
  return model;
}
