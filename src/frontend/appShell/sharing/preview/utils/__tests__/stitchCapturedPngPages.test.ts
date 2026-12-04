import { stitchCapturedPngPages } from '../stitchCapturedPngPages';

const mockDirectories = new Set<string>();
const mockFiles = new Map<string, Uint8Array>();
const mockDimensions = new Map<string, { width: number; height: number }>();
const mockDrawImage = jest.fn();
const mockMakeSurface = jest.fn();
const mockLoadData = jest.fn();
const mockEncode = jest.fn();
const mockDataDispose = jest.fn();
const mockImageDispose = jest.fn();
const mockSnapshotDispose = jest.fn();
const mockGetCanvas = jest.fn();
const mockSurfaceDispose = jest.fn();
const encoded = new Uint8Array([137, 80, 78, 71]);

jest.mock('expo-crypto', () => ({ randomUUID: () => 'capture' }));
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  FileMode: { WriteOnly: 'write' },
  Directory: class {
    uri: string;
    constructor(...parts: ({ uri: string } | string)[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
    get exists() {
      return mockDirectories.has(this.uri);
    }
    create() {
      mockDirectories.add(this.uri);
    }
    delete() {
      mockDirectories.delete(this.uri);
      for (const uri of mockFiles.keys()) {
        if (uri.startsWith(`${this.uri}/`)) mockFiles.delete(uri);
      }
    }
  },
  File: class {
    uri: string;
    constructor(...parts: ({ uri: string } | string)[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
    get size() {
      return mockFiles.get(this.uri)?.byteLength ?? 0;
    }
    async copy(destination: { uri: string }) {
      mockFiles.set(destination.uri, mockFiles.get(this.uri)!);
      const dimensions = mockDimensions.get(this.uri);
      if (dimensions) mockDimensions.set(destination.uri, dimensions);
    }
    create() {
      mockFiles.set(this.uri, new Uint8Array());
    }
    open() {
      return {
        writeBytesSync: (bytes: Uint8Array) => {
          const previous = mockFiles.get(this.uri)!;
          mockFiles.set(this.uri, new Uint8Array([...previous, ...bytes]));
        },
        close() {},
      };
    }
  },
}));
jest.mock('@shopify/react-native-skia', () => ({
  ImageFormat: { PNG: 0 },
  Skia: {
    Data: {
      fromURI: (uri: string) => mockLoadData(uri),
    },
    Image: {
      MakeImageFromEncoded: (data: { uri: string }) => {
        const dimensions = mockDimensions.get(data.uri);
        return dimensions
          ? {
              width: () => dimensions.width,
              height: () => dimensions.height,
              dispose: mockImageDispose,
            }
          : null;
      },
    },
    Surface: {
      Make: (...dimensions: number[]) => mockMakeSurface(...dimensions),
    },
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockDirectories.clear();
  mockFiles.clear();
  mockDimensions.clear();
  mockLoadData.mockImplementation(async (uri: string) => ({ uri, dispose: mockDataDispose }));
  mockEncode.mockReturnValue(encoded);
  mockGetCanvas.mockReturnValue({ drawImage: mockDrawImage });
  mockMakeSurface.mockImplementation(() => ({
    dispose: mockSurfaceDispose,
    getCanvas: mockGetCanvas,
    makeImageSnapshot: () => ({ encodeToBytes: mockEncode, dispose: mockSnapshotDispose }),
  }));
});

test('joins tiles at their original pixel coordinates and releases its scratch directory', async () => {
  const strips = [
    { uri: 'file:///native/first.png', width: 900, height: 1200, left: 0, top: 0 },
    { uri: 'file:///native/second.png', width: 180, height: 1200, left: 900, top: 0 },
    { uri: 'file:///native/third.png', width: 900, height: 300, left: 0, top: 1200 },
    { uri: 'file:///native/fourth.png', width: 180, height: 300, left: 900, top: 1200 },
  ];
  for (const strip of strips) {
    mockFiles.set(strip.uri, new Uint8Array([strip.height]));
    mockDimensions.set(strip.uri, strip);
  }

  const result = await stitchCapturedPngPages(async (onPage) => {
    const signal = new AbortController().signal;
    for (const [index, strip] of strips.entries()) {
      await onPage({ ...strip, release() {} }, index, strips.length, signal);
    }
  }, new AbortController().signal);

  expect(result).toMatchObject({ width: 1080, height: 1500 });
  expect(mockMakeSurface).toHaveBeenCalledWith(1080, 1500);
  expect(mockDrawImage.mock.calls.map(([, left, top]) => [left, top])).toEqual([
    [0, 0],
    [900, 0],
    [0, 1200],
    [900, 1200],
  ]);
  expect(mockFiles.get(result.uri)).toEqual(encoded);
  expect(mockGetCanvas).toHaveBeenCalledTimes(1);
  expect(mockGetCanvas).toHaveBeenCalledWith(false);
  expect(mockDataDispose).toHaveBeenCalledTimes(strips.length);
  expect(mockImageDispose).toHaveBeenCalledTimes(strips.length);
  expect(mockEncode).toHaveBeenCalledTimes(1);
  expect(mockSnapshotDispose).toHaveBeenCalledTimes(1);
  expect(mockSurfaceDispose).toHaveBeenCalledTimes(1);

  result.release();
  result.release();
  expect(mockDirectories.size).toBe(0);
  expect(mockFiles.has(result.uri)).toBe(false);
  expect(mockFiles.get(strips[0].uri)).toBeDefined();
});

test('a single native capture retains its original PNG bytes and needs no bitmap or encoder', async () => {
  const tile = { uri: 'file:///native/short.png', width: 1080, height: 720, left: 0, top: 0 };
  const bytes = new Uint8Array([137, 80, 78, 71, 42]);
  mockFiles.set(tile.uri, bytes);
  const result = await stitchCapturedPngPages(async (onPage) => {
    await onPage({ ...tile, release() {} }, 0, 1, new AbortController().signal);
  }, new AbortController().signal);
  expect(mockFiles.get(result.uri)).toEqual(bytes);
  expect(mockMakeSurface).not.toHaveBeenCalled();
  expect(mockLoadData).not.toHaveBeenCalled();
  expect(mockEncode).not.toHaveBeenCalled();
  result.release();
  expect(mockDirectories.size).toBe(0);
  expect(mockFiles.get(tile.uri)).toEqual(bytes);
});

test.each([
  { left: 0, top: 12_000, width: 900, height: 1200 },
  { left: 2500, top: 3500, width: 900, height: 1200 },
])('rejects oversized output before allocating a surface: %j', async (offset) => {
  const tile = stageTile();
  const controller = new AbortController();
  const result = stitchCapturedPngPages(async (onPage) => {
    await onPage(tile, 0, 2, controller.signal);
    await onPage({ ...tile, ...offset }, 1, 2, controller.signal);
  }, controller.signal);
  await expect(result).rejects.toMatchObject({ code: 'image-size-limit' });
  expect(mockMakeSurface).not.toHaveBeenCalled();
  expect(mockDirectories.size).toBe(0);
});

test('rejects an oversized native PNG even on the single-tile fast path', async () => {
  const tile = stageTile();
  mockFiles.set(tile.uri, new Uint8Array(32 * 1024 * 1024 + 1));
  const { signal } = new AbortController();
  const result = stitchCapturedPngPages((onPage) => onPage(tile, 0, 1, signal), signal);
  await expect(result).rejects.toMatchObject({ code: 'image-size-limit' });
  expect(mockLoadData).not.toHaveBeenCalled();
  expect(mockDirectories.size).toBe(0);
});

test.each(['throws', 'exceeds byte limit'] as const)(
  'releases the snapshot and surface when the encoder %s',
  async (outcome) => {
    if (outcome === 'throws') {
      mockEncode.mockImplementationOnce(() => {
        throw new Error('PNG encoder failed');
      });
    } else {
      mockEncode.mockReturnValueOnce(new Uint8Array(32 * 1024 * 1024 + 1));
    }
    await expect(stitchTwoTiles(stageTile(), new AbortController().signal)).rejects.toMatchObject({
      code: outcome === 'throws' ? 'capture-failed' : 'image-size-limit',
    });
    expect(mockSnapshotDispose).toHaveBeenCalledTimes(1);
    expect(mockSurfaceDispose).toHaveBeenCalledTimes(1);
    expect(mockDirectories.size).toBe(0);
  },
);

test('disposes the loaded tile and surface when the capture is cancelled during a read', async () => {
  const tile = stageTile();
  const controller = new AbortController();
  mockLoadData.mockImplementationOnce(async (uri: string) => {
    controller.abort();
    return { uri, dispose: mockDataDispose };
  });
  await expect(stitchTwoTiles(tile, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(mockDataDispose).toHaveBeenCalledTimes(1);
  expect(mockDrawImage).not.toHaveBeenCalled();
  expect(mockEncode).not.toHaveBeenCalled();
  expect(mockSurfaceDispose).toHaveBeenCalledTimes(1);
  expect(mockDirectories.size).toBe(0);
});

test('rejects mismatched decoded tile dimensions and releases the decoded image', async () => {
  const tile = stageTile();
  mockDimensions.set(tile.uri, { width: 901, height: 1200 });
  await expect(stitchTwoTiles(tile, new AbortController().signal)).rejects.toMatchObject({
    code: 'capture-failed',
  });
  expect(mockDataDispose).toHaveBeenCalledTimes(1);
  expect(mockImageDispose).toHaveBeenCalledTimes(1);
  expect(mockDrawImage).not.toHaveBeenCalled();
  expect(mockSurfaceDispose).toHaveBeenCalledTimes(1);
  expect(mockDirectories.size).toBe(0);
});

function stageTile() {
  const tile = {
    uri: 'file:///native/tile.png',
    width: 900,
    height: 1200,
    left: 0,
    top: 0,
    release() {},
  };
  mockFiles.set(tile.uri, encoded);
  mockDimensions.set(tile.uri, tile);
  return tile;
}

function stitchTwoTiles(tile: ReturnType<typeof stageTile>, signal: AbortSignal) {
  return stitchCapturedPngPages(async (onPage) => {
    await onPage(tile, 0, 2, signal);
    await onPage({ ...tile, top: tile.height }, 1, 2, signal);
  }, signal);
}
