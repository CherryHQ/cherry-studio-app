import { CompactList } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { type AccessibilityProps, type ViewProps } from 'react-native';

import { ModelAvatar } from '@/frontend/components/Avatar';
import type { ModelBadgeSource } from '@/frontend/components/ModelPicker/badges';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

import { getProviderModelBadges, type ProviderModelBadge } from '../utils/providerModelBadges';
import {
  type ProviderModelIdDisplay,
  resolveDisplayedProviderModelId,
} from '../utils/providerModelIdentifier';
import { ProviderModelBadge as ProviderModelBadgeChip } from './ProviderModelBadge';

export type ProviderModelRowVariant = 'management' | 'synchronization';

const providerModelBadgeLabelKeys = {
  free: 'models.capability.free',
  vision: 'models.capability.imageRecognition',
} as const satisfies Record<ProviderModelBadge, string>;

/** Management shows all traits. Synchronization exposes only the free marker. */
export function ProviderModelRow({
  children,
  model,
  modelIdDisplay = 'hidden',
  isCloudFree,
  endMark,
  onPress,
  disabled = false,
  accessibilityHint,
  statusLabel,
  accessibilityActions,
  onAccessibilityAction,
  provider,
  selection,
  tone = 'default',
  variant,
}: {
  /** The row's trailing action. */
  children?: ReactNode;
  model: ModelBadgeSource & Pick<Model, 'id'>;
  /** Controls whether the technical model ID appears on the second line. Defaults to `hidden`. */
  modelIdDisplay?: ProviderModelIdDisplay;
  isCloudFree?: boolean;
  /** Inert mark inside the row's press target. */
  endMark?: { content: ReactNode; label?: string };
  onPress?: () => void;
  disabled?: boolean;
  accessibilityHint?: string;
  statusLabel?: string;
  accessibilityActions?: AccessibilityProps['accessibilityActions'];
  onAccessibilityAction?: ViewProps['onAccessibilityAction'];
  provider: Provider | undefined;
  /**
   * Given only while the list is selecting. The row then draws a checkbox and
   * becomes the control that ticks it — nothing else on it is tappable.
   */
  selection?: {
    isDisabled?: boolean;
    isSelected: boolean;
    onToggle: () => void;
  };
  /** `struck` reads as "on its way out", the way the pull screen marks a model absent from the latest response. */
  tone?: 'default' | 'struck';
  /** Synchronization keeps the free marker visible while omitting other model traits. */
  variant: ProviderModelRowVariant;
}) {
  const { t } = useTranslation();
  const badges = getProviderModelBadges(model, isCloudFree).filter(
    (badge) => variant === 'management' || badge === 'free',
  );
  const displayedModelId = resolveDisplayedProviderModelId(model, modelIdDisplay);
  const accessibilityDetails = badges.map((badge) => t(providerModelBadgeLabelKeys[badge]));
  const accessibilityLabel = [
    model.name,
    displayedModelId,
    statusLabel,
    ...accessibilityDetails,
    endMark?.label,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <CompactList.Row
      accessibilityActions={accessibilityActions}
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel}
      avatar={<ModelAvatar model={model} provider={provider} />}
      badges={
        badges.length
          ? badges.map((badge) => (
              <ProviderModelBadgeChip badge={badge} key={`${model.id}:${badge}`} />
            ))
          : null
      }
      disabled={disabled}
      endMark={endMark?.content}
      identifier={displayedModelId}
      label={model.name}
      onAccessibilityAction={onAccessibilityAction}
      onPress={onPress}
      selection={
        selection
          ? { ...selection, recyclingKey: model.id ?? `${model.providerId}:${model.modelId}` }
          : undefined
      }
      statusLabel={statusLabel}
      struck={tone === 'struck'}
    >
      {children}
    </CompactList.Row>
  );
}
