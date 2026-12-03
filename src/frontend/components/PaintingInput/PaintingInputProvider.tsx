import { createContext, type PropsWithChildren, use, useCallback, useMemo, useState } from 'react';

import {
  useComposerAttachments,
  useComposerDraftSelector,
  useComposerMeta,
} from '@/frontend/components/Composer';
import type { UniqueModelId } from '@/shared/data/types/model';
import type { ImageParamDraft } from '@/shared/utils/imageGenerationParams';

import { usePaintingReference, type PaintingInputResult } from './usePaintingReference';

type ParameterDraft = { modelId: string; values: ImageParamDraft };
type Parameters = {
  drafts: Readonly<Record<string, ParameterDraft>>;
  last: ParameterDraft | undefined;
};
const emptyParameters: Parameters = { drafts: {}, last: undefined };

type PaintingInputContextValue = {
  reference: ReturnType<typeof usePaintingReference>;
  parameterDrafts: Readonly<Record<string, ParameterDraft>>;
  lastParameterDraft: ParameterDraft | undefined;
  setParameterDraft(key: string, draft: ParameterDraft): void;
  localModelId: UniqueModelId | undefined;
  selectLocalModel: (modelId: UniqueModelId) => void;
};
const PaintingInputContext = createContext<PaintingInputContextValue | null>(null);

/** Stays mounted across text/image controls, under the owning Composer session. */
export function PaintingInputProvider({
  adoptSubmittedReference,
  children,
  result,
}: PropsWithChildren<{
  /** See `usePaintingReference`; callers that own the reference attachment pass false. */
  adoptSubmittedReference?: boolean;
  result?: PaintingInputResult;
}>) {
  const { sessionKey } = useComposerMeta();
  const attachments = useComposerAttachments();
  const hasDraft = useComposerDraftSelector((draft) => draft.length > 0);
  const reference = usePaintingReference(
    result,
    hasDraft,
    attachments,
    adoptSubmittedReference,
    sessionKey,
  );
  const scope = useMemo(() => ({ sessionKey }), [sessionKey]);
  const [model, setModel] = useState<{ scope: typeof scope; id: UniqueModelId }>();
  const localModelId = model?.scope === scope ? model.id : undefined;
  const selectLocalModel = useCallback(
    (id: UniqueModelId) =>
      setModel((current) =>
        current?.scope === scope && current.id === id ? current : { scope, id },
      ),
    [scope],
  );
  const [parameterState, setParameters] = useState<Parameters & { scope: typeof scope }>();
  const parameters = parameterState?.scope === scope ? parameterState : emptyParameters;
  const setParameterDraft = useCallback(
    (key: string, draft: ParameterDraft) => {
      setParameters((current) => {
        const { drafts, last } = current?.scope === scope ? current : emptyParameters;
        if (drafts[key]?.values === draft.values && last === drafts[key]) return current;
        return { scope, drafts: { ...drafts, [key]: draft }, last: draft };
      });
    },
    [scope],
  );
  const value = useMemo<PaintingInputContextValue>(
    () => ({
      reference,
      parameterDrafts: parameters.drafts,
      lastParameterDraft: parameters.last,
      setParameterDraft,
      localModelId,
      selectLocalModel,
    }),
    [parameters, reference, setParameterDraft, localModelId, selectLocalModel],
  );
  return <PaintingInputContext value={value}>{children}</PaintingInputContext>;
}

export function usePaintingInputSession() {
  const context = use(PaintingInputContext);
  if (!context) throw new Error('PaintingInput requires PaintingInputProvider');
  return context;
}
