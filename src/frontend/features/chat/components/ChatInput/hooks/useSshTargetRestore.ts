import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import type { FocusSource } from '@/frontend/appShell/navigation/chat';
import { useBackendModule } from '@/frontend/data';
import { SshError, type SshProfile, type SshReference } from '@/shared/data/types/ssh';

type Decision = 'restore' | 'forget' | 'cancel';
type RestorePrompt = {
  profile: SshProfile;
  canForget: boolean;
  decide: (decision: Decision) => void;
};

const cancelled = () =>
  Object.assign(new Error('SSH target confirmation cancelled'), { name: 'AbortError' });

export function useSshTargetRestore(
  sessionId: string | undefined,
  enabled: boolean,
  focusSource: FocusSource | boolean = true,
) {
  const ssh = useBackendModule('ssh');
  const lifetime = useRef<{
    controller: AbortController;
    focusSource: FocusSource | boolean;
    sessionId: string;
    ssh: typeof ssh;
  }>(undefined);
  const [prompt, setPrompt] = useState<RestorePrompt>();

  useLayoutEffect(() => {
    if (!sessionId || !enabled) return;
    const abort = () => {
      const active = lifetime.current;
      lifetime.current = undefined;
      active?.controller.abort(cancelled());
    };
    const syncFocus = () => {
      if (!(typeof focusSource === 'boolean' ? focusSource : focusSource.get())) {
        abort();
      } else {
        lifetime.current ??= { controller: new AbortController(), focusSource, sessionId, ssh };
      }
    };
    const unsubscribe =
      typeof focusSource === 'boolean' ? undefined : focusSource.subscribe(syncFocus);
    syncFocus();
    return () => {
      unsubscribe?.();
      abort();
    };
  }, [enabled, focusSource, sessionId, ssh]);

  const prepare = useCallback(
    (mentions: readonly SshReference[]) => {
      if (!sessionId || !enabled) return;
      const scope = lifetime.current;
      if (
        !scope ||
        scope.sessionId !== sessionId ||
        scope.ssh !== ssh ||
        scope.focusSource !== focusSource
      )
        throw cancelled();
      const { signal } = scope.controller;
      if (ssh.getTarget(sessionId)) return { signal };
      const ready = ssh.getRememberedTarget(sessionId).then(async (profile) => {
        signal.throwIfAborted();
        if (!profile) return;
        if (mentions.some(({ id, revision }) => id !== profile.id || revision !== profile.revision))
          throw new SshError('changed');

        const { promise, resolve } = Promise.withResolvers<Decision>();
        const cancel = () => resolve('cancel');
        const request = { profile, canForget: mentions.length === 0, decide: resolve };
        signal.addEventListener('abort', cancel, { once: true });
        setPrompt(request);
        const decision = await promise;
        signal.removeEventListener('abort', cancel);
        setPrompt((current) => (current === request ? undefined : current));
        if (decision === 'cancel') throw cancelled();
        signal.throwIfAborted();
        await ssh.decideRememberedTarget(sessionId, profile, decision);
      });
      return { signal, ready };
    },
    [enabled, focusSource, sessionId, ssh],
  );

  return { prepare, prompt };
}
