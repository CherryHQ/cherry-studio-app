import { DatabaseSync } from 'node:sqlite';

import { PreferenceService } from '@/backend/data/preference';
import { createTestDb } from '@/backend/data/services/__tests__/_testDb';
import { ThemeMode } from '@/shared/data/preference';

test('conditional preferences read committed values and publish an entire batch only after commit', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    const { dbService, failWriteTxCommit } = createTestDb(sqlite);
    const service = new PreferenceService(dbService);
    await service._doInit();
    const keys = ['ui.theme_mode', 'ui.haptics.enabled'] as const;
    const saved = await service.getCommitted(keys);
    const changes = {
      'ui.theme_mode': saved['ui.theme_mode'] === ThemeMode.dark ? ThemeMode.light : ThemeMode.dark,
      'ui.haptics.enabled': !saved['ui.haptics.enabled'],
    };
    const other = new PreferenceService(dbService);
    await other._doInit();
    failWriteTxCommit(new Error('commit interrupted'));
    await expect(service.setIfUnchanged(changes, saved)).rejects.toThrow('commit interrupted');
    expect(await service.getCommitted(keys)).toEqual(saved);
    expect(service.getMultipleRawCached(keys)).toEqual(saved);
    await service.setIfUnchanged(changes, saved);
    expect(service.getMultipleRawCached(keys)).toEqual(changes);
    expect(await other.getCommitted(keys)).toEqual(changes);
    await expect(other.setIfUnchanged(changes, saved)).rejects.toThrow();
    await service.setIfUnchanged(
      { 'ui.theme_mode': saved['ui.theme_mode'] },
      { 'ui.theme_mode': changes['ui.theme_mode'] },
    );
    expect(await service.getCommitted(keys)).toEqual({
      ...changes,
      'ui.theme_mode': saved['ui.theme_mode'],
    });
  } finally {
    sqlite.close();
  }
});
