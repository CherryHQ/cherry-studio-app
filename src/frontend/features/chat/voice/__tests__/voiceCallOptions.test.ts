import { PreferenceDefaults } from '@/shared/data/preference';

import {
  buildVoiceCallStartOptions,
  formatCallDuration,
  voiceCallPhaseLabelKey,
  voiceCallRouteLabelKey,
} from '../voiceCallOptions';

const defaults = {
  callVendor: PreferenceDefaults['feature.voice.call_vendor'],
  callModel: PreferenceDefaults['feature.voice.call_model'],
  callVoice: PreferenceDefaults['feature.voice.call_voice'],
  callRoute: PreferenceDefaults['feature.voice.call_route'],
  callDelegation: PreferenceDefaults['feature.voice.call_delegation'],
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
