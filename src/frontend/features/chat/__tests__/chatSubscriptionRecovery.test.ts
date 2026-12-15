import type { MessageListItem } from '@/frontend/components/Message';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';

import { getSubscriptionPromptMessageId } from '../chatSubscriptionRecovery';

const modelChoice = { modelId: 'provider::model', open: jest.fn(), planName: 'Plus' };
const params = {
  executionSource: 'local',
  hasNewerMessages: false,
  isEnterprise: false,
  modelChoice,
} as const;

function failure(reasonCode: string, code = 'provider_error', layer = 'provider'): MessageListItem {
  return {
    id: 'failed',
    role: 'assistant',
    status: 'error',
    data: {
      parts: [
        {
          type: 'data-error',
          data: { reasonCode, source: { layer, code }, context: { providerId: 'provider' } },
        },
      ],
    },
  };
}

test.each([
  'auth',
  'permission',
  'region',
  'model_not_found',
  'quota',
  'rate_limit',
  'provider_unavailable',
])('allows recovery from a provider %s failure', (reason) => {
  expect(getSubscriptionPromptMessageId({ ...params, latestMessage: failure(reason) })).toBe(
    'failed',
  );
});

test.each([
  'model_deprecated',
  'upstream_region_blocked',
  'provider_auth_error',
  'upstream_server_error',
])('allows recovery from upstream code %s', (code) => {
  expect(
    getSubscriptionPromptMessageId({ ...params, latestMessage: failure('unknown', code) }),
  ).toBe('failed');
});

test.each([
  failure('context_length', 'upstream_server_error'),
  failure('payload_too_large'),
  failure('network'),
  failure('stream_interrupted'),
  failure('unknown', 'cancelled'),
  failure('permission', 'attachment_unavailable'),
  failure('auth', 'provider_error', 'tool'),
  failure('provider_unavailable', 'upstream_bad_request'),
  failure('tool_failed', 'tool_execution_error'),
  { ...failure('auth'), role: 'user' } as const,
  { ...failure('auth'), status: 'success' } as const,
  { ...failure('auth'), data: {} },
  {
    ...failure('auth'),
    data: {
      parts: [
        {
          type: 'data-error',
          data: { reasonCode: 'auth', context: { providerId: CLOUD_PROVIDER_ID } },
        },
      ],
    },
  } satisfies MessageListItem,
])('suppresses recovery for ineligible message %j', (latestMessage) => {
  expect(getSubscriptionPromptMessageId({ ...params, latestMessage })).toBeUndefined();
});

test.each([
  { executionSource: 'desktop' },
  { isEnterprise: true },
  { hasNewerMessages: true },
  { modelChoice: undefined },
  { modelChoice: { ...modelChoice, modelId: `${CLOUD_PROVIDER_ID}::free` } },
] as const)('requires a switchable local chat at the live tail (%j)', (patch) => {
  expect(
    getSubscriptionPromptMessageId({ ...params, ...patch, latestMessage: failure('quota') }),
  ).toBeUndefined();
});
