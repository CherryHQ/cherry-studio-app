import * as Clipboard from 'expo-clipboard';
import { useRef, useState } from 'react';
import { AppState } from 'react-native';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { DesktopPairingQr } from '@/shared/data/api/schemas/desktopConnections';

import { parseDesktopPairingCode } from './parseDesktopPairingCode';

/** Camera scans and pasted invitations share one submission; an invalid scan never blocks paste. */
export function usePairingInvitationInput({
  canSubmit,
  onInvitation,
  onInvalidPaste,
}: {
  canSubmit: () => boolean;
  onInvitation: (invitation: DesktopPairingQr) => void;
  onInvalidPaste: () => void;
}) {
  const [submitted, setSubmitted] = useState(false);
  const [scanInvalid, setScanInvalid] = useState(false);
  const inFlight = useRef(false);
  const pasteAction = useAsyncAction({ mode: 'replace' });

  const submit = (invitation: DesktopPairingQr) => {
    if (!canSubmit() || inFlight.current) return;
    inFlight.current = true;
    setSubmitted(true);
    onInvitation(invitation);
  };

  // An invalid scan only pauses the camera until retry.
  const scan = (value: string) => {
    if (!canSubmit() || inFlight.current) return;
    const invitation = parseDesktopPairingCode(value);
    if (invitation) submit(invitation);
    else setScanInvalid(true);
  };

  const paste = async () => {
    await pasteAction.run(async ({ signal }) => {
      const invitation = parseDesktopPairingCode(await Clipboard.getStringAsync().catch(() => ''));
      if (signal.aborted) return;
      if (invitation) {
        // iOS's paste consent alert leaves the app inactive when the read resolves.
        await waitForAppActive(signal);
        if (signal.aborted) return;
        submit(invitation);
      } else {
        onInvalidPaste();
      }
    });
  };

  return { submitted, scanInvalid, scan, paste, retryScan: () => setScanInvalid(false) };
}

function waitForAppActive(signal: AbortSignal): Promise<void> {
  if (signal.aborted || AppState.currentState === 'active') {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      subscription.remove();
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') finish();
    });
    signal.addEventListener('abort', finish, { once: true });
    // Re-check after subscribing in case the state became active synchronously.
    if (AppState.currentState === 'active' || signal.aborted) {
      finish();
    }
  });
}
