import type { ImageAnnotationItem } from './annotations';

export type ImageCrop = { x: number; y: number; width: number; height: number };

export type ImageEditorTab = 'crop' | 'adjust' | 'annotate';

export type ImageEdit = {
  crop: ImageCrop;
  rotation: 0 | 90 | 180 | 270;
  straighten: number;
  horizontal: number;
  vertical: number;
  flipHorizontal: boolean;
  flipVertical: boolean;
  /** Optional vector/mosaic/text markup in canonical transformed-frame `(0..1)` coordinates. */
  annotations?: readonly ImageAnnotationItem[];
};

export type ImageEditGeometry = {
  matrix: number[];
  width: number;
  height: number;
  bounds: ImageCrop;
};

export type ImageEditorLabels = {
  cancel: string;
  done: string;
  loading: string;
  saving: string;
  title: string;
  reset: string;
  rotate: string;
  undo: string;
  redo: string;
  aspect: string;
  aspectRatio: string;
  adjust: string;
  adjustmentsLocked: string;
  annotate: string;
  direction: string;
  perspective: string;
  compare: string;
  zero: string;
  increase: (label: string) => string;
  decrease: (label: string) => string;
  free: string;
  original: string;
  screen: string;
  screenLandscape: string;
  straighten: string;
  horizontal: string;
  vertical: string;
  flipHorizontal: string;
  flipVertical: string;
  cropLeft: string;
  cropRight: string;
  cropTop: string;
  cropBottom: string;
  clearAnnotations: string;
  toolFreehand: string;
  toolArrow: string;
  toolRect: string;
  toolMosaic: string;
  toolText: string;
  mosaicPixelate: string;
  mosaicSolid: string;
  mosaicBrush: string;
  mosaicRect: string;
  colorRed: string;
  colorYellow: string;
  colorWhite: string;
  colorBlack: string;
  strokeThin: string;
  strokeMedium: string;
  strokeThick: string;
  textPlaceholder: string;
  textHint: string;
  textEdit: string;
  textDelete: string;
  confirm: string;
};
