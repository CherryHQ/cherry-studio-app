/** Normalized point `(0..1)` in transformed image frame space, matching `ImageCrop`. */
export type NormalizedPoint = {
  readonly x: number;
  readonly y: number;
};

/** Normalized rectangle `(0..1)` in transformed image frame space. */
export type NormalizedRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type AnnotationTool = 'freehand' | 'arrow' | 'rect' | 'mosaic' | 'text';

export type AnnotationColorId = 'red' | 'yellow' | 'white' | 'black';

export type AnnotationStrokeSize = 'thin' | 'medium' | 'thick';

export type MosaicStyle = 'pixelate' | 'solid';

export type MosaicShape = 'brush' | 'rect';

export type FreehandAnnotation = {
  readonly id: string;
  readonly kind: 'freehand';
  readonly color: AnnotationColorId;
  /** Stroke width as a fraction of the transformed frame's minor axis. */
  readonly strokeWidth: number;
  readonly points: readonly NormalizedPoint[];
};

export type ArrowAnnotation = {
  readonly id: string;
  readonly kind: 'arrow';
  readonly color: AnnotationColorId;
  /** Stroke width as a fraction of the transformed frame's minor axis. */
  readonly strokeWidth: number;
  readonly start: NormalizedPoint;
  readonly end: NormalizedPoint;
};

export type RectAnnotation = {
  readonly id: string;
  readonly kind: 'rect';
  readonly color: AnnotationColorId;
  /** Stroke width as a fraction of the transformed frame's minor axis. */
  readonly strokeWidth: number;
  readonly rect: NormalizedRect;
};

export type MosaicBrushAnnotation = {
  readonly id: string;
  readonly kind: 'mosaic';
  readonly style: MosaicStyle;
  readonly shape: 'brush';
  readonly color: AnnotationColorId;
  /** Brush diameter as a fraction of the transformed frame's minor axis. */
  readonly strokeWidth: number;
  /** Pixelation block size as a fraction of the transformed frame's minor axis. */
  readonly blockSize: number;
  readonly points: readonly NormalizedPoint[];
};

export type MosaicRectAnnotation = {
  readonly id: string;
  readonly kind: 'mosaic';
  readonly style: MosaicStyle;
  readonly shape: 'rect';
  readonly color: AnnotationColorId;
  /** Pixelation block size as a fraction of the transformed frame's minor axis. */
  readonly blockSize: number;
  readonly rect: NormalizedRect;
};

export type MosaicAnnotation = MosaicBrushAnnotation | MosaicRectAnnotation;

export type TextAnnotation = {
  readonly id: string;
  readonly kind: 'text';
  readonly color: AnnotationColorId;
  /** Font size as a fraction of the transformed frame's minor axis. */
  readonly fontSize: number;
  readonly position: NormalizedPoint;
  readonly text: string;
};

export type ImageAnnotationItem =
  | FreehandAnnotation
  | ArrowAnnotation
  | RectAnnotation
  | MosaicAnnotation
  | TextAnnotation;

export const MAX_ANNOTATIONS = 100;
export const MAX_FREEHAND_POINTS = 512;
export const MAX_TEXT_ANNOTATION_LENGTH = 80;
export const MIN_STROKE_WIDTH_RATIO = 0.001;
export const MAX_STROKE_WIDTH_RATIO = 0.25;
export const MIN_MOSAIC_BLOCK_RATIO = 0.005;
export const MAX_MOSAIC_BLOCK_RATIO = 0.15;
export const MIN_TEXT_FONT_RATIO = 0.01;
export const MAX_TEXT_FONT_RATIO = 0.15;
