import { useAlert } from '@cherrystudio/ui/components';
import { useState } from 'react';

import { useComposerActions, useComposerDraftSelector } from '@/frontend/components/Composer';
import { useI18n } from '@/frontend/i18n';
import type { UniqueModelId } from '@/shared/data/types/model';

import type { StudioAsset } from '../utils/assets';
import { addReference } from '../utils/idea';
import type { PromptProposal } from './useVideoPlanner';

export function useStudioDialogue(initial?: StudioAsset) {
  const { t } = useI18n();
  const { alert } = useAlert();
  const { editDraft } = useComposerActions();
  const hasText = useComposerDraftSelector((text) => !!text.trim());
  const [assets, setAssets] = useState<StudioAsset[]>(() => (initial ? [initial] : []));
  const [assistant, setAssistant] = useState(false);
  const [modelId, setModelId] = useState<UniqueModelId>();
  const [proposal, setProposal] = useState<PromptProposal>();
  function attach(files: StudioAsset[]) {
    const next = files.reduce(addReference, assets);
    if (next.length < new Set([...assets, ...files].map((item) => item.fileId)).size) {
      alert.confirm({
        title: t('videoStudio.replace'),
        description: t('videoStudio.singleSource'),
        confirmLabel: t('videoStudio.replace'),
        onConfirm: () => setAssets(next),
      });
    } else setAssets(next);
  }
  function clear() {
    setAssets([]);
    setProposal(undefined);
    editDraft('');
  }
  return {
    assets,
    attach,
    remove: (id: string) => setAssets((items) => items.filter((item) => item.fileId !== id)),
    proposal,
    setProposal,
    assistant,
    setAssistant,
    modelId,
    setModelId,
    hasUnsent: hasText || !!proposal || assets.length > 0,
    clear,
  };
}
