import { createContext, type ReactNode, use, useRef } from 'react';
import { ScrollView, type ViewInstance } from 'react-native';

import type { BottomSheetProps } from '../bottom-sheet';

const InitialFocusContext = createContext<BottomSheetProps['initialFocusRef']>(undefined);

export function useOptionFocus(index: number) {
  const initialFocusRef = use(InitialFocusContext);
  return index === 0 ? initialFocusRef : undefined;
}

export type OverlayPickerSheetProps = Pick<
  BottomSheetProps,
  | 'active'
  | 'children'
  | 'footer'
  | 'onClose'
  | 'onClosed'
  | 'open'
  | 'returnFocusRef'
  | 'testID'
  | 'title'
> & { size?: 'full' };

export function useOverlayPickerSheet({
  children,
  size,
  ...sheet
}: OverlayPickerSheetProps): BottomSheetProps {
  const initialFocusRef = useRef<ViewInstance>(null);
  return {
    ...sheet,
    ...(size ? { size } : { sizes: ['large', 'full'] as const }),
    initialFocusRef,
    presentation: 'overlay',
    children: (
      <OverlayList>
        <InitialFocusContext value={initialFocusRef}>{children}</InitialFocusContext>
      </OverlayList>
    ),
  };
}

export function OverlayList({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      className="min-h-0 flex-1"
      contentContainerClassName="gap-1 px-5 py-2"
      keyboardDismissMode="none"
      keyboardShouldPersistTaps="always"
    >
      {children}
    </ScrollView>
  );
}
