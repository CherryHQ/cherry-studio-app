import { estimateTextWidth } from './scale';

export type KeyPointLabel = {
  index: number;
  left: number;
  width: number;
  text: string;
  value: number;
};

/**
 * Pick which bar value labels to display above positive bars / below negative bars.
 * Shows every finite bar when labels fit comfortably inside a slot; otherwise falls back
 * to priority key points (selected, max, min, last) with 4pt collision avoidance.
 */
export function pickBarLabelIndices(
  items: readonly { value: number | null; text: string }[],
  slotWidth: number,
  em: number,
  selectedIndex?: number,
): Set<number> {
  const result = new Set<number>();
  if (slotWidth <= 0 || items.length === 0) return result;

  const finiteIndices: number[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const v = items[i].value;
    if (v !== null && Number.isFinite(v)) finiteIndices.push(i);
  }
  if (finiteIndices.length === 0) return result;

  const fitsAll = finiteIndices.every((i) => estimateTextWidth(items[i].text, em) + 4 <= slotWidth);
  if (fitsAll) {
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

  const candidates: number[] = [];
  const pushUnique = (idx: number | undefined) => {
    if (idx === undefined || idx < 0 || idx >= items.length) return;
    const v = items[idx].value;
    if (v === null || !Number.isFinite(v)) return;
    if (!candidates.includes(idx)) candidates.push(idx);
  };

  pushUnique(selectedIndex);
  pushUnique(maxIdx);
  if (minIdx !== maxIdx) pushUnique(minIdx);
  pushUnique(finiteIndices[finiteIndices.length - 1]);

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
 * Pick non-overlapping key-point labels for line/area charts in priority order:
 * selectedIndex (if provided), peak, trough (if distinct), and last finite observation.
 */
export function pickLineKeyPoints(
  values: readonly (number | null)[],
  texts: readonly string[],
  xs: readonly number[],
  width: number,
  em: number,
  selectedIndex?: number,
): KeyPointLabel[] {
  if (width <= 0 || values.length === 0) return [];

  const finiteIndices: number[] = [];
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (v !== null && Number.isFinite(v)) finiteIndices.push(i);
  }
  if (finiteIndices.length === 0) return [];

  let maxIdx = finiteIndices[0];
  let minIdx = finiteIndices[0];
  for (const i of finiteIndices) {
    const v = values[i] as number;
    if (v > (values[maxIdx] as number)) maxIdx = i;
    if (v < (values[minIdx] as number)) minIdx = i;
  }

  const candidates: number[] = [];
  const pushUnique = (idx: number | undefined) => {
    if (idx === undefined || idx < 0 || idx >= values.length) return;
    const v = values[idx];
    if (v === null || !Number.isFinite(v)) return;
    if (!candidates.includes(idx)) candidates.push(idx);
  };

  pushUnique(selectedIndex);
  pushUnique(maxIdx);
  if (minIdx !== maxIdx) pushUnique(minIdx);
  pushUnique(finiteIndices[finiteIndices.length - 1]);

  const accepted: KeyPointLabel[] = [];
  for (const idx of candidates) {
    const text = texts[idx] ?? String(values[idx]);
    const labelWidth = Math.min(width * 0.45, Math.max(em * 2, estimateTextWidth(text, em) + 6));
    const left = Math.max(0, Math.min(width - labelWidth, xs[idx] - labelWidth / 2));
    const right = left + labelWidth;
    if (accepted.some((item) => left < item.left + item.width + 4 && right + 4 > item.left)) {
      continue;
    }
    accepted.push({
      index: idx,
      left,
      width: labelWidth,
      text,
      value: values[idx] as number,
    });
  }

  return accepted.sort((a, b) => a.index - b.index);
}
