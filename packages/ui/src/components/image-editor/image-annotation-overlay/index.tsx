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
import { useEffect, useMemo, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import {
  buildSmoothPolylineSvgPath,
  computeArrowGeometry,
  computeMosaicGridSize,
  computeOutputPixelRect,
  framePointToCanvasPoint,
  frameRectToCanvasRect,
  getAnnotationInkColor,
  getAnnotationTextPalette,
  MOSAIC_FALLBACK_FILL,
  resolveCanvasTextBadge,
  resolveLengthInCanvas,
  resolveMosaicBlockPx,
  resolveRectCornerRadius,
  type ImageAnnotationItem,
  type MosaicAnnotation,
  type NormalizedPoint,
  type NormalizedRect,
  type TextAnnotation,
} from '../annotations';
import type { ImageCrop } from '../image-editor.types';

type CanvasFrame = {
  readonly crop: ImageCrop;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
};

type RegisterPaint = (paint: SkPaint | undefined) => SkPaint | undefined;

type AnnotationLayers = {
  committed: readonly ImageAnnotationItem[];
  draft: readonly ImageAnnotationItem[];
};

const useOptionalSkiaImage: (uri: string) => SkImage | null =
  typeof useImage === 'function' ? useImage : () => null;

const EMPTY_MOSAIC_MAP: ReadonlyMap<number, SkImage> = new Map();

function createPaint(color: string, strokeWidth?: number): SkPaint | undefined {
  if (typeof Skia.Paint !== 'function') return undefined;
  const paint = Skia.Paint();
  if (strokeWidth === undefined) {
    paint.setStyle(PaintStyle.Fill);
  } else {
    paint.setStyle(PaintStyle.Stroke);
    paint.setStrokeCap(StrokeCap.Round);
    paint.setStrokeJoin(StrokeJoin.Round);
    paint.setStrokeWidth(strokeWidth);
  }
  paint.setColor(Skia.Color(color));
  return paint;
}

function projectPoint(frame: CanvasFrame, point: NormalizedPoint) {
  return framePointToCanvasPoint(point, frame.crop, frame.canvasWidth, frame.canvasHeight);
}

function projectRect(frame: CanvasFrame, rect: NormalizedRect) {
  return frameRectToCanvasRect(rect, frame.crop, frame.canvasWidth, frame.canvasHeight);
}

function projectLength(frame: CanvasFrame, ratio: number, minPx: number) {
  return resolveLengthInCanvas(
    ratio,
    frame.frameWidth,
    frame.frameHeight,
    frame.crop,
    frame.canvasWidth,
    frame.canvasHeight,
    minPx,
  );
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
  const draft = useMemo(() => (draftAnnotation ? [draftAnnotation] : []), [draftAnnotation]);
  const frame = useMemo<CanvasFrame>(
    () => ({ crop, frameWidth, frameHeight, canvasWidth, canvasHeight }),
    [canvasHeight, canvasWidth, crop, frameHeight, frameWidth],
  );

  if ((!annotations.length && !draftAnnotation) || canvasWidth <= 0 || canvasHeight <= 0) {
    return null;
  }

  const textItems = annotations.filter((item): item is TextAnnotation => item.kind === 'text');
  if (draftAnnotation?.kind === 'text') textItems.push(draftAnnotation);
  const hasSkiaItems =
    annotations.some((item) => item.kind !== 'text') || draft.some((item) => item.kind !== 'text');

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {hasSkiaItems ? (
        <SkiaAnnotationLayer
          layers={{ committed: annotations, draft }}
          frame={frame}
          matrix={matrix}
          source={source}
        />
      ) : null}
      {textItems.map((item) => {
        const { badge, fontSize } = resolveCanvasTextBadge(
          item,
          crop,
          canvasWidth,
          canvasHeight,
          frameWidth,
          frameHeight,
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
              style={{ color: palette.textColor, fontSize, lineHeight: fontSize * 1.25 }}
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
  layers,
  frame,
  matrix,
  source,
}: {
  layers: AnnotationLayers;
  frame: CanvasFrame;
  matrix?: number[];
  source?: { uri: string; width: number; height: number };
}) {
  const sizes = new Set<number>();
  for (const item of [...layers.committed, ...layers.draft]) {
    if (item.kind === 'mosaic' && item.style === 'pixelate') {
      sizes.add(resolveMosaicBlockPx(item.blockSize, frame.frameWidth, frame.frameHeight));
    }
  }
  const blockSizesKey = [...sizes].sort((a, b) => a - b).join(',');
  const matrixKey = matrix ? matrix.join(',') : '';

  return blockSizesKey.length > 0 && source && matrixKey.length > 0 ? (
    <SkiaAnnotationCanvasWithMosaic
      layers={layers}
      frame={frame}
      blockSizesKey={blockSizesKey}
      matrixKey={matrixKey}
      sourceUri={source.uri}
      sourceWidth={source.width}
      sourceHeight={source.height}
    />
  ) : (
    <SkiaAnnotationCanvas layers={layers} frame={frame} mosaicImages={EMPTY_MOSAIC_MAP} />
  );
}

function SkiaAnnotationCanvasWithMosaic({
  layers,
  frame,
  blockSizesKey,
  matrixKey,
  sourceUri,
  sourceWidth,
  sourceHeight,
}: {
  layers: AnnotationLayers;
  frame: CanvasFrame;
  blockSizesKey: string;
  matrixKey: string;
  sourceUri: string;
  sourceWidth: number;
  sourceHeight: number;
}) {
  const mosaicImages = usePixelatedPreviewImages({
    blockSizesKey,
    cropX: frame.crop.x,
    cropY: frame.crop.y,
    cropWidth: frame.crop.width,
    cropHeight: frame.crop.height,
    frameHeight: frame.frameHeight,
    frameWidth: frame.frameWidth,
    matrixKey,
    sourceUri,
    sourceWidth,
    sourceHeight,
  });

  return <SkiaAnnotationCanvas layers={layers} frame={frame} mosaicImages={mosaicImages} />;
}

function SkiaAnnotationCanvas({
  layers,
  frame,
  mosaicImages,
}: {
  layers: AnnotationLayers;
  frame: CanvasFrame;
  mosaicImages: ReadonlyMap<number, SkImage>;
}) {
  const committed = useAnnotationElements(layers.committed, frame, mosaicImages);
  const draft = useAnnotationElements(layers.draft, frame, mosaicImages);
  return (
    <Canvas accessible={false} pointerEvents="none" style={StyleSheet.absoluteFill}>
      {committed}
      {draft}
    </Canvas>
  );
}

function useAnnotationElements(
  items: readonly ImageAnnotationItem[],
  frame: CanvasFrame,
  mosaicImages: ReadonlyMap<number, SkImage>,
) {
  const { elements, paints } = useMemo(() => {
    const allocatedPaints: SkPaint[] = [];

    const rendered = items.map((item) => {
      if (item.kind === 'text') return null;
      const registerPaint: RegisterPaint = (paint) => {
        if (paint) {
          paint.setAntiAlias(item.kind !== 'mosaic');
          allocatedPaints.push(paint);
        }
        return paint;
      };

      if (item.kind === 'freehand') {
        return renderPolylineShape(
          item.points,
          item.strokeWidth,
          2,
          getAnnotationInkColor(item.color),
          frame,
          registerPaint,
          item.id,
        );
      }

      if (item.kind === 'arrow') {
        const strokeWidth = projectLength(frame, item.strokeWidth, 2);
        const arrow = computeArrowGeometry(
          projectPoint(frame, item.start),
          projectPoint(frame, item.end),
          strokeWidth,
        );
        if (!arrow) return null;
        const ink = getAnnotationInkColor(item.color);
        return (
          <Group key={item.id}>
            <Line
              p1={vec(arrow.shaftStart.x, arrow.shaftStart.y)}
              p2={vec(arrow.shaftEnd.x, arrow.shaftEnd.y)}
              paint={registerPaint(createPaint(ink, strokeWidth))}
            />
            <Path path={arrow.headSvgPath} paint={registerPaint(createPaint(ink))} />
          </Group>
        );
      }

      if (item.kind === 'rect') {
        const rect = projectRect(frame, item.rect);
        const strokeWidth = projectLength(frame, item.strokeWidth, 2);
        return (
          <RoundedRect
            key={item.id}
            x={rect.x}
            y={rect.y}
            width={rect.width}
            height={rect.height}
            r={resolveRectCornerRadius(strokeWidth, rect.width, rect.height)}
            paint={registerPaint(createPaint(getAnnotationInkColor(item.color), strokeWidth))}
          />
        );
      }

      return renderMosaicElement(item, mosaicImages, frame, registerPaint);
    });

    return { elements: rendered, paints: allocatedPaints };
  }, [frame, items, mosaicImages]);

  useEffect(
    () => () => {
      for (const paint of paints) {
        paint.dispose?.();
      }
    },
    [paints],
  );

  return elements;
}

function renderPolylineShape(
  points: readonly NormalizedPoint[],
  strokeWidthRatio: number,
  minPx: number,
  color: string,
  frame: CanvasFrame,
  registerPaint: RegisterPaint,
  key: string,
): ReactNode {
  const pxPoints = points.map((point) => projectPoint(frame, point));
  const strokeWidth = projectLength(frame, strokeWidthRatio, minPx);
  if (pxPoints.length === 1) {
    return (
      <Circle
        key={key}
        cx={pxPoints[0].x}
        cy={pxPoints[0].y}
        r={strokeWidth / 2}
        paint={registerPaint(createPaint(color))}
      />
    );
  }
  return (
    <Path
      key={key}
      path={buildSmoothPolylineSvgPath(pxPoints)}
      paint={registerPaint(createPaint(color, strokeWidth))}
    />
  );
}

function renderFilledRect(
  normalizedRect: NormalizedRect,
  color: string,
  frame: CanvasFrame,
  registerPaint: RegisterPaint,
  key: string,
): ReactNode {
  const rect = projectRect(frame, normalizedRect);
  return (
    <Rect
      key={key}
      x={rect.x}
      y={rect.y}
      width={rect.width}
      height={rect.height}
      paint={registerPaint(createPaint(color))}
    />
  );
}

function renderMosaicElement(
  item: MosaicAnnotation,
  mosaicImages: ReadonlyMap<number, SkImage>,
  frame: CanvasFrame,
  registerPaint: RegisterPaint,
): ReactNode {
  const fill = item.style === 'solid' ? getAnnotationInkColor(item.color) : MOSAIC_FALLBACK_FILL;
  const shapeNode =
    item.shape === 'rect'
      ? renderFilledRect(item.rect, fill, frame, registerPaint, item.id)
      : renderPolylineShape(item.points, item.strokeWidth, 6, fill, frame, registerPaint, item.id);

  if (item.style === 'solid') return shapeNode;

  const blockSizePx = resolveMosaicBlockPx(item.blockSize, frame.frameWidth, frame.frameHeight);
  const mosaicImage = mosaicImages.get(blockSizePx);
  if (!mosaicImage) {
    // Immediate opaque fallback while the downsampled mosaic bitmap decodes so sensitive content stays covered.
    return shapeNode;
  }

  return (
    <Mask key={item.id} mode="alpha" mask={shapeNode}>
      <Rect x={0} y={0} width={frame.canvasWidth} height={frame.canvasHeight} color={fill} />
      <SkiaImage
        image={mosaicImage}
        x={0}
        y={0}
        width={frame.canvasWidth}
        height={frame.canvasHeight}
        fit="fill"
        sampling={{ filter: FilterMode.Nearest, mipmap: MipmapMode.None }}
      />
    </Mask>
  );
}
