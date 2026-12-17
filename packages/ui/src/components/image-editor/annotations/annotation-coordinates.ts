import {
  MAX_MOSAIC_BLOCK_RATIO,
  MAX_STROKE_WIDTH_RATIO,
  MAX_TEXT_FONT_RATIO,
  MIN_MOSAIC_BLOCK_RATIO,
  MIN_STROKE_WIDTH_RATIO,
  MIN_TEXT_FONT_RATIO,
  type ImageAnnotationItem,
  type NormalizedPoint,
  type NormalizedRect,
} from './annotation-types';

export type PixelPoint = {
  readonly x: number;
  readonly y: number;
};

export type PixelRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type OutputPixelRect = {
  readonly originX: number;
  readonly originY: number;
  readonly width: number;
  readonly height: number;
};

export function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function clampPoint(point: NormalizedPoint): NormalizedPoint {
  return { x: clampUnit(point.x), y: clampUnit(point.y) };
}

export function normalizeRectFromPoints(
  start: NormalizedPoint,
  end: NormalizedPoint,
): NormalizedRect {
  const a = clampPoint(start);
  const b = clampPoint(end);
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  return {
    x: left,
    y: top,
    width: Math.max(0, Math.max(a.x, b.x) - left),
    height: Math.max(0, Math.max(a.y, b.y) - top),
  };
}

/**
 * Converts a touch point `(px, py)` inside a viewport displaying `crop` into canonical
 * transformed-frame normalized coordinates `(0..1)`.
 */
export function cropViewportToFramePoint(
  px: number,
  py: number,
  canvasWidth: number,
  canvasHeight: number,
  crop: NormalizedRect,
): NormalizedPoint {
  if (canvasWidth <= 0 || canvasHeight <= 0) {
    return { x: clampUnit(crop.x), y: clampUnit(crop.y) };
  }
  return {
    x: clampUnit(crop.x + clampUnit(px / canvasWidth) * crop.width),
    y: clampUnit(crop.y + clampUnit(py / canvasHeight) * crop.height),
  };
}

function mapRectCorners(
  rect: NormalizedRect,
  project: (point: NormalizedPoint) => PixelPoint,
): PixelRect {
  const topLeft = project({ x: rect.x, y: rect.y });
  const bottomRight = project({ x: rect.x + rect.width, y: rect.y + rect.height });
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: Math.max(0, bottomRight.x - topLeft.x),
    height: Math.max(0, bottomRight.y - topLeft.y),
  };
}

/**
 * Maps a canonical transformed-frame point `(0..1)` into pixel coordinates inside a viewport
 * showing `crop` (pass `{ x: 0, y: 0, width: 1, height: 1 }` for full-frame Crop/Adjust previews).
 */
export function framePointToCanvasPoint(
  point: NormalizedPoint,
  crop: NormalizedRect,
  canvasWidth: number,
  canvasHeight: number,
): PixelPoint {
  return {
    x: ((point.x - crop.x) / Math.max(1e-6, crop.width)) * canvasWidth,
    y: ((point.y - crop.y) / Math.max(1e-6, crop.height)) * canvasHeight,
  };
}

export function frameRectToCanvasRect(
  rect: NormalizedRect,
  crop: NormalizedRect,
  canvasWidth: number,
  canvasHeight: number,
): PixelRect {
  return mapRectCorners(rect, (point) =>
    framePointToCanvasPoint(point, crop, canvasWidth, canvasHeight),
  );
}

/**
 * Shared integer pixel output bounds matching `renderEditedImage.ts` so preview and CPU Skia
 * export agree on origin and size.
 */
export function computeOutputPixelRect(
  crop: NormalizedRect,
  frameWidth: number,
  frameHeight: number,
): OutputPixelRect {
  const originX = Math.min(frameWidth - 1, Math.max(0, Math.round(crop.x * frameWidth)));
  const originY = Math.min(frameHeight - 1, Math.max(0, Math.round(crop.y * frameHeight)));
  const right = Math.min(
    frameWidth,
    Math.max(originX + 1, Math.round((crop.x + crop.width) * frameWidth)),
  );
  const bottom = Math.min(
    frameHeight,
    Math.max(originY + 1, Math.round((crop.y + crop.height) * frameHeight)),
  );
  return { originX, originY, width: right - originX, height: bottom - originY };
}

export function framePointToOutputPixel(
  point: NormalizedPoint,
  frameWidth: number,
  frameHeight: number,
  outputRect: OutputPixelRect,
): PixelPoint {
  return {
    x: point.x * frameWidth - outputRect.originX,
    y: point.y * frameHeight - outputRect.originY,
  };
}

export function frameRectToOutputPixelRect(
  rect: NormalizedRect,
  frameWidth: number,
  frameHeight: number,
  outputRect: OutputPixelRect,
): PixelRect {
  return mapRectCorners(rect, (point) =>
    framePointToOutputPixel(point, frameWidth, frameHeight, outputRect),
  );
}

/** Ratio of the visible cropped region's minor axis to the full transformed frame's minor axis. */
export function resolveVisibleMinorAxisScale(
  crop: NormalizedRect,
  frameWidth: number,
  frameHeight: number,
): number {
  const frameMin = Math.max(1, Math.min(frameWidth, frameHeight));
  const cropMin = Math.max(1, Math.min(crop.width * frameWidth, crop.height * frameHeight));
  return cropMin / frameMin;
}

function scaleRatioForCrop(
  presetRatio: number,
  crop: NormalizedRect,
  frameWidth: number,
  frameHeight: number,
  min: number,
  max: number,
): number {
  return clampNumber(
    presetRatio * resolveVisibleMinorAxisScale(crop, frameWidth, frameHeight),
    min,
    max,
  );
}

export function scaleStrokeRatioForCrop(
  presetRatio: number,
  crop: NormalizedRect,
  frameWidth: number,
  frameHeight: number,
): number {
  return scaleRatioForCrop(
    presetRatio,
    crop,
    frameWidth,
    frameHeight,
    MIN_STROKE_WIDTH_RATIO,
    MAX_STROKE_WIDTH_RATIO,
  );
}

export function scaleMosaicBlockRatioForCrop(
  presetRatio: number,
  crop: NormalizedRect,
  frameWidth: number,
  frameHeight: number,
): number {
  return scaleRatioForCrop(
    presetRatio,
    crop,
    frameWidth,
    frameHeight,
    MIN_MOSAIC_BLOCK_RATIO,
    MAX_MOSAIC_BLOCK_RATIO,
  );
}

export function scaleTextFontRatioForCrop(
  presetRatio: number,
  crop: NormalizedRect,
  frameWidth: number,
  frameHeight: number,
): number {
  return scaleRatioForCrop(
    presetRatio,
    crop,
    frameWidth,
    frameHeight,
    MIN_TEXT_FONT_RATIO,
    MAX_TEXT_FONT_RATIO,
  );
}

/** Converts a frame-minor-axis ratio into view points on a canvas displaying `crop`. */
export function resolveLengthInCanvas(
  ratio: number,
  frameWidth: number,
  frameHeight: number,
  crop: NormalizedRect,
  canvasWidth: number,
  canvasHeight: number,
  minPx = 1,
): number {
  const scale = Math.min(
    canvasWidth / Math.max(1e-6, crop.width * frameWidth),
    canvasHeight / Math.max(1e-6, crop.height * frameHeight),
  );
  return Math.max(minPx, ratio * Math.min(frameWidth, frameHeight) * scale);
}

/** Converts a frame-minor-axis ratio into full-resolution output pixels. */
export function resolveLengthInOutput(
  ratio: number,
  frameWidth: number,
  frameHeight: number,
  minPx = 1,
): number {
  return Math.max(minPx, ratio * Math.min(frameWidth, frameHeight));
}

/** Shared output-pixel block size for pixelated mosaic preview caching and CPU Skia export. */
export function resolveMosaicBlockPx(
  blockSize: number,
  frameWidth: number,
  frameHeight: number,
): number {
  return Math.max(6, Math.round(resolveLengthInOutput(blockSize, frameWidth, frameHeight, 6)));
}

/** Clockwise 90-degree point transform matching `rotateImageEdit` in `crop-geometry.ts`. */
export function rotatePointCw(point: NormalizedPoint): NormalizedPoint {
  return { x: clampUnit(1 - point.y), y: clampUnit(point.x) };
}

/** Axis mirror point transform matching `mirrorImageEdit` in `crop-geometry.ts`. */
export function mirrorPoint(
  point: NormalizedPoint,
  axis: 'horizontal' | 'vertical',
): NormalizedPoint {
  return axis === 'horizontal'
    ? { x: clampUnit(1 - point.x), y: clampUnit(point.y) }
    : { x: clampUnit(point.x), y: clampUnit(1 - point.y) };
}

function mapAnnotations(
  annotations: readonly ImageAnnotationItem[],
  mapPoint: (point: NormalizedPoint) => NormalizedPoint,
  mapRect: (rect: NormalizedRect) => NormalizedRect,
): readonly ImageAnnotationItem[] {
  if (annotations.length === 0) return annotations;
  return annotations.map((item) => {
    switch (item.kind) {
      case 'freehand':
        return { ...item, points: item.points.map(mapPoint) };
      case 'arrow':
        return { ...item, start: mapPoint(item.start), end: mapPoint(item.end) };
      case 'rect':
        return { ...item, rect: mapRect(item.rect) };
      case 'mosaic':
        return item.shape === 'brush'
          ? { ...item, points: item.points.map(mapPoint) }
          : { ...item, rect: mapRect(item.rect) };
      case 'text':
        return { ...item, position: mapPoint(item.position) };
    }
  });
}

export function rotateAnnotationsCw(
  annotations: readonly ImageAnnotationItem[],
): readonly ImageAnnotationItem[] {
  return mapAnnotations(annotations, rotatePointCw, (rect) => ({
    x: clampUnit(1 - rect.y - rect.height),
    y: clampUnit(rect.x),
    width: rect.height,
    height: rect.width,
  }));
}

export function mirrorAnnotations(
  annotations: readonly ImageAnnotationItem[],
  axis: 'horizontal' | 'vertical',
): readonly ImageAnnotationItem[] {
  return mapAnnotations(
    annotations,
    (point) => mirrorPoint(point, axis),
    (rect) =>
      axis === 'horizontal'
        ? { ...rect, x: clampUnit(1 - rect.x - rect.width) }
        : { ...rect, y: clampUnit(1 - rect.y - rect.height) },
  );
}
