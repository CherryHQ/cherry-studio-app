import { RuntimePluginError } from '@/shared/contracts/runtimePlugins';
import type { FileFolder } from '@/shared/data/types/fileLibrary';

import { createWorkspaceTool } from '..';
import type { RuntimeJsonValue } from '../../../runtime';

const id = '02254af9-0c88-4358-a0cb-b1d192c79260';

function setup(folderId: string | null = 'a', agentId = 'agent') {
  const execute = jest.fn(async () => ({ exitCode: 0, stdout: 'total: 30', stderr: '' }));
  const folder = jest.fn(async (): Promise<FileFolder | null> => ({
    id: 'a',
    name: 'test',
    parentId: null,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
  }));
  const tool = createWorkspaceTool(
    { available: async () => true, execute, sharedLinux: () => true },
    { folderId, library: { folder } },
    agentId,
  );
  const controller = new AbortController();
  const call = {
    signal: controller.signal,
    turnId: 'turn-1',
    toolCallId: 't',
    input: { action: 'run', args: ['python3', 'src/main.py'] },
  };
  return { tool, execute, call, folder, controller };
}

test('an unclassified native failure warns against replay without exposing private errors', async () => {
  const { tool, call, execute } = setup();
  execute.mockRejectedValueOnce(new RuntimePluginError('failed'));
  expect(await tool.execute(call)).toMatchObject({
    value: { code: 'failed', message: expect.stringContaining('Do not replay') },
    artifacts: [],
  });
  expect(execute).toHaveBeenCalledTimes(1);
});

test('the captured folder owns the mount and the model only supplies the command', async () => {
  const { tool, call, execute } = setup();
  expect(Object.keys((tool.inputSchema as { properties: object }).properties)).toEqual([
    'action',
    'args',
  ]);
  expect(tool.description).toContain('start in /workspace');
  expect(tool.description).toContain('root');
  expect(tool.description).toContain('network');
  expect(tool.description).toContain('published.files');
  expect(tool.approvalInput?.(call.input)).toEqual({ ...call.input, projectMounted: true });
  await tool.execute(call);
  expect(execute).toHaveBeenCalledWith('a', { kind: 'run', argv: call.input.args }, call.signal);
});

test('manual approval identifies the bound project and only the run receives turn attachments', async () => {
  const { call, folder, execute } = setup();
  const attachment = {
    fileEntryId: id,
    revision: 8,
    name: 'data.csv',
    size: 4,
    mediaType: 'text/csv',
  };
  const tool = createWorkspaceTool(
    { available: async () => true, execute, sharedLinux: () => true, projectFiles: () => true },
    { folderId: 'a', library: { folder } },
    'agent',
    'Invoices',
    new Map([[id, attachment]]),
  );
  expect(tool.description).toContain('/attachments');
  expect(tool.description).toContain('Trash');
  expect(tool.description).toContain('start in /workspace');
  expect(tool.description).not.toContain('/data/project');
  expect(tool.approvalInput?.(call.input)).toMatchObject({
    projectName: 'Invoices',
    attachments: ['data.csv'],
  });
  await tool.execute(call);
  expect(execute).toHaveBeenCalledWith('a', { kind: 'run', argv: call.input.args }, call.signal, [
    attachment,
  ]);
  const input = { action: 'npm', args: ['is-number'] };
  expect(tool.approvalInput?.(input)).toEqual({ ...input, projectName: 'Invoices' });
  await expect(tool.execute({ ...call, input })).resolves.toMatchObject({
    value: { exitCode: 0, nextRun: { cwd: '/workspace', program: 'node' } },
  });
  expect(execute).toHaveBeenLastCalledWith(
    'a',
    { kind: 'install', manager: 'npm', packages: input.args },
    call.signal,
  );
  const pip = { action: 'pip', args: ['colorama'] };
  await expect(tool.execute({ ...call, input: pip })).resolves.toMatchObject({
    value: { nextRun: { cwd: '/workspace', program: 'python3' } },
  });
  execute.mockResolvedValueOnce({ exitCode: 1, stdout: '', stderr: 'failed' });
  const failed = await tool.execute({ ...call, input: pip });
  expect(failed.value).not.toHaveProperty('nextRun');
});

test('an unlinked chat uses the shared disk and never claims access to a Cherry folder', async () => {
  const { tool, call, execute, folder } = setup(null);
  expect(tool.description).toContain('No Cherry folder is mounted');
  expect(tool.description).toContain('start in /data/project');
  expect(tool.description).not.toContain('/workspace');
  expect(tool.approvalInput?.(call.input)).toEqual(call.input);
  await tool.execute(call);
  expect(execute).toHaveBeenCalledWith(null, { kind: 'run', argv: call.input.args }, call.signal);
  expect(folder).not.toHaveBeenCalled();
});

test('Linux follows the configured tool policy, with manual grants scoped by agent, action and folder', () => {
  const { tool, call } = setup();
  expect(tool.approval).toBe('ask');
  expect(tool.requiresApproval).toBeUndefined();
  expect(tool.checkTurnAccess).toBeUndefined();
  const scopes = ['run', 'npm', 'pip'].map((action) =>
    tool.sessionApproval?.({ ...call.input, action }),
  );
  expect(scopes).not.toContain(undefined);
  expect(new Set(scopes).size).toBe(3);
  expect(setup('a', 'another').tool.sessionApproval?.(call.input)).not.toBe(scopes[0]);
  expect(setup('b').tool.executionSettingsKey).not.toBe(tool.executionSettingsKey);
  expect(setup(null).tool.executionSettingsKey).not.toBe(tool.executionSettingsKey);
});

test('returns version receipts and binary file artifacts from a successful command', async () => {
  const { tool, call, execute } = setup();
  const result = {
    exitCode: 0,
    stdout: '',
    stderr: '',
    published: {
      directories: ['out'],
      files: [
        { path: 'out/Icon.png', size: 1024, fileEntryId: id, revision: 91, mediaType: 'image/png' },
      ],
    },
  };
  execute.mockResolvedValueOnce(result);
  await expect(tool.execute(call)).resolves.toEqual({
    value: result,
    artifacts: [
      {
        ref: { kind: 'managed-file', fileEntryId: id },
        kind: 'created',
        name: 'Icon.png',
        mediaType: 'image/png',
      },
    ],
  });
});

test('keeps Git metadata in the project receipt without attaching it to the chat', async () => {
  const { tool, call, execute } = setup();
  const paths = [
    '.git/HEAD',
    'docs/.git/hooks/pre-commit.sample',
    'docs/.gitignore',
    'docs/README.md',
  ];
  const result = {
    exitCode: 0,
    stdout: '',
    stderr: '',
    published: {
      directories: ['docs'],
      files: paths.map((path, i) => ({
        path,
        fileEntryId: `file-${i}`,
        mediaType: 'text/plain',
        revision: 1,
        size: 4,
      })),
    },
  };
  execute.mockResolvedValueOnce(result);
  const output = await tool.execute(call);
  expect(output.value).toEqual(result);
  expect(output.artifacts.map(({ name }) => name)).toEqual(['.gitignore', 'README.md']);
});

test('old transfer, mount and privilege parameters cannot change the operation', async () => {
  const { tool, call, execute } = setup();
  const invalid: Record<string, RuntimeJsonValue>[] = [
    { action: 'root' },
    { workspace: 'write' },
    { workspace: 'read' },
    { workspace: 'private' },
    { inputs: [{ name: 'old', file_entry_id: id, revision: 1 }] },
    { output: { filename: 'out' } },
    { projectMounted: true },
    { folderId: 'other' },
    { action: 'npm', registry: 'https://elsewhere' },
  ];
  for (const extra of invalid) {
    const input = { ...call.input, ...extra };
    expect(tool.sessionApproval?.(input)).toBeUndefined();
    await expect(tool.execute({ ...call, input })).resolves.toMatchObject({
      value: { code: 'invalid_input' },
    });
  }
  expect(execute).not.toHaveBeenCalled();
});

test('npm redirects an existing dependency directory to a separate project command', async () => {
  const { tool, call, execute } = setup();
  execute.mockRejectedValueOnce(new RuntimePluginError('project-dependencies'));
  const result = await tool.execute({ ...call, input: { action: 'npm', args: ['is-number'] } });
  expect(result.value).toMatchObject({
    status: 'error',
    code: 'project-dependencies',
    message: expect.stringContaining('npm install'),
  });
  expect(result.value).not.toHaveProperty('nextRun');
  expect(execute).toHaveBeenCalledTimes(1);
});

test('a deleted project never falls through to a detached command', async () => {
  const { tool, call, folder, execute } = setup();
  folder.mockResolvedValueOnce(null);
  await expect(tool.execute(call)).resolves.toMatchObject({
    value: { code: 'workspace_unavailable' },
  });
  expect(execute).not.toHaveBeenCalled();
});

test('conflict, failed exit and cancellation cannot publish partial artifacts or replay', async () => {
  const { tool, call, execute, controller } = setup();
  execute.mockRejectedValueOnce(new RuntimePluginError('conflict'));
  await expect(tool.execute(call)).resolves.toMatchObject({
    value: { code: 'conflict', message: expect.stringContaining('Do not replay') },
    artifacts: [],
  });
  execute.mockResolvedValueOnce({ exitCode: 1, stdout: 'partial', stderr: 'failed' });
  await expect(tool.execute(call)).resolves.toMatchObject({
    value: { exitCode: 1 },
    artifacts: [],
  });
  execute.mockImplementationOnce(async () => {
    controller.abort(new Error('cancel'));
    return { exitCode: 0, stdout: 'late', stderr: '' };
  });
  await expect(tool.execute(call)).rejects.toThrow('cancel');
  expect(execute).toHaveBeenCalledTimes(3);
});

test.each(['npm', 'pip'])(
  '%s installs use a backend registry and do not mount the folder',
  async (action) => {
    const { tool, call, execute } = setup();
    const packages =
      action === 'npm' ? ['@scope/lib@^1', 'yocto-queue'] : ['idna==3.10', 'requests[socks]>=2'];
    const input = { action, args: [...packages, packages[0]!] };
    expect(tool.description).toContain('one npm or pip call per manager');
    expect(tool.approvalInput?.(input)).toEqual(input);
    const result = await tool.execute({ ...call, input });
    expect(result.value).not.toHaveProperty('nextRun');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith(
      'a',
      { kind: 'install', manager: action, packages },
      call.signal,
    );
  },
);
