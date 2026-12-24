import { createWorkspaceTool } from '..';

const id = '02254af9-0c88-4358-a0cb-b1d192c79260';
function setup() {
  const execute = jest.fn(async () => ({ exitCode: 0, stdout: 'total: 30', stderr: '' }));
  const write = jest.fn(async () => ({ value: { status: 'created' }, artifacts: [] }));
  const access = {
    library: {
      folder: jest.fn(async () => ({
        id: 'a',
        name: 'test',
        parentId: null,
        createdAt: 1,
        updatedAt: 1,
        deletedAt: null,
      })),
    },
    folderId: 'a',
    resolveRead: jest.fn(async () => id),
  };
  const file = { fileEntryId: id, revision: 7, name: 'input.csv', size: 5, mediaType: 'text/csv' };
  const files = {
    resolveAvailable: jest.fn(async () => new Map([[id, file]])),
    readAsBytes: jest.fn(async () => new TextEncoder().encode('10,20')),
  };
  const tool = createWorkspaceTool({ available: async () => true, execute }, access, files, {
    execute: write,
  });
  const controller = new AbortController();
  const call = {
    signal: controller.signal,
    turnId: 'turn-1',
    toolCallId: 't',
    input: {
      action: 'run',
      args: ['python3', '/workspace/input.py'],
      inputs: [{ file_entry_id: id, revision: 7, name: 'data.csv' }],
      output: { filename: 'out.txt', base_file_entry_id: id, base_revision: 6 },
    },
  };
  return { tool, execute, write, access, files, call, controller };
}

test('reads the approved version and publishes stdout through the existing version-aware writer', async () => {
  const { tool, execute, write, call, access } = setup();
  const { value } = await tool.execute(call);
  expect(access.resolveRead).toHaveBeenCalledWith({ file_entry_id: id });
  expect(execute).toHaveBeenCalledWith(
    'a',
    { kind: 'run', argv: call.input.args, files: [{ name: 'data.csv', text: '10,20' }] },
    call.signal,
  );
  expect(write).toHaveBeenCalledWith({
    ...call,
    input: { ...call.input.output, content: 'total: 30', exact_filename: true, mode: 'overwrite' },
  });
  expect(value).toMatchObject({ exitCode: 0, output: { status: 'created' } });
});

test('a stale attachment or a package operation with attached files never starts the engine', async () => {
  const { tool, execute, files, call } = setup();
  call.input.inputs[0].revision = 1;
  await expect(tool.execute(call)).resolves.toMatchObject({
    value: { code: 'read_current_version' },
  });
  call.input.action = 'npm';
  await expect(tool.execute(call)).resolves.toMatchObject({ value: { code: 'invalid_input' } });
  expect(files.readAsBytes).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
});

test('a failed or cancelled command cannot publish a partial result', async () => {
  const { tool, execute, write, call, controller } = setup();
  execute.mockResolvedValueOnce({ exitCode: 1, stdout: 'partial', stderr: 'failed' });
  await expect(tool.execute(call)).resolves.toMatchObject({ value: { exitCode: 1 } });
  execute.mockImplementationOnce(async () => {
    controller.abort(new Error('cancel'));
    return { exitCode: 0, stdout: 'late', stderr: '' };
  });
  await expect(tool.execute(call)).rejects.toThrow('cancel');
  expect(write).not.toHaveBeenCalled();
});

test('the Agent can request scoped packages but cannot supply a registry', async () => {
  const { tool, execute, call } = setup();
  const input = { action: 'npm', args: ['@scope/lib@^1'] };
  await expect(
    tool.execute({ ...call, input: { ...input, registry: 'https://elsewhere' } }),
  ).resolves.toMatchObject({ value: { code: 'invalid_input' } });
  await tool.execute({ ...call, input });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledWith(
    'a',
    { kind: 'install', manager: 'npm', packages: input.args },
    call.signal,
  );
});
