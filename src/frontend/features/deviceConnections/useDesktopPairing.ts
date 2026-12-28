import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { isMissingPairingConnection } from '@/frontend/appShell/devicePairing';
import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { DesktopPairingProgress } from '@/shared/contracts/desktopConnections';
import type { PairDesktopConnectionDto } from '@/shared/data/api/schemas/desktopConnections';
import type { DesktopConnection } from '@/shared/data/types/desktopConnection';

function isSameInvitation(
  left: PairDesktopConnectionDto | null,
  right: PairDesktopConnectionDto | null,
): boolean {
  if (!left || !right) return false;
  return (
    left === right ||
    (left.invitationId === right.invitationId && left.desktopIdentity === right.desktopIdentity)
  );
}

export function useDesktopPairing(input: PairDesktopConnectionDto | null) {
  const { run, cancel } = useAsyncAction({ mode: 'replace' });
  const connections = useBackendModule('desktopConnections');
  const [progress, setProgress] = useState<DesktopPairingProgress[]>([]);
  const [connection, setConnection] = useState<DesktopConnection>();
  const [error, setError] = useState<unknown>();
  const completedInputRef = useRef<PairDesktopConnectionDto | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (!input || isSameInvitation(completedInputRef.current, input)) return;
      setProgress([]);
      setConnection(undefined);
      setError(undefined);
      void run(async ({ signal, isCurrent }) => {
        try {
          const result = await connections.pair(input, signal, (next) => {
            if (isCurrent()) setProgress((previous) => [...previous, next]);
          });
          if (isCurrent()) {
            completedInputRef.current = input;
            setConnection(result);
          }
        } catch (failure) {
          if (isCurrent()) setError(failure);
        }
      });
      return cancel;
    }, [connections, input, run, cancel]),
  );

  const repairConnectionId = isMissingPairingConnection(error) ? undefined : input?.connectionId;
  return { connection, error, progress, repairConnectionId };
}
