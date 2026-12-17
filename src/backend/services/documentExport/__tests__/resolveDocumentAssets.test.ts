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

const REAL_VP8_WEBP = Uint8Array.from(
  Buffer.from(
    'UklGRj4AAABXRUJQVlA4IDIAAADQAQCdASoDAAIAAUAmJaACdLoB+AADsAD+6SIf+8+fufP3Pn/Rn/+U/fI4/kcf/KBAAA==',
    'base64',
  ),
);
const REAL_VP8L_WEBP = Uint8Array.from(
  Buffer.from('UklGRhwAAABXRUJQVlA4TA8AAAAvAYAAAAcQ/Y/+ByKi/wEA', 'base64'),
);
const REAL_VP8X_WEBP = Uint8Array.from(
  Buffer.from(
    'UklGRmAAAABXRUJQVlA4WAoAAAAQAAAAAwAAAQAAQUxQSAkAAAAAgICAgICAgIAAVlA4IDAAAAAQAgCdASoEAAIAAUAmJaACdLoB+AH4AAPIAP7scN/97BU5Nb/wff/bs2yr4/lMAAA=',
    'base64',
  ),
);

test('inspects real still WebP formats (VP8, VP8L, VP8X) and rejects corrupted, mismatched, or animated WebP', () => {
  const deepseekBytes = new Uint8Array(
    fs.readFileSync(path.resolve(process.cwd(), 'assets/avatars/deepseek.webp')),
  );
  expect(inspectImage(deepseekBytes)).toEqual({
    width: 384,
    height: 384,
    mediaType: 'image/webp',
  });
  expect(inspectImage(REAL_VP8_WEBP)).toEqual({ width: 3, height: 2, mediaType: 'image/webp' });
  expect(inspectImage(REAL_VP8L_WEBP)).toEqual({ width: 2, height: 3, mediaType: 'image/webp' });
  expect(inspectImage(REAL_VP8X_WEBP)).toEqual({ width: 4, height: 2, mediaType: 'image/webp' });

  // Reject header-only VP8L without bitstream bytes.
  const headerOnlyVp8l = new Uint8Array(5);
  headerOnlyVp8l[0] = 0x2f;
  expect(() => inspectImage(webpContainer(webpChunk('VP8L', headerOnlyVp8l)))).toThrow();

  // Reject VP8L with non-zero version bits.
  const badVersionVp8l = new Uint8Array(REAL_VP8L_WEBP);
  badVersionVp8l[24] |= 0x20;
  expect(() => inspectImage(badVersionVp8l)).toThrow();

  // Reject VP8 with show_frame=0 or first partition consuming the entire chunk.
  const hiddenVp8 = new Uint8Array(REAL_VP8_WEBP);
  hiddenVp8[20] &= ~0x10;
  expect(() => inspectImage(hiddenVp8)).toThrow();
  const exactExhaustedVp8 = new Uint8Array(REAL_VP8_WEBP);
  const chunkSize = new DataView(exactExhaustedVp8.buffer).getUint32(16, true);
  const exhaustedTag = ((chunkSize - 10) << 5) | 0x10;
  exactExhaustedVp8[20] = exhaustedTag & 0xff;
  exactExhaustedVp8[21] = (exhaustedTag >>> 8) & 0xff;
  exactExhaustedVp8[22] = (exhaustedTag >>> 16) & 0xff;
  expect(() => inspectImage(exactExhaustedVp8)).toThrow();

  // Reject non-zero padding byte on an odd-length WebP chunk.
  const nonZeroPadVp8l = new Uint8Array(REAL_VP8L_WEBP);
  nonZeroPadVp8l[nonZeroPadVp8l.length - 1] = 0x01;
  expect(() => inspectImage(nonZeroPadVp8l)).toThrow();

  // Reject VP8X whose outer canvas dimensions disagree with its inner image chunk.
  const mismatchedCanvasVp8x = new Uint8Array(REAL_VP8X_WEBP);
  mismatchedCanvasVp8x[24] = 99;
  expect(() => inspectImage(mismatchedCanvasVp8x)).toThrow();

  // Reject VP8X with animated flag or ANIM chunk.
  const animatedFlagVp8x = new Uint8Array(REAL_VP8X_WEBP);
  animatedFlagVp8x[20] |= 0x02;
  expect(() => inspectImage(animatedFlagVp8x)).toThrow();

  const animatedChunk = webpContainer(
    REAL_VP8X_WEBP.subarray(12, 30),
    webpChunk('ANIM', new Uint8Array(6)),
    REAL_VP8X_WEBP.subarray(30),
  );
  expect(() => inspectImage(animatedChunk)).toThrow();

  // Reject truncated RIFF container / missing trailing padding byte.
  expect(() => inspectImage(REAL_VP8X_WEBP.subarray(0, REAL_VP8X_WEBP.length - 2))).toThrow();
  const missingPadVp8l = new Uint8Array(REAL_VP8L_WEBP.subarray(0, REAL_VP8L_WEBP.length - 1));
  new DataView(missingPadVp8l.buffer).setUint32(4, missingPadVp8l.length - 8, true);
  expect(() => inspectImage(missingPadVp8l)).toThrow();
});
