import type { PreferenceKeyType } from '@/shared/data/preference';
import type { UniqueModelId } from '@/shared/data/types/model';

export const MODEL_SETTING_KINDS = [
  'default',
  'translate',
  'painting',
  'naming',
  'subagent',
] as const;

export type ModelSettingKind = (typeof MODEL_SETTING_KINDS)[number];

export type ModelSettingSelectionState = Record<ModelSettingKind, UniqueModelId | null>;

export const MODEL_SETTING_PREFERENCE_KEYS = {
  default: 'agent.default_model_id',
  naming: 'agent.session_naming.model_id',
  subagent: 'agent.subagents.model_id',
  painting: 'feature.paintings.default_model_id',
  translate: 'feature.translate.model_id',
} as const satisfies Record<ModelSettingKind, PreferenceKeyType>;

export const MODEL_SETTING_KIND_TITLE_KEYS: Record<ModelSettingKind, string> = {
  default: 'settings.model.default.title',
  naming: 'settings.model.naming.title',
  subagent: 'settings.model.subagent.title',
  painting: 'settings.model.painting.title',
  translate: 'settings.model.translate.title',
};

export function getNextModelSelection(
  selectedModelId: string | null,
  optionId: UniqueModelId,
): UniqueModelId | null {
  return selectedModelId === optionId ? null : optionId;
}
