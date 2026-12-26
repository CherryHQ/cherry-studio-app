import { randomUUID as mockRandomUUID } from 'node:crypto';

import { installTestHost, uninstallTestHost } from '@/backend/core/testHost';
import type { DbService } from '@/backend/data/db/DbService';

import { agentGlobalSkillService } from '../agentGlobalSkill';
import { agentSessionService } from '../agentSession';
import { agentToolBindingService } from '../agentToolBinding';
import { readDiagnosticDataState } from '../diagnosticDataState';
import { readDiagnosticPluginState } from '../diagnosticPluginState';
import { mcpServerService } from '../mcpServer';
import { createQueuedTestDb } from './_queuedDb';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

describe('standalone database reads', () => {
  let db: DbService;
  let store: ReturnType<typeof createQueuedTestDb>;

  beforeEach(async () => {
    store = createQueuedTestDb();
    db = store.dbService;
    await installTestHost({ DbService: db });
    store.sqlite.exec(`
      INSERT INTO agent (id, name, order_key, created_at, updated_at) VALUES ('agent', 'Agent', 'a0', 1, 1);
      INSERT INTO agent_session (id, agent_id, name, is_name_manually_edited, last_activity_at, created_at, updated_at)
      VALUES ('session', 'agent', 'Committed', 0, 1, 1, 1);
    `);
  });

  afterEach(async () => {
    await uninstallTestHost();
    store.sqlite.close();
  });

  it('does not expose a rolled-back session name or a temporarily disabled server', async () => {
    const server = await mcpServerService.create({
      name: 'Server',
      endpointUrl: 'https://example.com/mcp',
      isEnabled: true,
    });
    const changed = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const write = db.withWriteTx(async () => {
      store.sqlite.exec(
        "UPDATE agent_session SET name = 'Temporary'; UPDATE mcp_server SET is_active = 0;",
      );
      changed.resolve();
      await release.promise;
      throw new Error('rollback');
    });
    await changed.promise;
    const read = jest.spyOn(store.database, 'select');
    const results = Promise.all([
      agentSessionService.getById('session'),
      mcpServerService.list({ isEnabled: true }),
      mcpServerService.getById(server.id),
      readDiagnosticPluginState(db),
    ]);
    try {
      expect(read).not.toHaveBeenCalled();
    } finally {
      release.resolve();
      await expect(write).rejects.toThrow('rollback');
    }
    await expect(results).resolves.toMatchObject([
      { name: 'Committed' },
      { items: [{ id: server.id }], total: 1 },
      { isEnabled: true },
      { connections: [{ serverId: server.id, enabled: true }] },
    ]);
  });

  it('keeps related queries under one read and reuses a supplied transaction', async () => {
    const read = jest.spyOn(db, 'withReadDb');
    await agentToolBindingService.list('agent');
    expect(read).toHaveBeenCalledTimes(1);
    await agentGlobalSkillService.listUsableForAgent('agent');
    expect(read).toHaveBeenCalledTimes(2);
    await agentGlobalSkillService.findBuiltInOffer('agent', 'cherry-office');
    expect(read).toHaveBeenCalledTimes(3);
    read.mockRejectedValue(new Error('nested read'));
    await db.withWriteTx(async (tx) => {
      await expect(
        agentGlobalSkillService.findBuiltInOffer('agent', 'cherry-office', tx),
      ).resolves.toBeNull();
    });
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('cancels a diagnostic probe while it waits for an in-flight write', async () => {
    const signal = new AbortController();
    const select = jest.spyOn(store.database, 'select');
    const release = Promise.withResolvers<void>();
    const write = db.withWriteTx(() => release.promise);
    const pending = readDiagnosticDataState(db, undefined, signal.signal);
    signal.abort();
    try {
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      release.resolve();
      await write;
    }
    expect(select).not.toHaveBeenCalled();
    await expect(
      readDiagnosticDataState(db, undefined, new AbortController().signal),
    ).resolves.toEqual({ missingCount: 0 });
    await expect(
      readDiagnosticDataState(
        db,
        {
          entry: 'error',
          feature: 'chat',
          capturedAt: '2026-12-01T00:00:00.000Z',
          executionSource: 'team',
          sessionId: 'remote-team-session',
        },
        new AbortController().signal,
      ),
    ).resolves.toEqual({ missingCount: 0 });
  });
});
