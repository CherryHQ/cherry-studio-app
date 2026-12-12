export const SHEET_GEOMETRY = {
  maxWidth: 720,
  topCornerRadius: 32,
} as const;

export const SHEET_SURFACE_STYLE = {
  borderCurve: 'continuous',
  borderTopLeftRadius: SHEET_GEOMETRY.topCornerRadius,
  borderTopRightRadius: SHEET_GEOMETRY.topCornerRadius,
} as const;
