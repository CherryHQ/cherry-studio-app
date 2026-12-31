import type { SshTarget } from '@/shared/data/types/ssh';

import {
  createSshListConnectionsTool,
  createSshTool,
  previewSshOutput,
  type SshToolAccess,
} from '../ssh/terminal';
import { connectWorkspace } from '../workspace/connections';

const target: SshTarget = {
  selectionId: 'selection',
  profile: {
    id: 'connection',
    revision: 'revision',
    name: 'Router',
    host: 'router.local',
    port: 22,
    username: 'admin',
    authMethod: 'password',
    fingerprint: 'SHA256:key',
    isEnabled: true,
    remoteDirectory: '/srv/project',
    aiPermissions: { read: true, writeAndExecute: true },
  },
};
const ssh: SshToolAccess = {
  isAvailable: () => true,
  listAgentConnections: jest.fn(),
  resolveAgentTarget: async () => target,
  filesForAgent: jest.fn(),
  downloadForAgent: jest.fn(),
  uploadForAgent: jest.fn(),
  executeForAgent: jest.fn(
    async () =>
      ({
        state: 'unknown',
        stdout: 'x'.repeat(20000),
        stderr: '',
        stdoutBytes: 20000,
        stderrBytes: 0,
        exitCode: null,
        truncated: false,
      }) as const,
  ),
};
const call = (input: Record<string, string | number>) => ({
  input,
  signal: new AbortController().signal,
  toolCallId: 'call',
  turnId: 'turn',
});
const input = {
  target: 'admin@router.local:22',
  command: 'uname -a',
};

beforeEach(() => {
  jest.clearAllMocks();
});

test('direct remote execution keeps connection details out of the initial model request', async () => {
  const tool = createSshTool(ssh, 'conversation', target);
  expect(tool.executionContext).toEqual({ location: 'remote', scope: 'server' });
  const declaration = JSON.stringify([tool.description, tool.inputSchema, tool.executionContext]);
  for (const value of [
    target.profile.name,
    target.profile.host,
    target.profile.username,
    target.profile.remoteDirectory,
  ]) {
    expect(declaration).not.toContain(value);
  }
  const inventory = createSshListConnectionsTool(ssh, 'conversation');
  expect(inventory.executionContext).toBeUndefined();
  expect(inventory.description).toContain('only for remote');
  await tool.execute(call({ command: 'pwd' }));
  expect(ssh.executeForAgent).toHaveBeenCalledWith(
    'conversation',
    target,
    expect.objectContaining({ cwd: target.profile.remoteDirectory }),
    expect.any(AbortSignal),
  );
});

test('requires no tool approval and binds execution to this selection', () => {
  const tool = createSshTool(ssh, 'conversation', target);
  expect(tool).toMatchObject({
    approval: 'auto',
    autoApprovalEligible: false,
    executionSettingsKey: target.selectionId,
  });
  expect(tool.requiresApproval).toBeUndefined();
});

test('cannot substitute a target or a revision', async () => {
  const tool = createSshTool(ssh, 'conversation', target);
  expect(
    (await tool.execute(call({ ...input, connection_revision: 'another' }))).value,
  ).toMatchObject({ error: 'invalid-input' });
  expect(
    (await tool.execute(call({ ...input, target: 'root@other.local:22' }))).value,
  ).toMatchObject({ error: 'invalid-input' });
  expect(ssh.executeForAgent).not.toHaveBeenCalled();
});

test('keeps unknown remote outcomes and bounds model output', async () => {
  const result = await createSshTool(ssh, 'conversation', target).execute(call(input));
  expect(result.value).toMatchObject({
    state: 'unknown',
    exitCode: null,
    truncated: true,
    stdout: previewSshOutput('x'.repeat(20000)),
  });
  expect(ssh.executeForAgent).toHaveBeenCalledTimes(1);
});

test('binds command data to the selected target without inserting it into the shell command', async () => {
  const stdin = 'quotes: \' " $HOME\nsecond line\n';
  await createSshTool(ssh, 'conversation', target).execute(call({ ...input, cwd: 'logs', stdin }));
  expect(ssh.executeForAgent).toHaveBeenCalledWith(
    'conversation',
    target,
    {
      command: 'uname -a',
      cwd: 'logs',
      stdin,
      timeout_seconds: undefined,
    },
    expect.any(AbortSignal),
  );
});

test('preserves the output tail and excludes diagnostics from model results', async () => {
  const value = 'start' + 'x'.repeat(20000) + 'last error';
  jest.mocked(ssh.executeForAgent).mockResolvedValueOnce({
    state: 'exited',
    stdout: value,
    stderr: '',
    stdoutBytes: 90000,
    stderrBytes: 0,
    exitCode: 1,
    truncated: false,
    diagnostics: {
      phase: 'command',
      code: 0,
      hostKeyType: 1,
      keyExchange: 'private diagnostic',
      cipher: '',
      authenticationMethods: '',
      reused: false,
    },
  });
  const result = await createSshTool(ssh, 'conversation', target).execute(
    call({ command: 'uname -a', timeout_seconds: 300 }),
  );
  expect(result.value).toMatchObject({
    stdout: expect.stringMatching(/^start[\s\S]*last error$/),
    stdoutBytes: 90000,
    stderrBytes: 0,
    truncated: true,
  });
  expect(JSON.stringify(result.value)).not.toContain('diagnostic');
  expect(previewSshOutput(value).length).toBeLessThanOrEqual(16000);
  expect(ssh.executeForAgent).toHaveBeenCalledWith(
    'conversation',
    target,
    expect.objectContaining({ timeout_seconds: 300 }),
    expect.any(AbortSignal),
  );
});

test('a Linux request uses the same selected SSH target, command validation and bounded output', async () => {
  const tool = createSshTool(ssh, 'conversation', target);
  const op = call({});
  const send = async (args: object) => {
    const link = connectWorkspace(
      { name: 'ssh_execute', input: JSON.stringify(args) },
      tool,
      op,
      undefined,
      [],
    );
    const response = await link!.request('GET', '/call', new Uint8Array(), op.signal);
    return JSON.parse(new TextDecoder().decode(response.body));
  };
  expect(await send({ ...input, target: 'other@elsewhere:22' })).toMatchObject({
    error: 'invalid-input',
  });
  expect(ssh.executeForAgent).not.toHaveBeenCalled();
  expect(await send({ command: 'pwd' })).toMatchObject({
    state: 'unknown',
    truncated: true,
    target: input.target,
  });
  expect(ssh.executeForAgent).toHaveBeenCalledWith(
    'conversation',
    target,
    expect.objectContaining({ command: 'pwd', cwd: '/srv/project' }),
    op.signal,
  );
});
