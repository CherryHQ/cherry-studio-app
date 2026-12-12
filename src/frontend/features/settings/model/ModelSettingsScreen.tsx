import { Section, useToast } from '@cherrystudio/ui/components';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import { ModelAvatar } from '@/frontend/components/Avatar';
import {
  getNextModelSelection,
  MODEL_SETTING_KIND_TITLE_KEYS,
  MODEL_SETTING_KINDS,
  ModelPickerDrawer,
  type ModelPickerModelItem,
  type ModelSettingKind,
  useModelPickerData,
  useModelSettingSelections,
} from '@/frontend/components/ModelPicker';
import { PolicyGroup, PolicySelectItem, withResourcePolicy } from '@/frontend/components/Policy';
import { usePreference } from '@/frontend/data/hooks';
import { capabilityPolicy } from '@/shared/data/managedPolicy';
import type { UniqueModelId } from '@/shared/data/types/model';

import { PreferenceSwitchItem } from '../components/PreferenceSwitchItem';
import { SettingsScrollPage } from '../components/SettingsScrollPage';
import { SubagentLimitSetting } from './SubagentLimitSetting';

const VISIBLE_MODEL_SETTING_KINDS = MODEL_SETTING_KINDS.filter(
  (kind) => kind !== 'naming' && kind !== 'subagent',
);

function isNamingModelVisible(item: ModelPickerModelItem): boolean {
  return !item.provider.authMethods?.includes('external-cli');
}

export function useModelSettingsSelectedModels(
  selections: ReturnType<typeof useModelSettingSelections>['selections'],
) {
  const { getModelItem: getImageModel } = useModelPickerData({ modelType: 'image' });
  const { getModelItem: getAgentTextModel } = useModelPickerData({
    modelType: 'text',
    cloudUse: 'agent',
  });
  const { getModelItem: getGeneralTextModel } = useModelPickerData({
    modelType: 'text',
    cloudUse: 'general',
  });
  return useMemo(
    () => ({
      default: getAgentTextModel(selections.default),
      translate: getGeneralTextModel(selections.translate),
      painting: getImageModel(selections.painting),
      naming: getGeneralTextModel(selections.naming),
      subagent: getAgentTextModel(selections.subagent),
    }),
    [getAgentTextModel, getGeneralTextModel, getImageModel, selections],
  );
}

function ModelSettingsView() {
  const { t } = useTranslation();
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
  const taskModel = selectedModels.subagent;

  return (
    <>
      <SettingsScrollPage
        contentClassName="gap-6"
        headerProps={{ title: t('settings.pages.model.title') }}
      >
        <PolicyGroup contentClassName="gap-6">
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
          <Section title={t('chat.subagent.title')} footer={t('settings.model.subagent.hint')}>
            <PreferenceSwitchItem
              preferenceKey="agent.subagents.enabled"
              labelKey="settings.model.subagent.enabled"
              failedKey="settings.model.saveFailed"
              testID="settings-subagents-enabled"
            />
            <PolicySelectItem
              field="defaultModel"
              disabled={isSaving}
              label={t('settings.model.subagent.title')}
              onPress={() => setActiveKind('subagent')}
              testID="settings-subagent-model"
              value={
                taskModel?.model.name ??
                t(
                  selections.subagent
                    ? 'settings.model.unavailable'
                    : 'settings.model.subagent.follow',
                )
              }
              valueLeading={
                taskModel ? (
                  <ModelAvatar model={taskModel.model} provider={taskModel.provider} />
                ) : undefined
              }
            />
            {selections.subagent ? (
              <Section.Item
                disabled={isSaving}
                label={t('settings.model.subagent.follow')}
                onPress={() => saveModelSelection('subagent', null)}
              />
            ) : null}
            <SubagentLimitSetting name="parallelism" />
            <SubagentLimitSetting name="max_turns" />
          </Section>
        </PolicyGroup>
      </SettingsScrollPage>
      {activeKind ? (
        <ModelPickerDrawer
          cloudUse={activeKind === 'default' || activeKind === 'subagent' ? 'agent' : 'general'}
          isModelVisible={activeKind === 'naming' ? isNamingModelVisible : undefined}
          loginReturnTo="/settings/model"
          modelType={activeKind === 'painting' ? 'image' : 'text'}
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
export default withResourcePolicy(ModelSettingsView, () => capabilityPolicy('modelSettings'));
