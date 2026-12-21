/**
 * The size belongs to the placement. A single identity can be an inline attribution,
 * a picker option or the subject of a detail screen without resizing its source artwork.
 */
export const avatarMetrics = {
  attribution: 16,
  control: 20,
  offer: 22,
  author: 24,
  option: 24,
  record: 28,
  directory: 32,
  featured: 48,
  detail: 56,
  preview: 96,
  mirror: { width: 52, height: 52 },
  namePill: { minHeight: 36, minWidth: 64, maxWidth: 180, mirrorOverlap: 10 },
  menu: { image: 36, ring: 42 },
  account: { image: 40, ring: 48 },
} as const;
