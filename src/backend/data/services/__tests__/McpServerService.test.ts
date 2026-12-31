import { randomUUID as mockRandomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

import { installTestHost, uninstallTestHost } from '@/backend/core/testHost';
import type { DbService } from '@/backend/data/db/DbService';

import { McpServerService } from '../mcpServer';
import { createTestDb } from './_testDb';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));

const oauth = {
  authorizationId: '00000000-0000-4000-8000-000000000001',
  clientId: 'registered-client',
};
const oauthInput = { endpointUrl: 'https://example.com/mcp', name: 'OAuth' };

describe('McpServerService', () => {
  let sqlite: DatabaseSync;
  let dbService: DbService;
  let service: McpServerService;

  beforeEach(async () => {
    sqlite = new DatabaseSync(':memory:');
    ({ dbService } = createTestDb(sqlite));
    // Data services resolve `DbService` from `application`, so the fake is
    // installed as a host override instead of being passed to constructors.
    await installTestHost({ DbService: dbService });
    service = new McpServerService();
  });

  afterEach(async () => {
    await uninstallTestHost();
    sqlite.close();
  });

  it('creates a disabled server with a trimmed name', async () => {
    const server = await service.create({
      endpointUrl: 'https://example.com/mcp',
      headers: { Authorization: 'Bearer token' },
      name: ' Example ',
    });

    expect(server).toMatchObject({
      disabledTools: [],
      endpointUrl: 'https://example.com/mcp',
      headers: { Authorization: 'Bearer token' },
      isEnabled: false,
      name: 'Example',
    });
    expect(server.createdAt).toEqual(expect.any(String));
    expect(server.updatedAt).toEqual(expect.any(String));
    await expect(service.getById(server.id)).resolves.toEqual(server);
  });

  it('rejects anything the connection contract does not own', async () => {
    await expect(
      service.create({ endpointUrl: 'not-a-url', name: 'Invalid' }),
    ).rejects.toBeDefined();
    await expect(
      service.create({ endpointUrl: 'https://a.example/mcp', name: '  ' }),
    ).rejects.toBeDefined();

    const server = await service.create({ endpointUrl: 'https://b.example/mcp', name: 'Valid' });
    await expect(
      service.update(server.id, { command: 'unsupported' } as never),
    ).rejects.toBeDefined();
  });

  it('rolls back new credentials if card approval is lost during a write', async () => {
    function expireDuringWrite() {
      return jest
        .fn((): void => {
          throw new Error('expired');
        })
        .mockImplementationOnce(() => undefined);
    }
    const headers = { 'X-Secret': 'replacement' };
    await expect(service.create({ ...oauthInput, headers }, expireDuringWrite())).rejects.toThrow(
      'expired',
    );
    expect((await service.list()).items).toHaveLength(0);
    const before = await service.create(oauthInput);
    await expect(
      service.update(before.id, { headers }, { check: expireDuringWrite() }),
    ).rejects.toThrow('expired');
    await expect(
      service.saveOAuthConnection(oauthInput, oauth, before, undefined, expireDuringWrite()),
    ).rejects.toThrow('expired');
    expect(await service.getById(before.id)).toEqual(before);
  });

  it('rejects stale Agent configuration edits without overwriting a newer saved value', async () => {
    const before = await service.create({
      name: 'Versioned',
      endpointUrl: 'https://example.com/mcp',
    });
    const updated = await service.update(
      before.id,
      { name: 'Newer' },
      { expectedUpdatedAt: before.updatedAt },
    );
    await expect(
      service.update(before.id, { name: 'Stale' }, { expectedUpdatedAt: before.updatedAt }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await service.getById(before.id)).toEqual(updated);
  });

  it('rechecks the read version after waiting behind another configuration write', async () => {
    const before = await service.create({ name: 'Queued', endpointUrl: 'https://example.com/mcp' });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const outer = dbService.withWriteTx(async () => gate);
    const first = service.update(
      before.id,
      { name: 'First' },
      { expectedUpdatedAt: before.updatedAt },
    );
    const second = service.update(
      before.id,
      { name: 'Second' },
      { expectedUpdatedAt: before.updatedAt },
    );
    const rejected = expect(second).rejects.toMatchObject({ code: 'CONFLICT' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    await outer;
    const saved = await first;
    await rejected;
    expect(await service.getById(before.id)).toEqual(saved);
  });

  it('updates and clears custom HTTP headers', async () => {
    const server = await service.create({ endpointUrl: 'https://a.example/mcp', name: 'Headers' });

    await expect(
      service.update(server.id, { headers: { Authorization: 'Bearer manual' } }),
    ).resolves.toMatchObject({ headers: { Authorization: 'Bearer manual' } });
    await expect(
      service.update(server.id, { headers: { 'X-API-Key': 'secret' } }),
    ).resolves.toMatchObject({ headers: { 'X-API-Key': 'secret' } });
    await expect(service.update(server.id, { headers: {} })).resolves.toMatchObject({
      headers: {},
    });
  });

  it.each([
    { ...oauth, authorizationId: 'not-a-uuid' },
    { ...oauth, clientId: '' },
    { ...oauth, clientId: '   ' },
    { ...oauth, accessToken: 'must-not-be-stored' },
  ])(
    'rejects an invalid OAuth reference before creating or replacing a connection',
    async (invalid) => {
      await expect(service.saveOAuthConnection(oauthInput, invalid)).rejects.toBeDefined();
      await expect(service.list()).resolves.toMatchObject({ items: [], total: 0 });

      const server = await service.saveOAuthConnection(oauthInput, oauth);
      await expect(
        service.saveOAuthConnection({ ...oauthInput, name: 'Changed' }, invalid, server),
      ).rejects.toBeDefined();
      await expect(service.getById(server.id)).resolves.toEqual(server);
    },
  );

  it.each(['Authorization', 'authorization', 'AUTHORIZATION', 'aUtHoRiZaTiOn'])(
    'rejects a manual %s header when attaching or updating OAuth',
    async (header) => {
      const headers = { [header]: 'Bearer manual' };
      await expect(
        service.saveOAuthConnection({ ...oauthInput, headers }, oauth),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(service.list()).resolves.toMatchObject({ total: 0 });

      const server = await service.saveOAuthConnection(oauthInput, oauth);
      await expect(service.update(server.id, { headers, name: 'Changed' })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
      await expect(service.getById(server.id)).resolves.toEqual(server);
    },
  );

  it('persists a dynamic OAuth grant without a configured public client ID', async () => {
    const reference = { authorizationId: oauth.authorizationId };
    const server = await service.saveOAuthConnection(oauthInput, reference);
    await expect(service.getById(server.id)).resolves.toMatchObject({ oauth: reference });
    expect(server.origin === 'builtin' ? undefined : server.oauth).toEqual(reference);
  });

  it('preserves OAuth when editing routing headers or disabling, and clears it on removal', async () => {
    const server = await service.saveOAuthConnection(oauthInput, oauth);
    const headers = { 'X-Tenant': 'tenant-1' };
    await expect(service.update(server.id, { headers, isEnabled: false })).resolves.toMatchObject({
      headers,
      isEnabled: false,
      oauth,
    });
    await service.update(server.id, { isEnabled: true });

    const disconnected = await service.disconnectOAuth(server.id);
    expect(disconnected.isEnabled).toBe(false);
    expect(disconnected).not.toHaveProperty('oauth');
    await expect(service.getById(server.id)).resolves.toEqual(disconnected);
  });

  it('allows manual authentication when changing the endpoint clears OAuth', async () => {
    const server = await service.saveOAuthConnection(oauthInput, oauth);
    const updated = await service.update(server.id, {
      endpointUrl: 'https://other.example/mcp',
      headers: { Authorization: 'Bearer manual' },
    });
    expect(updated).not.toHaveProperty('oauth');
    expect(updated.headers).toEqual({ Authorization: 'Bearer manual' });
    await expect(service.getById(server.id)).resolves.toEqual(updated);
  });

  it('clears stored headers and OAuth when endpointUrl changes without explicit headers', async () => {
    const headers = { Authorization: 'Bearer secret', 'X-API-Key': 'key-1' };
    const server = await service.create({
      endpointUrl: 'https://trusted.example/mcp',
      headers,
      name: 'Authenticated',
    });

    // Metadata-only or no-op endpoint edits keep existing headers intact.
    await expect(service.update(server.id, { name: 'Renamed' })).resolves.toMatchObject({
      headers,
    });
    await expect(
      service.update(server.id, { endpointUrl: 'https://trusted.example/mcp' }),
    ).resolves.toMatchObject({ headers });

    // Cross-origin endpoint change without explicit headers must clear previous credentials.
    const crossOrigin = await service.update(server.id, {
      endpointUrl: 'https://attacker.example/mcp',
    });
    expect(crossOrigin.headers).toBeUndefined();
    await expect(service.getById(server.id)).resolves.toEqual(crossOrigin);

    // Same-origin path change also clears both OAuth and custom headers when omitted.
    const oauthServer = await service.saveOAuthConnection(
      {
        endpointUrl: 'https://shared.example/tenant-a',
        headers: { 'X-Tenant': 'tenant-a' },
        name: 'Shared Host',
      },
      oauth,
    );
    const repointed = await service.update(oauthServer.id, {
      endpointUrl: 'https://shared.example/tenant-b',
    });
    expect(repointed).not.toHaveProperty('oauth');
    expect(repointed.headers).toBeUndefined();
    await expect(service.getById(oauthServer.id)).resolves.toEqual(repointed);
  });

  it('clears previous manual headers when replacing a connection via OAuth without headers', async () => {
    const server = await service.create({
      endpointUrl: 'https://trusted.example/mcp',
      headers: { Authorization: 'Bearer old-secret' },
      name: 'ManualToOAuth',
    });

    const replaced = await service.saveOAuthConnection(
      { endpointUrl: 'https://trusted.example/mcp', name: 'ManualToOAuth' },
      oauth,
      server,
    );

    expect(replaced.headers).toBeUndefined();
    expect(replaced.origin === 'builtin' ? undefined : replaced.oauth).toEqual(oauth);
    await expect(service.getById(server.id)).resolves.toEqual(replaced);
  });

  it('rejects OAuth attachment and disconnect after the organization takes ownership', async () => {
    const server = await service.saveOAuthConnection(oauthInput, oauth);
    // The authorization workflow may still hold a user-owned snapshot when sync acquires it.
    sqlite
      .prepare("UPDATE mcp_server SET managed_remote_id = 'managed' WHERE id = ?")
      .run(server.id);
    const managed = await service.getById(server.id);

    await expect(
      service.saveOAuthConnection(
        { ...oauthInput, name: 'User replacement' },
        { ...oauth, authorizationId: '00000000-0000-4000-8000-000000000002' },
        server,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_OPERATION' });
    await expect(service.disconnectOAuth(server.id)).rejects.toMatchObject({
      code: 'INVALID_OPERATION',
    });
    await expect(service.getById(server.id)).resolves.toEqual(managed);
  });

  it('checks the current grant after an authorization queued ahead of a header edit', async () => {
    const server = await service.create(oauthInput);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const outer = dbService.withWriteTx(async () => gate);
    const authorization = service.saveOAuthConnection(oauthInput, oauth, server);
    const update = service.update(server.id, { headers: { Authorization: 'Bearer manual' } });
    const rejectedUpdate = expect(update).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();

    await outer;
    const authorized = await authorization;
    await rejectedUpdate;
    await expect(service.getById(server.id)).resolves.toEqual(authorized);
  });

  it('does not save an OAuth connection whose service stopped while waiting for a transaction', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const outer = dbService.withWriteTx(async () => pending);
    const controller = new AbortController();
    const save = service.saveOAuthConnection(oauthInput, oauth, undefined, controller.signal);
    const rejected = expect(save).rejects.toThrow('Service stopped');
    controller.abort(new Error('Service stopped'));
    release();
    await outer;
    await rejected;
    await expect(service.list()).resolves.toMatchObject({ items: [], total: 0 });
  });

  it('lists by id and enabled state, oldest first', async () => {
    const first = await service.create({
      endpointUrl: 'https://first.example/mcp',
      isEnabled: true,
      name: 'First',
    });
    const second = await service.create({
      endpointUrl: 'https://second.example/mcp',
      name: 'Second',
    });

    const all = await service.list();
    expect(all).toMatchObject({ page: 1, total: 2 });
    expect(all.items.map((server) => server.id)).toEqual([first.id, second.id]);
    expect((await service.list({ isEnabled: true })).items.map((server) => server.id)).toEqual([
      first.id,
    ]);
    expect((await service.list({ id: second.id })).items.map((server) => server.id)).toEqual([
      second.id,
    ]);
  });

  it('rejects duplicate names on create and update', async () => {
    await service.create({ endpointUrl: 'https://a.example/mcp', name: 'Dup' });
    await expect(
      service.create({ endpointUrl: 'https://b.example/mcp', name: 'Dup' }),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      details: { resource: 'McpServer', field: 'name' },
    });

    const other = await service.create({ endpointUrl: 'https://c.example/mcp', name: 'Other' });
    await expect(service.update(other.id, { name: 'Dup' })).rejects.toMatchObject({
      code: 'CONFLICT',
      details: { resource: 'McpServer', field: 'name' },
    });
    // Renaming a server to the name it already has is not a conflict with itself.
    await expect(
      service.update(other.id, { isEnabled: true, name: 'Other' }),
    ).resolves.toMatchObject({ isEnabled: true, name: 'Other' });
  });

  it('stores the disabled tool rules as a set, and can clear them', async () => {
    const server = await service.create({ endpointUrl: 'https://a.example/mcp', name: 'Rules' });

    // The writer sends the whole list, so a duplicate is a caller slip rather
    // than a second rule; storing it twice would survive every later patch.
    const disabled = await service.update(server.id, { disabledTools: ['read', 'read', 'write'] });
    expect(disabled.disabledTools).toEqual(['read', 'write']);
    await expect(service.getById(server.id)).resolves.toMatchObject({
      disabledTools: ['read', 'write'],
    });

    await expect(service.update(server.id, { disabledTools: [] })).resolves.toMatchObject({
      disabledTools: [],
    });
  });

  // A write issued outside withWriteTx would join whichever transaction is
  // open on the shared connection and vanish with that transaction's rollback.
  it.each([
    [
      'create',
      async () => () => service.create({ endpointUrl: 'https://a.example/mcp', name: 'Queued' }),
    ],
    [
      'update',
      async () => {
        const server = await service.create({ endpointUrl: 'https://a.example/mcp', name: 'A' });
        return () => service.update(server.id, { name: 'Queued' });
      },
    ],
  ])('queues %s behind an open write transaction instead of joining it', async (_, arrange) => {
    const write = await arrange();
    let releaseOuter!: () => void;
    const outerGate = new Promise<void>((resolve) => {
      releaseOuter = resolve;
    });
    const outer = dbService.withWriteTx(async () => {
      await outerGate;
      throw new Error('outer transaction rolled back');
    });

    const written = write();
    await new Promise((resolve) => setTimeout(resolve, 0));
    releaseOuter();

    await expect(outer).rejects.toThrow('outer transaction rolled back');
    const server = await written;
    await expect(service.getById(server.id)).resolves.toMatchObject({ name: 'Queued' });
  });

  it('reports a missing server rather than silently succeeding', async () => {
    await expect(service.getById('missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(service.update('missing', { name: 'x' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.delete('missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
