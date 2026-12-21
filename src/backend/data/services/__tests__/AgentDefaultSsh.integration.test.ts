import { DatabaseSync } from 'node:sqlite';

import { subscribeDataApiChanges } from '@/backend/data/dataApiChanges';

import { createTestAgentService } from './_testAgentService';
import { createTestDb } from './_testDb';

const routerId = '00000000-0000-4000-8000-000000000001';
const otherId = '00000000-0000-4000-8000-000000000002';

test('persists, changes and clears the default without overwriting another profile', async () => {
  const database = new DatabaseSync(':memory:');
  try {
    const { dbService } = createTestDb(database);
    const service = createTestAgentService(dbService);
    const { id } = await service.create({
      name: 'Operations',
      model: null,
      defaultSshProfileId: routerId,
    });
    const reload = () => createTestAgentService(dbService).getById(id);
    await expect(reload()).resolves.toMatchObject({ defaultSshProfileId: routerId });
    await expect(service.getDefaultSshProfileId(id)).resolves.toBe(routerId);

    await service.update(id, { mode: 'minimal' });
    await expect(service.getDefaultSshProfileId(id)).resolves.toBeNull();
    await service.update(id, { mode: 'standard' });
    await expect(service.getDefaultSshProfileId(id)).resolves.toBe(routerId);

    await service.update(id, { name: 'Router' });
    await expect(reload()).resolves.toMatchObject({ defaultSshProfileId: routerId });

    await service.update(id, { defaultSshProfileId: otherId });
    await expect(service.clearDefaultSshProfile(id, routerId)).resolves.toBe(false);
    await expect(reload()).resolves.toMatchObject({ defaultSshProfileId: otherId });

    await expect(service.clearDefaultSshProfile(id, otherId)).resolves.toBe(true);
    await expect(service.clearDefaultSshProfile(id, otherId)).resolves.toBe(false);
    await expect(reload()).resolves.toMatchObject({ defaultSshProfileId: null });

    await service.update(id, { defaultSshProfileId: routerId });
    await service.update(id, { defaultSshProfileId: null });
    await expect(reload()).resolves.toMatchObject({ defaultSshProfileId: null });
  } finally {
    database.close();
  }
});

test('clears the profile from all non-deleted Agents and publishes their changes', async () => {
  const database = new DatabaseSync(':memory:');
  const onChanges = jest.fn<void, [readonly string[]]>();
  const unsubscribe = subscribeDataApiChanges(onChanges);
  try {
    const { dbService } = createTestDb(database);
    const service = createTestAgentService(dbService);
    const first = await service.create({
      name: 'Operations',
      model: null,
      defaultSshProfileId: routerId,
    });
    const second = await service.create({
      name: 'Support',
      model: null,
      defaultSshProfileId: routerId,
    });
    const unrelated = await service.create({
      name: 'Other',
      model: null,
      defaultSshProfileId: otherId,
    });
    const deleted = await service.create({
      name: 'Deleted',
      model: null,
      defaultSshProfileId: routerId,
    });
    await service.delete(deleted.id);
    onChanges.mockClear();

    await expect(service.clearDefaultSshProfiles(routerId)).resolves.toBe(2);
    await expect(service.clearDefaultSshProfiles(routerId)).resolves.toBe(0);

    for (const agent of [first, second]) {
      const updated = await service.getById(agent.id);
      expect(updated.defaultSshProfileId).toBeNull();
      expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(agent.updatedAt));
    }
    await expect(service.getById(unrelated.id)).resolves.toEqual(unrelated);
    await expect(service.getById(deleted.id, { includeDeleted: true })).resolves.toMatchObject({
      defaultSshProfileId: routerId,
    });
    expect(onChanges).toHaveBeenCalledTimes(1);
    expect([...onChanges.mock.calls[0]![0]].sort()).toEqual(
      ['/agents', `/agents/${first.id}`, `/agents/${second.id}`].sort(),
    );
  } finally {
    unsubscribe();
    database.close();
  }
});
