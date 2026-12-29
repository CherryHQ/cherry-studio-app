import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { AnalyticsClient } from '@cherrystudio/analytics-client';
import { AppState } from 'react-native';

import { installTestHost, uninstallTestHost } from '@/backend/core/testHost';
import { PreferenceService } from '@/backend/data/preference';
import { createTestDb, type TestDb } from '@/backend/data/services/__tests__/_testDb';
import { agentSessionMessageService } from '@/backend/data/services/agentSessionMessage';
import {
  aiUsageRecordService,
  type RecordAiInvocationInput,
} from '@/backend/data/services/aiUsageRecord';
import {
  enqueueActivationTx,
  pendingActivation,
  nextUsage,
} from '@/backend/data/services/analyticsOutbox';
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

jest.mock('uuid', () => ({
  ...jest.requireActual('uuid'),
  v4: mockRandomUUID,
  v7: mockRandomUUID,
}));
jest.mock('@cherrystudio/analytics-client', () => ({
  AnalyticsClient: jest.fn(),
}));

const analyticsClientMock = AnalyticsClient as unknown as jest.Mock;
const startedServices: AnalyticsService[] = [];
let db: TestDb;
beforeEach(() => {
  db = createTestDb(new DatabaseSync(':memory:'));
  jest.spyOn(agentSessionMessageService, 'hasCompletedTextReply').mockResolvedValue(false);
});

async function reply(service: AnalyticsService, at = Date.now()) {
  await db.dbService.withWriteTx((tx) => enqueueActivationTx(tx, at));
  service.trackReplyCompleted();
  await settle();
}

function invocation(
  requestId: string,
  completedAt = Date.now(),
  inputTokens = 10,
): RecordAiInvocationInput {
  return {
    requestId,
    completedAt,
    modality: 'language',
    context: {
      providerId: usage.provider,
      providerName: null,
      modelId: usage.model,
      modelName: null,
      pricingSnapshot: null,
      trustProviderReportedCost: false,
      reportedCostCurrency: null,
      credentialReceipt: { attribution: 'unknown' },
      source: { type: 'agent', id: 'agent', name: null, icon: null },
      messageRef: null,
    },
    usage: { inputTokens, outputTokens: 2 },
  };
}

async function record(requestId: string, inputTokens = 10) {
  expect(
    await aiUsageRecordService.recordInvocations([invocation(requestId, Date.now(), inputTokens)]),
  ).toBe(true);
  await settle();
}

function usageCount() {
  return db.sqlite
    .prepare("SELECT COUNT(*) AS n FROM app_state WHERE key GLOB 'analytics.usage.*'")
    .get()?.n;
}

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
  await installTestHost({
    CacheService: cache,
    PreferenceService: preference,
    DbService: db.dbService,
  });
  const service = new AnalyticsService();
  startedServices.push(service);
  await service._doInit();
  await settle();
  return { cache, changeAppState: (status) => changeAppState(status), client, preference, service };
}

afterEach(async () => {
  for (const service of startedServices.splice(0)) await service._doStop();
  await settle();
  db.sqlite.close();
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
  await reply(service);
  expect(client.sendImmediate).not.toHaveBeenCalled();
  await record('disabled');
  expect(client.sendImmediate).not.toHaveBeenCalled();
});

it('discards queued events when consent is revoked, and keeps the launch report once', async () => {
  const { client, preference } = await startService();

  await preference.set('app.privacy.data_collection.enabled', false as never);
  await settle();
  expect(client.destroy).toHaveBeenCalledWith(expect.objectContaining({ flush: false }));

  await record('disabled');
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
  const { client, service } = await starting;
  await reply(service);
  expect(client.trackAppLaunch).not.toHaveBeenCalled();
  expect(client.sendImmediate).not.toHaveBeenCalled();
  expect(service.currentConsentId).toBeUndefined();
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
  await reply(service);
  expect(client.sendImmediate).not.toHaveBeenCalled();
  await service._doStop();
  const restarted = await startService({ cache });
  await reply(restarted.service);
  expect(restarted.client.sendImmediate).not.toHaveBeenCalled();
  expect(agentSessionMessageService.hasCompletedTextReply).toHaveBeenCalledTimes(1);
});

it('retries an unreadable history before settlement without losing usage', async () => {
  jest
    .mocked(agentSessionMessageService.hasCompletedTextReply)
    .mockRejectedValueOnce(new Error('Unavailable'));
  const { service, client } = await startService();
  expect(client.trackAppLaunch).toHaveBeenCalledTimes(1);
  await record('without-history');
  await reply(service);
  expect(agentSessionMessageService.hasCompletedTextReply).toHaveBeenCalledTimes(2);
  expect(client.sendImmediate.mock.calls.map(([kind]) => kind)).toEqual([
    'token_usage',
    'activated',
  ]);
});

it('sends one content-free activation independently of usage and remembers the acknowledgement', async () => {
  const { client, cache, service, changeAppState } = await startService();
  const pending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate.mockReturnValueOnce(pending.promise);
  await record('in-flight');
  await reply(service);
  await reply(service);
  changeAppState('active');
  await settle();
  await reply(service);
  expect(client.sendImmediate.mock.calls).toEqual([
    ['token_usage', usage, expect.any(Date)],
    ['activated', {}, expect.any(Date)],
  ]);
  pending.resolve({ success: true, count: 1 });
  await settle();

  await service._doStop();
  const restarted = await startService({ cache });
  await reply(restarted.service);
  expect(restarted.client.sendImmediate).not.toHaveBeenCalled();
});

it('retries the original first reply on foreground and restart until exactly one event is accepted', async () => {
  const { client, cache, service, changeAppState } = await startService();
  client.sendImmediate.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({
    success: true,
    count: 0,
  });
  await reply(service);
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
  const { client, preference, service, changeAppState } = await startService();
  const sending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate.mockReturnValueOnce(sending.promise);
  await reply(service);
  await preference.set('app.privacy.data_collection.enabled', false as never);
  await settle();
  expect(service.currentConsentId).toBeUndefined();
  await reply(service);
  await preference.set('app.privacy.data_collection.enabled', true as never);
  await settle();
  sending.resolve({ success: true, count: 1 });
  await settle();
  changeAppState('active');
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
  await reply(service);
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
});

it('never replays a pending mobile reply under a paired desktop identity', async () => {
  const { service, client, changeAppState } = await startService();
  client.sendImmediate.mockRejectedValueOnce(new Error('Offline'));
  await reply(service);
  await settle();
  await service.adoptClientId(DESKTOP_CLIENT_ID);
  changeAppState('active');
  await reply(service);
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
});

it('does not redate a first reply that is too old for the events endpoint', async () => {
  const { service, client } = await startService();
  await reply(service, 1);
  await reply(service);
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

it('recovers both committed events without post-commit callbacks or a shared cache', async () => {
  const { service, client } = await startService();
  const consent = service.currentConsentId!;
  const at = Date.now() - 86400000;
  await service._doStop();
  await db.dbService.withWriteTx((tx) => enqueueActivationTx(tx, at));
  const call = invocation('committed', at);
  expect(await aiUsageRecordService.recordInvocations([call], consent)).toBe(true);
  expect(await aiUsageRecordService.recordInvocations([call], consent)).toBe(true);
  expect(usageCount()).toBe(1);
  expect(client.sendImmediate).not.toHaveBeenCalled();
  const restarted = await startService();
  expect(restarted.client.sendImmediate.mock.calls).toEqual(
    expect.arrayContaining([
      ['activated', {}, new Date(at)],
      ['token_usage', usage, new Date(at)],
    ]),
  );
  expect(restarted.client.sendImmediate).toHaveBeenCalledTimes(2);
  expect(usageCount()).toBe(0);
  expect(await pendingActivation(db.database, consent)).toBeUndefined();
});

it('rolls back usage and activation with the business transaction, then retries once', async () => {
  const { service, client } = await startService();
  const consent = service.currentConsentId!;
  db.failWriteTxCommit(new Error('Disk full'));
  await expect(
    db.dbService.withWriteTx((tx) => enqueueActivationTx(tx, Date.now())),
  ).rejects.toThrow('Disk full');
  expect(await pendingActivation(db.database, consent)).toBeUndefined();
  db.failWriteTxCommit(new Error('Disk full'));
  const call = invocation('rollback');
  expect(await aiUsageRecordService.recordInvocations([call], consent)).toBe(false);
  expect(usageCount()).toBe(0);
  expect(await aiUsageRecordService.recordInvocations([call], consent)).toBe(true);
  await settle();
  await reply(service);
  expect(client.sendImmediate.mock.calls.map(([kind]) => kind)).toEqual([
    'token_usage',
    'activated',
  ]);
});

it('sends late background usage during a launch flush and restores an interrupted upload', async () => {
  const { client, service, changeAppState } = await startService();
  const launch = Promise.withResolvers<null>();
  const sending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.flush.mockReturnValueOnce(launch.promise);
  client.sendImmediate.mockReturnValueOnce(sending.promise);
  changeAppState('background');
  expect(client.flush).toHaveBeenCalled();
  await record('late');
  const original = client.sendImmediate.mock.calls[0]!;
  expect(original).toEqual(['token_usage', usage, expect.any(Date)]);
  expect(usageCount()).toBe(1);
  launch.resolve(null);
  await service._doStop();
  const restarted = await startService();
  expect(restarted.client.sendImmediate.mock.calls).toEqual([original]);
  expect(usageCount()).toBe(0);
  sending.resolve({ success: true, count: 1 });
  restarted.changeAppState('active');
  await settle();
  expect(restarted.client.sendImmediate).toHaveBeenCalledTimes(1);
});

it('keeps unacknowledged usage and drains concurrent commits once', async () => {
  const { client, changeAppState } = await startService();
  const sending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate
    .mockReturnValueOnce(sending.promise)
    .mockResolvedValueOnce({ success: true, count: 0 });
  await record('first');
  await record('second', 20);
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
    ['token_usage', { ...usage, input_tokens: 20 }, expect.any(Date)],
  ]);
  expect(usageCount()).toBe(0);
});

it('revokes delivery in the preference transaction even without a running sender', async () => {
  const { service } = await startService();
  const consentId = service.currentConsentId!;
  await service._doStop();
  await record('pending');
  await db.dbService.withWriteTx((tx) => enqueueActivationTx(tx, Date.now()));
  const preference = new PreferenceService(db.dbService);
  await preference._doInit();
  try {
    db.failWriteTxCommit(new Error('Rollback'));
    await expect(preference.set('app.privacy.data_collection.enabled', false)).rejects.toThrow(
      'Rollback',
    );
    expect(usageCount()).toBe(1);
    expect(await pendingActivation(db.database, consentId)).toBeDefined();
    await preference.set('app.privacy.data_collection.enabled', false);
    expect(usageCount()).toBe(0);
    expect(await pendingActivation(db.database, consentId)).toBeUndefined();
  } finally {
    await preference._doStop();
  }
});

it('keeps delayed receipts local across revocation and fences the old response from a new opt-in', async () => {
  const { service, client, preference } = await startService();
  const oldConsent = service.currentConsentId!;
  const old = Promise.withResolvers<{ success: boolean; count: number }>();
  const current = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  await record('first');
  await record('second');
  await preference.set('app.privacy.data_collection.enabled', false as never);
  await settle();
  expect(usageCount()).toBe(0);
  const disabled = invocation('disabled');
  await preference.set('app.privacy.data_collection.enabled', true as never);
  await settle();
  expect(service.currentConsentId).not.toBe(oldConsent);
  expect(await aiUsageRecordService.recordInvocations([disabled], null)).toBe(true);
  expect(await aiUsageRecordService.recordInvocations([invocation('old')], oldConsent)).toBe(true);
  await settle();
  expect(db.sqlite.prepare('SELECT count(*) AS n FROM ai_usage_record').get()?.n).toBe(4);
  expect(usageCount()).toBe(0);
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
  await record('new');
  old.resolve({ success: true, count: 1 });
  await settle();
  expect(usageCount()).toBe(1);
  current.resolve({ success: true, count: 1 });
  await settle();
  expect(client.sendImmediate).toHaveBeenCalledTimes(2);
  expect(usageCount()).toBe(0);
});

it('never replays old usage under a paired identity and skips permanent rejections', async () => {
  const { service, client, changeAppState } = await startService();
  const original = service.currentConsentId!;
  client.sendImmediate.mockRejectedValueOnce(Object.assign(new Error('Busy'), { status: 429 }));
  await record('old');
  expect(usageCount()).toBe(1);
  await service.adoptClientId(DESKTOP_CLIENT_ID);
  await aiUsageRecordService.recordInvocations([invocation('delayed')], original);
  changeAppState('active');
  await settle();
  expect(usageCount()).toBe(0);
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
  client.sendImmediate.mockRejectedValueOnce(Object.assign(new Error('Rejected'), { status: 400 }));
  await record('rejected');
  await record('healthy', 12);
  expect(client.sendImmediate).toHaveBeenCalledTimes(3);
  expect(usageCount()).toBe(0);
});

it('filters invalid or expired entries and sends only allowed wire fields', async () => {
  const { service, changeAppState, client } = await startService();
  const occurredAt = Date.now() - 1000;
  const items = [
    { occurredAt: 1, data: usage },
    { occurredAt, data: { ...usage, output_tokens: -2 } },
    { occurredAt, data: { ...usage, text: 'never upload' } },
  ];
  items.forEach((item, index) =>
    db.sqlite
      .prepare('INSERT INTO app_state(key,value,created_at,updated_at) VALUES (?,?,1,1)')
      .run('analytics.usage.' + index, JSON.stringify(item)),
  );
  changeAppState('active');
  await settle();
  expect(client.sendImmediate.mock.calls).toEqual([['token_usage', usage, new Date(occurredAt)]]);
  expect(await nextUsage(db.database, service.currentConsentId!)).toBeUndefined();
});

it('maps assistant usage, excludes empty and local embedding calls and detaches on stop', async () => {
  const { service, client } = await startService();
  const call = invocation('assistant');
  const embedding = invocation('embedding');
  await aiUsageRecordService.recordInvocations([
    { ...call, context: { ...call.context, source: null }, usage: { outputTokens: 5 } },
    { ...invocation('empty'), usage: {} },
    { ...embedding, context: { ...embedding.context, providerId: 'local-embedding' } },
  ]);
  await settle();
  expect(client.sendImmediate.mock.calls).toEqual([
    [
      'token_usage',
      { ...usage, input_tokens: 0, output_tokens: 5, source: 'chat' },
      expect.any(Date),
    ],
  ]);
  expect(client.trackTokenUsage).not.toHaveBeenCalled();
  await service._doStop();
  await record('after-stop');
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
});
