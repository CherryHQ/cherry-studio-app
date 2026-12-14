import { layoutWidths } from './content-width';

export const SHEET_GEOMETRY = {
  maxWidth: layoutWidths.sheet,
  topCornerRadius: 32,
} as const;

export const SHEET_SURFACE_STYLE = {
  borderCurve: 'continuous',
  borderTopLeftRadius: SHEET_GEOMETRY.topCornerRadius,
  borderTopRightRadius: SHEET_GEOMETRY.topCornerRadius,
} as const;
