import { Section, useToast } from '@cherrystudio/ui/components';
import { useCallback, useMemo, useState } from 'react';

import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import { ModelAvatar } from '@/frontend/components/Avatar';
import {
  getNextModelSelection,
  MODEL_SETTING_KIND_TITLE_KEYS,
  MODEL_SETTING_KINDS,
  ModelPickerDrawer,
  type ModelPickerModelItem,
  type ModelSettingKind,
  useSelectedModelItem,
  useModelSettingSelections,
} from '@/frontend/components/ModelPicker';
import { PolicyGroup, PolicySelectItem, withResourcePolicy } from '@/frontend/components/Policy';
import { SettingsScrollPage } from '@/frontend/components/SettingsScrollPage';
import { usePreference } from '@/frontend/data/hooks';
import { useI18n } from '@/frontend/i18n';
import { capabilityPolicy } from '@/shared/data/managedPolicy';
import type { UniqueModelId } from '@/shared/data/types/model';

import { PreferenceSwitchItem } from '../components/PreferenceSwitchItem';

const VISIBLE_MODEL_SETTING_KINDS = MODEL_SETTING_KINDS.filter((kind) => kind !== 'naming');

export function useModelSettingsSelectedModels(
  selections: ReturnType<typeof useModelSettingSelections>['selections'],
) {
  const { item: defaultModel } = useSelectedModelItem({
    purpose: 'default',
    modelId: selections.default,
  });
  const { item: translate } = useSelectedModelItem({
    purpose: 'translate',
    modelId: selections.translate,
  });
  const { item: painting } = useSelectedModelItem({
    purpose: 'painting',
    modelId: selections.painting,
  });
  const { item: naming } = useSelectedModelItem({ purpose: 'naming', modelId: selections.naming });
  return useMemo(
    () => ({ default: defaultModel, translate, painting, naming }),
    [defaultModel, translate, painting, naming],
  );
}

function ModelSettingsView() {
  const { t } = useI18n();
  const { toast } = useToast();
  const { saveSelections, selections } = useModelSettingSelections();
  const [isNamingEnabled, setIsNamingEnabled] = usePreference('agent.session_naming.enabled');
  const openProviderSetup = useOpenProviderSetup('/settings/model');
  const [isSaving, setIsSaving] = useState(false);
  const [isNamingSaving, setIsNamingSaving] = useState(false);
  const selectedModels = useModelSettingsSelectedModels(selections);
  const [activeKind, setActiveKind] = useState<ModelSettingKind>();
  const closeModelPicker = useCallback(() => setActiveKind(undefined), []);
  const handleAddProvider = useCallback(() => {
    setActiveKind(undefined);
    openProviderSetup();
  }, [openProviderSetup]);
  const saveModelSelection = useCallback(
    (kind: ModelSettingKind, modelId: UniqueModelId | null) => {
      if (isSaving) {
        return;
      }

      setIsSaving(true);
      setActiveKind(undefined);
      void saveSelections({ [kind]: modelId })
        .then(() => {
          toast.show({ label: t('settings.model.saved'), variant: 'success' });
        })
        .catch(() => {
          toast.show({ label: t('settings.model.saveFailed'), variant: 'danger' });
        })
        .finally(() => setIsSaving(false));
    },
    [isSaving, saveSelections, t, toast],
  );
  const handleModelSelect = useCallback(
    (item: ModelPickerModelItem) => {
      if (!activeKind) return;
      saveModelSelection(activeKind, getNextModelSelection(selections[activeKind], item.modelId));
    },
    [activeKind, saveModelSelection, selections],
  );
  const changeNamingEnabled = async (value: boolean) => {
    if (isNamingSaving || isSaving) return;
    setIsNamingSaving(true);
    try {
      await setIsNamingEnabled(value);
    } catch {
      toast.show({ label: t('settings.model.naming.saveFailed'), variant: 'danger' });
    } finally {
      setIsNamingSaving(false);
    }
  };
  const items = useMemo(
    () =>
      VISIBLE_MODEL_SETTING_KINDS.map((kind: ModelSettingKind) => {
        const item = selectedModels[kind];

        return {
          key: kind,
          disabled: isSaving,
          empty: !selections[kind],
          label: t(MODEL_SETTING_KIND_TITLE_KEYS[kind]),
          onPress: () => setActiveKind(kind),
          value:
            item?.model.name ??
            t(selections[kind] ? 'settings.model.unavailable' : 'settings.select.placeholder'),
          valueLeading: item ? (
            <ModelAvatar model={item.model} provider={item.provider} />
          ) : undefined,
        };
      }),
    [isSaving, selectedModels, selections, t],
  );
  const selectedModelId = activeKind ? selections[activeKind] : null;
  const namingModelItem = selectedModels.naming;

  return (
    <>
      <SettingsScrollPage gap="section" headerProps={{ title: t('settings.pages.model.title') }}>
        <PolicyGroup layout="sections">
          <Section>
            {items.map(({ key, ...item }) => (
              <PolicySelectItem field="defaultModel" key={key} {...item} />
            ))}
          </Section>
          <Section>
            <Section.SwitchItem
              locked={false}
              disabled={isNamingSaving || isSaving}
              label={t('settings.model.naming.enabled')}
              onValueChange={(value) => {
                void changeNamingEnabled(value);
              }}
              testID="settings-session-naming"
              value={isNamingEnabled}
            />
            <PolicySelectItem
              field="defaultModel"
              disabled={!isNamingEnabled || isNamingSaving || isSaving}
              label={t('settings.model.naming.title')}
              onPress={() => setActiveKind('naming')}
              testID="settings-session-naming-model"
              value={namingModelItem?.model.name ?? t('settings.model.naming.useDefault')}
              valueLeading={
                namingModelItem ? (
                  <ModelAvatar model={namingModelItem.model} provider={namingModelItem.provider} />
                ) : undefined
              }
            />
            {selections.naming !== null ? (
              <Section.Item
                disabled={!isNamingEnabled || isNamingSaving || isSaving}
                label={t('settings.model.naming.useDefault')}
                onPress={() => saveModelSelection('naming', null)}
                testID="settings-session-naming-use-default"
              />
            ) : null}
          </Section>
          <Section footer={t('settings.model.subagent.hint')}>
            <PreferenceSwitchItem
              preferenceKey="agent.subagents.enabled"
              labelKey="settings.model.subagent.enabled"
              failedKey="settings.model.saveFailed"
              testID="settings-subagents-enabled"
            />
          </Section>
        </PolicyGroup>
      </SettingsScrollPage>
      {activeKind ? (
        <ModelPickerDrawer
          purpose={activeKind}
          loginReturnTo="/settings/model"
          open
          onAddProvider={handleAddProvider}
          onClose={closeModelPicker}
          onSelect={handleModelSelect}
          selectedModelId={selectedModelId}
          title={t(MODEL_SETTING_KIND_TITLE_KEYS[activeKind])}
        />
      ) : null}
    </>
  );
}

/** Enterprise sync writes these preferences; the organization owns the choice. */
export const ModelSettingsScreen = withResourcePolicy(ModelSettingsView, () =>
  capabilityPolicy('modelSettings'),
);
