import { fromByteArray } from 'base64-js';
import { Asset } from 'expo-asset';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { prepareExportAgentAvatar } from '../prepareExportAgentAvatar';

const VALID_WEBP = Uint8Array.from(
  Buffer.from('UklGRhwAAABXRUJQVlA4TA8AAAAvAYAAAAcQ/Y/+ByKi/wEA', 'base64'),
);
const VALID_WEBP_BASE64 = fromByteArray(VALID_WEBP);
const VALID_LARGE_WEBP = (() => {
  // Real 2x3 lossless WebP with trailing metadata chunk padding it past 64 KiB so downsampling runs.
  const extra = new Uint8Array(70_000);
  const chunk = new Uint8Array(8 + extra.length);
  for (let i = 0; i < 4; i++) chunk[i] = 'XMP '.charCodeAt(i);
  new DataView(chunk.buffer).setUint32(4, extra.length, true);
  // Wrap a valid VP8X (2x3) + VP8L + XMP chunk.
  const vp8x = new Uint8Array(18);
  for (let i = 0; i < 4; i++) vp8x[i] = 'VP8X'.charCodeAt(i);
  new DataView(vp8x.buffer).setUint32(4, 10, true);
  vp8x[12] = 1; // width = 2
  vp8x[15] = 2; // height = 3
  const vp8lChunk = VALID_WEBP.subarray(12);
  const bodyLen = vp8x.length + vp8lChunk.length + chunk.length;
  const out = new Uint8Array(12 + bodyLen);
  for (let i = 0; i < 4; i++) out[i] = 'RIFF'.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, 4 + bodyLen, true);
  for (let i = 0; i < 4; i++) out[8 + i] = 'WEBP'.charCodeAt(i);
  out.set(vp8x, 12);
  out.set(vp8lChunk, 12 + vp8x.length);
  out.set(chunk, 12 + vp8x.length + vp8lChunk.length);
  return out;
})();

const mockFiles = new Map<string, Uint8Array>();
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
      return mockFiles.get(this.uri)?.byteLength ?? 0;
    }
    async bytes() {
      const record = mockFiles.get(this.uri);
      if (!record) throw new Error('Missing file');
      return record;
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

test('reads small valid avatar images directly without invoking native resizing', async () => {
  mockFiles.set('file:///avatars/small.webp', VALID_WEBP);
  const result = await prepareExportAgentAvatar(
    { avatar: 'agent-avatar-file:a.webp', avatarUri: 'file:///avatars/small.webp' },
    signal(),
  );
  expect(result).toEqual({ kind: 'image', base64: VALID_WEBP_BASE64 });
  expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
});

test('downsamples large valid avatar files to 128px WebP and cleans up the temporary output', async () => {
  mockFiles.set('file:///avatars/large.webp', VALID_LARGE_WEBP);
  mockFiles.set('file:///tmp/resized.webp', VALID_WEBP);
  const result = await prepareExportAgentAvatar(
    { avatar: 'agent-avatar-file:a.webp', avatarUri: 'file:///avatars/large.webp' },
    signal(),
  );
  expect(result).toEqual({ kind: 'image', base64: VALID_WEBP_BASE64 });
  expect(ImageManipulator.manipulate).toHaveBeenCalledWith('file:///avatars/large.webp', {
    maxHeight: 128,
    maxWidth: 128,
  });
  expect(mockSaveAsync).toHaveBeenCalledWith({ compress: 0.82, format: SaveFormat.WEBP });
  expect(mockImageRelease).toHaveBeenCalledTimes(1);
  expect(mockContextRelease).toHaveBeenCalledTimes(1);
  expect(mockDeleted.has('file:///tmp/resized.webp')).toBe(true);
});

test('rejects corrupted or active large files before invoking native ImageManipulator', async () => {
  const corruptLarge = new TextEncoder().encode(`<svg>${'x'.repeat(70_000)}</svg>`);
  mockFiles.set('file:///avatars/corrupt.webp', corruptLarge);
  await expect(
    prepareExportAgentAvatar(
      { avatar: 'cherry-ip:whale:cobalt', avatarUri: 'file:///avatars/corrupt.webp' },
      signal(),
    ),
  ).resolves.toEqual({ kind: 'cherry-ip', outfit: 'whale', color: 'cobalt' });
  expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
});

test('supports valid inline data-URL images and falls through on invalid or missing images', async () => {
  await expect(
    prepareExportAgentAvatar(
      { avatarUri: `data:image/webp;base64,${VALID_WEBP_BASE64}` },
      signal(),
    ),
  ).resolves.toEqual({ kind: 'image', base64: VALID_WEBP_BASE64 });

  await expect(
    prepareExportAgentAvatar(
      { avatar: '🤖', avatarUri: `data:image/webp;base64,${btoa('not-a-webp')}` },
      signal(),
    ),
  ).resolves.toEqual({ kind: 'emoji', value: '🤖' });

  await expect(
    prepareExportAgentAvatar(
      { avatar: 'cherry-ip:whale:cobalt', avatarUri: 'file:///missing.webp' },
      signal(),
    ),
  ).resolves.toEqual({ kind: 'cherry-ip', outfit: 'whale', color: 'cobalt' });
});

test('resolves built-in DeepSeek, Cherry IP presets, remote 64-unit text emojis, and empty-avatar fallback', async () => {
  mockFiles.set('file:///bundle/deepseek.webp', VALID_WEBP);
  jest
    .mocked(Asset.loadAsync)
    .mockResolvedValueOnce([{ localUri: 'file:///bundle/deepseek.webp' }] as never);
  await expect(prepareExportAgentAvatar({ avatar: 'builtin:deepseek' }, signal())).resolves.toEqual(
    { kind: 'image', base64: VALID_WEBP_BASE64 },
  );

  await expect(
    prepareExportAgentAvatar({ avatar: 'cherry-ip:fox:amber' }, signal()),
  ).resolves.toEqual({ kind: 'cherry-ip', outfit: 'fox', color: 'amber' });

  await expect(
    prepareExportAgentAvatar({ emoji: ' cherry-ip:cloud:cyan ' }, signal()),
  ).resolves.toEqual({ kind: 'cherry-ip', outfit: 'cloud', color: 'cyan' });

  const longRemoteEmoji = 'A'.repeat(48);
  await expect(prepareExportAgentAvatar({ emoji: longRemoteEmoji }, signal())).resolves.toEqual({
    kind: 'emoji',
    value: longRemoteEmoji,
  });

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
