import type { ProjectRunner, WorkspaceConnection } from '@/backend/services/runtimePlugins';
import { RuntimePluginError } from '@/shared/contracts/runtimePlugins';

import { createWorkspaceTool } from '..';
import { selectTurnTools } from '../../../host/turnToolPolicy';
import type { RuntimeTool } from '../../../runtime';
import { bindWorkspaceTargets } from '../connections';

const signal = new AbortController().signal;
const call = { signal, toolCallId: 'call', turnId: 'turn' };
const input = { action: 'run', args: ['sh', '-c', 'wget -qO- "$CHERRY_URL"'] };
const guides = [{ serverId: 'official', pluginId: 'github', content: 'guide', revision: 1 }];
const requiredInstructions = { key: 'plugin:official', refusal: 'Read the guide.' };

function plugin(name: string): RuntimeTool {
  return {
    ref: { source: 'mcp', serverId: 'official', rawToolName: name },
    providerName: name,
    displayName: name,
    approval: 'ask',
    description: '',
    inputSchema: {},
    executionSettingsKey: 'grant',
    requiredInstructions,
    execute: jest.fn(async () => ({ value: { ok: true }, artifacts: [] })),
  };
}
function setup(tools: RuntimeTool[], native = true, auto = false) {
  const targets = new Map<string, RuntimeTool>();
  const execute = jest.fn<
    ReturnType<ProjectRunner['execute']>,
    Parameters<ProjectRunner['execute']>
  >(async () => ({ exitCode: 0, stdout: 'ok', stderr: '' }));
  const api = { mode: 'git' as const, request: jest.fn() };
  const github = jest.fn(() => api);
  const base = createWorkspaceTool(
    { execute, available: async () => true, sharedLinux: () => true, connections: () => native },
    { folderId: null, library: { folder: async () => null } },
    'agent',
    undefined,
    undefined,
    targets,
    github,
  );
  const selected = auto
    ? selectTurnTools(
        { tools: [base, ...tools], pluginGuides: guides, mcpNamespaces: [] },
        'auto',
        {},
      ).tools
    : [base, ...tools];
  bindWorkspaceTargets(targets, selected, guides);
  return { workspace: selected[0]!, execute, github, api };
}

test.each(['ssh_execute', 'ssh_download_file'] as const)(
  'keeps the selected %s tool independent of Linux access and approval',
  async (capabilityId) => {
    const get = plugin('get_me');
    const ssh: RuntimeTool = {
      ref: { source: 'builtin', capabilityId },
      providerName: capabilityId,
      displayName: 'SSH · test@server:22',
      description: '',
      inputSchema: {},
      approval: 'auto',
      executionSettingsKey: 'selected-server',
      execute: jest.fn(),
    };
    const { workspace, execute } = setup([get, ssh]);
    const command = { ...input, connection: { name: capabilityId } };
    expect(workspace.executionSettingsKey).toBe(setup([get]).workspace.executionSettingsKey);
    expect(workspace.connectionTarget?.(command)).toBeUndefined();
    expect(workspace.approvalInput?.(command)).not.toHaveProperty('destination');
    expect((await workspace.execute({ ...call, input: command })).value).toMatchObject({
      code: 'connection_unavailable',
    });
    expect(execute).not.toHaveBeenCalled();
    expect(ssh.execute).not.toHaveBeenCalled();
  },
);

test('plain workspace approvals keep the project identity across plugin changes', () => {
  const get = plugin('get_me');
  const plain = setup([]).workspace;
  const connected = setup([get]).workspace;
  expect(connected.executionSettingsKey).toBe(plain.executionSettingsKey);
  expect(connected.sessionApproval?.(input)).toBe(plain.sessionApproval?.(input));
  expect(
    connected.sessionApproval?.({ ...input, connection: { name: 'github:get_me' } }),
  ).toBeUndefined();
});

test.each([
  ['mcp_tool_input_invalid', false],
  ['mcp_tool_write_outcome_unknown', false],
  ['mcp_tool_write_outcome_unknown', true],
] as const)(
  'keeps %s when the shell masks the failure (local save failed: %s)',
  async (code, saveFailed) => {
    const write = plugin('add_issue_comment');
    write.execute = jest
      .fn()
      .mockRejectedValue(
        Object.assign(new Error('private provider text'), { code, retryable: false }),
      );
    const { workspace, execute } = setup([write]);
    execute.mockImplementationOnce(async (_folder, _job, _signal, _files, connection) => {
      await connection!.request('GET', '/call', new Uint8Array(), signal).catch(() => undefined);
      if (saveFailed) throw new RuntimePluginError('failed');
      return { stdout: 'done', stderr: '', exitCode: 0 };
    });
    const result = await workspace.execute({
      ...call,
      input: { ...input, connection: { name: 'github:add_issue_comment' } },
    });
    expect(result.value).toMatchObject(saveFailed ? { code: 'failed' } : { exitCode: 0 });
    expect(result.failure).toMatchObject({ scope: 'call', error: { code, retryable: false } });
    expect(JSON.stringify(result)).not.toContain('private provider text');
    expect(write.execute).toHaveBeenCalledTimes(1);
  },
);

test('executes only the approved plugin request once and retains artifacts', async () => {
  const destination = 'Get file contents';
  const file = {
    ref: { kind: 'managed-file' as const, fileEntryId: 'test' },
    kind: 'created' as const,
    mediaType: 'text/plain',
    name: 'demo',
  };
  const remote: RuntimeTool = {
    ...plugin('get_file_contents'),
    displayName: destination,
    execute: jest.fn(async () => ({ value: { content: 'example' }, artifacts: [file] })),
  };
  const { workspace, execute } = setup([remote]);
  const args = { owner: 'org', repo: 'game', path: 'README.md' };
  const command = {
    ...input,
    connection: { name: 'github:get_file_contents', input: JSON.stringify(args) },
  };
  expect(workspace.approvalInput?.(command)).toMatchObject({ ...command, destination });
  expect(workspace.sessionApproval?.(command)).toBeUndefined();
  expect(workspace.connectionTarget?.(command)).toBe(remote);
  execute.mockImplementationOnce(async (_folder, _job, _signal, _files, connection) => {
    const bytes = new Uint8Array();
    const send = async (method: 'GET' | 'POST', path: string) => {
      const result = await connection!.request(method, path, bytes, signal);
      if (!('status' in result)) throw new Error('Unexpected Git stream');
      return result;
    };
    expect((await send('POST', '/call')).status).toBe(403);
    expect((await send('GET', '/other')).status).toBe(403);
    expect(remote.execute).not.toHaveBeenCalled();
    const reply = await send('GET', '/call');
    expect(new TextDecoder().decode(reply.body)).toBe('{"content":"example"}');
    expect((await send('GET', '/call')).status).toBe(403);
    return { stdout: 'example', stderr: '', exitCode: 0 };
  });
  const output = await workspace.execute({ ...call, input: command });
  expect(remote.execute).toHaveBeenCalledTimes(1);
  expect(remote.execute).toHaveBeenCalledWith({ ...call, input: args });
  expect(output.artifacts).toEqual([file]);
});

test('a plugin call keeps the original guide and a guest cannot provide a replacement operation', async () => {
  const get = plugin('get_me');
  const { workspace, execute } = setup([get]);
  const request = { ...input, connection: { name: 'github:get_me' } };
  expect(workspace.connectionTarget?.(request)?.requiredInstructions).toEqual(requiredInstructions);
  await workspace.execute({ ...call, input: request });
  const connection: WorkspaceConnection = execute.mock.calls[0][4]!;
  expect(get.execute).not.toHaveBeenCalled();
  await connection.request('GET', '/call', new Uint8Array(), signal);
  expect(get.execute).toHaveBeenCalledWith({ ...call, input: {} });
});

test.each([
  ['git', 'get_file_contents', false],
  ['push', 'push_files', true],
] as const)(
  'binds %s to the GitHub tool offered in the current turn',
  async (name, tool, write) => {
    const { workspace, execute, github, api } = setup([plugin(tool)]);
    const command = { ...input, connection: { name: name + ':org/repo' } };
    expect(workspace.connectionTarget?.(command)?.requiredInstructions).toEqual(
      requiredInstructions,
    );
    await workspace.execute({ ...call, input: command });
    expect(github).toHaveBeenCalledWith('official', 'grant', 'org/repo', {
      read: !write,
      push: write,
    });
    expect(execute.mock.calls[0][4]).toBe(api);
  },
);

test('allows a fetch before push only with the same GitHub account and an admitted read', async () => {
  for (const read of [
    plugin('get_file_contents'),
    { ...plugin('get_file_contents'), executionSettingsKey: 'other' },
  ]) {
    const { workspace, github } = setup([plugin('push_files'), read]);
    await workspace.execute({
      ...call,
      input: { ...input, connection: { name: 'push:org/repo' } },
    });
    expect(github).toHaveBeenCalledWith('official', 'grant', 'org/repo', {
      read: read.executionSettingsKey === 'grant',
      push: true,
    });
  }
});

test('disabled, unbound, redirected, missing, old-client and malformed requests fail before Linux starts', async () => {
  const { workspace, execute } = setup([
    plugin('get_file_contents'),
    { ...plugin('push_files'), approval: 'deny' },
    { ...plugin('get_me'), ref: { source: 'mcp', serverId: 'other', rawToolName: 'get_me' } },
  ]);
  for (const name of [
    'push:org/repo',
    'git:org/..',
    'git:org/repo?x',
    'github:get_me',
    'run_workspace',
  ]) {
    const result = await workspace.execute({ ...call, input: { ...input, connection: { name } } });
    expect(result.value).toMatchObject({ code: 'connection_unavailable' });
  }
  expect(execute).not.toHaveBeenCalled();
  const old = setup([plugin('get_me')], false);
  await old.workspace.execute({
    ...call,
    input: { ...input, connection: { name: 'github:get_me' } },
  });
  expect(old.execute).not.toHaveBeenCalled();
  expect(old.workspace.inputSchema).not.toHaveProperty('properties.connection');
});

test('auto mode keeps a connected command automatic but cannot promote an approval exception', async () => {
  const { workspace, execute } = setup(
    [plugin('get_me'), { ...plugin('push_files'), autoApprovalEligible: false }],
    true,
    true,
  );
  const read = { ...input, connection: { name: 'github:get_me' } };
  expect(workspace.approval).toBe('auto');
  expect(workspace.connectionTarget?.(read)?.approval).toBe('auto');
  expect(workspace.requiresApproval?.(read)).toBeFalsy();
  await workspace.execute({ ...call, input: { ...input, connection: { name: 'push:org/repo' } } });
  expect(execute).not.toHaveBeenCalled();
});
