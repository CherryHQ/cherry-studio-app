import { createContext, type RefObject, use } from 'react';
import type { ViewInstance } from 'react-native';

export type SheetPresentationValue = {
  height: number;
  registerChild: () => () => void;
  returnFocusRef: RefObject<ViewInstance | null>;
};

export const SheetPresentationContext = createContext<SheetPresentationValue | null>(null);
export const InsideBottomSheetContext = createContext(false);

/** Internal hook so sheet-embedded backdrop targets match BottomSheet's surface tokens. */
export function useIsInsideBottomSheet(): boolean {
  return use(InsideBottomSheetContext);
}
