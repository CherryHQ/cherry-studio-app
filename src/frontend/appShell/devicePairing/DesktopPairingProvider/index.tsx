import {
  createContext,
  type PropsWithChildren,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';

import type { PairDesktopConnectionDto } from '@/shared/data/api/schemas/desktopConnections';

const PairingInputContext = createContext<{
  input: PairDesktopConnectionDto | null;
  consume: (input: PairDesktopConnectionDto) => void;
  setInput: (input: PairDesktopConnectionDto | null) => void;
} | null>(null);

export function DesktopPairingProvider({ children }: PropsWithChildren) {
  const [input, setInput] = useState<PairDesktopConnectionDto | null>(null);
  const consume = useCallback((claimed: PairDesktopConnectionDto) => {
    setInput((current) => (current === claimed ? null : current));
  }, []);
  const value = useMemo(() => ({ input, consume, setInput }), [consume, input]);
  return <PairingInputContext value={value}>{children}</PairingInputContext>;
}

export function useDesktopPairingInput() {
  const context = use(PairingInputContext);
  if (!context) throw new Error('DesktopPairingProvider is required');
  return context;
}

/** Takes the invitation for this route without clearing a newer scan. */
export function usePendingDesktopInvitation() {
  const { input: pending, consume } = useDesktopPairingInput();
  const [input] = useState(pending);
  useEffect(() => {
    if (input) consume(input);
  }, [consume, input]);
  return input;
}
