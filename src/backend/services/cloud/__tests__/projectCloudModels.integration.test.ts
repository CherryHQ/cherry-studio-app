import { DatabaseSync } from 'node:sqlite';

import { eq } from 'drizzle-orm';

import { userModelTable, userProviderTable } from '@/backend/data/db/schemas';
import { cloudProviderSeed } from '@/backend/data/db/seeding/seeders/cloudProviderSeed';
import { SeedRunner } from '@/backend/data/db/seeding/SeedRunner';
import { createTestDb, type TestDb } from '@/backend/data/services/__tests__/_testDb';
import { installProviderRegistryTestSnapshot } from '@/backend/data/services/providerRegistryTestSnapshot';
import { CLOUD_AUTO_MODEL_ID, CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { createUniqueModelId } from '@/shared/data/types/model';

import { projectCloudModels } from '../projectCloudModels';
import { cloudSnapshot } from './_cloudFixtures';

let db: TestDb;
beforeEach(() => {
  installProviderRegistryTestSnapshot();
  db = createTestDb(new DatabaseSync(':memory:'));
});
afterEach(() => db.sqlite.close());

test('sign-out withdraws the managed catalog while retaining historical model identities and user providers', async () => {
  await new SeedRunner(db.dbService).runAll([cloudProviderSeed]);
  await db.database
    .insert(userProviderTable)
    .values({ providerId: 'personal', name: 'My provider', isEnabled: true, orderKey: 'a0' });
  await db.dbService.withWriteTx((tx) =>
    projectCloudModels(tx, 'https://cloud.example', cloudSnapshot().models, () => {}),
  );
  const [before] = await db.database
    .select()
    .from(userModelTable)
    .where(eq(userModelTable.providerId, CLOUD_PROVIDER_ID));
  await db.dbService.withWriteTx((tx) => projectCloudModels(tx, null, [], () => {}));
  const [after] = await db.database
    .select()
    .from(userModelTable)
    .where(eq(userModelTable.id, before.id));
  expect(after).toMatchObject({
    id: before.id,
    name: before.name,
    isEnabled: false,
    isHidden: true,
  });
  expect(
    await db.database
      .select()
      .from(userProviderTable)
      .where(eq(userProviderTable.providerId, 'personal')),
  ).toEqual([expect.objectContaining({ isEnabled: true })]);
  const [provider] = await db.database
    .select()
    .from(userProviderTable)
    .where(eq(userProviderTable.providerId, CLOUD_PROVIDER_ID));
  expect(provider).toMatchObject({
    isEnabled: true,
    apiKeys: [],
    endpointConfigs: {
      'openai-chat-completions': { baseUrl: 'https://cloud.example' },
    },
  });
});

test('a legacy empty catalog starts enabled and a later opt-out survives sync and startup', async () => {
  const cloud = eq(userProviderTable.providerId, CLOUD_PROVIDER_ID);
  await db.database.insert(userProviderTable).values({
    providerId: CLOUD_PROVIDER_ID,
    name: 'CherryAI',
    isEnabled: false,
    orderKey: 'a2',
  });
  const seeds = new SeedRunner(db.dbService);
  await seeds.runAll([cloudProviderSeed]);
  expect(await db.database.select().from(userProviderTable).where(cloud)).toMatchObject([
    { isEnabled: true, orderKey: 'a2' },
  ]);

  await db.database.update(userProviderTable).set({ isEnabled: false }).where(cloud);
  await db.dbService.withWriteTx((tx) =>
    projectCloudModels(tx, 'https://cloud.example', cloudSnapshot().models, () => {}),
  );
  await seeds.runAll([cloudProviderSeed]);
  expect(await db.database.select().from(userProviderTable).where(cloud)).toMatchObject([
    { isEnabled: false },
  ]);

  await db.dbService.withWriteTx((tx) =>
    projectCloudModels(tx, 'https://cloud.example', cloudSnapshot().models, () => {}, [], true),
  );
  expect(await db.database.select().from(userProviderTable).where(cloud)).toMatchObject([
    { isEnabled: true },
  ]);
});

test('an empty catalog revokes only available Cloud rows through one conditional update', async () => {
  await new SeedRunner(db.dbService).runAll([cloudProviderSeed]);
  await db.database
    .insert(userProviderTable)
    .values({ providerId: 'personal', name: 'My provider', orderKey: 'a0' });
  await db.database.insert(userModelTable).values(
    [
      {
        id: 'active',
        providerId: CLOUD_PROVIDER_ID,
        modelId: 'active',
        orderKey: 'a0',
        isHidden: true,
      },
      {
        id: 'visible',
        providerId: CLOUD_PROVIDER_ID,
        modelId: 'visible',
        orderKey: 'a1',
        isEnabled: false,
      },
      {
        id: 'revoked',
        providerId: CLOUD_PROVIDER_ID,
        modelId: 'revoked',
        orderKey: 'a2',
        isEnabled: false,
        isHidden: true,
      },
      { id: 'personal', providerId: 'personal', modelId: 'personal', orderKey: 'a0' },
    ].map((row) => ({ ...row, name: row.modelId, capabilities: [], supportsStreaming: true })),
  );
  const prepare = jest.spyOn(db.sqlite, 'prepare');
  const modelStatements = () =>
    prepare.mock.calls.map(([sql]) => sql).filter((sql) => sql.includes('"user_model"'));
  const revoke = () =>
    db.dbService.withWriteTx((tx) => projectCloudModels(tx, 'https://cloud.example', [], () => {}));

  expect((await revoke()).sort()).toEqual(['active', 'visible']);
  expect(modelStatements()).toEqual([
    expect.stringMatching(
      /^update "user_model" .* where .*"is_enabled".* or .*"is_hidden".* returning "id"$/,
    ),
  ]);
  expect(
    await db.database.select().from(userModelTable).where(eq(userModelTable.id, 'personal')),
  ).toMatchObject([{ isEnabled: true, isHidden: false }]);
  expect(
    await db.database
      .select()
      .from(userProviderTable)
      .where(eq(userProviderTable.providerId, CLOUD_PROVIDER_ID)),
  ).toMatchObject([
    { endpointConfigs: { 'openai-chat-completions': { baseUrl: 'https://cloud.example' } } },
  ]);

  prepare.mockClear();
  await expect(revoke()).resolves.toEqual([]);
  expect(modelStatements()).toHaveLength(1);
});

test('a revoked generation rolls back its catalog writes', async () => {
  await new SeedRunner(db.dbService).runAll([cloudProviderSeed]);
  let checks = 0;
  await expect(
    db.dbService.withWriteTx((tx) =>
      projectCloudModels(tx, 'https://cloud.example', cloudSnapshot().models, () => {
        if (++checks >= 2) throw new Error('account changed');
      }),
    ),
  ).rejects.toThrow('account changed');
  expect(await db.database.select().from(userProviderTable)).toMatchObject([
    { endpointConfigs: null },
  ]);
  expect(await db.database.select().from(userModelTable)).toEqual([]);
});

test('batches new models and writes only changed or newly withdrawn catalog rows', async () => {
  await new SeedRunner(db.dbService).runAll([cloudProviderSeed]);
  const origin = 'https://cloud.example';
  const [template] = cloudSnapshot().models;
  const models = Array.from({ length: 33 }, (_, index) => ({ ...template, id: `model-${index}` }));
  models[0] = { ...template, id: 'o3', capabilities: ['reasoning'] };
  const insert = jest.spyOn(db.database, 'insert');
  const update = jest.spyOn(db.database, 'update');
  const project = (catalog: typeof models) =>
    db.dbService.withWriteTx((tx) => projectCloudModels(tx, origin, catalog, () => {}));

  const ids = await project(models);
  expect(
    await db.database.select().from(userModelTable).where(eq(userModelTable.id, ids[0]!)),
  ).toMatchObject([{ reasoning: expect.any(Object) }]);
  expect(insert.mock.calls.filter(([table]) => table === userModelTable)).toHaveLength(2);
  expect(
    (await db.database.select().from(userModelTable).orderBy(userModelTable.orderKey)).map(
      (row) => row.id,
    ),
  ).toEqual(ids);
  insert.mockClear();
  update.mockClear();

  await project(models);
  expect(insert).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();

  const changed = { ...models[2]!, display_name: 'Updated model' };
  const next = [changed, ...models.slice(3)];
  await project(next);
  expect(update.mock.calls).toEqual([[userModelTable], [userModelTable]]);
  expect(
    await db.database.select().from(userModelTable).where(eq(userModelTable.id, ids[2]!)),
  ).toMatchObject([{ name: 'Updated model', isEnabled: true, isHidden: false }]);
  for (const id of ids.slice(0, 2)) {
    expect(
      await db.database.select().from(userModelTable).where(eq(userModelTable.id, id)),
    ).toMatchObject([{ isEnabled: false, isHidden: true }]);
  }
  update.mockClear();
  await project(next);
  expect(update).not.toHaveBeenCalled();
});

test('clears persisted 8,192 / 128,000 token limits to null when the next Cloud catalog omits them', async () => {
  await new SeedRunner(db.dbService).runAll([cloudProviderSeed]);
  const origin = 'https://cloud.example';
  const [template] = cloudSnapshot().models;
  const initial = [
    { ...template, id: 'cloud-dynamic', context_window: 128_000, max_output_tokens: 8_192 },
  ];
  const [id] = await db.dbService.withWriteTx((tx) =>
    projectCloudModels(tx, origin, initial, () => {}),
  );
  expect(
    await db.database.select().from(userModelTable).where(eq(userModelTable.id, id!)),
  ).toMatchObject([{ contextWindow: 128_000, maxOutputTokens: 8_192 }]);

  await db.dbService.withWriteTx((tx) =>
    projectCloudModels(
      tx,
      origin,
      [{ ...template, id: 'cloud-dynamic', context_window: null, max_output_tokens: null }],
      () => {},
    ),
  );
  expect(
    await db.database.select().from(userModelTable).where(eq(userModelTable.id, id!)),
  ).toMatchObject([{ contextWindow: null, maxOutputTokens: null }]);
});

test('projects virtual auto model with dual endpoints, projects hidden auto candidates, and hides auto when disabled', async () => {
  await new SeedRunner(db.dbService).runAll([cloudProviderSeed]);
  const [template] = cloudSnapshot().models;
  const autoModel = {
    ...template,
    id: CLOUD_AUTO_MODEL_ID,
    display_name: '默认',
    capabilities: ['function-call', 'reasoning', 'file-input'],
  };
  const hiddenCandidate = {
    ...template,
    id: 'translate-only-candidate',
    display_name: 'Translate Candidate',
  };
  await db.dbService.withWriteTx((tx) =>
    projectCloudModels(tx, 'https://cloud.example', [autoModel], () => {}, [hiddenCandidate]),
  );

  const [autoRow] = await db.database
    .select()
    .from(userModelTable)
    .where(eq(userModelTable.id, createUniqueModelId(CLOUD_PROVIDER_ID, CLOUD_AUTO_MODEL_ID)));
  expect(autoRow).toMatchObject({
    name: '默认',
    isEnabled: true,
    isHidden: false,
    endpointTypes: ['anthropic-messages', 'openai-chat-completions'],
  });

  const [hiddenRow] = await db.database
    .select()
    .from(userModelTable)
    .where(
      eq(userModelTable.id, createUniqueModelId(CLOUD_PROVIDER_ID, 'translate-only-candidate')),
    );
  expect(hiddenRow).toMatchObject({
    name: 'Translate Candidate',
    isEnabled: true,
    isHidden: true,
  });

  await db.dbService.withWriteTx((tx) =>
    projectCloudModels(tx, 'https://cloud.example', [template], () => {}),
  );
  const [disabledAutoRow] = await db.database
    .select()
    .from(userModelTable)
    .where(eq(userModelTable.id, createUniqueModelId(CLOUD_PROVIDER_ID, CLOUD_AUTO_MODEL_ID)));
  expect(disabledAutoRow).toMatchObject({
    id: createUniqueModelId(CLOUD_PROVIDER_ID, CLOUD_AUTO_MODEL_ID),
    isEnabled: false,
    isHidden: true,
  });
});
