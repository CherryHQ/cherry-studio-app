export const DEFAULT_ICON_PICKER_COLUMNS = 5;
const MIN_ICON_PICKER_COLUMNS = 3;
const DEFAULT_TILE_MIN_WIDTH = 64;
const DEFAULT_COLUMN_GAP = 8;

export type IconGridRow<T, TId extends string = string> =
  | { id: string; sectionId: TId; kind: 'header'; title: string }
  | { id: string; sectionId: TId; items: readonly T[]; kind: 'row' };

export function resolveIconPickerColumns(
  containerWidth: number,
  tileMinWidth = DEFAULT_TILE_MIN_WIDTH,
  gap = DEFAULT_COLUMN_GAP,
): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return DEFAULT_ICON_PICKER_COLUMNS;
  }
  const computed = Math.floor((containerWidth + gap) / (tileMinWidth + gap));
  return Math.max(MIN_ICON_PICKER_COLUMNS, computed);
}

export function buildIconPickerGridRows<T, TId extends string>(
  sections: readonly { id: TId; items: readonly T[]; title?: string }[],
  columns: number,
): IconGridRow<T, TId>[] {
  const safeColumns = Math.max(1, Math.floor(columns));
  const rows: IconGridRow<T, TId>[] = [];

  for (const section of sections) {
    if (section.title) {
      rows.push({
        id: `header:${section.id}`,
        sectionId: section.id,
        kind: 'header',
        title: section.title,
      });
    }

    for (let index = 0; index < section.items.length; index += safeColumns) {
      const slice = section.items.slice(index, index + safeColumns);
      rows.push({
        id: `row:${section.id}:${index}`,
        items: slice,
        sectionId: section.id,
        kind: 'row',
      });
    }
  }

  return rows;
}
