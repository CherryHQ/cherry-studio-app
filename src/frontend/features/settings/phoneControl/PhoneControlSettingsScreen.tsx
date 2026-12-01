import { OptionPickerBottomSheet, Section, useToast } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import { ModelAvatar } from '@/frontend/components/Avatar';
import {
  getNextModelSelection,
  ModelPickerDrawer,
  type ModelPickerModelItem,
  useModelPickerData,
} from '@/frontend/components/ModelPicker';
import { matchesModelPickerBadges } from '@/frontend/components/ModelPicker/badges';
import { usePreference } from '@/frontend/data';
import { usePhoneControl } from '@/frontend/hooks/phoneControl';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { PhoneControlMode } from '@/shared/contracts/phoneControl';

import { PreferenceSwitchItem } from '../components/PreferenceSwitchItem';
import { SettingsScrollPage } from '../components/SettingsScrollPage';
import { PhoneControlSelfCheck, usePhoneControlSelfCheck } from './PhoneControlSelfCheck';

const SWITCH_FAILURE = {
  failedKey: 'phoneControl.settings.saveFailed',
  failedDefaultValue: 'Could not save Phone Control settings',
};

function isVisionModel({ model }: ModelPickerModelItem) {
  return matchesModelPickerBadges(model, ['vision']);
}

export function PhoneControlSettingsScreen() {
  return Platform.OS === 'android' ? <AndroidPhoneControlSettings /> : null;
}

function AndroidPhoneControlSettings() {
  const { t } = useTranslation();
  const router = useRouter();
  const { toast } = useToast();
  const openProviderSetup = useOpenProviderSetup();
  const [mode, setMode] = usePreference('feature.phone_control.mode');
  const [visionModelId, setVisionModelId] = usePreference('feature.phone_control.vision_model_id');
  const [picker, setPicker] = useState<'mode' | 'model' | null>(null);
  const { isRunning: isSaving, run: save } = useAsyncAction();
  const { getModelItem } = useModelPickerData({ modelType: 'all' });
  const model = getModelItem(visionModelId);
  const modeOptions = [
    {
      description: t(
        'phoneControl.mode.foreground.description',
        'Runs on the main screen. Quick setup takes about 30 seconds.',
      ),
      label: t('phoneControl.mode.foreground.label', 'Foreground accessibility'),
      value: 'foreground_accessibility',
    },
    {
      description: t(
        'phoneControl.mode.virtualDisplay.description',
        'Runs apps on a separate screen. Requires Android 12+ (Android 14+ for independent focus).',
      ),
      label: t('phoneControl.mode.virtualDisplay.label', 'Background virtual display'),
      value: 'virtual_display',
    },
  ] as const;
  const title = t('phoneControl.title', 'Phone Control');
  const modeLabel = t('phoneControl.mode.title', 'Control mode');
  const modelLabel = t('phoneControl.visionModel.title', 'Vision model');
  const followChatLabel = t('phoneControl.visionModel.followChat', 'Follow chat model');
  const closePicker = () => setPicker(null);
  const savePreference = async (update: () => Promise<void>) => {
    const outcome = await save(update);
    if (outcome.status === 'failed') {
      toast.show({
        label: t('phoneControl.settings.saveFailed', 'Could not save Phone Control settings'),
        variant: 'danger',
      });
    }
  };

  return (
    <>
      <SettingsScrollPage contentClassName="gap-6" headerProps={{ title }}>
        <Section title={t('phoneControl.settings.general', 'Basic settings')}>
          <PreferenceSwitchItem
            {...SWITCH_FAILURE}
            labelDefaultValue="Enable Phone Control"
            labelKey="phoneControl.settings.enabled"
            preferenceKey="feature.phone_control.enabled"
            testID="settings-phone-control-enable"
          />
          <Section.SelectItem
            disabled={isSaving}
            label={modeLabel}
            onPress={() => setPicker('mode')}
            value={modeOptions.find((option) => option.value === mode)?.label}
          />
          <PreferenceSwitchItem
            {...SWITCH_FAILURE}
            labelDefaultValue="Floating capsule"
            labelKey="phoneControl.settings.floatingCapsule"
            preferenceKey="feature.phone_control.floating_capsule_enabled"
          />
          <PreferenceSwitchItem
            {...SWITCH_FAILURE}
            labelDefaultValue="Keep screen awake"
            labelKey="phoneControl.settings.keepScreenAwake"
            preferenceKey="feature.phone_control.keep_screen_awake"
          />
          <Section.SelectItem
            disabled={isSaving}
            label={modelLabel}
            onPress={() => setPicker('model')}
            value={
              model?.model.name ??
              (visionModelId
                ? t('phoneControl.visionModel.unavailable', 'Unavailable')
                : followChatLabel)
            }
            valueLeading={
              model ? <ModelAvatar model={model.model} provider={model.provider} /> : undefined
            }
          />
          {visionModelId ? (
            <Section.Item
              disabled={isSaving}
              label={followChatLabel}
              onPress={() => void savePreference(() => setVisionModelId(null))}
            />
          ) : null}
        </Section>
        <PhoneControlSettingsDiagnostics />
        <Section>
          <Section.Item
            label={t('phoneControl.setup.title', 'Phone Control setup')}
            onPress={() => router.push('/settings/phone-control-setup')}
            testID="settings-phone-control-setup"
          />
        </Section>
        <Section title={t('phoneControl.settings.safety', 'Safety')}>
          <PreferenceSwitchItem
            {...SWITCH_FAILURE}
            labelDefaultValue="Confirm sensitive actions"
            labelKey="phoneControl.settings.confirmSensitiveActions"
            preferenceKey="feature.phone_control.confirm_sensitive_actions"
          />
        </Section>
      </SettingsScrollPage>
      <OptionPickerBottomSheet<PhoneControlMode>
        onClose={closePicker}
        onValueChange={(value) => void savePreference(() => setMode(value))}
        open={picker === 'mode'}
        options={modeOptions}
        selectedValue={mode}
        size="compact"
        title={modeLabel}
      />
      {picker === 'model' ? (
        <ModelPickerDrawer
          emptyText={t('phoneControl.visionModel.empty', 'No vision models available')}
          isModelVisible={isVisionModel}
          modelType="all"
          onAddProvider={() => {
            closePicker();
            openProviderSetup();
          }}
          onClose={closePicker}
          onSelect={(item) => {
            closePicker();
            void savePreference(() =>
              setVisionModelId(getNextModelSelection(visionModelId, item.modelId)),
            );
          }}
          open
          selectedModelId={visionModelId}
          title={modelLabel}
        />
      ) : null}
    </>
  );
}

function PhoneControlSettingsDiagnostics() {
  const { state, runSelfCheck } = usePhoneControl();
  const check = usePhoneControlSelfCheck(runSelfCheck);

  return <PhoneControlSelfCheck check={check} selfCheck={state.lastSelfCheck} />;
}
