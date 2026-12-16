import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Keyboard } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { BottomSheetProps, BottomSheetSize } from '../bottom-sheet';

const sizes = ['medium', 'full'] as const;

export type SearchablePickerSheetProps = {
  open: boolean;
  title?: string;
  onClose(): void;
  onReset(): void;
  headerAction?: ReactNode;
  footer?: ReactNode;
  testID?: string;
  children(actions: {
    bottomInset: number;
    expand(): void;
    close(): void;
    closeForNavigation(): void;
  }): ReactNode;
};

/** Keep the expanded content visible during dismissal. An interrupted close starts a fresh search. */
export function useSearchablePickerSheet({
  open,
  title,
  onClose,
  onReset,
  headerAction,
  footer,
  testID,
  children,
}: SearchablePickerSheetProps): BottomSheetProps | null {
  // The sheet renders through a portal. Measure at its origin, before crossing that boundary.
  const { bottom } = useSafeAreaInsets();
  const [mounted, setMounted] = useState(open);
  const [size, setSize] = useState<BottomSheetSize>('medium');
  const [previousOpen, setPreviousOpen] = useState(open);
  const closing = useRef(false);
  if (open !== previousOpen) {
    setPreviousOpen(open);
    if (open) {
      setSize('medium');
      setMounted(true);
    }
  }

  useLayoutEffect(() => {
    const interrupted = open && closing.current;
    closing.current = !open && mounted;
    if (interrupted) onReset();
  }, [mounted, open, onReset]);

  const reset = useCallback(() => {
    setMounted(false);
    setSize('medium');
    onReset();
  }, [onReset]);

  const expand = useCallback(() => setSize('full'), []);
  const closeForNavigation = useCallback(() => {
    // Interactive dismissal has settled. Navigation also needs the old sheet unmounted immediately.
    Keyboard.dismiss();
    reset();
    onClose();
  }, [onClose, reset]);

  if (!mounted) return null;
  return {
    avoidKeyboard: true,
    bodyInset: 'none',
    children: children({ bottomInset: bottom, expand, close: onClose, closeForNavigation }),
    footer,
    headerAction,
    onClose: closeForNavigation,
    onClosed: () => {
      if (!open && closing.current) {
        closing.current = false;
        reset();
      }
    },
    onSizeChange: setSize,
    open,
    presentation: 'default',
    size,
    sizes,
    testID,
    title,
  };
}
