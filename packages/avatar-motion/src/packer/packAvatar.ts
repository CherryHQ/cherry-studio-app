import {
  AlphaType,
  ColorType,
  FilterMode,
  ImageFormat,
  MipmapMode,
  Skia,
  type SkImage,
} from '@shopify/react-native-skia';

import {
  AVATAR_MOTION_POSTER_SIZE,
  AVATAR_MOTION_SHEET_ATLAS_SIZE,
  AVATAR_MOTION_SHEET_CELL_SIZE,
  AVATAR_MOTION_SINGLE_ATLAS_SIZE,
  DEFAULT_AVATAR_GRID_ORDER,
  type AvatarCellRole,
  type AvatarFrameSpec,
  type AvatarFrameStyle,
  type AvatarMotionManifest,
  type AvatarMotionPreset,
  type AvatarPackWarningCode,
} from '../schema';
import {
  analyzeRgbaAlpha,
  computeNormalizedCellPlacement,
  type AlphaAnalysis,
  type DrawRect,
} from './analyzeAlpha';
import { encodeAvatarArchive } from './archive';

const PROBE_SIZE = 128;
const QUADRANT_INSET_RATIO = 0.02;
const WEBP_QUALITY = 82;
const MAX_SCALE_VARIANCE_RATIO = 1.38;
const LOW_COVERAGE_WARNING_RATIO = 0.12;

export type PackAvatarMotionInput = {
  mode: 'single' | 'state_sheet';
  /** Local file URI to the transparent base character image. */
  baseImageUri: string;
  /** Local file URI to the 2x2 state expression sheet (required for `state_sheet`). */
  sheetImageUri?: string;
  gridOrder?: readonly [AvatarCellRole, AvatarCellRole, AvatarCellRole, AvatarCellRole];
  motionPreset?: AvatarMotionPreset;
  frameStyle?: AvatarFrameStyle;
  modelId?: string;
  includeQaPreview?: boolean;
  signal?: AbortSignal;
};

export type PackAvatarMotionResult = {
  archiveBytes: Uint8Array;
  manifest: AvatarMotionManifest;
  posterBytes: Uint8Array;
  qaPreviewPngBytes?: Uint8Array;
  warnings: AvatarPackWarningCode[];
};

let pendingPack: Promise<unknown> = Promise.resolve();

function serializePack<T>(run: () => Promise<T>): Promise<T> {
  const next = pendingPack.then(run, run);
  pendingPack = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

class ResourceBag {
  private readonly items: { dispose(): void }[] = [];

  keep<T extends { dispose(): void }>(item: T): T {
    this.items.push(item);
    return item;
  }

  disposeAll(): void {
    for (let i = this.items.length - 1; i >= 0; i -= 1) {
      this.items[i]?.dispose();
    }
    this.items.length = 0;
  }
}

function probeCellAlpha(image: SkImage, srcRect: DrawRect, bag: ResourceBag): AlphaAnalysis {
  const probeSurface = Skia.Surface.Make(PROBE_SIZE, PROBE_SIZE);
  if (!probeSurface) {
    throw new Error('Cannot allocate offscreen Skia probe surface.');
  }
  bag.keep(probeSurface);
  const canvas = probeSurface.getCanvas();
  canvas.clear(Skia.Color(0x00000000));
  canvas.drawImageRectOptions(
    image,
    Skia.XYWHRect(srcRect.x, srcRect.y, srcRect.width, srcRect.height),
    Skia.XYWHRect(0, 0, PROBE_SIZE, PROBE_SIZE),
    FilterMode.Linear,
    MipmapMode.None,
  );
  probeSurface.flush();
  const snapshot = bag.keep(probeSurface.makeImageSnapshot());
  const pixels = snapshot.readPixels(0, 0, {
    width: PROBE_SIZE,
    height: PROBE_SIZE,
    alphaType: AlphaType.Unpremul,
    colorType: ColorType.RGBA_8888,
  });
  if (!(pixels instanceof Uint8Array)) {
    throw new Error('Cannot read RGBA pixels from Skia probe surface.');
  }
  return analyzeRgbaAlpha(pixels, PROBE_SIZE, PROBE_SIZE);
}

function renderCheckerboardQaPreview(
  atlasImage: SkImage,
  atlasWidth: number,
  atlasHeight: number,
  bag: ResourceBag,
): Uint8Array {
  const surface = Skia.Surface.Make(atlasWidth, atlasHeight);
  if (!surface) {
    throw new Error('Cannot allocate Skia QA preview surface.');
  }
  bag.keep(surface);
  const canvas = surface.getCanvas();
  const lightPaint = bag.keep(Skia.Paint());
  lightPaint.setColor(Skia.Color('#EAECEF'));
  const darkPaint = bag.keep(Skia.Paint());
  darkPaint.setColor(Skia.Color('#D5D9DF'));

  const tile = 16;
  for (let y = 0; y < atlasHeight; y += tile) {
    for (let x = 0; x < atlasWidth; x += tile) {
      const paint = ((x / tile + y / tile) & 1) === 0 ? lightPaint : darkPaint;
      canvas.drawRect(Skia.XYWHRect(x, y, tile, tile), paint);
    }
  }
  canvas.drawImageRectOptions(
    atlasImage,
    Skia.XYWHRect(0, 0, atlasWidth, atlasHeight),
    Skia.XYWHRect(0, 0, atlasWidth, atlasHeight),
    FilterMode.Linear,
    MipmapMode.None,
  );
  surface.flush();
  const snapshot = bag.keep(surface.makeImageSnapshot());
  return snapshot.encodeToBytes(ImageFormat.PNG, 100);
}

async function decodeImageFromUri(
  uri: string,
  bag: ResourceBag,
  signal?: AbortSignal,
): Promise<SkImage> {
  const data = bag.keep(await Skia.Data.fromURI(uri));
  signal?.throwIfAborted();
  const decoded = Skia.Image.MakeImageFromEncoded(data);
  if (!decoded) {
    throw new Error('Cannot decode avatar source image.');
  }
  return bag.keep(decoded);
}

/**
 * Offscreen Skia compiler that validates transparency, slices & centroid-aligns
 * single or 2x2 expression sheets, and emits a self-contained `.cavatar` archive.
 * Serialized through a single queue to keep peak mobile RAM bounded.
 */
export function packAvatarMotion(input: PackAvatarMotionInput): Promise<PackAvatarMotionResult> {
  return serializePack(async () => {
    input.signal?.throwIfAborted();
    if (input.mode === 'state_sheet' && !input.sheetImageUri) {
      throw new Error('state_sheet mode requires sheetImageUri.');
    }

    const bag = new ResourceBag();
    const warnings = new Set<AvatarPackWarningCode>();
    const requestedStyle: AvatarFrameStyle = input.frameStyle ?? 'bare';
    const motionPreset: AvatarMotionPreset = input.motionPreset ?? 'lively';

    try {
      const baseImage = await decodeImageFromUri(input.baseImageUri, bag, input.signal);
      const baseRect: DrawRect = {
        x: 0,
        y: 0,
        width: baseImage.width(),
        height: baseImage.height(),
      };
      const baseAlpha = probeCellAlpha(baseImage, baseRect, bag);
      if (baseAlpha.isEmpty) {
        throw new Error('Base avatar image appears empty after alpha analysis.');
      }
      if (!baseAlpha.hasTransparency) {
        warnings.add('opaque_background');
      }
      if (baseAlpha.coverageRatio < LOW_COVERAGE_WARNING_RATIO) {
        warnings.add('low_coverage');
      }

      if (input.mode === 'single') {
        const atlasSize = AVATAR_MOTION_SINGLE_ATLAS_SIZE;
        const placement = computeNormalizedCellPlacement(
          baseAlpha,
          baseRect.width,
          baseRect.height,
          atlasSize,
        );

        const atlasSurface = Skia.Surface.Make(atlasSize, atlasSize);
        if (!atlasSurface) throw new Error('Cannot allocate single avatar atlas surface.');
        bag.keep(atlasSurface);
        const atlasCanvas = atlasSurface.getCanvas();
        atlasCanvas.clear(Skia.Color(0x00000000));
        atlasCanvas.drawImageRectOptions(
          baseImage,
          Skia.XYWHRect(
            placement.src.x,
            placement.src.y,
            placement.src.width,
            placement.src.height,
          ),
          Skia.XYWHRect(
            placement.dst.x,
            placement.dst.y,
            placement.dst.width,
            placement.dst.height,
          ),
          FilterMode.Linear,
          MipmapMode.None,
        );
        atlasSurface.flush();
        const atlasSnapshot = bag.keep(atlasSurface.makeImageSnapshot());
        const atlasBytes = atlasSnapshot.encodeToBytes(ImageFormat.WEBP, WEBP_QUALITY);

        const posterSurface = Skia.Surface.Make(
          AVATAR_MOTION_POSTER_SIZE,
          AVATAR_MOTION_POSTER_SIZE,
        );
        if (!posterSurface) throw new Error('Cannot allocate avatar poster surface.');
        bag.keep(posterSurface);
        const posterCanvas = posterSurface.getCanvas();
        posterCanvas.clear(Skia.Color(0x00000000));
        posterCanvas.drawImageRectOptions(
          atlasSnapshot,
          Skia.XYWHRect(0, 0, atlasSize, atlasSize),
          Skia.XYWHRect(0, 0, AVATAR_MOTION_POSTER_SIZE, AVATAR_MOTION_POSTER_SIZE),
          FilterMode.Linear,
          MipmapMode.None,
        );
        posterSurface.flush();
        const posterBytes = bag
          .keep(posterSurface.makeImageSnapshot())
          .encodeToBytes(ImageFormat.WEBP, WEBP_QUALITY);

        const hasTransparency = baseAlpha.hasTransparency;
        const manifest: AvatarMotionManifest = {
          version: 1,
          kind: 'single',
          frameStyle: hasTransparency ? requestedStyle : 'circle',
          motionPreset,
          hasTransparency,
          atlasSize: { width: atlasSize, height: atlasSize },
          posterFile: 'poster.webp',
          atlasFile: 'atlas.webp',
          frames: [
            {
              role: 'idle',
              src: { x: 0, y: 0, w: atlasSize, h: atlasSize },
              anchor: { x: 0, y: 0 },
            },
          ],
          provenance: {
            ...(input.modelId ? { modelId: input.modelId } : {}),
            createdAt: new Date().toISOString(),
          },
        };

        const archiveBytes = encodeAvatarArchive({ manifest, posterBytes, atlasBytes });
        const qaPreviewPngBytes = input.includeQaPreview
          ? renderCheckerboardQaPreview(atlasSnapshot, atlasSize, atlasSize, bag)
          : undefined;

        return {
          archiveBytes,
          manifest,
          posterBytes,
          qaPreviewPngBytes,
          warnings: [...warnings],
        };
      }

      // L2: 2x2 transparent expression sheet slicing + centroid alignment
      const sheetImage = await decodeImageFromUri(input.sheetImageUri!, bag, input.signal);
      const sheetW = sheetImage.width();
      const sheetH = sheetImage.height();
      const rawCellW = sheetW / 2;
      const rawCellH = sheetH / 2;
      const insetX = rawCellW * QUADRANT_INSET_RATIO;
      const insetY = rawCellH * QUADRANT_INSET_RATIO;
      const gridOrder = input.gridOrder ?? DEFAULT_AVATAR_GRID_ORDER;

      const cellSources: {
        role: AvatarCellRole;
        col: number;
        row: number;
        rect: DrawRect;
        alpha: AlphaAnalysis;
      }[] = [];

      let allCellsTransparent = true;
      for (let index = 0; index < 4; index += 1) {
        const col = index % 2;
        const row = Math.floor(index / 2);
        const rect: DrawRect = {
          x: col * rawCellW + insetX,
          y: row * rawCellH + insetY,
          width: Math.max(1, rawCellW - insetX * 2),
          height: Math.max(1, rawCellH - insetY * 2),
        };
        const alpha = probeCellAlpha(sheetImage, rect, bag);
        if (alpha.isEmpty) {
          throw new Error(`State sheet cell ${index} (${gridOrder[index]}) is empty.`);
        }
        if (!alpha.hasTransparency) {
          allCellsTransparent = false;
          warnings.add('opaque_background');
        }
        if (alpha.coverageRatio < LOW_COVERAGE_WARNING_RATIO) {
          warnings.add('low_coverage');
        }
        cellSources.push({ role: gridOrder[index]!, col, row, rect, alpha });
      }

      input.signal?.throwIfAborted();

      const atlasSize = AVATAR_MOTION_SHEET_ATLAS_SIZE;
      const cellSize = AVATAR_MOTION_SHEET_CELL_SIZE;
      const atlasSurface = Skia.Surface.Make(atlasSize, atlasSize);
      if (!atlasSurface) throw new Error('Cannot allocate 2x2 avatar atlas surface.');
      bag.keep(atlasSurface);
      const atlasCanvas = atlasSurface.getCanvas();
      atlasCanvas.clear(Skia.Color(0x00000000));

      const idleCell = cellSources.find((cell) => cell.role === 'idle') ?? cellSources[0]!;
      const referenceHeightRatio = idleCell.alpha.bounds.height / idleCell.alpha.height;
      const appliedScales: number[] = [];
      const frames: AvatarFrameSpec[] = [];

      for (const cell of cellSources) {
        const placement = computeNormalizedCellPlacement(
          cell.alpha,
          cell.rect.width,
          cell.rect.height,
          cellSize,
          { referenceHeightRatio },
        );
        appliedScales.push(placement.appliedScale);

        const tileX = cell.col * cellSize;
        const tileY = cell.row * cellSize;
        atlasCanvas.drawImageRectOptions(
          sheetImage,
          Skia.XYWHRect(
            cell.rect.x + placement.src.x,
            cell.rect.y + placement.src.y,
            placement.src.width,
            placement.src.height,
          ),
          Skia.XYWHRect(
            tileX + placement.dst.x,
            tileY + placement.dst.y,
            placement.dst.width,
            placement.dst.height,
          ),
          FilterMode.Linear,
          MipmapMode.None,
        );

        frames.push({
          role: cell.role,
          src: { x: tileX, y: tileY, w: cellSize, h: cellSize },
          anchor: { x: 0, y: 0 },
        });
      }

      const minScale = Math.min(...appliedScales);
      const maxScale = Math.max(...appliedScales);
      if (minScale > 0 && maxScale / minScale > MAX_SCALE_VARIANCE_RATIO) {
        warnings.add('high_scale_variance');
      }

      atlasSurface.flush();
      const atlasSnapshot = bag.keep(atlasSurface.makeImageSnapshot());
      const atlasBytes = atlasSnapshot.encodeToBytes(ImageFormat.WEBP, WEBP_QUALITY);

      // Extract idle frame directly as 256x256 poster.webp so list views match resting motion state.
      const idleFrame = frames.find((frame) => frame.role === 'idle') ?? frames[0]!;
      const posterSurface = Skia.Surface.Make(AVATAR_MOTION_POSTER_SIZE, AVATAR_MOTION_POSTER_SIZE);
      if (!posterSurface) throw new Error('Cannot allocate 2x2 avatar poster surface.');
      bag.keep(posterSurface);
      const posterCanvas = posterSurface.getCanvas();
      posterCanvas.clear(Skia.Color(0x00000000));
      posterCanvas.drawImageRectOptions(
        atlasSnapshot,
        Skia.XYWHRect(idleFrame.src.x, idleFrame.src.y, idleFrame.src.w, idleFrame.src.h),
        Skia.XYWHRect(0, 0, AVATAR_MOTION_POSTER_SIZE, AVATAR_MOTION_POSTER_SIZE),
        FilterMode.Linear,
        MipmapMode.None,
      );
      posterSurface.flush();
      const posterBytes = bag
        .keep(posterSurface.makeImageSnapshot())
        .encodeToBytes(ImageFormat.WEBP, WEBP_QUALITY);

      const hasTransparency = allCellsTransparent;
      const manifest: AvatarMotionManifest = {
        version: 1,
        kind: 'state-sheet',
        frameStyle: hasTransparency ? requestedStyle : 'circle',
        motionPreset,
        hasTransparency,
        atlasSize: { width: atlasSize, height: atlasSize },
        posterFile: 'poster.webp',
        atlasFile: 'atlas.webp',
        frames,
        provenance: {
          ...(input.modelId ? { modelId: input.modelId } : {}),
          createdAt: new Date().toISOString(),
        },
      };

      const archiveBytes = encodeAvatarArchive({ manifest, posterBytes, atlasBytes });
      const qaPreviewPngBytes =
        input.includeQaPreview !== false
          ? renderCheckerboardQaPreview(atlasSnapshot, atlasSize, atlasSize, bag)
          : undefined;

      return {
        archiveBytes,
        manifest,
        posterBytes,
        qaPreviewPngBytes,
        warnings: [...warnings],
      };
    } finally {
      bag.disposeAll();
    }
  });
}
