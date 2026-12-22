import type { TFunction } from 'i18next';

import { resolveAiFailurePresentation } from '../resolveAiFailurePresentation';

const t = ((key: string, params?: Record<string, unknown>) =>
  params?.provider ? `${key}:${String(params.provider)}` : key) as unknown as TFunction;

describe('resolveAiFailurePresentation', () => {
  test('gives attachment errors highest precedence over title and fallback message', () => {
    expect(
      resolveAiFailurePresentation({
        data: { reasonCode: 'invalid_input' },
        sourceLayer: 'provider',
        code: 'attachment_model_unsupported',
        fallbackTitle: 'Fallback title',
        fallbackMessage: 'Fallback message',
        t,
      }),
    ).toEqual({
      title: 'attachments.sendRejected',
      message: 'attachments.issue.model-unsupported',
    });
  });

  test('prioritizes cloud error overrides above fallbackMessage while keeping AMD keys behind fallbackMessage', () => {
    expect(
      resolveAiFailurePresentation({
        data: { reasonCode: 'permission' },
        sourceLayer: 'provider',
        code: 'cloud_subscription_required',
        fallbackMessage: 'Generic fallback',
        t,
      }).message,
    ).toBe('cloud.planRequired');

    expect(
      resolveAiFailurePresentation({
        data: { reasonCode: 'permission' },
        sourceLayer: 'provider',
        code: 'amd_activation_required',
        t,
      }).message,
    ).toBe('cloud.amd.activationRequired');

    expect(
      resolveAiFailurePresentation({
        data: { reasonCode: 'permission' },
        sourceLayer: 'provider',
        code: 'amd_activation_required',
        fallbackMessage: 'Custom fallback',
        t,
      }).message,
    ).toBe('Custom fallback');
  });

  test('handles streamingRequired and stream_disconnected consistently', () => {
    expect(
      resolveAiFailurePresentation({
        data: { reasonCode: 'network' },
        sourceLayer: 'provider',
        code: 'stream_disconnected',
        t,
      }),
    ).toEqual({
      title: 'chat.errorPart.reason.streamInterrupted',
      message: 'chat.errorPart.message.streamInterrupted',
    });

    expect(
      resolveAiFailurePresentation({
        data: { reasonCode: 'invalid_input' },
        sourceLayer: 'provider',
        code: 'non_streaming_mode_unsupported',
        t,
      }),
    ).toEqual({
      title: 'chat.errorPart.reason.streamingRequired',
      message: 'chat.errorPart.message.streamingRequired',
    });
  });
});
