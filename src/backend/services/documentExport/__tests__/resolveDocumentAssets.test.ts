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
