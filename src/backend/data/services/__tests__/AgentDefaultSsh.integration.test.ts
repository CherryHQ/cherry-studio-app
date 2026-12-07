import { DatabaseSync } from 'node:sqlite';

import { AgentService } from '../AgentService';
import { createTestDb } from './_testDb';

const routerId = '00000000-0000-4000-8000-000000000001';
const otherId = '00000000-0000-4000-8000-000000000002';

test('persists, changes and clears the default without overwriting another profile', async () => {
  const database = new DatabaseSync(':memory:');
  try {
    const { dbService } = createTestDb(database);
    const service = new AgentService(dbService);
    const { id } = await service.create({
      name: 'Operations',
      model: null,
      defaultSshProfileId: routerId,
    });
    const reload = () => new AgentService(dbService).getById(id);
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
