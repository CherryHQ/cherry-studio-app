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
  type ImageAnnotationItem,
  type OutputPixelRect,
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
  type SkParagraph,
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
  paint.setAntiAlias(true);

  for (const item of annotations) {
    if (item.kind === 'freehand') {
      const pxPoints = item.points.map((point) =>
        framePointToOutputPixel(point, frameWidth, frameHeight, outputRect),
      );
      const strokeWidth = resolveLengthInOutput(item.strokeWidth, frameWidth, frameHeight, 2);
      const color = Skia.Color(getAnnotationInkColor(item.color));
      if (pxPoints.length === 1) {
        paint.setStyle(PaintStyle.Fill);
        paint.setColor(color);
        paint.setAlphaf(1);
        canvas.drawCircle(pxPoints[0].x, pxPoints[0].y, strokeWidth / 2, paint);
      } else {
        const path = Skia.Path.MakeFromSVGString(buildSmoothPolylineSvgPath(pxPoints));
        if (!path) continue;
        keep(path);
        paint.setStyle(PaintStyle.Stroke);
        paint.setStrokeWidth(strokeWidth);
        paint.setStrokeCap(StrokeCap.Round);
        paint.setStrokeJoin(StrokeJoin.Round);
        paint.setColor(color);
        paint.setAlphaf(1);
        canvas.drawPath(path, paint);
      }
      continue;
    }

    if (item.kind === 'arrow') {
      const start = framePointToOutputPixel(item.start, frameWidth, frameHeight, outputRect);
      const end = framePointToOutputPixel(item.end, frameWidth, frameHeight, outputRect);
      const strokeWidth = resolveLengthInOutput(item.strokeWidth, frameWidth, frameHeight, 2);
      const arrow = computeArrowGeometry(start, end, strokeWidth);
      if (!arrow) continue;
      const color = Skia.Color(getAnnotationInkColor(item.color));
      paint.setStyle(PaintStyle.Stroke);
      paint.setStrokeWidth(strokeWidth);
      paint.setStrokeCap(StrokeCap.Round);
      paint.setStrokeJoin(StrokeJoin.Round);
      paint.setColor(color);
      paint.setAlphaf(1);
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
      const cornerRadius = Math.min(strokeWidth * 1.2, rect.width / 4, rect.height / 4);
      paint.setStyle(PaintStyle.Stroke);
      paint.setStrokeWidth(strokeWidth);
      paint.setStrokeCap(StrokeCap.Round);
      paint.setStrokeJoin(StrokeJoin.Round);
      paint.setColor(Skia.Color(getAnnotationInkColor(item.color)));
      paint.setAlphaf(1);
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
      if (item.style === 'solid') {
        const color = Skia.Color(getAnnotationInkColor(item.color));
        paint.setColor(color);
        paint.setAlphaf(1);
        if (item.shape === 'rect') {
          const rect = frameRectToOutputPixelRect(item.rect, frameWidth, frameHeight, outputRect);
          paint.setStyle(PaintStyle.Fill);
          canvas.drawRect(Skia.XYWHRect(rect.x, rect.y, rect.width, rect.height), paint);
        } else {
          const pxPoints = item.points.map((point) =>
            framePointToOutputPixel(point, frameWidth, frameHeight, outputRect),
          );
          const brushWidth = resolveLengthInOutput(item.strokeWidth, frameWidth, frameHeight, 6);
          if (pxPoints.length === 1) {
            paint.setStyle(PaintStyle.Fill);
            canvas.drawCircle(pxPoints[0].x, pxPoints[0].y, brushWidth / 2, paint);
          } else {
            const path = Skia.Path.MakeFromSVGString(buildSmoothPolylineSvgPath(pxPoints));
            if (path) {
              keep(path);
              paint.setStyle(PaintStyle.Stroke);
              paint.setStrokeWidth(brushWidth);
              paint.setStrokeCap(StrokeCap.Round);
              paint.setStrokeJoin(StrokeJoin.Round);
              canvas.drawPath(path, paint);
            }
          }
        }
        continue;
      }

      // Pixelated redaction: clip to rect or stroked brush contour, then sample the destructively
      // downsampled bitmap with FilterMode.Nearest so original high-frequency pixels cannot survive.
      const blockSizePx = Math.max(
        6,
        Math.round(resolveLengthInOutput(item.blockSize, frameWidth, frameHeight, 6)),
      );
      const mosaicImage = pixelateCache.get(blockSizePx);

      if (item.shape === 'rect') {
        const rect = frameRectToOutputPixelRect(item.rect, frameWidth, frameHeight, outputRect);
        const skRect = Skia.XYWHRect(rect.x, rect.y, rect.width, rect.height);
        if (mosaicImage) {
          canvas.save();
          canvas.clipRect(skRect, ClipOp.Intersect, false);
          canvas.drawImageRectOptions(
            mosaicImage,
            Skia.XYWHRect(0, 0, mosaicImage.width(), mosaicImage.height()),
            Skia.XYWHRect(0, 0, outputRect.width, outputRect.height),
            FilterMode.Nearest,
            MipmapMode.None,
          );
          canvas.restore();
        } else {
          paint.setStyle(PaintStyle.Fill);
          paint.setColor(Skia.Color(MOSAIC_FALLBACK_FILL));
          paint.setAlphaf(1);
          canvas.drawRect(skRect, paint);
        }
        continue;
      }

      const pxPoints = item.points.map((point) =>
        framePointToOutputPixel(point, frameWidth, frameHeight, outputRect),
      );
      const brushWidth = resolveLengthInOutput(item.strokeWidth, frameWidth, frameHeight, 6);
      let clipPath = null;
      if (pxPoints.length === 1) {
        clipPath = keep(Skia.Path.Circle(pxPoints[0].x, pxPoints[0].y, brushWidth / 2));
      } else {
        const centerPath = Skia.Path.MakeFromSVGString(buildSmoothPolylineSvgPath(pxPoints));
        if (centerPath) {
          keep(centerPath);
          const stroked = Skia.Path.Stroke(centerPath, {
            width: brushWidth,
            cap: StrokeCap.Round,
            join: StrokeJoin.Round,
          });
          if (stroked) clipPath = keep(stroked);
        }
      }

      if (mosaicImage && clipPath) {
        canvas.save();
        canvas.clipPath(clipPath, ClipOp.Intersect, true);
        canvas.drawImageRectOptions(
          mosaicImage,
          Skia.XYWHRect(0, 0, mosaicImage.width(), mosaicImage.height()),
          Skia.XYWHRect(0, 0, outputRect.width, outputRect.height),
          FilterMode.Nearest,
          MipmapMode.None,
        );
        canvas.restore();
      } else {
        // Privacy fail-safe: if stroke contour generation fails on a degenerate path, paint opaque cover.
        paint.setStyle(PaintStyle.Fill);
        paint.setColor(Skia.Color(MOSAIC_FALLBACK_FILL));
        paint.setAlphaf(1);
        for (const point of pxPoints) {
          canvas.drawCircle(point.x, point.y, brushWidth / 2, paint);
        }
      }
      continue;
    }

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
      paint.setStyle(PaintStyle.Fill);
      paint.setColor(Skia.Color(palette.backgroundColor));
      paint.setAlphaf(1);
      canvas.drawRRect(pillRRect, paint);

      paint.setStyle(PaintStyle.Stroke);
      paint.setStrokeWidth(badge.borderWidth);
      paint.setColor(Skia.Color(palette.borderColor));
      paint.setAlphaf(1);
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
      neededBlockSizes.add(
        Math.max(6, Math.round(resolveLengthInOutput(item.blockSize, frameWidth, frameHeight, 6))),
      );
    }
  }
  const cache = new Map<number, SkImage>();
  if (neededBlockSizes.size === 0) return cache;

  surface.flush();
  const baseSnapshot = keep(surface.makeImageSnapshot());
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
