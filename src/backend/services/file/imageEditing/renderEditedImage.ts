import {
  buildSmoothPolylineSvgPath,
  computeArrowGeometry,
  computeMosaicGridSize,
  computeOutputPixelRect,
  computeTextBadgeGeometry,
  framePointToOutputPixel,
  frameRectToOutputPixelRect,
  getAnnotationInkColor,
  getAnnotationTextPalette,
  MOSAIC_FALLBACK_FILL,
  resolveLengthInOutput,
  resolveMosaicBlockPx,
  resolveRectCornerRadius,
  type ImageAnnotationItem,
  type OutputPixelRect,
  type PixelPoint,
} from '@cherrystudio/ui/image-annotations';
import {
  ClipOp,
  FilterMode,
  FontWeight,
  ImageFormat,
  MipmapMode,
  PaintStyle,
  Skia,
  StrokeCap,
  StrokeJoin,
  TextAlign,
  type SkCanvas,
  type SkImage,
  type SkPaint,
  type SkParagraph,
  type SkPath,
  type SkSurface,
} from '@shopify/react-native-skia';
import { randomUUID } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import type { ImageEditInput } from '@/shared/contracts/fileImageEdit';
import { imageEditGeometry } from '@/shared/utils/imageEditGeometry';
import { generatedImageExtension } from '@/shared/utils/imageFileTypes';

type KeepResource = <T extends { dispose(): void }>(resource: T) => T;

/** CPU rendering keeps source resolution and shares the exact preview transform and annotation geometry. */
export async function renderEditedImage(
  uri: string,
  mediaType: string,
  edit: ImageEditInput,
  signal?: AbortSignal,
): Promise<{ uri: string; release(): void }> {
  const resources: { dispose(): void }[] = [];
  const keep: KeepResource = (resource) => {
    resources.push(resource);
    return resource;
  };
  let output: File | undefined;
  try {
    const data = keep(await Skia.Data.fromURI(uri));
    signal?.throwIfAborted();
    const decoded = Skia.Image.MakeImageFromEncoded(data);
    if (!decoded) throw new Error('Cannot decode image for editing.');
    const image = keep(decoded);
    const geometry = imageEditGeometry(edit, { width: image.width(), height: image.height() });
    const crop = edit.crop;
    const bounds = geometry.bounds;
    // Do not persist blank wedges if a stale or external caller supplies an unsafe selection.
    if (
      crop.x < bounds.x - 1e-7 ||
      crop.y < bounds.y - 1e-7 ||
      crop.x + crop.width > bounds.x + bounds.width + 1e-7 ||
      crop.y + crop.height > bounds.y + bounds.height + 1e-7
    ) {
      throw new Error('Crop is outside the transformed image.');
    }
    const outputRect = computeOutputPixelRect(crop, geometry.width, geometry.height);
    const surface = Skia.Surface.Make(outputRect.width, outputRect.height);
    if (!surface) throw new Error('Cannot allocate edited image surface.');
    keep(surface);
    const canvas = surface.getCanvas();
    const annotations = edit.annotations;
    const hasAnnotations = Boolean(annotations && annotations.length > 0);
    if (hasAnnotations) canvas.save();
    canvas.translate(-outputRect.originX, -outputRect.originY);
    canvas.concat(geometry.matrix);
    canvas.drawImageRectOptions(
      image,
      Skia.XYWHRect(0, 0, image.width(), image.height()),
      Skia.XYWHRect(0, 0, image.width(), image.height()),
      FilterMode.Linear,
      MipmapMode.None,
    );
    if (hasAnnotations && annotations) {
      canvas.restore();
      renderAnnotationsToSurface({
        annotations,
        canvas,
        frameHeight: geometry.height,
        frameWidth: geometry.width,
        keep,
        outputRect,
        surface,
      });
    }
    surface.flush();
    const snapshot = keep(surface.makeImageSnapshot());
    const format =
      mediaType === 'image/jpeg'
        ? ImageFormat.JPEG
        : mediaType === 'image/webp'
          ? ImageFormat.WEBP
          : ImageFormat.PNG;
    const bytes = snapshot.encodeToBytes(format, 100);
    signal?.throwIfAborted();
    const directory = new Directory(Paths.cache, 'ImageEdits');
    directory.create({ idempotent: true, intermediates: true });
    output = new File(directory, `${randomUUID()}.${generatedImageExtension(mediaType)}`);
    output.writeSync(bytes);
    const completed = output;
    return {
      uri: completed.uri,
      release() {
        if (completed.exists) completed.delete();
      },
    };
  } catch (error) {
    if (output?.exists) output.delete();
    throw error;
  } finally {
    for (const resource of resources.toReversed()) resource.dispose();
  }
}

function setFillPaint(paint: SkPaint, color: string): void {
  paint.setStyle(PaintStyle.Fill);
  paint.setColor(Skia.Color(color));
  paint.setAlphaf(1);
}

function setStrokePaint(paint: SkPaint, color: string, strokeWidth: number): void {
  paint.setStyle(PaintStyle.Stroke);
  paint.setStrokeWidth(strokeWidth);
  paint.setStrokeCap(StrokeCap.Round);
  paint.setStrokeJoin(StrokeJoin.Round);
  paint.setColor(Skia.Color(color));
  paint.setAlphaf(1);
}

function drawBrushStroke(
  canvas: SkCanvas,
  paint: SkPaint,
  pxPoints: readonly PixelPoint[],
  strokeWidth: number,
  color: string,
  keep: KeepResource,
): SkPath | null {
  if (pxPoints.length === 1) {
    setFillPaint(paint, color);
    canvas.drawCircle(pxPoints[0].x, pxPoints[0].y, strokeWidth / 2, paint);
    return null;
  }
  const path = Skia.Path.MakeFromSVGString(buildSmoothPolylineSvgPath(pxPoints));
  if (path) keep(path);
  if (!path || path.isEmpty()) throw new Error('Cannot create annotation brush path.');
  setStrokePaint(paint, color, strokeWidth);
  canvas.drawPath(path, paint);
  return path;
}

function drawPixelatedImage(
  canvas: SkCanvas,
  mosaicImage: SkImage,
  outputRect: OutputPixelRect,
): void {
  canvas.drawImageRectOptions(
    mosaicImage,
    Skia.XYWHRect(0, 0, mosaicImage.width(), mosaicImage.height()),
    Skia.XYWHRect(0, 0, outputRect.width, outputRect.height),
    FilterMode.Nearest,
    MipmapMode.None,
  );
}

function renderAnnotationsToSurface({
  annotations,
  canvas,
  frameWidth,
  frameHeight,
  outputRect,
  surface,
  keep,
}: {
  annotations: readonly ImageAnnotationItem[];
  canvas: SkCanvas;
  frameWidth: number;
  frameHeight: number;
  outputRect: OutputPixelRect;
  surface: SkSurface;
  keep: KeepResource;
}): void {
  const pixelateCache = buildPixelatedMosaicCache({
    annotations,
    frameHeight,
    frameWidth,
    keep,
    outputRect,
    surface,
  });

  const paint = keep(Skia.Paint());

  for (const item of annotations) {
    // Partial edge coverage would blend the original pixels into a redaction.
    paint.setAntiAlias(item.kind !== 'mosaic');
    if (item.kind === 'freehand') {
      const pxPoints = item.points.map((point) =>
        framePointToOutputPixel(point, frameWidth, frameHeight, outputRect),
      );
      const strokeWidth = resolveLengthInOutput(item.strokeWidth, frameWidth, frameHeight, 2);
      drawBrushStroke(
        canvas,
        paint,
        pxPoints,
        strokeWidth,
        getAnnotationInkColor(item.color),
        keep,
      );
      continue;
    }

    if (item.kind === 'arrow') {
      const start = framePointToOutputPixel(item.start, frameWidth, frameHeight, outputRect);
      const end = framePointToOutputPixel(item.end, frameWidth, frameHeight, outputRect);
      const strokeWidth = resolveLengthInOutput(item.strokeWidth, frameWidth, frameHeight, 2);
      const arrow = computeArrowGeometry(start, end, strokeWidth);
      if (!arrow) continue;
      const color = getAnnotationInkColor(item.color);
      setStrokePaint(paint, color, strokeWidth);
      canvas.drawLine(
        arrow.shaftStart.x,
        arrow.shaftStart.y,
        arrow.shaftEnd.x,
        arrow.shaftEnd.y,
        paint,
      );
      const headPath = Skia.Path.MakeFromSVGString(arrow.headSvgPath);
      if (headPath) {
        keep(headPath);
        paint.setStyle(PaintStyle.Fill);
        canvas.drawPath(headPath, paint);
      }
      continue;
    }

    if (item.kind === 'rect') {
      const rect = frameRectToOutputPixelRect(item.rect, frameWidth, frameHeight, outputRect);
      const strokeWidth = resolveLengthInOutput(item.strokeWidth, frameWidth, frameHeight, 2);
      const cornerRadius = resolveRectCornerRadius(strokeWidth, rect.width, rect.height);
      setStrokePaint(paint, getAnnotationInkColor(item.color), strokeWidth);
      canvas.drawRRect(
        Skia.RRectXY(
          Skia.XYWHRect(rect.x, rect.y, rect.width, rect.height),
          cornerRadius,
          cornerRadius,
        ),
        paint,
      );
      continue;
    }

    if (item.kind === 'mosaic') {
      // Cover the entire shape first. Transparent samples and failed clips must leave opaque ink.
      const color =
        item.style === 'solid' ? getAnnotationInkColor(item.color) : MOSAIC_FALLBACK_FILL;
      const mosaicImage =
        item.style === 'pixelate'
          ? pixelateCache.get(resolveMosaicBlockPx(item.blockSize, frameWidth, frameHeight))
          : undefined;

      if (item.shape === 'rect') {
        const rect = frameRectToOutputPixelRect(item.rect, frameWidth, frameHeight, outputRect);
        const skRect = Skia.XYWHRect(rect.x, rect.y, rect.width, rect.height);
        setFillPaint(paint, color);
        canvas.drawRect(skRect, paint);
        if (mosaicImage) {
          canvas.save();
          canvas.clipRect(skRect, ClipOp.Intersect, false);
          drawPixelatedImage(canvas, mosaicImage, outputRect);
          canvas.restore();
        }
        continue;
      }

      const pxPoints = item.points.map((point) =>
        framePointToOutputPixel(point, frameWidth, frameHeight, outputRect),
      );
      const brushWidth = resolveLengthInOutput(item.strokeWidth, frameWidth, frameHeight, 6);
      const centerPath = drawBrushStroke(canvas, paint, pxPoints, brushWidth, color, keep);
      if (!mosaicImage) continue;
      const clipPath = centerPath
        ? Skia.Path.Stroke(centerPath, {
            width: brushWidth,
            cap: StrokeCap.Round,
            join: StrokeJoin.Round,
          })
        : Skia.Path.Circle(pxPoints[0].x, pxPoints[0].y, brushWidth / 2);
      if (clipPath) {
        canvas.save();
        canvas.clipPath(keep(clipPath), ClipOp.Intersect, false);
        drawPixelatedImage(canvas, mosaicImage, outputRect);
        canvas.restore();
      }
    }
  }

  // The preview places text badges above the Skia canvas, in their original order.
  paint.setAntiAlias(true);
  for (const item of annotations) {
    if (item.kind === 'text') {
      const trimmed = item.text.trim();
      if (trimmed.length === 0) continue;
      const anchor = framePointToOutputPixel(item.position, frameWidth, frameHeight, outputRect);
      const fontSize = resolveLengthInOutput(item.fontSize, frameWidth, frameHeight, 14);
      const palette = getAnnotationTextPalette(item.color);
      const maxTextWidth = Math.max(fontSize * 4, outputRect.width * 0.82);
      const paragraph = keep(
        createAnnotationParagraph(trimmed, palette.textColor, fontSize, maxTextWidth),
      );
      const measuredWidth = Math.min(
        maxTextWidth,
        Math.max(fontSize * 0.8, Math.ceil(paragraph.getLongestLine())),
      );
      paragraph.layout(measuredWidth + 1);
      const measuredHeight = Math.max(fontSize, Math.ceil(paragraph.getHeight()));
      const badge = computeTextBadgeGeometry(
        anchor,
        measuredWidth,
        measuredHeight,
        fontSize,
        outputRect.width,
        outputRect.height,
      );
      const pillRRect = Skia.RRectXY(
        Skia.XYWHRect(badge.pillX, badge.pillY, badge.pillWidth, badge.pillHeight),
        badge.radius,
        badge.radius,
      );
      setFillPaint(paint, palette.backgroundColor);
      canvas.drawRRect(pillRRect, paint);
      setStrokePaint(paint, palette.borderColor, badge.borderWidth);
      canvas.drawRRect(pillRRect, paint);
      paragraph.paint(canvas, badge.textX, badge.textY);
    }
  }
}

function buildPixelatedMosaicCache({
  annotations,
  frameWidth,
  frameHeight,
  outputRect,
  surface,
  keep,
}: {
  annotations: readonly ImageAnnotationItem[];
  frameWidth: number;
  frameHeight: number;
  outputRect: OutputPixelRect;
  surface: SkSurface;
  keep: KeepResource;
}): ReadonlyMap<number, SkImage> {
  const neededBlockSizes = new Set<number>();
  for (const item of annotations) {
    if (item.kind === 'mosaic' && item.style === 'pixelate') {
      neededBlockSizes.add(resolveMosaicBlockPx(item.blockSize, frameWidth, frameHeight));
    }
  }
  const cache = new Map<number, SkImage>();
  if (neededBlockSizes.size === 0) return cache;

  surface.flush();
  const baseSnapshot = surface.makeImageSnapshot();
  try {
    for (const blockSizePx of neededBlockSizes) {
      const grid = computeMosaicGridSize(outputRect.width, outputRect.height, blockSizePx);
      const mosaicSurface = Skia.Surface.Make(grid.width, grid.height);
      if (!mosaicSurface) continue;
      keep(mosaicSurface);
      mosaicSurface
        .getCanvas()
        .drawImageRectOptions(
          baseSnapshot,
          Skia.XYWHRect(0, 0, baseSnapshot.width(), baseSnapshot.height()),
          Skia.XYWHRect(0, 0, grid.width, grid.height),
          FilterMode.Linear,
          MipmapMode.None,
        );
      mosaicSurface.flush();
      cache.set(blockSizePx, keep(mosaicSurface.makeImageSnapshot()));
    }
  } finally {
    baseSnapshot.dispose();
  }
  return cache;
}

function createAnnotationParagraph(
  text: string,
  textColor: string,
  fontSize: number,
  maxWidth: number,
): SkParagraph {
  const builder = Skia.ParagraphBuilder.Make({
    textAlign: TextAlign.Center,
    textStyle: {
      color: Skia.Color(textColor),
      fontSize,
      fontStyle: { weight: FontWeight.SemiBold },
      heightMultiplier: 1.25,
      halfLeading: true,
    },
  });
  try {
    const paragraph = builder.addText(text).build();
    paragraph.layout(maxWidth);
    return paragraph;
  } finally {
    // Skia's native ParagraphBuilder omits dispose even though its TS interface declares it.
    builder.dispose?.();
  }
}
