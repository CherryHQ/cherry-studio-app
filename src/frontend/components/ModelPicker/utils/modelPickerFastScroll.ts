import type { ModelPickerListItem } from './modelPickerListItems';

// The sheet shows roughly ten model rows at once. Below this point regular
// scrolling is clearer than adding a second navigation control.
export const MIN_MODEL_PICKER_FAST_SCROLL_MODEL_COUNT = 12;

export type ModelPickerFastScrollAnchor = {
  key: string;
  label: string;
  listIndex: number;
  provider: Extract<ModelPickerListItem, { type: 'groupHeader' }>['provider'];
};

export type ModelPickerFastScrollNavigation = {
  anchorIndexByListIndex: number[];
  anchors: ModelPickerFastScrollAnchor[];
  modelCount: number;
};

/** Builds one direct LegendList target per provider without changing list order. */
export function buildModelPickerFastScrollNavigation(
  listItems: readonly ModelPickerListItem[],
): ModelPickerFastScrollNavigation {
  const anchors: ModelPickerFastScrollAnchor[] = [];
  const anchorIndexByListIndex: number[] = [];
  let anchorIndex = -1;
  let modelCount = 0;

  for (const [listIndex, item] of listItems.entries()) {
    if (item.type === 'groupHeader') {
      anchors.push({
        key: item.key,
        label: item.title,
        listIndex,
        provider: item.provider,
      });
      anchorIndex += 1;
    } else if (anchorIndex >= 0) {
      modelCount += 1;
    }

    anchorIndexByListIndex.push(Math.max(0, anchorIndex));
  }

  return { anchorIndexByListIndex, anchors, modelCount };
}
