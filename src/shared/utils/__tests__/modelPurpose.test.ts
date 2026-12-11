import { MODALITY, MODEL_CAPABILITY, ModelSchema, type Model } from '@/shared/data/types/model';

import { isRealtimeModel, isTextGenerationModel } from '../modelPurpose';
import { projectRealtimeVoiceModel } from '../voiceModelSupport';

const model: Model = {
  id: 'provider::model',
  providerId: 'provider',
  modelId: 'model',
  name: 'Model',
  capabilities: [],
  supportsStreaming: true,
  isEnabled: true,
  isHidden: false,
};

test.each([
  MODEL_CAPABILITY.AUDIO_TRANSCRIPT,
  MODEL_CAPABILITY.AUDIO_GENERATION,
  MODEL_CAPABILITY.REALTIME,
])('keeps %s out of text generation even if it declares text output', (capability) => {
  const voice = ModelSchema.parse({
    ...model,
    capabilities: [capability],
    outputModalities: [MODALITY.TEXT],
  });
  expect(isTextGenerationModel(voice)).toBe(false);
  expect(isRealtimeModel(voice)).toBe(capability === MODEL_CAPABILITY.REALTIME);
});

test('audio input alone can still belong to a text model', () => {
  expect(
    isTextGenerationModel({
      ...model,
      capabilities: [MODEL_CAPABILITY.AUDIO_RECOGNITION],
      inputModalities: [MODALITY.TEXT, MODALITY.AUDIO],
      outputModalities: [MODALITY.TEXT],
    }),
  ).toBe(true);
});

test('projects saved Gemini Live and OpenAI Realtime catalog rows to pure audio', () => {
  for (const [preset, apiModelId] of [
    ['gemini', 'gemini-3-1-flash-live-preview'],
    ['openai', 'gpt-realtime-2'],
  ] as const) {
    const saved = {
      ...model,
      apiModelId,
      capabilities: [MODEL_CAPABILITY.AUDIO_RECOGNITION, MODEL_CAPABILITY.AUDIO_GENERATION],
      outputModalities: [MODALITY.TEXT, MODALITY.AUDIO],
    };
    const realtime = projectRealtimeVoiceModel(saved, preset);
    expect(realtime).toMatchObject({
      capabilities: [MODEL_CAPABILITY.REALTIME],
      inputModalities: [MODALITY.AUDIO],
      outputModalities: [MODALITY.AUDIO],
    });
    expect(isTextGenerationModel(realtime)).toBe(false);
    expect(projectRealtimeVoiceModel(saved, 'custom')).toBe(saved);
  }
});
