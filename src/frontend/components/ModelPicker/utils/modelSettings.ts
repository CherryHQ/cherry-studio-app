import type { TextKey } from '@/frontend/i18n';
import type { PreferenceKeyType } from '@/shared/data/preference';
import type { UniqueModelId } from '@/shared/data/types/model';

export const MODEL_SETTING_KINDS = ['default', 'translate', 'painting', 'naming'] as const;

export type ModelSettingKind = (typeof MODEL_SETTING_KINDS)[number];

export const MODEL_SETTING_PREFERENCE_KEYS = {
  default: 'agent.default_model_id',
  naming: 'agent.session_naming.model_id',
  painting: 'feature.paintings.default_model_id',
  translate: 'feature.translate.model_id',
} as const satisfies Record<ModelSettingKind, PreferenceKeyType>;

export const MODEL_SETTING_KIND_TITLE_KEYS: Record<ModelSettingKind, TextKey> = {
  default: 'settings.model.default.title',
  naming: 'settings.model.naming.title',
  painting: 'settings.model.painting.title',
  translate: 'settings.model.translate.title',
};

export function getNextModelSelection(
  selectedModelId: string | null,
  optionId: UniqueModelId,
): UniqueModelId | null {
  return selectedModelId === optionId ? null : optionId;
}
