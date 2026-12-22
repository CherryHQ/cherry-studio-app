import { ENDPOINT_TYPE, MODEL_CAPABILITY, type Model } from '@/shared/data/types/model';

import { reconcileImageInputFields, supportsImageInput } from '../modelCapabilities';

const chat: Pick<Model, 'capabilities' | 'inputModalities'> = {
  capabilities: [MODEL_CAPABILITY.FUNCTION_CALL],
  inputModalities: ['text', 'image'],
};

test('infers chat vision once without changing the source model', () => {
  expect(supportsImageInput()).toBe(false);
  expect(supportsImageInput({ capabilities: chat.capabilities })).toBe(false);
  expect(supportsImageInput({ capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION] })).toBe(true);
  expect(supportsImageInput(chat)).toBe(true);
  const model = reconcileImageInputFields(chat);
  expect(model.capabilities).toEqual(['function-call', 'image-recognition']);
  expect(chat.capabilities).toEqual(['function-call']);
  expect(reconcileImageInputFields(model)).toBe(model);
});

test('explicitly disabling vision removes both signals and preserves other modalities', () => {
  const model = reconcileImageInputFields(chat);
  const disabled = reconcileImageInputFields(
    { ...model, inputModalities: ['image', 'audio'] },
    { explicitlyDisabled: true },
  );
  expect(disabled).toEqual({ capabilities: chat.capabilities, inputModalities: ['audio'] });
  expect(supportsImageInput(disabled)).toBe(false);
  expect(
    reconcileImageInputFields(
      { ...model, inputModalities: ['image'] },
      { explicitlyDisabled: true },
    ).inputModalities,
  ).toEqual(['text']);
});

test('edit and generation reference images do not imply chat vision', () => {
  const edit = { ...chat, endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_EDIT] };
  const generation = { ...chat, capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION] };
  for (const model of [edit, generation]) {
    expect(supportsImageInput(model)).toBe(false);
    expect(reconcileImageInputFields(model)).toBe(model);
  }
  expect(reconcileImageInputFields(edit, { explicitlyDisabled: true })).toEqual(edit);
});
