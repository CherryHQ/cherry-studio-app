import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { AnalyticsClient } from '@cherrystudio/analytics-client';
import { AppState } from 'react-native';

import { installTestHost, uninstallTestHost } from '@/backend/core/testHost';
import { CacheService, createInMemoryBackendCacheStorage } from '@/backend/data/cache';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import { PreferenceService } from '@/backend/data/preference';
import {
  createTestDb,
  replaceMessageParts,
  type TestDb,
} from '@/backend/data/services/__tests__/_testDb';
import {
  aiUsageRecordService,
  type RecordAiInvocationInput,
} from '@/backend/data/services/aiUsageRecord';
import { analyticsHistory } from '@/backend/data/services/analyticsHistory';
import type { PreferenceSchema } from '@/shared/data/preference';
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
const startedServices: (AnalyticsService | PreferenceService)[] = [];
let db: TestDb;
let cache: CacheService;
let storage: ReturnType<typeof createInMemoryBackendCacheStorage>;
let mockStorageId: string;
jest.mock('@/backend/data/storage/storagePaths', () => ({
  ...jest.requireActual('@/backend/data/storage/storagePaths'),
  getStorageBoot: () => ({ storageId: mockStorageId }),
}));

beforeEach(() => {
  mockStorageId = 'legacy';
  storage = createInMemoryBackendCacheStorage();
  db = createTestDb(new DatabaseSync(':memory:'));
  db.sqlite.exec(`
    INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('agent', 'Agent', 'a0', 1, 1);
    INSERT INTO agent_session (id, agent_id, last_activity_at, created_at, updated_at)
      VALUES ('session', 'agent', 1, 1, 1);
  `);
  let time = Date.now();
  jest.spyOn(Date, 'now').mockImplementation(() => ++time);
});

async function reply(at = Date.now()) {
  const id = mockRandomUUID();
  await db.dbService.withWriteTx(async () => {
    db.sqlite
      .prepare(`INSERT INTO agent_session_message
      (id, session_id, role, data, status, stats, created_at, updated_at)
      VALUES (?, 'session', 'assistant', '{}', 'success', ?, ?, ?)`)
      .run(id, JSON.stringify({ runtimeTiming: { completedAt: at } }), at, at);
    replaceMessageParts(db.sqlite, id, [{ type: 'text', text: 'Private answer', state: 'done' }]);
  });
  publishDataApiChanges(['/agent-sessions', '/agent-sessions/session']);
  await settle();
  return db.sqlite.prepare('SELECT id, status FROM agent_session_message WHERE id=?').get(id);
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
  const state = cache.getPersist('analytics.delivery');
  return state && state !== 'closed' ? state.pending.length : 0;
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
  const insert = db.sqlite.prepare(
    `INSERT OR IGNORE INTO preference (scope, key, value, created_at, updated_at)
       VALUES ('default', ?, ?, 1, 1)`,
  );
  for (const [key, value] of Object.entries(values)) insert.run(key, JSON.stringify(value));
  const preference = new PreferenceService(db.dbService);
  jest.spyOn(preference, 'set');
  return preference;
}

async function startService(
  options: {
    lastActivityDate?: string;
    client?: ReturnType<typeof createClient>;
    preference?: ReturnType<typeof createPreference>;
  } = {},
) {
  cache = new CacheService(storage);
  await cache._doInit();
  if (options.lastActivityDate)
    cache.setPersist('analytics.last_activity_date', options.lastActivityDate);
  const preference = options.preference ?? createPreference();
  startedServices.push(preference);
  await preference._doInit();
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
  return { changeAppState, client, preference, service };
}

afterEach(async () => {
  for (const service of startedServices.splice(0).toReversed()) await service._doStop();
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
  const { client, preference } = await startService();

  expect(preference.set).not.toHaveBeenCalled();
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
  const history = jest.spyOn(analyticsHistory, 'replyTime');
  const { client } = await startService({ preference });

  expect(analyticsClientMock).not.toHaveBeenCalled();
  expect(history).not.toHaveBeenCalled();
  await reply();
  expect(client.sendImmediate).not.toHaveBeenCalled();
  await record('disabled');
  expect(client.sendImmediate).not.toHaveBeenCalled();
});

it('discards queued events when consent is revoked, and keeps the launch report once', async () => {
  const { client, preference } = await startService();

  await preference.set('app.privacy.data_collection.enabled', false);
  await settle();
  expect(client.destroy).toHaveBeenCalledWith(expect.objectContaining({ flush: false }));

  await record('disabled');
  expect(client.sendImmediate).not.toHaveBeenCalled();

  await preference.set('app.privacy.data_collection.enabled', true);
  await settle();
  // A relaunch report per process, not per activation.
  expect(client.trackAppLaunch).toHaveBeenCalledTimes(1);
});

it('reports activity at most once a day', async () => {
  const today = new Date();
  const dateKey = `${today.getFullYear()}-${`${today.getMonth() + 1}`.padStart(2, '0')}-${`${today.getDate()}`.padStart(2, '0')}`;
  const { client } = await startService({ lastActivityDate: dateKey });

  expect(client.trackAppUpdate).not.toHaveBeenCalled();
});

it('ignores an outstanding history read after consent is withdrawn', async () => {
  const history = Promise.withResolvers<number | undefined>();
  jest.spyOn(analyticsHistory, 'replyTime').mockReturnValueOnce(history.promise);
  const { preference, client } = await startService();
  await preference.set('app.privacy.data_collection.enabled', false);
  await settle();
  history.resolve(undefined);
  await reply();
  expect(client.sendImmediate).not.toHaveBeenCalled();
  expect(cache.getPersist('analytics.delivery')).toBeNull();
});

it('discards the old queue even if consent is restored before teardown runs', async () => {
  const { preference, client } = await startService();
  client.sendImmediate.mockRejectedValueOnce(new Error('Offline'));
  await record('pending');
  await Promise.all([
    preference.set('app.privacy.data_collection.enabled', false),
    preference.set('app.privacy.data_collection.enabled', true),
  ]);
  await settle();
  expect(client.destroy).toHaveBeenCalledWith(expect.objectContaining({ flush: false }));
  expect(analyticsClientMock).toHaveBeenCalledTimes(2);
  expect(usageCount()).toBe(0);
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
});

it('recovers the original queue when an optimistic opt-out rolls back while running', async () => {
  const { preference, client, changeAppState } = await startService();
  client.sendImmediate.mockRejectedValue(new Error('Offline'));
  await record('pending');
  await reply();
  const pending = [...client.sendImmediate.mock.calls];
  expect(pending).toHaveLength(2);
  client.sendImmediate.mockClear().mockResolvedValue({ success: true, count: 1 });

  db.failWriteTxCommit(new Error('Rollback'));
  await expect(preference.set('app.privacy.data_collection.enabled', false)).rejects.toThrow(
    'Rollback',
  );
  await settle();
  expect(preference.getCachedValue('app.privacy.data_collection.enabled')).toBe(true);
  expect(client.sendImmediate.mock.calls).toEqual(expect.arrayContaining(pending));
  changeAppState('active');
  await settle();
  expect(client.sendImmediate).toHaveBeenCalledTimes(2);
  expect(usageCount()).toBe(0);
});

it('does not send launch or activity on a failed optimistic opt-in', async () => {
  const preference = createPreference({ 'app.privacy.data_collection.enabled': false });
  const { client } = await startService({ preference });
  db.failWriteTxCommit(new Error('Rollback'));
  await expect(preference.set('app.privacy.data_collection.enabled', true)).rejects.toThrow(
    'Rollback',
  );
  await settle();
  expect(client.trackAppLaunch).not.toHaveBeenCalled();
  expect(client.trackAppUpdate).not.toHaveBeenCalled();
});

it('keeps receipts received while a failed opt-out shuts down the client', async () => {
  const { preference, client } = await startService();
  const sending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate.mockReturnValueOnce(sending.promise);
  await record('sending');
  client.destroy.mockImplementationOnce(async () => {
    sending.resolve({ success: true, count: 1 });
    return createClient().destroy();
  });
  db.failWriteTxCommit(new Error('Rollback'));
  await expect(preference.set('app.privacy.data_collection.enabled', false)).rejects.toThrow(
    'Rollback',
  );
  await settle();
  expect(analyticsClientMock).toHaveBeenCalledTimes(2);
  expect(usageCount()).toBe(0);
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
});

it('does not count an existing user again after upgrading or restarting', async () => {
  await reply();
  const history = jest.spyOn(analyticsHistory, 'replyTime');
  const { service, client } = await startService();
  await reply();
  expect(client.sendImmediate).not.toHaveBeenCalled();
  await service._doStop();
  const restarted = await startService();
  await reply();
  expect(restarted.client.sendImmediate).not.toHaveBeenCalled();
  expect(history).toHaveBeenCalledTimes(1);
});

it('keeps the original observation window if the first identity write fails across restart', async () => {
  const preference = createPreference({ 'app.user.id': '' });
  jest.mocked(preference.set).mockRejectedValue(new Error('Storage unavailable'));
  const { service, client } = await startService({ preference });
  const at = Date.now();
  await reply(at);
  await record('first');
  expect(client.sendImmediate).not.toHaveBeenCalled();
  await service._doStop();

  const restarted = await startService({ preference: createPreference({ 'app.user.id': '' }) });
  const id = jest.mocked(preference.set).mock.calls[0]![1];
  expect(restarted.preference.set).toHaveBeenCalledWith('app.user.id', id);
  expect(restarted.client.sendImmediate.mock.calls).toEqual(
    expect.arrayContaining([
      ['activated', {}, new Date(at)],
      ['token_usage', usage, expect.any(Date)],
    ]),
  );
  expect(restarted.client.sendImmediate).toHaveBeenCalledTimes(2);
});

it('retries failed identity setup on a committed reply without waiting for a restart', async () => {
  const preference = createPreference({ 'app.user.id': 'invalid' });
  jest.mocked(preference.set).mockRejectedValueOnce(new Error('Try again'));
  const { client } = await startService({ preference });
  expect(analyticsClientMock).not.toHaveBeenCalled();
  await reply();
  expect(preference.getCachedValue('app.user.id')).toBe(
    analyticsClientMock.mock.calls[0][0].clientId,
  );
  expect(client.sendImmediate.mock.calls).toEqual([['activated', {}, expect.any(Date)]]);
});

it('does not skip calls committed before a delayed first baseline or include earlier receipts', async () => {
  const beforeConsent = invocation('old');
  const baseline = jest.spyOn(analyticsHistory, 'baseline').mockRejectedValue(new Error('Busy'));
  const { client, service } = await startService();
  const at = Date.now();
  await reply(at);
  const first = invocation('first');
  await aiUsageRecordService.recordInvocations([first, beforeConsent]);
  await settle();
  expect(client.sendImmediate).not.toHaveBeenCalled();
  baseline.mockRestore();
  await record('next', 20);
  const calls = client.sendImmediate.mock.calls;
  expect(calls).toContainEqual(['activated', {}, new Date(at)]);
  expect(calls.filter(([event]) => event === 'token_usage')).toEqual([
    ['token_usage', usage, new Date(first.completedAt)],
    ['token_usage', { ...usage, input_tokens: 20 }, expect.any(Date)],
  ]);
  expect(calls).toHaveLength(3);
  await service._doStop();
  expect((await startService()).client.sendImmediate).not.toHaveBeenCalled();
});

it('isolates a broken history read and retries from the saved reply without blocking usage', async () => {
  const history = jest
    .spyOn(analyticsHistory, 'replyTime')
    .mockRejectedValue(new Error('Unavailable'));
  const { client, changeAppState } = await startService();
  const message = await reply();
  expect(message?.status).toBe('success');
  await record('without-history');
  expect(client.sendImmediate.mock.calls.map(([kind]) => kind)).toEqual(['token_usage']);
  history.mockRestore();
  changeAppState('active');
  await settle();
  expect(client.sendImmediate.mock.calls.map(([kind]) => kind)).toEqual([
    'token_usage',
    'activated',
  ]);
});

it('sends one content-free activation independently of usage and remembers the acknowledgement', async () => {
  const { client, service, changeAppState } = await startService();
  const pending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate.mockReturnValueOnce(pending.promise);
  await record('in-flight');
  await reply();
  await reply();
  changeAppState('active');
  await settle();
  await reply();
  expect(client.sendImmediate.mock.calls).toEqual([
    ['token_usage', usage, expect.any(Date)],
    ['activated', {}, expect.any(Date)],
  ]);
  pending.resolve({ success: true, count: 1 });
  await settle();

  await service._doStop();
  const restarted = await startService();
  await reply();
  expect(restarted.client.sendImmediate).not.toHaveBeenCalled();
});

it('retries the original first reply on foreground and restart until exactly one event is accepted', async () => {
  const { client, service, changeAppState } = await startService();
  client.sendImmediate.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({
    success: true,
    count: 0,
  });
  await reply();
  await settle();
  const original = client.sendImmediate.mock.calls[0]!;
  changeAppState('active');
  await settle();
  expect(client.sendImmediate.mock.calls).toEqual([original, original]);

  await service._doStop();
  const restarted = await startService();
  restarted.changeAppState('active');
  expect(restarted.client.sendImmediate.mock.calls).toEqual([original]);
});

it('drops a pending reply on withdrawal and does not backfill replies made without consent', async () => {
  const { client, preference, changeAppState } = await startService();
  const sending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate.mockReturnValueOnce(sending.promise);
  await reply();
  await preference.set('app.privacy.data_collection.enabled', false);
  await settle();
  expect(cache.getPersist('analytics.delivery')).toBe('closed');
  await reply();
  await preference.set('app.privacy.data_collection.enabled', true);
  await settle();
  sending.resolve({ success: true, count: 1 });
  await settle();
  changeAppState('active');
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
  await reply();
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
});

it('never replays a pending mobile reply under a paired desktop identity', async () => {
  const { service, client, changeAppState } = await startService();
  client.sendImmediate.mockRejectedValueOnce(new Error('Offline'));
  await reply();
  await settle();
  await service.adoptClientId(DESKTOP_CLIENT_ID);
  changeAppState('active');
  await reply();
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
});

it('does not redate a first reply that is too old for the events endpoint', async () => {
  const { service, client } = await startService();
  client.sendImmediate.mockRejectedValueOnce(new Error('Offline'));
  await reply();
  await service._doStop();
  const later = Date.now() + 36 * 86400000;
  jest.spyOn(Date, 'now').mockReturnValue(later);
  const restarted = await startService();
  await reply();
  expect(restarted.client.sendImmediate).not.toHaveBeenCalled();
});

it('drains events under the old identity before adopting the desktop one', async () => {
  const { client, preference, service } = await startService();

  await service.adoptClientId(DESKTOP_CLIENT_ID);

  expect(client.flush).toHaveBeenCalled();
  expect(client.flush.mock.invocationCallOrder[0]).toBeLessThan(
    client.setClientId.mock.invocationCallOrder[0],
  );
  expect(client.setClientId).toHaveBeenCalledWith(DESKTOP_CLIENT_ID);
  expect(preference.getCachedValue('app.user.id')).toBe(DESKTOP_CLIENT_ID);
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

  await preference.set('app.privacy.data_collection.enabled', false);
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

it('recovers commits after a crash before either notification, without double counting a replay', async () => {
  const { service, client } = await startService();
  await service._doStop();
  const at = Date.now();
  await reply(at);
  const call = invocation('committed', at);
  for (let i = 0; i < 2; i++)
    expect(await aiUsageRecordService.recordInvocations([call])).toBe(true);
  expect(usageCount()).toBe(0);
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
  restarted.changeAppState('active');
  await settle();
  expect(restarted.client.sendImmediate).toHaveBeenCalledTimes(2);
});

it('never reports a rolled-back message or invocation and accepts a successful retry', async () => {
  const { client, changeAppState } = await startService();
  db.failWriteTxCommit(new Error('Disk full'));
  await expect(reply()).rejects.toThrow('Disk full');
  db.failWriteTxCommit(new Error('Disk full'));
  const call = invocation('rollback');
  expect(await aiUsageRecordService.recordInvocations([call])).toBe(false);
  changeAppState('active');
  await settle();
  expect(client.sendImmediate).not.toHaveBeenCalled();
  expect(await aiUsageRecordService.recordInvocations([call])).toBe(true);
  await settle();
  await reply();
  expect(client.sendImmediate.mock.calls.map(([kind]) => kind)).toEqual([
    'token_usage',
    'activated',
  ]);
});

it('a throwing analytics cache cannot roll back the final answer or the local ledger', async () => {
  const { changeAppState, client } = await startService();
  const unavailable = jest.spyOn(cache, 'setPersist').mockImplementation(() => {
    throw new Error('Analytics unavailable');
  });
  const message = await reply();
  await record('still-committed');
  expect(message?.status).toBe('success');
  expect(db.sqlite.prepare('SELECT COUNT(*) AS n FROM ai_usage_record').get()?.n).toBe(1);
  expect(client.sendImmediate).not.toHaveBeenCalled();
  unavailable.mockRestore();
  changeAppState('active');
  await settle();
  expect(client.sendImmediate).toHaveBeenCalledTimes(2);
});

it('leaves an unreadable checkpoint intact and resumes the original queue when storage recovers', async () => {
  const { service, client } = await startService();
  client.sendImmediate.mockRejectedValue(new Error('Offline'));
  await reply();
  await record('pending');
  await service._doStop();
  const read = storage.getString;
  const saved = read('analytics.delivery');
  const unavailable = jest.spyOn(storage, 'getString').mockImplementation((key) => {
    if (key === 'analytics.delivery') throw new Error('Read failed');
    return read(key);
  });
  const restarted = await startService({ lastActivityDate: '2000-01-01' });
  expect(read('analytics.delivery')).toBe(saved);
  expect(restarted.client.trackAppLaunch).toHaveBeenCalledTimes(1);
  expect(restarted.client.trackAppUpdate).toHaveBeenCalledTimes(1);
  expect(restarted.client.sendImmediate).not.toHaveBeenCalled();
  unavailable.mockRestore();
  restarted.changeAppState('active');
  await settle();
  expect(restarted.client.sendImmediate.mock.calls).toEqual(
    expect.arrayContaining(client.sendImmediate.mock.calls),
  );
  expect(restarted.client.sendImmediate).toHaveBeenCalledTimes(2);
  expect(restarted.client.trackAppLaunch).toHaveBeenCalledTimes(1);
  expect(restarted.client.trackAppUpdate).toHaveBeenCalledTimes(1);
});

it('reports activity with the saved identity while the initial checkpoint is unwritable', async () => {
  const write = storage.set;
  const disk = jest.spyOn(storage, 'set').mockImplementation((key, value) => {
    if (key === 'analytics.delivery') throw new Error('Disk full');
    write(key, value);
  });
  const { client, changeAppState } = await startService();
  await record('pending');
  expect(client.trackAppLaunch).toHaveBeenCalledTimes(1);
  expect(client.trackAppUpdate).toHaveBeenCalledTimes(1);
  expect(client.sendImmediate).not.toHaveBeenCalled();
  disk.mockRestore();
  changeAppState('active');
  await settle();
  expect(client.sendImmediate.mock.calls).toEqual([['token_usage', usage, expect.any(Date)]]);
  expect(analyticsClientMock).toHaveBeenCalledTimes(1);
});

it('persists an acknowledged activation on the next wake after a failed disk write', async () => {
  const { service, client, changeAppState } = await startService();
  const sending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate.mockReturnValueOnce(sending.promise);
  const at = Date.now();
  await reply(at);
  const disk = jest.spyOn(storage, 'set').mockImplementation(() => {
    throw new Error('Disk full');
  });
  sending.resolve({ success: true, count: 1 });
  await settle();
  expect(JSON.parse(storage.getString('analytics.delivery')!).activation).toBe(at);
  disk.mockRestore();
  changeAppState('active');
  await settle();
  expect(JSON.parse(storage.getString('analytics.delivery')!).activation).toBe('closed');
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
  await service._doStop();
  expect((await startService()).client.sendImmediate).not.toHaveBeenCalled();
});

it('retries a failed usage acknowledgement write on shutdown without sending again', async () => {
  const { service, client } = await startService();
  const sending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate.mockReturnValueOnce(sending.promise);
  await record('acknowledged');
  const disk = jest.spyOn(storage, 'set').mockImplementation(() => {
    throw new Error('Disk full');
  });
  sending.resolve({ success: true, count: 1 });
  await settle();
  expect(JSON.parse(storage.getString('analytics.delivery')!).pending).toHaveLength(1);
  disk.mockRestore();
  await service._doStop();
  expect((await startService()).client.sendImmediate).not.toHaveBeenCalled();
});

it('records acknowledgements received during SDK shutdown without starting the next send', async () => {
  const { service, client } = await startService();
  const sending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate.mockReturnValueOnce(sending.promise).mockReturnValueOnce(sending.promise);
  await record('sending');
  await reply();
  await record('next', 20);
  client.destroy.mockImplementationOnce(async () => {
    sending.resolve({ success: true, count: 1 });
    await settle();
    return createClient().destroy();
  });
  await service._doStop();
  expect(client.destroy).toHaveBeenCalledWith({ flush: true, timeoutMs: 3000 });
  expect(client.sendImmediate).toHaveBeenCalledTimes(2);
  const restarted = await startService();
  expect(restarted.client.sendImmediate.mock.calls).toEqual([
    ['token_usage', { ...usage, input_tokens: 20 }, expect.any(Date)],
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

it('consumes one overlapping wake even after failure and drains concurrent commits once', async () => {
  const { client, changeAppState } = await startService();
  const sending = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate
    .mockReturnValueOnce(sending.promise)
    .mockResolvedValueOnce({ success: true, count: 0 });
  await record('first');
  await record('second', 20);
  changeAppState('active');
  await settle();
  expect(client.sendImmediate).toHaveBeenCalledTimes(1);
  sending.reject(new Error('Offline'));
  await settle();
  const first = client.sendImmediate.mock.calls[0]!;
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

it('invalidates pending reports if consent changed while the sender was stopped', async () => {
  const { service, client, preference } = await startService();
  client.sendImmediate.mockRejectedValue(new Error('Offline'));
  await record('pending');
  await reply();
  await service._doStop();
  db.failWriteTxCommit(new Error('Rollback'));
  await expect(preference.set('app.privacy.data_collection.enabled', false)).rejects.toThrow(
    'Rollback',
  );
  expect(usageCount()).toBe(1);
  await preference.set('app.privacy.data_collection.enabled', false);
  await preference.set('app.privacy.data_collection.enabled', true);
  const restarted = await startService();
  expect(restarted.client.sendImmediate).not.toHaveBeenCalled();
  expect(usageCount()).toBe(0);
});

it('keeps delayed receipts local across revocation and fences the old response from a new opt-in', async () => {
  const { client, preference } = await startService();
  const delayed = invocation('old');
  const old = Promise.withResolvers<{ success: boolean; count: number }>();
  const current = Promise.withResolvers<{ success: boolean; count: number }>();
  client.sendImmediate.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  await record('first');
  await record('second');
  await preference.set('app.privacy.data_collection.enabled', false);
  await settle();
  expect(usageCount()).toBe(0);
  const disabled = invocation('disabled');
  await preference.set('app.privacy.data_collection.enabled', true);
  await settle();
  expect(await aiUsageRecordService.recordInvocations([disabled])).toBe(true);
  expect(await aiUsageRecordService.recordInvocations([delayed])).toBe(true);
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
  const delayed = invocation('delayed');
  client.sendImmediate.mockRejectedValueOnce(Object.assign(new Error('Busy'), { status: 429 }));
  await record('old');
  expect(usageCount()).toBe(1);
  await service.adoptClientId(DESKTOP_CLIENT_ID);
  await aiUsageRecordService.recordInvocations([delayed]);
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

it('filters invalid or expired cache entries and sends only allowed wire fields', async () => {
  const { service } = await startService();
  await service._doStop();
  const occurredAt = Date.now();
  storage.set(
    'analytics.delivery',
    JSON.stringify({
      ...JSON.parse(storage.getString('analytics.delivery')!),
      pending: [
        { occurredAt: 1, data: usage },
        { occurredAt, data: { ...usage, output_tokens: -2 } },
        { occurredAt, data: { ...usage, text: 'never upload' } },
      ],
    }),
  );
  const { client } = await startService();
  expect(client.sendImmediate.mock.calls).toEqual([['token_usage', usage, new Date(occurredAt)]]);
  expect(usageCount()).toBe(0);
});

it('restores only the device queue, skips imported usage and preserves its activation', async () => {
  const { service, client } = await startService();
  await reply();
  client.sendImmediate.mockRejectedValueOnce(new Error('Offline'));
  await record('pending');
  await service._doStop();
  mockStorageId = mockRandomUUID();
  cache.resetForRestore();
  db.sqlite.exec('DELETE FROM agent_session_message; DELETE FROM ai_usage_record');
  await record('imported', 22);
  const restored = await startService();
  await reply();
  await record('fresh', 33);
  expect(restored.client.sendImmediate.mock.calls).toEqual([
    ['token_usage', usage, expect.any(Date)],
    ['token_usage', { ...usage, input_tokens: 33 }, expect.any(Date)],
  ]);
});

it.each(['foreground', 'restart', 'renewed consent'])(
  'recovers local calls after a delayed restore read on %s',
  async (retry) => {
    const { service, client } = await startService();
    client.sendImmediate.mockRejectedValueOnce(new Error('Offline'));
    await record('pending');
    await service._doStop();
    mockStorageId = mockRandomUUID();
    cache.resetForRestore();
    db.sqlite.exec('DELETE FROM ai_usage_record');
    // The sending device's clock is ahead. Time alone cannot identify the imported row.
    await aiUsageRecordService.recordInvocations([invocation('imported', Date.now() + 60_000, 22)]);
    const baseline = jest.spyOn(analyticsHistory, 'baseline').mockRejectedValue(new Error('Busy'));
    const restored = await startService();
    await record('first-local', 33);
    await record('second-local', 44);
    expect(restored.client.sendImmediate).not.toHaveBeenCalled();
    baseline.mockRestore();
    if (retry !== 'foreground') await restored.service._doStop();
    if (retry === 'renewed consent') {
      await restored.preference.set('app.privacy.data_collection.enabled', false);
      await restored.preference.set('app.privacy.data_collection.enabled', true);
      const restarted = await startService();
      await record('new', 55);
      expect(restarted.client.sendImmediate.mock.calls).toEqual([
        ['token_usage', { ...usage, input_tokens: 55 }, expect.any(Date)],
      ]);
      return;
    }
    const resumed = retry === 'restart' ? await startService() : restored;
    resumed.changeAppState('active');
    await settle();
    expect(resumed.client.sendImmediate.mock.calls).toEqual([
      ['token_usage', usage, expect.any(Date)],
      ['token_usage', { ...usage, input_tokens: 33 }, expect.any(Date)],
      ['token_usage', { ...usage, input_tokens: 44 }, expect.any(Date)],
    ]);
  },
);

it('recovers delayed invocations in insertion order, even with earlier completion times', async () => {
  const { client } = await startService();
  const late = invocation('late');
  await record('early', 20);
  await aiUsageRecordService.recordInvocations([late]);
  await settle();
  expect(client.sendImmediate.mock.calls).toEqual([
    ['token_usage', { ...usage, input_tokens: 20 }, expect.any(Date)],
    ['token_usage', usage, new Date(late.completedAt)],
  ]);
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
