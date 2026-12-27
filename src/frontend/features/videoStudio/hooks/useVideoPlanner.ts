import { useAlert, useToast } from '@cherrystudio/ui/components';
import { useState } from 'react';

import { useSelectedModelItem } from '@/frontend/components/ModelPicker';
import { useBackendModule, usePreference } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n } from '@/frontend/i18n';
import type { UniqueModelId } from '@/shared/data/types/model';

export type PromptProposal = { idea: string; prompt: string };

/** Both composer and editor obtain separate consent for a text-only planning request. */
export function useVideoPlanner(enabled: boolean, modelId?: UniqueModelId) {
  const { t, locale } = useI18n();
  const { alert } = useAlert();
  const { toast } = useToast();
  const planner = useBackendModule('videoPlanning');
  const [preferred] = usePreference('agent.default_model_id');
  const { item } = useSelectedModelItem({
    modelId: modelId ?? preferred,
    purpose: 'videoPlanning',
    enabled,
  });
  const [open, setOpen] = useState(false);
  const action = useAsyncAction({ mode: 'drop' });
  const provider = item
    ? [item.provider.name, item.model.name].join(' · ')
    : t('modelPicker.title');
  function plan(idea: string, onResult: (proposal: PromptProposal) => void) {
    if (!enabled || !idea) return;
    if (!item) return setOpen(true);
    alert.confirm({
      title: t('videoStudio.plan'),
      description: [provider, t('videoStudio.planningCost'), idea].join('\n\n'),
      confirmLabel: t('videoStudio.plan'),
      onConfirm: async () => {
        const result = await action.run(({ signal }) =>
          planner.plan({ idea, modelId: item.modelId, language: locale }, signal),
        );
        if (result.status === 'completed') onResult({ idea, prompt: result.value });
        else if (result.status === 'failed')
          toast.show({ label: t('videoStudio.planError'), variant: 'danger' });
      },
    });
  }
  return {
    item,
    open,
    setOpen,
    provider,
    plan,
    isRunning: action.isRunning,
    cancel: action.cancel,
  };
}
