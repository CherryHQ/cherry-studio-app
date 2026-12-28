import { ModelPullError, ModelPullTimeoutError } from '@/shared/contracts/models';
import { ProviderSetupError } from '@/shared/contracts/providers';

import { getOnboardingModelError } from '../onboardingModelError';

test.each([
  ['auth', 'authentication', 'editConnection'],
  ['permission', 'permission', 'editConnection'],
  ['provider_unavailable', 'server', 'retry'],
  ['rate_limit', 'rateLimit', 'retry'],
  ['network', 'network', 'retry'],
  ['parse', 'invalidResponse', 'retry'],
  ['unknown', 'unknown', 'retry'],
] as const)('presents the workflow failure %s', (reasonCode, title, action) => {
  expect(getOnboardingModelError(new ModelPullError({ reasonCode }))).toEqual({
    titleKey: `onboarding.model.error.${title}`,
    action,
  });
});

test('retains a specific quota failure instead of showing a rate limit', () => {
  expect(getOnboardingModelError(new ModelPullError({ reasonCode: 'quota' }))).toEqual({
    titleKey: 'chat.errorPart.reason.quota',
    action: 'retry',
  });
});

test.each([
  ['provider_unavailable', 'server'],
  ['timeout', 'timeout'],
] as const)(
  'preserves connection editing for a catalog 5xx classified as %s',
  (reasonCode, title) => {
    expect(
      getOnboardingModelError(new ModelPullError({ reasonCode, catalogIssue: 'server' })),
    ).toEqual({
      titleKey: `onboarding.model.error.${title}`,
      action: 'editConnection',
    });
  },
);

test('distinguishes an unavailable list endpoint from a busy server', () => {
  expect(
    getOnboardingModelError(
      new ModelPullError({ reasonCode: 'provider_unavailable', catalogIssue: 'endpoint' }),
    ),
  ).toEqual({
    titleKey: 'onboarding.model.error.endpoint',
    action: 'editConnection',
  });
});

test.each([
  ['missing-api-key', 'authentication', 'editConnection'],
  ['disabled-api-keys', 'authentication', 'editConnection'],
  ['invalid-endpoint', 'endpoint', 'editConnection'],
  ['unsupported-auth', 'unknown', 'retry'],
] as const)('maps the local setup issue %s', (issue, title, action) => {
  expect(getOnboardingModelError(new ProviderSetupError(issue))).toEqual({
    titleKey: `onboarding.model.error.${title}`,
    action,
  });
});

test('honors the workflow deadline without interpreting raw local exceptions', () => {
  expect(getOnboardingModelError(new ModelPullTimeoutError(10_000))).toEqual({
    titleKey: 'onboarding.model.error.timeout',
    action: 'retry',
  });
  expect(getOnboardingModelError(new Error('401 invalid key: private credential'))).toEqual({
    titleKey: 'onboarding.model.error.unknown',
    action: 'retry',
  });
  expect(getOnboardingModelError(null)).toBeNull();
  expect(getOnboardingModelError({ statusCode: 401 })).toEqual({
    titleKey: 'onboarding.model.error.unknown',
    action: 'retry',
  });
});
