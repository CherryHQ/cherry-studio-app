import { useCallback, useLayoutEffect, useState } from 'react';

import { selectCloudSubscriptionSummary } from '@/frontend/appShell/cloud/cloudSubscriptionSummary';
import {
  ModelPickerDrawer,
  type ModelTypeFilter,
  useModelPickerData,
} from '@/frontend/components/ModelPicker';
import { useModelChoice } from '@/frontend/components/Policy';
import { useCloud } from '@/frontend/hooks/useCloud';
import { CLOUD_PROVIDER_ID, getAvailableCloudSubscriptionModelIds } from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';
import { UNIQUE_MODEL_ID_SEPARATOR, type UniqueModelId } from '@/shared/data/types/model';

import type { ChatSubscriptionModelSource } from '../../../chatSubscriptionRecovery';

/** Shares the ordinary composer model mutation with the transcript's recovery actions. */
export function ChatSubscriptionModelPicker({
  source,
  agentId,
  sessionId,
  modelId,
  replyModels,
  modelType,
  onSelect,
}: {
  source: ChatSubscriptionModelSource;
  agentId: string;
  sessionId?: string;
  modelId: UniqueModelId | null;
  replyModels?: readonly UniqueModelId[] | null;
  modelType: ModelTypeFilter;
  onSelect: (modelId: UniqueModelId) => void;
}) {
  const scope = sessionId ?? agentId;
  const [openScope, setOpenScope] = useState<string>();
  const { allowedModelIds, isLocked } = useModelChoice();
  const isEnterprise = isEnterpriseProfile();
  // Recovery must track account changes even when the composer skips the full catalog.
  const { state: cloudState } = useCloud({ enabled: !isEnterprise && !isLocked });
  const availableIds = getAvailableCloudSubscriptionModelIds(cloudState, 'agent');
  const canChoose = !isEnterprise && !isLocked && availableIds.size > 0;
  const { modelItems } = useModelPickerData({
    enabled: canChoose,
    providerId: CLOUD_PROVIDER_ID,
    modelType,
  });
  const canSwitch =
    canChoose &&
    modelItems.some(
      (item) =>
        item.model.providerId === CLOUD_PROVIDER_ID &&
        availableIds.has(item.model.modelId) &&
        (allowedModelIds?.has(item.modelId) ?? true),
    );
  const planName = canSwitch
    ? selectCloudSubscriptionSummary(cloudState, { isEnterprise, includeModels: false }).activePlan
        ?.display_name
    : undefined;

  const cloudPrefix = CLOUD_PROVIDER_ID + UNIQUE_MODEL_ID_SEPARATOR;
  const activeModelIds = replyModels?.length ? replyModels : modelId ? [modelId] : [];
  const effectiveModelId =
    activeModelIds.length === 1
      ? activeModelIds[0]!
      : (activeModelIds.find((id) => !id.startsWith(cloudPrefix)) ?? activeModelIds[0] ?? null);
  const isUsingSubscriptionModel =
    activeModelIds.length > 0 &&
    activeModelIds.every(
      (id) => id.startsWith(cloudPrefix) && availableIds.has(id.slice(cloudPrefix.length)),
    );

  const open = useCallback(() => setOpenScope(scope), [scope]);
  useLayoutEffect(() => () => source.set(undefined), [source]);
  useLayoutEffect(() => {
    source.set(
      canSwitch
        ? { sessionId, modelId: effectiveModelId, isUsingSubscriptionModel, planName, open }
        : undefined,
    );
  }, [canSwitch, effectiveModelId, isUsingSubscriptionModel, open, planName, sessionId, source]);

  if (openScope !== undefined && (openScope !== scope || !canSwitch)) setOpenScope(undefined);
  return (
    <ModelPickerDrawer
      cloudSubscriptionOnly
      modelType={modelType}
      onClose={() => setOpenScope(undefined)}
      onSelect={(item) => {
        setOpenScope(undefined);
        onSelect(item.modelId);
      }}
      open={canSwitch && openScope === scope}
      selectedModelId={modelId}
      variant="chat"
    />
  );
}
