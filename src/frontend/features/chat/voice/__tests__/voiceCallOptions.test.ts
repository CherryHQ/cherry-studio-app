import { PreferenceDefaults } from '@/shared/data/preference';

import {
  buildVoiceCallStartOptions,
  formatCallDuration,
  voiceCallPhaseLabelKey,
  voiceCallRouteLabelKey,
} from '../voiceCallOptions';

const defaults = {
  callMode: PreferenceDefaults['feature.voice.call_mode'],
  callVendor: PreferenceDefaults['feature.voice.call_vendor'],
  callModel: PreferenceDefaults['feature.voice.call_model'],
  callVoice: PreferenceDefaults['feature.voice.call_voice'],
  callRoute: PreferenceDefaults['feature.voice.call_route'],
  callDelegation: PreferenceDefaults['feature.voice.call_delegation'],
  callCascadeStt: PreferenceDefaults['feature.voice.call_cascade_stt'],
  callCascadeTts: PreferenceDefaults['feature.voice.call_cascade_tts'],
  cloudModels: PreferenceDefaults['feature.voice.cloud_models'],
  cloudVoices: PreferenceDefaults['feature.voice.cloud_voices'],
} satisfies Parameters<typeof buildVoiceCallStartOptions>[0];

const target = { sessionId: 'session', agentId: 'agent' };

describe('voice call options', () => {
  test('uses the selected vendor’s model and voice and passes the Agent target for delegation', () => {
    const options = buildVoiceCallStartOptions(
      {
        ...defaults,
        callVendor: 'gemini',
        callModel: { gemini: 'live-model', openai: 'other-model' },
        callVoice: { gemini: 'live-voice', openai: 'other-voice' },
        callRoute: 'bluetooth',
      },
      target,
      'Give short answers.',
    );

    expect(options).toEqual({
      mode: 's2s',
      vendorId: 'gemini',
      modelId: 'live-model',
      voiceId: 'live-voice',
      route: 'bluetooth',
      instructions: 'Give short answers.',
      delegation: target,
    });
  });

  test('omits delegation when disabled, unsupported by the vendor, or missing a target', () => {
    expect(buildVoiceCallStartOptions({ ...defaults, callDelegation: false }, target)).toEqual(
      expect.objectContaining({ delegation: undefined }),
    );
    expect(buildVoiceCallStartOptions({ ...defaults, callVendor: 'volcengine' }, target)).toEqual(
      expect.objectContaining({ delegation: undefined }),
    );
    expect(buildVoiceCallStartOptions(defaults)).toEqual(
      expect.objectContaining({ delegation: undefined }),
    );
  });

  test('uses the cascade vendors’ cloud selections and requires a chat target', () => {
    const preferences = {
      ...defaults,
      callMode: 'cascade',
      callRoute: 'earpiece',
      callCascadeStt: 'dashscope',
      callCascadeTts: 'elevenlabs',
      cloudModels: {
        dashscope: { dictation: 'streaming-stt', transcription: 'batch-stt' },
        elevenlabs: { speech: 'streaming-tts' },
      },
      cloudVoices: { elevenlabs: 'voice' },
    } as const;

    expect(
      buildVoiceCallStartOptions(preferences, target, 'Agent already owns its prompt.'),
    ).toEqual({
      mode: 'cascade',
      agent: target,
      route: 'earpiece',
      stt: { vendorId: 'dashscope', modelId: 'streaming-stt' },
      tts: { vendorId: 'elevenlabs', modelId: 'streaming-tts', voiceId: 'voice' },
    });
    expect(() => buildVoiceCallStartOptions(preferences)).toThrow('require an Agent target');
  });

  test('leaves absent cascade model and voice selections to the service defaults', () => {
    expect(buildVoiceCallStartOptions({ ...defaults, callMode: 'cascade' }, target)).toEqual({
      mode: 'cascade',
      agent: target,
      route: 'speaker',
      stt: { vendorId: 'openai' },
      tts: { vendorId: 'openai' },
    });
  });
});

test('looks up call states and audio outputs in the locale catalog', () => {
  expect(voiceCallPhaseLabelKey('interrupted')).toBe('voice.call.phase.interrupted');
  expect(voiceCallRouteLabelKey('bluetooth')).toBe('settings.voice.call.route.bluetooth');
});

test.each([
  [0, '00:00'],
  [83, '01:23'],
  [3600, '1:00:00'],
  [3725, '1:02:05'],
])('formats %s elapsed seconds as %s', (seconds, label) => {
  expect(formatCallDuration(seconds)).toBe(label);
});
