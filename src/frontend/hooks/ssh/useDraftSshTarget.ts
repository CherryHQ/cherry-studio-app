import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

import type { SshModule } from '@/shared/contracts/ssh';

/** The opening draft and its first send share any in-flight verification. */
export function useDraftSshTarget(
  ssh: SshModule,
  draftId: string | undefined,
  agentId: string | undefined,
  focused: boolean,
) {
  const lifetime = useRef<{
    agentId: string;
    draftId: string;
    controller: AbortController;
    pending?: Promise<void>;
  }>(undefined);

  useLayoutEffect(() => {
    if (!draftId || !agentId) return;
    const scope = { agentId, draftId, controller: new AbortController() };
    lifetime.current = scope;
    return () => {
      lifetime.current = undefined;
      scope.controller.abort();
    };
  }, [agentId, draftId, ssh]);

  useLayoutEffect(() => {
    if (!draftId) return;
    return () => {
      void ssh.releaseDraftTarget(draftId).catch(() => {});
    };
  }, [draftId, ssh]);

  const prepare = useCallback(() => {
    if (!draftId || !agentId) return;
    const scope = lifetime.current;
    if (scope?.draftId !== draftId || scope.agentId !== agentId)
      throw new DOMException('Draft closed', 'AbortError');
    scope.pending ??= ssh
      .prepareDefaultDraftTarget(draftId, agentId, scope.controller.signal)
      .finally(() => {
        scope.pending = undefined;
      });
    return scope.pending;
  }, [agentId, draftId, ssh]);

  useEffect(() => {
    if (focused) void prepare()?.catch(() => {});
  }, [focused, prepare]);

  return prepare;
}
