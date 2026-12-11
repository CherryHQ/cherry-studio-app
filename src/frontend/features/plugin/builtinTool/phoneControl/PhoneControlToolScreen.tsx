import { Button, OptionPickerBottomSheet, Section, useToast } from '@cherrystudio/ui/components';
import { Redirect } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, View } from 'react-native';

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

import { isPhoneControlAvailable } from '../../../../../../modules/phone-control';
import { BUILTIN_TOOLS } from '../builtinTools';
import { BuiltinToolPage } from '../components/BuiltinToolPage';
import { PhoneControlAppAccess } from './PhoneControlAppAccess';
import { PhoneControlBackgroundSetup } from './PhoneControlBackgroundSetup';
import { PhoneControlDiagnostics } from './PhoneControlDiagnostics';
import { PhoneControlForegroundSetup } from './PhoneControlForegroundSetup';
import { getPhoneControlReadiness, PHONE_CONTROL_READINESS_KEYS } from './phoneControlReadiness';
import { usePhoneControlSelfCheck } from './usePhoneControlSelfCheck';

function isVisionModel({ model }: ModelPickerModelItem) {
  return matchesModelPickerBadges(model, ['vision']);
}

export function PhoneControlToolScreen() {
  return isPhoneControlAvailable() ? <PhoneControlSettings /> : <Redirect href="/plugins" />;
}

function PhoneControlSettings() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const phone = usePhoneControl();
  const check = usePhoneControlSelfCheck(phone.runSelfCheck);
  const openProviderSetup = useOpenProviderSetup(BUILTIN_TOOLS.phoneControl.pathname);
  const [enabled, setEnabled] = usePreference('feature.phone_control.enabled');
  const [mode, setMode] = usePreference('feature.phone_control.mode');
  const [visionModelId, setVisionModelId] = usePreference('feature.phone_control.vision_model_id');
  const [confirmSensitive, setConfirmSensitive] = usePreference(
    'feature.phone_control.confirm_sensitive_actions',
  );
  const [screenAwake, setScreenAwake] = usePreference('feature.phone_control.keep_screen_awake');
  const [floatingCapsule, setFloatingCapsule] = usePreference(
    'feature.phone_control.floating_capsule_enabled',
  );
  const [picker, setPicker] = useState<'mode' | 'model' | null>(null);
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const { isRunning: isSaving, run: save } = useAsyncAction();
  const { getModelItem } = useModelPickerData({ modelType: 'all' });
  const model = getModelItem(visionModelId);
  const selfCheck = phone.state.lastSelfCheck;
  const supportsBackground =
    (selfCheck?.androidApiLevel ?? Number(Platform.Version)) >= 31 &&
    selfCheck?.canCreateVirtualDisplay !== false;
  const readiness = getPhoneControlReadiness(enabled, mode, floatingCapsule, selfCheck);
  const foregroundOption = {
    description: t('phoneControl.mode.foreground.description'),
    label: t('phoneControl.mode.foreground.label'),
    value: 'foreground_accessibility',
  } as const;
  const backgroundOption = {
    description: t('phoneControl.mode.virtualDisplay.description'),
    label: t('phoneControl.mode.virtualDisplay.label'),
    value: 'virtual_display',
  } as const;
  const modeLabel = t('phoneControl.mode.title');
  const modelLabel = t('phoneControl.visionModel.title');
  const followChatLabel = t('phoneControl.visionModel.followChat');
  const closePicker = () => setPicker(null);

  const savePreference = async (update: () => Promise<void>) => {
    const outcome = await save(update);
    if (outcome.status === 'failed') {
      toast.show({ label: t('phoneControl.settings.saveFailed'), variant: 'danger' });
    }
  };
  const openSettings = (open: () => Promise<boolean>) => {
    void open()
      .catch(() => false)
      .then((opened) => {
        if (!opened) {
          toast.show({ label: t('phoneControl.setup.openSettingsFailed'), variant: 'danger' });
        }
      });
  };
  let nextStep: { label: string; onPress(): void } | undefined;
  if (readiness === 'setup') {
    if (!selfCheck) {
      nextStep = { label: t('phoneControl.selfCheck.recheck'), onPress: check.refresh };
    } else if (!selfCheck.accessibilityEnabled) {
      nextStep = {
        label: t('phoneControl.setup.accessibility.open'),
        onPress: () => openSettings(phone.openAccessibilitySettings),
      };
    } else if (floatingCapsule && !selfCheck.overlayPermissionGranted) {
      nextStep = {
        label: t('phoneControl.setup.capsule.open'),
        onPress: () => openSettings(phone.openOverlaySettings),
      };
    } else if (!selfCheck.canDispatchTouch) {
      nextStep = { label: t('phoneControl.selfCheck.recheck'), onPress: check.refresh };
    } else if (mode === 'virtual_display' && !supportsBackground) {
      nextStep = {
        label: foregroundOption.label,
        onPress: () => void savePreference(() => setMode('foreground_accessibility')),
      };
    } else if (mode === 'virtual_display' && selfCheck.helperStatus !== 'connected') {
      nextStep = {
        label: t('phoneControl.helper.setUp'),
        onPress: () => {
          setExpanded(true);
          openSettings(phone.openWirelessDebuggingSettings);
        },
      };
    }
  }

  return (
    <>
      <BuiltinToolPage toolId="phoneControl">
        <Section>
          <Section.SwitchItem
            description={t(PHONE_CONTROL_READINESS_KEYS[readiness])}
            disabled={isSaving}
            label={t('phoneControl.settings.enabled')}
            onValueChange={(value) => void savePreference(() => setEnabled(value))}
            testID="phone-control-enable"
            value={enabled}
          />
          {nextStep ? (
            <View className="items-start px-4 py-3">
              <Button disabled={isSaving || check.isChecking} onPress={nextStep.onPress} size="sm">
                <Button.Label>{nextStep.label}</Button.Label>
              </Button>
            </View>
          ) : null}
        </Section>
        <PhoneControlForegroundSetup
          openSettings={openSettings}
          phone={phone}
          refresh={check.refresh}
        />
        <PhoneControlBackgroundSetup
          expanded={supportsBackground && (expanded ?? mode === 'virtual_display')}
          openSettings={openSettings}
          phone={phone}
          refresh={check.refresh}
          setExpanded={setExpanded}
          supported={supportsBackground}
        >
          <Section.SelectItem
            description={
              !supportsBackground ? t('phoneControl.setup.background.unavailable') : undefined
            }
            disabled={isSaving}
            label={modeLabel}
            onPress={() => setPicker('mode')}
            value={mode === 'virtual_display' ? backgroundOption.label : foregroundOption.label}
          />
        </PhoneControlBackgroundSetup>
        <Section title={t('phoneControl.settings.modelAndSafety')}>
          <Section.SelectItem
            disabled={isSaving}
            label={modelLabel}
            onPress={() => setPicker('model')}
            value={
              model?.model.name ??
              (visionModelId ? t('phoneControl.visionModel.unavailable') : followChatLabel)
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
          <Section.SwitchItem
            disabled={isSaving}
            description={t('phoneControl.settings.confirmExternalActionsDescription')}
            label={t('phoneControl.settings.confirmExternalActions')}
            onValueChange={(value) => void savePreference(() => setConfirmSensitive(value))}
            value={confirmSensitive}
          />
          <Section.SwitchItem
            disabled={isSaving}
            label={t('phoneControl.settings.keepScreenAwake')}
            onValueChange={(value) => void savePreference(() => setScreenAwake(value))}
            value={screenAwake}
          />
          <Section.SwitchItem
            disabled={isSaving}
            label={t('phoneControl.settings.floatingCapsule')}
            onValueChange={(value) => void savePreference(() => setFloatingCapsule(value))}
            value={floatingCapsule}
          />
        </Section>
        <PhoneControlAppAccess listInstalledApps={phone.listInstalledApps} />
        <PhoneControlDiagnostics check={check} selfCheck={selfCheck} />
      </BuiltinToolPage>
      <OptionPickerBottomSheet<PhoneControlMode>
        onClose={closePicker}
        onValueChange={(value) => {
          setExpanded(value === 'virtual_display');
          void savePreference(() => setMode(value));
        }}
        open={picker === 'mode'}
        options={supportsBackground ? [foregroundOption, backgroundOption] : [foregroundOption]}
        selectedValue={mode}
        size="compact"
        title={modeLabel}
      />
      {picker === 'model' ? (
        <ModelPickerDrawer
          emptyText={t('phoneControl.visionModel.empty')}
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
