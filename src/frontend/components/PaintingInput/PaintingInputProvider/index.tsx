import type { ImageGenerationMode } from '@cherrystudio/provider-registry';
import { createContext, type PropsWithChildren, use, useCallback, useMemo, useState } from 'react';

import { useComposerAttachments, useComposerDraftSelector } from '@/frontend/components/Composer';
import type { UniqueModelId } from '@/shared/data/types/model';
import type { ImageParamDraft } from '@/shared/utils/imageGenerationParams';

import {
  selectHasDraft,
  usePaintingReference,
  type PaintingInputResult,
} from '../usePaintingReference';

type ParameterDraft = { modelId: string; values: ImageParamDraft };
type PaintingInputContextValue = {
  reference: ReturnType<typeof usePaintingReference>;
  parameterDrafts: Readonly<Record<string, ParameterDraft>>;
  lastParameterDraft: ParameterDraft | undefined;
  applyParameterDraft(
    modelId: UniqueModelId,
    mode: ImageGenerationMode,
    values: ImageParamDraft,
  ): void;
  setParameterDraft(key: string, draft: ParameterDraft): void;
  updateParameterDraft(
    key: string,
    modelId: string,
    initialDraft: ImageParamDraft,
    updater: (current: ImageParamDraft) => ImageParamDraft,
  ): void;
  localModelId: UniqueModelId | undefined;
  selectLocalModel: (modelId: UniqueModelId) => void;
  explicitMode: 'upscale' | undefined;
  setExplicitMode: (mode: 'upscale' | undefined) => void;
  isSettingsOpen: boolean;
  setIsSettingsOpen: (open: boolean) => void;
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
  const attachments = useComposerAttachments();
  const hasDraft = useComposerDraftSelector(selectHasDraft);
  const reference = usePaintingReference(result, hasDraft, attachments, adoptSubmittedReference);
  const [localModelId, selectLocalModel] = useState<UniqueModelId>();
  const [explicitMode, setExplicitMode] = useState<'upscale' | undefined>(undefined);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [parameters, setParameters] = useState<{
    drafts: Record<string, ParameterDraft>;
    last: ParameterDraft | undefined;
  }>({ drafts: {}, last: undefined });
  const setParameterDraft = useCallback((key: string, draft: ParameterDraft) => {
    setParameters((current) => {
      if (current.drafts[key]?.values === draft.values && current.last === current.drafts[key])
        return current;
      return { drafts: { ...current.drafts, [key]: draft }, last: draft };
    });
  }, []);
  const updateParameterDraft = useCallback(
    (
      key: string,
      modelId: string,
      initialDraft: ImageParamDraft,
      updater: (current: ImageParamDraft) => ImageParamDraft,
    ) => {
      setParameters((current) => {
        const previous = current.drafts[key];
        const values = updater(previous?.values ?? initialDraft);
        if (previous?.values === values && current.last === previous) return current;
        const draft = { modelId, values };
        return { drafts: { ...current.drafts, [key]: draft }, last: draft };
      });
    },
    [],
  );
  const applyParameterDraft = useCallback(
    (modelId: UniqueModelId, mode: ImageGenerationMode, values: ImageParamDraft) => {
      const key = JSON.stringify([modelId, mode]);
      setParameterDraft(key, { modelId, values });
    },
    [setParameterDraft],
  );
  const value = useMemo<PaintingInputContextValue>(
    () => ({
      reference,
      parameterDrafts: parameters.drafts,
      lastParameterDraft: parameters.last,
      applyParameterDraft,
      setParameterDraft,
      updateParameterDraft,
      localModelId,
      selectLocalModel,
      explicitMode,
      setExplicitMode,
      isSettingsOpen,
      setIsSettingsOpen,
    }),
    [
      applyParameterDraft,
      explicitMode,
      isSettingsOpen,
      parameters,
      reference,
      setParameterDraft,
      updateParameterDraft,
      localModelId,
    ],
  );
  return <PaintingInputContext value={value}>{children}</PaintingInputContext>;
}

export function usePaintingInputSession() {
  const context = use(PaintingInputContext);
  if (!context) throw new Error('PaintingInput requires PaintingInputProvider');
  return context;
}
