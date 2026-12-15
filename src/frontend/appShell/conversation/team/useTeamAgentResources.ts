import {
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import type {
  TeamAgentDetail,
  TeamAgentModule,
  TeamSubmission,
} from '@/shared/contracts/teamAgent';

/** Refreshes the Team Agent directory when the active enterprise context changes. */
export function useTeamDirectorySync(
  module: TeamAgentModule,
  contextKey: string | undefined,
): void {
  useEffect(() => {
    if (contextKey !== undefined) void module.refresh().catch(() => {});
  }, [module, contextKey]);
}

/** Reads an optional portrait data URL for the active Team Agent, aborting stale reads. */
export function useTeamAgentPortrait(
  module: TeamAgentModule,
  agentId: string | undefined,
  portraitKey?: string | null,
  existingUri?: string,
): string | undefined {
  const [portraitResult, setPortraitResult] = useState<{ key: string; uri?: string }>();
  const requestKey = JSON.stringify([agentId, portraitKey === undefined ? false : portraitKey]);
  useEffect(() => {
    if (!agentId || portraitKey === null || existingUri) return;
    const controller = new AbortController();
    void module
      .readPortrait(agentId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setPortraitResult({ key: requestKey, uri: value });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [module, agentId, portraitKey, existingUri, requestKey]);
  return existingUri ?? (portraitResult?.key === requestKey ? portraitResult.uri : undefined);
}

/** Loads readonly Team Agent model, skill, and MCP details with retry support. */
export function useTeamAgentDetail(
  module: TeamAgentModule,
  agentId: string,
): { detail?: TeamAgentDetail; error: boolean; retry: () => void } {
  const [result, setResult] = useState<{
    key: string;
    detail?: TeamAgentDetail;
    error?: boolean;
  }>();
  const [attempt, setAttempt] = useState(0);
  const requestKey = JSON.stringify([agentId, attempt]);
  useEffect(() => {
    const lifetime = new AbortController();
    void module.readDetail(agentId, lifetime.signal).then(
      (detail) => {
        if (!lifetime.signal.aborted) setResult({ key: requestKey, detail });
      },
      () => {
        if (!lifetime.signal.aborted) setResult({ key: requestKey, error: true });
      },
    );
    return () => lifetime.abort();
  }, [module, agentId, requestKey]);
  const current = result?.key === requestKey ? result : undefined;
  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return {
    detail: current?.detail,
    error: Boolean(current?.error),
    retry,
  };
}

function stripRestoredDraft(current: string, input: string): string {
  const expected = input.trim();
  if (!expected) return current;
  if (current.trim() === expected) return '';
  if (current.startsWith(`${input}\n`)) return current.slice(input.length + 1);
  if (current.startsWith(`${expected}\n`)) return current.slice(expected.length + 1);
  const newline = current.indexOf('\n');
  if (newline >= 0 && current.slice(0, newline).trim() === expected) {
    return current.slice(newline + 1);
  }
  return current;
}

/** Synchronizes the in-memory Team draft buffer and tracks mount lifetime for submissions. */
export function useTeamComposerDraft({
  module,
  draftKey,
  draft,
  setDraft,
  accepted,
  hasUnknown = false,
}: {
  module: TeamAgentModule;
  draftKey: string;
  draft: string;
  setDraft: (next: SetStateAction<string>) => void;
  accepted?: TeamSubmission;
  hasUnknown?: boolean;
}): RefObject<boolean> {
  const lifetime = useRef(false);
  const previousDraftKey = useRef(draftKey);
  const hadUnknown = useRef(hasUnknown);
  const draftSyncedFromModule = useRef(false);
  useEffect(() => {
    lifetime.current = true;
    return () => {
      lifetime.current = false;
    };
  }, []);
  useEffect(() => {
    const previous = previousDraftKey.current;
    previousDraftKey.current = draftKey;
    if (previous !== draftKey && draft && module.readDraft(previous) === draft) {
      module.writeDraft(previous, '');
    }
    module.writeDraft(draftKey, draft);
  }, [module, draftKey, draft]);
  useEffect(() => {
    if (!module.subscribeDraft) return;
    return module.subscribeDraft(draftKey, () => {
      const next = module.readDraft(draftKey);
      draftSyncedFromModule.current = true;
      setDraft((current) => (current === next ? current : next));
    });
  }, [module, draftKey, setDraft]);
  useEffect(() => {
    if (hasUnknown) {
      hadUnknown.current = true;
      draftSyncedFromModule.current = false;
      return;
    }
    if (accepted && hadUnknown.current) {
      hadUnknown.current = false;
      const alreadySynced = draftSyncedFromModule.current;
      draftSyncedFromModule.current = false;
      if (!alreadySynced) {
        setDraft((current) => stripRestoredDraft(current, accepted.input));
      }
    }
  }, [accepted, hasUnknown, setDraft]);
  return lifetime;
}
