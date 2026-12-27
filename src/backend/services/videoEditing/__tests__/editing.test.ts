import { composeVideoFile, inspectVideoFile, renderMedia } from '@/backend/services/file/media';
import type { VideoComposition } from '@/shared/data/types/videoEditing';

import { createVideoEditingModule } from '..';

const mockDelete = jest.fn();
jest.mock('expo-crypto', () => ({ randomUUID: () => 'export' }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache', availableDiskSpace: 4096 },
  File: class {
    readonly exists = true;
    readonly size = 512;
    readonly uri: string;
    constructor(...parts: string[]) {
      this.uri = parts.join('/');
    }
    delete() {
      mockDelete(this.uri);
    }
  },
}));
jest.mock('@/backend/services/file/media', () => ({
  canInspectVideo: true,
  canComposeVideo: true,
  canRenderMedia: true,
  inspectVideoFile: jest.fn(),
  composeVideoFile: jest.fn(),
  renderMedia: jest.fn(),
  inspectImageFile: () => ({ format: 'jpeg' }),
}));

const id = '11111111-1111-4111-8111-111111111111';
const input: VideoComposition = {
  ratio: '16:9',
  resolution: '720p',
  fit: 'cover',
  clips: [{ id, fileId: id, inMs: 0, outMs: 3000, muted: false }],
};
const uri = 'file:///internal/source.mp4';
function setup() {
  jest.clearAllMocks();
  jest
    .mocked(inspectVideoFile)
    .mockResolvedValue({ width: 1280, height: 720, duration: 3, hasAudio: 1 });
  const files = {
    resolve: jest.fn().mockResolvedValue({
      uri,
      entry: { id, filename: 'source.mp4', mediaType: 'video/mp4', size: 512 },
    }),
    createFileEntry: jest.fn().mockResolvedValue({ id: 'saved' }),
  };
  const controller = new AbortController();
  const editor = createVideoEditingModule(files, (write) => write);
  return { files, editor, controller, signal: controller.signal };
}

test('validates sources again at export and discards a stale plan without encoding', async () => {
  const { editor, files, signal } = setup();
  await editor.review(input, signal);
  files.resolve.mockResolvedValueOnce(null);
  await expect(editor.compose(input, 'draft', signal)).rejects.toThrow('source');
  expect(composeVideoFile).not.toHaveBeenCalled();
  expect(files.createFileEntry).not.toHaveBeenCalled();
});

test('keeps a verified copy in the library and cleans up only the scratch movie', async () => {
  const { editor, files, signal } = setup();
  await expect(editor.compose(input, 'Summer', signal)).resolves.toEqual({ id: 'saved' });
  expect(files.createFileEntry).toHaveBeenCalledWith(
    {
      uri: 'file:///cache/cut-export.mp4',
      name: 'Summer.mp4',
      mediaType: 'video/mp4',
      provenance: 'document-export',
    },
    signal,
  );
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(mockDelete).toHaveBeenCalledWith('file:///cache/cut-export.mp4');
});

test('cancellation at the end of encoding suppresses the managed write', async () => {
  const { editor, controller, files, signal } = setup();
  jest.mocked(composeVideoFile).mockImplementationOnce(async () => {
    controller.abort();
  });
  await expect(editor.compose(input, 'Summer', signal)).rejects.toThrow();
  expect(files.createFileEntry).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalledWith('file:///cache/cut-export.mp4');
});

test('a still comes from the requested time and cannot use the exclusive end', async () => {
  const { editor, files, signal } = setup();
  await expect(editor.frame(id, 3000, signal)).rejects.toThrow('range');
  await editor.frame(id, 1250, signal);
  expect(renderMedia).toHaveBeenCalledWith(
    expect.objectContaining({ sources: [uri], seconds: 1.25 }),
    'file:///cache/cut-export.jpg',
    signal,
  );
  expect(files.createFileEntry).toHaveBeenCalledTimes(1);
});
