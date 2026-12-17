import {
  Canvas,
  Circle,
  FilterMode,
  Group,
  Image as SkiaImage,
  Line,
  Mask,
  MipmapMode,
  PaintStyle,
  Path,
  Rect,
  RoundedRect,
  Skia,
  StrokeCap,
  StrokeJoin,
  useImage,
  vec,
  type SkImage,
  type SkPaint,
} from '@shopify/react-native-skia';
import { useEffect, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  buildSmoothPolylineSvgPath,
  computeArrowGeometry,
  computeMosaicGridSize,
  computeOutputPixelRect,
  computeTextBadgeGeometry,
  estimateAnnotationTextWidth,
  framePointToCanvasPoint,
  frameRectToCanvasRect,
  getAnnotationInkColor,
  getAnnotationTextPalette,
  MOSAIC_FALLBACK_FILL,
  resolveLengthInCanvas,
  resolveLengthInOutput,
  type ImageAnnotationItem,
  type MosaicAnnotation,
  type TextAnnotation,
} from './annotations';
import type { ImageCrop } from './image-editor.types';

const useOptionalSkiaImage: (uri: string) => SkImage | null =
  typeof useImage === 'function' ? useImage : () => null;

const EMPTY_MOSAIC_MAP: ReadonlyMap<number, SkImage> = new Map();

function createStrokePaint(color: string, strokeWidth: number): SkPaint | undefined {
  if (typeof Skia.Paint !== 'function') return undefined;
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  paint.setStyle(PaintStyle.Stroke);
  paint.setStrokeCap(StrokeCap.Round);
  paint.setStrokeJoin(StrokeJoin.Round);
  paint.setStrokeWidth(strokeWidth);
  paint.setColor(Skia.Color(color));
  return paint;
}

function createFillPaint(color: string): SkPaint | undefined {
  if (typeof Skia.Paint !== 'function') return undefined;
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  paint.setStyle(PaintStyle.Fill);
  paint.setColor(Skia.Color(color));
  return paint;
}

function resolveMosaicBlockPx(blockSize: number, frameWidth: number, frameHeight: number): number {
  return Math.max(6, Math.round(resolveLengthInOutput(blockSize, frameWidth, frameHeight, 6)));
}

/**
 * Caches downsampled mosaic preview bitmaps keyed exclusively on primitive geometry/source/block
 * scalars so 60–120Hz touch-move frames and text edits never re-rasterize or churn `SkImage` handles.
 */
function usePixelatedPreviewImages({
  blockSizesKey,
  cropX,
  cropY,
  cropWidth,
  cropHeight,
  frameHeight,
  frameWidth,
  matrixKey,
  sourceUri,
  sourceWidth,
  sourceHeight,
}: {
  blockSizesKey: string;
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
  frameHeight: number;
  frameWidth: number;
  matrixKey: string;
  sourceUri: string;
  sourceWidth: number;
  sourceHeight: number;
}): ReadonlyMap<number, SkImage> {
  const decoded = useOptionalSkiaImage(sourceUri);

  const map = useMemo(() => {
    const result = new Map<number, SkImage>();
    if (!decoded || !blockSizesKey || !matrixKey || typeof Skia.Surface?.Make !== 'function') {
      return result;
    }

    const blockSizes = blockSizesKey.split(',').map(Number);
    const matrix = matrixKey.split(',').map(Number);
    const outputRect = computeOutputPixelRect(
      { x: cropX, y: cropY, width: cropWidth, height: cropHeight },
      frameWidth,
      frameHeight,
    );
    for (const blockSizePx of blockSizes) {
      const grid = computeMosaicGridSize(outputRect.width, outputRect.height, blockSizePx);
      const surface = Skia.Surface.Make(grid.width, grid.height);
      if (!surface) continue;
      try {
        const canvas = surface.getCanvas();
        canvas.save();
        canvas.scale(grid.width / outputRect.width, grid.height / outputRect.height);
        canvas.translate(-outputRect.originX, -outputRect.originY);
        canvas.concat(matrix);
        canvas.drawImageRectOptions(
          decoded,
          Skia.XYWHRect(0, 0, decoded.width(), decoded.height()),
          Skia.XYWHRect(0, 0, sourceWidth, sourceHeight),
          FilterMode.Linear,
          MipmapMode.None,
        );
        canvas.restore();
        surface.flush();
        result.set(blockSizePx, surface.makeImageSnapshot());
      } finally {
        surface.dispose();
      }
    }
    return result;
  }, [
    blockSizesKey,
    cropHeight,
    cropWidth,
    cropX,
    cropY,
    decoded,
    frameHeight,
    frameWidth,
    matrixKey,
    sourceHeight,
    sourceWidth,
  ]);

  useEffect(
    () => () => {
      for (const image of map.values()) {
        image.dispose?.();
      }
    },
    [map],
  );

  return map;
}

export function ImageAnnotationOverlay({
  annotations,
  draftAnnotation,
  crop,
  frameWidth,
  frameHeight,
  canvasWidth,
  canvasHeight,
  matrix,
  source,
  interactiveText = false,
  selectedTextId,
  onSelectText,
}: {
  annotations: readonly ImageAnnotationItem[];
  draftAnnotation?: ImageAnnotationItem | null;
  crop: ImageCrop;
  frameWidth: number;
  frameHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  matrix?: number[];
  source?: { uri: string; width: number; height: number };
  interactiveText?: boolean;
  selectedTextId?: string | null;
  onSelectText?: (annotation: TextAnnotation) => void;
}) {
  const allItems = useMemo(() => {
    if (!draftAnnotation) return annotations;
    return [...annotations, draftAnnotation];
  }, [annotations, draftAnnotation]);

  const hasSkiaItems = allItems.some((item) => item.kind !== 'text');
  const textItems = allItems.filter((item): item is TextAnnotation => item.kind === 'text');

  if (allItems.length === 0 || canvasWidth <= 0 || canvasHeight <= 0) {
    return null;
  }

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {hasSkiaItems ? (
        <SkiaAnnotationLayer
          items={allItems}
          crop={crop}
          frameWidth={frameWidth}
          frameHeight={frameHeight}
          canvasWidth={canvasWidth}
          canvasHeight={canvasHeight}
          matrix={matrix}
          source={source}
        />
      ) : null}
      {textItems.map((item) => {
        const anchor = framePointToCanvasPoint(item.position, crop, canvasWidth, canvasHeight);
        const fontSize = resolveLengthInCanvas(
          item.fontSize,
          frameWidth,
          frameHeight,
          crop,
          canvasWidth,
          canvasHeight,
          12,
        );
        const estimatedWidth = estimateAnnotationTextWidth(item.text, fontSize, canvasWidth * 0.82);
        const estimatedHeight = fontSize * 1.3;
        const badge = computeTextBadgeGeometry(
          anchor,
          estimatedWidth,
          estimatedHeight,
          fontSize,
          canvasWidth,
          canvasHeight,
        );
        const palette = getAnnotationTextPalette(item.color);
        const isSelected = interactiveText && selectedTextId === item.id;

        return (
          <View
            key={item.id}
            accessible={interactiveText}
            accessibilityRole={interactiveText ? 'button' : undefined}
            accessibilityLabel={interactiveText ? item.text : undefined}
            accessibilityState={interactiveText ? { selected: isSelected } : undefined}
            accessibilityActions={interactiveText ? [{ name: 'activate' }] : undefined}
            onAccessibilityAction={
              interactiveText
                ? ({ nativeEvent }) => {
                    if (nativeEvent.actionName === 'activate') onSelectText?.(item);
                  }
                : undefined
            }
            pointerEvents="none"
            className="absolute rounded-lg"
            style={{
              left: badge.pillX,
              top: badge.pillY,
              maxWidth: Math.max(40, canvasWidth - 12),
              paddingHorizontal: badge.paddingX,
              paddingVertical: badge.paddingY,
              backgroundColor: palette.backgroundColor,
              borderColor: palette.borderColor,
              borderWidth: isSelected ? badge.borderWidth * 2 : badge.borderWidth,
            }}
          >
            <Text
              className="text-center font-semibold"
              style={{
                color: palette.textColor,
                fontSize,
                lineHeight: fontSize * 1.25,
              }}
            >
              {item.text}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function SkiaAnnotationLayer({
  items,
  crop,
  frameWidth,
  frameHeight,
  canvasWidth,
  canvasHeight,
  matrix,
  source,
}: {
  items: readonly ImageAnnotationItem[];
  crop: ImageCrop;
  frameWidth: number;
  frameHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  matrix?: number[];
  source?: { uri: string; width: number; height: number };
}) {
  const sizes = new Set<number>();
  for (const item of items) {
    if (item.kind === 'mosaic' && item.style === 'pixelate') {
      sizes.add(resolveMosaicBlockPx(item.blockSize, frameWidth, frameHeight));
    }
  }
  const blockSizesKey = [...sizes].sort((a, b) => a - b).join(',');
  const matrixKey = matrix ? matrix.join(',') : '';

  return blockSizesKey.length > 0 && source && matrixKey.length > 0 ? (
    <SkiaAnnotationCanvasWithMosaic
      items={items}
      blockSizesKey={blockSizesKey}
      crop={crop}
      frameWidth={frameWidth}
      frameHeight={frameHeight}
      canvasWidth={canvasWidth}
      canvasHeight={canvasHeight}
      matrixKey={matrixKey}
      sourceUri={source.uri}
      sourceWidth={source.width}
      sourceHeight={source.height}
    />
  ) : (
    <SkiaAnnotationCanvas
      items={items}
      mosaicImages={EMPTY_MOSAIC_MAP}
      crop={crop}
      frameWidth={frameWidth}
      frameHeight={frameHeight}
      canvasWidth={canvasWidth}
      canvasHeight={canvasHeight}
    />
  );
}

function SkiaAnnotationCanvasWithMosaic({
  items,
  blockSizesKey,
  crop,
  frameWidth,
  frameHeight,
  canvasWidth,
  canvasHeight,
  matrixKey,
  sourceUri,
  sourceWidth,
  sourceHeight,
}: {
  items: readonly ImageAnnotationItem[];
  blockSizesKey: string;
  crop: ImageCrop;
  frameWidth: number;
  frameHeight: number;
  canvasWidth: number;
  canvasHeight: number;
  matrixKey: string;
  sourceUri: string;
  sourceWidth: number;
  sourceHeight: number;
}) {
  const mosaicImages = usePixelatedPreviewImages({
    blockSizesKey,
    cropX: crop.x,
    cropY: crop.y,
    cropWidth: crop.width,
    cropHeight: crop.height,
    frameHeight,
    frameWidth,
    matrixKey,
    sourceUri,
    sourceWidth,
    sourceHeight,
  });

  return (
    <SkiaAnnotationCanvas
      items={items}
      mosaicImages={mosaicImages}
      crop={crop}
      frameWidth={frameWidth}
      frameHeight={frameHeight}
      canvasWidth={canvasWidth}
      canvasHeight={canvasHeight}
    />
  );
}

function SkiaAnnotationCanvas({
  items,
  mosaicImages,
  crop,
  frameWidth,
  frameHeight,
  canvasWidth,
  canvasHeight,
}: {
  items: readonly ImageAnnotationItem[];
  mosaicImages: ReadonlyMap<number, SkImage>;
  crop: ImageCrop;
  frameWidth: number;
  frameHeight: number;
  canvasWidth: number;
  canvasHeight: number;
}) {
  const { elements, paints } = useMemo(() => {
    const allocatedPaints: SkPaint[] = [];
    const registerPaint = (paint: SkPaint | undefined): SkPaint | undefined => {
      if (paint) allocatedPaints.push(paint);
      return paint;
    };

    const rendered = items.map((item) => {
      if (item.kind === 'text') return null;

      if (item.kind === 'freehand') {
        const pxPoints = item.points.map((point) =>
          framePointToCanvasPoint(point, crop, canvasWidth, canvasHeight),
        );
        const strokeWidth = resolveLengthInCanvas(
          item.strokeWidth,
          frameWidth,
          frameHeight,
          crop,
          canvasWidth,
          canvasHeight,
          2,
        );
        const ink = getAnnotationInkColor(item.color);
        if (pxPoints.length === 1) {
          return (
            <Circle
              key={item.id}
              cx={pxPoints[0].x}
              cy={pxPoints[0].y}
              r={strokeWidth / 2}
              paint={registerPaint(createFillPaint(ink))}
            />
          );
        }
        return (
          <Path
            key={item.id}
            path={buildSmoothPolylineSvgPath(pxPoints)}
            paint={registerPaint(createStrokePaint(ink, strokeWidth))}
          />
        );
      }

      if (item.kind === 'arrow') {
        const start = framePointToCanvasPoint(item.start, crop, canvasWidth, canvasHeight);
        const end = framePointToCanvasPoint(item.end, crop, canvasWidth, canvasHeight);
        const strokeWidth = resolveLengthInCanvas(
          item.strokeWidth,
          frameWidth,
          frameHeight,
          crop,
          canvasWidth,
          canvasHeight,
          2,
        );
        const arrow = computeArrowGeometry(start, end, strokeWidth);
        if (!arrow) return null;
        const ink = getAnnotationInkColor(item.color);
        return (
          <Group key={item.id}>
            <Line
              p1={vec(arrow.shaftStart.x, arrow.shaftStart.y)}
              p2={vec(arrow.shaftEnd.x, arrow.shaftEnd.y)}
              paint={registerPaint(createStrokePaint(ink, strokeWidth))}
            />
            <Path path={arrow.headSvgPath} paint={registerPaint(createFillPaint(ink))} />
          </Group>
        );
      }

      if (item.kind === 'rect') {
        const rect = frameRectToCanvasRect(item.rect, crop, canvasWidth, canvasHeight);
        const strokeWidth = resolveLengthInCanvas(
          item.strokeWidth,
          frameWidth,
          frameHeight,
          crop,
          canvasWidth,
          canvasHeight,
          2,
        );
        const cornerRadius = Math.min(strokeWidth * 1.2, rect.width / 4, rect.height / 4);
        const ink = getAnnotationInkColor(item.color);
        return (
          <RoundedRect
            key={item.id}
            x={rect.x}
            y={rect.y}
            width={rect.width}
            height={rect.height}
            r={cornerRadius}
            paint={registerPaint(createStrokePaint(ink, strokeWidth))}
          />
        );
      }

      return renderMosaicElement(
        item,
        mosaicImages,
        crop,
        frameWidth,
        frameHeight,
        canvasWidth,
        canvasHeight,
        registerPaint,
      );
    });

    return { elements: rendered, paints: allocatedPaints };
  }, [canvasHeight, canvasWidth, crop, frameHeight, frameWidth, items, mosaicImages]);

  useEffect(
    () => () => {
      for (const paint of paints) {
        paint.dispose?.();
      }
    },
    [paints],
  );

  return (
    <Canvas accessible={false} pointerEvents="none" style={StyleSheet.absoluteFill}>
      {elements}
    </Canvas>
  );
}

function renderMosaicElement(
  item: MosaicAnnotation,
  mosaicImages: ReadonlyMap<number, SkImage>,
  crop: ImageCrop,
  frameWidth: number,
  frameHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  registerPaint: (paint: SkPaint | undefined) => SkPaint | undefined,
) {
  if (item.style === 'solid') {
    const ink = getAnnotationInkColor(item.color);
    if (item.shape === 'rect') {
      const rect = frameRectToCanvasRect(item.rect, crop, canvasWidth, canvasHeight);
      return (
        <Rect
          key={item.id}
          x={rect.x}
          y={rect.y}
          width={rect.width}
          height={rect.height}
          paint={registerPaint(createFillPaint(ink))}
        />
      );
    }
    const pxPoints = item.points.map((point) =>
      framePointToCanvasPoint(point, crop, canvasWidth, canvasHeight),
    );
    const brushWidth = resolveLengthInCanvas(
      item.strokeWidth,
      frameWidth,
      frameHeight,
      crop,
      canvasWidth,
      canvasHeight,
      6,
    );
    if (pxPoints.length === 1) {
      return (
        <Circle
          key={item.id}
          cx={pxPoints[0].x}
          cy={pxPoints[0].y}
          r={brushWidth / 2}
          paint={registerPaint(createFillPaint(ink))}
        />
      );
    }
    return (
      <Path
        key={item.id}
        path={buildSmoothPolylineSvgPath(pxPoints)}
        paint={registerPaint(createStrokePaint(ink, brushWidth))}
      />
    );
  }

  const blockSizePx = resolveMosaicBlockPx(item.blockSize, frameWidth, frameHeight);
  const mosaicImage = mosaicImages.get(blockSizePx) ?? null;

  let maskNode: React.ReactNode;
  if (item.shape === 'rect') {
    const rect = frameRectToCanvasRect(item.rect, crop, canvasWidth, canvasHeight);
    maskNode = (
      <Rect
        x={rect.x}
        y={rect.y}
        width={rect.width}
        height={rect.height}
        paint={registerPaint(createFillPaint(MOSAIC_FALLBACK_FILL))}
      />
    );
  } else {
    const pxPoints = item.points.map((point) =>
      framePointToCanvasPoint(point, crop, canvasWidth, canvasHeight),
    );
    const brushWidth = resolveLengthInCanvas(
      item.strokeWidth,
      frameWidth,
      frameHeight,
      crop,
      canvasWidth,
      canvasHeight,
      6,
    );
    maskNode =
      pxPoints.length === 1 ? (
        <Circle
          cx={pxPoints[0].x}
          cy={pxPoints[0].y}
          r={brushWidth / 2}
          paint={registerPaint(createFillPaint(MOSAIC_FALLBACK_FILL))}
        />
      ) : (
        <Path
          path={buildSmoothPolylineSvgPath(pxPoints)}
          paint={registerPaint(createStrokePaint(MOSAIC_FALLBACK_FILL, brushWidth))}
        />
      );
  }

  if (!mosaicImage) {
    // Immediate opaque fallback while the downsampled mosaic bitmap decodes so sensitive content stays covered.
    return <Group key={item.id}>{maskNode}</Group>;
  }

  return (
    <Mask key={item.id} mode="alpha" mask={maskNode}>
      <SkiaImage
        image={mosaicImage}
        x={0}
        y={0}
        width={canvasWidth}
        height={canvasHeight}
        fit="fill"
        sampling={{ filter: FilterMode.Nearest, mipmap: MipmapMode.None }}
      />
    </Mask>
  );
}
