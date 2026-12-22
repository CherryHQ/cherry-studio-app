import { estimateTextWidth, type ChartSample } from './scale';

export type KeyPointLabel = {
  index: number;
  seriesIndex: number;
  left: number;
  width: number;
  text: string;
  value: number;
  placeBelow: boolean;
};

/**
 * Pick which bar value labels to display above positive bars / below negative bars.
 * Shows every finite bar when labels fit inside a slot; otherwise picks max, min, and last
 * with 4pt collision avoidance.
 */
export function pickBarLabelIndices(
  items: readonly { value: number | null; text: string }[],
  slotWidth: number,
  em: number,
): Set<number> {
  const result = new Set<number>();
  if (slotWidth <= 0 || items.length === 0) return result;

  const finiteIndices: number[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const v = items[i].value;
    if (v !== null && Number.isFinite(v)) finiteIndices.push(i);
  }
  if (finiteIndices.length === 0) return result;

  if (finiteIndices.every((i) => estimateTextWidth(items[i].text, em) + 4 <= slotWidth)) {
    for (const i of finiteIndices) result.add(i);
    return result;
  }

  let maxIdx = finiteIndices[0];
  let minIdx = finiteIndices[0];
  for (const i of finiteIndices) {
    const v = items[i].value as number;
    if (v > (items[maxIdx].value as number)) maxIdx = i;
    if (v < (items[minIdx].value as number)) minIdx = i;
  }

  const candidates: number[] = [maxIdx];
  if (minIdx !== maxIdx) candidates.push(minIdx);
  const lastIdx = finiteIndices[finiteIndices.length - 1];
  if (!candidates.includes(lastIdx)) candidates.push(lastIdx);

  const placed: [number, number][] = [];
  const totalWidth = slotWidth * items.length;
  for (const idx of candidates) {
    const w = Math.min(totalWidth, Math.max(em * 1.6, estimateTextWidth(items[idx].text, em) + 4));
    const center = (idx + 0.5) * slotWidth;
    const left = Math.max(0, Math.min(totalWidth - w, center - w / 2));
    const right = left + w;
    if (placed.some(([a, b]) => left < b + 4 && right + 4 > a)) continue;
    placed.push([left, right]);
    result.add(idx);
  }
  return result;
}

/**
 * Pick non-overlapping key-point labels across ALL series in priority order:
 * 1. Global maximum across all series
 * 2. Global minimum across all series (if distinct)
 * 3. Last finite observation of each series
 */
export function pickMultiSeriesKeyPoints(
  points: readonly Pick<ChartSample, 'values'>[],
  seriesCount: number,
  formatValue: (value: number | null) => string,
  xs: readonly number[],
  width: number,
  em: number,
): KeyPointLabel[] {
  if (width <= 0 || points.length === 0 || seriesCount <= 0) return [];

  let globalMax: { index: number; seriesIndex: number; value: number } | undefined;
  let globalMin: { index: number; seriesIndex: number; value: number } | undefined;
  const lastPerSeries: { index: number; seriesIndex: number; value: number }[] = [];

  for (let s = 0; s < seriesCount; s += 1) {
    let last: { index: number; seriesIndex: number; value: number } | undefined;
    for (let i = 0; i < points.length; i += 1) {
      const value = points[i].values[s];
      if (value === null || value === undefined || !Number.isFinite(value)) continue;
      if (!globalMax || value > globalMax.value) globalMax = { index: i, seriesIndex: s, value };
      if (!globalMin || value < globalMin.value) globalMin = { index: i, seriesIndex: s, value };
      last = { index: i, seriesIndex: s, value };
    }
    if (last) lastPerSeries.push(last);
  }

  if (!globalMax || !globalMin) return [];

  const candidates: { index: number; seriesIndex: number; value: number }[] = [];
  const pushUnique = (entry: { index: number; seriesIndex: number; value: number }) => {
    if (!candidates.some((c) => c.index === entry.index && c.seriesIndex === entry.seriesIndex)) {
      candidates.push(entry);
    }
  };
  pushUnique(globalMax);
  if (globalMin.index !== globalMax.index || globalMin.seriesIndex !== globalMax.seriesIndex) {
    pushUnique(globalMin);
  }
  for (const last of lastPerSeries) pushUnique(last);

  const accepted: KeyPointLabel[] = [];
  for (const candidate of candidates) {
    const text = formatValue(candidate.value);
    const labelWidth = Math.min(width * 0.45, Math.max(em * 2, estimateTextWidth(text, em) + 10));
    const left = Math.max(0, Math.min(width - labelWidth, xs[candidate.index] - labelWidth / 2));
    const right = left + labelWidth;

    const hasHigherAtX = points[candidate.index].values.some(
      (other, sIdx) =>
        sIdx !== candidate.seriesIndex &&
        other !== null &&
        other !== undefined &&
        Number.isFinite(other) &&
        other > candidate.value,
    );

    const overlapsSameSide = accepted.some(
      (item) =>
        item.placeBelow === hasHigherAtX &&
        left < item.left + item.width + 4 &&
        right + 4 > item.left,
    );
    if (overlapsSameSide) continue;

    accepted.push({
      index: candidate.index,
      seriesIndex: candidate.seriesIndex,
      left,
      width: labelWidth,
      text,
      value: candidate.value,
      placeBelow: hasHigherAtX,
    });
  }

  return accepted.sort((a, b) => a.index - b.index || a.seriesIndex - b.seriesIndex);
}
