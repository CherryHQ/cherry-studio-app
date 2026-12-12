export const layoutWidths = {
  compact: 460,
  sheet: 720,
  // Forms and conversations fit about 43 CJK characters at the base text size.
  reading: 720,
  wide: 800,
  gallery: 880,
} as const;

export type ContentWidth = keyof typeof layoutWidths;

// Keep the full utilities visible to Tailwind's source scanner.
export const CONTENT_WIDTH_CLASSES = {
  compact: 'w-full max-w-115',
  sheet: 'w-full max-w-180',
  reading: 'w-full max-w-180',
  wide: 'w-full max-w-200',
  gallery: 'w-full max-w-220',
} as const satisfies Record<ContentWidth, string>;
