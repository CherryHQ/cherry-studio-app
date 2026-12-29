import { AnalyticsClient } from '@cherrystudio/analytics-client';
import { AppState } from 'react-native';

import { Emitter } from '@/backend/core/lifecycle/event';
import { installTestHost, uninstallTestHost } from '@/backend/core/testHost';
import { agentSessionMessageService } from '@/backend/data/services/agentSessionMessage';
import {
  aiUsageRecordService,
  type CommittedAiInvocationUsage,
} from '@/backend/data/services/aiUsageRecord';
import type { PreferenceKeyType, PreferenceSchema } from '@/shared/data/preference';
import { LATEST_PRIVACY_POLICY_VERSION } from '@/shared/utils/privacyConsent';

import { AnalyticsService } from '..';

const DESKTOP_CLIENT_ID = '99999999-8888-4777-8666-555555555555';
const LOCAL_CLIENT_ID = '11111111-2222-4333-8444-555555555555';
const usage = {
  provider: 'openai',
  model: 'gpt-4',
  input_tokens: 10,
  output_tokens: 2,
  source: 'agent',
} as const;

jest.mock('expo-crypto', () => ({ randomUUID: () => LOCAL_CLIENT_ID }));
jest.mock('@cherrystudio/analytics-client', () => ({
  AnalyticsClient: jest.fn(),
}));

const analyticsClientMock = AnalyticsClient as unknown as jest.Mock;
const startedServices: AnalyticsService[] = [];
let committedUsage: Emitter<readonly CommittedAiInvocationUsage[]>;

beforeEach(() => {
  committedUsage = new Emitter();
  jest.spyOn(agentSessionMessageService, 'hasCompletedTextReply').mockResolvedValue(false);
  jest
    .spyOn(aiUsageRecordService, 'onInvocationsCommitted')
    .mockImplementation(committedUsage.event);
});

/** Lets each assertion run after the service's queued activation work settles. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

function createClient() {
  return {
    destroy: jest.fn(async () => ({
      acknowledgedEvents: 0,
      discardedEvents: 0,
      pendingEvents: 0,
      pendingRequests: 0,
      timedOut: false,
    })),
    flush: jest.fn(async () => null),
    sendImmediate: jest.fn(async (_event: string, _data: object, _at: Date) => ({
      success: true,
      count: 1,
    })),
    setClientId: jest.fn(),
    trackAppLaunch: jest.fn(),
    trackAppUpdate: jest.fn(async () => ({ success: true })),
    trackTokenUsage: jest.fn(),
  };
}

function createPreference(initial: Partial<PreferenceSchema> = {}) {
  const values: Partial<PreferenceSchema> = {
    'app.privacy.data_collection.enabled': true,
    'app.privacy.policy_version': LATEST_PRIVACY_POLICY_VERSION,
    'app.user.id': LOCAL_CLIENT_ID,
    ...initial,
  };
  const listeners = new Map<PreferenceKeyType, Set<() => void>>();
  return {
    getCachedValue: (key: PreferenceKeyType) => values[key],
    getMultipleCached: (mapping: Record<string, PreferenceKeyType>) =>
      Object.fromEntries(Object.entries(mapping).map(([name, key]) => [name, values[key]])),
    set: jest.fn(async (key: PreferenceKeyType, value: never) => {
      values[key] = value;
      listeners.get(key)?.forEach((listener) => listener());
    }),
    subscribeChange: (key: PreferenceKeyType) => (listener: () => void) => {
      const bucket = listeners.get(key) ?? new Set();
      bucket.add(listener);
      listeners.set(key, bucket);
      return () => bucket.delete(listener);
    },
    values,
  };
}

function createCache(lastActivityDate = '') {
  const values: Record<string, unknown> = {
    'analytics.activation': null,
    'analytics.pending_usage': null,
    'analytics.last_activity_date': lastActivityDate,
  };
  return {
    getPersist: (key: string) => values[key],
    setPersist: jest.fn((key: string, value: unknown) => {
      values[key] = value;
    }),
  };
}

type Harness = {
  cache: ReturnType<typeof createCache>;
  /** Drives the service's own app-state listener. */
  changeAppState: (status: string) => void;
  client: ReturnType<typeof createClient>;
  preference: ReturnType<typeof createPreference>;
  service: AnalyticsService;
};

async function startService(
  options: {
    cache?: ReturnType<typeof createCache>;
    client?: ReturnType<typeof createClient>;
    preference?: ReturnType<typeof createPreference>;
  } = {},
): Promise<Harness> {
  const cache = options.cache ?? createCache();
  const preference = options.preference ?? createPreference();
  const client = options.client ?? createClient();
  analyticsClientMock.mockImplementation(() => client);
  let changeAppState: (status: string) => void = () => undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    changeAppState = listener as typeof changeAppState;
    return { remove: jest.fn() };
  });
  await installTestHost({ CacheService: cache, PreferenceService: preference });
  const service = new AnalyticsService();
  startedServices.push(service);
  await service._doInit();
  await settle();
  return { cache, changeAppState: (status) => changeAppState(status), client, preference, service };
}

afterEach(async () => {
  for (const service of startedServices.splice(0)) await service._doStop();
  committedUsage.dispose();
  analyticsClientMock.mockReset();
  jest.restoreAllMocks();
  await uninstallTestHost();
});

/** A client whose activity ping never answers, as on a device with no route out. */
function createStalledClient() {
  const client = createClient();
  client.trackAppUpdate.mockImplementation(() => new Promise(() => {}) as never);
  return client;
}

it('reports through the platform channel once consent is in place', async () => {
  const { client } = await startService();

  expect(analyticsClientMock).toHaveBeenCalledTimes(1);
  expect(analyticsClientMock.mock.calls[0][0]).toMatchObject({
    channel: 'cherry-studio-ios',
    clientId: LOCAL_CLIENT_ID,
    fetch: expect.any(Function),
  });
  expect(client.trackAppLaunch).toHaveBeenCalledTimes(1);
  expect(client.trackAppUpdate).toHaveBeenCalledTimes(1);
});

it('collects nothing while the accepted policy is out of date', async () => {
  const preference = createPreference({ 'app.privacy.policy_version': '20200101' });
  const { client, service } = await startService({ preference });

  expect(analyticsClientMock).not.toHaveBeenCalled();
  expect(agentSessionMessageService.hasCompletedTextReply).not.toHaveBeenCalled();
  service.trackReplyCompleted();
  expect(client.sendImmediate).not.toHaveBeenCalled();
  service.trackTokenUsage(usage);
  expect(client.sendImmediate).not.toHaveBeenCalled();
});

it('discards queued events when consent is revoked, and keeps the launch report once', async () => {
  const { client, preference, service } = await startService();

  await preference.set('app.privacy.data_collection.enabled', false as never);
  await settle();
  expect(client.destroy).toHaveBeenCalledWith(expect.objectContaining({ flush: false }));

  service.trackTokenUsage(usage);
  expect(client.sendImmediate).not.toHaveBeenCalled();

  await preference.set('app.privacy.data_collection.enabled', true as never);
  await settle();
  // A relaunch report per process, not per activation.
  expect(client.trackAppLaunch).toHaveBeenCalledTimes(1);
});

it('reports activity at most once a day', async () => {
  const today = new Date();
  const dateKey = `${today.getFullYear()}-${`${today.getMonth() + 1}`.padStart(2, '0')}-${`${today.getDate()}`.padStart(2, '0')}`;
  const { client } = await startService({ cache: createCache(dateKey) });

  expect(client.trackAppUpdate).not.toHaveBeenCalled();
});

it('cancels activation when consent changes during the initial history read', async () => {
  const history = Promise.withResolvers<boolean>();
  const reading = Promise.withResolvers<void>();
  jest.mocked(agentSessionMessageService.hasCompletedTextReply).mockImplementationOnce(() => {
    reading.resolve();
    return history.promise;
  });
  const preference = createPreference();
  const starting = startService({ preference });
  await reading.promise;
  await preference.set('app.privacy.data_collection.enabled', false as never);
  history.resolve(false);
  const { client, cache, service } = await starting;
  service.trackReplyCompleted();
  expect(client.trackAppLaunch).not.toHaveBeenCalled();
  expect(client.sendImmediate).not.toHaveBeenCalled();
  expect(cache.getPersist('analytics.activation')).toBeNull();
});

it('discards the old queue even if consent is restored before teardown runs', async () => {
  const { preference, client } = await startService();
  await Promise.all([
    preference.set('app.privacy.data_collection.enabled', false as never),
    preference.set('app.privacy.data_collection.enabled', true as never),
  ]);
  await settle();
  expect(client.destroy).toHaveBeenCalledWith(expect.objectContaining({ flush: false }));
  expect(analyticsClientMock).toHaveBeenCalledTimes(2);
});

it('does not count an existing user again after upgrading or restarting', async () => {
  jest.mocked(agentSessionMessageService.hasCompletedTextReply).mockResolvedValueOnce(true);
  const { service, cache, client } = await startService();
  service.trackReplyCompleted();
  expect(client.sendImmediate).not.toHaveBeenCalled();
  await service._doStop();
  const restarted = await startService({ cache });
  restarted.service.trackReplyCompleted();
  expect(restarted.client.sendImmediate).not.toHaveBeenCalled();
  expect(agentSessionMessageService.hasCompletedTextReply).toHaveBeenCalledTimes(1);
});

it('keeps ordinary analytics available if prior reply history is unreadable', async () => {
  jest
    .mocked(agentSessionMessageService.hasCompletedTextReply)
    .mockRejectedValueOnce(new Error('Unavailable'));
  const { service, cache, client } = await startService();
  service.trackReplyCompleted();
  expect(client.sendImmediate).not.toHaveBeenCalled();
  expect(client.trackAppLaunch).toHaveBeenCalledTimes(1);
  expect(cache.getPersist('analytics.activation')).toBeNull();
});

it('sends one content-free activation independently of usage and remembers the acknowledgement', async () => {
  const { client, cache, service, changeAppState } = await startService();
  const pending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate.mockReturnValueOnce(pending.promise);
  service.trackTokenUsage(usage);
  service.trackReplyCompleted();
  service.trackReplyCompleted();
  changeAppState('active');
  await settle();
  service.trackReplyCompleted();
  expect(client.sendImmediate.mock.calls).toEqual([
    ['token_usage', usage, expect.any(Date)],
    ['activated', {}, expect.any(Date)],
  ]);
  pending.resolve({ success: true, count: 1 });
  await settle();

  await service._doStop();
  const restarted = await startService({ cache });
  restarted.service.trackReplyCompleted();
  expect(restarted.client.sendImmediate).not.toHaveBeenCalled();
});

it('retries the original first reply on foreground and restart until exactly one event is accepted', async () => {
  const { client, cache, service, changeAppState } = await startService();
  client.sendImmediate.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({
    success: true,
    count: 0,
  });
  service.trackReplyCompleted();
  await settle();
  const original = client.sendImmediate.mock.calls[0]!;
  changeAppState('active');
  await settle();
  expect(client.sendImmediate.mock.calls).toEqual([original, original]);

  await service._doStop();
  const restarted = await startService({ cache });
  restarted.changeAppState('active');
  expect(restarted.client.sendImmediate.mock.calls).toEqual([original]);
});

it('drops a pending reply on withdrawal and does not backfill replies made without consent', async () => {
  const { client, cache, preference, service, changeAppState } = await startService();
  const sending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate.mockReturnValueOnce(sending.promise);
  service.trackReplyCompleted();
  await preference.set('app.privacy.data_collection.enabled', false as never);
  await settle();
  expect(cache.getPersist('analytics.activation')).toBeNull();
  service.trackReplyCompleted();
  await preference.set('app.privacy.data_collection.enabled', true as never);
  await settle();
  sending.resolve({ success: true, count: 1 });
  await settle();
  changeAppState('active');
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
  service.trackReplyCompleted();
  expect(client.sendImmediate).toHaveBeenCalledTimes(2);
});

it('never replays a pending mobile reply under a paired desktop identity', async () => {
  const { service, client, changeAppState } = await startService();
  client.sendImmediate.mockRejectedValueOnce(new Error('Offline'));
  service.trackReplyCompleted();
  await settle();
  await service.adoptClientId(DESKTOP_CLIENT_ID);
  changeAppState('active');
  service.trackReplyCompleted();
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
});

it('does not redate a first reply that is too old for the events endpoint', async () => {
  const cache = createCache();
  cache.setPersist('analytics.activation', { clientId: LOCAL_CLIENT_ID, occurredAt: 1 });
  const { service, client } = await startService({ cache });
  service.trackReplyCompleted();
  expect(client.sendImmediate).not.toHaveBeenCalled();
});

it('drains events under the old identity before adopting the desktop one', async () => {
  const { client, preference, service } = await startService();

  await service.adoptClientId(DESKTOP_CLIENT_ID);

  expect(client.flush).toHaveBeenCalled();
  expect(client.flush.mock.invocationCallOrder[0]).toBeLessThan(
    client.setClientId.mock.invocationCallOrder[0],
  );
  expect(client.setClientId).toHaveBeenCalledWith(DESKTOP_CLIENT_ID);
  expect(preference.values['app.user.id']).toBe(DESKTOP_CLIENT_ID);
});

it('ignores an unusable or unchanged desktop identity', async () => {
  const { client, service } = await startService();

  await service.adoptClientId('cherry-studio');
  await service.adoptClientId(LOCAL_CLIENT_ID);

  expect(client.setClientId).not.toHaveBeenCalled();
});

it('activates and tears down while the activity ping is still unanswered', async () => {
  const { client, preference } = await startService({ client: createStalledClient() });

  expect(client.trackAppUpdate).toHaveBeenCalledTimes(1);

  await preference.set('app.privacy.data_collection.enabled', false as never);
  await settle();

  expect(client.destroy).toHaveBeenCalledWith(expect.objectContaining({ flush: false }));
});

it('reports the day once when foreground events overlap an unanswered ping', async () => {
  const { changeAppState, client } = await startService({ client: createStalledClient() });

  changeAppState('active');
  changeAppState('active');
  await settle();

  expect(client.trackAppUpdate).toHaveBeenCalledTimes(1);
});

it('sends late background usage even during the launch flush and recovers an interrupted upload', async () => {
  const { service, client, cache, changeAppState } = await startService();
  const launch = Promise.withResolvers<null>();
  const sending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.flush.mockReturnValueOnce(launch.promise);
  client.sendImmediate.mockReturnValueOnce(sending.promise);
  changeAppState('background');
  expect(client.flush).toHaveBeenCalled();
  service.trackTokenUsage(usage);
  const original = client.sendImmediate.mock.calls[0]!;
  expect(original).toEqual(['token_usage', usage, expect.any(Date)]);
  expect(cache.getPersist('analytics.pending_usage')).toEqual({
    clientId: LOCAL_CLIENT_ID,
    items: [{ occurredAt: original[2].getTime(), data: usage }],
  });
  launch.resolve(null);
  await service._doStop();
  const restarted = await startService({ cache });
  expect(restarted.client.sendImmediate.mock.calls).toEqual([original]);
  expect(cache.getPersist('analytics.pending_usage')).toBeNull();
  sending.resolve({ success: true, count: 1 });
  restarted.changeAppState('active');
  await settle();
  expect(restarted.client.sendImmediate).toHaveBeenCalledTimes(1);
});

it('keeps unacknowledged usage across foreground retries and drains concurrent commits once', async () => {
  const { service, client, cache, changeAppState } = await startService();
  const next = { ...usage, input_tokens: 20 };
  const sending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate
    .mockReturnValueOnce(sending.promise)
    .mockResolvedValueOnce({ success: true, count: 0 });
  service.trackTokenUsage(usage);
  service.trackTokenUsage(next);
  changeAppState('active');
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
  sending.reject(new Error('Offline'));
  await settle();
  const first = client.sendImmediate.mock.calls[0]!;
  changeAppState('active');
  await settle();
  expect(client.sendImmediate.mock.calls).toEqual([first, first]);
  changeAppState('active');
  changeAppState('active');
  await settle();
  expect(client.sendImmediate.mock.calls).toEqual([
    first,
    first,
    first,
    ['token_usage', next, expect.any(Date)],
  ]);
  expect(cache.getPersist('analytics.pending_usage')).toBeNull();
});

it('clears pending usage on withdrawal and fences late responses from the next opt-in', async () => {
  const { service, client, cache, preference } = await startService();
  const old = Promise.withResolvers<{ success: boolean; count: number }>();
  const current = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  service.trackTokenUsage(usage);
  service.trackTokenUsage(usage);
  await preference.set('app.privacy.data_collection.enabled', false as never);
  expect(cache.getPersist('analytics.pending_usage')).toBeNull();
  await preference.set('app.privacy.data_collection.enabled', true as never);
  await settle();
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
  service.trackTokenUsage(usage);
  old.resolve({ success: true, count: 1 });
  await settle();
  expect(cache.getPersist('analytics.pending_usage')).not.toBeNull();
  current.resolve({ success: true, count: 1 });
  await settle();
  expect(client.sendImmediate).toHaveBeenCalledTimes(2);
  expect(cache.getPersist('analytics.pending_usage')).toBeNull();
});

it('never replays old usage under a paired identity and skips permanent rejections', async () => {
  const { service, client, cache, changeAppState } = await startService();
  client.sendImmediate.mockRejectedValueOnce(Object.assign(new Error('Busy'), { status: 429 }));
  service.trackTokenUsage(usage);
  await settle();
  expect(cache.getPersist('analytics.pending_usage')).not.toBeNull();
  await service.adoptClientId(DESKTOP_CLIENT_ID);
  changeAppState('active');
  expect(cache.getPersist('analytics.pending_usage')).toBeNull();
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
  client.sendImmediate.mockRejectedValueOnce(Object.assign(new Error('Rejected'), { status: 400 }));
  service.trackTokenUsage(usage);
  service.trackTokenUsage({ ...usage, input_tokens: 12 });
  await settle();
  expect(client.sendImmediate).toHaveBeenCalledTimes(3);
  expect(cache.getPersist('analytics.pending_usage')).toBeNull();
});

it('restores only current, unexpired wire fields and never uploads cached extra data', async () => {
  const cache = createCache();
  const occurredAt = Date.now() - 1000;
  cache.setPersist('analytics.pending_usage', {
    clientId: LOCAL_CLIENT_ID,
    items: [
      { occurredAt: 1, data: usage },
      { occurredAt, data: { ...usage, output_tokens: -2 } },
      { occurredAt, data: { ...usage, text: 'not telemetry' } },
    ],
  });
  const { client } = await startService({ cache });
  expect(client.sendImmediate.mock.calls).toEqual([['token_usage', usage, new Date(occurredAt)]]);
  expect(cache.getPersist('analytics.pending_usage')).toBeNull();
});

it('maps committed usage facts under consent and releases the subscription on stop', async () => {
  const preference = createPreference({ 'app.privacy.data_collection.enabled': false });
  const { client, service } = await startService({ preference });
  const completedYesterday = Date.now() - 86_400_000;
  const facts: readonly CommittedAiInvocationUsage[] = [
    {
      requestId: 'agent',
      createdAt: completedYesterday,
      providerId: 'openai',
      modelId: 'gpt-4',
      sourceType: 'agent',
      inputTokens: 10,
      outputTokens: 2,
    },
    {
      requestId: 'assistant',
      providerId: 'openai',
      modelId: 'gpt-4',
      sourceType: 'assistant',
      inputTokens: null,
      outputTokens: 5,
    },
    {
      requestId: 'empty',
      providerId: 'openai',
      modelId: 'gpt-4',
      sourceType: 'assistant',
      inputTokens: null,
      outputTokens: null,
    },
    { requestId: 'embedding', providerId: 'local-embedding', modelId: 'local', inputTokens: 1 },
    { requestId: 'unknown', providerId: null, modelId: 'gpt-4', sourceType: 'agent' },
  ];
  committedUsage.fire(facts);
  expect(client.sendImmediate).not.toHaveBeenCalled();
  await preference.set('app.privacy.data_collection.enabled', true as never);
  await settle();
  expect(client.sendImmediate).not.toHaveBeenCalled();

  committedUsage.fire(facts);
  await settle();
  expect(client.sendImmediate.mock.calls).toEqual([
    ['token_usage', usage, new Date(completedYesterday)],
    [
      'token_usage',
      { ...usage, input_tokens: 0, output_tokens: 5, source: 'chat' },
      expect.any(Date),
    ],
  ]);
  expect(client.trackTokenUsage).not.toHaveBeenCalled();

  await preference.set('app.privacy.data_collection.enabled', false as never);
  committedUsage.fire(facts);
  expect(client.sendImmediate).toHaveBeenCalledTimes(2);
  await service._doStop();
  expect(committedUsage.listenerCount).toBe(0);
  committedUsage.fire(facts);
  expect(client.sendImmediate).toHaveBeenCalledTimes(2);
});
