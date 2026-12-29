import { useCallback, useState } from 'react';
import { Keyboard } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';

import { haptics } from '../../haptics';
import { useEdgePanel } from '../../motion/use-edge-panel';

/** Only a successful history jump commits the new reading indicator. */
export function useTurnDirectory(
  scrollProgress: SharedValue<number>,
  getCurrentTurnId?: () => string | undefined,
) {
  const [currentTurnId, setCurrentTurnId] = useState<string>();
  const { open, close, isOpen, hasExited, motion, isPresented } = useEdgePanel({
    entrance: 'expand',
    onOpen() {
      setCurrentTurnId(getCurrentTurnId?.());
      haptics.light();
      Keyboard.dismiss();
    },
  });
  const select = useCallback(
    async (targetProgress: number | undefined, jump: () => Promise<boolean>) => {
      if (!isPresented()) return;
      const previousProgress = scrollProgress.get();
      if (targetProgress !== undefined) scrollProgress.set(targetProgress);
      close();
      if (!(await jump())) scrollProgress.set(previousProgress);
    },
    [close, isPresented, scrollProgress],
  );
  return { isOpen, hasExited, open, close, motion, select, scrollProgress, currentTurnId };
}
