/**
 * Picks the richest candidate that fits within `availableWidth`, or `null` when even the shortest
 * candidate overflows and the trigger should collapse to an icon button. `null` width means the
 * slot has not been measured yet, so the richest candidate remains optimistic on the first frame.
 */
export function selectFittingUsageCandidateIndex(
  availableWidth: number | null,
  candidates: readonly string[],
  measuredWidths: ReadonlyMap<string, number>,
): number | null {
  if (candidates.length === 0) return null;
  if (availableWidth === null) return 0;

  const usableWidth = Math.floor(availableWidth);
  if (usableWidth <= 0) return null;

  for (let index = 0; index < candidates.length; index += 1) {
    const measuredWidth = measuredWidths.get(candidates[index]!);
    if (measuredWidth === undefined || measuredWidth <= 0) return index;
    if (Math.ceil(measuredWidth) <= usableWidth) return index;
  }

  return null;
}
