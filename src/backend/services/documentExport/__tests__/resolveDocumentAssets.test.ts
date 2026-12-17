import fs from 'node:fs';
import path from 'node:path';

import { fetch } from 'expo/fetch';

import {
  inspectImage,
  MAX_EXPORT_IMAGE_BYTES,
  resolveDocumentAssets,
} from '../resolveDocumentAssets';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

const png = () =>
  Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=',
    ),
    (character) => character.charCodeAt(0),
  );

test('inspects dimensions without native decoding and rejects animated/active formats', () => {
  expect(inspectImage(png())).toEqual({ width: 1, height: 1, mediaType: 'image/png' });
  const animated = png();
  new DataView(animated.buffer).setUint32(37, 0x6163544c);
  expect(() => inspectImage(animated)).toThrow();
  expect(() => inspectImage(new TextEncoder().encode('<svg onload="alert(1)"></svg>'))).toThrow();
});

test.each([
  { width: 0, height: 1 },
  { width: 8193, height: 1 },
  { width: 5000, height: 4000 },
])(
  'image dimensions outside the decode budget produce a placeholder: %j',
  async ({ width, height }) => {
    const source = png();
    const header = new DataView(source.buffer);
    header.setUint32(16, width);
    header.setUint32(20, height);
    const cache = new Map();
    const result = await resolveDocumentAssets(
      new Map([['asset', { kind: 'managed-file', fileEntryId: 'file' }]]),
      cache,
      async () => source,
      new AbortController().signal,
    );
    expect(result.images.size).toBe(0);
    expect(result.issues).toEqual([{ code: 'image-unavailable', label: 'Image' }]);
    expect(cache.size).toBe(0);
  },
);

test('oversized managed and prepared assets are omitted before base64 conversion', async () => {
  const decode = jest.spyOn(globalThis, 'atob');
  const cache = new Map();
  try {
    const result = await resolveDocumentAssets(
      new Map([
        ['managed', { kind: 'managed-file', fileEntryId: 'file' }],
        ['prepared', { kind: 'prepared-image', base64: 'A'.repeat(MAX_EXPORT_IMAGE_BYTES * 2) }],
      ]),
      cache,
      async () => new Uint8Array(MAX_EXPORT_IMAGE_BYTES + 1),
      new AbortController().signal,
    );
    expect(result.images.size).toBe(0);
    expect(result.issues).toHaveLength(2);
    expect(cache.size).toBe(0);
    expect(decode).not.toHaveBeenCalled();
  } finally {
    decode.mockRestore();
  }
});

test('admits embedded images within the cumulative budget in document order', async () => {
  const large = new Uint8Array(3.5 * 1024 * 1024);
  large.set(png());
  const small = png();
  const ids = ['first', 'second', 'third', 'fourth', 'small'];
  const sources = new Map(
    ids.map((id) => [id, { kind: 'managed-file' as const, fileEntryId: id }]),
  );
  const cache = new Map();
  const result = await resolveDocumentAssets(
    sources,
    cache,
    async (id) => (id === 'small' ? small : large),
    new AbortController().signal,
  );
  expect([...result.images.keys()]).toEqual(['first', 'second', 'third', 'small']);
  expect(result.issues).toEqual([{ code: 'image-unavailable', label: 'Image' }]);
  expect(cache.has('managed:fourth')).toBe(false);
});

test('the same managed image at different transcript positions is read once and cached by source', async () => {
  const read = jest.fn(async () => png());
  const cache = new Map();
  const sources = new Map([
    ['answer:first', { kind: 'managed-file' as const, fileEntryId: 'image' }],
    ['answer:again', { kind: 'managed-file' as const, fileEntryId: 'image' }],
  ]);
  const result = await resolveDocumentAssets(sources, cache, read, new AbortController().signal);
  expect(result.images.size).toBe(2);
  expect(read).toHaveBeenCalledTimes(1);
  await resolveDocumentAssets(sources, cache, read, new AbortController().signal);
  expect(read).toHaveBeenCalledTimes(1);
});

test.each([null, '68', String(MAX_EXPORT_IMAGE_BYTES + 1)])(
  'remote image reads enforce the byte limit (content-length: %s)',
  async (contentLength) => {
    const read = jest
      .fn()
      .mockResolvedValueOnce({ done: false, value: png() })
      .mockResolvedValueOnce({ done: false, value: new Uint8Array(MAX_EXPORT_IMAGE_BYTES) });
    const cancel = jest.fn(async () => {});
    const getReader = jest.fn(() => ({ read, cancel }));
    jest.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      headers: { get: () => contentLength },
      body: { getReader },
    } as never);
    const cache = new Map();
    const result = await resolveDocumentAssets(
      new Map([['remote', { kind: 'remote-image', url: 'https://example.com/photo.png' }]]),
      cache,
      jest.fn(),
      new AbortController().signal,
    );
    expect(result.images.size).toBe(0);
    expect(result.issues).toEqual([{ code: 'image-unavailable', label: 'Image' }]);
    expect(cache.size).toBe(0);
    if (Number(contentLength) > MAX_EXPORT_IMAGE_BYTES) {
      expect(getReader).not.toHaveBeenCalled();
    } else {
      expect(read).toHaveBeenCalledTimes(2);
      expect(cancel).toHaveBeenCalledTimes(1);
    }
    expect(fetch).toHaveBeenCalledWith(
      'https://example.com/photo.png',
      expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
    );
  },
);

test('cancelling a remote read releases its stream without caching a partial image', async () => {
  const controller = new AbortController();
  const read = jest.fn(async () => {
    controller.abort();
    return { done: false, value: png() };
  });
  const cancel = jest.fn(async () => {});
  jest.mocked(fetch).mockResolvedValueOnce({
    ok: true,
    body: { getReader: () => ({ read, cancel }) },
  } as never);
  const cache = new Map();
  await expect(
    resolveDocumentAssets(
      new Map([['remote', { kind: 'remote-image', url: 'https://example.com/photo.png' }]]),
      cache,
      jest.fn(),
      controller.signal,
    ),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(read).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(cache.size).toBe(0);
});

test('prepared image bytes render without any file or network reader and reject active formats', async () => {
  const read = jest.fn();
  const networkCalls = jest.mocked(fetch).mock.calls.length;
  const result = await resolveDocumentAssets(
    new Map([
      [
        'remote-snapshot',
        { kind: 'prepared-image' as const, base64: btoa(String.fromCharCode(...png())) },
      ],
      [
        'unsafe',
        { kind: 'prepared-image' as const, base64: btoa('<svg onload="alert(1)"></svg>') },
      ],
    ]),
    new Map(),
    read,
    new AbortController().signal,
  );
  expect(result.images.get('remote-snapshot')).toMatch(/^data:image\/png;base64,/);
  expect(result.images.has('unsafe')).toBe(false);
  expect(result.issues).toHaveLength(1);
  expect(read).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(networkCalls);
});

function webpChunk(fourcc: string, payload: Uint8Array): Uint8Array {
  const padded = payload.length + (payload.length & 1);
  const chunk = new Uint8Array(8 + padded);
  for (let i = 0; i < 4; i++) chunk[i] = fourcc.charCodeAt(i);
  new DataView(chunk.buffer).setUint32(4, payload.length, true);
  chunk.set(payload, 8);
  return chunk;
}

function webpContainer(...chunks: Uint8Array[]): Uint8Array {
  const bodyLength = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(12 + bodyLength);
  for (let i = 0; i < 4; i++) out[i] = 'RIFF'.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, 4 + bodyLength, true);
  for (let i = 0; i < 4; i++) out[8 + i] = 'WEBP'.charCodeAt(i);
  let offset = 12;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

test('inspects still WebP formats (VP8, VP8L, VP8X) and rejects animated or truncated WebP', () => {
  const deepseekBytes = new Uint8Array(
    fs.readFileSync(path.resolve(process.cwd(), 'assets/avatars/deepseek.webp')),
  );
  expect(inspectImage(deepseekBytes)).toEqual({
    width: 384,
    height: 384,
    mediaType: 'image/webp',
  });

  const vp8lPayload = new Uint8Array(5);
  vp8lPayload[0] = 0x2f;
  // width = 64 (63), height = 48 (47)
  new DataView(vp8lPayload.buffer).setUint32(1, 63 | (47 << 14), true);
  const vp8l = webpContainer(webpChunk('VP8L', vp8lPayload));
  expect(inspectImage(vp8l)).toEqual({ width: 64, height: 48, mediaType: 'image/webp' });

  const vp8xPayload = new Uint8Array(10);
  // width = 128 (127), height = 96 (95)
  vp8xPayload[4] = 127;
  vp8xPayload[7] = 95;
  const stillVp8x = webpContainer(webpChunk('VP8X', vp8xPayload), webpChunk('VP8L', vp8lPayload));
  expect(inspectImage(stillVp8x)).toEqual({ width: 128, height: 96, mediaType: 'image/webp' });

  const animatedFlagPayload = new Uint8Array(vp8xPayload);
  animatedFlagPayload[0] = 0x02;
  const animatedVp8x = webpContainer(
    webpChunk('VP8X', animatedFlagPayload),
    webpChunk('VP8L', vp8lPayload),
  );
  expect(() => inspectImage(animatedVp8x)).toThrow();

  const animatedChunk = webpContainer(
    webpChunk('VP8X', vp8xPayload),
    webpChunk('ANIM', new Uint8Array(6)),
    webpChunk('VP8L', vp8lPayload),
  );
  expect(() => inspectImage(animatedChunk)).toThrow();

  expect(() => inspectImage(stillVp8x.subarray(0, stillVp8x.length - 2))).toThrow();
});
