import type { TFunction } from 'i18next';

import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';

import { resolveAiFailurePresentation } from '../resolveAiFailurePresentation';

const t = ((key: string, params?: Record<string, unknown>) =>
  params?.provider ? `${key}:${String(params.provider)}` : key) as unknown as TFunction;

describe('resolveAiFailurePresentation', () => {
  test.each([
    ['concurrency_limited', 'provider_unavailable', 'chat.errorPart.reason.modelBusy'],
    ['concurrency_limited', 'rate_limit', 'chat.errorPart.reason.modelBusy'],
    ['rate_limited', 'rate_limit', 'chat.errorPart.reason.requestLimited'],
  ])('shows the known Cloud limit for %s with saved reason %s', (code, reasonCode, title) => {
    expect(
      resolveAiFailurePresentation({
        data: { context: { providerId: CLOUD_PROVIDER_ID }, reasonCode, retryable: true },
        sourceLayer: 'provider',
        code,
        t,
      }),
    ).toEqual({ title, message: 'chat.errorPart.message.retryLater' });
  });

  test('keeps provider throttling and more specific quota failures distinct', () => {
    const params = { sourceLayer: 'provider', code: 'rate_limited', t };
    expect(
      resolveAiFailurePresentation({
        ...params,
        data: { context: { providerId: 'custom' }, reasonCode: 'rate_limit' },
      }).title,
    ).toBe('chat.errorPart.reason.rateLimit');
    expect(
      resolveAiFailurePresentation({
        ...params,
        data: { context: { providerId: CLOUD_PROVIDER_ID }, reasonCode: 'quota' },
      }).title,
    ).toBe('chat.errorPart.reason.quota');
  });

  test.each([
    [
      'a signed-out account',
      { source: { name: 'ProviderAccountError' }, context: { providerId: 'openai-oidc' } },
      'chat.errorPart.message.signIn',
    ],
    [
      'a gateway that rejects the OIDC token',
      { context: { providerId: 'openai-oidc' } },
      'settings.provider.account.rejected',
    ],
    ['an API key provider', { context: { providerId: 'openai' } }, 'chat.errorPart.message.auth'],
  ])('names the credential to fix for %s', (_case, data, message) => {
    expect(
      resolveAiFailurePresentation({
        data: { ...data, reasonCode: 'auth' },
        sourceLayer: 'provider',
        code: 'authentication_error',
        t,
      }),
    ).toEqual({
      title: 'chat.errorPart.reason.auth',
      message,
    });
  });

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
