import {
  AlphaType,
  ColorType,
  FilterMode,
  ImageFormat,
  MipmapMode,
  Skia,
  type SkCanvas,
  type SkImage,
  type SkSurface,
} from '@shopify/react-native-skia';

import {
  AVATAR_MOTION_ATLAS_SIZE,
  AVATAR_MOTION_POSTER_SIZE,
  AVATAR_MOTION_SHEET_CELL_SIZE,
  DEFAULT_AVATAR_GRID_ORDER,
  encodeAvatarArchive,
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
import {
  removeSolidBackdropRgba,
  type AvatarBackgroundRemovalMode,
  type AvatarCutoutMethod,
} from './cutoutBackdrop';

const PROBE_SIZE = 128;
const QUADRANT_INSET_RATIO = 0.02;
const WEBP_QUALITY = 82;
const MAX_SCALE_VARIANCE_RATIO = 1.38;
const LOW_COVERAGE_WARNING_RATIO = 0.12;

export type PackAvatarMotionInput = {
  mode: 'single' | 'state_sheet';
  /** Local file URI to the base character image (transparent or solid backdrop). */
  baseImageUri: string;
  /** Local file URI to the 2x2 state expression sheet (required for `state_sheet`). */
  sheetImageUri?: string;
  gridOrder?: readonly [AvatarCellRole, AvatarCellRole, AvatarCellRole, AvatarCellRole];
  motionPreset?: AvatarMotionPreset;
  frameStyle?: AvatarFrameStyle;
  backgroundRemoval?: AvatarBackgroundRemovalMode;
  backdropTolerance?: number;
  modelId?: string;
  signal?: AbortSignal;
};

export type PackAvatarMotionResult = {
  archiveBytes: Uint8Array;
  manifest: AvatarMotionManifest;
  cutoutMethod: AvatarCutoutMethod;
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

function createClearSurface(
  width: number,
  height: number,
  bag: ResourceBag,
  label: string,
): { surface: SkSurface; canvas: SkCanvas } {
  const surface = Skia.Surface.Make(width, height);
  if (!surface) {
    throw new Error(`Cannot allocate offscreen Skia ${label} surface.`);
  }
  bag.keep(surface);
  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color(0x00000000));
  return { surface, canvas };
}

function drawRectImage(canvas: SkCanvas, image: SkImage, src: DrawRect, dst: DrawRect): void {
  canvas.drawImageRectOptions(
    image,
    Skia.XYWHRect(src.x, src.y, src.width, src.height),
    Skia.XYWHRect(dst.x, dst.y, dst.width, dst.height),
    FilterMode.Linear,
    MipmapMode.None,
  );
}

function snapshotSurface(surface: SkSurface, bag: ResourceBag): SkImage {
  surface.flush();
  return bag.keep(surface.makeImageSnapshot());
}

function probeCellAlpha(image: SkImage, srcRect: DrawRect, bag: ResourceBag): AlphaAnalysis {
  const { surface, canvas } = createClearSurface(PROBE_SIZE, PROBE_SIZE, bag, 'probe');
  drawRectImage(canvas, image, srcRect, { x: 0, y: 0, width: PROBE_SIZE, height: PROBE_SIZE });
  const pixels = snapshotSurface(surface, bag).readPixels(0, 0, {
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
  atlasSize: number,
  bag: ResourceBag,
): Uint8Array {
  const { surface, canvas } = createClearSurface(atlasSize, atlasSize, bag, 'QA preview');
  const lightPaint = bag.keep(Skia.Paint());
  lightPaint.setColor(Skia.Color('#EAECEF'));
  const darkPaint = bag.keep(Skia.Paint());
  darkPaint.setColor(Skia.Color('#D5D9DF'));

  const tile = 16;
  for (let y = 0; y < atlasSize; y += tile) {
    for (let x = 0; x < atlasSize; x += tile) {
      canvas.drawRect(
        Skia.XYWHRect(x, y, tile, tile),
        ((x / tile + y / tile) & 1) === 0 ? lightPaint : darkPaint,
      );
    }
  }
  const fullRect: DrawRect = { x: 0, y: 0, width: atlasSize, height: atlasSize };
  drawRectImage(canvas, atlasImage, fullRect, fullRect);
  return snapshotSurface(surface, bag).encodeToBytes(ImageFormat.PNG, 100);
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

function recordAlphaWarnings(alpha: AlphaAnalysis, warnings: Set<AvatarPackWarningCode>): void {
  if (!alpha.hasTransparency) warnings.add('opaque_background');
  if (alpha.coverageRatio < LOW_COVERAGE_WARNING_RATIO) warnings.add('low_coverage');
}

type PreparedCellSource = {
  image: SkImage;
  srcRect: DrawRect;
  alpha: AlphaAnalysis;
  cutoutMethod: AvatarCutoutMethod;
};

function prepareCellSource(
  sourceImage: SkImage,
  srcRect: DrawRect,
  workSize: number,
  bag: ResourceBag,
  backgroundRemoval: AvatarBackgroundRemovalMode,
  backdropTolerance?: number,
): PreparedCellSource {
  const alpha = probeCellAlpha(sourceImage, srcRect, bag);
  if (alpha.hasTransparency) {
    return { image: sourceImage, srcRect, alpha, cutoutMethod: 'native_alpha' };
  }

  if (backgroundRemoval !== 'none') {
    const { surface, canvas } = createClearSurface(workSize, workSize, bag, 'cutout');
    drawRectImage(canvas, sourceImage, srcRect, { x: 0, y: 0, width: workSize, height: workSize });
    const pixels = snapshotSurface(surface, bag).readPixels(0, 0, {
      width: workSize,
      height: workSize,
      alphaType: AlphaType.Unpremul,
      colorType: ColorType.RGBA_8888,
    });
    if (pixels instanceof Uint8Array) {
      const cutout = removeSolidBackdropRgba(pixels, workSize, workSize, {
        tolerance: backdropTolerance,
        force: backgroundRemoval === 'solid_backdrop',
      });
      if (cutout.applied) {
        const cutoutAlpha = analyzeRgbaAlpha(cutout.rgba, workSize, workSize);
        if (!cutoutAlpha.isEmpty && cutoutAlpha.hasTransparency) {
          const data = bag.keep(Skia.Data.fromBytes(cutout.rgba));
          const cutoutImage = Skia.Image.MakeImage(
            {
              width: workSize,
              height: workSize,
              alphaType: AlphaType.Unpremul,
              colorType: ColorType.RGBA_8888,
            },
            data,
            workSize * 4,
          );
          if (cutoutImage) {
            bag.keep(cutoutImage);
            return {
              image: cutoutImage,
              srcRect: { x: 0, y: 0, width: workSize, height: workSize },
              alpha: cutoutAlpha,
              cutoutMethod: 'skia_backdrop',
            };
          }
        }
      }
    }
  }

  return { image: sourceImage, srcRect, alpha, cutoutMethod: 'fallback_circle' };
}

/**
 * Offscreen Skia compiler that validates transparency, removes solid backdrops on device
 * when needed, slices & centroid-aligns single or 2x2 expression sheets, and emits a
 * self-contained `.cavatar` archive. Serialized through a single queue to keep peak RAM bounded.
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
    const backgroundRemoval: AvatarBackgroundRemovalMode = input.backgroundRemoval ?? 'auto';

    try {
      const atlasSize = AVATAR_MOTION_ATLAS_SIZE;
      const { surface: atlasSurface, canvas: atlasCanvas } = createClearSurface(
        atlasSize,
        atlasSize,
        bag,
        'atlas',
      );

      let frames: AvatarFrameSpec[];
      let hasTransparency: boolean;
      let cutoutMethod: AvatarCutoutMethod;

      if (input.mode === 'single') {
        const baseImage = await decodeImageFromUri(input.baseImageUri, bag, input.signal);
        const rawRect: DrawRect = {
          x: 0,
          y: 0,
          width: baseImage.width(),
          height: baseImage.height(),
        };
        const prepared = prepareCellSource(
          baseImage,
          rawRect,
          atlasSize,
          bag,
          backgroundRemoval,
          input.backdropTolerance,
        );
        if (prepared.alpha.isEmpty) {
          throw new Error('Base avatar image appears empty after alpha analysis.');
        }
        recordAlphaWarnings(prepared.alpha, warnings);

        const placement = computeNormalizedCellPlacement(
          prepared.alpha,
          prepared.srcRect.width,
          prepared.srcRect.height,
          atlasSize,
        );
        drawRectImage(
          atlasCanvas,
          prepared.image,
          {
            x: prepared.srcRect.x + placement.src.x,
            y: prepared.srcRect.y + placement.src.y,
            width: placement.src.width,
            height: placement.src.height,
          },
          placement.dst,
        );
        hasTransparency = prepared.alpha.hasTransparency;
        cutoutMethod = prepared.cutoutMethod;
        frames = [
          {
            role: 'idle',
            src: { x: 0, y: 0, w: atlasSize, h: atlasSize },
            anchor: { x: 0, y: 0 },
          },
        ];
      } else {
        // L2: 2x2 expression sheet slicing, per-cell backdrop cutout & centroid alignment
        const sheetImage = await decodeImageFromUri(input.sheetImageUri!, bag, input.signal);
        const rawCellW = sheetImage.width() / 2;
        const rawCellH = sheetImage.height() / 2;
        const insetX = rawCellW * QUADRANT_INSET_RATIO;
        const insetY = rawCellH * QUADRANT_INSET_RATIO;
        const gridOrder = input.gridOrder ?? DEFAULT_AVATAR_GRID_ORDER;
        const cellSize = AVATAR_MOTION_SHEET_CELL_SIZE;

        const cellSources = gridOrder.map((role, index) => {
          const col = index % 2;
          const row = Math.floor(index / 2);
          const rect: DrawRect = {
            x: col * rawCellW + insetX,
            y: row * rawCellH + insetY,
            width: Math.max(1, rawCellW - insetX * 2),
            height: Math.max(1, rawCellH - insetY * 2),
          };
          const prepared = prepareCellSource(
            sheetImage,
            rect,
            cellSize,
            bag,
            backgroundRemoval,
            input.backdropTolerance,
          );
          if (prepared.alpha.isEmpty) {
            throw new Error(`State sheet cell ${index} (${role}) is empty.`);
          }
          recordAlphaWarnings(prepared.alpha, warnings);
          return { role, col, row, ...prepared };
        });

        input.signal?.throwIfAborted();
        const idleCell = cellSources.find((cell) => cell.role === 'idle') ?? cellSources[0]!;
        const referenceHeightRatio = idleCell.alpha.bounds.height / idleCell.alpha.height;
        const appliedScales: number[] = [];

        frames = cellSources.map((cell) => {
          const placement = computeNormalizedCellPlacement(
            cell.alpha,
            cell.srcRect.width,
            cell.srcRect.height,
            cellSize,
            { referenceHeightRatio },
          );
          appliedScales.push(placement.appliedScale);

          const tileX = cell.col * cellSize;
          const tileY = cell.row * cellSize;
          drawRectImage(
            atlasCanvas,
            cell.image,
            {
              x: cell.srcRect.x + placement.src.x,
              y: cell.srcRect.y + placement.src.y,
              width: placement.src.width,
              height: placement.src.height,
            },
            {
              x: tileX + placement.dst.x,
              y: tileY + placement.dst.y,
              width: placement.dst.width,
              height: placement.dst.height,
            },
          );
          return {
            role: cell.role,
            src: { x: tileX, y: tileY, w: cellSize, h: cellSize },
            anchor: { x: 0, y: 0 },
          };
        });

        const minScale = Math.min(...appliedScales);
        const maxScale = Math.max(...appliedScales);
        if (minScale > 0 && maxScale / minScale > MAX_SCALE_VARIANCE_RATIO) {
          warnings.add('high_scale_variance');
        }
        hasTransparency = cellSources.every((cell) => cell.alpha.hasTransparency);
        if (!hasTransparency) {
          cutoutMethod = 'fallback_circle';
        } else if (cellSources.some((cell) => cell.cutoutMethod === 'skia_backdrop')) {
          cutoutMethod = 'skia_backdrop';
        } else {
          cutoutMethod = 'native_alpha';
        }
      }

      const atlasSnapshot = snapshotSurface(atlasSurface, bag);
      const atlasBytes = atlasSnapshot.encodeToBytes(ImageFormat.WEBP, WEBP_QUALITY);

      // Extract idle frame as 256x256 poster.webp so list views match resting motion state.
      const idleFrame = frames.find((frame) => frame.role === 'idle') ?? frames[0]!;
      const { surface: posterSurface, canvas: posterCanvas } = createClearSurface(
        AVATAR_MOTION_POSTER_SIZE,
        AVATAR_MOTION_POSTER_SIZE,
        bag,
        'poster',
      );
      drawRectImage(
        posterCanvas,
        atlasSnapshot,
        {
          x: idleFrame.src.x,
          y: idleFrame.src.y,
          width: idleFrame.src.w,
          height: idleFrame.src.h,
        },
        { x: 0, y: 0, width: AVATAR_MOTION_POSTER_SIZE, height: AVATAR_MOTION_POSTER_SIZE },
      );
      const posterBytes = snapshotSurface(posterSurface, bag).encodeToBytes(
        ImageFormat.WEBP,
        WEBP_QUALITY,
      );

      const manifest: AvatarMotionManifest = {
        version: 1,
        kind: input.mode === 'single' ? 'single' : 'state-sheet',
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

      const includeQa = input.mode === 'state_sheet' || warnings.size > 0;
      return {
        archiveBytes: encodeAvatarArchive({ manifest, posterBytes, atlasBytes }),
        manifest,
        cutoutMethod,
        qaPreviewPngBytes: includeQa
          ? renderCheckerboardQaPreview(atlasSnapshot, atlasSize, bag)
          : undefined,
        warnings: [...warnings],
      };
    } finally {
      bag.disposeAll();
    }
  });
}
