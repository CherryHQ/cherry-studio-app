import {
  cropImportedImage,
  discardNormalizedImage,
  IMPORTED_IMAGE_MAX_BYTES,
  normalizeImportedImage,
} from '../importedImageNormalization';

jest.mock('expo-file-system', () => {
  const files = new Map<string, number>();
  const headers = new Map<string, Uint8Array>();
  const mediaTypes = new Map<string, string>();
  return {
    File: class {
      uri: string;
      constructor(value: string) {
        this.uri = value;
      }
      get exists() {
        return files.has(this.uri);
      }
      get extension() {
        return /\.[^./]+$/.exec(this.uri)?.[0] ?? '';
      }
      get name() {
        return this.uri.split('/').pop() ?? '';
      }
      get size() {
        return files.get(this.uri) ?? 0;
      }
      get type() {
        return mediaTypes.get(this.uri) ?? '';
      }
      open() {
        return {
          readBytesSync: (length: number) =>
            headers.get(this.uri)?.subarray(0, length) ?? new Uint8Array(),
          close: () => {},
        };
      }
      delete() {
        files.delete(this.uri);
      }
    },
    FileMode: { ReadOnly: 'r' },
    testState: { files, headers, mediaTypes },
  };
});

jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: jest.fn() },
  SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' },
}));

jest.mock('@/shared/core/logger/LoggerService', () => {
  const warn = jest.fn();
  return { loggerService: { withContext: () => ({ warn }) }, warn };
});

const { warn } = jest.requireMock<{ warn: jest.Mock }>('@/shared/core/logger/LoggerService');
const { testState } = jest.requireMock<{
  testState: {
    files: Map<string, number>;
    headers: Map<string, Uint8Array>;
    mediaTypes: Map<string, string>;
  };
}>('expo-file-system');
const { ImageManipulator } = jest.requireMock<{
  ImageManipulator: { manipulate: jest.Mock };
}>('expo-image-manipulator');
const SOURCE = 'file:///picker/IMG_0001.png';
const MIB = 1024 * 1024;

function renderer(sizes: number[], dimensions = { width: 4000, height: 3000 }) {
  const source = { ...dimensions, release: jest.fn() };
  const sourceContext = { renderAsync: async () => source, release: jest.fn() };
  const contexts: { crop: jest.Mock; resize: jest.Mock; release: jest.Mock }[] = [];
  const outputs: { saveAsync: jest.Mock; release: jest.Mock }[] = [];
  ImageManipulator.manipulate
    .mockImplementation(() => {
      const index = outputs.length;
      const output = {
        release: jest.fn(),
        saveAsync: jest.fn(async () => {
          const uri = `file:///cache/encoded-${index}.jpg`;
          testState.files.set(uri, sizes[Math.min(index, sizes.length - 1)]!);
          return { uri };
        }),
      };
      const context = {
        crop: jest.fn(),
        resize: jest.fn(),
        release: jest.fn(),
        renderAsync: async () => output,
      };
      contexts.push(context);
      outputs.push(output);
      return context;
    })
    .mockImplementationOnce(() => sourceContext);
  return { source, sourceContext, contexts, outputs };
}

beforeEach(() => {
  jest.resetAllMocks();
  testState.files.clear();
  testState.headers.clear();
  testState.mediaTypes.clear();
  testState.files.set(SOURCE, 9 * MIB);
});

test.each([
  ['image/jpeg', 'photo.JPG', 'jpeg', 'image/jpeg', 'photo.JPG'],
  ['image/webp', 'photo.webp', 'webp', 'image/webp', 'photo.webp'],
  ['image/png', 'photo.png', 'jpeg', 'image/jpeg', 'photo.jpg'],
])(
  'bounds an oversized %s named %s',
  async (mediaType, name, format, outputMediaType, outputName) => {
    const native = renderer([700_000]);
    await expect(normalizeImportedImage({ mediaType, name, uri: SOURCE })).resolves.toEqual({
      mediaType: outputMediaType,
      name: outputName,
      uri: 'file:///cache/encoded-0.jpg',
    });
    expect(ImageManipulator.manipulate).toHaveBeenNthCalledWith(1, SOURCE, {
      maxHeight: 2048,
      maxWidth: 2048,
    });
    expect(native.contexts[0]?.resize).toHaveBeenCalledWith({ width: 2048, height: 1536 });
    expect(native.outputs[0]?.saveAsync).toHaveBeenCalledWith({ format, compress: 0.85 });
    expect(testState.files.get(SOURCE)).toBe(9 * MIB);
    expect(native.source.release).toHaveBeenCalledTimes(1);
    expect(native.sourceContext.release).toHaveBeenCalledTimes(1);
    expect(native.outputs[0]?.release).toHaveBeenCalledTimes(1);
    expect(native.contexts[0]?.release).toHaveBeenCalledTimes(1);
  },
);

test('renames from the picked file when the caller supplies no name', async () => {
  renderer([700_000]);
  await expect(normalizeImportedImage({ uri: SOURCE })).resolves.toMatchObject({
    mediaType: 'image/jpeg',
    name: 'IMG_0001.jpg',
  });
});

test.each([
  ['image/heic', 'photo.HEIC', 700_000],
  ['image/heif', 'photo.HeIf', IMPORTED_IMAGE_MAX_BYTES],
])('converts %s to JPEG even when it already fits', async (mediaType, name, size) => {
  const uri = `file:///picker/${name}`;
  testState.files.set(uri, size);
  const native = renderer([500_000]);
  await expect(normalizeImportedImage({ mediaType, name, uri })).resolves.toEqual({
    mediaType: 'image/jpeg',
    name: 'photo.jpg',
    uri: 'file:///cache/encoded-0.jpg',
  });
  expect(native.outputs[0]?.saveAsync).toHaveBeenCalledWith({ format: 'jpeg', compress: 0.85 });
});

test.each([
  { uri: 'file:///picker/photo.HEIC', mediaType: 'application/octet-stream', name: undefined },
  { uri: 'file:///picker/opaque', mediaType: '', name: 'photo.HEIF' },
])('infers HEIC/HEIF from the import extension for $uri', async ({ uri, mediaType, name }) => {
  testState.files.set(uri, 700_000);
  renderer([500_000]);
  await expect(normalizeImportedImage({ mediaType, name, uri })).resolves.toMatchObject({
    mediaType: 'image/jpeg',
    name: 'photo.jpg',
  });
});

test('uses the native media type when the caller declares a generic file', async () => {
  const uri = 'file:///picker/opaque';
  testState.files.set(uri, 700_000);
  testState.mediaTypes.set(uri, 'image/heif');
  renderer([500_000]);
  await expect(
    normalizeImportedImage({ mediaType: 'application/octet-stream', uri }),
  ).resolves.toMatchObject({ mediaType: 'image/jpeg' });
});

test('detects an extensionless HEIC image from its header', async () => {
  const uri = 'file:///picker/opaque';
  testState.files.set(uri, 700_000);
  testState.headers.set(
    uri,
    Uint8Array.from(Buffer.from('00000014667479706d6966310000000068656963', 'hex')),
  );
  renderer([500_000]);
  await expect(
    normalizeImportedImage({ mediaType: 'application/octet-stream', uri }),
  ).resolves.toMatchObject({ mediaType: 'image/jpeg' });
});

test('re-renders the original pixels until the encoded file fits, discarding misses', async () => {
  const native = renderer([3 * MIB, 700_000]);
  await expect(
    normalizeImportedImage({ mediaType: 'image/jpeg', uri: SOURCE }),
  ).resolves.toMatchObject({ uri: 'file:///cache/encoded-1.jpg' });
  expect(ImageManipulator.manipulate).toHaveBeenNthCalledWith(3, native.source);
  expect(native.outputs[1]?.saveAsync).toHaveBeenCalledWith({
    format: 'jpeg',
    compress: expect.closeTo(0.8),
  });
  expect([...testState.files.keys()]).toEqual([SOURCE, 'file:///cache/encoded-1.jpg']);
});

test.each(['heic', 'heif'])('bounds an oversized %s after JPEG encoding', async (extension) => {
  const uri = `file:///picker/photo.${extension}`;
  const encodedUri = 'file:///cache/encoded-1.jpg';
  const native = renderer([IMPORTED_IMAGE_MAX_BYTES + 1, IMPORTED_IMAGE_MAX_BYTES]);
  testState.files.set(uri, 9 * MIB);
  await expect(normalizeImportedImage({ mediaType: `image/${extension}`, uri })).resolves.toEqual({
    mediaType: 'image/jpeg',
    name: 'photo.jpg',
    uri: encodedUri,
  });
  expect(native.outputs[1]?.saveAsync).toHaveBeenCalledWith({
    format: 'jpeg',
    compress: expect.closeTo(0.8),
  });
  expect(testState.files.get(encodedUri)).toBe(IMPORTED_IMAGE_MAX_BYTES);
  expect(testState.files.has('file:///cache/encoded-0.jpg')).toBe(false);
});

test.each(['heic', 'heif'])('skips a %s with invalid or missing source size', async (extension) => {
  const uri = `file:///picker/photo.${extension}`;
  const input = { mediaType: `image/${extension}`, uri };
  await expect(normalizeImportedImage(input)).resolves.toBeUndefined();
  testState.files.set(uri, 10.5);
  await expect(normalizeImportedImage(input)).resolves.toBeUndefined();
  expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
});

test('keeps a HEIC original and logs when native decoding rejects', async () => {
  const uri = 'file:///picker/photo.heic';
  const error = new Error('Unsupported image');
  testState.files.set(uri, 700_000);
  ImageManipulator.manipulate.mockReturnValueOnce({
    release: jest.fn(),
    renderAsync: jest.fn().mockRejectedValueOnce(error),
  });
  await expect(normalizeImportedImage({ mediaType: 'image/heic', uri })).resolves.toBeUndefined();
  expect(warn).toHaveBeenCalledWith(expect.any(String), error);
  expect(testState.files.get(uri)).toBe(700_000);
});

test('keeps a HEIF original and logs when native encoding rejects', async () => {
  const uri = 'file:///picker/photo.heif';
  const error = new Error('Cannot write JPEG');
  testState.files.set(uri, 700_000);
  const native = renderer([500_000]);
  ImageManipulator.manipulate.mockImplementationOnce(() => ({
    release: jest.fn(),
    resize: jest.fn(),
    renderAsync: async () => ({
      release: jest.fn(),
      saveAsync: jest.fn().mockRejectedValueOnce(error),
    }),
  }));
  await expect(normalizeImportedImage({ mediaType: 'image/heif', uri })).resolves.toBeUndefined();
  expect(warn).toHaveBeenCalledWith(expect.any(String), error);
  expect(native.source.release).toHaveBeenCalledTimes(1);
  expect(testState.files.get(uri)).toBe(700_000);
});

test('keeps the original when no attempt fits', async () => {
  renderer([3 * MIB]);
  await expect(
    normalizeImportedImage({ mediaType: 'image/jpeg', uri: SOURCE }),
  ).resolves.toBeUndefined();
  expect([...testState.files.keys()]).toEqual([SOURCE]);
});

test('keeps the original when decoding fails', async () => {
  ImageManipulator.manipulate.mockImplementation(() => {
    throw new Error('Unsupported image');
  });
  await expect(
    normalizeImportedImage({ mediaType: 'image/jpeg', uri: SOURCE }),
  ).resolves.toBeUndefined();
});

test.each([
  ['a JPEG at the limit', 'image/jpeg', IMPORTED_IMAGE_MAX_BYTES],
  ['a JPEG below the limit', 'image/jpeg', IMPORTED_IMAGE_MAX_BYTES - 1],
  ['a PNG that already fits', 'image/png', IMPORTED_IMAGE_MAX_BYTES - 1],
  ['a WebP that already fits', 'image/webp', IMPORTED_IMAGE_MAX_BYTES - 1],
  ['a PNG declared as generic data', 'application/octet-stream', 9 * MIB],
  ['an animated GIF', 'image/gif', 9 * MIB],
  ['a document', 'application/pdf', 9 * MIB],
])('never decodes %s', async (_label, mediaType, size) => {
  testState.files.set(SOURCE, size);
  await expect(normalizeImportedImage({ mediaType, uri: SOURCE })).resolves.toBeUndefined();
  expect(ImageManipulator.manipulate).not.toHaveBeenCalled();
});

test('decodes one image at a time', async () => {
  let active = 0;
  let peak = 0;
  ImageManipulator.manipulate.mockImplementation(() => ({
    release: jest.fn(),
    renderAsync: async () => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      throw new Error('stop after decode');
    },
  }));
  await Promise.all(
    [1, 2, 3].map(() => normalizeImportedImage({ mediaType: 'image/jpeg', uri: SOURCE })),
  );
  expect(peak).toBe(1);
});

test('discards the temporary encoded file', async () => {
  renderer([700_000]);
  const normalized = await normalizeImportedImage({ mediaType: 'image/jpeg', uri: SOURCE });
  discardNormalizedImage(normalized!);
  expect([...testState.files.keys()]).toEqual([SOURCE]);
});

test('cropImportedImage bounds decode resolution, crops pixels, and releases temp file', async () => {
  const native = renderer([500_000], { width: 2048, height: 1536 });
  const cropped = await cropImportedImage(SOURCE, { x: 0, y: 0, width: 1, height: 1 });
  expect(ImageManipulator.manipulate).toHaveBeenNthCalledWith(1, SOURCE, {
    maxWidth: 2048,
    maxHeight: 2048,
  });
  expect(native.contexts[0]?.crop).toHaveBeenCalledWith({
    originX: 0,
    originY: 0,
    width: 2048,
    height: 1536,
  });
  expect(native.contexts[0]?.resize).not.toHaveBeenCalled();
  expect(cropped.uri).toBe('file:///cache/encoded-0.jpg');
  cropped.release();
  expect([...testState.files.keys()]).toEqual([SOURCE]);
});

test('cropImportedImage preserves resolution for wide 1:1 crops, caps at 4096, and resizes > 2048px', async () => {
  const native = renderer([500_000], { width: 4096, height: 3072 });
  await cropImportedImage(SOURCE, { x: 0.125, y: 0.25, width: 0.75, height: 0.75 });
  expect(ImageManipulator.manipulate).toHaveBeenNthCalledWith(1, SOURCE, {
    maxWidth: 2731,
    maxHeight: 2731,
  });
  expect(native.contexts[0]?.crop).toHaveBeenCalledWith({
    originX: 512,
    originY: 768,
    width: 3072,
    height: 2304,
  });
  expect(native.contexts[0]?.resize).toHaveBeenCalledWith({ width: 2048, height: 1536 });

  jest.clearAllMocks();
  renderer([500_000], { width: 3641, height: 2048 });
  await cropImportedImage(SOURCE, { x: 0.21875, y: 0, width: 0.5625, height: 1 });
  expect(ImageManipulator.manipulate).toHaveBeenNthCalledWith(1, SOURCE, {
    maxWidth: 3641,
    maxHeight: 3641,
  });

  jest.clearAllMocks();
  renderer([500_000], { width: 4096, height: 3072 });
  await cropImportedImage(SOURCE, { x: 0.25, y: 0.25, width: 0.1, height: 0.1 });
  expect(ImageManipulator.manipulate).toHaveBeenNthCalledWith(1, SOURCE, {
    maxWidth: 4096,
    maxHeight: 4096,
  });
});

test('cropImportedImage throws when decoding returns invalid dimensions or render misses', async () => {
  const invalid = renderer([500_000], { width: 0, height: 100 });
  await expect(cropImportedImage(SOURCE, { x: 0, y: 0, width: 1, height: 1 })).rejects.toThrow(
    'Cannot decode image for cropping.',
  );
  expect(invalid.source.release).toHaveBeenCalledTimes(1);
  expect(invalid.sourceContext.release).toHaveBeenCalledTimes(1);

  renderer([3 * MIB], { width: 2048, height: 1536 });
  await expect(cropImportedImage(SOURCE, { x: 0, y: 0, width: 1, height: 1 })).rejects.toThrow(
    'Cannot render cropped image.',
  );
  expect([...testState.files.keys()]).toEqual([SOURCE]);
});
