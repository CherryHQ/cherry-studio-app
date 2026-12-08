import { randomUUID as mockRandomUUID } from 'node:crypto';

import * as SecureStore from 'expo-secure-store';

import type { DbService } from '@/backend/data/db/DbService';
import { AgentService } from '@/backend/data/services/AgentService';
import { SshProfileService } from '@/backend/data/services/SshProfileService';
import { LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';
import type { SaveSshProfile, SshProfile } from '@/shared/data/types/ssh';

import { getSshNative, type SshNative } from '../../../../../modules/ssh';
import { cacheSshPreview, createSshStagingFile, importSshDownload } from '../sshFileStorage';
import { SshRuntime } from '../SshRuntime';

jest.mock('uuid', () => ({ v4: mockRandomUUID, v7: mockRandomUUID }));
jest.mock('expo-crypto', () => ({ randomUUID: mockRandomUUID }));
jest.mock('../../../../../modules/ssh', () => ({ getSshNative: jest.fn() }));
jest.mock('../sshFileStorage', () => ({
  createSshStagingFile: jest.fn(),
  cacheSshPreview: jest.fn(),
  importSshDownload: jest.fn(),
  stageSshUpload: jest.fn(),
}));
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only',
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const input: SaveSshProfile = {
  profile: {
    name: 'Router',
    host: 'router.local',
    port: 22,
    username: 'admin',
    authMethod: 'password',
  },
  credential: { authMethod: 'password', password: 'test-only-secret' },
};
const noneInput = { profile: { ...input.profile, authMethod: 'none' } } as const;
const fingerprint = 'SHA256:abcdefghijklmnopqrstuvwxyz0123456789ABCDE12';
const outcome = (state: string, error = '') =>
  JSON.stringify({
    state,
    error,
    fingerprint,
    stdout: '',
    stderr: '',
    stdoutBytes: 0,
    stderrBytes: 0,
    exitCode: null,
    truncated: false,
  });
let profileValues: Map<string, string>;
let profiles: SshProfileService;
let profileStorage: { getString(key: string): string | undefined; set: jest.Mock };
let runtime: SshRuntime;
let secrets: Map<string, string>;
const native: jest.Mocked<SshNative> = {
  resultVersion: 2,
  prepare: jest.fn(),
  cancel: jest.fn(),
  run: jest.fn(),
  addListener: jest.fn(),
  respond: jest.fn(),
  closePool: jest.fn(),
  closeAll: jest.fn(),
  maintain: jest.fn(),
};

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(AgentService.prototype, 'clearDefaultSshProfiles').mockResolvedValue(0);
  secrets = new Map();
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
    secrets.set(key, value);
  });
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => secrets.get(key) ?? null);
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => {
    secrets.delete(key);
  });
  jest.mocked(getSshNative).mockReturnValue(native);
  native.prepare.mockReturnValue(true);
  native.maintain.mockResolvedValue(0);
  native.addListener.mockReturnValue({ remove: jest.fn() });
  native.run.mockImplementation(async (_id, options) =>
    outcome(options.probe ? 'probed' : 'unknown'),
  );
  profileValues = new Map();
  profileStorage = {
    getString: (key) => profileValues.get(key),
    set: jest.fn((key: string, value: string) => profileValues.set(key, value)),
  };
  profiles = new SshProfileService(profileStorage);
  runtime = new SshRuntime({} as DbService, { acquire: () => ({ release() {} }) }, profiles);
});
afterEach(async () => {
  await runtime._doStop();
  jest.restoreAllMocks();
});

async function trusted(aiPermissions?: SshProfile['aiPermissions']): Promise<SshProfile> {
  const profile = await runtime.save({ ...input, profile: { ...input.profile, aiPermissions } });
  const probe = await runtime.probe(profile, new AbortController().signal);
  return runtime.trust(probe.token);
}

test('saves only a credential reference in MMKV and never authenticates a host probe', async () => {
  const profile = await runtime.save(input);
  expect([...profileValues.values()].join('')).not.toContain('test-only-secret');
  expect(await new SshProfileService(profileStorage).list()).toEqual([profile]);
  await expect(
    runtime.execute(profile, { command: 'uname -a' }, new AbortController().signal),
  ).rejects.toMatchObject({ code: 'host-key' });
  expect(native.run).not.toHaveBeenCalled();
  await runtime.probe(profile, new AbortController().signal);
  expect(native.run.mock.calls[0]![1]).toEqual({
    host: 'router.local',
    port: 22,
    probe: true,
    timeoutMs: 20000,
  });
  expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
});

test('rejects invented trust tokens and a probe whose configuration changed', async () => {
  await expect(runtime.trust(mockRandomUUID())).rejects.toMatchObject({ code: 'changed' });
  const profile = await runtime.save(input);
  const probe = await runtime.probe(profile, new AbortController().signal);
  await runtime.save({ profile: { ...input.profile, host: 'different.local' }, previous: profile });
  await expect(runtime.trust(probe.token)).rejects.toMatchObject({ code: 'changed' });
});

test('rolls back a replacement secret if the MMKV write fails', async () => {
  const profile = await runtime.save(input);
  const oldSecrets = new Map(secrets);
  profileStorage.set.mockImplementationOnce(() => {
    throw new Error('disk full');
  });
  await expect(
    runtime.save({
      ...input,
      previous: profile,
      credential: { authMethod: 'password', password: 'replacement' },
    }),
  ).rejects.toMatchObject({ code: 'storage' });
  expect(secrets).toEqual(oldSecrets);
  expect(await new SshProfileService(profileStorage).list()).toEqual([profile]);
});

test.each([
  { authMethod: 'password', password: 'test-only-password' },
  { authMethod: 'privateKey', privateKey: 'test-only-key', passphrase: 'test-only-passphrase' },
] as const)(
  'saves a new reference before deleting the stored $authMethod credential when switching to none',
  async (credential) => {
    const profile = await runtime.save({
      profile: { ...input.profile, authMethod: credential.authMethod },
      credential,
    });
    const { credentialReference: oldReference } = await profiles.getRow(profile);
    const oldKey = jest.mocked(SecureStore.setItemAsync).mock.lastCall![0];
    const deleteItem = jest.mocked(SecureStore.deleteItemAsync);

    const updated = await runtime.save({ ...noneInput, previous: profile });

    const row = await profiles.getRow(updated);
    expect(row).toMatchObject({ id: profile.id, authMethod: 'none' });
    expect(row.credentialReference).not.toBe(oldReference);
    expect(deleteItem).toHaveBeenCalledTimes(1);
    expect(deleteItem).toHaveBeenCalledWith(oldKey, { keychainAccessible: 'device-only' });
    expect(profileStorage.set.mock.invocationCallOrder.at(-1)).toBeLessThan(
      deleteItem.mock.invocationCallOrder[0]!,
    );
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
    expect(secrets.size).toBe(0);
    expect(native.closePool).toHaveBeenCalledWith(`${profile.id}:${profile.revision}`);
    await expect(runtime.save({ profile: input.profile, previous: updated })).rejects.toMatchObject(
      {
        code: 'credential',
      },
    );
  },
);

test('keeps the saved none profile when deleting the old credential fails', async () => {
  const profile = await runtime.save(input);
  const { credentialReference: oldReference } = await profiles.getRow(profile);
  const oldSecrets = new Map(secrets);
  jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('keychain unavailable'));

  const updated = await runtime.save({ ...noneInput, previous: profile });

  const row = await profiles.getRow(updated);
  expect(row).toMatchObject({ id: profile.id, authMethod: 'none' });
  expect(row.credentialReference).not.toBe(oldReference);
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledTimes(1);
  expect(secrets).toEqual(oldSecrets);
});

test('keeps the previous profile and credential if persisting the switch to none fails', async () => {
  const profile = await runtime.save(input);
  const oldRow = await profiles.getRow(profile);
  const oldSecrets = new Map(secrets);
  profileStorage.set.mockImplementationOnce(() => {
    throw new Error('disk full');
  });
  await expect(runtime.save({ ...noneInput, previous: profile })).rejects.toMatchObject({
    code: 'storage',
  });
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  expect(secrets).toEqual(oldSecrets);
  await expect(profiles.getRow(profile)).resolves.toEqual(oldRow);
});

test('executes commands and SFTP with none authentication without accessing SecureStore', async () => {
  const signal = new AbortController().signal;
  const saved = await runtime.save(noneInput);
  const probe = await runtime.probe(saved, signal);
  const profile = await runtime.trust(probe.token);
  expect(profile.aiPermissions).toEqual({ read: true, writeAndExecute: false });

  native.run.mockResolvedValueOnce(outcome('exited')).mockResolvedValueOnce(outcome('completed'));
  await expect(runtime.execute(profile, { command: 'pwd' }, signal)).resolves.toMatchObject({
    state: 'exited',
  });
  await expect(
    runtime.files(profile, { operation: 'list', path: '.' }, signal),
  ).resolves.toMatchObject({
    state: 'completed',
  });
  for (const operation of ['exec', 'list']) {
    expect(native.run).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ operation, password: '', privateKey: '' }),
    );
  }
  expect(SecureStore.setItemAsync).not.toHaveBeenCalled();
  expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
});

test('surfaces a native authentication-required result for a none profile', async () => {
  const signal = new AbortController().signal;
  const saved = await runtime.save(noneInput);
  const probe = await runtime.probe(saved, signal);
  const profile = await runtime.trust(probe.token);

  native.run.mockResolvedValueOnce(outcome('not-started', 'authentication-required'));
  await expect(runtime.execute(profile, { command: 'pwd' }, signal)).resolves.toMatchObject({
    state: 'not-started',
    error: 'authentication-required',
  });
});

test('changing AI permissions keeps the selected connection and invalidates old tool calls', async () => {
  const profile = await trusted();
  await runtime.selectTarget('conversation', profile);
  const target = (await runtime.resolveAgentTarget('conversation'))!;
  const aiPermissions = { read: false, writeAndExecute: true };
  const updated = await runtime.save({
    profile: { ...input.profile, aiPermissions },
    previous: profile,
  });
  expect(await runtime.resolveAgentTarget('conversation')).toMatchObject({ profile: updated });
  expect(runtime.getTarget('conversation')?.selectionId).not.toBe(target.selectionId);
  expect(await runtime.listAgentConnections('conversation')).toEqual([
    {
      name: updated.name,
      isEnabled: true,
      hostVerified: true,
      aiPermissions,
      selected: true,
    },
  ]);
  native.run.mockClear();
  await expect(
    runtime.executeForAgent(
      'conversation',
      target,
      { command: 'echo changed' },
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ code: 'changed' });
  expect(native.run).not.toHaveBeenCalled();

  const renamed = await runtime.save({
    profile: { ...input.profile, name: 'Renamed' },
    previous: updated,
  });
  expect(renamed.aiPermissions).toEqual(aiPermissions);
  expect(runtime.getTarget('conversation')).toBeNull();
});

test.each([
  { read: true, writeAndExecute: false },
  { read: false, writeAndExecute: true },
  { read: true, writeAndExecute: true },
  { read: false, writeAndExecute: false },
])(
  'enforces connection AI permissions %j before reading SSH credentials',
  async (aiPermissions) => {
    const profile = await trusted(aiPermissions);
    await runtime.selectTarget('conversation', profile);
    const target = runtime.getTarget('conversation')!;
    const signal = new AbortController().signal;
    native.run.mockResolvedValue(outcome('completed'));

    async function expectAdmission(operation: () => Promise<unknown>, isAllowed: boolean) {
      native.run.mockClear();
      jest.mocked(SecureStore.getItemAsync).mockClear();
      const result = operation();
      if (isAllowed) {
        await result;
        expect(native.run).toHaveBeenCalledTimes(1);
      } else {
        await expect(result).rejects.toMatchObject({ code: 'ai-permission' });
        expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
        expect(native.run).not.toHaveBeenCalled();
      }
    }

    for (const command of ['df -h', 'ls -la', 'systemctl is-active api']) {
      await expectAdmission(
        () => runtime.executeForAgent('conversation', target, { command }, signal),
        aiPermissions.read,
      );
    }
    for (const command of [
      { command: 'systemctl restart api' },
      { command: 'uptime && whoami' },
      { command: 'uptime', cwd: '/tmp' },
      { command: 'uptime', stdin: 'input' },
    ]) {
      await expectAdmission(
        () => runtime.executeForAgent('conversation', target, command, signal),
        aiPermissions.writeAndExecute,
      );
    }
    await expectAdmission(
      () => runtime.filesForAgent('conversation', target, { operation: 'list', path: '.' }, signal),
      aiPermissions.read,
    );
    await expectAdmission(
      () =>
        runtime.filesForAgent(
          'conversation',
          target,
          { operation: 'read', path: 'app.log' },
          signal,
        ),
      aiPermissions.read,
    );
    await expectAdmission(
      () =>
        runtime.filesForAgent(
          'conversation',
          target,
          { operation: 'write', path: 'notes.txt', content: 'text', overwrite: false },
          signal,
        ),
      aiPermissions.writeAndExecute,
    );
  },
);

test('recovers the first-send target after restart only on confirmation', async () => {
  const profile = await trusted();
  const draftId = mockRandomUUID();
  const sessionId = mockRandomUUID();
  await runtime.selectTarget(`draft:${draftId}`, profile);
  await runtime.attachDraftTarget(draftId, sessionId);
  const previous = runtime.getTarget(sessionId)!;
  const updated = await runtime.save({
    profile: { ...input.profile, aiPermissions: { read: true, writeAndExecute: true } },
    previous: profile,
  });
  await runtime._doStop();
  runtime = new SshRuntime(
    {} as DbService,
    { acquire: () => ({ release() {} }) },
    new SshProfileService(profileStorage),
  );
  native.run.mockClear();

  expect(await runtime.getRememberedTarget(`draft:${draftId}`)).toBeNull();
  expect(await runtime.getRememberedTarget(sessionId)).toEqual(updated);
  expect(await runtime.resolveAgentTarget(sessionId)).toBeNull();
  await runtime.decideRememberedTarget(sessionId, updated, 'restore');
  const target = await runtime.resolveAgentTarget(sessionId);
  expect(target?.profile).toEqual(updated);
  expect(target?.selectionId).not.toBe(previous.selectionId);
  expect(native.run).not.toHaveBeenCalled();
});

test('rejects a restore decision after the connection changes while the prompt is open', async () => {
  const profile = await trusted();
  const sessionId = mockRandomUUID();
  await runtime.selectTarget(sessionId, profile);
  await runtime._doStop();
  runtime = new SshRuntime({} as DbService, { acquire: () => ({ release() {} }) }, profiles);
  expect(await runtime.getRememberedTarget(sessionId)).toEqual(profile);

  await runtime.save({ previous: profile, profile: { ...input.profile, host: 'other.local' } });
  await expect(runtime.decideRememberedTarget(sessionId, profile, 'restore')).rejects.toMatchObject(
    {
      code: 'changed',
    },
  );
  expect(await runtime.getRememberedTarget(sessionId)).toBeNull();
  expect(await runtime.resolveAgentTarget(sessionId)).toBeNull();
});

test('forgetting a remembered target leaves SSH unavailable and removes the stored reference', async () => {
  const profile = await trusted();
  const sessionId = mockRandomUUID();
  await runtime.selectTarget(sessionId, profile);
  await runtime._doStop();
  runtime = new SshRuntime({} as DbService, { acquire: () => ({ release() {} }) }, profiles);
  await runtime.decideRememberedTarget(sessionId, profile, 'forget');

  expect(await runtime.getRememberedTarget(sessionId)).toBeNull();
  expect(await runtime.resolveAgentTarget(sessionId)).toBeNull();
  expect(new SshProfileService(profileStorage).getRememberedTarget(sessionId)).toBeUndefined();
});

test('retains a live selection after an hour until the user clears it', async () => {
  const profile = await trusted();
  await runtime.selectTarget('conversation', profile);
  const target = runtime.getTarget('conversation')!;
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * 3600000);
  expect(await runtime.resolveAgentTarget('conversation')).toEqual(target);
  await runtime.selectTarget('conversation', null);
  await expect(
    runtime.filesForAgent(
      'conversation',
      target,
      { operation: 'list', path: '.' },
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ code: 'changed' });
});

test('revocation cancels an admitted command without replaying it or claiming it never ran', async () => {
  const profile = await trusted({ read: true, writeAndExecute: true });
  await runtime.selectTarget('conversation', profile);
  const target = (await runtime.resolveAgentTarget('conversation'))!;
  let started!: () => void;
  const starting = new Promise<void>((resolve) => {
    started = resolve;
  });
  let complete!: (value: string) => void;
  native.run.mockClear();
  native.run.mockImplementation(() => {
    started();
    return new Promise((resolve) => {
      complete = resolve;
    });
  });
  native.cancel.mockImplementation(() => complete(outcome('unknown', 'cancelled')));
  const execution = runtime.executeForAgent(
    'conversation',
    target,
    { command: 'reboot' },
    new AbortController().signal,
  );
  await starting;
  await runtime.selectTarget('conversation', null);
  await expect(execution).resolves.toMatchObject({
    state: 'unknown',
    error: 'cancelled',
    exitCode: null,
  });
  expect(native.run).toHaveBeenCalledTimes(1);
});

test('reselecting the same host does not revive a call bound to the old selection', async () => {
  const profile = await trusted();
  await runtime.selectTarget('conversation', profile);
  const previous = runtime.getTarget('conversation')!;
  await runtime.selectTarget('conversation', null);
  await runtime.selectTarget('conversation', profile);
  native.run.mockClear();
  await expect(
    runtime.executeForAgent(
      'conversation',
      previous,
      { command: 'reboot' },
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ code: 'changed' });
  expect(native.run).not.toHaveBeenCalled();
});

test('disabling a connection invalidates its bindings and rejects command admission', async () => {
  const profile = await trusted();
  await runtime.selectTarget('conversation', profile);
  const disabled = await runtime.save({
    previous: profile,
    profile: { ...profile, isEnabled: false },
  });
  expect(runtime.getTarget('conversation')).toBeNull();
  expect((await profiles.list()).find((item) => item.id === profile.id)?.isEnabled).toBe(false);
  native.run.mockClear();
  await expect(runtime.selectTarget('conversation', disabled)).rejects.toMatchObject({
    code: 'disabled',
  });
  await expect(
    runtime.execute(disabled, { command: 'pwd' }, new AbortController().signal),
  ).rejects.toMatchObject({ code: 'disabled' });
  expect(native.run).not.toHaveBeenCalled();
});

test('a new conversation receives its draft target without retaining a discarded draft', async () => {
  const profile = await trusted();
  const draftId = mockRandomUUID();
  const sessionId = mockRandomUUID();
  await runtime.selectTarget(`draft:${draftId}`, profile);
  await runtime.attachDraftTarget(draftId, sessionId);
  await runtime.selectTarget(`draft:${draftId}`, null);
  expect(runtime.getTarget(`draft:${draftId}`)).toBeNull();
  expect((await runtime.resolveAgentTarget(sessionId))?.profile).toEqual(profile);
});

test.each(['lease', 'subscription'] as const)(
  'releases the prepared native slot if %s setup fails',
  async (failure) => {
    const profile = await trusted();
    const release = jest.fn();
    await runtime._doStop();
    runtime = new SshRuntime(
      {} as DbService,
      {
        acquire: () => {
          if (failure === 'lease') throw new Error('lease unavailable');
          return { release };
        },
      },
      profiles,
    );
    if (failure === 'subscription')
      native.addListener.mockImplementationOnce(() => {
        throw new Error('bridge detached');
      });
    native.prepare.mockClear();
    native.run.mockClear();
    native.cancel.mockClear();
    await expect(
      runtime.execute(profile, { command: 'reboot' }, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'unavailable' });
    expect(native.cancel).toHaveBeenCalledWith(native.prepare.mock.calls[0]![0]);
    expect(native.run).not.toHaveBeenCalled();
    expect(runtime.hasPendingStorageWork()).toBe(false);
    expect(release).toHaveBeenCalledTimes(failure === 'subscription' ? 1 : 0);
  },
);

test('binds commands to the saved remote directory and retires its connection when configuration changes', async () => {
  const profile = await trusted();
  const configured = await runtime.save({
    previous: profile,
    profile: { ...input.profile, remoteDirectory: '/srv/project' },
  });
  await runtime.execute(
    configured,
    { command: 'cat', cwd: 'logs', stdin: 'hello\n' },
    new AbortController().signal,
  );
  expect(native.run.mock.calls.at(-1)?.[1]).toMatchObject({
    directory: '/srv/project',
    cwd: 'logs',
    stdin: 'hello\n',
    command: 'cat',
    poolKey: `${configured.id}:${configured.revision}`,
  });
  await runtime.save({
    previous: configured,
    profile: { ...input.profile, remoteDirectory: '/srv/other' },
  });
  expect(native.closePool).toHaveBeenCalledWith(`${configured.id}:${configured.revision}`);
});

test('routes interactive authentication answers directly to native for none profiles', async () => {
  const signal = new AbortController().signal;
  const saved = await runtime.save(noneInput);
  const probe = await runtime.probe(saved, signal);
  const profile = await runtime.trust(probe.token);
  let complete!: (value: string) => void;
  let announce!: () => void;
  const announced = new Promise<void>((resolve) => {
    announce = resolve;
  });
  native.run.mockImplementation(
    (runId) =>
      new Promise((resolve) => {
        complete = resolve;
        native.addListener.mock.calls.at(-1)![1]({
          runId,
          stream: 'authentication',
          base64: Buffer.from(
            JSON.stringify({
              challenge: '1',
              name: '',
              instruction: '',
              waitMs: 120000,
              prompts: [{ text: Buffer.from('Verification code').toString('base64'), echo: false }],
            }),
          ).toString('base64'),
        });
        announce();
      }),
  );
  const execution = runtime.execute(profile, { command: 'pwd' }, signal);
  await announced;
  const request = runtime.getAuthenticationRequests()[0]!;
  expect(request).toMatchObject({
    destination: 'admin@router.local:22',
    prompts: [{ text: 'Verification code', echo: false }],
  });
  runtime.respondAuthentication(request.id, ['private-answer']);
  expect(native.respond).toHaveBeenCalledWith(native.run.mock.calls.at(-1)![0], '1', [
    'private-answer',
  ]);
  expect(runtime.getAuthenticationRequests()).toEqual([]);
  complete(outcome('exited'));
  expect(JSON.stringify(await execution)).not.toContain('private-answer');
});

test('cancelled authentication cannot accept a late answer or execute a replacement operation', async () => {
  const profile = await trusted();
  const controller = new AbortController();
  let announce!: () => void;
  let complete!: (value: string) => void;
  const announced = new Promise<void>((resolve) => {
    announce = resolve;
  });
  native.run.mockClear();
  native.run.mockImplementation(
    (runId) =>
      new Promise((resolve) => {
        complete = resolve;
        native.addListener.mock.calls.at(-1)![1]({
          runId,
          stream: 'authentication',
          base64: Buffer.from(
            JSON.stringify({
              challenge: '1',
              name: '',
              instruction: '',
              waitMs: 120000,
              prompts: [{ text: '', echo: false }],
            }),
          ).toString('base64'),
        });
        announce();
      }),
  );
  native.cancel.mockImplementation(() => complete(outcome('not-started', 'cancelled')));
  const execution = runtime.execute(profile, { command: 'pwd' }, controller.signal);
  await announced;
  const id = runtime.getAuthenticationRequests()[0]!.id;
  controller.abort();
  expect(runtime.getAuthenticationRequests()).toEqual([]);
  runtime.respondAuthentication(id, ['late-secret']);
  expect(native.respond).not.toHaveBeenCalled();
  await expect(execution).resolves.toMatchObject({ state: 'not-started', error: 'cancelled' });
  expect(native.run).toHaveBeenCalledTimes(1);
});

test('does not present binary remote bytes as editable text', async () => {
  const profile = await trusted();
  native.run.mockResolvedValue(
    JSON.stringify({
      ...JSON.parse(outcome('completed')),
      content: Buffer.from([0xff, 0, 0x61]).toString('base64'),
    }),
  );
  await expect(
    runtime.files(profile, { operation: 'read', path: 'image.bin' }, new AbortController().signal),
  ).resolves.toMatchObject({ error: 'binary-file', content: '' });
});

test('does not publish a late download after its conversation target is cleared', async () => {
  const profile = await trusted({ read: true, writeAndExecute: true });
  await runtime.selectTarget('conversation', profile);
  const target = runtime.getTarget('conversation')!;
  const dispose = jest.fn();
  jest.mocked(createSshStagingFile).mockReturnValue({
    file: { uri: 'file:///owned-stage' } as ReturnType<typeof createSshStagingFile>['file'],
    path: '/owned-stage',
    dispose,
  });
  let started!: () => void;
  let complete!: (value: string) => void;
  const starting = new Promise<void>((resolve) => {
    started = resolve;
  });
  native.run.mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
        started();
      }),
  );
  const download = runtime.downloadForAgent(
    'conversation',
    target,
    'report.txt',
    null,
    new AbortController().signal,
  );
  await starting;
  expect(runtime.hasPendingStorageWork()).toBe(true);
  await runtime.selectTarget('conversation', null);
  // Cancellation cannot stop a completion already in transit across the bridge.
  complete(outcome('completed'));
  await expect(download).rejects.toThrow();
  expect(importSshDownload).not.toHaveBeenCalled();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(runtime.hasPendingStorageWork()).toBe(false);
});

test('downloads a preview through native path checks without publishing a managed file', async () => {
  const profile = await trusted();
  const dispose = jest.fn();
  const signal = new AbortController().signal;
  jest.mocked(createSshStagingFile).mockReturnValue({
    file: { uri: 'file:///owned-stage' } as ReturnType<typeof createSshStagingFile>['file'],
    path: '/owned-stage',
    dispose,
  });
  const preview: Awaited<ReturnType<typeof cacheSshPreview>> = {
    entry: {
      id: mockRandomUUID(),
      filename: 'hello.txt',
      mediaType: 'text/plain',
      size: 12,
      updatedAt: 1,
      provenance: 'unknown',
    },
    uri: 'file:///cache/preview.txt',
    release: jest.fn(),
  };
  jest.mocked(cacheSshPreview).mockResolvedValue(preview);
  native.run.mockResolvedValue(
    JSON.stringify({
      ...JSON.parse(outcome('completed')),
      path: Buffer.from('/root/hello.txt').toString('base64'),
    }),
  );
  await expect(runtime.preview(profile, 'hello.txt', signal)).resolves.toBe(preview);
  expect(native.run).toHaveBeenLastCalledWith(
    expect.any(String),
    expect.objectContaining({
      operation: 'download',
      path: 'hello.txt',
      localPath: '/owned-stage',
    }),
  );
  expect(cacheSshPreview).toHaveBeenCalledWith(
    'file:///owned-stage',
    '/root/hello.txt',
    expect.any(AbortSignal),
  );
  expect(importSshDownload).not.toHaveBeenCalled();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(preview.release).not.toHaveBeenCalled();
});

test('does not expose cache bytes when a preview is cancelled before native completion', async () => {
  const profile = await trusted();
  const controller = new AbortController();
  const dispose = jest.fn();
  jest.mocked(createSshStagingFile).mockReturnValue({
    file: { uri: 'file:///owned-stage' } as ReturnType<typeof createSshStagingFile>['file'],
    path: '/owned-stage',
    dispose,
  });
  native.run.mockImplementationOnce(async () => {
    controller.abort();
    return outcome('completed');
  });
  await expect(runtime.preview(profile, 'hello.txt', controller.signal)).rejects.toMatchObject({
    code: 'cancelled',
  });
  expect(cacheSshPreview).not.toHaveBeenCalled();
  expect(importSshDownload).not.toHaveBeenCalled();
  expect(dispose).toHaveBeenCalledTimes(1);
});

test.each(['not-started', 'unknown'] as const)(
  'retains the native %s download outcome and cleans its staging file',
  async (state) => {
    const profile = await trusted();
    const dispose = jest.fn();
    jest.mocked(createSshStagingFile).mockReturnValue({
      file: { uri: 'file:///owned-stage' } as ReturnType<typeof createSshStagingFile>['file'],
      path: '/owned-stage',
      dispose,
    });
    native.run.mockResolvedValue(outcome(state, 'connection'));
    await expect(
      runtime.download(profile, 'report.txt', new AbortController().signal),
    ).rejects.toMatchObject({ code: 'connection', state });
    expect(importSshDownload).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
  },
);

test('a failed download publication cannot claim the transfer never started', async () => {
  const profile = await trusted();
  jest.mocked(createSshStagingFile).mockReturnValue({
    file: { uri: 'file:///owned-stage' } as ReturnType<typeof createSshStagingFile>['file'],
    path: '/owned-stage',
    dispose: jest.fn(),
  });
  native.run.mockResolvedValue(outcome('completed'));
  jest.mocked(importSshDownload).mockRejectedValue(new Error('Local storage failed'));
  await expect(
    runtime.download(profile, 'report.txt', new AbortController().signal),
  ).rejects.toMatchObject({ code: 'local-file', state: 'unknown' });
});

test('discards a late file read when the chat disconnects', async () => {
  const profile = await trusted();
  await runtime.selectTarget('conversation', profile);
  const target = runtime.getTarget('conversation')!;
  const started = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<string>();
  native.run.mockImplementationOnce(async () => {
    started.resolve();
    return finished.promise;
  });
  const read = runtime.filesForAgent(
    'conversation',
    target,
    { operation: 'read', path: 'logs/app.log' },
    new AbortController().signal,
  );
  await started.promise;
  await runtime.selectTarget('conversation', null);
  finished.resolve(
    JSON.stringify({
      ...JSON.parse(outcome('completed')),
      path: btoa('/srv/logs/app.log'),
      content: btoa('late reply'),
    }),
  );
  await expect(read).rejects.toMatchObject({ code: 'changed' });
});

test('retains a draft selection across a failed send before clearing on send success', async () => {
  const profile = await trusted();
  const draftId = mockRandomUUID();
  const firstSessionId = mockRandomUUID();
  const secondSessionId = mockRandomUUID();
  await runtime.selectTarget(`draft:${draftId}`, profile);
  const draftTarget = runtime.getTarget(`draft:${draftId}`)!;
  await runtime.attachDraftTarget(draftId, firstSessionId);
  expect(runtime.getTarget(`draft:${draftId}`)).toEqual(draftTarget);
  await runtime.selectTarget(firstSessionId, null);
  expect(runtime.getTarget(`draft:${draftId}`)).toEqual(draftTarget);
  await runtime.attachDraftTarget(draftId, secondSessionId);
  await runtime.releaseDraftTarget(draftId);
  expect(runtime.getTarget(`draft:${draftId}`)).toBeNull();
  expect(await runtime.resolveAgentTarget(secondSessionId)).toEqual(draftTarget);
});

test('reuses a live draft slot when attaching without exceeding 64 other targets', async () => {
  const profile = await trusted();
  for (let index = 0; index < 63; index++) {
    await runtime.selectTarget(`session-${index}`, profile);
  }
  const draftId = mockRandomUUID();
  const draftKey = `draft:${draftId}`;
  const sessionId = mockRandomUUID();
  await runtime.selectTarget(draftKey, profile);
  const draftTarget = runtime.getTarget(draftKey);

  await runtime.attachDraftTarget(draftId, sessionId);
  expect(runtime.getTarget(sessionId)).toEqual(draftTarget);
  expect(runtime.getTarget(draftKey)).toEqual(draftTarget);

  const overflowSessionId = mockRandomUUID();
  await expect(runtime.attachDraftTarget(draftId, overflowSessionId)).rejects.toMatchObject({
    code: 'busy',
  });
  expect(runtime.getTarget(overflowSessionId)).toBeNull();
  expect(runtime.getTarget(draftKey)).toEqual(draftTarget);
});

describe('Agent default draft target', () => {
  const agentId = mockRandomUUID();
  let defaultSshProfileId: string | null;
  const getDefaultSshProfileId = jest.fn<Promise<string | null>, [string]>();
  const clearDefaultSshProfile = jest.fn<Promise<boolean>, [string, string]>();
  const clearDefaultSshProfiles = jest.fn<Promise<number>, [string]>();

  beforeEach(() => {
    defaultSshProfileId = null;
    getDefaultSshProfileId.mockImplementation(async () => defaultSshProfileId);
    clearDefaultSshProfile.mockImplementation(async (_agentId, profileId) => {
      if (defaultSshProfileId !== profileId) return false;
      defaultSshProfileId = null;
      return true;
    });
    clearDefaultSshProfiles.mockImplementation(async (profileId) => {
      if (defaultSshProfileId !== profileId) return 0;
      defaultSshProfileId = null;
      return 1;
    });
    runtime = new SshRuntime({} as DbService, { acquire: () => ({ release() {} }) }, profiles, {
      getDefaultSshProfileId,
      clearDefaultSshProfile,
      clearDefaultSshProfiles,
    });
  });

  const prepare = (draftId: string) =>
    runtime.prepareDefaultDraftTarget(draftId, agentId, new AbortController().signal);

  test('verifies the host silently and transfers the binding without a remembered selection', async () => {
    const profile = await trusted();
    defaultSshProfileId = profile.id;
    native.run.mockClear();
    const draftId = mockRandomUUID();
    const sessionId = mockRandomUUID();
    await prepare(draftId);
    expect(runtime.getTarget(`draft:${draftId}`)).toMatchObject({ profile });
    await prepare(draftId);
    expect(native.run).toHaveBeenCalledTimes(1);
    expect(native.run.mock.calls[0]?.[1]).toEqual({
      host: profile.host,
      port: 22,
      probe: true,
      timeoutMs: 20000,
    });
    expect(SecureStore.getItemAsync).not.toHaveBeenCalled();

    await runtime.attachDraftTarget(draftId, sessionId);
    await runtime.releaseDraftTarget(draftId);
    expect(await runtime.resolveAgentTarget(sessionId)).toMatchObject({ profile });
    expect(profiles.getRememberedTarget(sessionId)).toBeUndefined();
    expect(await runtime.getRememberedTarget(sessionId)).toBeNull();
  });

  test('keeps a manual selection and honors an explicit clear until a fresh draft', async () => {
    const profile = await trusted();
    const manual = await trusted();
    defaultSshProfileId = profile.id;
    const draftId = mockRandomUUID();
    const contextId = `draft:${draftId}`;
    await runtime.selectTarget(contextId, manual);
    await prepare(draftId);
    expect(runtime.getTarget(contextId)?.profile.id).toBe(manual.id);
    await runtime.selectTarget(contextId, null);
    await prepare(draftId);
    const sessionId = mockRandomUUID();
    await runtime.attachDraftTarget(draftId, sessionId);
    expect(runtime.getTarget(sessionId)).toBeNull();
    expect(defaultSshProfileId).toBe(profile.id);

    const nextDraftId = mockRandomUUID();
    await prepare(nextDraftId);
    expect(runtime.getTarget(`draft:${nextDraftId}`)?.profile.id).toBe(profile.id);
  });

  test('a clear at live capacity cancels the draft host probe', async () => {
    const profile = await trusted();
    defaultSshProfileId = profile.id;
    for (let index = 0; index < 64; index++) {
      await runtime.selectTarget(`draft:live-${index}`, profile);
    }
    const started = Promise.withResolvers<void>();
    const checked = Promise.withResolvers<string>();
    native.run.mockImplementationOnce(async () => {
      started.resolve();
      return checked.promise;
    });
    const draftId = mockRandomUUID();
    const binding = prepare(draftId);
    await started.promise;
    expect(runtime.isTargetCleared(`draft:${draftId}`)).toBe(false);
    await runtime.selectTarget(`draft:${draftId}`, null);
    expect(native.cancel).toHaveBeenCalledWith(native.run.mock.calls.at(-1)![0]);
    checked.resolve(outcome('probed'));
    await binding;
    expect(runtime.getTarget(`draft:${draftId}`)).toBeNull();
    expect(runtime.isTargetCleared(`draft:${draftId}`)).toBe(true);
    expect(clearDefaultSshProfile).not.toHaveBeenCalled();
  });

  test.each(['missing', 'disabled', 'untrusted', 'mismatched'] as const)(
    'clears a %s default once and leaves the draft unbound',
    async (invalid) => {
      const profile = invalid === 'untrusted' ? await runtime.save(input) : await trusted();
      if (invalid === 'missing') await runtime.remove(profile);
      if (invalid === 'disabled')
        await runtime.save({ profile: { ...input.profile, isEnabled: false }, previous: profile });
      defaultSshProfileId = profile.id;
      if (invalid === 'mismatched') {
        native.run.mockResolvedValueOnce(
          JSON.stringify({ ...JSON.parse(outcome('probed')), fingerprint: 'SHA256:different' }),
        );
      }
      const draftId = mockRandomUUID();
      await prepare(draftId);
      await prepare(draftId);
      const reason = invalid === 'missing' || invalid === 'disabled' ? invalid : 'host-key';
      expect(defaultSshProfileId).toBeNull();
      expect(clearDefaultSshProfile).toHaveBeenCalledTimes(1);
      expect(clearDefaultSshProfile).toHaveBeenCalledWith(agentId, profile.id);
      expect(runtime.getTarget(`draft:${draftId}`)).toBeNull();
      const notices = runtime.getDefaultTargetNotices();
      expect(notices).toEqual([{ id: expect.any(String), reason }]);
      expect(runtime.takeDefaultTargetNotice(notices[0]!.id)).toEqual(notices[0]);
      expect(runtime.takeDefaultTargetNotice(notices[0]!.id)).toBeUndefined();
    },
  );

  test('keeps the default on temporary failure and verifies it again on retry', async () => {
    const profile = await trusted();
    defaultSshProfileId = profile.id;
    const draftId = mockRandomUUID();
    native.run.mockResolvedValueOnce(outcome('not-started', 'timeout'));
    await expect(prepare(draftId)).rejects.toMatchObject({ code: 'timeout' });
    expect(defaultSshProfileId).toBe(profile.id);
    expect(runtime.getDefaultTargetNotices()).toEqual([]);
    await prepare(draftId);
    expect(runtime.getTarget(`draft:${draftId}`)?.profile.id).toBe(profile.id);
  });

  test('clears an inherited session target when a later connection rejects its host key', async () => {
    const profile = await trusted();
    defaultSshProfileId = profile.id;
    const draftId = mockRandomUUID();
    const sessionId = mockRandomUUID();
    await prepare(draftId);
    await runtime.attachDraftTarget(draftId, sessionId);
    native.run.mockResolvedValueOnce(outcome('not-started', 'host-key'));
    await expect(
      runtime.executeForAgent(
        sessionId,
        runtime.getTarget(sessionId)!,
        { command: 'pwd' },
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({ error: 'host-key' });
    expect(runtime.getTarget(sessionId)).toBeNull();
    expect(defaultSshProfileId).toBeNull();
    expect(runtime.getDefaultTargetNotices()).toEqual([
      { id: expect.any(String), reason: 'host-key' },
    ]);
  });

  test.each([
    ['disabled', { isEnabled: false }],
    ['missing', null],
    ['host-key', { host: 'different.local' }],
    ['host-key', { port: 2222 }],
  ] as const)(
    'clears an unbound Agent default when the profile becomes %s (%j)',
    async (reason, edit) => {
      const profile = await trusted();
      defaultSshProfileId = profile.id;

      if (edit) await runtime.save({ profile: { ...input.profile, ...edit }, previous: profile });
      else await runtime.remove(profile);

      expect(clearDefaultSshProfiles).toHaveBeenCalledTimes(1);
      expect(clearDefaultSshProfiles).toHaveBeenCalledWith(profile.id);
      expect(clearDefaultSshProfile).not.toHaveBeenCalled();
      expect(defaultSshProfileId).toBeNull();
      expect(runtime.getDefaultTargetNotices()).toEqual([{ id: expect.any(String), reason }]);
    },
  );

  test.each(['missing', 'disabled'] as const)(
    'clears the default of an already-bound session when its connection becomes %s',
    async (reason) => {
      const profile = await trusted();
      defaultSshProfileId = profile.id;
      const draftId = mockRandomUUID();
      const sessionId = mockRandomUUID();
      await prepare(draftId);
      await runtime.attachDraftTarget(draftId, sessionId);
      await runtime.releaseDraftTarget(draftId);

      if (reason === 'missing') await runtime.remove(profile);
      else
        await runtime.save({ profile: { ...input.profile, isEnabled: false }, previous: profile });

      expect(await runtime.resolveAgentTarget(sessionId)).toBeNull();
      expect(defaultSshProfileId).toBeNull();
      await prepare(mockRandomUUID());
      expect(runtime.getDefaultTargetNotices()).toEqual([{ id: expect.any(String), reason }]);
    },
  );
});

const reusedFailure = (state = 'not-started') =>
  JSON.stringify({
    state,
    error: 'channel',
    fingerprint,
    stdout: '',
    stderr: '',
    stdoutBytes: 0,
    stderrBytes: 0,
    exitCode: null,
    truncated: false,
    diagnostics: {
      phase: 'command',
      code: -43,
      hostKeyType: 1,
      keyExchange: '',
      cipher: '',
      authenticationMethods: '',
      reused: true,
    },
  });

test('reconnects once only when a reused connection failed before command execution', async () => {
  const profile = await trusted();
  native.run.mockClear();
  native.run.mockResolvedValueOnce(reusedFailure()).mockResolvedValueOnce(outcome('exited'));
  const result = await runtime.execute(
    profile,
    { command: 'uname -a', timeout_seconds: 300 },
    new AbortController().signal,
  );
  expect(result.state).toBe('exited');
  expect(native.run).toHaveBeenCalledTimes(2);
  expect(native.closePool).toHaveBeenCalledWith(`${profile.id}:${profile.revision}`);
  expect(native.run.mock.calls[0][1].timeoutMs).toBe(300000);
  expect(native.run.mock.calls[1][1].timeoutMs).toBeLessThanOrEqual(300000);
});

test.each(['unknown', 'exited'])(
  'does not replay a reused command with state %s',
  async (state) => {
    const profile = await trusted();
    native.run.mockClear();
    native.run.mockResolvedValueOnce(reusedFailure(state));
    await runtime.execute(profile, { command: 'uname -a' }, new AbortController().signal);
    expect(native.run).toHaveBeenCalledTimes(1);
  },
);

test('does not reconnect repeatedly after a second pre-command failure', async () => {
  const profile = await trusted();
  native.run.mockClear();
  native.run.mockResolvedValue(reusedFailure());
  await runtime.execute(profile, { command: 'uname -a' }, new AbortController().signal);
  expect(native.run).toHaveBeenCalledTimes(2);
});

test('clearing the selected server revokes the live target even when removing the remembered binding fails', async () => {
  const profile = await trusted();
  const sessionId = mockRandomUUID();
  await runtime.selectTarget(sessionId, profile);
  profileStorage.set.mockImplementationOnce(() => {
    throw new Error('Storage unavailable');
  });

  await expect(runtime.selectTarget(sessionId, null)).rejects.toMatchObject({ code: 'storage' });
  expect(runtime.getTarget(sessionId)).toBeNull();
});

test('explicit draft opt-outs do not take up live target slots', async () => {
  const profile = await trusted();
  for (let index = 0; index < 64; index++) {
    await runtime.selectTarget(`draft:cleared-${index}`, null);
    await runtime.selectTarget(`draft:live-${index}`, profile);
  }

  await expect(runtime.selectTarget('draft:cleared-0', profile)).rejects.toMatchObject({
    code: 'busy',
  });
  await runtime.selectTarget('draft:live-0', null);
  await runtime.selectTarget('draft:cleared-0', profile);
  expect(runtime.getTarget('draft:cleared-0')?.profile.id).toBe(profile.id);
});

test('forgetSession clears in-memory target, MMKV binding, and 64-slot capacity', async () => {
  const profile = await trusted({ read: true, writeAndExecute: true });
  const sessionId = mockRandomUUID();
  const listener = jest.fn();
  const unsubscribe = runtime.subscribeTargets(listener);

  for (let index = 0; index < 63; index++) {
    await runtime.selectTarget(`session-${index}`, profile);
  }
  await runtime.selectTarget(sessionId, profile);
  await expect(runtime.selectTarget('overflow-session', profile)).rejects.toMatchObject({
    code: 'busy',
  });

  listener.mockClear();
  await runtime.forgetSession(sessionId);

  expect(runtime.getTarget(sessionId)).toBeNull();
  expect(await runtime.getRememberedTarget(sessionId)).toBeNull();
  expect(new SshProfileService(profileStorage).getRememberedTarget(sessionId)).toBeUndefined();
  expect(listener).toHaveBeenCalledTimes(1);

  await runtime.selectTarget('overflow-session', profile);
  expect(runtime.getTarget('overflow-session')?.profile.id).toBe(profile.id);

  // Repeating forgetSession for missing/invalid IDs is a quiet no-op.
  listener.mockClear();
  await expect(runtime.forgetSession(sessionId)).resolves.toBeUndefined();
  await expect(runtime.forgetSession('')).resolves.toBeUndefined();
  await expect(runtime.forgetSession('x'.repeat(201))).resolves.toBeUndefined();
  expect(listener).not.toHaveBeenCalled();

  unsubscribe();

  // Also cancels active transfers for the deleted session.
  const activeSessionId = 'overflow-session';
  jest.mocked(createSshStagingFile).mockReturnValue({
    file: { uri: 'file:///forget-stage' } as ReturnType<typeof createSshStagingFile>['file'],
    path: '/forget-stage',
    dispose: jest.fn(),
  });
  let started!: () => void;
  let complete!: (value: string) => void;
  const starting = new Promise<void>((resolve) => {
    started = resolve;
  });
  native.run.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
        started();
      }),
  );
  const pendingTransfer = runtime.downloadForAgent(
    activeSessionId,
    runtime.getTarget(activeSessionId)!,
    'report.txt',
    null,
    new AbortController().signal,
  );
  await starting;
  await runtime.forgetSession(activeSessionId);
  complete(outcome('completed'));
  await expect(pendingTransfer).rejects.toThrow();
  expect(importSshDownload).not.toHaveBeenCalled();
});

test('scopes SSH SecureStore keys by active profile while preserving local profile compatibility', async () => {
  try {
    setActiveProfile(LOCAL_PROFILE);
    const localProfile = await trusted();
    const localKey = jest.mocked(SecureStore.setItemAsync).mock.lastCall![0];
    expect(localKey).toMatch(/^ssh-secret\./);
    expect(localKey).not.toContain('profile.');

    await runtime.execute(localProfile, { command: 'pwd' }, new AbortController().signal);
    expect(SecureStore.getItemAsync).toHaveBeenLastCalledWith(localKey, {
      keychainAccessible: 'device-only',
    });

    await runtime.remove(localProfile);
    expect(SecureStore.deleteItemAsync).toHaveBeenLastCalledWith(localKey, {
      keychainAccessible: 'device-only',
    });

    setActiveProfile({
      id: 'enterprise-acme',
      identity: { deployment: 'srv-1', subject: 'user-1', authentication: 'password' },
      address: 'https://acme.example.com',
    });
    const enterpriseProfile = await trusted();
    const enterpriseKey = jest.mocked(SecureStore.setItemAsync).mock.lastCall![0];
    expect(enterpriseKey).toMatch(/^profile\.enterprise-acme\.ssh-secret\./);

    await runtime.execute(enterpriseProfile, { command: 'pwd' }, new AbortController().signal);
    expect(SecureStore.getItemAsync).toHaveBeenLastCalledWith(enterpriseKey, {
      keychainAccessible: 'device-only',
    });

    await runtime.remove(enterpriseProfile);
    expect(SecureStore.deleteItemAsync).toHaveBeenLastCalledWith(enterpriseKey, {
      keychainAccessible: 'device-only',
    });
  } finally {
    setActiveProfile(LOCAL_PROFILE);
  }
});
