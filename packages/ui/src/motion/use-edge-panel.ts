import { useRef, useState } from 'react';
import { ReduceMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useLiveReducedMotion } from '../motion-preferences';
import { useCommittedCallback } from '../utils/use-committed-callback';
import { duration, easing } from './tokens';

const settle = {
  duration: duration.base,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;
const expand = {
  duration: duration.slow,
  easing: easing.overshoot,
  reduceMotion: ReduceMotion.Never,
} as const;

/** Release input on close. Retain panel contents until the matching exit completes, even across immediate reopens. */
export function useEdgePanel({
  entrance,
  onOpen,
  onClose,
  onExited,
}: {
  entrance: 'expand' | 'settle';
  onOpen: () => void;
  onClose?: () => void;
  onExited?: () => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [hasExited, setHasExited] = useState(true);
  const phase = useRef({ open: false, closeId: 0 });
  const motion = useSharedValue(0);
  const reducedMotion = useLiveReducedMotion();

  const open = useCommittedCallback(() => {
    if (phase.current.open) return;
    phase.current.open = true;
    onOpen();
    setHasExited(false);
    setIsOpen(true);
    motion.set(reducedMotion ? 1 : withTiming(1, entrance === 'expand' ? expand : settle));
  });
  const finishExit = useCommittedCallback((id: number) => {
    if (phase.current.open || phase.current.closeId !== id) return;
    setHasExited(true);
    onExited?.();
  });
  const close = useCommittedCallback(() => {
    if (!phase.current.open) return;
    phase.current.open = false;
    const id = ++phase.current.closeId;
    setIsOpen(false);
    onClose?.();
    if (reducedMotion) {
      motion.set(0);
      finishExit(id);
      return;
    }
    motion.set(
      withTiming(0, settle, (finished) => {
        if (finished) scheduleOnRN(finishExit, id);
      }),
    );
  });
  const isPresented = useCommittedCallback(() => phase.current.open);
  return { isOpen, hasExited, open, close, isPresented, motion, reducedMotion };
}
