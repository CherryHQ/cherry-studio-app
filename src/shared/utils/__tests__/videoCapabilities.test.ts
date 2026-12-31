import { MODEL_CAPABILITY } from '@cherrystudio/provider-registry';

import { createUniqueModelId, type Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import { type VideoRequest, videoPrompt, VideoRequestSchema } from '@/shared/data/types/video';

import { getVideoCapabilities, validateVideoRequest } from '../videoCapabilities';

const provider: Provider = {
  apiFeatures: {
    arrayContent: true,
    serviceTier: true,
    streamOptions: true,
    verbosity: false,
    reportsActualCost: false,
  },
  apiKeys: [],
  authType: 'api-key',
  id: 'personal',
  presetProviderId: 'grok',
  isEnabled: true,
  name: 'Provider',
  settings: {},
};

const model: Model = {
  id: createUniqueModelId('personal', 'grok-imagine-video'),
  providerId: provider.id,
  modelId: 'grok-imagine-video',
  capabilities: [MODEL_CAPABILITY.VIDEO_GENERATION],
  isDeprecated: false,
  isEnabled: true,
  isHidden: false,
  name: 'Video',
  supportsStreaming: false,
};
const caps = getVideoCapabilities(provider, model);
const draft: VideoRequest = {
  uniqueModelId: model.id,
  mode: 't2v',
  prompt: 'hello',
  inputs: [],
  shots: [],
};

test('requires both a video capability and a known enabled account transport', () => {
  expect(caps?.protocol).toBe('xai');
  expect(getVideoCapabilities({ ...provider, isEnabled: false }, model)).toBeNull();
  expect(getVideoCapabilities(provider, { ...model, capabilities: [] })).toBeNull();
  expect(getVideoCapabilities({ ...provider, presetProviderId: 'dmxapi' }, model)).toBeNull();
  expect(VideoRequestSchema.safeParse({ ...draft, apiKey: 'injected' }).success).toBe(false);
});

test('never drops frames, extra inputs or explicit unsupported parameters', () => {
  const fileId = '00000000-0000-4000-8000-000000000001';
  const frames: VideoRequest = {
    ...draft,
    mode: 'keyframe',
    inputs: [
      { fileId, role: 'firstFrame' },
      { fileId, role: 'lastFrame' },
    ],
  };
  expect(validateVideoRequest(frames, caps)).toBe('mode');
  expect(validateVideoRequest(frames, { protocol: 'ppio', modes: ['keyframe'] })).toBeNull();
  expect(validateVideoRequest({ ...frames, mode: 'i2v' }, caps)).toBe('inputs');
  expect(
    validateVideoRequest(
      { ...draft, mode: 'edit', inputs: [{ role: 'sourceVideo', fileId }], duration: 3 },
      caps,
    ),
  ).toBe('options');
});

test('encodes an ordered script with a checked total as one prompt', () => {
  const script: VideoRequest = {
    ...draft,
    mode: 'multishot',
    duration: 5,
    shots: [
      { prompt: 'walk', seconds: 2 },
      { prompt: 'stop', seconds: 3 },
    ],
  };
  expect(validateVideoRequest(script, caps)).toBeNull();
  expect(videoPrompt(script)).toBe('hello\n[0s–2s] walk\n[2s–5s] stop');
  expect(validateVideoRequest({ ...script, duration: 6 }, caps)).toBe('shots');
});
