import { useAlert } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { usePreventRemove } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { HeaderToolbarAction } from '@/frontend/appShell/header';
import { useProviderModelPull } from '@/frontend/data/providers/useProviderModelPull';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';

import { useProviderModelPullSelection } from '../../models/hooks/useProviderModelPullSelection';
import type { ProviderModelPullPreview } from '../../models/utils/providerModelPullPreview';

const EMPTY_PULL_PREVIEW: ProviderModelPullPreview = { added: [], missing: [] };

export function useProviderInlineModelSync({
  initialOpen = false,
  onApplied,
  onExit,
  providerId,
}: {
  initialOpen?: boolean;
  onApplied?: () => Promise<void> | void;
  onExit: () => void;
  providerId: string;
}) {
  const { t } = useTranslation();
  const { alert } = useAlert();
  const [isSyncMode, setIsSyncMode] = useState(initialOpen);
  const [hasClosedSync, setHasClosedSync] = useState(false);
  const { run: runApply, getState: getApplyState } = useAsyncAction({ mode: 'drop' });
  const {
    applyModelChange,
    cancelPull,
    isPreviewLoading,
    loadSyncPreview,
    preview,
    syncLoadResult,
  } = useProviderModelPull({ providerId, preload: isSyncMode && !hasClosedSync });
  const { applySelection, isApplying, selectedIds, toggleAll, toggleModel } =
    useProviderModelPullSelection({ applyModelChange, preview: preview ?? EMPTY_PULL_PREVIEW });

  function open() {
    // The detail screen stays mounted. On re-entry, reset the old preview and result
    // in the tap handler so the list and toolbar cannot show a previous pull.
    if (hasClosedSync) loadSyncPreview();
    setIsSyncMode(true);
  }

  function finish() {
    cancelPull();
    onExit();
    setIsSyncMode(false);
    setHasClosedSync(true);
  }

  function close() {
    if (getApplyState().status === 'running') return;
    finish();
  }

  usePreventRemove(isSyncMode, close);

  const selectedMissingCount =
    preview?.missing.filter((model) => selectedIds.has(model.id)).length ?? 0;
  const applyLabel = selectedIds.size
    ? t('settings.provider.models.pullApplySelected', { count: selectedIds.size })
    : t('settings.provider.models.pullApply');

  async function apply() {
    const outcome = await runApply(() => applySelection());
    if (outcome.status === 'completed' && outcome.value) {
      await onApplied?.();
      haptics.success();
      finish();
    }
  }

  function requestApply() {
    if (!selectedIds.size || getApplyState().status === 'running') return;
    if (selectedMissingCount === 0) {
      void apply();
      return;
    }
    alert.confirm({
      confirmLabel: applyLabel,
      description: t('settings.provider.models.syncRemoveMessage', { count: selectedMissingCount }),
      onConfirm: apply,
      title: t('settings.provider.models.syncRemoveTitle'),
    });
  }

  const applyAction: HeaderToolbarAction | undefined = preview
    ? {
        accessibilityLabel: applyLabel,
        disabled: selectedIds.size === 0 || isApplying,
        key: 'apply-model-changes',
        label: isApplying ? t('common.saving') : applyLabel,
        onPress: requestApply,
        type: 'label',
      }
    : undefined;

  return {
    applyAction,
    close,
    isApplying,
    isPreviewLoading,
    isSyncMode,
    loadSyncPreview,
    open,
    preview,
    selectedIds,
    syncLoadResult,
    toggleAll,
    toggleModel,
  };
}
