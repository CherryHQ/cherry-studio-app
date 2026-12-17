import { Asset } from 'expo-asset';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { prepareExportAgentAvatar } from '../prepareExportAgentAvatar';

type MockFileRecord = { base64: string; size: number };
const mockFiles = new Map<string, MockFileRecord>();
const mockDeleted = new Set<string>();
const mockSaveAsync = jest.fn();
const mockRenderAsync = jest.fn();
const mockImageRelease = jest.fn();
const mockContextRelease = jest.fn();

jest.mock('@/assets/avatars/deepseek.webp', () => 73);
jest.mock('expo-asset', () => ({
  Asset: { loadAsync: jest.fn() },
}));
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { WEBP: 'webp' },
  ImageManipulator: {
    manipulate: jest.fn(() => ({
      renderAsync: mockRenderAsync,
      release: mockContextRelease,
    })),
  },
}));
jest.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    get size() {
      return mockFiles.get(this.uri)?.size ?? 0;
    }
    async base64() {
      const record = mockFiles.get(this.uri);
      if (!record) throw new Error('Missing file');
      return record.base64;
    }
    delete() {
      mockDeleted.add(this.uri);
      mockFiles.delete(this.uri);
    }
  },
}));

const signal = () => new AbortController().signal;

beforeEach(() => {
  mockFiles.clear();
  mockDeleted.clear();
  jest.clearAllMocks();
  mockSaveAsync.mockResolvedValue({ uri: 'file:///tmp/resized.webp' });
  mockRenderAsync.mockResolvedValue({
    saveAsync: mockSaveAsync,
    release: mockImageRelease,
  });
});

test('reads small local avatar images directly without invoking native resizing', async () => {
  mockFiles.set('file:///avatars/small.webp', { base64: 'UklGRg==', size: 1024 });
  const result = await prepareExportAgentAvatar(
    { avatar: 'agent-avatar-file:a.webp', avatarUri: 'file:///avatars/small.webp' },
    signal(),
  );
  expect(result).toEqual({ kind: 'image', base64: 'UklGRg==' });
  expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
});

test('downsamples large avatar files to 128px WebP and cleans up the temporary output', async () => {
  mockFiles.set('file:///avatars/large.webp', { base64: 'T1JJRw==', size: 200_000 });
  mockFiles.set('file:///tmp/resized.webp', { base64: 'U01BTA==', size: 4096 });
  const result = await prepareExportAgentAvatar(
    { avatar: 'agent-avatar-file:a.webp', avatarUri: 'file:///avatars/large.webp' },
    signal(),
  );
  expect(result).toEqual({ kind: 'image', base64: 'U01BTA==' });
  expect(ImageManipulator.manipulate).toHaveBeenCalledWith('file:///avatars/large.webp', {
    maxHeight: 128,
    maxWidth: 128,
  });
  expect(mockSaveAsync).toHaveBeenCalledWith({ compress: 0.82, format: SaveFormat.WEBP });
  expect(mockImageRelease).toHaveBeenCalledTimes(1);
  expect(mockContextRelease).toHaveBeenCalledTimes(1);
  expect(mockDeleted.has('file:///tmp/resized.webp')).toBe(true);
});

test('supports inline data-URL images and falls through when a file URI is unreadable', async () => {
  await expect(
    prepareExportAgentAvatar({ avatarUri: 'data:image/webp;base64,QUFBQQ==' }, signal()),
  ).resolves.toEqual({ kind: 'image', base64: 'QUFBQQ==' });

  await expect(
    prepareExportAgentAvatar(
      { avatar: 'cherry-ip:whale:cobalt', avatarUri: 'file:///missing.webp' },
      signal(),
    ),
  ).resolves.toEqual({ kind: 'cherry-ip', outfit: 'whale', color: 'cobalt' });
});

test('resolves built-in DeepSeek, Cherry IP presets, emojis, and empty-avatar fallback', async () => {
  mockFiles.set('file:///bundle/deepseek.webp', { base64: 'REVFUA==', size: 8726 });
  jest
    .mocked(Asset.loadAsync)
    .mockResolvedValueOnce([{ localUri: 'file:///bundle/deepseek.webp' }] as never);
  await expect(prepareExportAgentAvatar({ avatar: 'builtin:deepseek' }, signal())).resolves.toEqual(
    { kind: 'image', base64: 'REVFUA==' },
  );

  await expect(
    prepareExportAgentAvatar({ avatar: 'cherry-ip:fox:amber' }, signal()),
  ).resolves.toEqual({ kind: 'cherry-ip', outfit: 'fox', color: 'amber' });

  await expect(
    prepareExportAgentAvatar({ emoji: ' cherry-ip:cloud:cyan ' }, signal()),
  ).resolves.toEqual({ kind: 'cherry-ip', outfit: 'cloud', color: 'cyan' });

  await expect(prepareExportAgentAvatar({ avatar: '🤖' }, signal())).resolves.toEqual({
    kind: 'emoji',
    value: '🤖',
  });

  await expect(prepareExportAgentAvatar({ emoji: ' 🧑🏽‍💻 ' }, signal())).resolves.toEqual({
    kind: 'emoji',
    value: '🧑🏽‍💻',
  });

  await expect(prepareExportAgentAvatar({ avatar: null }, signal())).resolves.toEqual({
    kind: 'cherry-ip',
    outfit: 'mochi',
    color: 'cherry',
  });
});

test('propagates AbortSignal cancellation rather than falling back silently', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(prepareExportAgentAvatar({ avatar: '🤖' }, controller.signal)).rejects.toMatchObject(
    {
      name: 'AbortError',
    },
  );
});
