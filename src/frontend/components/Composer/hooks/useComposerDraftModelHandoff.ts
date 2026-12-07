import { useCallback, useEffect, useRef } from 'react';

import type { UniqueModelId } from '@/shared/data/types/model';

type DraftSelection = { agentId: string; modelId: UniqueModelId };

/** Preserves the first send's model snapshot and forwards later edits to its new session. */
export function useComposerDraftModelHandoff<TInput, TResult>({
  agentId,
  sessionId,
  selection,
  send,
  isAvailable,
  saveSelection,
}: {
  agentId?: string;
  sessionId?: string;
  selection?: DraftSelection;
  send: (input: TInput) => Promise<TResult>;
  isAvailable: (modelId: UniqueModelId) => boolean;
  saveSelection: (modelId: UniqueModelId) => void;
}) {
  const submitted = useRef<{ agentId: string; selection: DraftSelection | undefined }>(undefined);
  useEffect(() => {
    const previous = submitted.current;
    if (!sessionId || !previous) return;
    submitted.current = undefined;
    if (
      selection &&
      selection.agentId === previous.agentId &&
      selection.agentId === agentId &&
      selection !== previous.selection &&
      isAvailable(selection.modelId)
    ) {
      saveSelection(selection.modelId);
    }
  }, [agentId, isAvailable, saveSelection, selection, sessionId]);
  return useCallback(
    async (input: TInput) => {
      if (sessionId || !agentId) return send(input);
      const snapshot = { agentId, selection };
      submitted.current = snapshot;
      try {
        return await send(input);
      } catch (error) {
        if (submitted.current === snapshot) submitted.current = undefined;
        throw error;
      }
    },
    [agentId, selection, send, sessionId],
  );
}
