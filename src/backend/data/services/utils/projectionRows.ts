import { deepEqual } from '@/shared/utils/deepEqual';

export function hasProjectionChanges(
  row: Record<string, unknown>,
  values: Record<string, unknown>,
): boolean {
  return Object.entries(values).some(([key, value]) => {
    if (value === undefined || deepEqual(row[key], value)) return false;
    // The SQLite JSON encoder omits undefined object properties, including optional reasoning fields.
    return (
      value === null ||
      typeof value !== 'object' ||
      !deepEqual(row[key], JSON.parse(JSON.stringify(value)))
    );
  });
}

/** Keep even the widest projected table below SQLite's 999 bind-variable limit. */
export function* projectionInsertBatches<T>(rows: T[]): Generator<T[]> {
  const size = 30;
  for (let start = 0; start < rows.length; start += size) {
    yield rows.slice(start, start + size);
  }
}
