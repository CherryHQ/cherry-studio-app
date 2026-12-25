import type { RuntimeJsonValue } from '../../runtime';
import { createDataTools } from '../file/data';
import { managedFiles } from '../file/managedFiles';
import { createMediaTools } from '../file/media';
import { createPdfTools } from '../file/pdf';
import { createFileRangeTools } from '../file/ranges';
import { createVersionTools } from '../file/versions';

jest.mock('../file/managedFiles', () => ({
  managedFiles: {
    resolveAvailable: jest.fn(),
    size: () => 100,
    localUri: () => 'file:///source',
    createFileEntry: jest.fn(),
    temporaryUri: () => 'file:///temporary',
    discard: jest.fn(),
  },
}));
jest.mock('@/backend/services/file/media', () => ({
  canRenderMedia: true,
  canDecodeMedia: () => true,
  renderMedia: jest.fn(),
}));
jest.mock('@/backend/services/file/pdf', () => ({ canProcessPdf: true }));

const id = '00000000-0000-7000-8000-000000000001';
const file = { file_entry_id: id };
const pair = { left: id, right: id };
const image = { file_entry_ids: [id], filename: 'photo.png', format: 'png' };
const access = { folderId: null, resolveRead: jest.fn(async () => id) };
const tools = [
  createFileRangeTools,
  createDataTools,
  createVersionTools,
  createPdfTools,
  createMediaTools,
].flatMap((factory) => factory(access));
function run(name: string, input: RuntimeJsonValue, signal = new AbortController().signal) {
  const tool = tools.find((item) => item.providerName === name)!;
  return tool.execute({
    input,
    signal,
    toolCallId: name,
    turnId: 'turn',
  });
}

beforeEach(() => {
  jest.clearAllMocks();
});

test.each<[string, RuntimeJsonValue]>([
  ['read_archive', file],
  ['extract_archive', { ...file, path: 'info.txt' }],
  ['scan_text', file],
  ['query_data', { ...file, format: 'csv' }],
  ['diff_files', pair],
  ['compare_documents', pair],
  ['compare_workbooks', { ...pair, key: 'order' }],
  ['file_history', file],
  ['restore_version', { ...file, revision: 2, version_id: '00000000-0000-7000-8000-000000000002' }],
  ['read_pdf_page', { ...file, page: 1 }],
  ['process_pdf', { sources: [file], operation: 'compose', filename: 'out.pdf' }],
  ['process_image', image],
  ['process_media', { clips: [file], filename: 'audio.wav' }],
])(
  '%s checks a referenced ID before opening a file and never exposes a private path',
  async (name, input) => {
    access.resolveRead.mockRejectedValue(new Error('Outside workspace at file:///private'));
    const result = await run(name, input);
    expect(access.resolveRead).toHaveBeenCalledWith(file);
    expect(managedFiles.resolveAvailable).not.toHaveBeenCalled();
    expect(result).toMatchObject({ value: { status: 'error' }, artifacts: [] });
    expect(JSON.stringify(result)).not.toContain('file:///private');
  },
);

test('a source change during rendering discards the output before it is registered with the library', async () => {
  access.resolveRead.mockResolvedValue(id);
  for (const revision of [1, 2]) {
    jest.mocked(managedFiles.resolveAvailable).mockResolvedValueOnce(
      new Map([
        [
          id,
          {
            fileEntryId: id,
            name: 'source.jpg',
            mediaType: 'image/jpeg',
            size: 100,
            revision,
          },
        ],
      ]),
    );
  }
  await expect(run('process_image', image)).resolves.toMatchObject({
    value: { status: 'error', message: expect.stringContaining('changed') },
    artifacts: [],
  });
  expect(managedFiles.discard).toHaveBeenCalledWith('file:///temporary');
  expect(managedFiles.createFileEntry).not.toHaveBeenCalled();
});

test('reuses the schema without retaining another turn’s read access', async () => {
  const other = { folderId: null, resolveRead: jest.fn().mockRejectedValue(new Error('denied')) };
  const scan = createFileRangeTools(other).find((tool) => tool.providerName === 'scan_text')!;
  expect(scan.inputSchema).toBe(
    tools.find((tool) => tool.providerName === 'scan_text')!.inputSchema,
  );
  await scan.execute({
    input: file,
    signal: new AbortController().signal,
    toolCallId: 'scan',
    turnId: 'other',
  });
  expect(other.resolveRead).toHaveBeenCalledWith(file);
  expect(access.resolveRead).not.toHaveBeenCalled();
});

test('history and directory reads can start during a scan, while previews and searches queue and cancel', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const denied = new Error('denied');
  access.resolveRead
    .mockImplementationOnce(async () => {
      await gate;
      throw denied;
    })
    .mockRejectedValue(denied);
  const scan = run('scan_text', file);
  const controller = new AbortController();
  const preview = run('read_archive', { ...file, path: 'notes.txt' }, controller.signal);
  const search = run('read_archive', { ...file, query: 'error' }, controller.signal);
  const history = run('file_history', file);
  const listing = run('read_archive', { ...file, prefix: 'logs/' });
  try {
    await Promise.all([history, listing]);
    expect(access.resolveRead).toHaveBeenCalledTimes(3);
    controller.abort();
    await expect(preview).rejects.toBe(controller.signal.reason);
    await expect(search).rejects.toBe(controller.signal.reason);
  } finally {
    release();
    await scan;
  }
  await run('read_archive', { ...file, query: 'error' });
  expect(access.resolveRead).toHaveBeenCalledTimes(4);
});
