import type { AnnotationColorId, AnnotationStrokeSize } from './annotation-types';

/**
 * Restrained 4-color high-contrast annotation ink palette.
 *
 * Registered under the `artwork` exemption in `packages/design-tokens/scripts/check-app-theme.ts`
 * (see `DESIGN.md#literal-colours-four-exemptions`): these inks are baked into exported user photos
 * and must keep fixed high-contrast identity independent of app light/dark theme tokens.
 */
export type AnnotationColorEntry = {
  readonly id: AnnotationColorId;
  readonly ink: string;
  readonly swatchCheckInk: string;
  readonly textColor: string;
  readonly textBackground: string;
  readonly textBorder: string;
};

export const ANNOTATION_COLOR_PALETTE: Readonly<Record<AnnotationColorId, AnnotationColorEntry>> = {
  red: {
    id: 'red',
    ink: '#FF5757',
    swatchCheckInk: '#FFFFFF',
    // #FFFFFF on #D92D20 delivers 4.84:1 contrast (WCAG AA >= 4.5:1) over any photo.
    textColor: '#FFFFFF',
    textBackground: '#D92D20',
    textBorder: '#FFFFFF',
  },
  yellow: {
    id: 'yellow',
    ink: '#FFD43B',
    swatchCheckInk: '#000000',
    // #000000 on #FFD43B delivers 14.7:1 contrast.
    textColor: '#000000',
    textBackground: '#FFD43B',
    textBorder: '#000000',
  },
  white: {
    id: 'white',
    ink: '#FFFFFF',
    swatchCheckInk: '#000000',
    // #000000 on #FFFFFF delivers 21:1 contrast.
    textColor: '#000000',
    textBackground: '#FFFFFF',
    textBorder: '#000000',
  },
  black: {
    id: 'black',
    ink: '#000000',
    swatchCheckInk: '#FFFFFF',
    // #FFFFFF on #000000 delivers 21:1 contrast.
    textColor: '#FFFFFF',
    textBackground: '#000000',
    textBorder: '#FFFFFF',
  },
};

export const ANNOTATION_COLOR_IDS: readonly AnnotationColorId[] = [
  'red',
  'yellow',
  'white',
  'black',
];

export const ANNOTATION_STROKE_SIZES: readonly AnnotationStrokeSize[] = ['thin', 'medium', 'thick'];

/** Opaque fallback cover used while pixelated mosaic preview bitmaps initialize or on degenerate clip failure. */
export const MOSAIC_FALLBACK_FILL = '#1F1F1F';

/** Normalized drawing stroke widths relative to the visible cropped minor axis. */
export const STROKE_WIDTH_RATIOS: Readonly<Record<AnnotationStrokeSize, number>> = {
  thin: 0.006,
  medium: 0.012,
  thick: 0.022,
};

/** Wider brush diameters for one-swipe mosaic redaction relative to the visible cropped minor axis. */
export const MOSAIC_BRUSH_RATIOS: Readonly<Record<AnnotationStrokeSize, number>> = {
  thin: 0.045,
  medium: 0.075,
  thick: 0.115,
};

/** Pixelation cell sizes relative to the visible cropped minor axis. */
export const MOSAIC_BLOCK_RATIOS: Readonly<Record<AnnotationStrokeSize, number>> = {
  thin: 0.022,
  medium: 0.032,
  thick: 0.046,
};

/** Text label font sizes relative to the visible cropped minor axis. */
export const TEXT_FONT_RATIOS: Readonly<Record<AnnotationStrokeSize, number>> = {
  thin: 0.036,
  medium: 0.048,
  thick: 0.064,
};

export function getAnnotationInkColor(color: AnnotationColorId): string {
  return ANNOTATION_COLOR_PALETTE[color].ink;
}

export function getAnnotationTextPalette(color: AnnotationColorId): {
  readonly textColor: string;
  readonly backgroundColor: string;
  readonly borderColor: string;
} {
  const entry = ANNOTATION_COLOR_PALETTE[color];
  return {
    textColor: entry.textColor,
    backgroundColor: entry.textBackground,
    borderColor: entry.textBorder,
  };
}
