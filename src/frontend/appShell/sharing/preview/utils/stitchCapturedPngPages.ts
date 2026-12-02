import { ImageFormat, Skia, type SkCanvas, type SkSurface } from '@shopify/react-native-skia';
import { randomUUID } from 'expo-crypto';
import { Directory, File, FileMode, Paths } from 'expo-file-system';

import { DocumentExportError, type CapturedHtmlPage } from '@/shared/contracts/documentExport';
import { yieldToRuntime } from '@/shared/utils/yieldToRuntime';

import { assertImageCaptureBounds, type ImageCaptureTile } from './imageCapturePlan';

const MAX_PNG_BYTES = 32 * 1024 * 1024;
const WRITE_CHUNK_BYTES = 256 * 1024;

type CapturedTile = CapturedHtmlPage & ImageCaptureTile;
type StagedTile = ImageCaptureTile & { file: File };
type CapturePages = (
  onPage: (page: CapturedTile, index: number, total: number, signal: AbortSignal) => Promise<void>,
) => Promise<void>;

/** Capture viewport-sized tiles, then stitch them in the runtime that loaded Skia. */
export async function stitchCapturedPngPages(
  capture: CapturePages,
  signal: AbortSignal,
): Promise<CapturedHtmlPage> {
  const directory = new Directory(Paths.cache, 'DocumentExportStitch', randomUUID());
  const pages: StagedTile[] = [];
  let expectedTotal: number | undefined;
  let width = 0;
  let height = 0;
  let output: File | undefined;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try {
      if (directory.exists) directory.delete();
    } catch {
      /* Best-effort native cache cleanup. */
    }
  };

  try {
    signal.throwIfAborted();
    directory.create({ intermediates: true });
    await capture(async (page, index, total, pageSignal) => {
      signal.throwIfAborted();
      pageSignal.throwIfAborted();
      const { left, top, width: tileWidth, height: tileHeight } = page;
      if (
        index !== pages.length ||
        !Number.isSafeInteger(total) ||
        index >= total ||
        (expectedTotal !== undefined && expectedTotal !== total) ||
        ![left, top, tileWidth, tileHeight].every(Number.isSafeInteger) ||
        left < 0 ||
        top < 0 ||
        tileWidth < 1 ||
        tileHeight < 1
      )
        throw new DocumentExportError('capture-failed');
      expectedTotal = total;
      width = Math.max(width, left + tileWidth);
      height = Math.max(height, top + tileHeight);
      assertImageCaptureBounds(width, height);

      // The capture surface releases each original PNG when this callback returns.
      const source = new File(page.uri);
      assertPngSize(source.size);
      const file = new File(directory, `${String(index).padStart(4, '0')}.png`);
      await source.copy(file);
      pageSignal.throwIfAborted();
      pages.push({ file, left, top, width: tileWidth, height: tileHeight });
      if (pages.length !== total) return;
      output =
        total === 1 && left === 0 && top === 0
          ? file
          : await writeStitchedPng(directory, pages, width, height, pageSignal);
    });
    signal.throwIfAborted();
    if (!output || pages.length !== expectedTotal) throw new DocumentExportError('capture-failed');
    return { uri: output.uri, width, height, release };
  } catch (error) {
    release();
    // AbortSignal can throw a DOMException from another realm, outside this Error constructor.
    if (
      error instanceof DocumentExportError ||
      (typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        error.name === 'AbortError')
    )
      throw error;
    throw new DocumentExportError('capture-failed');
  }
}

async function writeStitchedPng(
  directory: Directory,
  pages: readonly StagedTile[],
  width: number,
  height: number,
  signal: AbortSignal,
): Promise<File> {
  const bytes = await encodeStitchedPng(pages, width, height, signal);
  signal.throwIfAborted();
  assertPngSize(bytes?.byteLength ?? 0);

  const output = new File(directory, 'stitched.png');
  output.create();
  const handle = output.open(FileMode.WriteOnly);
  try {
    for (let offset = 0; offset < bytes.length; offset += WRITE_CHUNK_BYTES) {
      signal.throwIfAborted();
      handle.writeBytesSync(bytes.subarray(offset, offset + WRITE_CHUNK_BYTES));
      await yieldToRuntime();
    }
  } finally {
    handle.close();
  }
  signal.throwIfAborted();
  return output;
}

async function encodeStitchedPng(
  pages: readonly StagedTile[],
  width: number,
  height: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  signal.throwIfAborted();
  const surface = Skia.Surface.Make(width, height);
  if (!surface) throw new DocumentExportError('capture-failed');
  try {
    // Skia's native patch lets this raster canvas borrow its surface without retaining it.
    const canvas = (surface as SkSurface & { getCanvas(retainSurface: false): SkCanvas }).getCanvas(
      false,
    );
    for (const page of pages) await drawTile(canvas, page, signal);
    await yieldToRuntime();
    signal.throwIfAborted();
    const snapshot = surface.makeImageSnapshot();
    try {
      return snapshot.encodeToBytes(ImageFormat.PNG);
    } finally {
      snapshot.dispose();
    }
  } finally {
    surface.dispose();
  }
}

async function drawTile(canvas: SkCanvas, page: StagedTile, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const data = await Skia.Data.fromURI(page.file.uri);
  try {
    signal.throwIfAborted();
    const image = Skia.Image.MakeImageFromEncoded(data);
    if (!image) throw new DocumentExportError('capture-failed');
    try {
      if (image.width() !== page.width || image.height() !== page.height)
        throw new DocumentExportError('capture-failed');
      canvas.drawImage(image, page.left, page.top);
    } finally {
      image.dispose();
    }
  } finally {
    data.dispose();
  }
}

function assertPngSize(bytes: number): void {
  if (bytes > MAX_PNG_BYTES) throw new DocumentExportError('image-size-limit');
  if (bytes < 1) throw new DocumentExportError('capture-failed');
}
